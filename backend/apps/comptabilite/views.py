"""Vues DRF comptabilité : grand livre scellé, extourne et balance générale SQL."""
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.noyau.models import JournalAudit
from apps.noyau.permissions import EstMembreEntreprise
from apps.noyau.views import BaseEntrepriseViewSet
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


class CompteComptableViewSet(BaseEntrepriseViewSet):
    queryset = CompteComptable.objects.all()
    serializer_class = CompteComptableSerializer
    permission_classes = [PeutEcrireComptabilite]


class EcritureComptableViewSet(BaseEntrepriseViewSet):
    queryset = EcritureComptable.objects.prefetch_related("lines")
    serializer_class = EcritureComptableSerializer
    permission_classes = [PeutEcrireComptabilite]
    http_method_names = ["get", "post", "head", "options"]

    def create(self, request, *args, **kwargs):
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

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def extourner(self, request, pk=None):
        from datetime import date as dt_date

        originale = EcritureComptable.objects.select_for_update().get(pk=self.get_object().pk)
        if originale.status == EcritureComptable.Statut.EXTOURNEE:
            return Response({"detail": "Cette écriture est déjà extournée."}, status=status.HTTP_400_BAD_REQUEST)

        brut_date = request.data.get("reversal_date")
        if brut_date:
            try:
                date_extourne = dt_date.fromisoformat(str(brut_date)[:10])
            except ValueError:
                return Response({"detail": "Format de date d'extourne invalide (AAAA-MM-JJ requis)."}, status=status.HTTP_400_BAD_REQUEST)
        else:
            date_extourne = timezone.localdate()

        motif = (request.data.get("reason") or "Extourne comptable").strip()
        lignes_inverses = [
            {
                "account": l.account,
                "account_code": l.account_code,
                "account_name": l.account_name,
                "description": f"Extourne : {l.description}",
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
                entreprise=originale.entreprise,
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
            entreprise=originale.entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.EXTOURNE,
            entity_type="Écriture comptable",
            entity_id=str(originale.id),
            entity_label=originale.entry_number,
            after_summary=f"Extournée par {extourne.entry_number} : {motif}",
        )
        return Response(EcritureComptableSerializer(extourne).data, status=status.HTTP_201_CREATED)


class BalanceGeneraleView(APIView):
    """Calcule la balance générale exacte (en centimes) via agrégation SQL PostgreSQL."""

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


class LigneBudgetViewSet(BaseEntrepriseViewSet):
    queryset = LigneBudget.objects.all()
    serializer_class = LigneBudgetSerializer
    permission_classes = [PeutEcrireComptabilite]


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
