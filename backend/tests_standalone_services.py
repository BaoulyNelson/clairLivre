"""Tests unitaires Python autonomes pour les services purs (calcul de paie Decimal & numérotation factures).

Exécution directe sans dépendance Django requise :
    python3 -m unittest backend_django/tests_standalone_services.py
"""
from decimal import Decimal
import sys
from pathlib import Path
import unittest
from unittest.mock import patch

BASE_BACKEND = Path(__file__).resolve().parent
if str(BASE_BACKEND) not in sys.path:
    sys.path.insert(0, str(BASE_BACKEND))

from apps.paie_projets.services_paie import (  # noqa: E402
    AVERTISSEMENT_REGLES_PAIE,
    PACKS_REGLES_PAIE,
    calculer_impot_revenu_mensuel_selon_pack,
    calculer_montants_bulletin_paie,
)
from apps.ventes.services import (  # noqa: E402
    calculer_montant_temps_decimal,
    selectionner_prochain_numero_libre,
)


class ServicesPaieEtFacturationStandaloneTests(unittest.TestCase):
    def test_numerotation_evite_collision_avec_numero_intermediaire_et_trou(self):
        # Si count() == 2 (0001 et 0003 existants), count()+1 donnerait FAC-2026-0003 en collision !
        existants = ["FAC-2026-0001", "FAC-2026-0003"]
        prochain = selectionner_prochain_numero_libre("FAC", 2026, existants)
        self.assertEqual(prochain, "FAC-2026-0004")

        # Autre année ou préfixe vide
        self.assertEqual(selectionner_prochain_numero_libre("FAC", 2026, []), "FAC-2026-0001")
        self.assertEqual(
            selectionner_prochain_numero_libre("INV", 2026, ["INV-2026-0002", "FAC-2026-0099"]),
            "INV-2026-0003",
        )

    def test_calcul_montant_temps_decimal_sans_derive_float(self):
        # 1.50 * 3333 = 4999.5 -> 5000 en ROUND_HALF_UP
        self.assertEqual(calculer_montant_temps_decimal(Decimal("1.50"), 3333), 5000)
        # 0.10 + 0.20 type cas binaire float problématique : Decimal("0.30") * 1005 = 301.5 -> 302
        self.assertEqual(calculer_montant_temps_decimal(Decimal("0.30"), 1005), 302)
        # Rejet des saisies <= 0 ou taux négatif
        with self.assertRaises(ValueError):
            calculer_montant_temps_decimal(Decimal("0"), 1000)
        with self.assertRaises(ValueError):
            calculer_montant_temps_decimal(Decimal("-1.5"), 1000)
        with self.assertRaises(ValueError):
            calculer_montant_temps_decimal(Decimal("1.0"), -100)

    def test_calcul_bulletin_paie_ht_indicatif_et_rejets_negatifs(self):
        res = calculer_montants_bulletin_paie(
            base_salary_cents=3_000_000,
            overtime_cents=200_000,
            bonus_cents=100_000,
            allowance_cents=500_000,
            other_deductions_cents=50_000,
            country_pack_code="HT_PCGH",
            base_currency="HTG",
        )
        self.assertEqual(res["gross_salary_cents"], 3_800_000)
        self.assertEqual(res["ona_employee_cents"], 180_000)  # 6% de 30_000 HTG
        self.assertEqual(res["ona_employer_cents"], 180_000)
        self.assertEqual(res["ofatma_employer_cents"], 60_000)  # 2% de 30_000 HTG
        self.assertEqual(res["net_payable_cents"], res["gross_salary_cents"] - res["ona_employee_cents"] - res["iri_tax_cents"] - 50_000)
        self.assertEqual(res["total_employer_cost_cents"], res["gross_salary_cents"] + res["ona_employer_cents"] + res["ofatma_employer_cents"])
        self.assertIn("indicatif", res["tax_disclaimer"].lower())
        self.assertEqual(res["tax_disclaimer"], AVERTISSEMENT_REGLES_PAIE)

        # Tranche exonérée HTG (<= 5 000 HTG/mois) => IRI = 0
        self.assertEqual(calculer_impot_revenu_mensuel_selon_pack(500_000, "HT_PCGH", "HTG"), 0)

        # Montants négatifs ou net négatif refusés
        with self.assertRaises(ValueError):
            calculer_montants_bulletin_paie(base_salary_cents=-1)
        with self.assertRaises(ValueError):
            calculer_montants_bulletin_paie(base_salary_cents=100_000, other_deductions_cents=500_000)

    def test_tous_les_packs_pays_presents(self):
        for code in ("HT_PCGH", "FR_PCG", "OHADA_SYSCOHADA", "US_GAAP", "CA_ASPE", "DO_NIIF", "INTL_IFRS"):
            self.assertIn(code, PACKS_REGLES_PAIE)
            res = calculer_montants_bulletin_paie(
                base_salary_cents=500_000,
                country_pack_code=code,
                base_currency=PACKS_REGLES_PAIE[code]["primary_currency"],
            )
            self.assertGreater(res["net_payable_cents"], 0)
            self.assertGreaterEqual(res["total_employer_cost_cents"], res["gross_salary_cents"])


