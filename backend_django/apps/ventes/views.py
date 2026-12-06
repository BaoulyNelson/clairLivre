"""Vues DRF ventes : clients, produits, stocks, facturation et conversion devis -> facture."""
from copy import deepcopy
from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.noyau.models import Entreprise, EspaceSnapshot, JournalAudit
from apps.utilisateurs.services_telephone import extraire_ip_cliente
from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.views import BaseEntrepriseViewSet
from .models import (
    AvisClient,
    Client,
    ContratClient,
    DocumentVente,
    EncaissementClient,
    LigneDocumentVente,
    MouvementStock,
    OpportuniteCrm,
    Produit,
)
from .permissions import PeutGererVentes
from .services import generer_prochain_numero_document_vente
from .serializers import (
    AvisClientSerializer,
    ClientSerializer,
    ContratClientSerializer,
    DocumentVenteSerializer,
    EncaissementClientSerializer,
    MouvementStockSerializer,
    OpportuniteCrmSerializer,
    ProduitSerializer,
)


class ClientViewSet(BaseEntrepriseViewSet):
    queryset = Client.objects.all()
    serializer_class = ClientSerializer
    permission_classes = [PeutGererVentes]
    search_fields = ["code", "name", "company_name", "email", "nif"]


class ProduitViewSet(BaseEntrepriseViewSet):
    queryset = Produit.objects.all()
    serializer_class = ProduitSerializer
    permission_classes = [PeutGererVentes]
    search_fields = ["sku", "name", "category"]


class MouvementStockViewSet(BaseEntrepriseViewSet):
    queryset = MouvementStock.objects.select_related("product")
    serializer_class = MouvementStockSerializer
    permission_classes = [PeutGererVentes]


