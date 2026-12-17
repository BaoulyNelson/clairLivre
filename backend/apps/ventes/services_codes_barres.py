"""Services métier de gestion des codes-barres produits (normalisation, validation, génération atomique, import).

Les fonctions pures (normalisation, clés de contrôle EAN-13 / UPC-A / ISBN-13 / ISBN-10,
variantes de recherche, analyse CSV/XLSX en mode texte) n'importent pas Django afin de
pouvoir être exécutées aussi en tests Python autonomes.
"""
from __future__ import annotations

import csv
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import io
import re
import time
import unicodedata
import xml.etree.ElementTree as ET
import zipfile

TYPES_CODE_BARRE = ("EAN13", "UPC_A", "ISBN13", "CODE128", "INTERNE")
SOURCES_CODE_BARRE = ("FABRICANT", "GENERE")
PREFIXE_EAN13_INTERNE = "20"
PREFIXE_UPCA_INTERNE = "4"
MAX_LONGUEUR_CODE_BARRE = 64
MAX_TAILLE_IMPORT_OCTETS = 5 * 1024 * 1024
MAX_LIGNES_IMPORT = 2000

_RE_SEPARATEURS = re.compile(r"[\s\u00A0\u202F\u2009\u2007\-–—\u0000-\u001F\u007F]+")
_RE_CHIFFRES = re.compile(r"^\d+$")
_RE_ISBN10 = re.compile(r"^\d{9}[\dX]$")
_RE_NOTATION_SCIENTIFIQUE = re.compile(r"^\d+[.,]\d+[eE][+-]?\d+$")
_RE_DECIMAL_EXCEL = re.compile(r"^\d+\.0+$")
_RE_CODE128_ASCII = re.compile(r"^[\x21-\x7E]+$")


class ErreurCodeBarre(ValueError):
    """Erreur métier lisible en français lors de la validation ou génération d'un code-barres."""


@dataclass(frozen=True)
class ResultatValidationCodeBarre:
    code: str
    type_code: str
    source: str
    converti_depuis_isbn10: bool = False
    code_initial: str = ""


def verifier_non_float(valeur: object) -> str:
    """Garantit qu'un code-barres est traité comme du texte (jamais un float qui perd les zéros initiaux)."""
    if valeur is None:
        return ""
    if isinstance(valeur, bool):
        raise ErreurCodeBarre("Un code-barres ne peut pas être une valeur booléenne.")
    if isinstance(valeur, float):
        raise ErreurCodeBarre(
            "Le code-barres a été reçu comme un nombre décimal (float). "
            "Fournissez-le sous forme de texte pour préserver les zéros initiaux."
        )
    if isinstance(valeur, int):
        raise ErreurCodeBarre(
            "Le code-barres doit être fourni sous forme de texte (chaîne) afin de conserver les zéros initiaux."
        )
    texte = str(valeur).strip()
    if _RE_NOTATION_SCIENTIFIQUE.match(texte):
        raise ErreurCodeBarre(
            f"Le code « {texte} » semble avoir été converti en notation scientifique par Excel. "
            "Formatez la colonne code-barres en « Texte » avant d'enregistrer le fichier."
        )
    if _RE_DECIMAL_EXCEL.match(texte):
        raise ErreurCodeBarre(
            f"Le code « {texte} » contient un suffixe décimal (.0) issu d'un tableur. "
            "Formatez la colonne code-barres en « Texte » pour préserver la valeur exacte."
        )
    return texte


def normaliser_code_barre(valeur: object, type_code: str | None = None) -> str:
    """Supprime espaces, tirets et caractères de contrôle ; met en majuscules ; conserve les zéros initiaux."""
    texte = verifier_non_float(valeur)
    if not texte:
        return ""
    nettoye = _RE_SEPARATEURS.sub("", texte)
    type_norm = (type_code or "").strip().upper()
    if type_norm in ("CODE128", "INTERNE", "ISBN13", "") or not _RE_CHIFFRES.match(nettoye):
        nettoye = nettoye.upper()
    return nettoye


def calculer_cle_ean13(base12: str) -> str:
    """Calcule le 13e chiffre (clé de contrôle GS1 Mod-10) d'un EAN-13 ou ISBN-13."""
    if not isinstance(base12, str) or len(base12) != 12 or not _RE_CHIFFRES.match(base12):
        raise ErreurCodeBarre("La base d'un code EAN-13 doit contenir exactement 12 chiffres.")
    somme = sum(int(ch) * (1 if idx % 2 == 0 else 3) for idx, ch in enumerate(base12))
    cle = (10 - (somme % 10)) % 10
    return str(cle)


def est_ean13_valide(code: str) -> bool:
    """Vérifie qu'un code normalisé est un EAN-13 valide (13 chiffres + clé exacte)."""
    if not isinstance(code, str) or len(code) != 13 or not _RE_CHIFFRES.match(code):
        return False
    return code[12] == calculer_cle_ean13(code[:12])


def calculer_cle_upca(base11: str) -> str:
    """Calcule le 12e chiffre (clé de contrôle GS1 Mod-10) d'un UPC-A."""
    if not isinstance(base11, str) or len(base11) != 11 or not _RE_CHIFFRES.match(base11):
        raise ErreurCodeBarre("La base d'un code UPC-A doit contenir exactement 11 chiffres.")
    somme = sum(int(ch) * (3 if idx % 2 == 0 else 1) for idx, ch in enumerate(base11))
    cle = (10 - (somme % 10)) % 10
    return str(cle)


def est_upca_valide(code: str) -> bool:
    """Vérifie qu'un code normalisé est un UPC-A valide (12 chiffres + clé exacte)."""
    if not isinstance(code, str) or len(code) != 12 or not _RE_CHIFFRES.match(code):
        return False
    return code[11] == calculer_cle_upca(code[:11])


def est_isbn10_valide(code: str) -> bool:
    """Vérifie un ISBN-10 normalisé (9 chiffres + chiffre ou 'X')."""
    if not isinstance(code, str):
        return False
    c = code.upper()
    if not _RE_ISBN10.match(c):
        return False
    somme = 0
    for idx in range(9):
        somme += int(c[idx]) * (10 - idx)
    dernier = 10 if c[9] == "X" else int(c[9])
    somme += dernier
    return somme % 11 == 0


