"""Vues DRF achats : fournisseurs, commandes, réceptions, factures/dépenses et approbation hiérarchique."""
from copy import deepcopy
from decimal import Decimal, InvalidOperation
import uuid
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.banque.models import CompteBancaire, TransactionBancaire
from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.models import EspaceSnapshot, JournalAudit, TauxTaxe
from apps.noyau.permissions import ROLES_ACHATS, ROLES_COMPTABILITE
from apps.noyau.validators import convertir_centimes_base_decimal
from apps.noyau.views import BaseEntrepriseViewSet
from .models import (
    BonCommandeAchat,
    DocumentAchat,
    Fournisseur,
    NoteFraisEmploye,
    PaiementFournisseur,
    ReceptionMarchandise,
)
from .permissions import PeutGererAchats, PeutSoumettreNoteFrais
from .serializers import (
    STATUTS_ACHAT_VERROUILLES,
    BonCommandeAchatSerializer,
    DocumentAchatSerializer,
    FournisseurSerializer,
    NoteFraisEmployeSerializer,
    PaiementFournisseurSerializer,
    ReceptionMarchandiseSerializer,
)


class FournisseurViewSet(BaseEntrepriseViewSet):
    queryset = Fournisseur.objects.all()
    serializer_class = FournisseurSerializer
    permission_classes = [PeutGererAchats]
    search_fields = ["code", "name", "email", "nif"]


class BonCommandeAchatViewSet(BaseEntrepriseViewSet):
    queryset = BonCommandeAchat.objects.select_related("vendor").prefetch_related("lines")
    serializer_class = BonCommandeAchatSerializer
    permission_classes = [PeutGererAchats]
    filterset_fields = ["status", "vendor"]

    def perform_destroy(self, instance):
        if instance.status in {
            BonCommandeAchat.Statut.RECU,
            BonCommandeAchat.Statut.FACTURE,
            BonCommandeAchat.Statut.ANNULE,
        } or instance.converted_bill_id is not None:
            raise ValidationError("Ce bon de commande est verrouillé et ne peut pas être supprimé.")
        super().perform_destroy(instance)


class ReceptionMarchandiseViewSet(BaseEntrepriseViewSet):
    queryset = ReceptionMarchandise.objects.select_related("purchase_order", "vendor")
    serializer_class = ReceptionMarchandiseSerializer
    permission_classes = [PeutGererAchats]


