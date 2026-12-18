import base64
import hashlib
import json
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.http import Http404
from django.test import RequestFactory, SimpleTestCase
from PIL import Image

from config.urls import servir_fichier_pwa
from apps.noyau.views_pwa import servir_icone_pwa, servir_logo_plateforme, servir_manifest_pwa


class BrandingPwaTests(SimpleTestCase):
    def setUp(self):
        sortie = BytesIO()
        Image.new("RGB", (24, 12), (15, 150, 105)).save(sortie, format="PNG")
        self.logo_data_url = "data:image/png;base64," + base64.b64encode(sortie.getvalue()).decode("ascii")
        self.revision = hashlib.sha256(self.logo_data_url.encode("utf-8")).hexdigest()[:16]
        self.request_factory = RequestFactory()

    @patch("apps.noyau.views_pwa.obtenir_logo_data_url")
    def test_manifest_utilise_des_icones_versionnees_du_logo_actuel(self, obtenir_logo):
        obtenir_logo.return_value = self.logo_data_url
        with TemporaryDirectory() as dossier:
            manifest_path = Path(dossier) / "manifest.webmanifest"
            manifest_path.write_text(
                json.dumps({"name": "ClairLivre", "icons": [{"src": "/pwa-192x192.png"}]}),
                encoding="utf-8",
            )

            response = servir_manifest_pwa(
                self.request_factory.get("/manifest.webmanifest"),
                manifest_path,
            )

        manifest = json.loads(response.content)
        self.assertEqual(response["Cache-Control"], "no-cache")
        self.assertEqual(
            [icon["src"] for icon in manifest["icons"]],
            [
                f"/pwa-icons/{self.revision}/192.png",
                f"/pwa-icons/{self.revision}/512.png",
                f"/pwa-icons/{self.revision}/192-maskable.png",
                f"/pwa-icons/{self.revision}/512-maskable.png",
            ],
        )

    @patch("config.urls._resoudre_fichier_dist")
    @patch("apps.noyau.views_pwa.obtenir_logo_data_url")
    def test_anciens_et_nouveaux_manifestes_utilisent_le_fichier_site_webmanifest(
        self,
        obtenir_logo,
        resoudre_fichier,
    ):
        obtenir_logo.return_value = self.logo_data_url
        with TemporaryDirectory() as dossier:
            manifest_path = Path(dossier) / "site.webmanifest"
            manifest_path.write_text(
                json.dumps({"name": "ClairLivre", "icons": [{"src": "/old-icon.png"}]}),
                encoding="utf-8",
            )
            resoudre_fichier.return_value = manifest_path

            for filename in ("manifest.webmanifest", "site.webmanifest"):
                response = servir_fichier_pwa(
                    self.request_factory.get(f"/{filename}"),
                    filename,
                )
                self.assertEqual(response.status_code, 200)
                self.assertEqual(
                    json.loads(response.content)["icons"][0]["src"],
                    f"/pwa-icons/{self.revision}/192.png",
                )

        resoudre_fichier.assert_called_with("site.webmanifest")

    @patch("apps.noyau.views_pwa.obtenir_logo_data_url")
    def test_icone_pwa_est_generee_en_png_et_cachee_par_revision(self, obtenir_logo):
        obtenir_logo.return_value = self.logo_data_url

        response = servir_icone_pwa(
            self.request_factory.get(f"/pwa-icons/{self.revision}/192-maskable.png"),
            self.revision,
            "192",
            "-maskable",
        )

        with Image.open(BytesIO(response.content)) as image:
            self.assertEqual(image.format, "PNG")
            self.assertEqual(image.size, (192, 192))
            self.assertEqual(image.getpixel((0, 0)), (255, 255, 255, 255))
        self.assertEqual(response["Cache-Control"], "public, max-age=31536000, immutable")

    @patch("apps.noyau.views_pwa.obtenir_logo_data_url")
    def test_logo_public_utilise_le_logo_courant_et_se_revalide(self, obtenir_logo):
        obtenir_logo.return_value = self.logo_data_url

        response = servir_logo_plateforme(
            self.request_factory.get("/platform-logo.png"),
        )

        with Image.open(BytesIO(response.content)) as image:
            self.assertEqual(image.format, "PNG")
            self.assertEqual(image.size, (192, 192))
        self.assertEqual(response["Cache-Control"], "no-cache, no-store, must-revalidate")
        self.assertEqual(response["ETag"], f'"{self.revision}"')

    @patch("config.urls._resoudre_fichier_dist")
    def test_logo_paiement_public_est_servi_depuis_dist(self, resoudre_fichier):
        with TemporaryDirectory() as dossier:
            logo_path = Path(dossier) / "moncash.svg"
            logo_path.write_text("<svg/>", encoding="utf-8")
            resoudre_fichier.return_value = logo_path

            response = servir_fichier_pwa(
                self.request_factory.get("/moncash.svg"),
                "moncash.svg",
            )

            self.assertEqual(response["Content-Type"], "image/svg+xml")
            self.assertEqual(response["Cache-Control"], "public, max-age=86400")
            self.assertEqual(b"".join(response.streaming_content), b"<svg/>")
            response.close()

        resoudre_fichier.assert_called_once_with("moncash.svg")

    @patch("apps.noyau.views_pwa.obtenir_logo_data_url")
    def test_icone_d_une_ancienne_revision_est_introuvable(self, obtenir_logo):
        obtenir_logo.return_value = self.logo_data_url

        with self.assertRaises(Http404):
            servir_icone_pwa(
                self.request_factory.get("/pwa-icons/0000000000000000/192.png"),
                "0000000000000000",
                "192",
            )
