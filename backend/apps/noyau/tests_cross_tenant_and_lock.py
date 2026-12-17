from datetime import timedelta

from django.utils import timezone
from rest_framework.test import APITestCase, APIClient

from apps.noyau.models import (
    AbonnementEntreprise,
    Entreprise,
    IntegrationExterne,
    PlanAbonnement,
)
from apps.paie_projets.models import Employe
from apps.utilisateurs.models import InvitationUtilisateur, MembreEntreprise, Utilisateur
from apps.ventes.models import Client, DocumentVente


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