class DocumentAchatViewSet(BaseEntrepriseViewSet):
    queryset = DocumentAchat.objects.select_related("vendor").prefetch_related("lines")
    serializer_class = DocumentAchatSerializer
    permission_classes = [PeutGererAchats]
    filterset_fields = ["type", "status", "vendor", "currency"]

    def _charger_snapshot_entreprise(self, entreprise):
        snapshot = EspaceSnapshot.objects.select_for_update().filter(pk=1).first()
        payload = snapshot.payload if snapshot and isinstance(snapshot.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        company = companies.get(str(entreprise.id))
        return snapshot, payload, company if isinstance(company, dict) else {}

    @staticmethod
    def _identifiant_uuid(valeur):
        try:
            return str(uuid.UUID(str(valeur)))
        except (ValueError, TypeError, AttributeError):
            return None

    def _resoudre_compte_snapshot(self, identifiant, entreprise, company, libelle):
        if identifiant in (None, ""):
            return None
        identifiant_uuid = self._identifiant_uuid(identifiant)
        if identifiant_uuid:
            compte = CompteComptable.objects.filter(entreprise=entreprise, id=identifiant_uuid).first()
            if compte:
                return str(compte.id)
        compte_snapshot = next(
            (
                item
                for item in company.get("accounts") or []
                if isinstance(item, dict) and str(item.get("id") or "") == str(identifiant)
            ),
            None,
        )
        code = str((compte_snapshot or {}).get("code") or "").strip()
        compte = CompteComptable.objects.filter(entreprise=entreprise, code=code).first() if code else None
        if compte is None:
            raise ValidationError({libelle: f"Le compte « {identifiant} » n'existe pas dans l'entreprise active."})
        return str(compte.id)

    def _resoudre_taxe_snapshot(self, identifiant, entreprise, company):
        if identifiant in (None, ""):
            return None
        identifiant_uuid = self._identifiant_uuid(identifiant)
        if identifiant_uuid:
            taux = TauxTaxe.objects.filter(entreprise=entreprise, id=identifiant_uuid).first()
            if taux:
                return str(taux.id)
        taux_snapshot = next(
            (
                item
                for item in company.get("taxRates") or []
                if isinstance(item, dict) and str(item.get("id") or "") == str(identifiant)
            ),
            None,
        )
        if taux_snapshot is None:
            raise ValidationError({"lines": f"Le taux de taxe « {identifiant} » est absent de l'espace actif."})
        code = str(taux_snapshot.get("code") or "").strip()[:32]
        name = str(taux_snapshot.get("name") or "").strip()[:120]
        if not code or not name:
            raise ValidationError({"lines": f"Le taux de taxe « {identifiant} » est incomplet."})
        taux = TauxTaxe.objects.filter(entreprise=entreprise, code__iexact=code).first()
        if taux is None:
            try:
                pourcentage = Decimal(str(taux_snapshot.get("ratePercent")))
            except (InvalidOperation, TypeError, ValueError) as exc:
                raise ValidationError({"lines": f"Le pourcentage du taux « {code} » est invalide."}) from exc
            if not pourcentage.is_finite() or pourcentage < 0 or pourcentage > 100:
                raise ValidationError({"lines": f"Le pourcentage du taux « {code} » doit être compris entre 0 et 100."})
            scope = str(taux_snapshot.get("scope") or TauxTaxe.Portee.LES_DEUX)
            categorie = str(taux_snapshot.get("category") or "")
            if scope not in TauxTaxe.Portee.values or categorie not in TauxTaxe.Categorie.values:
                raise ValidationError({"lines": f"La portée ou la catégorie du taux « {code} » est invalide."})
            taux = TauxTaxe.objects.create(
                entreprise=entreprise,
                code=code,
                name=name,
                rate_percent=pourcentage,
                scope=scope,
                category=categorie,
                is_compound=bool(taux_snapshot.get("isCompound", False)),
                is_withholding=bool(taux_snapshot.get("isWithholding", False)),
                collected_account_code=str(taux_snapshot.get("collectedAccountCode") or "2410")[:20],
                deductible_account_code=str(taux_snapshot.get("deductibleAccountCode") or "1410")[:20],
                is_active=bool(taux_snapshot.get("isActive", True)),
            )
        return str(taux.id)

    def _resoudre_fournisseur_snapshot(self, identifiant, entreprise, company):
        identifiant_uuid = self._identifiant_uuid(identifiant)
        if identifiant_uuid:
            fournisseur = Fournisseur.objects.filter(entreprise=entreprise, id=identifiant_uuid).first()
            if fournisseur:
                return str(fournisseur.id)
        fournisseur_snapshot = next(
            (
                item
                for item in company.get("vendors") or []
                if isinstance(item, dict) and str(item.get("id") or "") == str(identifiant)
            ),
            None,
        )
        if fournisseur_snapshot is None:
            raise ValidationError({"vendor": "Le fournisseur est absent de l'espace actif."})
        code = str(fournisseur_snapshot.get("code") or "").strip()[:32]
        name = str(fournisseur_snapshot.get("name") or "").strip()[:180]
        if not code or not name:
            raise ValidationError({"vendor": "Le fournisseur est incomplet dans l'espace actif."})
        fournisseur = Fournisseur.objects.filter(entreprise=entreprise, code__iexact=code).first()
        if fournisseur is None:
            try:
                payment_terms_days = int(fournisseur_snapshot.get("paymentTermsDays") or 30)
            except (TypeError, ValueError) as exc:
                raise ValidationError({"vendor": "Le délai de paiement du fournisseur est invalide."}) from exc
            compte_defaut = self._resoudre_compte_snapshot(
                fournisseur_snapshot.get("defaultExpenseAccountId"),
                entreprise,
                company,
                "default_expense_account_id",
            )
            taxe_defaut = self._resoudre_taxe_snapshot(
                fournisseur_snapshot.get("defaultTaxId"),
                entreprise,
                company,
            )
            fournisseur = Fournisseur.objects.create(
                entreprise=entreprise,
                code=code,
                name=name,
                email=str(fournisseur_snapshot.get("email") or "")[:254],
                phone=str(fournisseur_snapshot.get("phone") or "")[:60],
                address=str(fournisseur_snapshot.get("address") or ""),
                city=str(fournisseur_snapshot.get("city") or "")[:80],
                nif=str(fournisseur_snapshot.get("nif") or "")[:60],
                payment_terms_days=max(0, min(32767, payment_terms_days)),
                currency=str(fournisseur_snapshot.get("currency") or entreprise.primary_currency or "USD").upper()[:3],
                default_expense_account_id=compte_defaut,
                default_tax_id=taxe_defaut,
                subject_to_withholding=bool(fournisseur_snapshot.get("subjectToWithholding", False)),
                is_contractor=bool(fournisseur_snapshot.get("isContractor", False)),
                notes=str(fournisseur_snapshot.get("notes") or ""),
                custom_fields=fournisseur_snapshot.get("customFields")
                if isinstance(fournisseur_snapshot.get("customFields"), dict)
                else {},
                is_active=bool(fournisseur_snapshot.get("isActive", True)),
            )
        return str(fournisseur.id)

    def _resoudre_compte_bancaire_snapshot(self, identifiant, entreprise, company):
        if identifiant in (None, ""):
            return None
        identifiant_uuid = self._identifiant_uuid(identifiant)
        if identifiant_uuid:
            compte = CompteBancaire.objects.filter(entreprise=entreprise, id=identifiant_uuid).first()
            if compte:
                return str(compte.id)
        compte_snapshot = next(
            (
                item
                for item in company.get("bankAccounts") or []
                if isinstance(item, dict) and str(item.get("id") or "") == str(identifiant)
            ),
            None,
        )
        if compte_snapshot is None:
            raise ValidationError({"bank_account_id": "Le compte bancaire est absent de l'espace actif."})
        gl_account_id = self._resoudre_compte_snapshot(
            compte_snapshot.get("glAccountId"),
            entreprise,
            company,
            "bank_account_id",
        )
        compte = CompteBancaire.objects.filter(
            entreprise=entreprise,
            gl_account_id=gl_account_id,
            currency=str(compte_snapshot.get("currency") or "").upper(),
        ).first()
        if compte is None:
            raise ValidationError({"bank_account_id": "Aucun compte bancaire SQL ne correspond à la sélection."})
        return str(compte.id)

    def _resoudre_references_legacy(self, donnees, entreprise):
        donnees = deepcopy(donnees)
        _, _, company = self._charger_snapshot_entreprise(entreprise)
        if donnees.get("vendor"):
            donnees["vendor"] = self._resoudre_fournisseur_snapshot(
                donnees["vendor"],
                entreprise,
                company,
            )
        if donnees.get("bank_account_id"):
            donnees["bank_account_id"] = self._resoudre_compte_bancaire_snapshot(
                donnees["bank_account_id"],
                entreprise,
                company,
            )
        lignes = donnees.get("lines")
        if isinstance(lignes, list):
            for ligne in lignes:
                if not isinstance(ligne, dict):
                    continue
                if ligne.get("account_id"):
                    ligne["account_id"] = self._resoudre_compte_snapshot(
                        ligne["account_id"],
                        entreprise,
                        company,
                        "account_id",
                    )
                if ligne.get("tax_rate_id"):
                    ligne["tax_rate_id"] = self._resoudre_taxe_snapshot(
                        ligne["tax_rate_id"],
                        entreprise,
                        company,
                    )
        return donnees

    @staticmethod
    def _trouver_compte(entreprise, codes):
        for code in codes:
            compte = CompteComptable.objects.filter(entreprise=entreprise, code=code).first()
            if compte:
                return compte
        return None

    def _comptabiliser_document(self, document, request):
        if document.type == DocumentAchat.TypeDocument.BON_COMMANDE:
            raise ValidationError("Un bon de commande ne peut pas être comptabilisé comme une facture.")
        if document.status != DocumentAchat.Statut.APPROUVEE or document.journal_entry_id is not None:
            raise ValidationError("Seul un document approuvé et non comptabilisé peut être comptabilisé.")

        entreprise = document.entreprise
        taux = Decimal(str(document.exchange_rate or "1"))
        compte_fournisseurs = self._trouver_compte(entreprise, ("2100", "P4-2100"))
        compte_banque = None
        if document.type == DocumentAchat.TypeDocument.DEPENSE and document.bank_account_id:
            banque = CompteBancaire.objects.filter(
                entreprise=entreprise,
                id=document.bank_account_id,
            ).first()
            if banque:
                compte_banque = CompteComptable.objects.filter(
                    entreprise=entreprise,
                    id=banque.gl_account_id,
                ).first()
        compte_credit = compte_banque or compte_fournisseurs
        if compte_credit is None:
            raise ValidationError("Le compte fournisseurs ou le compte bancaire de paiement n'est pas configuré.")

        lignes_ecriture = []
        debits_base = 0
        for ligne in document.lines.all():
            compte_charge = (
                CompteComptable.objects.filter(
                    entreprise=entreprise,
                    id=ligne.account_id,
                ).first()
                if ligne.account_id
                else None
            ) or self._trouver_compte(entreprise, ("6140", "P4-6140"))
            if compte_charge is None:
                raise ValidationError(f"Le compte de charge de la ligne « {ligne.description} » n'est pas configuré.")
            sous_total_base = convertir_centimes_base_decimal(ligne.subtotal_cents, taux)
            debits_base += sous_total_base
            lignes_ecriture.append(
                {
                    "account": compte_charge,
                    "account_code": compte_charge.code,
                    "account_name": compte_charge.name,
                    "description": ligne.description,
                    "debit_cents": sous_total_base,
                    "credit_cents": 0,
                    "currency": document.currency,
                    "exchange_rate": taux,
                    "contact_id": str(document.vendor_id),
                    "contact_name": document.vendor.name,
                    "cost_center_id": str(ligne.cost_center_id or ""),
                    "location_id": str(ligne.location_id or ""),
                    "project_id": str(ligne.project_id or ""),
                }
            )
            if ligne.tax_cents > 0:
                taxe = TauxTaxe.objects.filter(
                    entreprise=entreprise,
                    id=ligne.tax_rate_id,
                ).first()
                compte_taxe = self._trouver_compte(
                    entreprise,
                    (taxe.deductible_account_code, "1410", "P4-1410") if taxe else ("1410", "P4-1410"),
                )
                if compte_taxe is None:
                    raise ValidationError("Le compte de taxe déductible n'est pas configuré.")
                taxe_base = convertir_centimes_base_decimal(ligne.tax_cents, taux)
                debits_base += taxe_base
                lignes_ecriture.append(
                    {
                        "account": compte_taxe,
                        "account_code": compte_taxe.code,
                        "account_name": compte_taxe.name,
                        "description": f"{taxe.name if taxe else 'Taxe déductible'} — {document.number}",
                        "debit_cents": taxe_base,
                        "credit_cents": 0,
                        "currency": document.currency,
                        "exchange_rate": taux,
                        "tax_rate_id": str(ligne.tax_rate_id or ""),
                    }
                )

        total_base = convertir_centimes_base_decimal(document.total_cents, taux)
        net_a_payer_base = convertir_centimes_base_decimal(
            document.total_cents - document.withholding_cents,
            taux,
        )
        retenue_base = total_base - net_a_payer_base
        ecart_arrondi = total_base - debits_base
        if ecart_arrondi:
            compte_arrondi = lignes_ecriture[0]["account"] if lignes_ecriture else self._trouver_compte(
                entreprise,
                ("6140", "P4-6140"),
            )
            if compte_arrondi is None:
                raise ValidationError("Le compte de charge requis pour l'ajustement d'arrondi n'est pas configuré.")
            lignes_ecriture.append(
                {
                    "account": compte_arrondi,
                    "account_code": compte_arrondi.code,
                    "account_name": compte_arrondi.name,
                    "description": f"Ajustement d'arrondi — {document.number}",
                    "debit_cents": max(0, ecart_arrondi),
                    "credit_cents": max(0, -ecart_arrondi),
                    "currency": entreprise.primary_currency,
                }
            )
        if retenue_base > 0:
            compte_retenue = self._trouver_compte(entreprise, ("2420", "P4-2420", "2410", "P4-2410"))
            if compte_retenue is None:
                raise ValidationError("Le compte de retenues à la source n'est pas configuré.")
            lignes_ecriture.append(
                {
                    "account": compte_retenue,
                    "account_code": compte_retenue.code,
                    "account_name": compte_retenue.name,
                    "description": f"Retenue à la source — {document.number}",
                    "debit_cents": 0,
                    "credit_cents": retenue_base,
                    "currency": document.currency,
                    "exchange_rate": taux,
                }
            )
        lignes_ecriture.append(
            {
                "account": compte_credit,
                "account_code": compte_credit.code,
                "account_name": compte_credit.name,
                "description": f"{'Dépense' if document.type == DocumentAchat.TypeDocument.DEPENSE else 'Facture fournisseur'} {document.number} — {document.vendor.name}",
                "debit_cents": 0,
                "credit_cents": net_a_payer_base,
                "currency": document.currency,
                "exchange_rate": taux,
                "contact_id": str(document.vendor_id),
                "contact_name": document.vendor.name,
            }
        )
        if document.type == DocumentAchat.TypeDocument.AVOIR_FOURNISSEUR:
            lignes_ecriture = [
                {**ligne, "debit_cents": ligne["credit_cents"], "credit_cents": ligne["debit_cents"]}
                for ligne in lignes_ecriture
            ]

        try:
            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=f"{'BQ' if document.type == DocumentAchat.TypeDocument.DEPENSE else 'AC'}-{document.number}",
                date=document.date,
                journal="BQ" if document.type == DocumentAchat.TypeDocument.DEPENSE else "AC",
                reference=document.number,
                memo=f"Achat {document.number} — {document.vendor.name}",
                source_type=document.type,
                source_id=str(document.id),
                created_by=request.user.full_name or request.user.email,
                lignes_data=lignes_ecriture,
            )
        except DjangoValidationError as exc:
            raise ValidationError(exc.messages) from exc

        document.journal_entry_id = ecriture.id
        update_fields = ["journal_entry_id"]
        if compte_banque and document.type == DocumentAchat.TypeDocument.DEPENSE:
            document.paid_cents = document.total_cents
            document.status = DocumentAchat.Statut.PAYEE
            update_fields.extend(["paid_cents", "status"])
            TransactionBancaire.objects.create(
                entreprise=entreprise,
                bank_account=banque,
                date=document.date,
                description=f"Dépense {document.number} — {document.vendor.name}",
                payee_name=document.vendor.name,
                amount_cents=-document.total_cents,
                currency=document.currency,
                status="catégorisée",
                matched_doc_id=document.id,
                matched_doc_type="depense",
                category_account_id=document.lines.first().account_id if document.lines.exists() else None,
                journal_entry_id=ecriture.id,
                reference=document.number,
            )
        document.save(update_fields=update_fields)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Document d'achat",
            entity_id=str(document.id),
            entity_label=document.number,
            after_summary=f"Comptabilisé par {ecriture.entry_number}",
        )
        return document

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        donnees = deepcopy(request.data)
        comptabiliser = bool(donnees.pop("post_now", False))
        entreprise = request.membre_entreprise.entreprise
        donnees = self._resoudre_references_legacy(donnees, entreprise)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        self.perform_create(serializer)
        document = serializer.instance
        if comptabiliser and document.status != DocumentAchat.Statut.A_APPROUVER:
            document.status = DocumentAchat.Statut.APPROUVEE
            document.save(update_fields=["status"])
            self._comptabiliser_document(document, request)
        headers = self.get_success_headers(serializer.data)
        return Response(self.get_serializer(document).data, status=status.HTTP_201_CREATED, headers=headers)

    def perform_destroy(self, instance):
        if instance.status in STATUTS_ACHAT_VERROUILLES or instance.journal_entry_id is not None:
            raise ValidationError(
                "Ce document d'achat est verrouillé (approuvé, comptabilisé, payé ou annulé) : "
                "créez un avoir fournisseur ou une extourne."
            )
        super().perform_destroy(instance)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def soumettre(self, request, pk=None):
        doc = DocumentAchat.objects.select_for_update().get(pk=self.get_object().pk)
        if doc.status != DocumentAchat.Statut.BROUILLON:
            return Response(
                {"detail": "Seul un document en brouillon peut être soumis pour approbation."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        doc.status = DocumentAchat.Statut.A_APPROUVER
        doc.save(update_fields=["status"])
        return Response(DocumentAchatSerializer(doc).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def approuver(self, request, pk=None):
        doc = DocumentAchat.objects.select_for_update().get(pk=self.get_object().pk)
        membre = request.membre_entreprise

        if doc.type == DocumentAchat.TypeDocument.BON_COMMANDE:
            return Response(
                {"detail": "Un bon de commande ne passe pas par l'approbation de facture fournisseur."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if doc.status not in {DocumentAchat.Statut.BROUILLON, DocumentAchat.Statut.A_APPROUVER}:
            return Response(
                {"detail": f"Ce document ne peut pas être approuvé depuis le statut « {doc.status} »."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        total_base = convertir_centimes_base_decimal(doc.total_cents, doc.exchange_rate)
        if membre.role not in ROLES_COMPTABILITE:
            if total_base > int(doc.entreprise.expense_approval_threshold_cents or 0):
                return Response(
                    {"detail": "Le montant dépasse le seuil d'approbation de l'entreprise : validation comptable ou direction requise."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            if membre.approval_limit_cents is not None and total_base > membre.approval_limit_cents:
                return Response(
                    {"detail": "Le montant dépasse votre plafond d'approbation."},
                    status=status.HTTP_403_FORBIDDEN,
                )

        doc.status = DocumentAchat.Statut.APPROUVEE
        doc.save(update_fields=["status"])
        JournalAudit.enregistrer_scelle(
            entreprise=doc.entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=membre.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Document d'achat",
            entity_id=str(doc.id),
            entity_label=doc.number,
            after_summary="Approuvé pour paiement",
        )
        self._comptabiliser_document(doc, request)
        return Response(DocumentAchatSerializer(doc).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def annuler(self, request, pk=None):
        doc = DocumentAchat.objects.select_for_update().get(pk=self.get_object().pk)
        if doc.status in STATUTS_ACHAT_VERROUILLES or doc.journal_entry_id is not None:
            return Response(
                {
                    "detail": (
                        "Document approuvé, comptabilisé ou payé : l'annulation directe est interdite. "
                        "Utilisez un avoir fournisseur ou une extourne."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        doc.status = DocumentAchat.Statut.ANNULEE
        doc.save(update_fields=["status"])
        JournalAudit.enregistrer_scelle(
            entreprise=doc.entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Document d'achat",
            entity_id=str(doc.id),
            entity_label=doc.number,
            after_summary="Annulé avant approbation/comptabilisation",
        )
        return Response(DocumentAchatSerializer(doc).data)


class PaiementFournisseurViewSet(BaseEntrepriseViewSet):
    queryset = PaiementFournisseur.objects.select_related("vendor")
    serializer_class = PaiementFournisseurSerializer
    permission_classes = [PeutGererAchats]

    def perform_destroy(self, instance):
        raise ValidationError(
            "Un paiement fournisseur enregistré est verrouillé et ne peut pas être supprimé ; utilisez une extourne comptable."
        )


class NoteFraisEmployeViewSet(BaseEntrepriseViewSet):
    queryset = NoteFraisEmploye.objects.all()
    serializer_class = NoteFraisEmployeSerializer
    permission_classes = [PeutSoumettreNoteFrais]
    filterset_fields = ["status", "employee_id"]

    def perform_destroy(self, instance):
        if instance.status in {
            NoteFraisEmploye.Statut.APPROUVEE,
            NoteFraisEmploye.Statut.REMBOURSEE,
            NoteFraisEmploye.Statut.REFUSEE,
        }:
            raise ValidationError("Une note de frais déjà traitée est verrouillée et ne peut pas être supprimée.")
        super().perform_destroy(instance)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def approuver(self, request, pk=None):
        if request.membre_entreprise.role not in (ROLES_ACHATS | ROLES_COMPTABILITE):
            return Response({"detail": "Rôle insuffisant pour approuver cette note de frais."}, status=status.HTTP_403_FORBIDDEN)
        note = NoteFraisEmploye.objects.select_for_update().get(pk=self.get_object().pk)
        if note.status not in {NoteFraisEmploye.Statut.BROUILLON, NoteFraisEmploye.Statut.SOUMISE}:
            return Response(
                {"detail": f"Impossible d'approuver une note de frais en statut « {note.status} »."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        note.status = NoteFraisEmploye.Statut.APPROUVEE
        note.save(update_fields=["status"])
        JournalAudit.enregistrer_scelle(
            entreprise=note.entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Note de frais",
            entity_id=str(note.id),
            entity_label=note.number,
            after_summary="Note de frais approuvée",
        )
        return Response(NoteFraisEmployeSerializer(note).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def refuser(self, request, pk=None):
        if request.membre_entreprise.role not in (ROLES_ACHATS | ROLES_COMPTABILITE):
            return Response({"detail": "Rôle insuffisant pour refuser cette note de frais."}, status=status.HTTP_403_FORBIDDEN)
        note = NoteFraisEmploye.objects.select_for_update().get(pk=self.get_object().pk)
        if note.status not in {NoteFraisEmploye.Statut.BROUILLON, NoteFraisEmploye.Statut.SOUMISE}:
            return Response(
                {"detail": f"Impossible de refuser une note de frais en statut « {note.status} »."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        note.status = NoteFraisEmploye.Statut.REFUSEE
        note.save(update_fields=["status"])
        return Response(NoteFraisEmployeSerializer(note).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def rembourser(self, request, pk=None):
        if request.membre_entreprise.role not in ROLES_COMPTABILITE:
            return Response({"detail": "Seul un comptable ou administrateur peut rembourser."}, status=status.HTTP_403_FORBIDDEN)
        note = NoteFraisEmploye.objects.select_for_update().get(pk=self.get_object().pk)
        if note.status != NoteFraisEmploye.Statut.APPROUVEE:
            return Response(
                {"detail": "Seule une note de frais explicitement approuvée peut être remboursée."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        bank_account_id = request.data.get("bank_account_id") or note.reimbursed_bank_account_id
        if not bank_account_id:
            return Response({"detail": "Le compte bancaire de remboursement est requis."}, status=status.HTTP_400_BAD_REQUEST)
        banque = CompteBancaire.objects.filter(entreprise=note.entreprise, id=bank_account_id).first()
        if banque is None:
            return Response(
                {"detail": "Compte bancaire introuvable dans l'entreprise active."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        note.status = NoteFraisEmploye.Statut.REMBOURSEE
        note.reimbursed_bank_account_id = banque.id
        note.reimbursed_at = timezone.now()
        note.save(update_fields=["status", "reimbursed_bank_account_id", "reimbursed_at"])
        return Response(NoteFraisEmployeSerializer(note).data)
