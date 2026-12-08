"""Vues DRF achats : fournisseurs, commandes, réceptions, factures/dépenses et approbation hiérarchique."""
from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.banque.models import CompteBancaire
from apps.noyau.models import JournalAudit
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
