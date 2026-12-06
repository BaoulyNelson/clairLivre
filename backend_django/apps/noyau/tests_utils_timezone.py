from datetime import date
from unittest.mock import patch

from django.test import SimpleTestCase

from apps.noyau.utils_timezone import calculer_periode_fiscale_initiale


class PeriodeFiscaleInitialeTests(SimpleTestCase):
    @patch("apps.noyau.utils_timezone.date_du_jour_entreprise", return_value=date(2026, 3, 15))
    def test_calcul_retourne_des_dates_compatibles_avec_datefield(self, _date_du_jour):
        self.assertEqual(
            calculer_periode_fiscale_initiale(1),
            ("Exercice 2026", date(2026, 1, 1), date(2026, 12, 31)),
        )
        self.assertEqual(
            calculer_periode_fiscale_initiale(10),
            ("Exercice 2025-2026", date(2025, 10, 1), date(2026, 9, 30)),
        )
