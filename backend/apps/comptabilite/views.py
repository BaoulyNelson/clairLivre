"""Vues DRF comptabilité : grand livre scellé, extourne, immobilisations, budgets et balance générale SQL."""
from datetime import date as dt_date
from decimal import Decimal, ROUND_HALF_UP

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError as DrfValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.banque.models import CompteBancaire, TransactionBancaire
from apps.noyau.models import Entreprise, JournalAudit, TauxChange
from apps.noyau.permissions import EstMembreEntreprise
from apps.noyau.services_snapshot import synchroniser_entreprise_snapshot_depuis_sql
from apps.noyau.validators import convertir_centimes_base_decimal
from apps.noyau.views import BaseEntrepriseViewSet
from apps.ventes.services_stock import (
    arrondir_centimes,
    charger_snapshot_verrouille,
    parse_date_iso,
    parse_uuid,
    resoudre_compte_sql,
)
from .models import (
    CalendrierEtalement,
    CommentaireComptable,
    CompteComptable,
    EcritureComptable,
    Immobilisation,
    LigneBudget,
    LigneEcriture,
    TacheRevisionComptable,
    VueRapportEnregistree,
)
from .permissions import PeutEcrireComptabilite
from .serializers import (
    CalendrierEtalementSerializer,
    CommentaireComptableSerializer,
    CompteComptableSerializer,
    EcritureComptableSerializer,
    ImmobilisationSerializer,
    LigneBudgetSerializer,
    TacheRevisionSerializer,
    VueRapportSerializer,
)


def _prochain_numero_ecriture_compta(entreprise: Entreprise, prefixe: str, annee: int) -> str:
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


def _obtenir_taux_devise_compta(entreprise: Entreprise, devise: str) -> Decimal:
    code = (devise or entreprise.primary_currency or "USD").strip().upper()
    if code == (entreprise.primary_currency or "USD").strip().upper():
        return Decimal("1")
    tc = TauxChange.objects.filter(entreprise=entreprise, currency__iexact=code).first()
    if tc and tc.rate_to_base and tc.rate_to_base > 0:
        return Decimal(str(tc.rate_to_base))
    return Decimal("1")


