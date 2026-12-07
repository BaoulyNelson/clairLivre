"""Normalisation E.164, validation pays et masquage des numéros de téléphone."""

import re
from django.conf import settings

try:
    import phonenumbers
    from phonenumbers import NumberParseException
except ImportError:  # pragma: no cover - géré au déploiement via requirements.txt
    phonenumbers = None
    NumberParseException = Exception


_MOTIF_CARACTERES_AUTORISES = re.compile(r"^[\d\s+\-().]+$")


def normaliser_telephone_e164(
    numero_brut: str, region_par_defaut: str | None = None
) -> str:
    """Valide et normalise un numéro international (+...) ou national vers le format strict E.164."""
    texte = (numero_brut or "").strip()
    if not texte:
        raise ValueError("Veuillez saisir un numéro de téléphone.")
    if not _MOTIF_CARACTERES_AUTORISES.match(texte):
        raise ValueError(
            "Le numéro de téléphone ne doit contenir que des chiffres et séparateurs standards."
        )

    if texte.startswith("00"):
        texte = "+" + texte[2:]

    region = (
        region_par_defaut or getattr(settings, "DEFAULT_PHONE_REGION", "") or ""
    ).strip().upper() or None
    if not texte.startswith("+") and not region:
        raise ValueError(
            "Indiquez l'indicatif international (ex. +33, +1, +509) ou sélectionnez un pays."
        )

    if phonenumbers is None:
        raise RuntimeError(
            "Le module 'phonenumbers' est requis pour valider les numéros internationaux."
        )

    try:
        parsed = phonenumbers.parse(texte, None if texte.startswith("+") else region)
    except NumberParseException as exc:
        raise ValueError("Format de numéro de téléphone invalide.") from exc

    if not phonenumbers.is_possible_number(parsed) or not phonenumbers.is_valid_number(
        parsed
    ):
        raise ValueError(
            "Ce numéro de téléphone n'est pas valide pour le pays sélectionné."
        )

    return phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164)


def extraire_region_e164(phone_e164: str | None) -> str | None:
    """Retourne le code pays ISO-2 correspondant à un numéro E.164."""
    texte = (phone_e164 or "").strip()
    if not texte or phonenumbers is None:
        return None
    try:
        parsed = phonenumbers.parse(texte, None)
        region = phonenumbers.region_code_for_number(parsed)
        return region.upper() if region and region != "ZZ" else None
    except NumberParseException:
        return None


def masquer_telephone(phone_e164: str) -> str:
    """Masque un numéro E.164 pour l'affichage OTP (ex. +509 •••• 7890)."""
    e164 = (phone_e164 or "").strip()
    if len(e164) <= 6:
        return "••••"
    prefixe = e164[:4] if e164.startswith("+") else e164[:2]
    suffixe = e164[-4:]
    return f"{prefixe} •••• {suffixe}"


def extraire_ip_cliente(request) -> str:
    """Extrait l'adresse IP cliente de manière fiable derrière un proxy (PythonAnywhere / Nginx)."""
    if request is None:
        return "0.0.0.0"
    xff = (request.META.get("HTTP_X_FORWARDED_FOR") or "").strip()
    if xff:
        return xff.split(",")[0].strip()[:64]
    return (request.META.get("REMOTE_ADDR") or "0.0.0.0").strip()[:64]
