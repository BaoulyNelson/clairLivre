from unittest.mock import Mock, patch

from django.test import SimpleTestCase


class RechercheProduitsEnLigneTests(SimpleTestCase):
    @patch("apps.ventes.views_recherche_en_ligne.requests.get")
    def test_recherche_agrege_et_normalise_les_sources(self, requete_externe):
        dummy = Mock(ok=True)
        dummy.json.return_value = {
            "products": [
                {
                    "id": 42,
                    "title": "Laptop",
                    "brand": "Acme",
                    "price": 499.99,
                    "thumbnail": "https://images.example.test/laptop.jpg",
                    "meta": {"barcode": "1234567890123"},
                }
            ]
        }
        open_food_facts = Mock(ok=True)
        open_food_facts.json.return_value = {
            "products": [
                {
                    "code": "3017620422003",
                    "product_name_fr": "Chocolat",
                    "categories": "fr:snacks",
                    "image_front_url": "https://images.example.test/chocolate.jpg",
                }
            ]
        }
        requete_externe.side_effect = [dummy, open_food_facts]

        response = self.client.get("/api/products/search?q=laptop")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["query"], "laptop")
        self.assertEqual(
            [item["name"] for item in response.json()["results"]],
            ["Laptop", "Chocolat"],
        )
        self.assertEqual(response.json()["results"][0]["barcodeFormat"], "EAN13")
        self.assertEqual(response.json()["results"][1]["category"], "snacks")
        self.assertEqual(response.json()["warnings"], [])
        self.assertEqual(requete_externe.call_count, 2)

    @patch("apps.ventes.views_recherche_en_ligne.requests.get")
    def test_recherche_refuse_une_requete_trop_courte(self, requete_externe):
        response = self.client.get("/api/products/search?q=a")

        self.assertEqual(response.status_code, 400)
        self.assertFalse(response.json()["ok"])
        requete_externe.assert_not_called()

    @patch("apps.ventes.views_recherche_en_ligne.requests.get")
    def test_code_barres_retourne_le_produit_normalise(self, requete_externe):
        externe = Mock(ok=True)
        externe.json.return_value = {
            "status": 1,
            "product": {
                "product_name_fr": "Chocolat",
                "brands": "Acme",
                "image_front_small_url": "https://images.example.test/chocolate.jpg",
            },
        }
        requete_externe.return_value = externe

        response = self.client.get("/api/products/barcode/3017620422003")

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["ok"])
        self.assertEqual(response.json()["product"]["name"], "Chocolat")
        self.assertEqual(response.json()["product"]["barcode"], "3017620422003")
        self.assertEqual(response.json()["product"]["barcodeFormat"], "EAN13")

    @patch("apps.ventes.views_recherche_en_ligne.requests.get")
    def test_code_barres_refuse_une_valeur_invalide(self, requete_externe):
        response = self.client.get("/api/products/barcode/not-a-code")

        self.assertEqual(response.status_code, 400)
        requete_externe.assert_not_called()
