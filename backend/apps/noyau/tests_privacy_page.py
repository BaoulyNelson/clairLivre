from django.test import SimpleTestCase


class PolitiqueConfidentialitePageTests(SimpleTestCase):
    def test_page_confidentialite_est_rendue_cote_serveur(self):
        response = self.client.get("/confidentialite/")

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Politique de confidentialité")
        self.assertContains(response, "Données collectées")
        self.assertContains(response, "Connexion Google OAuth")
        self.assertContains(response, "Vos droits")
        self.assertContains(response, "elconquistadorbaoulyn@gmail.com")

    def test_url_sans_slash_est_rendue_cote_serveur(self):
        response = self.client.get("/confidentialite")

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Politique de confidentialité")