class CodesBarresStandaloneTests(unittest.TestCase):
    """Tests unitaires autonomes pour apps.ventes.services_codes_barres (sans dépendance Django)."""

    @classmethod
    def setUpClass(cls):
        from apps.ventes import services_codes_barres as scb

        cls.scb = scb

    def test_ean13_upca_isbn13_cles_controle_et_zeros_initiaux(self):
        scb = self.scb
        # EAN-13 avec deux zéros initiaux préservés
        res = scb.valider_et_normaliser_code_barre("0012-3456 78905")
        self.assertEqual(res.code, "0012345678905")
        self.assertEqual(res.type_code, "EAN13")
        self.assertEqual(res.source, "FABRICANT")
        self.assertTrue(scb.est_ean13_valide("0012345678905"))
        self.assertFalse(scb.est_ean13_valide("0012345678904"))

        # UPC-A réel (7 48378 00111 2)
        res_upc = scb.valider_et_normaliser_code_barre("7 48378 00111 2")
        self.assertEqual(res_upc.code, "748378001112")
        self.assertEqual(res_upc.type_code, "UPC_A")
        self.assertTrue(scb.est_upca_valide("748378001112"))
        self.assertFalse(scb.est_upca_valide("748378001119"))

        # Clé invalide refusée en mode auto
        with self.assertRaises(scb.ErreurCodeBarre) as ctx_ean:
            scb.valider_et_normaliser_code_barre("0012345678904")
        self.assertIn("Clé de contrôle", str(ctx_ean.exception))

        with self.assertRaises(scb.ErreurCodeBarre):
            scb.valider_et_normaliser_code_barre("748378001119")

        # Contournement explicite INTERNE et CODE128 autorisé
        res_int = scb.valider_et_normaliser_code_barre("0012345678904", type_demande="INTERNE")
        self.assertEqual(res_int.code, "0012345678904")
        self.assertEqual(res_int.type_code, "INTERNE")

        res_c128 = scb.valider_et_normaliser_code_barre("abc-123", type_demande="CODE128")
        self.assertEqual(res_c128.code, "ABC123")
        self.assertEqual(res_c128.type_code, "CODE128")

    def test_rejet_float_int_et_notation_scientifique_excel(self):
        scb = self.scb
        for mauvais in (12345678905.0, 12345678905, "3.01762E+12", "748378001112.0"):
            with self.assertRaises(scb.ErreurCodeBarre):
                scb.valider_et_normaliser_code_barre(mauvais)

    def test_isbn10_conversion_isbn13_y_compris_x_et_variantes_upca_ean13(self):
        scb = self.scb
        r1 = scb.valider_et_normaliser_code_barre("0-306-40615-2")
        self.assertEqual(r1.code, "9780306406157")
        self.assertEqual(r1.type_code, "ISBN13")
        self.assertTrue(r1.converti_depuis_isbn10)

        r2 = scb.valider_et_normaliser_code_barre("0-8044-2957-x")
        self.assertEqual(r2.code, "9780804429573")
        self.assertEqual(r2.type_code, "ISBN13")
        self.assertTrue(r2.converti_depuis_isbn10)

        # ISBN-10 clé invalide refusé
        with self.assertRaises(scb.ErreurCodeBarre):
            scb.valider_et_normaliser_code_barre("0-8044-2957-1", type_demande="ISBN13")

        # Equivalence bidirectionnelle UPC-A (12) <-> EAN-13 (0+12)
        self.assertIn("0748378001112", scb.variantes_recherche_code_barre("748378001112"))
        self.assertIn("748378001112", scb.variantes_recherche_code_barre("0748378001112"))
        self.assertIn("9780804429573", scb.variantes_recherche_code_barre("080442957X"))

    def test_generation_ean13_interne_prefixe_20_et_concurrence_50_threads_sqlite(self):
        from concurrent.futures import ThreadPoolExecutor
        import sqlite3
        import tempfile
        import threading

        scb = self.scb
        c1 = scb.construire_ean13_interne(1)
        c2 = scb.construire_ean13_interne(2)
        self.assertTrue(c1.startswith("20") and len(c1) == 13 and scb.est_ean13_valide(c1))
        self.assertTrue(c2.startswith("20") and len(c2) == 13 and scb.est_ean13_valide(c2))
        self.assertNotEqual(c1, c2)
        self.assertEqual(scb.extraire_numero_compteur_interne(c1), 1)

        # Simulation transactionnelle 50 threads sur compteur persistant SQLite avec BEGIN IMMEDIATE
        with tempfile.TemporaryDirectory() as tmp_dir:
            db_path = str(Path(tmp_dir) / "compteur.sqlite3")
            init_conn = sqlite3.connect(db_path)
            init_conn.execute("CREATE TABLE compteur (entreprise_id TEXT PRIMARY KEY, dernier INTEGER NOT NULL)")
            init_conn.execute("INSERT INTO compteur VALUES ('ent_a', 0)")
            init_conn.commit()
            init_conn.close()
            verrou = threading.Lock()

            def _allouer(_idx: int) -> str:
                with verrou:
                    conn = sqlite3.connect(db_path, timeout=10)
                    try:
                        conn.execute("BEGIN IMMEDIATE")
                        cur = conn.execute("SELECT dernier FROM compteur WHERE entreprise_id = 'ent_a'")
                        suivant = cur.fetchone()[0] + 1
                        conn.execute("UPDATE compteur SET dernier = ? WHERE entreprise_id = 'ent_a'", (suivant,))
                        conn.commit()
                        return scb.construire_ean13_interne(suivant)
                    finally:
                        conn.close()

            with ThreadPoolExecutor(max_workers=16) as pool:
                codes = list(pool.map(_allouer, range(50)))
            self.assertEqual(len(codes), 50)
            self.assertEqual(len(set(codes)), 50)
            self.assertTrue(all(c.startswith("20") and scb.est_ean13_valide(c) for c in codes))

    def test_import_csv_et_xlsx_stdlib_zeros_initiaux_doublons_et_securite_xxe(self):
        import io
        import zipfile

        scb = self.scb
        csv_data = (
            "Nom;Code-barres;Prix vente;Stock\n"
            "Eau pure;0012345678905;50,25;12\n"
            "Doublon fichier;0012345678905;50;2\n"
            "Doublon base;3017620422003;100;4\n"
            "Clé fausse;0012345678909;40;1\n"
            "Vrac maison;;25;20\n"
        ).encode("utf-8-sig")
        lignes_csv = scb.lire_tableur_produits_texte(csv_data, "produits.csv")
        self.assertEqual(lignes_csv[0]["barcode"], "0012345678905")

        rapport = scb.valider_lignes_import_produits(
            lignes_csv,
            codes_existants_base={"3017620422003": {"id": "p1", "sku": "EX-1", "name": "Nutella", "code": "3017620422003"}},
            skus_existants_base={"EX-1"},
            generer_manquants=True,
        )
        self.assertEqual(rapport["nb_valides"], 2)
        self.assertEqual(rapport["nb_erreurs"], 3)
        self.assertEqual(rapport["valides"][0]["barcode"], "0012345678905")
        self.assertEqual(rapport["valides"][0]["sale_price_cents"], 5025)
        self.assertTrue(rapport["valides"][1]["generer_code_barre"])

        # XLSX minimal en inlineStr préservant les zéros initiaux
        sheet_xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
            '<row r="1"><c r="A1" t="inlineStr"><is><t>Nom</t></is></c>'
            '<c r="B1" t="inlineStr"><is><t>Code-barres</t></is></c></row>'
            '<row r="2"><c r="A2" t="inlineStr"><is><t>Gel</t></is></c>'
            '<c r="B2" t="inlineStr"><is><t>0748378001112</t></is></c></row>'
            "</sheetData></worksheet>"
        )
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
        import_original = __import__

        def _sans_openpyxl(name, *args, **kwargs):
            if name == "openpyxl" or name.startswith("openpyxl."):
                raise ImportError("openpyxl disabled for stdlib fallback test")
            return import_original(name, *args, **kwargs)

        with patch("builtins.__import__", side_effect=_sans_openpyxl):
            lignes_xlsx = scb.lire_tableur_produits_texte(buf.getvalue(), "catalogue.xlsx")
        self.assertEqual(lignes_xlsx[0]["barcode"], "0748378001112")

        # Rejet XML malveillant (!DOCTYPE / XXE)
        buf_xxe = io.BytesIO()
        with zipfile.ZipFile(buf_xxe, "w") as zf:
            zf.writestr("xl/worksheets/sheet1.xml", '<!DOCTYPE foo><worksheet/>')
        with patch("builtins.__import__", side_effect=_sans_openpyxl):
            with self.assertRaises(scb.ErreurCodeBarre):
                scb.lire_tableur_produits_texte(buf_xxe.getvalue(), "evil.xlsx")


if __name__ == "__main__":
    unittest.main()

