"""Packs pays multi-tenant et détection géographique dynamique (Django)."""
from django.conf import settings

PACKS_PAYS: dict[str, dict] = {
    "HT_PCGH": {
        "code": "HT_PCGH",
        "label": "Haïti — PCGH (TCA, ONA/OFATMA, IRI)",
        "countryCode": "HT",
        "countryName": "Haïti",
        "defaultCity": "Port-au-Prince",
        "defaultLocale": "fr-HT",
        "defaultLanguage": "fr",
        "defaultTimezone": "America/Port-au-Prince",
        "dateFormat": "DD/MM/YYYY",
        "primaryCurrency": "HTG",
        "fiscalYearStartMonth": 10,
        "accountingStandard": "PCGH",
        "taxIdLabel": "NIF",
        "indirectTaxName": "TCA",
        "taxAuthorityName": "DGI",
    },
    "FR_PCG": {
        "code": "FR_PCG",
        "label": "France — PCG (TVA, cotisations sociales, PAS)",
        "countryCode": "FR",
        "countryName": "France",
        "defaultCity": "Paris",
        "defaultLocale": "fr-FR",
        "defaultLanguage": "fr",
        "defaultTimezone": "Europe/Paris",
        "dateFormat": "DD/MM/YYYY",
        "primaryCurrency": "EUR",
        "fiscalYearStartMonth": 1,
        "accountingStandard": "PCG",
        "taxIdLabel": "SIRET / N° TVA",
        "indirectTaxName": "TVA",
        "taxAuthorityName": "DGFiP",
    },
    "OHADA_SYSCOHADA": {
        "code": "OHADA_SYSCOHADA",
        "label": "Zone OHADA — SYSCOHADA (TVA 18 %, CNSS/IPRES)",
        "countryCode": "SN",
        "countryName": "Sénégal",
        "defaultCity": "Dakar",
        "defaultLocale": "fr-FR",
        "defaultLanguage": "fr",
        "defaultTimezone": "Africa/Dakar",
        "dateFormat": "DD/MM/YYYY",
        "primaryCurrency": "XOF",
        "fiscalYearStartMonth": 1,
        "accountingStandard": "SYSCOHADA",
        "taxIdLabel": "NINEA / IFU",
        "indirectTaxName": "TVA",
        "taxAuthorityName": "DGID / Impôts",
    },
    "US_GAAP": {
        "code": "US_GAAP",
        "label": "United States — US GAAP (Sales Tax, FICA)",
        "countryCode": "US",
        "countryName": "United States",
        "defaultCity": "New York",
        "defaultLocale": "en-US",
        "defaultLanguage": "en",
        "defaultTimezone": "America/New_York",
        "dateFormat": "MM/DD/YYYY",
        "primaryCurrency": "USD",
        "fiscalYearStartMonth": 1,
        "accountingStandard": "US_GAAP",
        "taxIdLabel": "EIN / Tax ID",
        "indirectTaxName": "Sales Tax",
        "taxAuthorityName": "IRS / State Tax",
    },
    "CA_ASPE": {
        "code": "CA_ASPE",
        "label": "Canada — NCECF / ASPE (TPS / TVQ, RRQ / CPP)",
        "countryCode": "CA",
        "countryName": "Canada",
        "defaultCity": "Montréal",
        "defaultLocale": "fr-CA",
        "defaultLanguage": "fr",
        "defaultTimezone": "America/Toronto",
        "dateFormat": "YYYY-MM-DD",
        "primaryCurrency": "CAD",
        "fiscalYearStartMonth": 1,
        "accountingStandard": "CA_ASPE",
        "taxIdLabel": "NE / NEQ",
        "indirectTaxName": "TPS / TVQ",
        "taxAuthorityName": "ARC / Revenu Québec",
    },
    "DO_NIIF": {
        "code": "DO_NIIF",
        "label": "República Dominicana — NIIF (ITBIS 18 %, TSS)",
        "countryCode": "DO",
        "countryName": "República Dominicana",
        "defaultCity": "Santo Domingo",
        "defaultLocale": "es-DO",
        "defaultLanguage": "es",
        "defaultTimezone": "America/Santo_Domingo",
        "dateFormat": "DD/MM/YYYY",
        "primaryCurrency": "DOP",
        "fiscalYearStartMonth": 1,
        "accountingStandard": "NIIF",
        "taxIdLabel": "RNC",
        "indirectTaxName": "ITBIS",
        "taxAuthorityName": "DGII",
    },
    "INTL_IFRS": {
        "code": "INTL_IFRS",
        "label": "International — IFRS PME (TVA/VAT paramétrable)",
        "countryCode": "GB",
        "countryName": "International",
        "defaultCity": "",
        "defaultLocale": "en-GB",
        "defaultLanguage": "en",
        "defaultTimezone": "UTC",
        "dateFormat": "YYYY-MM-DD",
        "primaryCurrency": "USD",
        "fiscalYearStartMonth": 1,
        "accountingStandard": "IFRS_SME",
        "taxIdLabel": "Tax ID / VAT",
        "indirectTaxName": "VAT / Tax",
        "taxAuthorityName": "Tax Authority",
    },
}

