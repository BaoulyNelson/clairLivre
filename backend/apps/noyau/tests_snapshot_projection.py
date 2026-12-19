import uuid

from django.test import TestCase

from apps.achats.models import DocumentAchat, Fournisseur
from apps.banque.models import CompteBancaire
from apps.noyau.models import Entreprise, TauxTaxe
from apps.noyau.services_snapshot import _synchroniser_projections_financieres
from apps.ventes.models import Client, DocumentVente


class SnapshotProjectionSourceOfTruthTests(TestCase):
    def test_empty_sql_collections_clear_stale_snapshot_data(self):
        entreprise = Entreprise.objects.create(name="Projection SQL")
        comp = {
            "settings": {},
            "fiscalPeriods": [{"id": "stale-period"}],
            "accounts": [{"id": "stale-account"}],
            "taxRates": [{"id": "stale-tax"}],
            "locations": [{"id": "stale-location"}],
            "warehouses": [{"id": "stale-warehouse"}],
        }

        _synchroniser_projections_financieres(entreprise, comp)

        for key in ("fiscalPeriods", "accounts", "taxRates", "locations", "warehouses"):
            with self.subTest(key=key):
                self.assertEqual(comp[key], [])

    def test_onboarding_progress_uses_saved_company_and_financial_data(self):
        entreprise = Entreprise.objects.create(
            name="Dossier configuré",
            country_code="HT",
            country="Haïti",
            city="Port-au-Prince",
            primary_currency="HTG",
            fiscal_year_label="1er janvier au 31 décembre",
        )
        comp = {"settings": {}}

        _synchroniser_projections_financieres(entreprise, comp)

        self.assertEqual(
            comp["settings"]["onboardingSteps"],
            {
                "identity": True,
                "taxes": False,
                "bank": False,
                "firstInvoice": False,
                "firstExpense": False,
            },
        )

        TauxTaxe.objects.create(
            entreprise=entreprise,
            code="TCA",
            name="TCA",
            rate_percent=10,
        )
        CompteBancaire.objects.create(
            entreprise=entreprise,
            name="Compte principal",
            bank_name="Banque de test",
            account_number_masked="****1234",
            currency="HTG",
            gl_account_id=uuid.uuid4(),
        )
        client = Client.objects.create(entreprise=entreprise, code="CLI-1", name="Client test")
        DocumentVente.objects.create(
            entreprise=entreprise,
            number="FAC-1",
            customer=client,
        )
        fournisseur = Fournisseur.objects.create(
            entreprise=entreprise,
            code="FRN-1",
            name="Fournisseur test",
        )
        DocumentAchat.objects.create(
            entreprise=entreprise,
            type=DocumentAchat.TypeDocument.DEPENSE,
            number="DEP-1",
            vendor=fournisseur,
        )

        _synchroniser_projections_financieres(entreprise, comp)

        self.assertEqual(
            comp["settings"]["onboardingSteps"],
            {
                "identity": True,
                "taxes": True,
                "bank": True,
                "firstInvoice": True,
                "firstExpense": True,
            },
        )
