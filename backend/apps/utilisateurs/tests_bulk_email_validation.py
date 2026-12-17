from django.core import mail
from django.test import override_settings
from rest_framework.test import APITestCase, APIClient

from apps.noyau.models import Entreprise
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class BulkInvitationEmailValidationTests(APITestCase):
    def setUp(self):
        self.entreprise = Entreprise.objects.create(name="Email Audit", primary_currency="USD")
        self.owner = Utilisateur.objects.create_user(
            email="owner.email@audit.test",
            password="EmailOwner!2026",
            full_name="Email Owner",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.owner)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))

    def test_invalid_addresses_rejected_valid_and_duplicates_normalized(self):
        mail.outbox.clear()
        response = self.client.post(
            "/api/v1/auth/invitations/lot/",
            {
                "items": [
                    {"email": "bad@@audit.test"},
                    {"email": "a@b"},
                    {"email": " espace@x.com "},
                    {"email": "UPPER@X.COM"},
                    {"email": "upper@x.com"},
                ]
            },
            format="json",
        )
        self.assertIn(response.status_code, (201, 400))
        reasons = " ".join(str(r["reason"]) for r in response.data["rejected"])
        self.assertIn("Adresse e-mail invalide", reasons)
        created_emails = [
            item["email"].lower()
            for item in response.data["created"]
        ]
        self.assertIn("espace@x.com", created_emails)
        self.assertIn("upper@x.com", created_emails)
        self.assertEqual(created_emails.count("upper@x.com"), 1)
        self.assertEqual(len(mail.outbox), 2)
