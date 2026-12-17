"""Référentiel ISO 4217 des devises et validation multi-pays."""
import re
from django.core.exceptions import ValidationError

DEVISES_SANS_DECIMALE = {
    "BIF",
    "CLP",
    "DJF",
    "GNF",
    "ISK",
    "JPY",
    "KMF",
    "KRW",
    "PYG",
    "RWF",
    "UGX",
    "VND",
    "VUV",
    "XAF",
    "XOF",
    "XPF",
}

DEVISES_TROIS_DECIMALES = {"BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"}

_RE_ISO_4217 = re.compile(r"^[A-Z]{3}$")


def normaliser_code_devise(code: str | None, repli: str = "USD") -> str:
    propre = (code or "").strip().upper()
    return propre if _RE_ISO_4217.match(propre) else repli


def est_devise_valide_iso(code: str | None) -> bool:
    propre = (code or "").strip().upper()
    return bool(_RE_ISO_4217.match(propre))


def obtenir_decimales_devise(code: str | None) -> int:
    norm = normaliser_code_devise(code, "USD")
    if norm in DEVISES_SANS_DECIMALE:
        return 0
    if norm in DEVISES_TROIS_DECIMALES:
        return 3
    return 2


def valider_code_devise_iso(valeur: str | None) -> None:
    if not est_devise_valide_iso(valeur):
        raise ValidationError(
            "Le code devise doit respecter le format ISO 4217 à 3 lettres majuscules (ex. USD, EUR, HTG, XOF, CAD)."
        )