PAYS_VERS_PACK: dict[str, str] = {
    "HT": "HT_PCGH",
    "FR": "FR_PCG",
    "BE": "FR_PCG",
    "LU": "FR_PCG",
    "GP": "FR_PCG",
    "MQ": "FR_PCG",
    "GF": "FR_PCG",
    "RE": "FR_PCG",
    "SN": "OHADA_SYSCOHADA",
    "CI": "OHADA_SYSCOHADA",
    "CM": "OHADA_SYSCOHADA",
    "BJ": "OHADA_SYSCOHADA",
    "TG": "OHADA_SYSCOHADA",
    "ML": "OHADA_SYSCOHADA",
    "BF": "OHADA_SYSCOHADA",
    "NE": "OHADA_SYSCOHADA",
    "GA": "OHADA_SYSCOHADA",
    "CG": "OHADA_SYSCOHADA",
    "CD": "OHADA_SYSCOHADA",
    "US": "US_GAAP",
    "CA": "CA_ASPE",
    "DO": "DO_NIIF",
}

DEVISES_PAR_DEFAUT_PAR_PAYS: dict[str, str] = {
    "HT": "HTG",
    "US": "USD",
    "CA": "CAD",
    "DO": "DOP",
    "FR": "EUR",
    "BE": "EUR",
    "DE": "EUR",
    "ES": "EUR",
    "IT": "EUR",
    "PT": "EUR",
    "NL": "EUR",
    "LU": "EUR",
    "GP": "EUR",
    "MQ": "EUR",
    "GF": "EUR",
    "GB": "GBP",
    "CH": "CHF",
    "BR": "BRL",
    "MX": "MXN",
    "CL": "CLP",
    "CO": "COP",
    "MA": "MAD",
    "TN": "TND",
    "DZ": "DZD",
    "NG": "NGN",
    "GH": "GHS",
    "KE": "KES",
    "JP": "JPY",
    "SN": "XOF",
    "CI": "XOF",
    "BJ": "XOF",
    "TG": "XOF",
    "ML": "XOF",
    "BF": "XOF",
    "NE": "XOF",
    "CM": "XAF",
    "GA": "XAF",
    "CG": "XAF",
}

FUSEAUX_PAR_DEFAUT_PAR_PAYS: dict[str, str] = {
    "HT": "America/Port-au-Prince",
    "US": "America/New_York",
    "CA": "America/Toronto",
    "DO": "America/Santo_Domingo",
    "FR": "Europe/Paris",
    "BE": "Europe/Brussels",
    "CH": "Europe/Zurich",
    "DE": "Europe/Berlin",
    "ES": "Europe/Madrid",
    "GB": "Europe/London",
    "BR": "America/Sao_Paulo",
    "MX": "America/Mexico_City",
    "CL": "America/Santiago",
    "CO": "America/Bogota",
    "GP": "America/Guadeloupe",
    "MQ": "America/Martinique",
    "GF": "America/Cayenne",
    "SN": "Africa/Dakar",
    "CI": "Africa/Abidjan",
    "CM": "Africa/Douala",
    "MA": "Africa/Casablanca",
    "TN": "Africa/Tunis",
    "DZ": "Africa/Algiers",
    "NG": "Africa/Lagos",
    "GH": "Africa/Accra",
    "KE": "Africa/Nairobi",
    "JP": "Asia/Tokyo",
}