def convertir_isbn10_en_isbn13(valeur: object) -> str:
    """Convertit un ISBN-10 valide (avec ou sans tirets/espaces) en ISBN-13 (préfixe 978)."""
    code = normaliser_code_barre(valeur, "ISBN13")
    if not est_isbn10_valide(code):
        raise ErreurCodeBarre(
            f"Le code ISBN-10 « {code} » a une clé de contrôle invalide. "
            "Vérifiez les chiffres ou choisissez explicitement le type INTERNE ou CODE128."
        )
    base12 = f"978{code[:9]}"
    return f"{base12}{calculer_cle_ean13(base12)}"


def est_isbn13_valide(code: str) -> bool:
    """Vérifie un ISBN-13 (13 chiffres, préfixe 978 ou 979, clé EAN-13 valide)."""
    return (
        isinstance(code, str)
        and len(code) == 13
        and code.startswith(("978", "979"))
        and est_ean13_valide(code)
    )


def construire_ean13_interne(compteur: int) -> str:
    """Construit un EAN-13 interne GS1 valide commençant par le préfixe réservé 20."""
    if isinstance(compteur, bool) or not isinstance(compteur, int) or compteur <= 0:
        raise ErreurCodeBarre("Le compteur de code-barres interne doit être un entier strictement positif.")
    if compteur > 9_999_999_999:
        raise ErreurCodeBarre("Capacité maximale du compteur EAN-13 interne atteinte pour cette entreprise.")
    base12 = f"{PREFIXE_EAN13_INTERNE}{compteur:010d}"
    return f"{base12}{calculer_cle_ean13(base12)}"


def construire_upca_interne(compteur: int) -> str:
    """Construit un UPC-A interne à 12 chiffres valide commençant par le préfixe réservé 4."""
    if isinstance(compteur, bool) or not isinstance(compteur, int) or compteur <= 0:
        raise ErreurCodeBarre("Le compteur de code-barres interne doit être un entier strictement positif.")
    if compteur > 9_999_999_999:
        raise ErreurCodeBarre("Capacité maximale du compteur UPC-A interne atteinte pour cette entreprise.")
    base11 = f"{PREFIXE_UPCA_INTERNE}{compteur:010d}"
    return f"{base11}{calculer_cle_upca(base11)}"


def construire_code128_interne(compteur: int) -> str:
    """Construit un code-barres Code-128 alphanumérique interne unique."""
    if isinstance(compteur, bool) or not isinstance(compteur, int) or compteur <= 0:
        raise ErreurCodeBarre("Le compteur de code-barres interne doit être un entier strictement positif.")
    return f"CL{compteur:06d}"


def construire_code_libre_interne(compteur: int) -> str:
    """Construit un code-barres interne libre unique (sans clé)."""
    if isinstance(compteur, bool) or not isinstance(compteur, int) or compteur <= 0:
        raise ErreurCodeBarre("Le compteur de code-barres interne doit être un entier strictement positif.")
    return f"INT{compteur:06d}"


def construire_code_barre_par_format(compteur: int, type_demande: str | None = None) -> tuple[str, str]:
    """Construit un code interne respectant strictement le format demandé (hors ISBN)."""
    fmt = (type_demande or "").strip().upper()
    if not fmt or fmt == "EAN13":
        return construire_ean13_interne(compteur), "EAN13"
    if fmt == "UPC_A":
        return construire_upca_interne(compteur), "UPC_A"
    if fmt == "CODE128":
        return construire_code128_interne(compteur), "CODE128"
    if fmt == "INTERNE":
        return construire_code_libre_interne(compteur), "INTERNE"
    if fmt == "ISBN13":
        raise ErreurCodeBarre(
            "Un code ISBN-13 / ISBN-10 officiel est attribué par l'éditeur et ne peut pas être généré automatiquement."
        )
    raise ErreurCodeBarre(f"Format de code-barres non pris en charge pour la génération : {type_demande}.")


