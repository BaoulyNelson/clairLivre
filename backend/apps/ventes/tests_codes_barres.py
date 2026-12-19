"""Tests complets de gestion des codes-barres produits (validation, unicité multi-tenant, concurrence, sécurité, import)."""
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import timedelta
import io
import zipfile
from unittest.mock import Mock, patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.db import IntegrityError, close_old_connections, connection, transaction
from django.test import TransactionTestCase
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from apps.noyau.models import (
    AbonnementEntreprise,
    EspaceSnapshot,
    Entreprise,
    JournalAudit,
    PlanAbonnement,
)
from apps.utilisateurs.models import MembreEntreprise, Utilisateur
from apps.ventes.models import CodeBarreProduit, CompteurCodeBarre, Produit
from apps.ventes.services_codes_barres import (
    ErreurCodeBarre,
    est_ean13_valide,
    est_upca_valide,
    generer_code_barre_interne,
)


def _construire_xlsx_minimal(entetes: list[str], lignes: list[list[str]]) -> bytes:
    """Fabrique un fichier .xlsx valide en mémoire avec toutes les cellules en texte (inlineStr)."""
    def _col(idx: int) -> str:
        res = ""
        n = idx + 1
        while n > 0:
            n, r = divmod(n - 1, 26)
            res = chr(65 + r) + res
        return res

    def _echapper(txt: str) -> str:
        return (
            str(txt)
            .replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace('"', "&quot;")
        )

    rows_xml = []
    for r_idx, row in enumerate([entetes, *lignes], start=1):
        cells = []
        for c_idx, val in enumerate(row):
            ref = f"{_col(c_idx)}{r_idx}"
            cells.append(f'<c r="{ref}" t="inlineStr"><is><t>{_echapper(val)}</t></is></c>')
        rows_xml.append(f'<row r="{r_idx}">{"".join(cells)}</row>')

    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f'<sheetData>{"".join(rows_xml)}</sheetData>'
        "</worksheet>"
    )
    wb_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="Produits" sheetId="1" r:id="rId1"/></sheets>'
        "</workbook>"
    )
    rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="xl/workbook.xml"/>'
        "</Relationships>"
    )
    wb_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
        'Target="worksheets/sheet1.xml"/>'
        "</Relationships>"
    )
    ct_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        "</Types>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", ct_xml)
        zf.writestr("_rels/.rels", rels_xml)
        zf.writestr("xl/workbook.xml", wb_xml)
        zf.writestr("xl/_rels/workbook.xml.rels", wb_rels_xml)
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
    return buf.getvalue()