NOMS_PAYS_ISO: dict[str, str] = {
    "HT": "Haïti",
    "US": "United States",
    "CA": "Canada",
    "FR": "France",
    "DO": "República Dominicana",
    "BE": "Belgique",
    "CH": "Suisse",
    "GB": "United Kingdom",
    "DE": "Deutschland",
    "ES": "España",
    "SN": "Sénégal",
    "CI": "Côte d'Ivoire",
    "CM": "Cameroun",
    "MA": "Maroc",
    "TN": "Tunisie",
    "BR": "Brasil",
    "MX": "México",
    "CL": "Chile",
    "CO": "Colombia",
}


def obtenir_pack_pays(code: str | None) -> dict:
    norm = (code or "").strip().upper()
    if norm in PACKS_PAYS:
        return PACKS_PAYS[norm]
    if norm in PAYS_VERS_PACK:
        return PACKS_PAYS[PAYS_VERS_PACK[norm]]
    return PACKS_PAYS["INTL_IFRS"]


def resoudre_pack_pays(country_code_or_name: str | None) -> dict:
    brut = (country_code_or_name or "").strip()
    upper = brut.upper()
    if upper in PACKS_PAYS:
        return PACKS_PAYS[upper]
    if upper in PAYS_VERS_PACK:
        return PACKS_PAYS[PAYS_VERS_PACK[upper]]
    lower = brut.lower()
    if "haïti" in lower or "haiti" in lower:
        return PACKS_PAYS["HT_PCGH"]
    if "france" in lower:
        return PACKS_PAYS["FR_PCG"]
    if "canada" in lower or "québec" in lower or "quebec" in lower:
        return PACKS_PAYS["CA_ASPE"]
    if "états-unis" in lower or "united states" in lower or lower == "usa":
        return PACKS_PAYS["US_GAAP"]
    if "dominic" in lower:
        return PACKS_PAYS["DO_NIIF"]
    if "sénégal" in lower or "senegal" in lower or "ivoire" in lower or "cameroun" in lower:
        return PACKS_PAYS["OHADA_SYSCOHADA"]
    return PACKS_PAYS["INTL_IFRS"]


def resoudre_geo_depuis_requete(request=None) -> dict:
    """Détecte dynamiquement le contexte géo initial à partir des en-têtes proxy, Accept-Language ou réglage serveur."""
    header_country = ""
    accept_lang = ""
    if request is not None:
        for header_name in ("CF-IPCountry", "X-Vercel-IP-Country", "X-Country-Code", "X-AppEngine-Country"):
            val = (request.headers.get(header_name) or "").strip().upper()
            if len(val) == 2 and val.isalpha() and val not in {"XX", "ZZ", "T1"}:
                header_country = val
                break
        accept_lang = (request.headers.get("Accept-Language") or "").strip()

    lang_country = ""
    if not header_country and accept_lang:
        premier = accept_lang.split(",")[0].split(";")[0].strip()
        if "-" in premier:
            part = premier.split("-", 1)[1].strip().upper()
            if len(part) == 2 and part.isalpha():
                lang_country = part

    env_region = (getattr(settings, "DEFAULT_PHONE_REGION", "") or "").strip().upper()
    country_code = header_country or (env_region if len(env_region) == 2 else "") or lang_country or "US"
    pack = resoudre_pack_pays(country_code)

    lang_tag = accept_lang.split(",")[0].split(";")[0].split("-")[0].strip().lower() if accept_lang else ""
    default_lang = lang_tag if lang_tag in {"fr", "en", "ht", "es"} else pack["defaultLanguage"]
    default_currency = DEVISES_PAR_DEFAUT_PAR_PAYS.get(country_code) or pack["primaryCurrency"] or "USD"
    default_timezone = FUSEAUX_PAR_DEFAUT_PAR_PAYS.get(country_code) or pack["defaultTimezone"] or "UTC"
    country_name = NOMS_PAYS_ISO.get(country_code) or pack["countryName"]

    return {
        "countryCode": country_code,
        "countryName": country_name,
        "currency": default_currency,
        "defaultCurrency": default_currency,
        "timezone": default_timezone,
        "defaultTimezone": default_timezone,
        "locale": pack["defaultLocale"],
        "defaultLocale": pack["defaultLocale"],
        "language": default_lang,
        "defaultLanguage": default_lang,
        "dateFormat": pack["dateFormat"],
        "countryPackCode": pack["code"],
        "accountingStandard": pack["accountingStandard"],
        "taxIdLabel": pack["taxIdLabel"],
        "indirectTaxName": pack["indirectTaxName"],
        "taxAuthorityName": pack["taxAuthorityName"],
        "fiscalYearStartMonth": pack["fiscalYearStartMonth"],
    }