class CompteComptableViewSet(BaseEntrepriseViewSet):
    queryset = CompteComptable.objects.all()
    serializer_class = CompteComptableSerializer
    permission_classes = [PeutEcrireComptabilite]

    @staticmethod
    def _normaliser_donnees(brut):
        data = dict(brut) if isinstance(brut, dict) else {}
        mapping = {
            "normalBalance": "normal_balance",
            "parentCode": "parent_code",
            "isActive": "is_active",
            "isSystem": "is_system",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if not data.get("type") and data.get("nature"):
            type_map = {
                "actif": "actif_courant",
                "passif": "passif_courant",
                "capitaux": "capitaux_propres",
                "produits": "produits",
                "charges": "charges_exploitation",
            }
            data["type"] = type_map.get(str(data["nature"]), str(data["nature"]))
        if not data.get("normal_balance") and data.get("nature"):
            data["normal_balance"] = "debit" if data["nature"] in {"actif", "charges"} else "credit"
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        donnees = self._normaliser_donnees(request.data)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        compte = serializer.save(entreprise=entreprise)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Compte comptable",
            entity_id=str(compte.id),
            entity_label=f"{compte.code} {compte.name}",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(CompteComptableSerializer(compte).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        donnees = self._normaliser_donnees(request.data)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        compte = serializer.save()
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Compte comptable",
            entity_id=str(compte.id),
            entity_label=f"{compte.code} {compte.name}",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(CompteComptableSerializer(compte).data)

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def enregistrer(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        donnees = self._normaliser_donnees(request.data)
        raw_id = parse_uuid(donnees.get("id"))
        code = str(donnees.get("code") or "").strip()
        existant = None
        if raw_id:
            existant = CompteComptable.objects.filter(entreprise=entreprise, id=raw_id).first()
        if existant is None and code:
            existant = CompteComptable.objects.filter(entreprise=entreprise, code=code).first()

        if existant is not None:
            serializer = self.get_serializer(existant, data=donnees, partial=True)
            serializer.is_valid(raise_exception=True)
            compte = serializer.save()
            action_audit = JournalAudit.Action.MODIFICATION
            statut_http = status.HTTP_200_OK
        else:
            serializer = self.get_serializer(data=donnees)
            serializer.is_valid(raise_exception=True)
            compte = serializer.save(entreprise=entreprise)
            action_audit = JournalAudit.Action.CREATION
            statut_http = status.HTTP_201_CREATED

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=action_audit,
            entity_type="Compte comptable",
            entity_id=str(compte.id),
            entity_label=f"{compte.code} {compte.name}",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(CompteComptableSerializer(compte).data, status=statut_http)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def fusionner(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        source = CompteComptable.objects.select_for_update().get(pk=self.get_object().pk)
        target_ref = request.data.get("targetId") or request.data.get("target_id")
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        cible = resoudre_compte_sql(entreprise, target_ref, comp_snap=comp_snap) if target_ref else None
        if cible is None:
            return Response({"detail": "Compte cible introuvable dans l'entreprise active."}, status=status.HTTP_400_BAD_REQUEST)
        if str(source.id) == str(cible.id):
            return Response({"detail": "Le compte source et le compte cible doivent être distincts."}, status=status.HTTP_400_BAD_REQUEST)
        if source.is_system:
            return Response({"detail": "Un compte système ne peut pas être fusionné ou supprimé."}, status=status.HTTP_400_BAD_REQUEST)
        if LigneEcriture.objects.filter(account=source).exists():
            return Response(
                {"detail": "Fusion refusée : le compte source possède des écritures comptables scellées."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Réaffecter les références hors grand livre avant suppression
        LigneBudget.objects.filter(entreprise=entreprise, account=source).update(account=cible)
        CompteBancaire.objects.filter(entreprise=entreprise, gl_account_id=source.id).update(gl_account_id=cible.id)
        Immobilisation.objects.filter(entreprise=entreprise, asset_account_id=str(source.id)).update(asset_account_id=str(cible.id))
        Immobilisation.objects.filter(entreprise=entreprise, accumulated_dep_account_id=str(source.id)).update(accumulated_dep_account_id=str(cible.id))
        Immobilisation.objects.filter(entreprise=entreprise, expense_dep_account_id=str(source.id)).update(expense_dep_account_id=str(cible.id))

        source_id_str = str(source.id)
        source_label = f"{source.code} {source.name}"
        source.delete()

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Fusion comptes",
            entity_id=source_id_str,
            entity_label=source_label,
            after_summary=f"Fusionné vers {cible.code} {cible.name}",
        )
        synchroniser_entreprise_snapshot_depuis_sql(
            entreprise,
            supprimer_cles={"accounts": {source_id_str}},
        )
        return Response({"ok": True, "target": CompteComptableSerializer(cible).data})


class EcritureComptableViewSet(BaseEntrepriseViewSet):
    queryset = EcritureComptable.objects.prefetch_related("lines")
    serializer_class = EcritureComptableSerializer
    permission_classes = [PeutEcrireComptabilite]
    http_method_names = ["get", "post", "head", "options"]

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        try:
            return super().create(request, *args, **kwargs)
        except DjangoValidationError as exc:
            return Response({"detail": exc.messages}, status=status.HTTP_400_BAD_REQUEST)

    def perform_create(self, serializer):
        ecriture = serializer.save(entreprise=self.request.membre_entreprise.entreprise)
        JournalAudit.enregistrer_scelle(
            entreprise=ecriture.entreprise,
            user_id=str(self.request.user.id),
            user_name=self.request.user.full_name or self.request.user.email,
            user_role=self.request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Écriture comptable",
            entity_id=str(ecriture.id),
            entity_label=ecriture.entry_number,
            after_summary=f"Écriture {ecriture.journal} comptabilisée",
        )
        synchroniser_entreprise_snapshot_depuis_sql(ecriture.entreprise)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def extourner(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        originale = EcritureComptable.objects.select_for_update().get(pk=self.get_object().pk)
        if originale.status == EcritureComptable.Statut.EXTOURNEE:
            return Response({"detail": "Cette écriture est déjà extournée."}, status=status.HTTP_400_BAD_REQUEST)

        brut_date = request.data.get("reversal_date") or request.data.get("reversalDate")
        if brut_date:
            try:
                date_extourne = dt_date.fromisoformat(str(brut_date)[:10])
            except ValueError:
                return Response({"detail": "Format de date d'extourne invalide (AAAA-MM-JJ requis)."}, status=status.HTTP_400_BAD_REQUEST)
        else:
            date_extourne = timezone.localdate()

        motif = str(request.data.get("reason") or "Extourne comptable").strip()
        lignes_inverses = [
            {
                "account": l.account,
                "account_code": l.account_code,
                "account_name": l.account_name,
                "description": f"Extourne : {l.description}"[:255],
                "debit_cents": l.credit_cents,
                "credit_cents": l.debit_cents,
                "currency": l.currency,
                "cost_center_id": l.cost_center_id,
                "location_id": l.location_id,
                "project_id": l.project_id,
            }
            for l in originale.lines.all()
        ]
        try:
            extourne = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=f"EXT-{originale.entry_number}",
                date=date_extourne,
                journal="OD",
                reference=originale.entry_number,
                memo=f"Extourne de {originale.entry_number} — {motif}",
                source_type="extourne",
                reverses_entry_id=originale.id,
                created_by=request.user.full_name or request.user.email,
                lignes_data=lignes_inverses,
            )
        except DjangoValidationError as exc:
            return Response({"detail": exc.messages}, status=status.HTTP_400_BAD_REQUEST)

        originale.status = EcritureComptable.Statut.EXTOURNEE
        originale.reversed_by_id = extourne.id
        originale.save(update_fields=["status", "reversed_by_id"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.EXTOURNE,
            entity_type="Écriture comptable",
            entity_id=str(originale.id),
            entity_label=originale.entry_number,
            after_summary=f"Extournée par {extourne.entry_number} : {motif}",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(EcritureComptableSerializer(extourne).data, status=status.HTTP_201_CREATED)


class BalanceGeneraleView(APIView):
    """Calcule la balance générale exacte (en centimes) via agrégation SQL."""

    permission_classes = [EstMembreEntreprise]

    def get(self, request):
        entreprise = request.membre_entreprise.entreprise
        agregats = (
            LigneEcriture.objects.filter(ecriture__entreprise=entreprise)
            .values("account_id", "account_code", "account_name", "account__nature")
            .annotate(total_debit=Sum("debit_cents"), total_credit=Sum("credit_cents"))
            .order_by("account_code")
        )
        lignes = []
        tot_d = 0
        tot_c = 0
        for row in agregats:
            d = row["total_debit"] or 0
            c = row["total_credit"] or 0
            tot_d += d
            tot_c += c
            lignes.append(
                {
                    "account_id": str(row["account_id"]),
                    "code": row["account_code"],
                    "name": row["account_name"],
                    "nature": row["account__nature"],
                    "debit_cents": d,
                    "credit_cents": c,
                    "net_balance_cents": d - c,
                }
            )
        return Response({"total_debit_cents": tot_d, "total_credit_cents": tot_c, "equilibree": tot_d == tot_c, "lignes": lignes})


class ImmobilisationViewSet(BaseEntrepriseViewSet):
    queryset = Immobilisation.objects.all()
    serializer_class = ImmobilisationSerializer
    permission_classes = [PeutEcrireComptabilite]

    @staticmethod
    def _normaliser_donnees(brut, entreprise, comp_snap=None):
        data = dict(brut) if isinstance(brut, dict) else {}
        mapping = {
            "acquisitionDate": "acquisition_date",
            "acquisitionCostCents": "acquisition_cost_cents",
            "residualValueCents": "residual_value_cents",
            "usefulLifeYears": "useful_life_years",
            "assetAccountId": "asset_account_id",
            "accumulatedDepAccountId": "accumulated_dep_account_id",
            "expenseDepAccountId": "expense_dep_account_id",
            "accumulatedDepCents": "accumulated_dep_cents",
            "disposalDate": "disposal_date",
            "disposalAmountCents": "disposal_amount_cents",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)

        defaults = {
            "asset_account_id": ("2180", "2150", "2100"),
            "accumulated_dep_account_id": ("2818", "2810", "2800"),
            "expense_dep_account_id": ("6811", "6810", "6800"),
        }
        for champ, fallback_codes in defaults.items():
            ref = data.get(champ)
            compte = resoudre_compte_sql(entreprise, ref, comp_snap=comp_snap) if ref else None
            if compte is None:
                compte = resoudre_compte_sql(entreprise, fallback_codes, comp_snap=comp_snap)
            if compte is not None:
                data[champ] = str(compte.id)
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        immo = serializer.save(entreprise=entreprise)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Immobilisation",
            entity_id=str(immo.id),
            entity_label=f"{immo.code} — {immo.name}",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(ImmobilisationSerializer(immo).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        immo = serializer.save()
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(ImmobilisationSerializer(immo).data)

    @transaction.atomic
    def perform_destroy(self, instance):
        if instance.accumulated_dep_cents > 0 or instance.status == "cédée":
            raise DrfValidationError("Une immobilisation amortie ou cédée ne peut pas être supprimée.")
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        synchroniser_entreprise_snapshot_depuis_sql(
            entreprise,
            supprimer_cles={"fixedAssets": {id_suppr}},
        )

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def amortir(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        immo = Immobilisation.objects.select_for_update().get(pk=self.get_object().pk)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)

        if immo.status == "cédée":
            return Response({"detail": "Cette immobilisation a déjà été cédée."}, status=status.HTTP_400_BAD_REQUEST)
        amortissable = max(0, int(immo.acquisition_cost_cents) - int(immo.residual_value_cents) - int(immo.accumulated_dep_cents))
        if amortissable <= 0:
            return Response({"detail": "Cette immobilisation est déjà totalement amortie."}, status=status.HTTP_400_BAD_REQUEST)

        nb_mois = max(1, int(immo.useful_life_years) * 12)
        base_amort = Decimal(max(0, int(immo.acquisition_cost_cents) - int(immo.residual_value_cents)))
        mensuel_defaut = int((base_amort / Decimal(nb_mois)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        mensuel_defaut = max(1, mensuel_defaut)
        raw_amt = request.data.get("amountCents") or request.data.get("amount_cents")
        if raw_amt is not None:
            try:
                mensuel = int(raw_amt)
            except (TypeError, ValueError):
                return Response({"detail": "Montant d'amortissement invalide."}, status=status.HTTP_400_BAD_REQUEST)
        else:
            mensuel = mensuel_defaut
        mensuel = min(amortissable, max(0, mensuel))
        if mensuel <= 0:
            return Response({"detail": "La dotation calculée doit être positive."}, status=status.HTTP_400_BAD_REQUEST)

        dt_op = parse_date_iso(request.data.get("date"))
        compte_dot = resoudre_compte_sql(entreprise, immo.expense_dep_account_id, comp_snap=comp_snap) or resoudre_compte_sql(
            entreprise, ("6811", "6810", "6800"), comp_snap=comp_snap
        )
        compte_amort = resoudre_compte_sql(entreprise, immo.accumulated_dep_account_id, comp_snap=comp_snap) or resoudre_compte_sql(
            entreprise, ("2818", "2810", "2800"), comp_snap=comp_snap
        )
        if not compte_dot or not compte_amort:
            return Response({"detail": "Comptes de dotation ou d'amortissement introuvables."}, status=status.HTTP_400_BAD_REQUEST)

        devise_base = (entreprise.primary_currency or "USD").upper()
        created_by = request.user.full_name or request.user.email
        try:
            EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=_prochain_numero_ecriture_compta(entreprise, "IM", dt_op.year),
                date=dt_op,
                journal=EcritureComptable.Journal.IM,
                reference=immo.code[:120],
                memo=f"Dotation amortissement — {immo.name}",
                source_type="amortissement",
                source_id=str(immo.id),
                created_by=created_by,
                lignes_data=[
                    {
                        "account": compte_dot,
                        "account_code": compte_dot.code,
                        "account_name": compte_dot.name,
                        "description": f"Dotation {immo.code}"[:255],
                        "debit_cents": mensuel,
                        "credit_cents": 0,
                        "currency": devise_base,
                    },
                    {
                        "account": compte_amort,
                        "account_code": compte_amort.code,
                        "account_name": compte_amort.name,
                        "description": f"Amort. cumulé {immo.code}"[:255],
                        "debit_cents": 0,
                        "credit_cents": mensuel,
                        "currency": devise_base,
                    },
                ],
            )
        except (ValueError, DjangoValidationError) as exc:
            msg = "; ".join(exc.messages) if isinstance(exc, DjangoValidationError) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        immo.accumulated_dep_cents = int(immo.accumulated_dep_cents) + mensuel
        immo.save(update_fields=["accumulated_dep_cents"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=created_by,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Amortissement",
            entity_id=str(immo.id),
            entity_label=immo.code,
            after_summary=f"{mensuel} cts",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(ImmobilisationSerializer(immo).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def ceder(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        immo = Immobilisation.objects.select_for_update().get(pk=self.get_object().pk)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)

        if immo.status == "cédée":
            return Response({"detail": "Cette immobilisation est déjà cédée."}, status=status.HTTP_400_BAD_REQUEST)

        dt_op = parse_date_iso(request.data.get("disposalDate") or request.data.get("disposal_date"))
        try:
            prix_cession = int(
                request.data.get("disposalAmountCents")
                if "disposalAmountCents" in request.data
                else request.data.get("disposal_amount_cents") or 0
            )
        except (TypeError, ValueError):
            return Response({"detail": "Prix de cession invalide."}, status=status.HTTP_400_BAD_REQUEST)
        if prix_cession < 0:
            return Response({"detail": "Le prix de cession ne peut pas être négatif."}, status=status.HTTP_400_BAD_REQUEST)

        bank_id = parse_uuid(request.data.get("bankAccountId") or request.data.get("bank_account_id"))
        banque = (
            CompteBancaire.objects.filter(entreprise=entreprise, id=bank_id).first()
            if bank_id
            else CompteBancaire.objects.filter(entreprise=entreprise).first()
        )
        if prix_cession > 0 and banque is None:
            return Response({"detail": "Un compte bancaire d'encaissement est requis pour cette cession."}, status=status.HTTP_400_BAD_REQUEST)

        compte_actif = resoudre_compte_sql(entreprise, immo.asset_account_id, comp_snap=comp_snap) or resoudre_compte_sql(
            entreprise, ("2180", "2150", "2100"), comp_snap=comp_snap
        )
        compte_amort = resoudre_compte_sql(entreprise, immo.accumulated_dep_account_id, comp_snap=comp_snap) or resoudre_compte_sql(
            entreprise, ("2818", "2810", "2800"), comp_snap=comp_snap
        )
        compte_banque_gl = (
            resoudre_compte_sql(entreprise, banque.gl_account_id, comp_snap=comp_snap) if banque else None
        ) or resoudre_compte_sql(entreprise, ("1110", "1120", "1130"), comp_snap=comp_snap)

        if not compte_actif or not compte_amort or (prix_cession > 0 and not compte_banque_gl):
            return Response({"detail": "Comptes comptables requis pour la cession introuvables."}, status=status.HTTP_400_BAD_REQUEST)

        vnc = int(immo.acquisition_cost_cents) - int(immo.accumulated_dep_cents)
        ecart = prix_cession - vnc
        devise_base = (entreprise.primary_currency or "USD").upper()
        lignes = []
        if prix_cession > 0 and compte_banque_gl:
            lignes.append(
                {
                    "account": compte_banque_gl,
                    "account_code": compte_banque_gl.code,
                    "account_name": compte_banque_gl.name,
                    "description": f"Encaissement cession {immo.code}"[:255],
                    "debit_cents": prix_cession,
                    "credit_cents": 0,
                    "currency": devise_base,
                }
            )
        if int(immo.accumulated_dep_cents) > 0:
            lignes.append(
                {
                    "account": compte_amort,
                    "account_code": compte_amort.code,
                    "account_name": compte_amort.name,
                    "description": f"Solde amort. {immo.code}"[:255],
                    "debit_cents": int(immo.accumulated_dep_cents),
                    "credit_cents": 0,
                    "currency": devise_base,
                }
            )
        lignes.append(
            {
                "account": compte_actif,
                "account_code": compte_actif.code,
                "account_name": compte_actif.name,
                "description": f"Sortie actif {immo.code}"[:255],
                "debit_cents": 0,
                "credit_cents": int(immo.acquisition_cost_cents),
                "currency": devise_base,
            }
        )
        if ecart > 0:
            c_plus = resoudre_compte_sql(entreprise, ("7750", "7570", "4190", "4100"), comp_snap=comp_snap)
            if not c_plus:
                return Response({"detail": "Compte de plus-value de cession introuvable."}, status=status.HTTP_400_BAD_REQUEST)
            lignes.append(
                {
                    "account": c_plus,
                    "account_code": c_plus.code,
                    "account_name": c_plus.name,
                    "description": f"Plus-value cession {immo.code}"[:255],
                    "debit_cents": 0,
                    "credit_cents": ecart,
                    "currency": devise_base,
                }
            )
        elif ecart < 0:
            c_moins = resoudre_compte_sql(entreprise, ("6750", "6570", "6200", "6100"), comp_snap=comp_snap)
            if not c_moins:
                return Response({"detail": "Compte de moins-value / VNC cédée introuvable."}, status=status.HTTP_400_BAD_REQUEST)
            lignes.append(
                {
                    "account": c_moins,
                    "account_code": c_moins.code,
                    "account_name": c_moins.name,
                    "description": f"Moins-value cession {immo.code}"[:255],
                    "debit_cents": abs(ecart),
                    "credit_cents": 0,
                    "currency": devise_base,
                }
            )

        created_by = request.user.full_name or request.user.email
        try:
            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=_prochain_numero_ecriture_compta(entreprise, "IM", dt_op.year),
                date=dt_op,
                journal=EcritureComptable.Journal.IM,
                reference=f"CES-{immo.code}"[:120],
                memo=f"Cession immobilisation — {immo.name}",
                source_type="cession_immobilisation",
                source_id=str(immo.id),
                created_by=created_by,
                lignes_data=lignes,
            )
        except (ValueError, DjangoValidationError) as exc:
            msg = "; ".join(exc.messages) if isinstance(exc, DjangoValidationError) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        if prix_cession > 0 and banque is not None:
            taux = _obtenir_taux_devise_compta(entreprise, banque.currency)
            mt_banque = arrondir_centimes(Decimal(prix_cession) / taux) if taux > 0 else prix_cession
            TransactionBancaire.objects.create(
                entreprise=entreprise,
                bank_account=banque,
                date=dt_op,
                description=f"Cession immobilisation {immo.code} — {immo.name}"[:255],
                payee_name=immo.name[:180],
                amount_cents=mt_banque,
                currency=banque.currency,
                status=TransactionBancaire.Statut.CATEGORISEE,
                journal_entry_id=ecriture.id,
                reference=f"CES-{immo.code}"[:120],
            )

        immo.status = "cédée"
        immo.disposal_date = dt_op
        immo.disposal_amount_cents = prix_cession
        immo.save(update_fields=["status", "disposal_date", "disposal_amount_cents"])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=created_by,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Cession immobilisation",
            entity_id=str(immo.id),
            entity_label=immo.code,
            after_summary=f"Prix : {prix_cession} cts",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(ImmobilisationSerializer(immo).data)


class LigneBudgetViewSet(BaseEntrepriseViewSet):
    queryset = LigneBudget.objects.all()
    serializer_class = LigneBudgetSerializer
    permission_classes = [PeutEcrireComptabilite]

    @staticmethod
    def _normaliser_donnees(brut, entreprise, comp_snap=None):
        data = dict(brut) if isinstance(brut, dict) else {}
        mapping = {
            "fiscalYear": "fiscal_year",
            "accountId": "account",
            "costCenterId": "cost_center_id",
            "projectId": "project_id",
            "monthlyAmountsCents": "monthly_amounts_cents",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if data.get("account"):
            compte = resoudre_compte_sql(entreprise, data["account"], comp_snap=comp_snap)
            if compte is not None:
                data["account"] = str(compte.id)
        if data.get("cost_center_id") is None:
            data["cost_center_id"] = ""
        if data.get("project_id") is None:
            data["project_id"] = ""
        return data

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def enregistrer(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        raw_id = parse_uuid(donnees.get("id"))
        existant = LigneBudget.objects.filter(entreprise=entreprise, id=raw_id).first() if raw_id else None
        if existant is None and donnees.get("fiscal_year") and donnees.get("account"):
            existant = LigneBudget.objects.filter(
                entreprise=entreprise,
                fiscal_year=str(donnees["fiscal_year"]),
                account_id=donnees["account"],
                cost_center_id=str(donnees.get("cost_center_id") or ""),
                project_id=str(donnees.get("project_id") or ""),
            ).first()
        if existant is not None:
            serializer = self.get_serializer(existant, data=donnees, partial=True)
            serializer.is_valid(raise_exception=True)
            obj = serializer.save()
        else:
            serializer = self.get_serializer(data=donnees)
            serializer.is_valid(raise_exception=True)
            obj = serializer.save(entreprise=entreprise)
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(LigneBudgetSerializer(obj).data)


class CalendrierEtalementViewSet(BaseEntrepriseViewSet):
    queryset = CalendrierEtalement.objects.all()
    serializer_class = CalendrierEtalementSerializer
    permission_classes = [PeutEcrireComptabilite]


class TacheRevisionViewSet(BaseEntrepriseViewSet):
    queryset = TacheRevisionComptable.objects.all()
    serializer_class = TacheRevisionSerializer
    permission_classes = [PeutEcrireComptabilite]


class CommentaireComptableViewSet(BaseEntrepriseViewSet):
    queryset = CommentaireComptable.objects.all()
    serializer_class = CommentaireComptableSerializer
    permission_classes = [PeutEcrireComptabilite]


class VueRapportViewSet(BaseEntrepriseViewSet):
    queryset = VueRapportEnregistree.objects.all()
    serializer_class = VueRapportSerializer

