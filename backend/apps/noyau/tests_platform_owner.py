from datetime import timedelta
from django.test import override_settings
from django.utils import timezone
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

    def test_overview_orders_companies_and_users_chronologically_desc(self):
        now = timezone.now()
        older_company = Entreprise.objects.create(name="Alpha Ancienne", primary_currency="USD")
        newer_company = Entreprise.objects.create(name="Zeta Recente", primary_currency="USD")
        Entreprise.objects.filter(id=older_company.id).update(created_at=now - timedelta(days=5))
        Entreprise.objects.filter(id=self.entreprise.id).update(created_at=now - timedelta(days=2))
        Entreprise.objects.filter(id=newer_company.id).update(created_at=now)

        older_user = Utilisateur.objects.create_user(
            email="alpha.old@audit.test",
            password="AlphaOldUser!2026",
            full_name="Alpha Old",
        )
        newer_user = Utilisateur.objects.create_user(
            email="zeta.new@audit.test",
            password="ZetaNewUser!2026",
            full_name="Zeta New",
        )
        Utilisateur.objects.filter(id=older_user.id).update(date_joined=now - timedelta(days=6))
        Utilisateur.objects.filter(id=self.owner.id).update(date_joined=now - timedelta(days=3))
        Utilisateur.objects.filter(id=self.superuser.id).update(date_joined=now - timedelta(days=1))
        Utilisateur.objects.filter(id=newer_user.id).update(date_joined=now)

        response = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")

        self.assertEqual(response.status_code, 200)
        company_ids = [c["id"] for c in response.data["companies"]]
        self.assertEqual(
            company_ids,
            [str(newer_company.id), str(self.entreprise.id), str(older_company.id)],
        )
        user_ids = [u["id"] for u in response.data["users"]]
        self.assertEqual(
            user_ids,
            [str(newer_user.id), str(self.superuser.id), str(self.owner.id), str(older_user.id)],
        )
        for u in response.data["users"]:
            self.assertIsNotNone(u.get("createdAt"))
