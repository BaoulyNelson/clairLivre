from rest_framework.test import APITestCase, APIClient

from apps.noyau.models import Entreprise, IntegrationExterne
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


class IntegrationDjangoSecurityTests(APITestCase):
    def setUp(self):
        self.entreprise_a = Entreprise.objects.create(name="Intégrations A", primary_currency="USD")
        self.entreprise_b = Entreprise.objects.create(name="Intégrations B", primary_currency="USD")
        self.owner = Utilisateur.objects.create_user(
            email="owner.integration@audit.test",
            password="OwnerIntegration!2026",
            full_name="Owner Integration",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=self.entreprise_a,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        self.employee = Utilisateur.objects.create_user(
            email="employee.integration@audit.test",
            password="EmployeeIntegration!2026",
            full_name="Employee Integration",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.employee,
            entreprise=self.entreprise_a,
            role=MembreEntreprise.Role.EMPLOYE,
            is_active=True,
        )
        self.integration = IntegrationExterne.objects.create(
            entreprise=self.entreprise_a,
            name="Banque test",
            category="banque",
        )

    def _client(self, user=None, company=None):
        client = APIClient()
        if user:
            client.force_authenticate(user=user)
        client.credentials(HTTP_X_COMPANY_ID=str(company or self.entreprise_a.id))
        return client

    def test_anonymous_configure_and_test_return_401(self):
        for action in ("configurer", "tester"):
            response = self._client().post(
                f"/api/v1/noyau/integrations/{action}/",
                {"companyId": str(self.entreprise_a.id), "integrationId": str(self.integration.id)},
                format="json",
            )
            self.assertIn(response.status_code, (401, 403))

    def test_employee_forbidden(self):
        response = self._client(self.employee).post(
            "/api/v1/noyau/integrations/configurer/",
            {
                "companyId": str(self.entreprise_a.id),
                "integrationId": str(self.integration.id),
                "mode": "simulation",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 403)

    def test_other_company_forbidden(self):
        response = self._client(self.owner, self.entreprise_b).post(
            "/api/v1/noyau/integrations/configurer/",
            {
                "companyId": str(self.entreprise_b.id),
                "integrationId": str(self.integration.id),
                "mode": "simulation",
            },
            format="json",
        )
        self.assertIn(response.status_code, (403, 404))

    def test_owner_simulation_success_and_secret_never_returned(self):
        secret = "SUPER-SECRET-AUDIT-1234"
        response = self._client(self.owner).post(
            "/api/v1/noyau/integrations/configurer/",
            {
                "companyId": str(self.entreprise_a.id),
                "integrationId": str(self.integration.id),
                "mode": "simulation",
                "apiKey": secret,
                "syncFrequency": "horaire",
                "sandboxMode": True,
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        integration_text = str(response.data)
        self.assertNotIn(secret, integration_text)
        self.assertNotIn("encrypted_api_key", integration_text)
        self.assertIn("••••1234", integration_text)

        test_response = self._client(self.owner).post(
            "/api/v1/noyau/integrations/tester/",
            {
                "companyId": str(self.entreprise_a.id),
                "integrationId": str(self.integration.id),
            },
            format="json",
        )
        self.assertEqual(test_response.status_code, 200)
        self.assertTrue(test_response.data["simulated"])
        self.assertNotIn(secret, str(test_response.data))
