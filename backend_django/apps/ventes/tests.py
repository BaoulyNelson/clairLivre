from rest_framework import status
from rest_framework.test import APIClient, APITestCase

from apps.noyau.models import Entreprise, PeriodeFiscale
from apps.utilisateurs.models import MembreEntreprise, Utilisateur
from .models import Client, DocumentVente


class DocumentsVenteValidationAPITests(APITestCase):
    def setUp(self):
        self.client = APIClient()
        self.entreprise = Entreprise.objects.create(
            name="Entreprise ventes QA",
            primary_currency="HTG",
            country_pack_code="HT_PCGH",
        )
        self.user = Utilisateur.objects.create_user(
            email="owner@ventes-qa.test",
            full_name="Owner QA",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.user,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
        )
        self.customer = Client.objects.create(
            entreprise=self.entreprise,
            code="CLI-001",
            name="Client QA",
        )
        self.client.force_authenticate(user=self.user)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))

    def _payload(self, number="DEV-001"):
        return {
            "type": "devis",
            "number": number,
            "customer": str(self.customer.id),
            "date": "2026-11-10",
            "due_date": "2026-12-10",
            "currency": "HTG",
            "exchange_rate": "1.000000",
            "subtotal_cents": 10_000,
            "discount_total_cents": 0,
            "tax_total_cents": 0,
            "withholding_cents": 0,
            "total_cents": 10_000,
            "lines": [
                {
                    "description": "Service QA",
                    "quantity": "1.000",
                    "unit_price_cents": 10_000,
                    "discount_percent": "0.00",
                    "subtotal_cents": 10_000,
                    "tax_cents": 0,
                    "total_cents": 10_000,
                }
            ],
        }

    def test_api_refuse_quantite_nulle_totaux_falsifies_et_statut_direct(self):
        url = "/api/v1/ventes/documents/"
        payload = self._payload("DEV-QTY-NEG")
        payload["lines"][0]["quantity"] = "-1"
        payload["lines"][0]["unit_price_cents"] = -100
        payload["lines"][0]["subtotal_cents"] = 100
        payload["subtotal_cents"] = 100
        payload["total_cents"] = 100
        self.assertEqual(self.client.post(url, payload, format="json").status_code, status.HTTP_400_BAD_REQUEST)

        payload = self._payload("DEV-QTY-0")
        payload["lines"][0]["quantity"] = "0"
        self.assertEqual(self.client.post(url, payload, format="json").status_code, status.HTTP_400_BAD_REQUEST)

        payload = self._payload("DEV-TOTAL-INC")
        payload["total_cents"] = 10_001
        self.assertEqual(self.client.post(url, payload, format="json").status_code, status.HTTP_400_BAD_REQUEST)

        payload = self._payload("DEV-PAID")
        payload["status"] = DocumentVente.Statut.PAYEE
        self.assertEqual(self.client.post(url, payload, format="json").status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(DocumentVente.objects.filter(entreprise=self.entreprise).exists())

    def test_api_refuse_document_date_en_periode_verrouillee(self):
        PeriodeFiscale.objects.create(
            entreprise=self.entreprise,
            name="Période verrouillée",
            start_date="2026-11-01",
            end_date="2026-11-30",
            is_locked=True,
        )
        response = self.client.post("/api/v1/ventes/documents/", self._payload(), format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(DocumentVente.objects.filter(entreprise=self.entreprise).exists())
