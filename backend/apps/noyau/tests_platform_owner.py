from django.test import override_settings
from rest_framework.test import APITestCase, APIClient

from apps.noyau.models import Entreprise, EspaceSnapshot
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


@override_settings(ALLOWED_HOSTS=["localhost", "127.0.0.1", "testserver"])
class PlatformOwnerColumnTests(APITestCase):
    def setUp(self):
        self.entreprise = Entreprise.objects.create(name="Owner Test", primary_currency="USD")
        self.owner = Utilisateur.objects.create_user(
            email="owner.platform@audit.test",
            password="OwnerPlatform!2026",
            full_name="Owner Platform",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        self.superuser = Utilisateur.objects.create_superuser(
            email="platform.owner@audit.test",
            password="PlatformOwner!2026",
            full_name="Platform Owner",
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.superuser)

    def test_overview_exposes_active_owner_for_company(self):
        response = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")
        self.assertEqual(response.status_code, 200)
        company = next(c for c in response.data["companies"] if c["id"] == str(self.entreprise.id))
        self.assertEqual(company["ownerId"], str(self.owner.id))
        self.assertEqual(company["ownerName"], "Owner Platform")
        self.assertEqual(company["ownerEmail"], "owner.platform@audit.test")

    def test_overview_exposes_company_logo(self):
        logo_data_url = "data:image/png;base64,dGVzdA=="
        self.entreprise.logo_data_url = logo_data_url
        self.entreprise.save(update_fields=["logo_data_url"])

        response = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")

        self.assertEqual(response.status_code, 200)
        company = next(c for c in response.data["companies"] if c["id"] == str(self.entreprise.id))
        self.assertEqual(company["logoDataUrl"], logo_data_url)

    def test_overview_falls_back_to_company_logo_in_snapshot(self):
        logo_data_url = "data:image/png;base64,dGVzdA=="
        EspaceSnapshot.objects.create(
            payload={
                "companies": {
                    str(self.entreprise.id): {
                        "settings": {"logoDataUrl": logo_data_url},
                    }
                }
            }
        )

        response = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")

        self.assertEqual(response.status_code, 200)
        company = next(c for c in response.data["companies"] if c["id"] == str(self.entreprise.id))
        self.assertEqual(company["logoDataUrl"], logo_data_url)
