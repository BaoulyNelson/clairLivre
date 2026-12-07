from datetime import date

from rest_framework.test import APITestCase, APIClient

from apps.achats.models import NoteFraisEmploye
from apps.comptabilite.models import CompteComptable
from apps.noyau.models import Entreprise
from apps.paie_projets.models import Employe
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


class DuplicateExpenseImportTests(APITestCase):
    def setUp(self):
        self.entreprise = Entreprise.objects.create(name="Duplicats", primary_currency="USD")
        self.owner = Utilisateur.objects.create_user(
            email="owner.duplicates@audit.test",
            password="DuplicateOwner!2026",
            full_name="Owner Duplicates",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        self.employee = Employe.objects.create(
            entreprise=self.entreprise,
            code="EMP-DUP",
            first_name="D",
            last_name="Emp",
            base_salary_cents=100000,
        )
        self.account = CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="6150",
            name="Déplacements",
            type="charge",
            nature=CompteComptable.Nature.CHARGES,
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.owner)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))

    def test_duplicate_import_requires_explicit_confirmation(self):
        row = {
            "employeeRef": "EMP-DUP",
            "date": "2026-12-01",
            "description": "Taxi audit",
            "accountCode": "6150",
            "taxRateRef": "0",
            "amountHt": "25.00",
        }
        unconfirmed = self.client.post(
            "/api/v1/paie-projets/import-masse/",
            {"type": "notes_frais", "rows": [row, dict(row)]},
            format="json",
        )
        self.assertEqual(unconfirmed.status_code, 201)
        self.assertEqual(unconfirmed.data["createdCount"], 1)
        self.assertEqual(unconfirmed.data["rejectedCount"], 1)
        self.assertIn("doublon possible", unconfirmed.data["rejected"][0]["reason"].lower())
        self.assertEqual(NoteFraisEmploye.objects.filter(entreprise=self.entreprise).count(), 1)

        confirmed = self.client.post(
            "/api/v1/paie-projets/import-masse/",
            {
                "type": "notes_frais",
                "rows": [row],
                "confirmDuplicateExpenses": True,
            },
            format="json",
        )
        self.assertEqual(confirmed.status_code, 201)
        self.assertEqual(confirmed.data["createdCount"], 1)
