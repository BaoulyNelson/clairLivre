"""Vues DRF banque : flux bancaires, catégorisation, règles automatiques et clôture de rapprochement."""
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.noyau.models import JournalAudit
from apps.noyau.views import BaseEntrepriseViewSet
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


class CompteBancaireViewSet(BaseEntrepriseViewSet):
    queryset = CompteBancaire.objects.all()
    serializer_class = CompteBancaireSerializer
    permission_classes = [PeutGererBanque]


class TransactionBancaireViewSet(BaseEntrepriseViewSet):
    queryset = TransactionBancaire.objects.select_related("bank_account")
    serializer_class = TransactionBancaireSerializer
    permission_classes = [PeutGererBanque]
    filterset_fields = ["bank_account", "status", "currency"]
    search_fields = ["description", "payee_name", "reference"]

    @action(detail=True, methods=["post"])
    def categoriser(self, request, pk=None):
        from apps.comptabilite.models import CompteComptable
        from apps.noyau.models import TauxTaxe

        tx = self.get_object()
        account_id = request.data.get("category_account_id")
        if not account_id:
            return Response({"detail": "Le compte comptable de catégorisation est requis."}, status=status.HTTP_400_BAD_REQUEST)
        if not CompteComptable.objects.filter(entreprise=tx.entreprise, id=account_id).exists():
            return Response({"detail": "Compte comptable introuvable dans l'entreprise active."}, status=status.HTTP_400_BAD_REQUEST)
        tax_rate_id = request.data.get("tax_rate_id")
        if tax_rate_id and not TauxTaxe.objects.filter(entreprise=tx.entreprise, id=tax_rate_id).exists():
            return Response({"detail": "Taux de taxe introuvable dans l'entreprise active."}, status=status.HTTP_400_BAD_REQUEST)

        tx.category_account_id = account_id
        tx.tax_rate_id = tax_rate_id or tx.tax_rate_id
        tx.matched_doc_id = request.data.get("matched_doc_id") or tx.matched_doc_id
        tx.matched_doc_type = request.data.get("matched_doc_type") or tx.matched_doc_type
        tx.status = TransactionBancaire.Statut.CATEGORISEE
        tx.save(
            update_fields=[
                "category_account_id",
                "tax_rate_id",
                "matched_doc_id",
                "matched_doc_type",
                "status",
            ]
        )
        return Response(TransactionBancaireSerializer(tx).data)


class RegleBancaireViewSet(BaseEntrepriseViewSet):
    queryset = RegleBancaire.objects.all()
    serializer_class = RegleBancaireSerializer
    permission_classes = [PeutGererBanque]


class RapprochementBancaireViewSet(BaseEntrepriseViewSet):
    queryset = RapprochementBancaire.objects.select_related("bank_account")
    serializer_class = RapprochementBancaireSerializer
    permission_classes = [PeutGererBanque]

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def cloturer(self, request, pk=None):
        rapprochement = self.get_object()
        if rapprochement.status == RapprochementBancaire.Statut.CLOTURE:
            return Response({"detail": "Ce rapprochement est déjà clôturé."}, status=status.HTTP_400_BAD_REQUEST)

        ids_pointes = request.data.get("cleared_transaction_ids") or rapprochement.cleared_transaction_ids or []
        total_pointe = (
            TransactionBancaire.objects.filter(
                entreprise=rapprochement.entreprise,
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
            entreprise=rapprochement.entreprise,
            bank_account=rapprochement.bank_account,
            id__in=ids_pointes,
        ).update(status=TransactionBancaire.Statut.RAPPROCHEE, reconciliation_id=rapprochement.id)

        rapprochement.cleared_transaction_ids = ids_pointes
        rapprochement.status = RapprochementBancaire.Statut.CLOTURE
        rapprochement.closed_at = timezone.now()
        rapprochement.closed_by = request.user.full_name or request.user.email
        rapprochement.save(update_fields=["cleared_transaction_ids", "status", "closed_at", "closed_by"])

        JournalAudit.enregistrer_scelle(
            entreprise=rapprochement.entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VERROUILLAGE,
            entity_type="Rapprochement bancaire",
            entity_id=str(rapprochement.id),
            entity_label=f"{rapprochement.bank_account.name} ({rapprochement.statement_date})",
            after_summary=f"Clôturé avec {len(ids_pointes)} transactions pointées",
        )
        return Response(RapprochementBancaireSerializer(rapprochement).data)


class ChequeEmisViewSet(BaseEntrepriseViewSet):
    queryset = ChequeEmis.objects.select_related("bank_account")
    serializer_class = ChequeEmisSerializer
    permission_classes = [PeutGererBanque]