def valider_et_normaliser_code_barre(
    valeur: object,
    type_demande: str | None = None,
    source: str = "FABRICANT",
) -> ResultatValidationCodeBarre:
    """Normalise, détecte le type si absent et valide la clé de contrôle selon les règles métier."""
    source_norm = (source or "FABRICANT").strip().upper()
    if source_norm not in SOURCES_CODE_BARRE:
        raise ErreurCodeBarre(
            f"Source de code-barres invalide : « {source} ». Valeurs acceptées : FABRICANT ou GENERE."
        )

    type_norm = (type_demande or "").strip().upper() or None
    if type_norm and type_norm not in TYPES_CODE_BARRE:
        raise ErreurCodeBarre(
            f"Type de code-barres invalide : « {type_demande} ». "
            f"Valeurs acceptées : {', '.join(TYPES_CODE_BARRE)}."
        )

    code = normaliser_code_barre(valeur, type_norm)
    if not code:
        raise ErreurCodeBarre("Le code-barres ne peut pas être vide.")
    if len(code) > MAX_LONGUEUR_CODE_BARRE:
        raise ErreurCodeBarre(
            f"Le code-barres est trop long ({len(code)} caractères, maximum {MAX_LONGUEUR_CODE_BARRE})."
        )

    # Contournement explicite autorisé uniquement pour INTERNE et CODE128
    if type_norm in ("INTERNE", "CODE128"):
        if not _RE_CODE128_ASCII.match(code):
            raise ErreurCodeBarre(
                "Un code-barres CODE128 ou INTERNE ne doit contenir que des caractères ASCII imprimables sans accents."
            )
        return ResultatValidationCodeBarre(
            code=code.upper(),
            type_code=type_norm,
            source=source_norm,
            code_initial=code,
        )

    if type_norm == "ISBN13":
        if _RE_ISBN10.match(code):
            isbn13 = convertir_isbn10_en_isbn13(code)
            return ResultatValidationCodeBarre(
                code=isbn13,
                type_code="ISBN13",
                source=source_norm,
                converti_depuis_isbn10=True,
                code_initial=code,
            )
        if len(code) != 13 or not _RE_CHIFFRES.match(code):
            raise ErreurCodeBarre(
                "Un code ISBN-13 doit contenir 13 chiffres commençant par 978 ou 979 (ou un ISBN-10 valide de 10 caractères)."
            )
        if not code.startswith(("978", "979")):
            raise ErreurCodeBarre(
                f"Le code « {code} » ne commence pas par 978 ou 979 et n'est pas un ISBN-13 valide."
            )
        attendue = calculer_cle_ean13(code[:12])
        if code[12] != attendue:
            raise ErreurCodeBarre(
                f"Clé de contrôle ISBN-13 invalide pour « {code} » (attendue : {attendue}, reçue : {code[12]}). "
                "Vérifiez le code ou sélectionnez explicitement le type INTERNE ou CODE128."
            )
        return ResultatValidationCodeBarre(code=code, type_code="ISBN13", source=source_norm, code_initial=code)

    if type_norm == "EAN13":
        if len(code) != 13 or not _RE_CHIFFRES.match(code):
            raise ErreurCodeBarre(
                f"Un code EAN-13 doit contenir exactement 13 chiffres (reçu : {len(code)} caractère(s))."
            )
        attendue = calculer_cle_ean13(code[:12])
        if code[12] != attendue:
            raise ErreurCodeBarre(
                f"Clé de contrôle EAN-13 invalide pour « {code} » (attendue : {attendue}, reçue : {code[12]}). "
                "Vérifiez le code ou sélectionnez explicitement le type INTERNE ou CODE128."
            )
        type_final = "ISBN13" if code.startswith(("978", "979")) else "EAN13"
        return ResultatValidationCodeBarre(code=code, type_code=type_final, source=source_norm, code_initial=code)

    if type_norm == "UPC_A":
        if len(code) != 12 or not _RE_CHIFFRES.match(code):
            raise ErreurCodeBarre(
                f"Un code UPC-A doit contenir exactement 12 chiffres (reçu : {len(code)} caractère(s))."
            )
        attendue = calculer_cle_upca(code[:11])
        if code[11] != attendue:
            raise ErreurCodeBarre(
                f"Clé de contrôle UPC-A invalide pour « {code} » (attendue : {attendue}, reçue : {code[11]}). "
                "Vérifiez le code ou sélectionnez explicitement le type INTERNE ou CODE128."
            )
        return ResultatValidationCodeBarre(code=code, type_code="UPC_A", source=source_norm, code_initial=code)

    # Détection automatique du type (type_demande non précisé)
    if _RE_CHIFFRES.match(code):
        if len(code) == 13:
            attendue = calculer_cle_ean13(code[:12])
            est_isbn = code.startswith(("978", "979"))
            nom_fmt = "ISBN-13" if est_isbn else "EAN-13"
            if code[12] != attendue:
                raise ErreurCodeBarre(
                    f"Clé de contrôle {nom_fmt} invalide pour « {code} » "
                    f"(attendue : {attendue}, reçue : {code[12]}). "
                    "Vérifiez les chiffres ou sélectionnez explicitement le type INTERNE ou CODE128."
                )
            return ResultatValidationCodeBarre(
                code=code,
                type_code="ISBN13" if est_isbn else "EAN13",
                source=source_norm,
                code_initial=code,
            )
        if len(code) == 12:
            attendue = calculer_cle_upca(code[:11])
            if code[11] != attendue:
                raise ErreurCodeBarre(
                    f"Clé de contrôle UPC-A invalide pour « {code} » "
                    f"(attendue : {attendue}, reçue : {code[11]}). "
                    "Vérifiez les chiffres ou sélectionnez explicitement le type INTERNE ou CODE128."
                )
            return ResultatValidationCodeBarre(
                code=code,
                type_code="UPC_A",
                source=source_norm,
                code_initial=code,
            )
        if len(code) == 10 and est_isbn10_valide(code):
            isbn13 = convertir_isbn10_en_isbn13(code)
            return ResultatValidationCodeBarre(
                code=isbn13,
                type_code="ISBN13",
                source=source_norm,
                converti_depuis_isbn10=True,
                code_initial=code,
            )
        if len(code) < 3:
            raise ErreurCodeBarre("Le code-barres doit contenir au moins 3 caractères.")
        return ResultatValidationCodeBarre(
            code=code,
            type_code="CODE128",
            source=source_norm,
            code_initial=code,
        )

    # ISBN-10 se terminant par 'X'
    if _RE_ISBN10.match(code):
        isbn13 = convertir_isbn10_en_isbn13(code)
        return ResultatValidationCodeBarre(
            code=isbn13,
            type_code="ISBN13",
            source=source_norm,
            converti_depuis_isbn10=True,
            code_initial=code,
        )

    if len(code) < 3:
        raise ErreurCodeBarre("Le code-barres doit contenir au moins 3 caractères.")
    if not _RE_CODE128_ASCII.match(code):
        raise ErreurCodeBarre(
            "Le code-barres contient des caractères non pris en charge (utilisez des chiffres ou caractères ASCII sans accents)."
        )
    return ResultatValidationCodeBarre(
        code=code.upper(),
        type_code="CODE128",
        source=source_norm,
        code_initial=code,
    )


def variantes_recherche_code_barre(valeur: object) -> list[str]:
    """Retourne les formes équivalentes d'un code pour la recherche et l'unicité (UPC-A ↔ EAN-13 avec 0 initial, ISBN-10 → ISBN-13)."""
    try:
        code = normaliser_code_barre(valeur)
    except ErreurCodeBarre:
        return []
    if not code:
        return []
    variantes: list[str] = [code]
    if _RE_CHIFFRES.match(code):
        if len(code) == 12:
            ean_eq = f"0{code}"
            if ean_eq not in variantes:
                variantes.append(ean_eq)
        elif len(code) == 13 and code.startswith("0"):
            upc_eq = code[1:]
            if upc_eq not in variantes:
                variantes.append(upc_eq)
    if _RE_ISBN10.match(code) and est_isbn10_valide(code):
        isbn13 = convertir_isbn10_en_isbn13(code)
        if isbn13 not in variantes:
            variantes.insert(0, isbn13)
    return variantes


def extraire_numero_compteur_interne(code: str) -> int | None:
    """Extrait le numéro séquentiel si le code est un EAN-13 interne préfixé 20 valide."""
    if isinstance(code, str) and len(code) == 13 and code.startswith(PREFIXE_EAN13_INTERNE) and _RE_CHIFFRES.match(code):
        try:
            return int(code[2:12])
        except ValueError:
            return None
    return None


