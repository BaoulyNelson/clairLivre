from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from xml.etree import ElementTree

from django.test import SimpleTestCase


class PagesPubliquesSeoTests(SimpleTestCase):
    def test_logos_des_moyens_de_paiement_du_footer_sont_servis(self):
        logos = (
            "visa.svg",
            "mastercard.svg",
            "amex.svg",
            "paypal.svg",
            "apple-pay.svg",
            "google-pay.svg",
            "moncash.svg",
            "natcash.svg",
            "sogebank-gds.svg",
            "unibank-usd.svg",
            "zelle-usd.svg",
        )
        for logo in logos:
            with self.subTest(logo=logo):
                response = self.client.get(f"/{logo}")
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response["Content-Type"], "image/svg+xml")

    def test_pages_secondaires_sont_accessibles_avec_leur_contenu_distinct(self):
        pages = (
            ("/fonctionnalites/", "fonctionnalites", "Comptabilité en partie double"),
            ("/mentions-legales/", "mentions-legales", "Propriété intellectuelle"),
            ("/guides/", "guides", "Réaliser un rapprochement bancaire"),
            ("/blog/", "blog", "Une comptabilité utile se construit tout au long du mois"),
        )
        for url, chemin_canonique, contenu in pages:
            with self.subTest(url=url):
                response = self.client.get(url)
                self.assertEqual(response.status_code, 200)
                self.assertContains(response, contenu)
                self.assertContains(
                    response,
                    f'<link rel="canonical" href="https://www.clairlivre.com/{chemin_canonique}/">',
                    html=True,
                )
                self.assertEqual(self.client.get(url.rstrip("/")).status_code, 200)

    @patch("apps.noyau.views_public.assurer_forfaits_par_defaut")
    def test_page_tarifs_affiche_le_catalogue_public_actuel(self, obtenir_plans):
        obtenir_plans.return_value = [
            SimpleNamespace(
                code="gratuit_limite",
                name="Gratuit limité",
                tagline="Essai gratuit 30 jours aux fonctionnalités réduites",
                description=(
                    "Accès limité aux fonctions comptables essentielles pendant 30 jours "
                    "(un seul utilisateur, une seule fois)."
                ),
                currency="USD",
                monthly_price_cents=0,
                annual_price_cents=0,
                allows_monthly=False,
                allows_annual=False,
                trial_eligible=True,
                trial_duration_days=1,
                is_free=True,
                is_active=True,
                features=["Partie double"],
            ),
            SimpleNamespace(
                code="pro",
                name="Formule Pro PME",
                tagline="Pour les équipes",
                description="Gestion avancée",
                currency="USD",
                monthly_price_cents=1250,
                annual_price_cents=12000,
                allows_monthly=True,
                allows_annual=True,
                trial_eligible=False,
                trial_duration_days=0,
                is_free=False,
                is_active=True,
                features=["Rapprochement bancaire"],
            ),
        ]

        response = self.client.get("/tarifs/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.client.get("/tarifs").status_code, 200)
        self.assertContains(response, "Gratuit limité")
        self.assertContains(response, "12,50 USD / mois")
        self.assertContains(response, "120,00 USD / an")
        self.assertContains(response, "Essai de 1 jour")
        self.assertContains(response, "Essai gratuit de 1 jour aux fonctionnalités réduites")
        self.assertNotContains(response, "30 jours")

    @patch("apps.noyau.views_public.assurer_forfaits_par_defaut")
    def test_page_tarifs_affiche_le_cycle_annuel_sans_fausse_periode_mensuelle(self, obtenir_plans):
        obtenir_plans.return_value = [
            SimpleNamespace(
                code="annuel",
                name="Annuel",
                tagline="",
                description="",
                currency="CAD",
                monthly_price_cents=0,
                annual_price_cents=9900,
                allows_monthly=False,
                allows_annual=True,
                trial_eligible=False,
                trial_duration_days=0,
                is_free=False,
                is_active=True,
                features=[],
            )
        ]

        response = self.client.get("/tarifs/")

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "99,00 CAD / an")
        self.assertNotContains(response, "CAD / mois")

    def test_sitemap_reference_toutes_les_pages_publiques(self):
        chemin_sitemap = Path(__file__).resolve().parents[3] / "public" / "sitemap.xml"
        racine = ElementTree.parse(chemin_sitemap).getroot()
        urls = {
            element.text
            for element in racine.findall("{http://www.sitemaps.org/schemas/sitemap/0.9}url/{http://www.sitemaps.org/schemas/sitemap/0.9}loc")
        }

        for chemin in (
            "/",
            "/tarifs/",
            "/fonctionnalites/",
            "/mentions-legales/",
            "/blog/",
            "/guides/",
            "/confidentialite/",
        ):
            with self.subTest(chemin=chemin):
                self.assertIn(f"https://www.clairlivre.com{chemin}", urls)
