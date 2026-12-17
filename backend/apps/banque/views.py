"""Vues DRF banque : comptes, flux bancaires, ventilation, virements, dépôts, règles, rapprochement et chèques."""
from decimal import Decimal
import uuid

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.models import Entreprise, JournalAudit, TauxChange, TauxTaxe
from apps.noyau.services_snapshot import synchroniser_entreprise_snapshot_depuis_sql
from apps.noyau.validators import convertir_centimes_base_decimal
from apps.noyau.views import BaseEntrepriseViewSet
from apps.ventes.services_stock import (
    arrondir_centimes,
    charger_snapshot_verrouille,
    parse_date_iso,
    parse_uuid,
    resoudre_compte_sql,
    resoudre_taux_sql,
)
from .models import (
    ChequeEmis,
    CompteBancaire,
    RapprochementBancaire,
    RegleBancaire,
    TransactionBancaire,
)
from .permissions import PeutGererBanque
from .serializers import (
    ChequeEmisSerializer,
    CompteBancaireSerializer,
    RapprochementBancaireSerializer,
    RegleBancaireSerializer,
    TransactionBancaireSerializer,
)


def _prochain_numero_ecriture(entreprise: Entreprise, prefixe: str, annee: int) -> str:
    motif = f"{prefixe}-{annee}-"
    existants = set(
        EcritureComptable.objects.filter(entreprise=entreprise, entry_number__startswith=motif)
        .values_list("entry_number", flat=True)
    )
    max_seq = 0
    for num in existants:
        suffixe = str(num).removeprefix(motif)
        try:
            max_seq = max(max_seq, int(suffixe))
        except (TypeError, ValueError):
            continue
    seq = max_seq + 1
    while f"{motif}{seq:04d}" in existants:
        seq += 1
    return f"{motif}{seq:04d}"


def _obtenir_taux_change_devise(entreprise: Entreprise, devise: str) -> Decimal:
    code = (devise or entreprise.primary_currency or "USD").strip().upper()
    if code == (entreprise.primary_currency or "USD").strip().upper():
        return Decimal("1")
    tc = TauxChange.objects.filter(entreprise=entreprise, currency__iexact=code).first()
    if tc and tc.rate_to_base and tc.rate_to_base > 0:
        return Decimal(str(tc.rate_to_base))
    return Decimal("1")


def _resoudre_compte_banque_gl(entreprise: Entreprise, banque: CompteBancaire, comp_snap: dict | None) -> CompteComptable:
    compte = resoudre_compte_sql(entreprise, banque.gl_account_id, comp_snap=comp_snap)
    if compte is None:
        compte = resoudre_compte_sql(entreprise, ("1110", "1120", "1130"), comp_snap=comp_snap)
    if compte is None:
        raise ValueError("Aucun compte comptable de trésorerie (1110) n'est configuré.")
    return compte


def _comptabiliser_categorisation_sql(
    *,
    entreprise: Entreprise,
    tx: TransactionBancaire,
    compte_cat: CompteComptable,
    tax_rate: TauxTaxe | None,
    libelle: str,
    created_by: str,
    comp_snap: dict | None,
) -> EcritureComptable:
    compte_banque_gl = _resoudre_compte_banque_gl(entreprise, tx.bank_account, comp_snap)
    taux_change = _obtenir_taux_change_devise(entreprise, tx.currency)
    abs_base = convertir_centimes_base_decimal(abs(int(tx.amount_cents)), taux_change)
    taxe_base = 0
    if tax_rate and tax_rate.rate_percent and tax_rate.rate_percent > 0 and not tax_rate.is_withholding:
        taux_pct = Decimal(str(tax_rate.rate_percent))
        taxe_base = arrondir_centimes((Decimal(abs_base) * taux_pct) / (Decimal("100") + taux_pct))
    net_base = abs_base - taxe_base
    est_entree = int(tx.amount_cents) > 0
    desc = (libelle or tx.description or "Opération bancaire")[:255]

    lignes: list[dict] = []
    if est_entree:
        lignes.append(
            {
                "account": compte_banque_gl,
                "account_code": compte_banque_gl.code,
                "account_name": compte_banque_gl.name,
                "description": desc,
                "debit_cents": abs_base,
                "credit_cents": 0,
                "currency": tx.currency,
            }
        )
        lignes.append(
            {
                "account": compte_cat,
                "account_code": compte_cat.code,
                "account_name": compte_cat.name,
                "description": tx.description[:255],
                "debit_cents": 0,
                "credit_cents": net_base,
                "currency": tx.currency,
            }
        )
        if taxe_base > 0 and tax_rate is not None:
            compte_taxe = resoudre_compte_sql(
                entreprise,
                (tax_rate.collected_account_code or "2410", "2410"),
                comp_snap=comp_snap,
            )
            if compte_taxe is None:
                raise ValueError("Le compte de taxe collectée est introuvable.")
            lignes.append(
                {
                    "account": compte_taxe,
                    "account_code": compte_taxe.code,
                    "account_name": compte_taxe.name,
                    "description": f"{tax_rate.name} — {tx.description}"[:255],
                    "debit_cents": 0,
                    "credit_cents": taxe_base,
                    "currency": tx.currency,
                    "tax_rate_id": str(tax_rate.id),
                }
            )
    else:
        lignes.append(
            {
                "account": compte_cat,
                "account_code": compte_cat.code,
                "account_name": compte_cat.name,
                "description": desc,
                "debit_cents": net_base,
                "credit_cents": 0,
                "currency": tx.currency,
            }
        )
        if taxe_base > 0 and tax_rate is not None:
            compte_taxe = resoudre_compte_sql(
                entreprise,
                (tax_rate.deductible_account_code or "1410", "1410"),
                comp_snap=comp_snap,
            )
            if compte_taxe is None:
                raise ValueError("Le compte de taxe déductible est introuvable.")
            lignes.append(
                {
                    "account": compte_taxe,
                    "account_code": compte_taxe.code,
                    "account_name": compte_taxe.name,
                    "description": f"{tax_rate.name} — {tx.description}"[:255],
                    "debit_cents": taxe_base,
                    "credit_cents": 0,
                    "currency": tx.currency,
                    "tax_rate_id": str(tax_rate.id),
                }
            )
        lignes.append(
            {
                "account": compte_banque_gl,
                "account_code": compte_banque_gl.code,
                "account_name": compte_banque_gl.name,
                "description": tx.description[:255],
                "debit_cents": 0,
                "credit_cents": abs_base,
                "currency": tx.currency,
            }
        )

    return EcritureComptable.comptabiliser_avec_lignes(
        entreprise=entreprise,
        entry_number=_prochain_numero_ecriture(entreprise, "BQ", tx.date.year),
        date=tx.date,
        journal=EcritureComptable.Journal.BQ,
        reference=(tx.reference or str(tx.id)[-6:].upper())[:120],
        memo=f"Catégorisation bancaire : {tx.description}",
        source_type="depense",
        source_id=str(tx.id),
        created_by=created_by,
        lignes_data=lignes,
    )


