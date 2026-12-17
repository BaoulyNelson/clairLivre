from django.test import TestCase

from apps.noyau.models import Entreprise
from apps.noyau.services_snapshot import _synchroniser_projections_financieres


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
