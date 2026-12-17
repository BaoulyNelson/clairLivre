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
from apps.noyau.models import Entreprise, Entrepot, EspaceSnapshot, Etablissement, JournalAudit, TauxTaxe
from apps.noyau.permissions import ROLES_ACHATS, ROLES_COMPTABILITE
from apps.noyau.services_snapshot import (
    _projeter_bon_commande,
    _projeter_document_achat,
    _projeter_fournisseur,
    _projeter_paiement_fournisseur,
    _projeter_reception_marchandise,
    _projeter_transaction_bancaire,
    synchroniser_entreprise_snapshot_depuis_sql,
)
from apps.noyau.validators import convertir_centimes_base_decimal
from apps.noyau.views import BaseEntrepriseViewSet
from apps.ventes.models import MouvementStock, Produit
from apps.ventes.services_stock import (
    appliquer_mouvement_stock_sql,
    arrondir_centimes,
    charger_snapshot_verrouille,
    inserer_projections_dans_snapshot,
    parse_date_iso,
    parse_decimal,
    parse_uuid,
    resoudre_compte_sql,
    resoudre_entrepot_sql,
    resoudre_produit_ou_creer_depuis_snapshot,
    resoudre_taux_sql,
    sauvegarder_company_snapshot,
)
from .models import (
    BonCommandeAchat,
    DocumentAchat,
    Fournisseur,
    LigneBonCommande,
    LigneDocumentAchat,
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


def _remplacer_references_fournisseur_snapshot(valeur, ancien_id: str, nouvel_id: str) -> None:
    if isinstance(valeur, dict):
        for cle, contenu in valeur.items():
            if cle == "vendorId" and str(contenu) == ancien_id:
                valeur[cle] = nouvel_id
            else:
                _remplacer_references_fournisseur_snapshot(contenu, ancien_id, nouvel_id)
    elif isinstance(valeur, list):
        for contenu in valeur:
            _remplacer_references_fournisseur_snapshot(contenu, ancien_id, nouvel_id)


def _remplacer_references_po_snapshot(valeur, ancien_id: str, nouvel_id: str) -> None:
    if isinstance(valeur, dict):
        for cle, contenu in valeur.items():
            if cle == "purchaseOrderId" and str(contenu) == ancien_id:
                valeur[cle] = nouvel_id
            else:
                _remplacer_references_po_snapshot(contenu, ancien_id, nouvel_id)
    elif isinstance(valeur, list):
        for contenu in valeur:
            _remplacer_references_po_snapshot(contenu, ancien_id, nouvel_id)


def _resoudre_etablissement_sql(entreprise, identifiant, comp_snap=None):
    if identifiant in (None, ""):
        return None
    uid = parse_uuid(identifiant)
    if uid is not None:
        etab = Etablissement.objects.filter(entreprise=entreprise, id=uid).first()
        if etab is not None:
            return etab
    ident_str = str(identifiant).strip()
    by_code = Etablissement.objects.filter(entreprise=entreprise, code__iexact=ident_str).first()
    if by_code is not None:
        return by_code
    if isinstance(comp_snap, dict):
        loc_snap = next(
            (l for l in (comp_snap.get("locations") or []) if isinstance(l, dict) and str(l.get("id") or "") == ident_str),
            None,
        )
        if loc_snap:
            code = str(loc_snap.get("code") or "SUC-01").strip()[:32]
            ex = Etablissement.objects.filter(entreprise=entreprise, code__iexact=code).first()
            if ex is not None:
                return ex
            return Etablissement.objects.create(
                entreprise=entreprise,
                code=code,
                name=str(loc_snap.get("name") or "Siège Principal")[:120],
                city=str(loc_snap.get("city") or "")[:80],
                address=str(loc_snap.get("address") or ""),
                is_default=bool(loc_snap.get("isDefault", False)),
                is_active=bool(loc_snap.get("isActive", True)),
            )
    return None


class FournisseurViewSet(BaseEntrepriseViewSet):
    queryset = Fournisseur.objects.all()
    serializer_class = FournisseurSerializer
    permission_classes = [PeutGererAchats]
    search_fields = ["code", "name", "email", "nif"]

    @staticmethod
    def _normaliser_donnees(brut, entreprise, comp_snap=None):
        data = deepcopy(brut) if isinstance(brut, dict) else {}
        mapping = {
            "paymentTermsDays": "payment_terms_days",
            "defaultExpenseAccountId": "default_expense_account_id",
            "defaultTaxId": "default_tax_id",
            "subjectToWithholding": "subject_to_withholding",
            "isContractor": "is_contractor",
            "customFields": "custom_fields",
            "isActive": "is_active",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if data.get("default_expense_account_id") in ("", None):
            data["default_expense_account_id"] = None
        elif data.get("default_expense_account_id"):
            acc = resoudre_compte_sql(entreprise, data["default_expense_account_id"], comp_snap=comp_snap)
            data["default_expense_account_id"] = str(acc.id) if acc else None
        if data.get("default_tax_id") in ("", None):
            data["default_tax_id"] = None
        elif data.get("default_tax_id"):
            tax = resoudre_taux_sql(entreprise, data["default_tax_id"], comp_snap=comp_snap)
            data["default_tax_id"] = str(tax.id) if tax else None
        if data.get("currency"):
            data["currency"] = str(data["currency"]).strip().upper()[:3]
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        fournisseur = serializer.save(entreprise=entreprise)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Fournisseur",
            entity_id=str(fournisseur.id),
            entity_label=fournisseur.name,
        )
        inserer_projections_dans_snapshot(entreprise.id, vendor_dict=_projeter_fournisseur(fournisseur))
        return Response(self.get_serializer(fournisseur).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        fournisseur = serializer.save()
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Fournisseur",
            entity_id=str(fournisseur.id),
            entity_label=fournisseur.name,
        )
        inserer_projections_dans_snapshot(entreprise.id, vendor_dict=_projeter_fournisseur(fournisseur))
        return Response(self.get_serializer(fournisseur).data)

    @action(detail=False, methods=["post"], url_path="enregistrer")
    @transaction.atomic
    def enregistrer(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        snap, payload, comp_snap = charger_snapshot_verrouille(entreprise.id)
        raw_id = str(request.data.get("id") or "").strip()
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)

        instance = None
        uid = parse_uuid(raw_id)
        if uid:
            instance = Fournisseur.objects.select_for_update().filter(entreprise=entreprise, id=uid).first()
        if instance is None and donnees.get("code"):
            instance = Fournisseur.objects.select_for_update().filter(
                entreprise=entreprise, code__iexact=str(donnees["code"]).strip()
            ).first()

        est_creation = instance is None
        serializer = (
            self.get_serializer(instance, data=donnees, partial=True)
            if instance is not None
            else self.get_serializer(data=donnees)
        )
        serializer.is_valid(raise_exception=True)
        fournisseur = serializer.save(entreprise=entreprise) if est_creation else serializer.save()

        if snap is not None and raw_id and raw_id != str(fournisseur.id) and comp_snap:
            _remplacer_references_fournisseur_snapshot(comp_snap, raw_id, str(fournisseur.id))
            comp_snap["vendors"] = [
                _projeter_fournisseur(fournisseur)
                if isinstance(v, dict) and str(v.get("id") or "") in {raw_id, str(fournisseur.id)}
                else v
                for v in (comp_snap.get("vendors") or [])
            ]
            sauvegarder_company_snapshot(snap, payload, entreprise.id, comp_snap)
        else:
            inserer_projections_dans_snapshot(entreprise.id, vendor_dict=_projeter_fournisseur(fournisseur))

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION if est_creation else JournalAudit.Action.MODIFICATION,
            entity_type="Fournisseur",
            entity_id=str(fournisseur.id),
            entity_label=fournisseur.name,
        )
        return Response(
            {
                **self.get_serializer(fournisseur).data,
                "legacyIdReplaced": raw_id if (raw_id and raw_id != str(fournisseur.id)) else None,
            },
            status=status.HTTP_201_CREATED if est_creation else status.HTTP_200_OK,
        )


