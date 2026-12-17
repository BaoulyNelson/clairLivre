"""Tests de non-régression pour les fonctionnalités propres à LivreComptable (packs pays, devises, géo, fuseaux)."""
from types import SimpleNamespace

from django.core.exceptions import ValidationError
from rest_framework import status
from rest_framework.test import APITestCase

from apps.noyau.devises import obtenir_decimales_devise, valider_code_devise_iso
from apps.noyau.packs_pays import PACKS_PAYS, resoudre_pack_pays
from apps.noyau.utils_timezone import obtenir_zoneinfo_entreprise


class PreservationFonctionnalitesLivreComptableTests(APITestCase):
    def test_packs_pays_et_geo_defaults_conserves(self):
        for attendu in ("HT_PCGH", "FR_PCG", "OHADA_SYSCOHADA", "US_GAAP", "CA_ASPE", "DO_NIIF", "INTL_IFRS"):
            self.assertIn(attendu, PACKS_PAYS)

        geo_ht = resoudre_pack_pays("HT")
        self.assertEqual(geo_ht["code"], "HT_PCGH")
        self.assertEqual(geo_ht["primaryCurrency"], "HTG")
        self.assertEqual(geo_ht["defaultTimezone"], "America/Port-au-Prince")

        resp = self.client.get("/api/v1/geo-defaults/", HTTP_CF_IPCOUNTRY="SN")
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data["countryPackCode"], "OHADA_SYSCOHADA")
        self.assertEqual(resp.data["currency"], "XOF")

    def test_validation_devises_iso_et_fuseaux_horaires(self):
        self.assertIsNone(valider_code_devise_iso("htg"))
        self.assertEqual(obtenir_decimales_devise("XOF"), 0)
        self.assertEqual(obtenir_decimales_devise("TND"), 3)
        self.assertEqual(obtenir_decimales_devise("USD"), 2)
        with self.assertRaises(ValidationError):
            valider_code_devise_iso("XXX_INVALIDE")

        self.assertEqual(
            str(obtenir_zoneinfo_entreprise(SimpleNamespace(timezone="America/Port-au-Prince"))),
            "America/Port-au-Prince",
        )
        self.assertEqual(
            str(obtenir_zoneinfo_entreprise(SimpleNamespace(timezone="Fuseau/Inexistant"))),
            "UTC",
        )