class DocumentVenteViewSet(BaseEntrepriseViewSet):
    queryset = DocumentVente.objects.select_related("customer").prefetch_related("lines")
    serializer_class = DocumentVenteSerializer
    permission_classes = [PeutGererVentes]
    filterset_fields = ["type", "status", "customer", "currency"]
    search_fields = ["number", "customer__name"]

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        from .services import generer_prochain_numero_document_vente
        requested_number = str(serializer.validated_data.get("number") or "").strip()
        if serializer.validated_data.get("type") == DocumentVente.TypeDocument.FACTURE:
            prefix = request.membre_entreprise.entreprise.invoice_prefix or "FAC"
            serializer.validated_data["number"] = generer_prochain_numero_document_vente(
                request.membre_entreprise.entreprise,
                prefixe=prefix,
            )
        elif requested_number:
            serializer.validated_data["number"] = requested_number
        requested_status = str(serializer.validated_data.get("status") or DocumentVente.Statut.BROUILLON)
        if requested_status not in {
            DocumentVente.Statut.BROUILLON,
            DocumentVente.Statut.ENVOYEE,
        }:
            return Response(
                {"detail": "Une pièce validée ne peut pas être créée directement avec un statut payé, annulé ou partiel."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        document = serializer.save(entreprise=request.membre_entreprise.entreprise)

        if document.status != DocumentVente.Statut.BROUILLON:
            entreprise = document.entreprise
            compte_clients = CompteComptable.objects.filter(
                entreprise=entreprise,
                code__in=("1200", "P4-1200"),
            ).order_by("-code").first()
            compte_ventes = CompteComptable.objects.filter(
                entreprise=entreprise,
                code__in=("4100", "P4-4100"),
            ).order_by("-code").first()
            compte_taxes = CompteComptable.objects.filter(
                entreprise=entreprise,
                code__in=("2410", "P4-2410"),
            ).order_by("-code").first()
            if not compte_clients or not compte_ventes:
                return Response(
                    {"detail": "Comptes clients ou ventes non configurés pour la comptabilisation."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            lines = [
                {
                    "account": compte_clients,
                    "account_code": compte_clients.code,
                    "account_name": compte_clients.name,
                    "description": f"Créance client {document.number}",
                    "debit_cents": document.total_cents - document.withholding_cents,
                    "credit_cents": 0,
                    "currency": document.currency,
                    "foreign_amount_cents": document.total_cents - document.withholding_cents,
                    "exchange_rate": document.exchange_rate,
                    "contact_id": str(document.customer_id),
                    "contact_name": document.customer.name,
                },
                {
                    "account": compte_ventes,
                    "account_code": compte_ventes.code,
                    "account_name": compte_ventes.name,
                    "description": f"Produit des ventes {document.number}",
                    "debit_cents": 0,
                    "credit_cents": document.subtotal_cents - document.discount_total_cents,
                    "currency": document.currency,
                    "foreign_amount_cents": document.subtotal_cents - document.discount_total_cents,
                    "exchange_rate": document.exchange_rate,
                    "contact_id": str(document.customer_id),
                    "contact_name": document.customer.name,
                },
            ]
            if document.tax_total_cents and compte_taxes:
                lines.append(
                    {
                        "account": compte_taxes,
                        "account_code": compte_taxes.code,
                        "account_name": compte_taxes.name,
                        "description": f"Taxe collectée {document.number}",
                        "debit_cents": 0,
                        "credit_cents": document.tax_total_cents,
                        "currency": document.currency,
                        "foreign_amount_cents": document.tax_total_cents,
                        "exchange_rate": document.exchange_rate,
                        "contact_id": str(document.customer_id),
                        "contact_name": document.customer.name,
                    }
                )
            entry = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=f"VE-{document.number}",
                date=document.date,
                journal="VE",
                reference=document.number,
                memo=f"Facturation client {document.customer.name}",
                source_type="document_vente",
                source_id=str(document.id),
                created_by=request.user.full_name or request.user.email,
                lignes_data=lines,
            )
            document.journal_entry_id = entry.id
            document.save(update_fields=["journal_entry_id"])
            JournalAudit.enregistrer_scelle(
                entreprise=entreprise,
                user_id=str(request.user.id),
                user_name=request.user.full_name or request.user.email,
                user_role=request.membre_entreprise.role,
                action=JournalAudit.Action.VALIDATION,
                entity_type="Document de vente",
                entity_id=str(document.id),
                entity_label=document.number,
                before_summary="Brouillon",
                after_summary=f"Validée; écriture {entry.entry_number}",
                ip_address=extraire_ip_cliente(request),
                user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
            )

        snap, _ = EspaceSnapshot.objects.get_or_create(id=1)
        if isinstance(snap.payload, dict):
            payload = deepcopy(snap.payload)
            companies = payload.get("companies")
            company = (
                dict(companies.get(str(document.entreprise_id)) or {})
                if isinstance(companies, dict)
                else {}
            )
            documents = list(company.get("salesDocuments") or [])
            projection = {
                "id": str(document.id),
                "type": document.type,
                "number": document.number,
                "customerId": str(document.customer_id),
                "date": document.date.isoformat(),
                "dueDate": document.due_date.isoformat(),
                "currency": document.currency,
                "exchangeRate": float(document.exchange_rate),
                "subtotalCents": document.subtotal_cents,
                "discountTotalCents": document.discount_total_cents,
                "taxTotalCents": document.tax_total_cents,
                "withholdingCents": document.withholding_cents,
                "shippingCents": document.shipping_cents,
                "totalCents": document.total_cents,
                "paidCents": document.paid_cents,
                "status": document.status,
                "notes": document.notes,
                "journalEntryId": str(document.journal_entry_id) if document.journal_entry_id else None,
            }
            documents = [item for item in documents if not (isinstance(item, dict) and item.get("number") == document.number)]
            documents.insert(0, projection)
            company["salesDocuments"] = documents
            if isinstance(companies, dict):
                companies[str(document.entreprise_id)] = company
            else:
                payload["companies"] = {str(document.entreprise_id): company}
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])

        headers = self.get_success_headers(serializer.data)
        return Response(DocumentVenteSerializer(document).data, status=status.HTTP_201_CREATED, headers=headers)

    def perform_update(self, serializer):
        instance = self.get_object()
        if instance.status != DocumentVente.Statut.BROUILLON or instance.journal_entry_id is not None:
            raise ValidationError(
                "Une pièce validée ne peut pas être modifiée directement : "
                "utilisez une annulation, une extourne ou un avoir."
            )
        super().perform_update(serializer)

    def perform_destroy(self, instance):
        if instance.status != DocumentVente.Statut.BROUILLON or instance.journal_entry_id is not None:
            raise ValidationError(
                "Une pièce validée ne peut pas être supprimée directement : "
                "utilisez une annulation, une extourne ou un avoir."
            )
        super().perform_destroy(instance)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def convertir_en_facture(self, request, pk=None):
        Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        source = DocumentVente.objects.select_for_update().get(pk=self.get_object().pk)
        if source.type not in (
            DocumentVente.TypeDocument.DEVIS,
            DocumentVente.TypeDocument.PREFACTURE,
            DocumentVente.TypeDocument.COMMANDE,
        ):
            return Response(
                {"detail": "Seuls les devis, préfactures et commandes clients peuvent être convertis en facture."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if source.status == DocumentVente.Statut.CONVERTI:
            return Response({"detail": "Ce document a déjà été converti."}, status=status.HTTP_400_BAD_REQUEST)

        entreprise = source.entreprise
        prefixe = entreprise.invoice_prefix or "FAC"
        numero_facture = generer_prochain_numero_document_vente(entreprise, prefixe=prefixe)

        facture = DocumentVente.objects.create(
            entreprise=entreprise,
            type=DocumentVente.TypeDocument.FACTURE,
            number=numero_facture,
            customer=source.customer,
            date=timezone.localdate(),
            due_date=timezone.localdate(),
            currency=source.currency,
            exchange_rate=source.exchange_rate,
            shipping_cents=source.shipping_cents,
            deposit_applied_cents=source.deposit_applied_cents,
            subtotal_cents=source.subtotal_cents,
            discount_total_cents=source.discount_total_cents,
            tax_total_cents=source.tax_total_cents,
            withholding_cents=source.withholding_cents,
            total_cents=source.total_cents,
            paid_cents=0,
            status=DocumentVente.Statut.ENVOYEE,
            notes=source.notes,
            legal_mentions=source.legal_mentions,
            template_style=source.template_style,
            location_id=source.location_id,
            cost_center_id=source.cost_center_id,
            custom_fields=source.custom_fields,
            converted_from_id=source.id,
        )
        for ligne in source.lines.all():
            LigneDocumentVente.objects.create(
                document=facture,
                product=ligne.product,
                description=ligne.description,
                quantity=ligne.quantity,
                unit_price_cents=ligne.unit_price_cents,
                discount_percent=ligne.discount_percent,
                tax_rate_id=ligne.tax_rate_id,
                account_id=ligne.account_id,
                cost_center_id=ligne.cost_center_id,
                location_id=ligne.location_id,
                project_id=ligne.project_id,
                billable_customer_id=ligne.billable_customer_id,
                subtotal_cents=ligne.subtotal_cents,
                tax_cents=ligne.tax_cents,
                total_cents=ligne.total_cents,
            )
        source.status = DocumentVente.Statut.CONVERTI
        source.save(update_fields=["status"])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Facture client",
            entity_id=str(facture.id),
            entity_label=facture.number,
            after_summary=f"Convertie depuis {source.number}",
        )
        return Response(DocumentVenteSerializer(facture).data, status=status.HTTP_201_CREATED)


class EncaissementClientViewSet(BaseEntrepriseViewSet):
    queryset = EncaissementClient.objects.select_related("customer")
    serializer_class = EncaissementClientSerializer
    permission_classes = [PeutGererVentes]
    filterset_fields = ["customer", "method", "currency"]


class OpportuniteCrmViewSet(BaseEntrepriseViewSet):
    queryset = OpportuniteCrm.objects.select_related("customer")
    serializer_class = OpportuniteCrmSerializer
    permission_classes = [PeutGererVentes]
    filterset_fields = ["stage", "customer", "currency"]
    search_fields = ["code", "title", "prospect_name", "customer__name"]

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def convertir_en_devis(self, request, pk=None):
        Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        opp = OpportuniteCrm.objects.select_for_update().get(pk=self.get_object().pk)
        entreprise = opp.entreprise
        client = opp.customer or Client.objects.filter(entreprise=entreprise).first()
        if not client:
            return Response({"detail": "Aucun client disponible pour créer le devis."}, status=status.HTTP_400_BAD_REQUEST)

        prefixe = entreprise.quote_prefix or "DEV"
        numero = generer_prochain_numero_document_vente(entreprise, prefixe=prefixe)

        devis = DocumentVente.objects.create(
            entreprise=entreprise,
            type=DocumentVente.TypeDocument.DEVIS,
            number=numero,
            customer=client,
            date=timezone.localdate(),
            due_date=opp.expected_close_date or timezone.localdate(),
            currency=opp.currency or client.currency,
            subtotal_cents=opp.estimated_amount_cents,
            total_cents=opp.estimated_amount_cents,
            status=DocumentVente.Statut.ENVOYEE,
            notes=opp.notes or f"Devis issu de l'opportunité CRM : {opp.title}",
        )
        LigneDocumentVente.objects.create(
            document=devis,
            description=opp.title,
            quantity=1,
            unit_price_cents=opp.estimated_amount_cents,
            subtotal_cents=opp.estimated_amount_cents,
            total_cents=opp.estimated_amount_cents,
        )
        opp.converted_doc_id = devis.id
        if opp.stage in (OpportuniteCrm.Etape.PROSPECT, OpportuniteCrm.Etape.QUALIFICATION):
            opp.stage = OpportuniteCrm.Etape.OFFRE_ENVOYEE
        opp.save(update_fields=["converted_doc_id", "stage"])
        return Response(DocumentVenteSerializer(devis).data, status=status.HTTP_201_CREATED)


class ContratClientViewSet(BaseEntrepriseViewSet):
    queryset = ContratClient.objects.select_related("customer")
    serializer_class = ContratClientSerializer
    permission_classes = [PeutGererVentes]
    filterset_fields = ["status", "billing_frequency", "customer"]
    search_fields = ["number", "title", "customer__name"]


class AvisClientViewSet(BaseEntrepriseViewSet):
    queryset = AvisClient.objects.select_related("customer")
    serializer_class = AvisClientSerializer
    permission_classes = [PeutGererVentes]
    filterset_fields = ["customer", "is_published", "source"]
    search_fields = ["customer_name", "comment"]