def _regle_correspond_tx(regle: RegleBancaire, tx: TransactionBancaire) -> bool:
    if not regle.is_active:
        return False
    if regle.direction == RegleBancaire.Direction.ENTREE and tx.amount_cents <= 0:
        return False
    if regle.direction == RegleBancaire.Direction.SORTIE and tx.amount_cents >= 0:
        return False
    cible = tx.payee_name if regle.match_field == RegleBancaire.ChampCible.PAYEE else tx.description
    cible_up = (cible or "").strip().upper()
    motif_up = (regle.match_value or "").strip().upper()
    if not motif_up:
        return False
    if regle.match_operator == RegleBancaire.Operateur.EGAL:
        return cible_up == motif_up
    if regle.match_operator == RegleBancaire.Operateur.COMMENCE_PAR:
        return cible_up.startswith(motif_up)
    return motif_up in cible_up


class CompteBancaireViewSet(BaseEntrepriseViewSet):
    queryset = CompteBancaire.objects.all()
    serializer_class = CompteBancaireSerializer
    permission_classes = [PeutGererBanque]

    @staticmethod
    def _normaliser_donnees(brut, entreprise, comp_snap=None):
        data = dict(brut) if isinstance(brut, dict) else {}
        mapping = {
            "bankName": "bank_name",
            "accountNumberMasked": "account_number_masked",
            "glAccountId": "gl_account_id",
            "openingBalanceCents": "opening_balance_cents",
            "isSimulatedConnected": "is_simulated_connected",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if data.get("gl_account_id"):
            compte = resoudre_compte_sql(entreprise, data["gl_account_id"], comp_snap=comp_snap)
            if compte is not None:
                data["gl_account_id"] = str(compte.id)
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        self.perform_create(serializer)
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        self.perform_update(serializer)
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(serializer.data)

    @transaction.atomic
    def perform_destroy(self, instance):
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        synchroniser_entreprise_snapshot_depuis_sql(
            entreprise,
            supprimer_cles={"bankAccounts": {id_suppr}},
        )


class TransactionBancaireViewSet(BaseEntrepriseViewSet):
    queryset = TransactionBancaire.objects.select_related("bank_account")
    serializer_class = TransactionBancaireSerializer
    permission_classes = [PeutGererBanque]
    filterset_fields = ["bank_account", "status", "currency"]
    search_fields = ["description", "payee_name", "reference"]

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def categoriser(self, request, pk=None):
        tx = TransactionBancaire.objects.select_for_update().select_related("bank_account").get(pk=self.get_object().pk)
        entreprise = Entreprise.objects.select_for_update().get(pk=tx.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)

        if tx.status == TransactionBancaire.Statut.RAPPROCHEE:
            return Response(
                {"detail": "Impossible de recatégoriser une transaction déjà rapprochée."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        raw_account_id = request.data.get("category_account_id") or request.data.get("accountId")
        if not raw_account_id:
            return Response({"detail": "Le compte comptable de catégorisation est requis."}, status=status.HTTP_400_BAD_REQUEST)
        compte_cat = resoudre_compte_sql(entreprise, raw_account_id, comp_snap=comp_snap)
        if compte_cat is None:
            return Response({"detail": "Compte comptable introuvable dans l'entreprise active."}, status=status.HTTP_400_BAD_REQUEST)

        raw_tax_id = request.data.get("tax_rate_id") or request.data.get("taxRateId")
        tax_rate = resoudre_taux_sql(entreprise, raw_tax_id, comp_snap=comp_snap) if raw_tax_id else None
        if raw_tax_id and tax_rate is None:
            return Response({"detail": "Taux de taxe introuvable dans l'entreprise active."}, status=status.HTTP_400_BAD_REQUEST)

        libelle = str(request.data.get("label") or request.data.get("libelle") or "").strip()
        created_by = request.user.full_name or request.user.email

        try:
            ecriture = None
            if not tx.journal_entry_id:
                ecriture = _comptabiliser_categorisation_sql(
                    entreprise=entreprise,
                    tx=tx,
                    compte_cat=compte_cat,
                    tax_rate=tax_rate,
                    libelle=libelle,
                    created_by=created_by,
                    comp_snap=comp_snap,
                )
                tx.journal_entry_id = ecriture.id
        except (ValueError, DjangoValidationError) as exc:
            msg = "; ".join(exc.messages) if isinstance(exc, DjangoValidationError) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        tx.category_account_id = compte_cat.id
        tx.tax_rate_id = tax_rate.id if tax_rate else None
        if request.data.get("matched_doc_id"):
            tx.matched_doc_id = request.data.get("matched_doc_id")
        if request.data.get("matched_doc_type"):
            tx.matched_doc_type = request.data.get("matched_doc_type")
        tx.status = TransactionBancaire.Statut.CATEGORISEE
        tx.save(
            update_fields=[
                "category_account_id",
                "tax_rate_id",
                "matched_doc_id",
                "matched_doc_type",
                "journal_entry_id",
                "status",
            ]
        )

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=created_by,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Transaction bancaire",
            entity_id=str(tx.id),
            entity_label=tx.description,
            after_summary=f"Catégorisée sur {compte_cat.code} {compte_cat.name}",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(TransactionBancaireSerializer(tx).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def associer(self, request, pk=None):
        tx = TransactionBancaire.objects.select_for_update().get(pk=self.get_object().pk)
        entreprise = Entreprise.objects.select_for_update().get(pk=tx.entreprise_id)
        if tx.status == TransactionBancaire.Statut.RAPPROCHEE:
            return Response(
                {"detail": "Impossible de modifier une transaction déjà rapprochée."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        doc_id = parse_uuid(request.data.get("matchedDocId") or request.data.get("matched_doc_id"))
        doc_type = str(request.data.get("matchedDocType") or request.data.get("matched_doc_type") or "").strip()[:30]
        if not doc_id or not doc_type:
            return Response(
                {"detail": "Le document associé (matchedDocId et matchedDocType) est obligatoire."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        tx.matched_doc_id = doc_id
        tx.matched_doc_type = doc_type
        tx.status = TransactionBancaire.Statut.CATEGORISEE
        tx.save(update_fields=["matched_doc_id", "matched_doc_type", "status"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Transaction bancaire",
            entity_id=str(tx.id),
            entity_label=tx.description,
            after_summary=f"Rapprochée avec {doc_type} ({doc_id})",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(TransactionBancaireSerializer(tx).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def ventiler(self, request, pk=None):
        tx = TransactionBancaire.objects.select_for_update().select_related("bank_account").get(pk=self.get_object().pk)
        entreprise = Entreprise.objects.select_for_update().get(pk=tx.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)

        if tx.status == TransactionBancaire.Statut.RAPPROCHEE:
            return Response(
                {"detail": "Impossible de ventiler une transaction déjà rapprochée."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if tx.journal_entry_id:
            return Response(
                {"detail": "Cette transaction est déjà comptabilisée."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        splits = request.data.get("splits")
        if not isinstance(splits, list) or len(splits) < 2:
            return Response(
                {"detail": "La ventilation nécessite au moins deux lignes valides."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        total_splits = 0
        parsed_splits = []
        for idx, sp in enumerate(splits):
            if not isinstance(sp, dict):
                return Response({"detail": f"Ligne de ventilation #{idx + 1} invalide."}, status=status.HTTP_400_BAD_REQUEST)
            acc_ref = sp.get("accountId") or sp.get("account_id")
            compte_sp = resoudre_compte_sql(entreprise, acc_ref, comp_snap=comp_snap)
            if compte_sp is None:
                return Response({"detail": f"Compte introuvable sur la ligne #{idx + 1}."}, status=status.HTTP_400_BAD_REQUEST)
            try:
                montant_sp = int(sp.get("amountCents") if "amountCents" in sp else sp.get("amount_cents") or 0)
            except (TypeError, ValueError):
                return Response({"detail": f"Montant invalide sur la ligne #{idx + 1}."}, status=status.HTTP_400_BAD_REQUEST)
            if montant_sp <= 0:
                return Response({"detail": f"Chaque montant ventilé doit être positif (#{idx + 1})."}, status=status.HTTP_400_BAD_REQUEST)
            tax_ref = sp.get("taxRateId") or sp.get("tax_rate_id")
            tax_sp = resoudre_taux_sql(entreprise, tax_ref, comp_snap=comp_snap) if tax_ref else None
            total_splits += montant_sp
            parsed_splits.append(
                {
                    "account": compte_sp,
                    "amount_cents": montant_sp,
                    "tax_rate": tax_sp,
                    "description": str(sp.get("description") or tx.description or "")[:255],
                    "cost_center_id": str(sp.get("costCenterId") or sp.get("cost_center_id") or "")[:64],
                }
            )

        abs_tx = abs(int(tx.amount_cents))
        if total_splits != abs_tx:
            return Response(
                {"detail": f"La somme des ventilations ({total_splits} cts) doit égaler le montant de l'opération ({abs_tx} cts)."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            compte_banque_gl = _resoudre_compte_banque_gl(entreprise, tx.bank_account, comp_snap)
            taux_change = _obtenir_taux_change_devise(entreprise, tx.currency)
            total_base = convertir_centimes_base_decimal(abs_tx, taux_change)
            est_entree = int(tx.amount_cents) > 0

            lignes = [
                {
                    "account": compte_banque_gl,
                    "account_code": compte_banque_gl.code,
                    "account_name": compte_banque_gl.name,
                    "description": f"Ventilation bancaire — {tx.description}"[:255],
                    "debit_cents": total_base if est_entree else 0,
                    "credit_cents": 0 if est_entree else total_base,
                    "currency": tx.currency,
                    "exchange_rate": taux_change,
                }
            ]

            cumul_contrepartie = 0
            for idx, sp in enumerate(parsed_splits):
                if idx == len(parsed_splits) - 1:
                    brut_base = total_base - cumul_contrepartie
                else:
                    brut_base = convertir_centimes_base_decimal(sp["amount_cents"], taux_change)
                cumul_contrepartie += brut_base

                tr = sp["tax_rate"]
                if tr and tr.rate_percent > 0 and not tr.is_withholding:
                    net_base = arrondir_centimes(Decimal(brut_base) / (Decimal("1") + Decimal(str(tr.rate_percent)) / Decimal("100")))
                else:
                    net_base = brut_base
                taxe_base = brut_base - net_base

                acc_sp = sp["account"]
                lignes.append(
                    {
                        "account": acc_sp,
                        "account_code": acc_sp.code,
                        "account_name": acc_sp.name,
                        "description": sp["description"],
                        "debit_cents": 0 if est_entree else net_base,
                        "credit_cents": net_base if est_entree else 0,
                        "currency": tx.currency,
                        "exchange_rate": taux_change,
                        "cost_center_id": sp["cost_center_id"],
                    }
                )
                if taxe_base > 0 and tr is not None:
                    compte_taxe = resoudre_compte_sql(
                        entreprise,
                        (tr.collected_account_code if est_entree else tr.deductible_account_code, "2410" if est_entree else "1410"),
                        comp_snap=comp_snap,
                    )
                    if compte_taxe is None:
                        raise ValueError("Compte comptable de taxe introuvable.")
                    lignes.append(
                        {
                            "account": compte_taxe,
                            "account_code": compte_taxe.code,
                            "account_name": compte_taxe.name,
                            "description": f"{tr.name} — {sp['description']}"[:255],
                            "debit_cents": 0 if est_entree else taxe_base,
                            "credit_cents": taxe_base if est_entree else 0,
                            "currency": tx.currency,
                            "exchange_rate": taux_change,
                            "tax_rate_id": str(tr.id),
                        }
                    )

            created_by = request.user.full_name or request.user.email
            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=_prochain_numero_ecriture(entreprise, "BQ", tx.date.year),
                date=tx.date,
                journal=EcritureComptable.Journal.BQ,
                reference=(tx.reference or str(tx.id))[:120],
                memo=f"Ventilation ({len(parsed_splits)} lignes) : {tx.description}",
                source_type="ventilation_bancaire",
                source_id=str(tx.id),
                created_by=created_by,
                lignes_data=lignes,
            )
        except (ValueError, DjangoValidationError) as exc:
            msg = "; ".join(exc.messages) if isinstance(exc, DjangoValidationError) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        tx.status = TransactionBancaire.Statut.CATEGORISEE
        tx.category_account_id = parsed_splits[0]["account"].id
        tx.journal_entry_id = ecriture.id
        tx.save(update_fields=["status", "category_account_id", "journal_entry_id"])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=created_by,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Ventilation bancaire",
            entity_id=str(tx.id),
            entity_label=tx.description,
            after_summary=f"{len(parsed_splits)} lignes ({ecriture.entry_number})",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(TransactionBancaireSerializer(tx).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def exclure(self, request, pk=None):
        tx = TransactionBancaire.objects.select_for_update().get(pk=self.get_object().pk)
        entreprise = Entreprise.objects.select_for_update().get(pk=tx.entreprise_id)
        if tx.status == TransactionBancaire.Statut.RAPPROCHEE:
            return Response(
                {"detail": "Impossible d'exclure une transaction déjà rapprochée."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        tx.status = TransactionBancaire.Statut.EXCLUE
        tx.save(update_fields=["status"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Transaction bancaire",
            entity_id=str(tx.id),
            entity_label=tx.description,
            after_summary="Transaction exclue du flux bancaire",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(TransactionBancaireSerializer(tx).data)

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def virement(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        from_id = parse_uuid(request.data.get("fromId") or request.data.get("from_account_id"))
        to_id = parse_uuid(request.data.get("toId") or request.data.get("to_account_id"))
        if not from_id or not to_id or from_id == to_id:
            return Response(
                {"detail": "Veuillez sélectionner deux comptes bancaires ou caisses distincts."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        banque_src = CompteBancaire.objects.filter(entreprise=entreprise, id=from_id).first()
        banque_dst = CompteBancaire.objects.filter(entreprise=entreprise, id=to_id).first()
        if banque_src is None or banque_dst is None:
            return Response(
                {"detail": "Un ou plusieurs comptes bancaires sont introuvables dans l'entreprise."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            montant_base = int(request.data.get("amountBaseCents") or request.data.get("amount_cents") or 0)
        except (TypeError, ValueError):
            montant_base = 0
        if montant_base <= 0:
            return Response({"detail": "Le montant du virement doit être strictement positif."}, status=status.HTTP_400_BAD_REQUEST)

        dt_op = parse_date_iso(request.data.get("date"))
        memo = str(request.data.get("memo") or f"Virement {banque_src.name} → {banque_dst.name}").strip()
        created_by = request.user.full_name or request.user.email

        try:
            gl_src = _resoudre_compte_banque_gl(entreprise, banque_src, comp_snap)
            gl_dst = _resoudre_compte_banque_gl(entreprise, banque_dst, comp_snap)
            num_je = _prochain_numero_ecriture(entreprise, "BQ", dt_op.year)
            ref = f"VIR-{num_je.split('-')[-1]}"
            base_curr = entreprise.primary_currency or "USD"

            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=num_je,
                date=dt_op,
                journal=EcritureComptable.Journal.BQ,
                reference=ref,
                memo=memo,
                source_type="virement",
                created_by=created_by,
                lignes_data=[
                    {
                        "account": gl_dst,
                        "account_code": gl_dst.code,
                        "account_name": gl_dst.name,
                        "description": f"Entrée virement depuis {banque_src.name}"[:255],
                        "debit_cents": montant_base,
                        "credit_cents": 0,
                        "currency": base_curr,
                    },
                    {
                        "account": gl_src,
                        "account_code": gl_src.code,
                        "account_name": gl_src.name,
                        "description": f"Sortie virement vers {banque_dst.name}"[:255],
                        "debit_cents": 0,
                        "credit_cents": montant_base,
                        "currency": base_curr,
                    },
                ],
            )
        except (ValueError, DjangoValidationError) as exc:
            msg = "; ".join(exc.messages) if isinstance(exc, DjangoValidationError) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        taux_src = _obtenir_taux_change_devise(entreprise, banque_src.currency)
        taux_dst = _obtenir_taux_change_devise(entreprise, banque_dst.currency)
        montant_src = arrondir_centimes(Decimal(montant_base) / taux_src) if taux_src > 0 else montant_base
        montant_dst = arrondir_centimes(Decimal(montant_base) / taux_dst) if taux_dst > 0 else montant_base

        tx_out = TransactionBancaire.objects.create(
            entreprise=entreprise,
            bank_account=banque_src,
            date=dt_op,
            description=f"Virement vers {banque_dst.name}"[:255],
            payee_name=banque_dst.name[:180],
            amount_cents=-montant_src,
            currency=banque_src.currency,
            status=TransactionBancaire.Statut.CATEGORISEE,
            journal_entry_id=ecriture.id,
            reference=ref,
        )
        tx_in = TransactionBancaire.objects.create(
            entreprise=entreprise,
            bank_account=banque_dst,
            date=dt_op,
            description=f"Virement depuis {banque_src.name}"[:255],
            payee_name=banque_src.name[:180],
            amount_cents=montant_dst,
            currency=banque_dst.currency,
            status=TransactionBancaire.Statut.CATEGORISEE,
            journal_entry_id=ecriture.id,
            reference=ref,
        )

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=created_by,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Virement interne",
            entity_id=str(ecriture.id),
            entity_label=ref,
            after_summary=memo,
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(
            {
                "ok": True,
                "journalEntryId": str(ecriture.id),
                "transactions": TransactionBancaireSerializer([tx_out, tx_in], many=True).data,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def depot(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        target_id = parse_uuid(request.data.get("targetBankAccountId") or request.data.get("target_bank_account_id"))
        banque_cible = CompteBancaire.objects.filter(entreprise=entreprise, id=target_id).first() if target_id else None
        if banque_cible is None:
            return Response({"detail": "Compte bancaire de destination introuvable."}, status=status.HTTP_400_BAD_REQUEST)

        items = request.data.get("items") or []
        lignes_valides = []
        for it in items if isinstance(items, list) else []:
            if not isinstance(it, dict):
                continue
            try:
                mt = int(it.get("amountCents") or it.get("amount_cents") or 0)
            except (TypeError, ValueError):
                mt = 0
            acc_ref = it.get("sourceAccountId") or it.get("source_account_id")
            if mt > 0 and acc_ref:
                compte_src = resoudre_compte_sql(entreprise, acc_ref, comp_snap=comp_snap)
                if compte_src is None:
                    return Response({"detail": "Un compte source de remise est introuvable."}, status=status.HTTP_400_BAD_REQUEST)
                lignes_valides.append(
                    {
                        "account": compte_src,
                        "amount_cents": mt,
                        "description": str(it.get("description") or "Remise en dépôt groupé")[:255],
                    }
                )

        if not lignes_valides:
            return Response({"detail": "Ajoutez au moins une ligne de remise avec un montant positif."}, status=status.HTTP_400_BAD_REQUEST)

        dt_op = parse_date_iso(request.data.get("date"))
        memo = str(request.data.get("memo") or f"Dépôt bancaire groupé ({len(lignes_valides)} remise(s))").strip()
        created_by = request.user.full_name or request.user.email

        try:
            gl_cible = _resoudre_compte_banque_gl(entreprise, banque_cible, comp_snap)
            taux = _obtenir_taux_change_devise(entreprise, banque_cible.currency)
            total_foreign = sum(it["amount_cents"] for it in lignes_valides)
            total_base = convertir_centimes_base_decimal(total_foreign, taux)

            lignes_credit = []
            sum_credit = 0
            for it in lignes_valides:
                c_base = convertir_centimes_base_decimal(it["amount_cents"], taux)
                sum_credit += c_base
                lignes_credit.append(
                    {
                        "account": it["account"],
                        "account_code": it["account"].code,
                        "account_name": it["account"].name,
                        "description": it["description"],
                        "debit_cents": 0,
                        "credit_cents": c_base,
                        "currency": banque_cible.currency,
                    }
                )
            if sum_credit != total_base and lignes_credit:
                lignes_credit[0]["credit_cents"] += total_base - sum_credit

            num_je = _prochain_numero_ecriture(entreprise, "BQ", dt_op.year)
            ref = f"DEP-{num_je.split('-')[-1]}"
            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=num_je,
                date=dt_op,
                journal=EcritureComptable.Journal.BQ,
                reference=ref,
                memo=memo,
                source_type="depot_bancaire",
                created_by=created_by,
                lignes_data=[
                    {
                        "account": gl_cible,
                        "account_code": gl_cible.code,
                        "account_name": gl_cible.name,
                        "description": memo[:255],
                        "debit_cents": total_base,
                        "credit_cents": 0,
                        "currency": banque_cible.currency,
                    },
                    *lignes_credit,
                ],
            )
        except (ValueError, DjangoValidationError) as exc:
            msg = "; ".join(exc.messages) if isinstance(exc, DjangoValidationError) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        tx_cible = TransactionBancaire.objects.create(
            entreprise=entreprise,
            bank_account=banque_cible,
            date=dt_op,
            description=memo[:255],
            payee_name="Remise groupée",
            amount_cents=total_foreign,
            currency=banque_cible.currency,
            status=TransactionBancaire.Statut.CATEGORISEE,
            journal_entry_id=ecriture.id,
            reference=ref,
        )

        # Tracer les sorties éventuelles d'autres comptes de caisse/banque
        for it in lignes_valides:
            source_bank = CompteBancaire.objects.filter(
                entreprise=entreprise, gl_account_id=it["account"].id
            ).exclude(id=banque_cible.id).first()
            if source_bank is not None:
                TransactionBancaire.objects.create(
                    entreprise=entreprise,
                    bank_account=source_bank,
                    date=dt_op,
                    description=f"Remise vers {banque_cible.name} ({ref})"[:255],
                    payee_name=banque_cible.name[:180],
                    amount_cents=-it["amount_cents"],
                    currency=source_bank.currency,
                    status=TransactionBancaire.Statut.CATEGORISEE,
                    journal_entry_id=ecriture.id,
                    reference=ref,
                )

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=created_by,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Dépôt bancaire groupé",
            entity_id=str(ecriture.id),
            entity_label=ref,
            after_summary=f"{banque_cible.name} · {len(lignes_valides)} lignes",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(
            {"ok": True, "reference": ref, "transaction": TransactionBancaireSerializer(tx_cible).data},
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def importer(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        bank_id = parse_uuid(request.data.get("bankAccountId") or request.data.get("bank_account_id"))
        banque = CompteBancaire.objects.filter(entreprise=entreprise, id=bank_id).first() if bank_id else None
        if banque is None:
            return Response({"detail": "Compte bancaire introuvable."}, status=status.HTTP_400_BAD_REQUEST)

        rows = request.data.get("transactions") or request.data.get("rows")
        if not isinstance(rows, list) or not rows:
            return Response({"detail": "Aucune transaction à importer."}, status=status.HTTP_400_BAD_REQUEST)

        regles = list(RegleBancaire.objects.filter(entreprise=entreprise, is_active=True).order_by("priority", "name"))
        created_by = request.user.full_name or request.user.email
        creees = []

        for row in rows:
            if not isinstance(row, dict):
                continue
            try:
                amount_cents = int(row.get("amountCents") if "amountCents" in row else row.get("amount_cents") or 0)
            except (TypeError, ValueError):
                continue
            if amount_cents == 0:
                continue
            dt_tx = parse_date_iso(row.get("date"))
            description = str(row.get("description") or "").strip()[:255]
            if not description:
                continue
            payee = str(row.get("payeeName") or row.get("payee_name") or "").strip()[:180]
            currency = str(row.get("currency") or banque.currency or "USD").strip().upper()[:3]
            reference = str(row.get("reference") or "").strip()[:120]

            sugg_acc = parse_uuid(row.get("suggestedAccountId") or row.get("suggested_account_id"))
            sugg_tax = parse_uuid(row.get("suggestedTaxRateId") or row.get("suggested_tax_rate_id"))
            sugg_contact = parse_uuid(row.get("suggestedContactId") or row.get("suggested_contact_id"))

            tx = TransactionBancaire.objects.create(
                entreprise=entreprise,
                bank_account=banque,
                date=dt_tx,
                description=description,
                payee_name=payee,
                amount_cents=amount_cents,
                currency=currency,
                status=TransactionBancaire.Statut.A_CATEGORISER,
                suggested_account_id=sugg_acc,
                suggested_tax_rate_id=sugg_tax,
                suggested_contact_id=sugg_contact,
                reference=reference,
            )

            regle_match = next((r for r in regles if _regle_correspond_tx(r, tx)), None)
            if regle_match is not None:
                tx.suggested_account_id = regle_match.assign_account_id
                tx.suggested_tax_rate_id = regle_match.assign_tax_rate_id
                tx.suggested_contact_id = regle_match.assign_contact_id
                update_fields = ["suggested_account_id", "suggested_tax_rate_id", "suggested_contact_id"]
                if regle_match.auto_apply:
                    compte_auto = resoudre_compte_sql(entreprise, regle_match.assign_account_id, comp_snap=comp_snap)
                    taxe_auto = (
                        resoudre_taux_sql(entreprise, regle_match.assign_tax_rate_id, comp_snap=comp_snap)
                        if regle_match.assign_tax_rate_id
                        else None
                    )
                    if compte_auto is not None:
                        try:
                            je = _comptabiliser_categorisation_sql(
                                entreprise=entreprise,
                                tx=tx,
                                compte_cat=compte_auto,
                                tax_rate=taxe_auto,
                                libelle=tx.description,
                                created_by=created_by,
                                comp_snap=comp_snap,
                            )
                            tx.category_account_id = compte_auto.id
                            tx.tax_rate_id = taxe_auto.id if taxe_auto else None
                            tx.journal_entry_id = je.id
                            tx.status = TransactionBancaire.Statut.CATEGORISEE
                            update_fields.extend(
                                ["category_account_id", "tax_rate_id", "journal_entry_id", "status"]
                            )
                        except (ValueError, DjangoValidationError):
                            pass
                tx.save(update_fields=update_fields)
            creees.append(tx)

        if not creees:
            return Response({"detail": "Aucune transaction valide n'a pu être importée."}, status=status.HTTP_400_BAD_REQUEST)

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=created_by,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Import bancaire",
            entity_id=str(banque.id),
            entity_label=f"{len(creees)} lignes importées",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(
            {"ok": True, "createdCount": len(creees), "transactions": TransactionBancaireSerializer(creees, many=True).data},
            status=status.HTTP_201_CREATED,
        )


class RegleBancaireViewSet(BaseEntrepriseViewSet):
    queryset = RegleBancaire.objects.all()
    serializer_class = RegleBancaireSerializer
    permission_classes = [PeutGererBanque]

    @staticmethod
    def _normaliser_donnees(brut, entreprise, comp_snap=None):
        data = dict(brut) if isinstance(brut, dict) else {}
        mapping = {
            "matchField": "match_field",
            "matchOperator": "match_operator",
            "matchValue": "match_value",
            "assignAccountId": "assign_account_id",
            "assignTaxRateId": "assign_tax_rate_id",
            "assignContactId": "assign_contact_id",
            "autoApply": "auto_apply",
            "isActive": "is_active",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if data.get("assign_account_id"):
            compte = resoudre_compte_sql(entreprise, data["assign_account_id"], comp_snap=comp_snap)
            if compte is not None:
                data["assign_account_id"] = str(compte.id)
        if data.get("assign_tax_rate_id"):
            taux = resoudre_taux_sql(entreprise, data["assign_tax_rate_id"], comp_snap=comp_snap)
            data["assign_tax_rate_id"] = str(taux.id) if taux else None
        elif data.get("assign_tax_rate_id") == "":
            data["assign_tax_rate_id"] = None
        if data.get("assign_contact_id") == "":
            data["assign_contact_id"] = None
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        self.perform_create(serializer)
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        self.perform_update(serializer)
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(serializer.data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def basculer(self, request, pk=None):
        regle = RegleBancaire.objects.select_for_update().get(pk=self.get_object().pk)
        entreprise = Entreprise.objects.select_for_update().get(pk=regle.entreprise_id)
        regle.is_active = not regle.is_active
        regle.save(update_fields=["is_active"])
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(RegleBancaireSerializer(regle).data)

    @transaction.atomic
    def perform_destroy(self, instance):
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        synchroniser_entreprise_snapshot_depuis_sql(
            entreprise,
            supprimer_cles={"bankRules": {id_suppr}},
        )


class RapprochementBancaireViewSet(BaseEntrepriseViewSet):
    queryset = RapprochementBancaire.objects.select_related("bank_account")
    serializer_class = RapprochementBancaireSerializer
    permission_classes = [PeutGererBanque]

    @staticmethod
    def _normaliser_donnees(brut, entreprise):
        data = dict(brut) if isinstance(brut, dict) else {}
        mapping = {
            "bankAccountId": "bank_account",
            "bank_account_id": "bank_account",
            "statementDate": "statement_date",
            "openingBalanceCents": "opening_balance_cents",
            "statementEndingBalanceCents": "statement_ending_balance_cents",
            "endingBalanceCents": "statement_ending_balance_cents",
            "clearedTransactionIds": "cleared_transaction_ids",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if "opening_balance_cents" not in data and data.get("bank_account"):
            banque = CompteBancaire.objects.filter(entreprise=entreprise, id=data["bank_account"]).first()
            rec_prec = (
                RapprochementBancaire.objects.filter(
                    entreprise=entreprise,
                    bank_account_id=data["bank_account"],
                    status=RapprochementBancaire.Statut.CLOTURE,
                )
                .order_by("-statement_date", "-created_at")
                .first()
            )
            if rec_prec is not None:
                data["opening_balance_cents"] = rec_prec.statement_ending_balance_cents
            elif banque is not None:
                data["opening_balance_cents"] = banque.opening_balance_cents
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        donnees = self._normaliser_donnees(request.data, entreprise)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        self.perform_create(serializer)
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        donnees = self._normaliser_donnees(request.data, entreprise)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        self.perform_update(serializer)
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(serializer.data)

    @transaction.atomic
    def perform_destroy(self, instance):
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        synchroniser_entreprise_snapshot_depuis_sql(
            entreprise,
            supprimer_cles={"bankReconciliations": {id_suppr}},
        )

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def cloturer(self, request, pk=None):
        rapprochement = RapprochementBancaire.objects.select_for_update().select_related("bank_account").get(pk=self.get_object().pk)
        entreprise = Entreprise.objects.select_for_update().get(pk=rapprochement.entreprise_id)
        if rapprochement.status == RapprochementBancaire.Statut.CLOTURE:
            return Response({"detail": "Ce rapprochement est déjà clôturé."}, status=status.HTTP_400_BAD_REQUEST)

        ids_pointes = (
            request.data.get("cleared_transaction_ids")
            or request.data.get("clearedTransactionIds")
            or rapprochement.cleared_transaction_ids
            or []
        )
        total_pointe = (
            TransactionBancaire.objects.filter(
                entreprise=entreprise,
                bank_account=rapprochement.bank_account,
                id__in=ids_pointes,
            ).aggregate(total=Sum("amount_cents"))["total"]
            or 0
        )
        solde_calcule = rapprochement.opening_balance_cents + total_pointe
        if solde_calcule != rapprochement.statement_ending_balance_cents:
            ecart = rapprochement.statement_ending_balance_cents - solde_calcule
            return Response(
                {
                    "detail": "Écart de rapprochement non nul : le solde pointé doit égaler le solde final du relevé.",
                    "ecart_cents": ecart,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        TransactionBancaire.objects.filter(
            entreprise=entreprise,
            bank_account=rapprochement.bank_account,
            id__in=ids_pointes,
        ).update(status=TransactionBancaire.Statut.RAPPROCHEE, reconciliation_id=rapprochement.id)

        rapprochement.cleared_transaction_ids = [str(x) for x in ids_pointes]
        rapprochement.status = RapprochementBancaire.Statut.CLOTURE
        rapprochement.closed_at = timezone.now()
        rapprochement.closed_by = request.user.full_name or request.user.email
        rapprochement.save(update_fields=["cleared_transaction_ids", "status", "closed_at", "closed_by"])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VERROUILLAGE,
            entity_type="Rapprochement bancaire",
            entity_id=str(rapprochement.id),
            entity_label=f"{rapprochement.bank_account.name} ({rapprochement.statement_date})",
            after_summary=f"Clôturé avec {len(ids_pointes)} transactions pointées",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(RapprochementBancaireSerializer(rapprochement).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def rouvrir(self, request, pk=None):
        rapprochement = RapprochementBancaire.objects.select_for_update().select_related("bank_account").get(pk=self.get_object().pk)
        entreprise = Entreprise.objects.select_for_update().get(pk=rapprochement.entreprise_id)
        if rapprochement.status == RapprochementBancaire.Statut.EN_COURS:
            return Response(RapprochementBancaireSerializer(rapprochement).data)

        TransactionBancaire.objects.filter(
            entreprise=entreprise,
            reconciliation_id=rapprochement.id,
        ).update(status=TransactionBancaire.Statut.CATEGORISEE, reconciliation_id=None)

        rapprochement.status = RapprochementBancaire.Statut.EN_COURS
        rapprochement.closed_at = None
        rapprochement.closed_by = ""
        rapprochement.save(update_fields=["status", "closed_at", "closed_by"])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Rapprochement bancaire",
            entity_id=str(rapprochement.id),
            entity_label=f"{rapprochement.bank_account.name} ({rapprochement.statement_date})",
            after_summary="Rapprochement réouvert",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(RapprochementBancaireSerializer(rapprochement).data)


class ChequeEmisViewSet(BaseEntrepriseViewSet):
    queryset = ChequeEmis.objects.select_related("bank_account")
    serializer_class = ChequeEmisSerializer
    permission_classes = [PeutGererBanque]

    @staticmethod
    def _normaliser_donnees(brut):
        data = dict(brut) if isinstance(brut, dict) else {}
        mapping = {
            "checkNumber": "check_number",
            "bankAccountId": "bank_account",
            "bank_account_id": "bank_account",
            "payeeName": "payee_name",
            "vendorId": "vendor_id",
            "amountCents": "amount_cents",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if data.get("vendor_id") == "":
            data["vendor_id"] = None
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        cheque = serializer.save(entreprise=entreprise)

        created_by = request.user.full_name or request.user.email
        try:
            compte_banque_gl = _resoudre_compte_banque_gl(entreprise, cheque.bank_account, comp_snap)
            codes_cible = ("2100", "2110") if cheque.vendor_id else ("6200", "6140", "6150")
            compte_cible = resoudre_compte_sql(entreprise, codes_cible, comp_snap=comp_snap)
            if compte_cible is None:
                raise ValueError("Compte comptable de contrepartie (2100 ou 6200) introuvable.")

            taux = _obtenir_taux_change_devise(entreprise, cheque.bank_account.currency)
            montant_base = convertir_centimes_base_decimal(int(cheque.amount_cents), taux)

            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=_prochain_numero_ecriture(entreprise, "BQ", cheque.date.year),
                date=cheque.date,
                journal=EcritureComptable.Journal.BQ,
                reference=f"CHQ-{cheque.check_number}"[:120],
                memo=f"Chèque N° {cheque.check_number} — {cheque.payee_name}",
                source_type="depense",
                source_id=str(cheque.id),
                created_by=created_by,
                lignes_data=[
                    {
                        "account": compte_cible,
                        "account_code": compte_cible.code,
                        "account_name": compte_cible.name,
                        "description": (cheque.memo or f"Chèque N° {cheque.check_number}")[:255],
                        "debit_cents": montant_base,
                        "credit_cents": 0,
                        "currency": cheque.bank_account.currency,
                        "contact_id": str(cheque.vendor_id) if cheque.vendor_id else "",
                        "contact_name": cheque.payee_name[:160],
                    },
                    {
                        "account": compte_banque_gl,
                        "account_code": compte_banque_gl.code,
                        "account_name": compte_banque_gl.name,
                        "description": f"Chèque N° {cheque.check_number}"[:255],
                        "debit_cents": 0,
                        "credit_cents": montant_base,
                        "currency": cheque.bank_account.currency,
                    },
                ],
            )
        except (ValueError, DjangoValidationError) as exc:
            from rest_framework.exceptions import ValidationError as DrfValidationError

            msg = "; ".join(exc.messages) if isinstance(exc, DjangoValidationError) else str(exc)
            raise DrfValidationError({"detail": msg})

        cheque.journal_entry_id = ecriture.id
        cheque.save(update_fields=["journal_entry_id"])

        TransactionBancaire.objects.create(
            entreprise=entreprise,
            bank_account=cheque.bank_account,
            date=cheque.date,
            description=f"Chèque N° {cheque.check_number} — {cheque.payee_name}"[:255],
            payee_name=cheque.payee_name[:180],
            amount_cents=-int(cheque.amount_cents),
            currency=cheque.bank_account.currency,
            status=TransactionBancaire.Statut.CATEGORISEE,
            category_account_id=compte_cible.id,
            journal_entry_id=ecriture.id,
            reference=f"CHQ-{cheque.check_number}"[:120],
        )

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=created_by,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Chèque",
            entity_id=str(cheque.id),
            entity_label=f"CHQ-{cheque.check_number}",
            after_summary=cheque.payee_name,
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(ChequeEmisSerializer(cheque).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def annuler(self, request, pk=None):
        cheque = ChequeEmis.objects.select_for_update().select_related("bank_account").get(pk=self.get_object().pk)
        entreprise = Entreprise.objects.select_for_update().get(pk=cheque.entreprise_id)
        if cheque.status == ChequeEmis.Statut.ANNULE:
            return Response({"detail": "Ce chèque est déjà annulé."}, status=status.HTTP_400_BAD_REQUEST)

        created_by = request.user.full_name or request.user.email
        if cheque.journal_entry_id:
            orig = EcritureComptable.objects.prefetch_related("lines").filter(
                entreprise=entreprise, id=cheque.journal_entry_id
            ).first()
            if orig and orig.status != EcritureComptable.Statut.EXTOURNEE:
                lignes_inv = [
                    {
                        "account": l.account,
                        "account_code": l.account_code,
                        "account_name": l.account_name,
                        "description": f"Annulation chèque : {l.description}"[:255],
                        "debit_cents": l.credit_cents,
                        "credit_cents": l.debit_cents,
                        "currency": l.currency,
                    }
                    for l in orig.lines.all()
                ]
                ext = EcritureComptable.comptabiliser_avec_lignes(
                    entreprise=entreprise,
                    entry_number=_prochain_numero_ecriture(entreprise, "EXT-CHQ", timezone.localdate().year),
                    date=timezone.localdate(),
                    journal=EcritureComptable.Journal.OD,
                    reference=f"ANN-CHQ-{cheque.check_number}",
                    memo=f"Annulation chèque N° {cheque.check_number}",
                    source_type="extourne",
                    reverses_entry_id=orig.id,
                    created_by=created_by,
                    lignes_data=lignes_inv,
                )
                orig.status = EcritureComptable.Statut.EXTOURNEE
                orig.reversed_by_id = ext.id
                orig.save(update_fields=["status", "reversed_by_id"])

        cheque.status = ChequeEmis.Statut.ANNULE
        cheque.save(update_fields=["status"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=created_by,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.EXTOURNE,
            entity_type="Chèque",
            entity_id=str(cheque.id),
            entity_label=f"CHQ-{cheque.check_number}",
            after_summary="Chèque annulé",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(ChequeEmisSerializer(cheque).data)

    @transaction.atomic
    def perform_destroy(self, instance):
        if instance.journal_entry_id:
            from rest_framework.exceptions import ValidationError
            raise ValidationError("Un chèque comptabilisé ne peut pas être supprimé ; utilisez l'action d'annulation.")
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        synchroniser_entreprise_snapshot_depuis_sql(
            entreprise,
            supprimer_cles={"checks": {id_suppr}},
        )