class BonCommandeAchatViewSet(BaseEntrepriseViewSet):
    queryset = BonCommandeAchat.objects.select_related("vendor").prefetch_related("lines")
    serializer_class = BonCommandeAchatSerializer
    permission_classes = [PeutGererAchats]
    filterset_fields = ["status", "vendor"]

    @staticmethod
    def _normaliser_donnees(brut, entreprise, comp_snap=None):
        data = deepcopy(brut) if isinstance(brut, dict) else {}
        mapping = {
            "vendorId": "vendor",
            "warehouseId": "warehouse_id",
            "locationId": "location_id",
            "expectedDate": "expected_date",
            "exchangeRate": "exchange_rate",
            "subtotalCents": "subtotal_cents",
            "taxTotalCents": "tax_total_cents",
            "totalCents": "total_cents",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)

        if data.get("vendor") and not parse_uuid(data["vendor"]):
            data["vendor"] = DocumentAchatViewSet()._resoudre_fournisseur_snapshot(
                data["vendor"], entreprise, comp_snap or {}
            )
        if data.get("warehouse_id") in ("", None):
            data["warehouse_id"] = None
        elif data.get("warehouse_id"):
            ent = resoudre_entrepot_sql(entreprise, data["warehouse_id"], comp_snap=comp_snap)
            data["warehouse_id"] = str(ent.id) if ent else None
        if data.get("location_id") in ("", None):
            data["location_id"] = None
        elif data.get("location_id"):
            etab = _resoudre_etablissement_sql(entreprise, data["location_id"], comp_snap=comp_snap)
            data["location_id"] = str(etab.id) if etab else None

        if isinstance(data.get("lines"), list):
            lignes_norm = []
            for l in data["lines"]:
                if not isinstance(l, dict):
                    lignes_norm.append(l)
                    continue
                it = dict(l)
                for camel, snake in {
                    "productId": "product_id",
                    "qtyOrdered": "qty_ordered",
                    "qtyReceived": "qty_received",
                    "unitCostCents": "unit_cost_cents",
                    "taxRateId": "tax_rate_id",
                    "accountId": "account_id",
                }.items():
                    if camel in it and snake not in it:
                        it[snake] = it.pop(camel)
                if it.get("product_id") in ("", None):
                    it["product_id"] = None
                elif it.get("product_id"):
                    prod = resoudre_produit_ou_creer_depuis_snapshot(entreprise, it["product_id"], comp_snap=comp_snap)
                    it["product_id"] = str(prod.id) if prod else None
                if it.get("tax_rate_id") in ("", None):
                    it["tax_rate_id"] = None
                elif it.get("tax_rate_id"):
                    tax = resoudre_taux_sql(entreprise, it["tax_rate_id"], comp_snap=comp_snap)
                    it["tax_rate_id"] = str(tax.id) if tax else None
                if it.get("account_id") in ("", None):
                    it["account_id"] = None
                elif it.get("account_id"):
                    acc = resoudre_compte_sql(entreprise, it["account_id"], comp_snap=comp_snap)
                    it["account_id"] = str(acc.id) if acc else None
                lignes_norm.append(it)
            data["lines"] = lignes_norm
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        po = serializer.save(entreprise=entreprise)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Bon de commande",
            entity_id=str(po.id),
            entity_label=po.number,
        )
        inserer_projections_dans_snapshot(entreprise.id, purchase_order_dict=_projeter_bon_commande(po))
        return Response(self.get_serializer(po).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        po = serializer.save()
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Bon de commande",
            entity_id=str(po.id),
            entity_label=po.number,
        )
        inserer_projections_dans_snapshot(entreprise.id, purchase_order_dict=_projeter_bon_commande(po))
        return Response(self.get_serializer(po).data)

    @action(detail=False, methods=["post"], url_path="enregistrer")
    @transaction.atomic
    def enregistrer(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        snap, payload, comp_snap = charger_snapshot_verrouille(entreprise.id)
        raw_id = str(request.data.get("id") or "").strip()
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)

        instance = None
        uid = parse_uuid(raw_id)
        if uid:
            instance = BonCommandeAchat.objects.select_for_update().filter(entreprise=entreprise, id=uid).first()
        if instance is None and donnees.get("number"):
            instance = BonCommandeAchat.objects.select_for_update().filter(
                entreprise=entreprise, number=str(donnees["number"]).strip()
            ).first()

        est_creation = instance is None
        if instance is not None:
            donnees.pop("status", None)
        serializer = (
            self.get_serializer(instance, data=donnees, partial=True)
            if instance is not None
            else self.get_serializer(data=donnees)
        )
        serializer.is_valid(raise_exception=True)
        po = serializer.save(entreprise=entreprise) if est_creation else serializer.save()

        if snap is not None and raw_id and raw_id != str(po.id) and comp_snap:
            _remplacer_references_po_snapshot(comp_snap, raw_id, str(po.id))
            comp_snap["purchaseOrders"] = [
                _projeter_bon_commande(po)
                if isinstance(p, dict) and str(p.get("id") or "") in {raw_id, str(po.id)}
                else p
                for p in (comp_snap.get("purchaseOrders") or [])
            ]
            sauvegarder_company_snapshot(snap, payload, entreprise.id, comp_snap)
        else:
            inserer_projections_dans_snapshot(entreprise.id, purchase_order_dict=_projeter_bon_commande(po))

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION if est_creation else JournalAudit.Action.MODIFICATION,
            entity_type="Bon de commande",
            entity_id=str(po.id),
            entity_label=po.number,
        )
        return Response(
            self.get_serializer(po).data,
            status=status.HTTP_201_CREATED if est_creation else status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def envoyer(self, request, pk=None):
        Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        po = BonCommandeAchat.objects.select_for_update().get(pk=self.get_object().pk)
        if po.status != BonCommandeAchat.Statut.BROUILLON:
            return Response({"detail": "Seul un bon de commande en brouillon peut être envoyé."}, status=status.HTTP_400_BAD_REQUEST)
        po.status = BonCommandeAchat.Statut.ENVOYE
        po.save(update_fields=["status"])
        inserer_projections_dans_snapshot(po.entreprise_id, purchase_order_dict=_projeter_bon_commande(po))
        return Response(self.get_serializer(po).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def annuler(self, request, pk=None):
        Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        po = BonCommandeAchat.objects.select_for_update().get(pk=self.get_object().pk)
        if po.status in {BonCommandeAchat.Statut.RECU, BonCommandeAchat.Statut.FACTURE, BonCommandeAchat.Statut.ANNULE}:
            return Response({"detail": "Ce bon de commande ne peut pas être annulé."}, status=status.HTTP_400_BAD_REQUEST)
        po.status = BonCommandeAchat.Statut.ANNULE
        po.save(update_fields=["status"])
        JournalAudit.enregistrer_scelle(
            entreprise=po.entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Bon de commande",
            entity_id=str(po.id),
            entity_label=po.number,
            after_summary="Annulé",
        )
        inserer_projections_dans_snapshot(po.entreprise_id, purchase_order_dict=_projeter_bon_commande(po))
        return Response(self.get_serializer(po).data)

    @action(detail=True, methods=["post"], url_path="convertir-en-facture")
    @transaction.atomic
    def convertir_en_facture(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        po = BonCommandeAchat.objects.select_for_update().prefetch_related("lines").get(pk=self.get_object().pk)
        if po.status in {BonCommandeAchat.Statut.FACTURE, BonCommandeAchat.Statut.ANNULE} or po.converted_bill_id is not None:
            return Response({"detail": "Ce bon de commande est déjà facturé ou annulé."}, status=status.HTTP_400_BAD_REQUEST)

        date_fact = parse_date_iso(request.data.get("date"))
        due_date = date_fact + timezone.timedelta(days=int(po.vendor.payment_terms_days or 30))
        prefix = entreprise.bill_prefix or "ACH"
        numero_fact = f"{prefix}-{date_fact.year}-{uuid.uuid4().hex[:5].upper()}"
        taux = Decimal(str(po.exchange_rate or "1"))

        po_lignes = list(po.lines.all())
        if not po_lignes:
            return Response({"detail": "Le bon de commande ne contient aucune ligne."}, status=status.HTTP_400_BAD_REQUEST)

        lignes_doc = []
        sub_tot = 0
        tax_tot = 0
        tax_ids = [l.tax_rate_id for l in po_lignes if l.tax_rate_id]
        taux_map = {t.id: t for t in TauxTaxe.objects.filter(entreprise=entreprise, id__in=tax_ids)}
        for l in po_lignes:
            sub = arrondir_centimes(Decimal(l.qty_ordered) * Decimal(l.unit_cost_cents))
            tr = taux_map.get(l.tax_rate_id)
            tax_pct = Decimal(str(tr.rate_percent)) if tr else Decimal("0")
            tax_cents = arrondir_centimes(Decimal(sub) * tax_pct / Decimal("100"))
            sub_tot += sub
            tax_tot += tax_cents
            lignes_doc.append((l, sub, tax_cents, sub + tax_cents))

        facture = DocumentAchat.objects.create(
            entreprise=entreprise,
            type=DocumentAchat.TypeDocument.FACTURE_FOURNISSEUR,
            number=numero_fact,
            vendor=po.vendor,
            purchase_order_id=po.id,
            location_id=po.location_id,
            date=date_fact,
            due_date=due_date,
            currency=po.currency,
            exchange_rate=taux,
            subtotal_cents=sub_tot,
            tax_total_cents=tax_tot,
            withholding_cents=0,
            total_cents=sub_tot + tax_tot,
            paid_cents=0,
            status=DocumentAchat.Statut.APPROUVEE,
            notes=f"Facture générée depuis bon de commande {po.number}",
        )
        for l, sub, tax_cents, tot in lignes_doc:
            LigneDocumentAchat.objects.create(
                document=facture,
                product_id=l.product_id,
                description=l.description,
                quantity=l.qty_ordered,
                unit_price_cents=l.unit_cost_cents,
                discount_percent=Decimal("0"),
                tax_rate_id=l.tax_rate_id,
                account_id=l.account_id,
                location_id=po.location_id,
                subtotal_cents=sub,
                tax_cents=tax_cents,
                total_cents=tot,
            )

        deja_recu = any(Decimal(l.qty_received) > 0 for l in po_lignes)
        doc_view = DocumentAchatViewSet()
        if deja_recu:
            _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
            compte_fnp = resoudre_compte_sql(entreprise, ("2180", "P4-2180", "2100", "P4-2100"), comp_snap=comp_snap)
            compte_fourn = resoudre_compte_sql(entreprise, ("2100", "P4-2100"), comp_snap=comp_snap)
            if compte_fnp is None or compte_fourn is None:
                raise ValidationError("Les comptes fournisseurs (2100) ou factures non parvenues (2180) sont manquants.")

            lignes_ecriture = []
            somme_debits_base = 0
            for ligne_doc, po_ligne in zip(facture.lines.all(), po_lignes):
                sous_total_base = convertir_centimes_base_decimal(ligne_doc.subtotal_cents, taux)
                ligne_deja_recue = Decimal(po_ligne.qty_received) > 0
                compte_cible = (
                    compte_fnp
                    if ligne_deja_recue
                    else (
                        resoudre_compte_sql(entreprise, ligne_doc.account_id, comp_snap=comp_snap)
                        or resoudre_compte_sql(entreprise, ("6140", "P4-6140"), comp_snap=comp_snap)
                    )
                )
                if compte_cible is None:
                    raise ValidationError(f"Compte comptable manquant pour la ligne « {ligne_doc.description} ».")
                somme_debits_base += sous_total_base
                lignes_ecriture.append(
                    {
                        "account": compte_cible,
                        "account_code": compte_cible.code,
                        "account_name": compte_cible.name,
                        "description": f"{'Apurement réception BC' if ligne_deja_recue else 'Charge BC'} — {ligne_doc.description}",
                        "debit_cents": sous_total_base,
                        "credit_cents": 0,
                        "currency": facture.currency,
                        "exchange_rate": taux,
                        "contact_id": str(facture.vendor_id),
                        "contact_name": facture.vendor.name,
                        "location_id": str(facture.location_id or ""),
                    }
                )
                if ligne_doc.tax_cents > 0:
                    taxe = taux_map.get(ligne_doc.tax_rate_id)
                    compte_taxe = resoudre_compte_sql(
                        entreprise,
                        (taxe.deductible_account_code, "1410", "P4-1410") if taxe else ("1410", "P4-1410"),
                        comp_snap=comp_snap,
                    )
                    if compte_taxe is None:
                        raise ValidationError("Le compte de taxe déductible (1410) n'est pas configuré.")
                    taxe_base = convertir_centimes_base_decimal(ligne_doc.tax_cents, taux)
                    somme_debits_base += taxe_base
                    lignes_ecriture.append(
                        {
                            "account": compte_taxe,
                            "account_code": compte_taxe.code,
                            "account_name": compte_taxe.name,
                            "description": f"{taxe.name if taxe else 'Taxe déductible'} — {facture.number}",
                            "debit_cents": taxe_base,
                            "credit_cents": 0,
                            "currency": facture.currency,
                            "exchange_rate": taux,
                            "tax_rate_id": str(ligne_doc.tax_rate_id or ""),
                        }
                    )

            total_base = convertir_centimes_base_decimal(facture.total_cents, taux)
            ecart_arrondi = total_base - somme_debits_base
            if ecart_arrondi != 0:
                lignes_ecriture.append(
                    {
                        "account": compte_fnp,
                        "account_code": compte_fnp.code,
                        "account_name": compte_fnp.name,
                        "description": f"Ajustement d'arrondi — {facture.number}",
                        "debit_cents": max(0, ecart_arrondi),
                        "credit_cents": max(0, -ecart_arrondi),
                        "currency": entreprise.primary_currency,
                    }
                )
            lignes_ecriture.append(
                {
                    "account": compte_fourn,
                    "account_code": compte_fourn.code,
                    "account_name": compte_fourn.name,
                    "description": f"Facture fournisseur {facture.number} (BC {po.number}) — {po.vendor.name}",
                    "debit_cents": 0,
                    "credit_cents": total_base,
                    "currency": facture.currency,
                    "exchange_rate": taux,
                    "contact_id": str(facture.vendor_id),
                    "contact_name": po.vendor.name,
                    "location_id": str(facture.location_id or ""),
                }
            )
            try:
                ecriture = EcritureComptable.comptabiliser_avec_lignes(
                    entreprise=entreprise,
                    entry_number=f"AC-{facture.number}",
                    date=facture.date,
                    journal="AC",
                    reference=facture.number,
                    memo=f"Facture fournisseur {facture.number} issue du BC {po.number} ({po.vendor.name})",
                    source_type="facture_fournisseur",
                    source_id=str(facture.id),
                    created_by=request.user.full_name or request.user.email,
                    lignes_data=lignes_ecriture,
                )
            except DjangoValidationError as exc:
                raise ValidationError(exc.messages) from exc

            facture.journal_entry_id = ecriture.id
            facture.save(update_fields=["journal_entry_id"])
            po.status = BonCommandeAchat.Statut.FACTURE
            po.converted_bill_id = facture.id
            po.save(update_fields=["status", "converted_bill_id"])

            JournalAudit.enregistrer_scelle(
                entreprise=entreprise,
                user_id=str(request.user.id),
                user_name=request.user.full_name or request.user.email,
                user_role=request.membre_entreprise.role,
                action=JournalAudit.Action.CREATION,
                entity_type="Facture fournisseur (BC)",
                entity_id=str(facture.id),
                entity_label=facture.number,
                after_summary=f"Apurement BC {po.number}",
            )
            inserer_projections_dans_snapshot(
                entreprise.id,
                ecriture=ecriture,
                purchase_doc_dict=_projeter_document_achat(facture),
                purchase_order_dict=_projeter_bon_commande(po),
            )
        else:
            doc_view._comptabiliser_document(facture, request)
            po.status = BonCommandeAchat.Statut.FACTURE
            po.converted_bill_id = facture.id
            po.save(update_fields=["status", "converted_bill_id"])
            inserer_projections_dans_snapshot(
                entreprise.id,
                purchase_order_dict=_projeter_bon_commande(po),
            )

        return Response(
            {
                "ok": True,
                "billId": str(facture.id),
                "billNumber": facture.number,
                "bill": DocumentAchatSerializer(facture).data,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["post"], url_path="retour-fournisseur")
    @transaction.atomic
    def retour_fournisseur(self, request, pk=None):
        """Enregistre un retour fournisseur sur un bon de commande reçu : sortie stock + avoir fournisseur + écriture GL."""
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        po = BonCommandeAchat.objects.select_for_update().filter(entreprise=entreprise, pk=pk).first()
        if po is None:
            return Response({"detail": "Bon de commande introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if po.status in {BonCommandeAchat.Statut.BROUILLON, BonCommandeAchat.Statut.ANNULE}:
            return Response({"detail": "Ce bon de commande ne peut pas faire l'objet d'un retour fournisseur."}, status=status.HTTP_400_BAD_REQUEST)

        po_lignes = list(po.lines.select_for_update().all())
        raw_line_id = request.data.get("lineId") or request.data.get("line_id")
        raw_product_id = request.data.get("productId") or request.data.get("product_id")
        ligne_cible = next(
            (
                l
                for l in po_lignes
                if (raw_line_id and str(l.id) == str(raw_line_id))
                or (raw_product_id and l.product_id and str(l.product_id) == str(raw_product_id))
            ),
            None,
        )
        if ligne_cible is None:
            return Response({"detail": "Ligne de bon de commande introuvable."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            qte_retour = parse_decimal(request.data.get("quantity"), Decimal("0"))
        except Exception:
            qte_retour = Decimal("0")
        if qte_retour <= 0:
            return Response({"detail": "La quantité retournée doit être strictement positive."}, status=status.HTTP_400_BAD_REQUEST)
        if qte_retour > Decimal(ligne_cible.qty_received):
            return Response(
                {"detail": f"Quantité retournée ({qte_retour}) supérieure à la quantité reçue ({ligne_cible.qty_received})."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        reason = str(request.data.get("reason") or "Retour fournisseur marchandise").strip()[:255]
        date_retour = parse_date_iso(request.data.get("date"))
        wh_raw = request.data.get("warehouseId") or request.data.get("warehouse_id") or po.warehouse_id
        wh_sql = resoudre_entrepot_sql(entreprise, wh_raw, comp_snap=comp_snap)
        wh_uuid = wh_sql.id if wh_sql else None
        taux = Decimal(str(po.exchange_rate or "1"))

        prod = (
            resoudre_produit_ou_creer_depuis_snapshot(entreprise, ligne_cible.product_id, comp_snap=comp_snap)
            if ligne_cible.product_id
            else None
        )
        if prod is not None and prod.track_inventory and prod.type != Produit.TypeProduit.SERVICE:
            dispo = Decimal(prod.stock_qty) - Decimal(getattr(prod, "reserved_qty", 0) or 0)
            if dispo < qte_retour:
                return Response(
                    {"detail": f"Stock disponible insuffisant ({dispo}) pour retourner {qte_retour} unité(s)."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        sub_ret = arrondir_centimes(qte_retour * Decimal(ligne_cible.unit_cost_cents))
        tax_pct = Decimal("0")
        if ligne_cible.tax_rate_id:
            tr = TauxTaxe.objects.filter(entreprise=entreprise, id=ligne_cible.tax_rate_id).first()
            if tr:
                tax_pct = Decimal(str(tr.rate_percent))
        tax_ret = arrondir_centimes(Decimal(sub_ret) * tax_pct / Decimal("100"))
        tot_ret = sub_ret + tax_ret
        num_rfa = f"AVF-{date_retour.year}-{uuid.uuid4().hex[:5].upper()}"

        avoir = DocumentAchat.objects.create(
            entreprise=entreprise,
            type=DocumentAchat.TypeDocument.AVOIR_FOURNISSEUR,
            number=num_rfa,
            vendor=po.vendor,
            purchase_order_id=po.id,
            location_id=po.location_id,
            date=date_retour,
            due_date=date_retour,
            currency=po.currency,
            exchange_rate=taux,
            subtotal_cents=sub_ret,
            tax_total_cents=tax_ret,
            withholding_cents=0,
            total_cents=tot_ret,
            paid_cents=0,
            status=DocumentAchat.Statut.APPROUVEE,
            notes=f"Retour fournisseur sur BC {po.number} — {reason}",
        )
        LigneDocumentAchat.objects.create(
            document=avoir,
            product_id=prod.id if prod else ligne_cible.product_id,
            description=ligne_cible.description,
            quantity=qte_retour,
            unit_price_cents=ligne_cible.unit_cost_cents,
            discount_percent=Decimal("0"),
            tax_rate_id=ligne_cible.tax_rate_id,
            account_id=ligne_cible.account_id,
            location_id=po.location_id,
            subtotal_cents=sub_ret,
            tax_cents=tax_ret,
            total_cents=tot_ret,
        )

        # Comptabilisation avoir fournisseur (Débit Fournisseurs/FNP, Crédit Stock/Charge + TVA déductible)
        compte_debit = resoudre_compte_sql(
            entreprise,
            ("2100", "P4-2100") if po.status == BonCommandeAchat.Statut.FACTURE else ("2180", "P4-2180", "2100", "P4-2100"),
            comp_snap=comp_snap,
        )
        compte_stock = (
            resoudre_compte_sql(entreprise, prod.inventory_account_id, comp_snap=comp_snap)
            if (prod and prod.track_inventory and prod.inventory_account_id)
            else None
        ) or resoudre_compte_sql(entreprise, ("1300", "P4-1300", "1400", "3100", "6140"), comp_snap=comp_snap)
        ecriture = None
        if compte_debit and compte_stock and tot_ret > 0:
            sub_base = convertir_centimes_base_decimal(sub_ret, taux)
            tax_base = convertir_centimes_base_decimal(tax_ret, taux)
            tot_base = sub_base + tax_base
            lignes_gl = [
                {
                    "account": compte_debit,
                    "account_code": compte_debit.code,
                    "account_name": compte_debit.name,
                    "description": f"Retour fournisseur {num_rfa} — BC {po.number}",
                    "debit_cents": tot_base,
                    "credit_cents": 0,
                    "currency": po.currency,
                    "exchange_rate": taux,
                    "contact_id": str(po.vendor_id),
                    "contact_name": po.vendor.name,
                },
                {
                    "account": compte_stock,
                    "account_code": compte_stock.code,
                    "account_name": compte_stock.name,
                    "description": f"Sortie retour {ligne_cible.description}",
                    "debit_cents": 0,
                    "credit_cents": sub_base,
                    "currency": po.currency,
                    "exchange_rate": taux,
                    "contact_id": str(po.vendor_id),
                    "contact_name": po.vendor.name,
                },
            ]
            if tax_base > 0:
                compte_taxe = resoudre_compte_sql(entreprise, ("1410", "P4-1410"), comp_snap=comp_snap)
                if compte_taxe:
                    lignes_gl.append(
                        {
                            "account": compte_taxe,
                            "account_code": compte_taxe.code,
                            "account_name": compte_taxe.name,
                            "description": f"Régularisation TVA retour {num_rfa}",
                            "debit_cents": 0,
                            "credit_cents": tax_base,
                            "currency": po.currency,
                            "exchange_rate": taux,
                        }
                    )
                else:
                    lignes_gl[1]["credit_cents"] = tot_base
            try:
                ecriture = EcritureComptable.comptabiliser_avec_lignes(
                    entreprise=entreprise,
                    entry_number=f"AC-{num_rfa}",
                    date=date_retour,
                    journal="AC",
                    reference=num_rfa,
                    memo=f"Retour fournisseur {num_rfa} sur BC {po.number} ({po.vendor.name})",
                    source_type="avoir_fournisseur",
                    source_id=str(avoir.id),
                    created_by=request.user.full_name or request.user.email,
                    lignes_data=lignes_gl,
                )
                avoir.journal_entry_id = ecriture.id
                avoir.save(update_fields=["journal_entry_id"])
            except DjangoValidationError as exc:
                raise ValidationError(exc.messages) from exc

        ligne_cible.qty_received = max(Decimal("0"), Decimal(ligne_cible.qty_received) - qte_retour)
        ligne_cible.save(update_fields=["qty_received"])

        mvt = None
        prod_maj = None
        if prod is not None and prod.track_inventory and prod.type != Produit.TypeProduit.SERVICE:
            cout_unit_base = convertir_centimes_base_decimal(ligne_cible.unit_cost_cents, taux)
            cout_tot_base = convertir_centimes_base_decimal(sub_ret, taux)
            p_maj, mvt = appliquer_mouvement_stock_sql(
                entreprise,
                prod,
                type_mvt=MouvementStock.TypeMouvement.SORTIE,
                qty_delta=-qte_retour,
                qty_mouvement=qte_retour,
                unit_cost_cents=cout_unit_base,
                total_cost_cents=cout_tot_base,
                date_mvt=date_retour,
                reference=num_rfa,
                reason=f"Retour fournisseur BC {po.number} : {reason}",
                warehouse_id=wh_uuid,
                journal_entry_id=ecriture.id if ecriture else None,
                maj_cmup=False,
            )
            prod_maj = Produit.objects.prefetch_related("codes_barres").get(pk=p_maj.pk)

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Retour fournisseur",
            entity_id=str(avoir.id),
            entity_label=num_rfa,
            after_summary=f"BC {po.number} · -{qte_retour} {ligne_cible.description}",
        )
        inserer_projections_dans_snapshot(
            entreprise.id,
            produits=[prod_maj] if prod_maj else None,
            mouvements=[mvt] if mvt else None,
            ecriture=ecriture,
            purchase_doc_dict=_projeter_document_achat(avoir),
            purchase_order_dict=_projeter_bon_commande(po),
        )
        return Response(
            {
                "ok": True,
                "returnNumber": num_rfa,
                "creditNote": _projeter_document_achat(avoir),
                "purchaseOrder": _projeter_bon_commande(po),
                "journalEntryId": str(ecriture.id) if ecriture else None,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=["post"], url_path="reapprovisionnement")
    @transaction.atomic
    def reapprovisionnement(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        articles_bas = [
            p
            for p in Produit.objects.select_for_update()
            .filter(entreprise=entreprise, track_inventory=True, is_active=True)
            .order_by("name")
            if Decimal(p.stock_qty) <= Decimal(p.reorder_point)
        ]
        if not articles_bas:
            return Response(
                {"detail": "Aucun article sous son seuil de réapprovisionnement."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        vendor_raw = request.data.get("vendorId") or request.data.get("vendor_id")
        fournisseur = None
        if vendor_raw:
            vid = DocumentAchatViewSet()._resoudre_fournisseur_snapshot(vendor_raw, entreprise, comp_snap)
            fournisseur = Fournisseur.objects.filter(entreprise=entreprise, id=vid).first()
        if fournisseur is None:
            fournisseur = Fournisseur.objects.filter(entreprise=entreprise, is_active=True).order_by("name").first()
        if fournisseur is None and comp_snap.get("vendors"):
            first_v = comp_snap["vendors"][0]
            if isinstance(first_v, dict) and first_v.get("id"):
                vid = DocumentAchatViewSet()._resoudre_fournisseur_snapshot(first_v["id"], entreprise, comp_snap)
                fournisseur = Fournisseur.objects.filter(entreprise=entreprise, id=vid).first()
        if fournisseur is None:
            return Response({"detail": "Aucun fournisseur configuré."}, status=status.HTTP_400_BAD_REQUEST)

        wh_def = resoudre_entrepot_sql(entreprise, request.data.get("warehouseId"), comp_snap=comp_snap)
        etab_def = Etablissement.objects.filter(entreprise=entreprise, is_default=True).first()
        date_bc = parse_date_iso(request.data.get("date"))
        expected_date = date_bc + timezone.timedelta(days=10)
        num_bc = f"BC-{date_bc.year}-{uuid.uuid4().hex[:5].upper()}"

        lignes_info = []
        sub_tot = 0
        tax_tot = 0
        for p in articles_bas:
            qte_cmd = max(Decimal("5"), Decimal(p.reorder_point) * 2 - Decimal(p.stock_qty))
            cout_u = max(0, int(p.purchase_cost_cents or 100000))
            sub = arrondir_centimes(qte_cmd * Decimal(cout_u))
            tr = TauxTaxe.objects.filter(entreprise=entreprise, id=p.tax_rate_id).first() if p.tax_rate_id else None
            pct = Decimal(str(tr.rate_percent)) if tr else Decimal("0")
            tax_c = arrondir_centimes(Decimal(sub) * pct / Decimal("100"))
            sub_tot += sub
            tax_tot += tax_c
            lignes_info.append((p, qte_cmd, cout_u, tr))

        po = BonCommandeAchat.objects.create(
            entreprise=entreprise,
            number=num_bc,
            vendor=fournisseur,
            warehouse_id=wh_def.id if wh_def else None,
            location_id=etab_def.id if etab_def else None,
            date=date_bc,
            expected_date=expected_date,
            currency=entreprise.primary_currency or "USD",
            exchange_rate=Decimal("1"),
            subtotal_cents=sub_tot,
            tax_total_cents=tax_tot,
            total_cents=sub_tot + tax_tot,
            status=BonCommandeAchat.Statut.BROUILLON,
            notes=f"Réapprovisionnement automatique ({len(articles_bas)} article(s) sous seuil).",
        )
        c_stk_def = resoudre_compte_sql(entreprise, ("1300", "P4-1300"), comp_snap=comp_snap)
        for p, qte_cmd, cout_u, tr in lignes_info:
            LigneBonCommande.objects.create(
                purchase_order=po,
                product_id=p.id,
                description=p.name,
                qty_ordered=qte_cmd,
                qty_received=Decimal("0"),
                unit_cost_cents=cout_u,
                tax_rate_id=tr.id if tr else None,
                account_id=p.inventory_account_id or (c_stk_def.id if c_stk_def else None),
            )
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Bon de commande",
            entity_id=str(po.id),
            entity_label=po.number,
            after_summary=f"Réapprovisionnement auto ({len(articles_bas)} articles)",
        )
        inserer_projections_dans_snapshot(entreprise.id, purchase_order_dict=_projeter_bon_commande(po))
        return Response({"ok": True, "poCount": 1, "purchaseOrder": _projeter_bon_commande(po)}, status=status.HTTP_201_CREATED)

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

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)

        raw_po = request.data.get("poId") or request.data.get("purchaseOrderId") or request.data.get("purchase_order")
        po = None
        po_uuid = parse_uuid(raw_po)
        if po_uuid:
            po = BonCommandeAchat.objects.select_for_update().filter(entreprise=entreprise, id=po_uuid).first()
        if po is None and raw_po:
            snap_po = next(
                (p for p in (comp_snap.get("purchaseOrders") or []) if isinstance(p, dict) and str(p.get("id") or "") == str(raw_po)),
                None,
            )
            if snap_po and snap_po.get("number"):
                po = BonCommandeAchat.objects.select_for_update().filter(entreprise=entreprise, number=snap_po["number"]).first()
        if po is None:
            return Response({"detail": "Bon de commande introuvable dans l'entreprise active."}, status=status.HTTP_404_NOT_FOUND)
        if po.status in {BonCommandeAchat.Statut.ANNULE, BonCommandeAchat.Statut.FACTURE}:
            return Response({"detail": "Ce bon de commande ne peut plus être réceptionné."}, status=status.HTTP_400_BAD_REQUEST)

        po_lignes = list(po.lines.select_for_update().all())
        received_by_line = request.data.get("receivedByLine")
        items_brut = request.data.get("items")

        articles_a_recevoir = []
        if isinstance(received_by_line, dict):
            for l in po_lignes:
                req_qte = parse_decimal(received_by_line.get(str(l.id)), Decimal("0"))
                reliquat = max(Decimal("0"), Decimal(l.qty_ordered) - Decimal(l.qty_received))
                qte = min(reliquat, max(Decimal("0"), req_qte))
                if qte > 0:
                    articles_a_recevoir.append((l, qte))
        elif isinstance(items_brut, list):
            for it in items_brut:
                if not isinstance(it, dict):
                    continue
                lid = parse_uuid(it.get("lineId") or it.get("id"))
                pid = parse_uuid(it.get("productId") or it.get("product_id"))
                ligne_cible = next(
                    (
                        l
                        for l in po_lignes
                        if (lid and l.id == lid) or (pid and l.product_id == pid) or (l.description == it.get("description"))
                    ),
                    None,
                )
                if ligne_cible is None:
                    continue
                req_qte = parse_decimal(it.get("qtyReceived") if "qtyReceived" in it else it.get("qty_received"), Decimal("0"))
                reliquat = max(Decimal("0"), Decimal(ligne_cible.qty_ordered) - Decimal(ligne_cible.qty_received))
                qte = min(reliquat, max(Decimal("0"), req_qte))
                if qte > 0:
                    articles_a_recevoir.append((ligne_cible, qte))

        if not articles_a_recevoir:
            return Response({"detail": "Veuillez saisir au moins une quantité reçue positive."}, status=status.HTTP_400_BAD_REQUEST)

        date_recp = parse_date_iso(request.data.get("date"))
        wh_raw = request.data.get("warehouseId") or request.data.get("warehouse_id") or po.warehouse_id
        wh_sql = resoudre_entrepot_sql(entreprise, wh_raw, comp_snap=comp_snap)
        wh_uuid = wh_sql.id if wh_sql else None
        taux = Decimal(str(po.exchange_rate or "1"))
        num_recp = f"REC-{date_recp.year}-{uuid.uuid4().hex[:5].upper()}"

        compte_stock_def = resoudre_compte_sql(entreprise, ("1300", "P4-1300", "1400", "3100", "3700"), comp_snap=comp_snap)
        compte_fnp = resoudre_compte_sql(entreprise, ("2180", "P4-2180", "2100", "P4-2100"), comp_snap=comp_snap)
        if compte_stock_def is None or compte_fnp is None:
            return Response({"detail": "Les comptes 1300 (Stock) ou 2180/2100 (FNP) ne sont pas configurés."}, status=status.HTTP_400_BAD_REQUEST)

        items_json = []
        lignes_ecriture = []
        total_credit_base = 0
        produits_resolus = {}

        for ligne_po, qte_recue in articles_a_recevoir:
            cout_ligne_devise = arrondir_centimes(qte_recue * Decimal(ligne_po.unit_cost_cents))
            cout_base = convertir_centimes_base_decimal(cout_ligne_devise, taux)
            prod = (
                resoudre_produit_ou_creer_depuis_snapshot(entreprise, ligne_po.product_id, comp_snap=comp_snap)
                if ligne_po.product_id
                else None
            )
            if prod is not None:
                produits_resolus[ligne_po.id] = prod
            items_json.append(
                {
                    "productId": str(prod.id) if prod else (str(ligne_po.product_id) if ligne_po.product_id else None),
                    "description": ligne_po.description,
                    "qtyReceived": float(qte_recue),
                    "unitCostCents": int(ligne_po.unit_cost_cents),
                }
            )
            if cout_base > 0:
                compte_cible = (
                    resoudre_compte_sql(entreprise, prod.inventory_account_id, comp_snap=comp_snap)
                    if (prod and prod.track_inventory and prod.inventory_account_id)
                    else None
                ) or compte_stock_def
                lignes_ecriture.append(
                    {
                        "account": compte_cible,
                        "account_code": compte_cible.code,
                        "account_name": compte_cible.name,
                        "description": f"Réception {num_recp} ({qte_recue}) — {ligne_po.description}",
                        "debit_cents": cout_base,
                        "credit_cents": 0,
                        "currency": po.currency,
                        "exchange_rate": taux,
                        "contact_id": str(po.vendor_id),
                        "contact_name": po.vendor.name,
                        "location_id": str(po.location_id or ""),
                    }
                )
                total_credit_base += cout_base

        recp = ReceptionMarchandise.objects.create(
            entreprise=entreprise,
            number=num_recp,
            purchase_order=po,
            purchase_order_number=po.number,
            vendor=po.vendor,
            warehouse_id=wh_uuid,
            date=date_recp,
            items=items_json,
            total_value_base_cents=total_credit_base,
        )

        ecriture = None
        if total_credit_base > 0:
            lignes_ecriture.append(
                {
                    "account": compte_fnp,
                    "account_code": compte_fnp.code,
                    "account_name": compte_fnp.name,
                    "description": f"Factures non parvenues — BC {po.number} ({po.vendor.name})",
                    "debit_cents": 0,
                    "credit_cents": total_credit_base,
                    "currency": po.currency,
                    "exchange_rate": taux,
                    "contact_id": str(po.vendor_id),
                    "contact_name": po.vendor.name,
                    "location_id": str(po.location_id or ""),
                }
            )
            try:
                ecriture = EcritureComptable.comptabiliser_avec_lignes(
                    entreprise=entreprise,
                    entry_number=f"AC-{num_recp}",
                    date=date_recp,
                    journal="AC",
                    reference=num_recp,
                    memo=f"Réception marchandise {num_recp} sur BC {po.number} ({po.vendor.name})",
                    source_type="reception_commande",
                    source_id=str(recp.id),
                    created_by=request.user.full_name or request.user.email,
                    lignes_data=lignes_ecriture,
                )
            except DjangoValidationError as exc:
                raise ValidationError(exc.messages) from exc
            recp.journal_entry_id = ecriture.id
            recp.save(update_fields=["journal_entry_id"])

        produits_maj = []
        mouvements_crees = []
        for ligne_po, qte_recue in articles_a_recevoir:
            ligne_po.qty_received = Decimal(ligne_po.qty_received) + qte_recue
            ligne_po.save(update_fields=["qty_received"])
            prod = produits_resolus.get(ligne_po.id)
            if prod is not None and prod.track_inventory and prod.type != Produit.TypeProduit.SERVICE:
                cout_unit_base = convertir_centimes_base_decimal(ligne_po.unit_cost_cents, taux)
                cout_tot_base = convertir_centimes_base_decimal(
                    arrondir_centimes(qte_recue * Decimal(ligne_po.unit_cost_cents)), taux
                )
                p_maj, mvt = appliquer_mouvement_stock_sql(
                    entreprise,
                    prod,
                    type_mvt=MouvementStock.TypeMouvement.ENTREE,
                    qty_delta=qte_recue,
                    qty_mouvement=qte_recue,
                    unit_cost_cents=cout_unit_base,
                    total_cost_cents=cout_tot_base,
                    date_mvt=date_recp,
                    reference=num_recp,
                    reason=f"Réception BC {po.number}",
                    warehouse_id=wh_uuid,
                    journal_entry_id=ecriture.id if ecriture else None,
                    maj_cmup=True,
                )
                produits_maj.append(Produit.objects.prefetch_related("codes_barres").get(pk=p_maj.pk))
                mouvements_crees.append(mvt)

        tout_recu = all(Decimal(l.qty_received) >= Decimal(l.qty_ordered) for l in po_lignes)
        po.status = BonCommandeAchat.Statut.RECU if tout_recu else BonCommandeAchat.Statut.PARTIELLEMENT_RECU
        po.save(update_fields=["status"])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Réception commande",
            entity_id=str(recp.id),
            entity_label=recp.number,
            after_summary=f"BC {po.number}",
        )
        inserer_projections_dans_snapshot(
            entreprise.id,
            produits=produits_maj or None,
            mouvements=mouvements_crees or None,
            ecriture=ecriture,
            goods_receipt_dict=_projeter_reception_marchandise(recp),
            purchase_order_dict=_projeter_bon_commande(po),
        )
        return Response(ReceptionMarchandiseSerializer(recp).data, status=status.HTTP_201_CREATED)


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
        if donnees.get("location_id"):
            etab = _resoudre_etablissement_sql(entreprise, donnees["location_id"], comp_snap=company)
            donnees["location_id"] = str(etab.id) if etab else None
        lignes = donnees.get("lines")
        if isinstance(lignes, list):
            for ligne in lignes:
                if not isinstance(ligne, dict):
                    continue
                if ligne.get("product_id"):
                    prod = resoudre_produit_ou_creer_depuis_snapshot(
                        entreprise, ligne["product_id"], comp_snap=company
                    )
                    ligne["product_id"] = str(prod.id) if prod else None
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
                if ligne.get("location_id"):
                    etab_l = _resoudre_etablissement_sql(entreprise, ligne["location_id"], comp_snap=company)
                    ligne["location_id"] = str(etab_l.id) if etab_l else None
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
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        taux = Decimal(str(document.exchange_rate or "1"))
        compte_fournisseurs = self._trouver_compte(entreprise, ("2100", "P4-2100"))
        compte_banque = None
        banque = None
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

        est_avoir = document.type == DocumentAchat.TypeDocument.AVOIR_FOURNISSEUR
        maj_stock_autorise = not document.purchase_order_id and document.type in {
            DocumentAchat.TypeDocument.FACTURE_FOURNISSEUR,
            DocumentAchat.TypeDocument.DEPENSE,
            DocumentAchat.TypeDocument.AVOIR_FOURNISSEUR,
        }
        wh_def = resoudre_entrepot_sql(entreprise, None, comp_snap=comp_snap) if maj_stock_autorise else None
        wh_uuid = wh_def.id if wh_def else None

        lignes_ecriture = []
        debits_base = 0
        mvts_stock_a_appliquer = []
        for ligne in document.lines.all():
            prod = (
                Produit.objects.select_for_update().filter(entreprise=entreprise, id=ligne.product_id).first()
                if ligne.product_id
                else None
            )
            est_stockable = bool(prod and prod.track_inventory and prod.type != Produit.TypeProduit.SERVICE)
            compte_charge = (
                CompteComptable.objects.filter(
                    entreprise=entreprise,
                    id=ligne.account_id,
                ).first()
                if ligne.account_id
                else None
            )
            if compte_charge is None and est_stockable:
                compte_charge = (
                    resoudre_compte_sql(entreprise, prod.inventory_account_id, comp_snap=comp_snap)
                    if prod.inventory_account_id
                    else None
                ) or self._trouver_compte(entreprise, ("1300", "P4-1300", "1400", "3100"))
            if compte_charge is None:
                compte_charge = self._trouver_compte(entreprise, ("6140", "P4-6140"))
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
            if maj_stock_autorise and est_stockable:
                qty_dec = Decimal(ligne.quantity)
                unit_cost_base = (
                    arrondir_centimes(Decimal(sous_total_base) / qty_dec)
                    if qty_dec > 0
                    else max(0, int(prod.purchase_cost_cents))
                )
                mvts_stock_a_appliquer.append((prod, qty_dec, unit_cost_base, sous_total_base))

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
        if est_avoir:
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

        produits_maj = []
        mouvements_crees = []
        for prod, qty_dec, unit_cost_base, sous_total_base in mvts_stock_a_appliquer:
            p_maj, mvt = appliquer_mouvement_stock_sql(
                entreprise,
                prod,
                type_mvt=MouvementStock.TypeMouvement.SORTIE if est_avoir else MouvementStock.TypeMouvement.ENTREE,
                qty_delta=-qty_dec if est_avoir else qty_dec,
                qty_mouvement=qty_dec,
                unit_cost_cents=unit_cost_base,
                total_cost_cents=sous_total_base,
                date_mvt=document.date,
                reference=document.number,
                reason=f"{'Retour avoir fournisseur' if est_avoir else 'Achat'} {document.number} — {document.vendor.name}",
                warehouse_id=wh_uuid,
                journal_entry_id=ecriture.id,
                maj_cmup=not est_avoir,
            )
            produits_maj.append(Produit.objects.prefetch_related("codes_barres").get(pk=p_maj.pk))
            mouvements_crees.append(mvt)

        document.journal_entry_id = ecriture.id
        update_fields = ["journal_entry_id"]
        tx_bq = None
        if compte_banque and banque and document.type == DocumentAchat.TypeDocument.DEPENSE:
            document.paid_cents = document.total_cents
            document.status = DocumentAchat.Statut.PAYEE
            update_fields.extend(["paid_cents", "status"])
            tx_bq = TransactionBancaire.objects.create(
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
        inserer_projections_dans_snapshot(
            entreprise.id,
            produits=produits_maj or None,
            mouvements=mouvements_crees or None,
            ecriture=ecriture,
            bank_tx_dict=_projeter_transaction_bancaire(tx_bq) if tx_bq else None,
            purchase_doc_dict=_projeter_document_achat(document),
        )
        return document

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        donnees = deepcopy(request.data)
        comptabiliser = bool(donnees.pop("post_now", False))
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        donnees = self._resoudre_references_legacy(donnees, entreprise)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        self.perform_create(serializer)
        document = serializer.instance
        if comptabiliser and document.status != DocumentAchat.Statut.A_APPROUVER:
            document.status = DocumentAchat.Statut.APPROUVEE
            document.save(update_fields=["status"])
            self._comptabiliser_document(document, request)
        else:
            inserer_projections_dans_snapshot(entreprise.id, purchase_doc_dict=_projeter_document_achat(document))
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
        inserer_projections_dans_snapshot(doc.entreprise_id, purchase_doc_dict=_projeter_document_achat(doc))
        return Response(DocumentAchatSerializer(doc).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def approuver(self, request, pk=None):
        Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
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
        inserer_projections_dans_snapshot(doc.entreprise_id, purchase_doc_dict=_projeter_document_achat(doc))
        return Response(DocumentAchatSerializer(doc).data)

    @action(detail=False, methods=["post"], url_path="encaisser-remboursement")
    @transaction.atomic
    def encaisser_remboursement(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        vc_id = parse_uuid(request.data.get("vendorCreditId") or request.data.get("vendor_credit_id"))
        bank_raw = request.data.get("bankAccountId") or request.data.get("bank_account_id")
        bank_id = parse_uuid(self._resoudre_compte_bancaire_snapshot(bank_raw, entreprise, comp_snap)) if bank_raw else None

        avoir = (
            DocumentAchat.objects.select_for_update()
            .filter(entreprise=entreprise, id=vc_id, type=DocumentAchat.TypeDocument.AVOIR_FOURNISSEUR)
            .first()
            if vc_id
            else None
        )
        banque = CompteBancaire.objects.select_for_update().filter(entreprise=entreprise, id=bank_id).first() if bank_id else None
        if avoir is None or banque is None:
            return Response({"detail": "Avoir fournisseur ou compte bancaire introuvable."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            amount_cents = int(request.data.get("amountCents") or request.data.get("amount_cents") or 0)
        except (TypeError, ValueError):
            amount_cents = 0
        dispo = max(0, avoir.total_cents - (avoir.withholding_cents or 0) - avoir.paid_cents)
        if amount_cents <= 0 or amount_cents > dispo:
            return Response(
                {"detail": "Montant invalide ou supérieur au solde disponible de l'avoir."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        taux = Decimal(str(avoir.exchange_rate or "1"))
        montant_base = convertir_centimes_base_decimal(amount_cents, taux)
        compte_banque_gl = CompteComptable.objects.filter(entreprise=entreprise, id=banque.gl_account_id).first()
        compte_fourn = self._trouver_compte(entreprise, ("2100", "P4-2100"))
        if compte_banque_gl is None or compte_fourn is None:
            return Response({"detail": "Comptes bancaire ou fournisseurs (2100) non configurés."}, status=status.HTTP_400_BAD_REQUEST)

        date_rmb = parse_date_iso(request.data.get("date"))
        ref = str(request.data.get("reference") or f"RMB-FRN-{avoir.number}")[:120]
        try:
            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=f"BQ-RMBF-{date_rmb.year}-{uuid.uuid4().hex[:6].upper()}",
                date=date_rmb,
                journal="BQ",
                reference=ref,
                memo=f"Remboursement / Crédit fournisseur {avoir.number} — {avoir.vendor.name}",
                source_type="remboursement_fournisseur",
                source_id=str(avoir.id),
                created_by=request.user.full_name or request.user.email,
                lignes_data=[
                    {
                        "account": compte_banque_gl,
                        "account_code": compte_banque_gl.code,
                        "account_name": compte_banque_gl.name,
                        "description": f"Encaissement remboursement {avoir.number}",
                        "debit_cents": montant_base,
                        "credit_cents": 0,
                        "currency": banque.currency,
                    },
                    {
                        "account": compte_fourn,
                        "account_code": compte_fourn.code,
                        "account_name": compte_fourn.name,
                        "description": f"Apurement avoir fournisseur {avoir.number}",
                        "debit_cents": 0,
                        "credit_cents": montant_base,
                        "currency": avoir.currency,
                        "contact_id": str(avoir.vendor_id),
                        "contact_name": avoir.vendor.name,
                    },
                ],
            )
        except DjangoValidationError as exc:
            raise ValidationError(exc.messages) from exc

        avoir.paid_cents += amount_cents
        net = max(0, avoir.total_cents - (avoir.withholding_cents or 0))
        avoir.status = DocumentAchat.Statut.PAYEE if avoir.paid_cents >= net else DocumentAchat.Statut.PARTIELLEMENT_PAYEE
        avoir.save(update_fields=["paid_cents", "status"])

        tx_bq = TransactionBancaire.objects.create(
            entreprise=entreprise,
            bank_account=banque,
            date=date_rmb,
            description=f"Crédit/Remboursement {avoir.number} — {avoir.vendor.name}",
            payee_name=avoir.vendor.name,
            amount_cents=amount_cents,
            currency=banque.currency,
            status=TransactionBancaire.Statut.CATEGORISEE,
            matched_doc_id=avoir.id,
            matched_doc_type="avoir_fournisseur",
            category_account_id=compte_fourn.id,
            journal_entry_id=ecriture.id,
            reference=ref,
        )
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Remboursement fournisseur",
            entity_id=str(avoir.id),
            entity_label=avoir.number,
            after_summary=f"{montant_base} cts",
        )
        inserer_projections_dans_snapshot(
            entreprise.id,
            ecriture=ecriture,
            bank_tx_dict=_projeter_transaction_bancaire(tx_bq),
            purchase_doc_dict=_projeter_document_achat(avoir),
        )
        return Response({"ok": True, "journalEntryId": str(ecriture.id)}, status=status.HTTP_201_CREATED)


class PaiementFournisseurViewSet(BaseEntrepriseViewSet):
    queryset = PaiementFournisseur.objects.select_related("vendor")
    serializer_class = PaiementFournisseurSerializer
    permission_classes = [PeutGererAchats]

    @staticmethod
    def _resoudre_donnees_paiement(brut, entreprise):
        donnees = deepcopy(brut) if isinstance(brut, dict) else {}
        for camel, snake in {
            "vendorId": "vendor",
            "bankAccountId": "bank_account_id",
            "amountCents": "amount_cents",
            "exchangeRate": "exchange_rate",
        }.items():
            if camel in donnees and snake not in donnees:
                donnees[snake] = donnees.pop(camel)

        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        doc_helper = DocumentAchatViewSet()
        if donnees.get("vendor") and not parse_uuid(donnees.get("vendor")):
            donnees["vendor"] = doc_helper._resoudre_fournisseur_snapshot(donnees["vendor"], entreprise, comp_snap)
        if donnees.get("bank_account_id") and not parse_uuid(donnees.get("bank_account_id")):
            donnees["bank_account_id"] = doc_helper._resoudre_compte_bancaire_snapshot(
                donnees["bank_account_id"], entreprise, comp_snap
            )
        if isinstance(donnees.get("allocations"), list):
            allocs = []
            for item in donnees["allocations"]:
                if not isinstance(item, dict):
                    allocs.append(item)
                    continue
                it = dict(item)
                raw_doc_id = it.get("documentId") or it.get("document_id")
                if raw_doc_id and not parse_uuid(raw_doc_id):
                    num_cible = it.get("documentNumber")
                    if not num_cible:
                        snap_doc = next(
                            (
                                d
                                for d in (comp_snap.get("purchaseDocuments") or [])
                                if isinstance(d, dict) and str(d.get("id") or "") == str(raw_doc_id)
                            ),
                            None,
                        )
                        num_cible = snap_doc.get("number") if snap_doc else None
                    if num_cible:
                        doc_sql = DocumentAchat.objects.filter(entreprise=entreprise, number=num_cible).first()
                        if doc_sql:
                            it["documentId"] = str(doc_sql.id)
                            it.pop("document_id", None)
                allocs.append(it)
            donnees["allocations"] = allocs

        if "number" not in donnees or not str(donnees.get("number") or "").strip():
            donnees["number"] = f"PMTF-{timezone.localdate().year}-{uuid.uuid4().hex[:6].upper()}"
        return donnees

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        donnees = self._resoudre_donnees_paiement(request.data, entreprise)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        paiement = serializer.save(entreprise=entreprise)

        fournisseur = paiement.vendor
        banque = CompteBancaire.objects.select_for_update().get(entreprise=entreprise, id=paiement.bank_account_id)
        compte_banque_gl = CompteComptable.objects.filter(entreprise=entreprise, id=banque.gl_account_id).first()
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        compte_fourn = resoudre_compte_sql(entreprise, ("2100", "P4-2100"), comp_snap=comp_snap)
        if compte_banque_gl is None or compte_fourn is None:
            raise ValidationError("Le compte de trésorerie ou le compte fournisseurs (2100) n'est pas configuré.")

        taux_paiement = Decimal(str(paiement.exchange_rate or "1"))
        credit_banque_base = convertir_centimes_base_decimal(paiement.amount_cents, taux_paiement)

        lignes_ecriture = []
        debits_base = 0
        montant_alloue = 0
        docs_maj = []

        for alloc in paiement.allocations or []:
            doc_id = alloc.get("documentId")
            montant = int(alloc.get("amountCents") or 0)
            if not doc_id or montant <= 0:
                continue
            doc = DocumentAchat.objects.filter(entreprise=entreprise, id=doc_id).first()
            if doc is None:
                continue
            docs_maj.append(doc)
            net_du = max(0, doc.total_cents - (doc.withholding_cents or 0))
            reste_apres = max(0, net_du - doc.paid_cents)
            reste_avant = reste_apres + montant
            montant_base = (
                convertir_centimes_base_decimal(reste_avant, doc.exchange_rate)
                - convertir_centimes_base_decimal(reste_apres, doc.exchange_rate)
            )
            debits_base += montant_base
            montant_alloue += montant
            lignes_ecriture.append(
                {
                    "account": compte_fourn,
                    "account_code": compte_fourn.code,
                    "account_name": compte_fourn.name,
                    "description": f"Règlement {doc.number} — {fournisseur.name}",
                    "debit_cents": montant_base,
                    "credit_cents": 0,
                    "currency": doc.currency,
                    "foreign_amount_cents": montant,
                    "exchange_rate": doc.exchange_rate,
                    "contact_id": str(fournisseur.id),
                    "contact_name": fournisseur.name,
                }
            )

        avance = paiement.amount_cents - montant_alloue
        if avance > 0:
            compte_avance = resoudre_compte_sql(entreprise, ("1430", "P4-1430", "2100", "P4-2100"), comp_snap=comp_snap) or compte_fourn
            avance_base = convertir_centimes_base_decimal(avance, taux_paiement)
            debits_base += avance_base
            lignes_ecriture.append(
                {
                    "account": compte_avance,
                    "account_code": compte_avance.code,
                    "account_name": compte_avance.name,
                    "description": f"Avance fournisseur — {fournisseur.name}",
                    "debit_cents": avance_base,
                    "credit_cents": 0,
                    "currency": paiement.currency,
                    "foreign_amount_cents": avance,
                    "exchange_rate": taux_paiement,
                    "contact_id": str(fournisseur.id),
                    "contact_name": fournisseur.name,
                }
            )

        ecart_change = debits_base - credit_banque_base
        if ecart_change != 0:
            code_change = "4810" if ecart_change > 0 else "6810"
            compte_change = CompteComptable.objects.filter(entreprise=entreprise, code=code_change).first()
            if compte_change is None:
                raise ValidationError(f"Le compte de change {code_change} est requis pour équilibrer ce paiement.")
            lignes_ecriture.append(
                {
                    "account": compte_change,
                    "account_code": compte_change.code,
                    "account_name": compte_change.name,
                    "description": f"{'Gain' if ecart_change > 0 else 'Perte'} de change — {paiement.number}",
                    "debit_cents": max(0, -ecart_change),
                    "credit_cents": max(0, ecart_change),
                    "currency": entreprise.primary_currency,
                }
            )

        lignes_ecriture.append(
            {
                "account": compte_banque_gl,
                "account_code": compte_banque_gl.code,
                "account_name": compte_banque_gl.name,
                "description": f"Décaissement {paiement.number} — {fournisseur.name}",
                "debit_cents": 0,
                "credit_cents": credit_banque_base,
                "currency": paiement.currency,
                "foreign_amount_cents": paiement.amount_cents,
                "exchange_rate": taux_paiement,
                "contact_id": str(fournisseur.id),
                "contact_name": fournisseur.name,
            }
        )

        try:
            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=f"BQ-{paiement.number}",
                date=paiement.date,
                journal="BQ",
                reference=paiement.number,
                memo=f"Paiement fournisseur {paiement.number} — {fournisseur.name}",
                source_type="paiement_fournisseur",
                source_id=str(paiement.id),
                created_by=request.user.full_name or request.user.email,
                lignes_data=lignes_ecriture,
            )
        except DjangoValidationError as exc:
            raise ValidationError(exc.messages) from exc

        paiement.journal_entry_id = ecriture.id
        paiement.save(update_fields=["journal_entry_id"])

        tx_bq = TransactionBancaire.objects.create(
            entreprise=entreprise,
            bank_account=banque,
            date=paiement.date,
            description=f"Paiement fournisseur {paiement.number} — {fournisseur.name}",
            payee_name=fournisseur.name,
            amount_cents=-paiement.amount_cents,
            currency=banque.currency,
            status=TransactionBancaire.Statut.CATEGORISEE,
            matched_doc_id=docs_maj[0].id if docs_maj else None,
            matched_doc_type="facture_fournisseur" if docs_maj else "",
            category_account_id=compte_fourn.id,
            journal_entry_id=ecriture.id,
            reference=paiement.reference,
        )
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Paiement fournisseur",
            entity_id=str(paiement.id),
            entity_label=paiement.number,
            after_summary=f"{fournisseur.name} · {ecriture.entry_number}",
        )
        inserer_projections_dans_snapshot(
            entreprise.id,
            ecriture=ecriture,
            vendor_payment_dict=_projeter_paiement_fournisseur(paiement),
            bank_tx_dict=_projeter_transaction_bancaire(tx_bq),
        )
        for d in docs_maj:
            inserer_projections_dans_snapshot(entreprise.id, purchase_doc_dict=_projeter_document_achat(d))
        return Response(self.get_serializer(paiement).data, status=status.HTTP_201_CREATED)

    def perform_destroy(self, instance):
        raise ValidationError(
            "Un paiement fournisseur enregistré est verrouillé et ne peut pas être supprimé ; utilisez une extourne comptable."
        )


class NoteFraisEmployeViewSet(BaseEntrepriseViewSet):
    queryset = NoteFraisEmploye.objects.all()
    serializer_class = NoteFraisEmployeSerializer
    permission_classes = [PeutSoumettreNoteFrais]
    filterset_fields = ["status", "employee_id"]

    @staticmethod
    def _normaliser_donnees(brut, entreprise, comp_snap=None):
        from apps.paie_projets.models import Employe

        data = dict(brut) if isinstance(brut, dict) else {}
        mapping = {
            "employeeId": "employee_id",
            "employeeName": "employee_name",
            "categoryAccountId": "category_account_id",
            "taxRateId": "tax_rate_id",
            "projectId": "project_id",
            "subtotalCents": "subtotal_cents",
            "taxCents": "tax_cents",
            "totalCents": "total_cents",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)

        if data.get("employee_id"):
            emp_uid = parse_uuid(data["employee_id"])
            emp = Employe.objects.filter(entreprise=entreprise, id=emp_uid).first() if emp_uid else None
            if emp is not None:
                data["employee_id"] = str(emp.id)
                if not data.get("employee_name"):
                    data["employee_name"] = f"{emp.first_name} {emp.last_name}".strip()
        if data.get("category_account_id"):
            compte = resoudre_compte_sql(entreprise, data["category_account_id"], comp_snap=comp_snap)
            if compte is not None:
                data["category_account_id"] = str(compte.id)
        if data.get("tax_rate_id"):
            taxe = resoudre_taux_sql(entreprise, data["tax_rate_id"], comp_snap=comp_snap)
            data["tax_rate_id"] = str(taxe.id) if taxe is not None else None
        elif data.get("tax_rate_id") == "":
            data["tax_rate_id"] = None
        if data.get("project_id") == "":
            data["project_id"] = None
        if not data.get("number"):
            dt_val = parse_date_iso(data.get("date"))
            seq = NoteFraisEmploye.objects.filter(entreprise=entreprise).count() + 16
            while NoteFraisEmploye.objects.filter(entreprise=entreprise, number=f"NDF-{dt_val.year}-{seq:03d}").exists():
                seq += 1
            data["number"] = f"NDF-{dt_val.year}-{seq:03d}"
        if "total_cents" not in data and ("subtotal_cents" in data or "tax_cents" in data):
            data["total_cents"] = int(data.get("subtotal_cents") or 0) + int(data.get("tax_cents") or 0)
        return data

    @staticmethod
    def _prochain_num_ecriture_ndf(entreprise, prefixe: str, annee: int) -> str:
        motif = f"{prefixe}-{annee}-"
        existants = set(
            EcritureComptable.objects.filter(entreprise=entreprise, entry_number__startswith=motif)
            .values_list("entry_number", flat=True)
        )
        seq = len(existants) + 1
        while f"{motif}{seq:04d}" in existants:
            seq += 1
        return f"{motif}{seq:04d}"

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        note = serializer.save(entreprise=entreprise)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Note de frais",
            entity_id=str(note.id),
            entity_label=note.number,
            after_summary=f"{note.employee_name} · {note.total_cents} cts",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(NoteFraisEmployeSerializer(note).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def perform_destroy(self, instance):
        if instance.status in {
            NoteFraisEmploye.Statut.APPROUVEE,
            NoteFraisEmploye.Statut.REMBOURSEE,
            NoteFraisEmploye.Statut.REFUSEE,
        }:
            raise ValidationError("Une note de frais déjà traitée est verrouillée et ne peut pas être supprimée.")
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        synchroniser_entreprise_snapshot_depuis_sql(
            entreprise,
            supprimer_cles={"expenseClaims": {id_suppr}},
        )

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def approuver(self, request, pk=None):
        if request.membre_entreprise.role not in (ROLES_ACHATS | ROLES_COMPTABILITE):
            return Response({"detail": "Rôle insuffisant pour approuver cette note de frais."}, status=status.HTTP_403_FORBIDDEN)
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        note = NoteFraisEmploye.objects.select_for_update().get(pk=self.get_object().pk)
        if note.status not in {NoteFraisEmploye.Statut.BROUILLON, NoteFraisEmploye.Statut.SOUMISE}:
            return Response(
                {"detail": f"Impossible d'approuver une note de frais en statut « {note.status} »."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        compte_charge = resoudre_compte_sql(entreprise, note.category_account_id, comp_snap=comp_snap) or resoudre_compte_sql(
            entreprise, ("6150", "6200", "6140"), comp_snap=comp_snap
        )
        compte_dette_emp = resoudre_compte_sql(entreprise, ("4210", "2310", "2100"), comp_snap=comp_snap)
        if not compte_charge or not compte_dette_emp:
            return Response({"detail": "Comptes comptables de charge ou dette personnel introuvables."}, status=status.HTTP_400_BAD_REQUEST)

        devise_base = (entreprise.primary_currency or "USD").upper()
        lignes = [
            {
                "account": compte_charge,
                "account_code": compte_charge.code,
                "account_name": compte_charge.name,
                "description": f"{note.number} — {note.description}"[:255],
                "debit_cents": int(note.subtotal_cents) if int(note.tax_cents) > 0 else int(note.total_cents),
                "credit_cents": 0,
                "currency": devise_base,
                "project_id": str(note.project_id) if note.project_id else "",
            }
        ]
        if int(note.tax_cents) > 0:
            compte_tva = resoudre_compte_sql(entreprise, ("1410", "4456"), comp_snap=comp_snap)
            if not compte_tva:
                return Response({"detail": "Compte de taxe déductible introuvable."}, status=status.HTTP_400_BAD_REQUEST)
            lignes.append(
                {
                    "account": compte_tva,
                    "account_code": compte_tva.code,
                    "account_name": compte_tva.name,
                    "description": f"Taxe déductible {note.number}"[:255],
                    "debit_cents": int(note.tax_cents),
                    "credit_cents": 0,
                    "currency": devise_base,
                    "tax_rate_id": str(note.tax_rate_id) if note.tax_rate_id else "",
                }
            )
        lignes.append(
            {
                "account": compte_dette_emp,
                "account_code": compte_dette_emp.code,
                "account_name": compte_dette_emp.name,
                "description": f"Note de frais due à {note.employee_name}"[:255],
                "debit_cents": 0,
                "credit_cents": int(note.total_cents),
                "currency": devise_base,
                "contact_id": str(note.employee_id),
                "contact_name": note.employee_name[:160],
            }
        )

        created_by = request.user.full_name or request.user.email
        try:
            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=self._prochain_num_ecriture_ndf(entreprise, "OD", note.date.year),
                date=note.date,
                journal=EcritureComptable.Journal.OD,
                reference=note.number[:120],
                memo=f"Provision note de frais {note.number} — {note.employee_name}",
                source_type="note_frais",
                source_id=str(note.id),
                created_by=created_by,
                lignes_data=lignes,
            )
        except (ValueError, DjangoValidationError) as exc:
            msg = "; ".join(exc.messages) if isinstance(exc, DjangoValidationError) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        note.status = NoteFraisEmploye.Statut.APPROUVEE
        note.accrual_entry_id = ecriture.id
        note.save(update_fields=["status", "accrual_entry_id"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=created_by,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Note de frais employé",
            entity_id=str(note.id),
            entity_label=note.number,
            after_summary=f"Approuvée et comptabilisée ({ecriture.entry_number})",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(NoteFraisEmployeSerializer(note).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def refuser(self, request, pk=None):
        if request.membre_entreprise.role not in (ROLES_ACHATS | ROLES_COMPTABILITE):
            return Response({"detail": "Rôle insuffisant pour refuser cette note de frais."}, status=status.HTTP_403_FORBIDDEN)
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        note = NoteFraisEmploye.objects.select_for_update().get(pk=self.get_object().pk)
        if note.status not in {NoteFraisEmploye.Statut.BROUILLON, NoteFraisEmploye.Statut.SOUMISE}:
            return Response(
                {"detail": f"Impossible de refuser une note de frais en statut « {note.status} »."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        note.status = NoteFraisEmploye.Statut.REFUSEE
        note.save(update_fields=["status"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.REFUS,
            entity_type="Note de frais employé",
            entity_id=str(note.id),
            entity_label=note.number,
            after_summary="Note de frais refusée",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(NoteFraisEmployeSerializer(note).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def rembourser(self, request, pk=None):
        if request.membre_entreprise.role not in ROLES_COMPTABILITE:
            return Response({"detail": "Seul un comptable ou administrateur peut rembourser."}, status=status.HTTP_403_FORBIDDEN)
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        note = NoteFraisEmploye.objects.select_for_update().get(pk=self.get_object().pk)
        if note.status != NoteFraisEmploye.Statut.APPROUVEE:
            return Response(
                {"detail": "Seule une note de frais explicitement approuvée peut être remboursée."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        bank_account_id = parse_uuid(
            request.data.get("bankAccountId") or request.data.get("bank_account_id") or note.reimbursed_bank_account_id
        )
        if not bank_account_id:
            return Response({"detail": "Le compte bancaire de remboursement est requis."}, status=status.HTTP_400_BAD_REQUEST)
        banque = CompteBancaire.objects.filter(entreprise=entreprise, id=bank_account_id).first()
        if banque is None:
            return Response(
                {"detail": "Compte bancaire introuvable dans l'entreprise active."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        dt_op = parse_date_iso(request.data.get("date"))
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        compte_dette_emp = resoudre_compte_sql(entreprise, ("4210", "2310", "2100"), comp_snap=comp_snap)
        compte_banque_gl = resoudre_compte_sql(entreprise, banque.gl_account_id, comp_snap=comp_snap) or resoudre_compte_sql(
            entreprise, ("1110", "1120", "1130"), comp_snap=comp_snap
        )
        if not compte_dette_emp or not compte_banque_gl:
            return Response({"detail": "Comptes comptables de remboursement introuvables."}, status=status.HTTP_400_BAD_REQUEST)

        devise_base = (entreprise.primary_currency or "USD").upper()
        created_by = request.user.full_name or request.user.email
        try:
            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=self._prochain_num_ecriture_ndf(entreprise, "BQ", dt_op.year),
                date=dt_op,
                journal=EcritureComptable.Journal.BQ,
                reference=f"RMB-{note.number}"[:120],
                memo=f"Remboursement note de frais {note.number} — {note.employee_name}",
                source_type="remboursement_note_frais",
                source_id=str(note.id),
                created_by=created_by,
                lignes_data=[
                    {
                        "account": compte_dette_emp,
                        "account_code": compte_dette_emp.code,
                        "account_name": compte_dette_emp.name,
                        "description": f"Règlement {note.number}"[:255],
                        "debit_cents": int(note.total_cents),
                        "credit_cents": 0,
                        "currency": devise_base,
                        "contact_id": str(note.employee_id),
                        "contact_name": note.employee_name[:160],
                    },
                    {
                        "account": compte_banque_gl,
                        "account_code": compte_banque_gl.code,
                        "account_name": compte_banque_gl.name,
                        "description": f"Décaissement {note.number}"[:255],
                        "debit_cents": 0,
                        "credit_cents": int(note.total_cents),
                        "currency": devise_base,
                    },
                ],
            )
        except (ValueError, DjangoValidationError) as exc:
            msg = "; ".join(exc.messages) if isinstance(exc, DjangoValidationError) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        TransactionBancaire.objects.create(
            entreprise=entreprise,
            bank_account=banque,
            date=dt_op,
            description=f"Remboursement {note.number} — {note.employee_name}"[:255],
            payee_name=note.employee_name[:180],
            amount_cents=-int(note.total_cents),
            currency=banque.currency,
            status=TransactionBancaire.Statut.CATEGORISEE,
            journal_entry_id=ecriture.id,
            reference=f"RMB-{note.number}"[:120],
        )

        note.status = NoteFraisEmploye.Statut.REMBOURSEE
        note.reimbursement_entry_id = ecriture.id
        note.reimbursed_bank_account_id = banque.id
        note.reimbursed_at = timezone.now()
        note.save(update_fields=["status", "reimbursement_entry_id", "reimbursed_bank_account_id", "reimbursed_at"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=created_by,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Remboursement frais",
            entity_id=str(note.id),
            entity_label=note.number,
            after_summary=f"Remboursée via {banque.name} ({ecriture.entry_number})",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(NoteFraisEmployeSerializer(note).data)