class CodesBarresAPITests(APITestCase):
    def setUp(self):
        self.entreprise_a = Entreprise.objects.create(name="Boutique Alpha", primary_currency="HTG")
        self.entreprise_b = Entreprise.objects.create(name="Boutique Beta", primary_currency="HTG")

        self.owner_a = Utilisateur.objects.create_user(
            email="owner.a.cb@test.local",
            password="StrongPassword!2026",
            full_name="Propriétaire Alpha",
        )
        self.employe_a = Utilisateur.objects.create_user(
            email="employe.a.cb@test.local",
            password="StrongPassword!2026",
            full_name="Employé Alpha",
        )
        self.caissier_a = Utilisateur.objects.create_user(
            email="caissier.a.cb@test.local",
            password="StrongPassword!2026",
            full_name="Caissier Alpha",
        )
        self.owner_b = Utilisateur.objects.create_user(
            email="owner.b.cb@test.local",
            password="StrongPassword!2026",
            full_name="Propriétaire Beta",
        )

        MembreEntreprise.objects.create(
            utilisateur=self.owner_a,
            entreprise=self.entreprise_a,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        MembreEntreprise.objects.create(
            utilisateur=self.employe_a,
            entreprise=self.entreprise_a,
            role=MembreEntreprise.Role.EMPLOYE,
            is_active=True,
        )
        MembreEntreprise.objects.create(
            utilisateur=self.caissier_a,
            entreprise=self.entreprise_a,
            role=MembreEntreprise.Role.CAISSIER,
            is_active=True,
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner_b,
            entreprise=self.entreprise_b,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )

        self.client = APIClient()
        self.client.force_authenticate(user=self.owner_a)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise_a.id))

    @patch("apps.ventes.views.requests.get")
    def test_recherche_produits_relatifs_isole_entreprise_et_enrichit(self, requete_externe):
        produit_local = Produit.objects.create(
            entreprise=self.entreprise_a,
            sku="ART-COCA",
            name="Coca-Cola",
            brand="Coca-Cola",
        )
        Produit.objects.create(
            entreprise=self.entreprise_b,
            sku="ART-COCA-B",
            name="Coca-Cola privé Beta",
            brand="Coca-Cola",
        )
        reponse_externe = Mock()
        reponse_externe.ok = True
        reponse_externe.json.return_value = {
            "products": [
                {
                    "code": "1234567890123",
                    "product_name_fr": "Coca-Cola Zero",
                    "brands": "Coca-Cola",
                    "categories": "en:beverages",
                    "image_front_small_url": "https://images.openfoodfacts.org/front.jpg",
                }
            ]
        }
        requete_externe.return_value = reponse_externe
        nombre_produits_avant = Produit.objects.count()

        response = self.client.post(
            "/api/v1/ventes/produits/rechercher-relatifs/",
            {"query": "Coca-Cola"},
            format="json",
        )

        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data["ok"])
        self.assertTrue(response.data["externalLookupOk"])
        suggestions = response.data["suggestions"]
        locale = next(item for item in suggestions if item["source"] == "catalogue")
        externe = next(item for item in suggestions if item["source"] == "openfoodfacts")
        self.assertEqual(locale["id"], str(produit_local.id))
        self.assertTrue(locale["alreadyInCatalog"])
        self.assertEqual(externe["name"], "Coca-Cola Zero")
        self.assertEqual(externe["category"], "beverages")
        self.assertFalse(externe["alreadyInCatalog"])
        self.assertEqual(
            [item["name"] for item in suggestions if item["source"] == "catalogue"],
            ["Coca-Cola"],
        )
        self.assertEqual(Produit.objects.count(), nombre_produits_avant)
        requete_externe.assert_called_once()

    @patch("apps.ventes.views.requests.get")
    def test_recherche_produits_relatifs_refuse_une_requete_vide(self, requete_externe):
        response = self.client.post(
            "/api/v1/ventes/produits/rechercher-relatifs/",
            {},
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertFalse(response.data["ok"])
        requete_externe.assert_not_called()

    def test_validation_cles_controle_et_contournement_interne(self):
        # EAN-13 valide avec tirets/espaces -> normalisé + zéros conservés
        r_ok = self.client.post(
            "/api/v1/ventes/produits/",
            {"sku": "ART-1", "name": "Eau minérale", "barcode": "0012-3456 78905", "sale_price_cents": 5000},
            format="json",
        )
        self.assertEqual(r_ok.status_code, 201, r_ok.data)
        self.assertEqual(r_ok.data["barcode"], "0012345678905")
        self.assertEqual(r_ok.data["codes_barres"][0]["type"], "EAN13")
        self.assertEqual(r_ok.data["codes_barres"][0]["source"], "FABRICANT")

        # EAN-13 clé invalide refusé
        r_bad_ean = self.client.post(
            "/api/v1/ventes/produits/",
            {"sku": "ART-2", "name": "Jus invalide", "barcode": "0012345678904", "sale_price_cents": 2500},
            format="json",
        )
        self.assertEqual(r_bad_ean.status_code, 400)
        self.assertIn("barcode", r_bad_ean.data)

        # UPC-A clé invalide refusé
        r_bad_upc = self.client.post(
            "/api/v1/ventes/produits/",
            {"sku": "ART-3", "name": "Gel invalide", "barcode": "748378001119", "sale_price_cents": 2500},
            format="json",
        )
        self.assertEqual(r_bad_upc.status_code, 400)

        # Même code accepté si type explicitement INTERNE ou CODE128
        r_interne = self.client.post(
            "/api/v1/ventes/produits/",
            {
                "sku": "ART-4",
                "name": "Etiquette maison",
                "barcode": "0012345678904",
                "barcode_type": "INTERNE",
                "sale_price_cents": 1500,
            },
            format="json",
        )
        self.assertEqual(r_interne.status_code, 201, r_interne.data)
        self.assertEqual(r_interne.data["codes_barres"][0]["type"], "INTERNE")

        # Float rejeté
        r_float = self.client.post(
            "/api/v1/ventes/produits/",
            {"sku": "ART-5", "name": "Float interdit", "barcode": 12345678905.0, "sale_price_cents": 1000},
            format="json",
        )
        self.assertEqual(r_float.status_code, 400)

    def test_conversion_isbn10_vers_isbn13_avec_x(self):
        # 0-306-40615-2 -> 9780306406157 ; 0-8044-2957-X -> 9780804429573
        r1 = self.client.post(
            "/api/v1/ventes/produits/",
            {"sku": "LIV-1", "name": "Livre Sciences", "barcode": "0-8044-2957-x", "sale_price_cents": 120000},
            format="json",
        )
        self.assertEqual(r1.status_code, 201, r1.data)
        self.assertEqual(r1.data["barcode"], "9780804429573")
        self.assertEqual(r1.data["codes_barres"][0]["type"], "ISBN13")

        # Recherche par ISBN-10 retrouve le produit stocké en ISBN-13
        r_find = self.client.get("/api/v1/ventes/produits/par-code-barre/080442957X/")
        self.assertEqual(r_find.status_code, 200)
        self.assertEqual(r_find.data["sku"], "LIV-1")

    def test_equivalence_upca_et_ean13_zero_initial(self):
        # Gel Eco Style réel : UPC-A 748378001112 <-> EAN-13 0748378001112
        r = self.client.post(
            "/api/v1/ventes/produits/",
            {"sku": "GEL-1", "name": "Gel Olive Oil", "barcode": "748378001112", "sale_price_cents": 45000},
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["codes_barres"][0]["type"], "UPC_A")

        # Recherche par EAN-13 (0 devant) retrouve le même produit
        r_ean = self.client.get("/api/v1/ventes/produits/par-code-barre/0748378001112/")
        self.assertEqual(r_ean.status_code, 200)
        self.assertEqual(r_ean.data["sku"], "GEL-1")

        # Doublon détecté entre UPC-A et EAN-13 avec 0 devant
        r_dup = self.client.post(
            "/api/v1/ventes/produits/",
            {"sku": "GEL-2", "name": "Doublon EAN", "barcode": "0748378001112", "sale_price_cents": 45000},
            format="json",
        )
        self.assertEqual(r_dup.status_code, 400)

        # Inconnu -> 404 clair en français
        r_404 = self.client.get("/api/v1/ventes/produits/par-code-barre/2000009999999/")
        self.assertEqual(r_404.status_code, 404)
        self.assertIn("Aucun produit trouvé", r_404.data["detail"])

    def test_unicite_par_entreprise_et_contrainte_base(self):
        r_a = self.client.post(
            "/api/v1/ventes/produits/",
            {"sku": "SKU-A", "name": "Café A", "barcode": "3017620422003", "sale_price_cents": 10000},
            format="json",
        )
        self.assertEqual(r_a.status_code, 201)

        # Même code dans même entreprise refusé par l'API
        r_a_dup = self.client.post(
            "/api/v1/ventes/produits/",
            {"sku": "SKU-A2", "name": "Café A2", "barcode": "3017620422003", "sale_price_cents": 10000},
            format="json",
        )
        self.assertEqual(r_a_dup.status_code, 400)

        # Contrainte DB directe vérifiée
        prod_a2 = Produit.objects.create(entreprise=self.entreprise_a, sku="SKU-DB", name="DB test")
        with transaction.atomic():
            with self.assertRaises(IntegrityError):
                CodeBarreProduit.objects.create(
                    entreprise=self.entreprise_a,
                    produit=prod_a2,
                    code="3017620422003",
                    type="EAN13",
                    source="FABRICANT",
                    principal=True,
                )

        # Même code dans entreprise B autorisé
        self.client.force_authenticate(user=self.owner_b)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise_b.id))
        r_b = self.client.post(
            "/api/v1/ventes/produits/",
            {"sku": "SKU-B", "name": "Café B", "barcode": "3017620422003", "sale_price_cents": 12000},
            format="json",
        )
        self.assertEqual(r_b.status_code, 201)

    def test_generation_prefixe_20_et_codes_multiples(self):
        r_gen = self.client.post("/api/v1/ventes/produits/generer-code-barre/", {}, format="json")
        self.assertEqual(r_gen.status_code, 201)
        code = r_gen.data["code"]
        self.assertTrue(code.startswith("20"))
        self.assertTrue(est_ean13_valide(code))
        self.assertEqual(r_gen.data["type"], "EAN13")
        self.assertEqual(r_gen.data["source"], "GENERE")

        # Génération par format choisi : UPC-A (12 chiffres), Code-128, Interne, et refus ISBN-13
        r_upc = self.client.post(
            "/api/v1/ventes/produits/generer-code-barre/",
            {"type": "UPC_A"},
            format="json",
        )
        self.assertEqual(r_upc.status_code, 201)
        self.assertEqual(r_upc.data["type"], "UPC_A")
        self.assertEqual(len(r_upc.data["code"]), 12)
        self.assertTrue(est_upca_valide(r_upc.data["code"]))

        r_c128 = self.client.post(
            "/api/v1/ventes/produits/generer-code-barre/",
            {"type": "CODE128"},
            format="json",
        )
        self.assertEqual(r_c128.status_code, 201)
        self.assertEqual(r_c128.data["type"], "CODE128")
        self.assertTrue(r_c128.data["code"].startswith("CL"))

        r_int = self.client.post(
            "/api/v1/ventes/produits/generer-code-barre/",
            {"type": "INTERNE"},
            format="json",
        )
        self.assertEqual(r_int.status_code, 201)
        self.assertEqual(r_int.data["type"], "INTERNE")
        self.assertTrue(r_int.data["code"].startswith("INT"))

        r_isbn = self.client.post(
            "/api/v1/ventes/produits/generer-code-barre/",
            {"type": "ISBN13"},
            format="json",
        )
        self.assertEqual(r_isbn.status_code, 400)

        # Création produit avec ce code + ajout code secondaire
        r_prod = self.client.post(
            "/api/v1/ventes/produits/",
            {"sku": "MAIS-1", "name": "Confiture maison", "barcode": code, "barcode_source": "GENERE"},
            format="json",
        )
        self.assertEqual(r_prod.status_code, 201)
        pid = r_prod.data["id"]

        r_add = self.client.post(
            f"/api/v1/ventes/produits/{pid}/codes-barres/",
            {"code": "FOURN-001", "type": "CODE128"},
            format="json",
        )
        self.assertEqual(r_add.status_code, 201)
        cb_id = r_add.data["id"]

        # Recherche retrouve par le code secondaire
        r_find = self.client.get("/api/v1/ventes/produits/par-code-barre/fourn-001/")
        self.assertEqual(r_find.status_code, 200)
        self.assertEqual(r_find.data["id"], pid)

        # Suppression du code secondaire
        r_del = self.client.delete(f"/api/v1/ventes/produits/{pid}/codes-barres/{cb_id}/")
        self.assertEqual(r_del.status_code, 204)

    def test_securite_roles_anonyme_cross_tenant_et_402(self):
        prod_b = Produit.objects.create(
            entreprise=self.entreprise_b, sku="B-1", name="Secret B", barcode="3017620422003"
        )
        CodeBarreProduit.objects.create(
            entreprise=self.entreprise_b,
            produit=prod_b,
            code="3017620422003",
            type="EAN13",
            source="FABRICANT",
            principal=True,
        )

        # Anonyme -> 401
        anon = APIClient()
        self.assertEqual(anon.post("/api/v1/ventes/produits/generer-code-barre/").status_code, 401)
        self.assertEqual(anon.get("/api/v1/ventes/produits/par-code-barre/3017620422003/").status_code, 401)

        # Isolation cross-tenant : Alpha ne voit pas le produit de Beta
        self.assertEqual(
            self.client.get("/api/v1/ventes/produits/par-code-barre/3017620422003/").status_code,
            404,
        )
        self.assertEqual(
            self.client.post(
                "/api/v1/ventes/produits/generer-code-barre/",
                {"produit_id": str(prod_b.id)},
                format="json",
            ).status_code,
            404,
        )
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise_b.id))
        self.assertEqual(
            self.client.post("/api/v1/ventes/produits/generer-code-barre/").status_code,
            403,
        )

        # Employé et Caissier : lecture/recherche/vérification OK (200/404), écriture/génération/import refusées (403)
        for user in (self.employe_a, self.caissier_a):
            self.client.force_authenticate(user=user)
            self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise_a.id))
            self.assertEqual(self.client.get("/api/v1/ventes/produits/").status_code, 200)
            self.assertEqual(
                self.client.get("/api/v1/ventes/produits/verifier-code-barre/?code=748378001112").status_code,
                200,
            )
            self.assertEqual(self.client.post("/api/v1/ventes/produits/generer-code-barre/").status_code, 403)
            self.assertEqual(self.client.post("/api/v1/ventes/produits/generer-codes-manquants/").status_code, 403)
            self.assertEqual(self.client.post("/api/v1/ventes/produits/importer/", {"lignes": []}, format="json").status_code, 403)

        # Abonnement en_attente_paiement -> 402
        plan = PlanAbonnement.objects.create(code="barcode-test-pro", name="Forfait test codes-barres")
        AbonnementEntreprise.objects.update_or_create(
            entreprise=self.entreprise_a,
            defaults={
                "plan": plan,
                "plan_code": plan.code,
                "plan_name_snapshot": plan.name,
                "status": "en_attente_paiement",
                "trial_end_at": timezone.now() - timedelta(days=1),
            },
        )
        self.client.force_authenticate(user=self.owner_a)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise_a.id))
        self.assertEqual(self.client.post("/api/v1/ventes/produits/generer-code-barre/").status_code, 402)
        self.assertEqual(self.client.get("/api/v1/ventes/produits/par-code-barre/748378001112/").status_code, 402)

    def test_import_csv_et_xlsx_zeros_initiaux_doublons_et_commande_manquants(self):
        # Produit existant en base pour test doublon base
        p_exist = Produit.objects.create(
            entreprise=self.entreprise_a, sku="EX-1", name="Déjà là", barcode="3017620422003"
        )
        CodeBarreProduit.objects.create(
            entreprise=self.entreprise_a,
            produit=p_exist,
            code="3017620422003",
            type="EAN13",
            source="FABRICANT",
            principal=True,
        )

        xlsx_bytes = _construire_xlsx_minimal(
            ["Nom", "Code-barres", "Prix vente", "Stock"],
            [
                ["Article Zéro", "0012345678905", "150.50", "10"],
                ["Article Doublon Fichier", "0012345678905", "120", "5"],
                ["Article Doublon Base", "3017620422003", "200", "3"],
                ["Article Clé Fausse", "0012345678909", "90", "2"],
                ["Article Sans Code", "", "75", "8"],
            ],
        )
        upload = SimpleUploadedFile(
            "catalogue.xlsx",
            xlsx_bytes,
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        resp = self.client.post(
            "/api/v1/ventes/produits/importer/",
            {"fichier": upload, "generer_manquants": "true"},
            format="multipart",
        )
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertFalse(resp.data["ok"])
        self.assertEqual(resp.data["nb_crees"], 0)
        self.assertEqual(resp.data["nb_erreurs"], 3)
        self.assertEqual(resp.data["crees"], [])
        self.assertFalse(
            Produit.objects.filter(
                entreprise=self.entreprise_a,
                name__in=["Article Zéro", "Article Sans Code"],
            ).exists()
        )

        # Commande de gestion generer_codes_barres_manquants
        p_vide = Produit.objects.create(entreprise=self.entreprise_a, sku="VIDE-1", name="Sans CB")
        call_command("generer_codes_barres_manquants", entreprise=str(self.entreprise_a.id))
        p_vide.refresh_from_db()
        self.assertTrue(p_vide.barcode.startswith("20"))
        self.assertTrue(est_ean13_valide(p_vide.barcode))

    @patch("apps.ventes.views.synchroniser_code_principal_produit")
    def test_import_annule_tous_les_produits_si_une_ligne_echoue_a_la_creation(
        self,
        synchroniser_code_barre,
    ):
        synchroniser_code_barre.side_effect = [
            None,
            ErreurCodeBarre("Code-barres déjà utilisé."),
        ]
        lignes = [
            {
                "name": "Article importé avant erreur",
                "sku": "IMP-1",
                "barcode": "0012345678905",
            },
            {
                "name": "Article en erreur",
                "sku": "IMP-2",
                "barcode": "4006381333931",
            },
        ]

        response = self.client.post(
            "/api/v1/ventes/produits/importer/",
            {"lignes": lignes},
            format="json",
        )

        self.assertEqual(response.status_code, 400, response.data)
        self.assertFalse(response.data["ok"])
        self.assertEqual(response.data["nb_crees"], 0)
        self.assertEqual(response.data["crees"], [])
        self.assertEqual(response.data["nb_erreurs"], 1)
        self.assertFalse(
            Produit.objects.filter(
                entreprise=self.entreprise_a,
                sku__in=["IMP-1", "IMP-2"],
            ).exists()
        )
        self.assertEqual(CodeBarreProduit.objects.filter(entreprise=self.entreprise_a).count(), 0)
        self.assertFalse(CompteurCodeBarre.objects.filter(entreprise=self.entreprise_a).exists())

    @patch(
        "apps.ventes.views.inserer_projections_dans_snapshot",
        side_effect=RuntimeError("Erreur de synchronisation du catalogue."),
    )
    def test_import_annule_les_ecritures_si_la_synchronisation_echoue(self, _synchroniser_snapshot):
        audits_avant = JournalAudit.objects.filter(entreprise=self.entreprise_a).count()

        with self.assertRaisesRegex(RuntimeError, "synchronisation du catalogue"):
            self.client.post(
                "/api/v1/ventes/produits/importer/",
                {
                    "lignes": [
                        {"name": "Produit sans code", "sku": "IMP-SNAPSHOT-1"},
                    ]
                },
                format="json",
            )

        self.assertFalse(
            Produit.objects.filter(entreprise=self.entreprise_a, sku="IMP-SNAPSHOT-1").exists()
        )
        self.assertEqual(
            JournalAudit.objects.filter(entreprise=self.entreprise_a).count(),
            audits_avant,
        )

    def test_generer_codes_manquants_persiste_aussi_les_produits_du_snapshot(self):
        id_produit_a = "prod_snapshot_a"
        id_produit_b = "prod_snapshot_b"
        snapshot = EspaceSnapshot.objects.create(
            payload={
                "activeCompanyId": str(self.entreprise_a.id),
                "companies": {
                    str(self.entreprise_a.id): {
                        "products": [
                            {"id": id_produit_a, "sku": "SNAP-A", "name": "Article A", "barcodes": []},
                            {"id": id_produit_b, "sku": "SNAP-B", "name": "Article B", "barcodes": []},
                        ]
                    },
                    str(self.entreprise_b.id): {
                        "products": [{"id": "prod_beta", "sku": "BETA-1", "name": "Produit Beta", "barcodes": []}]
                    },
                },
            }
        )

        simulation = self.client.post(
            "/api/v1/ventes/produits/generer-codes-manquants/",
            {"simulation": True},
            format="json",
        )
        self.assertEqual(simulation.status_code, 200, simulation.data)
        self.assertEqual(simulation.data["count"], 2)
        self.assertEqual(CompteurCodeBarre.objects.filter(entreprise=self.entreprise_a).count(), 0)
        snapshot.refresh_from_db()
        self.assertFalse(snapshot.payload["companies"][str(self.entreprise_a.id)]["products"][0].get("barcode"))

        response = self.client.post(
            "/api/v1/ventes/produits/generer-codes-manquants/",
            {},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["count"], 2)
        codes = {produit["code"] for produit in response.data["produits"]}
        self.assertEqual(len(codes), 2)
        self.assertTrue(all(est_ean13_valide(code) and code.startswith("20") for code in codes))

        snapshot.refresh_from_db()
        produits = snapshot.payload["companies"][str(self.entreprise_a.id)]["products"]
        self.assertEqual({produit["barcode"] for produit in produits}, codes)
        self.assertTrue(all(produit["barcodes"][0]["principal"] for produit in produits))
        produits_beta = snapshot.payload["companies"][str(self.entreprise_b.id)]["products"]
        self.assertFalse(produits_beta[0].get("barcode"))
        self.assertEqual(CompteurCodeBarre.objects.get(entreprise=self.entreprise_a).dernier_numero, 2)


class CodesBarresConcurrenceTests(TransactionTestCase):
    """Vérifie l'absence totale de collision sur 50 générations simultanées (select_for_update)."""

    def test_50_generations_concurrentes_sans_doublon(self):
        if connection.vendor == "sqlite":
            self.skipTest("SQLite ne fournit pas les verrous de ligne select_for_update requis.")

        entreprise = Entreprise.objects.create(name="Supermarché Concurrence", primary_currency="HTG")
        nb_threads = 50
        codes: list[str] = []
        erreurs: list[Exception] = []

        def _tache(_idx: int) -> str:
            close_old_connections()
            try:
                res = generer_code_barre_interne(entreprise)
                return str(res["code"])
            finally:
                close_old_connections()

        with ThreadPoolExecutor(max_workers=16) as pool:
            futs = [pool.submit(_tache, i) for i in range(nb_threads)]
            for fut in as_completed(futs):
                try:
                    codes.append(fut.result())
                except Exception as exc:  # pragma: no cover
                    erreurs.append(exc)

        self.assertEqual(erreurs, [], f"Erreurs concurrence : {erreurs}")
        self.assertEqual(len(codes), nb_threads)
        self.assertEqual(len(set(codes)), nb_threads, "Doublon détecté lors de 50 générations simultanées !")
        for c in codes:
            self.assertTrue(c.startswith("20"))
            self.assertTrue(est_ean13_valide(c))
        compteur = CompteurCodeBarre.objects.get(entreprise=entreprise)
        self.assertEqual(compteur.dernier_numero, nb_threads)
