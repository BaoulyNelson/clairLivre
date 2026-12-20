from datetime import timedelta
import uuid

from django.utils import timezone
from rest_framework.test import APITestCase, APIClient

from apps.achats.models import BonCommandeAchat, Fournisseur
from apps.banque.models import CompteBancaire, TransactionBancaire
from apps.comptabilite.models import CompteComptable
from apps.noyau.models import (
    AbonnementEntreprise,
    Entreprise,
    IntegrationExterne,
    PlanAbonnement,
    RegleAutomatisation,
)
from apps.paie_projets.models import CyclePaie, Employe
from apps.utilisateurs.models import InvitationUtilisateur, MembreEntreprise, Utilisateur
from apps.ventes.models import (
    CampagneInventaire,
    Client,
    DocumentVente,
    LotStock,
    Produit,
    TransfertStock,
)


class CrossTenantAndPendingLockTests(APITestCase):
    def setUp(self):
        self.entreprise_a = Entreprise.objects.create(name="Tenant A", primary_currency="USD")
        self.entreprise_b = Entreprise.objects.create(name="Tenant B", primary_currency="USD")
        self.owner_a = Utilisateur.objects.create_user(
            email="owner.a.cross@audit.test",
            password="CrossOwner!2026",
            full_name="Owner A",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner_a,
            entreprise=self.entreprise_a,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        self.employee_a = Employe.objects.create(
            entreprise=self.entreprise_a,
            code="EMP-A",
            first_name="A",
            last_name="User",
            base_salary_cents=1000,
        )
        self.employee_b = Employe.objects.create(
            entreprise=self.entreprise_b,
            code="EMP-B",
            first_name="B",
            last_name="User",
            base_salary_cents=1000,
        )
        self.integration_b = IntegrationExterne.objects.create(
            entreprise=self.entreprise_b,
            name="B Integration",
            category="banque",
        )
        self.invitation_b = InvitationUtilisateur.objects.create(
            entreprise=self.entreprise_b,
            code="INV-CROSS-B",
            email="cross.b@audit.test",
            recipient_name="Cross B",
            role=MembreEntreprise.Role.EMPLOYE,
            invited_by_name="Owner B",
            expires_at=timezone.now() + timedelta(days=30),
        )
        self.client_b = Client.objects.create(
            entreprise=self.entreprise_b,
            code="CLI-B",
            name="Client B",
            currency="USD",
        )
        self.document_b = DocumentVente.objects.create(
            entreprise=self.entreprise_b,
            type=DocumentVente.TypeDocument.FACTURE,
            number="FAC-B-0001",
            customer=self.client_b,
            currency="USD",
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.owner_a)

    def _credentials_a(self):
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise_a.id))

    def _assert_foreign_resource_isolation(self, model, instance, collection_url, patch_data):
        self._credentials_a()
        before = model.objects.filter(pk=instance.pk).values().get()

        list_response = self.client.get(collection_url)
        self.assertEqual(list_response.status_code, 200, collection_url)
        self.assertNotIn(str(instance.pk), str(list_response.data), collection_url)

        detail_url = f"{collection_url}{instance.pk}/"
        for method, data in (
            ("get", None),
            ("patch", patch_data),
            ("delete", None),
        ):
            self._credentials_a()
            if data is None:
                response = getattr(self.client, method)(detail_url)
            else:
                response = getattr(self.client, method)(detail_url, data, format="json")
            self.assertIn(
                response.status_code,
                (403, 404),
                f"{method.upper()} {detail_url}: {response.status_code}",
            )
            self.assertEqual(
                model.objects.filter(pk=instance.pk).values().get(),
                before,
                f"{method.upper()} {detail_url} a modifié l'objet de l'entreprise B",
            )

    def test_cross_tenant_crud_matrix_covers_business_route_families(self):
        account_b = CompteComptable.objects.create(
            entreprise=self.entreprise_b,
            code="6140",
            name="Charge Beta",
            type="charges_exploitation",
            nature=CompteComptable.Nature.CHARGES,
        )
        bank_account_b = CompteBancaire.objects.create(
            entreprise=self.entreprise_b,
            name="Banque Beta",
            bank_name="Banque B",
            account_number_masked="****9900",
            currency="USD",
            gl_account_id=account_b.id,
        )
        supplier_b = Fournisseur.objects.create(
            entreprise=self.entreprise_b,
            code="FRN-B",
            name="Fournisseur Beta",
        )

        cases = [
            (
                Entreprise,
                self.entreprise_b,
                "/api/v1/noyau/entreprises/",
                {"name": "Entreprise compromise"},
            ),
            (
                IntegrationExterne,
                self.integration_b,
                "/api/v1/noyau/integrations/",
                {"name": "Intégration compromise"},
            ),
            (
                InvitationUtilisateur,
                self.invitation_b,
                "/api/v1/auth/invitations/",
                {"recipient_name": "Invitation compromise"},
            ),
            (
                CompteComptable,
                account_b,
                "/api/v1/comptabilite/comptes/",
                {"name": "Compte compromis"},
            ),
            (
                Client,
                self.client_b,
                "/api/v1/ventes/clients/",
                {"name": "Client compromis"},
            ),
            (
                DocumentVente,
                self.document_b,
                "/api/v1/ventes/documents/",
                {"number": "FAC-COMPROMISE"},
            ),
            (
                Fournisseur,
                supplier_b,
                "/api/v1/achats/fournisseurs/",
                {"name": "Fournisseur compromis"},
            ),
            (
                CompteBancaire,
                bank_account_b,
                "/api/v1/banque/comptes/",
                {"name": "Banque compromise"},
            ),
            (
                Employe,
                self.employee_b,
                "/api/v1/paie-projets/employes/",
                {"first_name": "Employé compromis"},
            ),
        ]

        for model, instance, collection_url, patch_data in cases:
            with self.subTest(route_family=collection_url):
                self._assert_foreign_resource_isolation(
                    model,
                    instance,
                    collection_url,
                    patch_data,
                )

    def test_cross_tenant_custom_action_matrix_preserves_foreign_objects(self):
        account_a = CompteComptable.objects.create(
            entreprise=self.entreprise_a,
            code="6140",
            name="Charge Alpha",
            type="charges_exploitation",
            nature=CompteComptable.Nature.CHARGES,
        )
        account_b = CompteComptable.objects.create(
            entreprise=self.entreprise_b,
            code="6140",
            name="Charge Beta",
            type="charges_exploitation",
            nature=CompteComptable.Nature.CHARGES,
        )
        rule_b = RegleAutomatisation.objects.create(
            entreprise=self.entreprise_b,
            name="Règle Beta",
            trigger="facture_en_retard",
            action_label="Notifier",
        )
        supplier_b = Fournisseur.objects.create(
            entreprise=self.entreprise_b,
            code="FRN-ACTION-B",
            name="Fournisseur action Beta",
        )
        bank_account_b = CompteBancaire.objects.create(
            entreprise=self.entreprise_b,
            name="Compte action Beta",
            bank_name="Banque B",
            account_number_masked="****9901",
            currency="USD",
            gl_account_id=account_b.id,
        )
        transaction_b = TransactionBancaire.objects.create(
            entreprise=self.entreprise_b,
            bank_account=bank_account_b,
            description="Transaction protégée",
            amount_cents=-500,
            currency="USD",
        )
        cycle_b = CyclePaie.objects.create(
            entreprise=self.entreprise_b,
            period_label="Paie Beta",
            start_date="2026-01-01",
            end_date="2026-01-31",
            status=CyclePaie.Statut.VALIDE,
        )
        purchase_order_b = BonCommandeAchat.objects.create(
            entreprise=self.entreprise_b,
            number="BC-ACTION-B",
            vendor=supplier_b,
            currency="USD",
        )
        transfer_b = TransfertStock.objects.create(
            entreprise=self.entreprise_b,
            number="TRF-ACTION-B",
            source_warehouse_id=uuid.uuid4(),
            dest_warehouse_id=uuid.uuid4(),
            status=TransfertStock.Statut.BROUILLON,
        )
        transfer_receive_b = TransfertStock.objects.create(
            entreprise=self.entreprise_b,
            number="TRF-RECEIVE-B",
            source_warehouse_id=uuid.uuid4(),
            dest_warehouse_id=uuid.uuid4(),
            status=TransfertStock.Statut.EN_TRANSIT,
        )
        transfer_cancel_b = TransfertStock.objects.create(
            entreprise=self.entreprise_b,
            number="TRF-CANCEL-B",
            source_warehouse_id=uuid.uuid4(),
            dest_warehouse_id=uuid.uuid4(),
            status=TransfertStock.Statut.BROUILLON,
        )
        inventory_b = CampagneInventaire.objects.create(
            entreprise=self.entreprise_b,
            number="INV-ACTION-B",
            warehouse_id=uuid.uuid4(),
            status=CampagneInventaire.Statut.EN_COURS,
        )
        inventory_cancel_b = CampagneInventaire.objects.create(
            entreprise=self.entreprise_b,
            number="INV-CANCEL-B",
            warehouse_id=uuid.uuid4(),
            status=CampagneInventaire.Statut.EN_COURS,
        )
        product_b = Produit.objects.create(
            entreprise=self.entreprise_b,
            sku="SKU-LOT-B",
            name="Produit Beta avec lot",
        )
        lot_b = LotStock.objects.create(
            entreprise=self.entreprise_b,
            product=product_b,
            batch_number="LOT-B-001",
            qty=5,
            unit_cost_cents=100,
        )
        self.document_b.status = DocumentVente.Statut.ENVOYEE
        self.document_b.save(update_fields=["status"])

        for collection_url, instance in (
            ("/api/v1/ventes/transferts-stock/", transfer_b),
            ("/api/v1/ventes/inventaires-physiques/", inventory_b),
            ("/api/v1/ventes/lots-stock/", lot_b),
        ):
            self._credentials_a()
            response = self.client.get(collection_url)
            self.assertEqual(response.status_code, 200, collection_url)
            self.assertNotIn(str(instance.pk), str(response.data), collection_url)

        lot_before = LotStock.objects.filter(pk=lot_b.pk).values().get()
        lot_url = f"/api/v1/ventes/lots-stock/{lot_b.id}/"
        self._credentials_a()
        patch_response = self.client.patch(lot_url, {"qty": 99}, format="json")
        self.assertEqual(patch_response.status_code, 404)
        self.assertEqual(LotStock.objects.filter(pk=lot_b.pk).values().get(), lot_before)
        self._credentials_a()
        delete_response = self.client.delete(lot_url)
        self.assertEqual(delete_response.status_code, 404)
        self.assertEqual(LotStock.objects.filter(pk=lot_b.pk).values().get(), lot_before)

        cases = [
            (
                "noyau/integrations/tester",
                IntegrationExterne,
                self.integration_b,
                "/api/v1/noyau/integrations/tester/",
                {"companyId": str(self.entreprise_a.id), "integrationId": str(self.integration_b.id)},
            ),
            (
                "noyau/regles-automatisation/basculer",
                RegleAutomatisation,
                rule_b,
                f"/api/v1/noyau/regles-automatisation/{rule_b.id}/basculer/",
                {},
            ),
            (
                "auth/invitations/revoquer",
                InvitationUtilisateur,
                self.invitation_b,
                f"/api/v1/auth/invitations/{self.invitation_b.id}/revoquer/",
                {},
            ),
            (
                "comptabilite/comptes/fusionner",
                CompteComptable,
                account_b,
                f"/api/v1/comptabilite/comptes/{account_b.id}/fusionner/",
                {"targetId": str(account_a.id)},
            ),
            (
                "ventes/documents/marquer-envoi",
                DocumentVente,
                self.document_b,
                f"/api/v1/ventes/documents/{self.document_b.id}/marquer-envoi/",
                {"status": DocumentVente.Statut.VUE},
            ),
            (
                "achats/bons-commande/annuler",
                BonCommandeAchat,
                purchase_order_b,
                f"/api/v1/achats/bons-commande/{purchase_order_b.id}/annuler/",
                {},
            ),
            (
                "banque/transactions/exclure",
                TransactionBancaire,
                transaction_b,
                f"/api/v1/banque/transactions/{transaction_b.id}/exclure/",
                {},
            ),
            (
                "paie-projets/cycles-paie/payer",
                CyclePaie,
                cycle_b,
                f"/api/v1/paie-projets/cycles-paie/{cycle_b.id}/payer/",
                {},
            ),
            (
                "ventes/transferts-stock/dispatch",
                TransfertStock,
                transfer_b,
                f"/api/v1/ventes/transferts-stock/{transfer_b.id}/dispatch/",
                {},
            ),
            (
                "ventes/transferts-stock/recevoir",
                TransfertStock,
                transfer_receive_b,
                f"/api/v1/ventes/transferts-stock/{transfer_receive_b.id}/recevoir/",
                {},
            ),
            (
                "ventes/transferts-stock/annuler",
                TransfertStock,
                transfer_cancel_b,
                f"/api/v1/ventes/transferts-stock/{transfer_cancel_b.id}/annuler/",
                {},
            ),
            (
                "ventes/inventaires-physiques/reconcilier",
                CampagneInventaire,
                inventory_b,
                f"/api/v1/ventes/inventaires-physiques/{inventory_b.id}/reconcilier/",
                {},
            ),
            (
                "ventes/inventaires-physiques/annuler",
                CampagneInventaire,
                inventory_cancel_b,
                f"/api/v1/ventes/inventaires-physiques/{inventory_cancel_b.id}/annuler/",
                {},
            ),
        ]

        for label, model, instance, url, data in cases:
            with self.subTest(action=label):
                self._credentials_a()
                before = model.objects.filter(pk=instance.pk).values().get()
                response = self.client.post(url, data, format="json")
                self.assertIn(
                    response.status_code,
                    (403, 404),
                    f"POST {url}: {response.status_code}",
                )
                self.assertEqual(
                    model.objects.filter(pk=instance.pk).values().get(),
                    before,
                    f"L'action {label} a modifié l'objet de l'entreprise B",
                )

    def test_cross_tenant_object_urls_return_404_or_403(self):
        cases = [
            ("get", f"/api/v1/paie-projets/employes/{self.employee_b.id}/"),
            ("patch", f"/api/v1/paie-projets/employes/{self.employee_b.id}/"),
            ("delete", f"/api/v1/paie-projets/employes/{self.employee_b.id}/"),
            ("get", f"/api/v1/ventes/documents/{self.document_b.id}/"),
            ("patch", f"/api/v1/ventes/documents/{self.document_b.id}/"),
            ("get", f"/api/v1/auth/invitations/{self.invitation_b.id}/"),
            ("get", f"/api/v1/noyau/integrations/{self.integration_b.id}/"),
        ]
        for method, url in cases:
            self._credentials_a()
            response = getattr(self.client, method)(url, {"firstName": "HACK"} if method == "patch" else None, format="json")
            self.assertIn(response.status_code, (403, 404), f"{method.upper()} {url}")

    def test_cross_tenant_import_and_company_header_are_rejected(self):
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise_b.id))
        response = self.client.post(
            "/api/v1/paie-projets/import-masse/",
            {
                "companyId": str(self.entreprise_b.id),
                "type": "employes",
                "rows": [{"firstName": "Cross", "lastName": "Tenant", "baseSalary": "100"}],
            },
            format="json",
        )
        self.assertIn(response.status_code, (403, 404))

    def test_pending_payment_locks_reads_and_writes_across_business_endpoints(self):
        plan = PlanAbonnement.objects.create(
            code="lock-cross",
            name="Lock Cross",
            currency="USD",
            monthly_price_cents=1000,
            annual_price_cents=10000,
        )
        AbonnementEntreprise.objects.create(
            entreprise=self.entreprise_a,
            plan=plan,
            plan_code=plan.code,
            plan_name_snapshot=plan.name,
            status=AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT,
            modality=AbonnementEntreprise.Modalite.ACHAT,
            billing_cycle=AbonnementEntreprise.Frequence.MENSUEL,
            unit_price_cents_snapshot=1000,
            currency_snapshot="USD",
        )
        self._credentials_a()
        endpoints = [
            ("get", "/api/v1/paie-projets/employes/", None),
            ("post", "/api/v1/paie-projets/import-masse/", {
                "type": "employes",
                "rows": [{"firstName": "Blocked", "lastName": "Write", "baseSalary": "100"}],
            }),
            ("get", "/api/v1/noyau/integrations/", None),
            ("post", "/api/v1/noyau/integrations/tester/", {
                "companyId": str(self.entreprise_a.id),
                "integrationId": "missing",
            }),
            ("get", "/api/v1/auth/invitations/", None),
            ("get", "/api/v1/abonnements/mon-espace/", None),
        ]
        for method, url, body in endpoints:
            if body is None:
                response = getattr(self.client, method)(url)
            else:
                response = getattr(self.client, method)(url, body, format="json")
            self.assertIn(response.status_code, (402, 403), f"{method.upper()} {url}: {response.status_code}")