# ============================================================================
# ANALYSE CSV / XLSX STRICTEMENT EN TEXTE (ZÉROS INITIAUX PRÉSERVÉS)
# ============================================================================

def _normaliser_entete(texte: str) -> str:
    sans_accents = "".join(
        ch for ch in unicodedata.normalize("NFKD", str(texte or "")) if not unicodedata.combining(ch)
    )
    return re.sub(r"[^a-z0-9]+", "_", sans_accents.strip().lower()).strip("_")


_ALIAS_COLONNES: dict[str, tuple[str, ...]] = {
    "name": ("nom", "name", "designation", "produit", "article", "libelle", "title"),
    "sku": ("sku", "ref", "reference", "code_systeme", "code_interne", "code_article"),
    "barcode": (
        "code_barre",
        "code_barres",
        "codebarre",
        "codebarres",
        "barcode",
        "ean",
        "ean13",
        "ean_13",
        "upc",
        "upca",
        "upc_a",
        "isbn",
        "isbn13",
        "isbn_13",
        "gtin",
    ),
    "barcode_type": ("type_code_barre", "type_code_barres", "barcode_type", "format_code_barre"),
    "type": ("type", "type_produit", "nature"),
    "category": ("categorie", "category", "famille", "rayon"),
    "unit": ("unite", "unit"),
    "sale_price": ("prix_vente", "prix_vente_ht", "prix", "sale_price", "price", "tarif"),
    "purchase_cost": ("cout_achat", "prix_achat", "cout", "purchase_cost", "cost"),
    "stock_qty": ("stock", "stock_initial", "stock_qty", "quantite", "qte", "qty"),
    "description": ("description", "details", "note", "notes"),
}


def _resoudre_cle_colonne(entete: str) -> str | None:
    norm = _normaliser_entete(entete)
    for canon, aliases in _ALIAS_COLONNES.items():
        if norm in aliases:
            return canon
    return None


def _formater_cellule_openpyxl_texte(cell) -> str:
    """Convertit une cellule openpyxl en texte sans perdre les zéros initiaux ni convertir en float."""
    val = cell.value
    if val is None:
        return ""
    if isinstance(val, str):
        return val.strip()
    if isinstance(val, bool):
        return ""
    if isinstance(val, int):
        fmt = str(getattr(cell, "number_format", "") or "").strip()
        if re.fullmatch(r"0+", fmt) and len(str(val)) < len(fmt):
            return str(val).zfill(len(fmt))
        return str(val)
    if isinstance(val, float):
        # Si Excel a stocké un entier comme float (ex. 748378001112.0), détecter format 000... éventuel
        fmt = str(getattr(cell, "number_format", "") or "").strip()
        if val.is_integer():
            entier_str = f"{Decimal(str(val)):.0f}"
            if re.fullmatch(r"0+", fmt) and len(entier_str) < len(fmt):
                return entier_str.zfill(len(fmt))
            return entier_str
        return str(val)
    return str(val).strip()


def _lire_xlsx_stdlib(contenu_bytes: bytes) -> tuple[list[str], list[list[str]]]:
    """Lecteur XLSX minimaliste et sûr (sans DTD/entités externes) lisant chaque cellule comme du texte."""
    if not zipfile.is_zipfile(io.BytesIO(contenu_bytes)):
        raise ErreurCodeBarre("Le fichier Excel (.xlsx) est invalide ou corrompu.")
    with zipfile.ZipFile(io.BytesIO(contenu_bytes), "r") as zf:
        noms = set(zf.namelist())
        if "xl/sharedStrings.xml" in noms:
            raw_ss = zf.read("xl/sharedStrings.xml")
            if b"<!DOCTYPE" in raw_ss or b"<!ENTITY" in raw_ss:
                raise ErreurCodeBarre("Fichier Excel rejeté : contenu XML non autorisé.")
            root_ss = ET.fromstring(raw_ss)
            ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
            shared_strings = [
                "".join(t.text or "" for t in si.iter(f"{ns}t"))
                for si in root_ss.iter(f"{ns}si")
            ]
        else:
            shared_strings = []

        feuille = next(
            (n for n in sorted(noms) if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")),
            None,
        )
        if not feuille:
            raise ErreurCodeBarre("Aucune feuille de calcul trouvée dans le fichier Excel.")

        raw_sh = zf.read(feuille)
        if b"<!DOCTYPE" in raw_sh or b"<!ENTITY" in raw_sh:
            raise ErreurCodeBarre("Fichier Excel rejeté : contenu XML non autorisé.")
        root_sh = ET.fromstring(raw_sh)
        ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

        def _col_index(ref: str) -> int:
            lettres = "".join(ch for ch in ref if ch.isalpha()).upper()
            idx = 0
            for ch in lettres:
                idx = idx * 26 + (ord(ch) - ord("A") + 1)
            return max(0, idx - 1)

        lignes_brutes: list[list[str]] = []
        for row_el in root_sh.iter(f"{ns}row"):
            cellules: dict[int, str] = {}
            max_col = -1
            for c_el in row_el.findall(f"{ns}c"):
                ref = c_el.attrib.get("r", "")
                c_idx = _col_index(ref) if ref else max_col + 1
                max_col = max(max_col, c_idx)
                c_type = c_el.attrib.get("t", "")
                val_txt = ""
                if c_type == "s":
                    v_el = c_el.find(f"{ns}v")
                    if v_el is not None and v_el.text is not None:
                        try:
                            val_txt = shared_strings[int(v_el.text)]
                        except (ValueError, IndexError):
                            val_txt = ""
                elif c_type == "inlineStr":
                    val_txt = "".join(t.text or "" for t in c_el.iter(f"{ns}t"))
                else:
                    v_el = c_el.find(f"{ns}v")
                    if v_el is not None and v_el.text is not None:
                        val_txt = v_el.text.strip()
                cellules[c_idx] = val_txt.strip()
            if max_col >= 0:
                ligne = [cellules.get(i, "") for i in range(max_col + 1)]
                if any(v != "" for v in ligne):
                    lignes_brutes.append(ligne)

        if not lignes_brutes:
            return [], []
        return lignes_brutes[0], lignes_brutes[1:]


def lire_tableur_produits_texte(contenu_bytes: bytes, nom_fichier: str) -> list[dict[str, str]]:
    """Lit un fichier CSV ou XLSX et retourne des lignes dict avec toutes les valeurs en texte strict."""
    if len(contenu_bytes) > MAX_TAILLE_IMPORT_OCTETS:
        raise ErreurCodeBarre("Fichier trop volumineux (limite : 5 Mo).")
    nom_lower = (nom_fichier or "").lower().strip()

    if nom_lower.endswith(".xlsx"):
        try:
            import openpyxl  # type: ignore

            wb = openpyxl.load_workbook(io.BytesIO(contenu_bytes), read_only=True, data_only=True)
            try:
                ws = wb.active
                iter_rows = ws.iter_rows()
                try:
                    header_cells = next(iter_rows)
                except StopIteration:
                    return []
                headers = [_formater_cellule_openpyxl_texte(c) for c in header_cells]
                rows: list[list[str]] = []
                for row_cells in iter_rows:
                    vals = [_formater_cellule_openpyxl_texte(c) for c in row_cells]
                    if any(v != "" for v in vals):
                        rows.append(vals)
                        if len(rows) > MAX_LIGNES_IMPORT:
                            raise ErreurCodeBarre(f"Trop de lignes (maximum {MAX_LIGNES_IMPORT} produits par import).")
            finally:
                wb.close()
        except ImportError:
            headers, rows = _lire_xlsx_stdlib(contenu_bytes)
            if len(rows) > MAX_LIGNES_IMPORT:
                raise ErreurCodeBarre(f"Trop de lignes (maximum {MAX_LIGNES_IMPORT} produits par import).")
    elif nom_lower.endswith(".csv") or nom_lower.endswith(".txt"):
        texte = None
        for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
            try:
                texte = contenu_bytes.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        if texte is None:
            raise ErreurCodeBarre("Encodage CSV non reconnu (utilisez UTF-8).")
        premiere_ligne = texte.splitlines()[0] if texte.splitlines() else ""
        delimiteur = ";" if premiere_ligne.count(";") >= premiere_ligne.count(",") else ","
        lecteur = csv.reader(io.StringIO(texte), delimiter=delimiteur)
        toutes = [l for l in lecteur if any(c.strip() != "" for c in l)]
        if not toutes:
            return []
        headers = [h.strip() for h in toutes[0]]
        rows = [[c.strip() for c in l] for l in toutes[1:]]
        if len(rows) > MAX_LIGNES_IMPORT:
            raise ErreurCodeBarre(f"Trop de lignes (maximum {MAX_LIGNES_IMPORT} produits par import).")
    else:
        raise ErreurCodeBarre("Format non pris en charge. Importez un fichier .xlsx ou .csv.")

    mapping: list[tuple[int, str]] = []
    for idx, h in enumerate(headers):
        canon = _resoudre_cle_colonne(h)
        if canon:
            mapping.append((idx, canon))

    resultat: list[dict[str, str]] = []
    for num_ligne, row in enumerate(rows, start=2):
        item: dict[str, str] = {"_ligne": str(num_ligne)}
        for idx, canon in mapping:
            val = row[idx] if idx < len(row) else ""
            if canon not in item or not item[canon]:
                item[canon] = str(val or "").strip()
        resultat.append(item)
    return resultat


def _parse_prix_centimes(brut: object, defaut: int = 0) -> int:
    texte = str(brut or "").strip().replace("\u00A0", "").replace("\u202F", "").replace(" ", "")
    if not texte:
        return defaut
    texte = texte.replace(",", ".")
    try:
        dec = Decimal(texte)
    except InvalidOperation as exc:
        raise ErreurCodeBarre(f"Montant invalide : « {brut} ».") from exc
    if dec < 0:
        raise ErreurCodeBarre(f"Un montant ne peut pas être négatif : « {brut} ».")
    return int((dec * Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _parse_stock_decimal(brut: object, defaut: Decimal = Decimal("0")) -> Decimal:
    texte = str(brut or "").strip().replace("\u00A0", "").replace("\u202F", "").replace(" ", "")
    if not texte:
        return defaut
    texte = texte.replace(",", ".")
    try:
        return Decimal(texte).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)
    except InvalidOperation as exc:
        raise ErreurCodeBarre(f"Quantité de stock invalide : « {brut} ».") from exc


def valider_lignes_import_produits(
    lignes: list[dict[str, object]],
    *,
    codes_existants_base: dict[str, dict[str, str]],
    skus_existants_base: set[str],
    generer_manquants: bool = False,
) -> dict[str, object]:
    """Valide toutes les lignes d'un import produits (codes-barres, doublons fichier & base, zéros initiaux)."""
    codes_vus_fichier: dict[str, int] = {}
    skus_vus_fichier: dict[str, int] = {}
    valides: list[dict[str, object]] = []
    erreurs: list[dict[str, object]] = []
    nb_sans_code = 0

    for idx, raw in enumerate(lignes):
        num_ligne = int(raw.get("_ligne") or (idx + 2))
        nom = str(raw.get("name") or raw.get("nom") or "").strip()
        sku = str(raw.get("sku") or "").strip()
        barcode_brut = raw.get("barcode") if "barcode" in raw else raw.get("code_barre", "")
        barcode_type_brut = str(raw.get("barcode_type") or raw.get("type_code_barre") or "").strip() or None
        type_prod_brut = str(raw.get("type") or "produit").strip().lower()
        type_prod = (
            "service"
            if type_prod_brut.startswith("serv")
            else "lot"
            if type_prod_brut in ("lot", "kit", "bundle")
            else "produit"
        )
        categorie = str(raw.get("category") or raw.get("categorie") or "").strip() or (
            "Services" if type_prod == "service" else "Général"
        )
        unite = str(raw.get("unit") or raw.get("unite") or "").strip() or (
            "Prestation" if type_prod == "service" else "Unité"
        )
        description = str(raw.get("description") or "").strip()

        problemes: list[str] = []
        if not nom:
            problemes.append("Le nom du produit est obligatoire.")

        if sku:
            sku_cle = sku.upper()
            if sku_cle in skus_existants_base:
                problemes.append(f"La référence SKU « {sku} » existe déjà dans le catalogue.")
            elif sku_cle in skus_vus_fichier:
                problemes.append(
                    f"La référence SKU « {sku} » est en doublon dans le fichier (déjà ligne {skus_vus_fichier[sku_cle]})."
                )
            else:
                skus_vus_fichier[sku_cle] = num_ligne

        prix_vente_cents = 0
        cout_achat_cents = 0
        stock_qty = Decimal("0")
        try:
            if "sale_price_cents" in raw and raw["sale_price_cents"] not in (None, ""):
                prix_vente_cents = int(raw["sale_price_cents"])
                if prix_vente_cents < 0:
                    raise ErreurCodeBarre("Le prix de vente ne peut pas être négatif.")
            else:
                prix_vente_cents = _parse_prix_centimes(raw.get("sale_price", raw.get("prix_vente", "")))
        except (ErreurCodeBarre, ValueError, TypeError) as exc:
            problemes.append(str(exc))

        try:
            if type_prod == "service":
                cout_achat_cents = 0
            elif "purchase_cost_cents" in raw and raw["purchase_cost_cents"] not in (None, ""):
                cout_achat_cents = int(raw["purchase_cost_cents"])
                if cout_achat_cents < 0:
                    raise ErreurCodeBarre("Le coût d'achat ne peut pas être négatif.")
            else:
                cout_achat_cents = _parse_prix_centimes(raw.get("purchase_cost", raw.get("cout_achat", "")))
        except (ErreurCodeBarre, ValueError, TypeError) as exc:
            problemes.append(str(exc))

        try:
            stock_qty = Decimal("0") if type_prod == "service" else _parse_stock_decimal(
                raw.get("stock_qty", raw.get("stock", ""))
            )
        except ErreurCodeBarre as exc:
            problemes.append(str(exc))

        code_valide = ""
        type_code_final = ""
        converti_isbn10 = False
        a_generer = False

        if isinstance(barcode_brut, (float, int)) and not isinstance(barcode_brut, bool):
            try:
                verifier_non_float(barcode_brut)
            except ErreurCodeBarre as exc:
                problemes.append(str(exc))
        else:
            txt_cb = str(barcode_brut or "").strip()
            if txt_cb:
                try:
                    res_cb = valider_et_normaliser_code_barre(txt_cb, type_demande=barcode_type_brut, source="FABRICANT")
                    code_valide = res_cb.code
                    type_code_final = res_cb.type_code
                    converti_isbn10 = res_cb.converti_depuis_isbn10
                    variantes = variantes_recherche_code_barre(code_valide)

                    conflit_base = next((codes_existants_base[v] for v in variantes if v in codes_existants_base), None)
                    if conflit_base:
                        problemes.append(
                            f"Code-barres « {code_valide} » déjà utilisé par « {conflit_base['name']} » ({conflit_base['sku']})."
                        )
                    else:
                        ligne_dup = next((codes_vus_fichier[v] for v in variantes if v in codes_vus_fichier), None)
                        if ligne_dup is not None:
                            problemes.append(
                                f"Code-barres « {code_valide} » en doublon dans le fichier (déjà ligne {ligne_dup})."
                            )
                        else:
                            for v in variantes:
                                codes_vus_fichier[v] = num_ligne
                except ErreurCodeBarre as exc:
                    problemes.append(str(exc))
            else:
                nb_sans_code += 1
                a_generer = bool(generer_manquants)

        if problemes:
            erreurs.append(
                {
                    "ligne": num_ligne,
                    "name": nom,
                    "sku": sku,
                    "barcode": "" if barcode_brut is None else str(barcode_brut),
                    "erreurs": problemes,
                }
            )
        else:
            valides.append(
                {
                    "ligne": num_ligne,
                    "name": nom,
                    "sku": sku,
                    "barcode": code_valide,
                    "barcode_type": type_code_final,
                    "barcode_source": "GENERE" if a_generer else ("FABRICANT" if code_valide else ""),
                    "converti_depuis_isbn10": converti_isbn10,
                    "generer_code_barre": a_generer,
                    "type": type_prod,
                    "category": categorie,
                    "unit": unite,
                    "description": description,
                    "sale_price_cents": prix_vente_cents,
                    "purchase_cost_cents": cout_achat_cents,
                    "track_inventory": type_prod != "service",
                    "stock_qty": stock_qty,
                }
            )

    return {
        "total_lignes": len(lignes),
        "valides": valides,
        "erreurs": erreurs,
        "nb_valides": len(valides),
        "nb_erreurs": len(erreurs),
        "nb_sans_code": nb_sans_code,
    }


# ============================================================================
# SERVICES TRANSACTIONNELS DJANGO (IMPORT PARESSEUX)
# ============================================================================

def verifier_doublon_code_barre(entreprise, raw_code: object, exclure_produit_id=None):
    """Cherche si un code (ou sa variante UPC-A/EAN-13/ISBN-13) est déjà associé à un produit ou une variante."""
    from .models import CodeBarreProduit, Produit

    variantes = variantes_recherche_code_barre(raw_code)
    if not variantes:
        return None

    qs_cb = CodeBarreProduit.objects.select_related("produit").filter(
        entreprise=entreprise,
        code__in=variantes,
    )
    if exclure_produit_id is not None:
        qs_cb = qs_cb.exclude(produit_id=exclure_produit_id)
    cb = qs_cb.first()
    if cb is not None:
        return cb.produit, cb

    qs_prod = Produit.objects.filter(entreprise=entreprise, barcode__in=variantes)
    if exclure_produit_id is not None:
        qs_prod = qs_prod.exclude(pk=exclure_produit_id)
    prod = qs_prod.first()
    if prod is not None:
        return prod, None

    qs_var = Produit.objects.filter(entreprise=entreprise).exclude(variants=[])
    if exclure_produit_id is not None:
        qs_var = qs_var.exclude(pk=exclure_produit_id)
    variantes_set = set(variantes)
    for prod_v in qs_var.iterator():
        for var in prod_v.variants or []:
            if not isinstance(var, dict):
                continue
            cb_var = str(var.get("barcode") or "").strip()
            if cb_var and any(v in variantes_set for v in variantes_recherche_code_barre(cb_var)):
                return prod_v, None
    return None


def rechercher_produit_et_variante_par_code_barre(entreprise, raw_code: object):
    """Retrouve (produit, variant_dict | None) via son code-barres principal, secondaire ou de variante."""
    from .models import CodeBarreProduit, Produit

    variantes = variantes_recherche_code_barre(raw_code)
    if not variantes:
        return None, None
    variantes_set = set(variantes)

    # Priorité 1 : match exact sur une variante active
    for prod_v in Produit.objects.filter(entreprise=entreprise).exclude(variants=[]).iterator():
        for var in prod_v.variants or []:
            if not isinstance(var, dict) or var.get("isActive") is False:
                continue
            cb_var = str(var.get("barcode") or "").strip()
            if cb_var and any(v in variantes_set for v in variantes_recherche_code_barre(cb_var)):
                return prod_v, dict(var)

    cb = (
        CodeBarreProduit.objects.select_related("produit")
        .filter(entreprise=entreprise, code__in=variantes)
        .first()
    )
    if cb is not None:
        return cb.produit, None

    prod = Produit.objects.filter(entreprise=entreprise, barcode__in=variantes).first()
    if prod is not None:
        return prod, None

    # Fallback variantes inactives si aucun produit actif trouvé
    for prod_v in Produit.objects.filter(entreprise=entreprise).exclude(variants=[]).iterator():
        for var in prod_v.variants or []:
            if not isinstance(var, dict):
                continue
            cb_var = str(var.get("barcode") or "").strip()
            if cb_var and any(v in variantes_set for v in variantes_recherche_code_barre(cb_var)):
                return prod_v, dict(var)
    return None, None


def rechercher_produit_par_code_barre(entreprise, raw_code: object):
    """Retrouve un produit de l'entreprise via son code-barres (UPC-A 12 ↔ EAN-13 0+12, ISBN-10 → ISBN-13)."""
    prod, _ = rechercher_produit_et_variante_par_code_barre(entreprise, raw_code)
    return prod


def _allouer_prochain_code_interne_une_tentative(
    entreprise,
    type_demande: str | None = None,
) -> tuple[str, int, str]:
    """Alloue un code-barres interne unique dans le format demandé sous verrou select_for_update()."""
    from django.db import IntegrityError, transaction
    from .models import CodeBarreProduit, CompteurCodeBarre, Produit

    fmt = (type_demande or "").strip().upper() or "EAN13"
    if fmt == "ISBN13":
        raise ErreurCodeBarre(
            "Un code ISBN-13 / ISBN-10 officiel est attribué par l'éditeur et ne peut pas être généré automatiquement."
        )
    if fmt not in ("EAN13", "UPC_A", "CODE128", "INTERNE"):
        raise ErreurCodeBarre(f"Format de code-barres non pris en charge pour la génération : {type_demande}.")

    with transaction.atomic():
        compteur = (
            CompteurCodeBarre.objects.select_for_update()
            .filter(entreprise=entreprise)
            .first()
        )
        if compteur is None:
            try:
                with transaction.atomic():
                    compteur = CompteurCodeBarre.objects.create(
                        entreprise=entreprise,
                        dernier_numero=0,
                    )
                compteur = CompteurCodeBarre.objects.select_for_update().get(pk=compteur.pk)
            except IntegrityError:
                compteur = (
                    CompteurCodeBarre.objects.select_for_update()
                    .filter(entreprise=entreprise)
                    .get()
                )

            if compteur.dernier_numero == 0:
                maximum = 0
                for c in CodeBarreProduit.objects.filter(
                    entreprise=entreprise,
                    code__startswith=PREFIXE_EAN13_INTERNE,
                ).values_list("code", flat=True):
                    n = extraire_numero_compteur_interne(c)
                    if n and n > maximum:
                        maximum = n
                for c in Produit.objects.filter(
                    entreprise=entreprise,
                    barcode__startswith=PREFIXE_EAN13_INTERNE,
                ).values_list("barcode", flat=True):
                    n = extraire_numero_compteur_interne(c)
                    if n and n > maximum:
                        maximum = n
                if maximum > 0:
                    compteur.dernier_numero = maximum

        compteur.dernier_numero += 1
        code, type_alloue = construire_code_barre_par_format(int(compteur.dernier_numero), fmt)
        while True:
            variantes = variantes_recherche_code_barre(code)
            if not (
                CodeBarreProduit.objects.filter(entreprise=entreprise, code__in=variantes).exists()
                or Produit.objects.filter(entreprise=entreprise, barcode__in=variantes).exists()
            ):
                break
            compteur.dernier_numero += 1
            code, type_alloue = construire_code_barre_par_format(int(compteur.dernier_numero), fmt)

        compteur.save(update_fields=["dernier_numero", "updated_at"])
        return code, int(compteur.dernier_numero), type_alloue


def _allouer_prochain_ean13_interne_une_tentative(entreprise) -> tuple[str, int]:
    """Alloue un EAN-13 interne unique (préfixe 20) sous verrou select_for_update()."""
    code, seq, _ = _allouer_prochain_code_interne_une_tentative(entreprise, "EAN13")
    return code, seq


def generer_code_barre_interne(
    entreprise,
    *,
    produit=None,
    principal: bool | None = None,
    type_demande: str | None = None,
) -> dict[str, object]:
    """Génère un code-barres interne séquentiel dans le format choisi (EAN13 par défaut), robuste sous concurrence."""
    from django.db import OperationalError, transaction
    from .models import CodeBarreProduit

    derniere_erreur = None
    for tentative in range(8):
        try:
            with transaction.atomic():
                code, seq, type_alloue = _allouer_prochain_code_interne_une_tentative(
                    entreprise,
                    type_demande=type_demande,
                )
                cb_obj = None
                if produit is not None:
                    if str(produit.entreprise_id) != str(entreprise.id):
                        raise ErreurCodeBarre("Ce produit n'appartient pas à l'entreprise active.")
                    est_principal = (
                        bool(principal)
                        if principal is not None
                        else not CodeBarreProduit.objects.filter(
                            entreprise=entreprise, produit=produit, principal=True
                        ).exists()
                    )
                    if est_principal:
                        CodeBarreProduit.objects.filter(
                            entreprise=entreprise, produit=produit, principal=True
                        ).update(principal=False)
                    cb_obj = CodeBarreProduit.objects.create(
                        entreprise=entreprise,
                        produit=produit,
                        code=code,
                        type=getattr(CodeBarreProduit.TypeCodeBarre, type_alloue),
                        source=CodeBarreProduit.SourceCodeBarre.GENERE,
                        principal=est_principal,
                    )
                    if est_principal or not (produit.barcode or "").strip():
                        produit.barcode = code
                        produit.save(update_fields=["barcode"])
                return {
                    "code": code,
                    "type": type_alloue,
                    "source": "GENERE",
                    "sequence": seq,
                    "code_barre_obj": cb_obj,
                }
        except OperationalError as exc:
            msg = str(exc).lower()
            if any(mot in msg for mot in ("deadlock", "lock wait", "locked", "1213", "1205")) and tentative < 7:
                derniere_erreur = exc
                time.sleep(0.015 * (tentative + 1))
                continue
            raise
    if derniere_erreur is not None:
        raise derniere_erreur
    raise ErreurCodeBarre("Impossible de générer un code-barres pour le moment. Réessayez.")


def synchroniser_code_principal_produit(
    produit,
    code_brut: object,
    *,
    type_demande: str | None = None,
    source: str | None = None,
):
    """Synchronise Produit.barcode avec l'entrée principale dans CodeBarreProduit (sans doublon)."""
    from django.db import transaction
    from .models import CodeBarreProduit

    entreprise = produit.entreprise
    texte = "" if code_brut is None else str(code_brut).strip()

    with transaction.atomic():
        if not texte:
            CodeBarreProduit.objects.filter(
                entreprise=entreprise, produit=produit, principal=True
            ).delete()
            suivant = (
                CodeBarreProduit.objects.filter(entreprise=entreprise, produit=produit)
                .order_by("created_at")
                .first()
            )
            if suivant is not None:
                suivant.principal = True
                suivant.save(update_fields=["principal", "updated_at"])
                if produit.barcode != suivant.code:
                    produit.barcode = suivant.code
                    produit.save(update_fields=["barcode"])
                return suivant
            if produit.barcode != "":
                produit.barcode = ""
                produit.save(update_fields=["barcode"])
            return None

        source_eff = source or (
            CodeBarreProduit.SourceCodeBarre.GENERE
            if len(normaliser_code_barre(texte)) == 13
            and normaliser_code_barre(texte).startswith(PREFIXE_EAN13_INTERNE)
            else CodeBarreProduit.SourceCodeBarre.FABRICANT
        )
        res = valider_et_normaliser_code_barre(texte, type_demande=type_demande, source=source_eff)

        conflit = verifier_doublon_code_barre(entreprise, res.code, exclure_produit_id=produit.id)
        if conflit is not None:
            autre_prod, _ = conflit
            raise ErreurCodeBarre(
                f"Ce code-barres ({res.code}) est déjà attribué au produit « {autre_prod.name} » ({autre_prod.sku})."
            )

        deja_sur_produit = CodeBarreProduit.objects.filter(
            entreprise=entreprise, produit=produit, code=res.code
        ).first()
        principal_actuel = CodeBarreProduit.objects.filter(
            entreprise=entreprise, produit=produit, principal=True
        ).first()

        if deja_sur_produit is not None:
            CodeBarreProduit.objects.filter(
                entreprise=entreprise, produit=produit, principal=True
            ).exclude(pk=deja_sur_produit.pk).update(principal=False)
            deja_sur_produit.type = res.type_code
            if source:
                deja_sur_produit.source = res.source
            deja_sur_produit.principal = True
            deja_sur_produit.save(update_fields=["type", "source", "principal", "updated_at"])
            cb_final = deja_sur_produit
        elif principal_actuel is not None:
            principal_actuel.code = res.code
            principal_actuel.type = res.type_code
            principal_actuel.source = res.source
            principal_actuel.save(update_fields=["code", "type", "source", "updated_at"])
            cb_final = principal_actuel
        else:
            cb_final = CodeBarreProduit.objects.create(
                entreprise=entreprise,
                produit=produit,
                code=res.code,
                type=res.type_code,
                source=res.source,
                principal=True,
            )

        if produit.barcode != res.code:
            produit.barcode = res.code
            produit.save(update_fields=["barcode"])
        return cb_final


def generer_codes_barres_manquants(entreprise, *, dry_run: bool = False) -> list[dict[str, str]]:
    """Attribue un EAN-13 interne unique (préfixe 20) à tous les produits de l'entreprise sans code-barres."""
    from .models import Produit

    produits_sans_cb = list(
        Produit.objects.filter(entreprise=entreprise)
        .filter(barcode="")
        .filter(codes_barres__isnull=True)
        .order_by("created_at", "sku")
    )
    generes: list[dict[str, str]] = []
    for prod in produits_sans_cb:
        if dry_run:
            generes.append({"id": str(prod.id), "sku": prod.sku, "name": prod.name, "code": "(simulation)"})
        else:
            res = generer_code_barre_interne(entreprise, produit=prod, principal=True)
            generes.append({"id": str(prod.id), "sku": prod.sku, "name": prod.name, "code": str(res["code"])})
    return generes


def construire_index_codes_existants(entreprise) -> dict[str, dict[str, str]]:
    """Indexe toutes les variantes (UPC-A ↔ EAN-13) des codes-barres existants d'une entreprise."""
    from .models import CodeBarreProduit, Produit

    index: dict[str, dict[str, str]] = {}
    for code, pid, sku, name in CodeBarreProduit.objects.filter(entreprise=entreprise).values_list(
        "code", "produit_id", "produit__sku", "produit__name"
    ):
        info = {"id": str(pid), "sku": sku, "name": name, "code": code}
        for v in variantes_recherche_code_barre(code):
            index[v] = info
    for code, pid, sku, name in Produit.objects.filter(entreprise=entreprise).exclude(barcode="").values_list(
        "barcode", "id", "sku", "name"
    ):
        info = {"id": str(pid), "sku": sku, "name": name, "code": code}
        for v in variantes_recherche_code_barre(code):
            index.setdefault(v, info)
    for prod_v in Produit.objects.filter(entreprise=entreprise).exclude(variants=[]):
        for var in prod_v.variants or []:
            if not isinstance(var, dict):
                continue
            code = str(var.get("barcode") or "").strip()
            if not code:
                continue
            info = {"id": str(prod_v.id), "sku": str(var.get("sku") or prod_v.sku), "name": f"{prod_v.name} ({var.get('label') or ''})", "code": code}
            for v in variantes_recherche_code_barre(code):
                index.setdefault(v, info)
    return index
