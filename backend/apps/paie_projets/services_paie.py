"""Service de calcul de paie multi-pays côté serveur (reproduction fidèle des règles frontend).

AVERTISSEMENT IMPORTANT :
Les taux, plafonds et barèmes ONA / OFATMA / IRI (ainsi que des autres packs pays)
reproduits dans ce module sont purement INDICATIFS et reflètent la configuration initiale
de l'application frontend (`src/configuration/packsPays.ts`). Ils ne constituent en aucun cas
un avis fiscal, social ou juridique et doivent être validés par un comptable agréé.
"""
from decimal import Decimal, ROUND_HALF_UP

_DEVISES_SANS_DECIMALE = {
    "BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW",
    "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF",
}
_DEVISES_TROIS_DECIMALES = {"BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"}

AVERTISSEMENT_REGLES_PAIE = (
    "Règles ONA/OFATMA/IRI et barèmes fiscaux indicatifs uniquement — "
    "ne constitue pas un avis fiscal ou juridique ; à valider avec votre comptable."
)

PACKS_REGLES_PAIE: dict[str, dict] = {
    "HT_PCGH": {
        "primary_currency": "HTG",
        "employee_social_rate_percent": Decimal("6"),
        "employee_social_ceiling_cents": None,
        "employer_pension_rate_percent": Decimal("6"),
        "employer_health_accident_rate_percent": Decimal("2"),
        "annual_allowance_cents": 0,
        "income_tax_brackets": [
            (0, 60_000, Decimal("0")),
            (60_000, 240_000, Decimal("10")),
            (240_000, 480_000, Decimal("15")),
            (480_000, 1_000_000, Decimal("25")),
            (1_000_000, None, Decimal("30")),
        ],
    },
    "FR_PCG": {
        "primary_currency": "EUR",
        "employee_social_rate_percent": Decimal("21"),
        "employee_social_ceiling_cents": None,
        "employer_pension_rate_percent": Decimal("28"),
        "employer_health_accident_rate_percent": Decimal("4"),
        "annual_allowance_cents": 0,
        "income_tax_brackets": [
            (0, 11_294, Decimal("0")),
            (11_294, 28_797, Decimal("11")),
            (28_797, 82_341, Decimal("30")),
            (82_341, None, Decimal("41")),
        ],
    },
    "OHADA_SYSCOHADA": {
        "primary_currency": "XOF",
        "employee_social_rate_percent": Decimal("5.6"),
        "employee_social_ceiling_cents": None,
        "employer_pension_rate_percent": Decimal("8.4"),
        "employer_health_accident_rate_percent": Decimal("7"),
        "annual_allowance_cents": 0,
        "income_tax_brackets": [
            (0, 630_000, Decimal("0")),
            (630_000, 1_500_000, Decimal("20")),
            (1_500_000, 4_000_000, Decimal("30")),
            (4_000_000, None, Decimal("35")),
        ],
    },
    "US_GAAP": {
        "primary_currency": "USD",
        "employee_social_rate_percent": Decimal("7.65"),
        "employee_social_ceiling_cents": None,
        "employer_pension_rate_percent": Decimal("7.65"),
        "employer_health_accident_rate_percent": Decimal("2"),
        "annual_allowance_cents": 0,
        "income_tax_brackets": [
            (0, 11_600, Decimal("10")),
            (11_600, 47_150, Decimal("12")),
            (47_150, 100_525, Decimal("22")),
            (100_525, None, Decimal("24")),
        ],
    },
    "CA_ASPE": {
        "primary_currency": "CAD",
        "employee_social_rate_percent": Decimal("7.5"),
        "employee_social_ceiling_cents": None,
        "employer_pension_rate_percent": Decimal("6.4"),
        "employer_health_accident_rate_percent": Decimal("3.5"),
        "annual_allowance_cents": 0,
        "income_tax_brackets": [
            (0, 15_705, Decimal("0")),
            (15_705, 55_867, Decimal("15")),
            (55_867, 111_733, Decimal("20.5")),
            (111_733, None, Decimal("26")),
        ],
    },
    "DO_NIIF": {
        "primary_currency": "DOP",
        "employee_social_rate_percent": Decimal("5.91"),
        "employee_social_ceiling_cents": None,
        "employer_pension_rate_percent": Decimal("14.19"),
        "employer_health_accident_rate_percent": Decimal("2.2"),
        "annual_allowance_cents": 0,
        "income_tax_brackets": [
            (0, 416_220, Decimal("0")),
            (416_220, 624_329, Decimal("15")),
            (624_329, 867_123, Decimal("20")),
            (867_123, None, Decimal("25")),
        ],
    },
    "INTL_IFRS": {
        "primary_currency": "USD",
        "employee_social_rate_percent": Decimal("5"),
        "employee_social_ceiling_cents": None,
        "employer_pension_rate_percent": Decimal("8"),
        "employer_health_accident_rate_percent": Decimal("2"),
        "annual_allowance_cents": 0,
        "income_tax_brackets": [
            (0, 12_000, Decimal("0")),
            (12_000, 50_000, Decimal("15")),
            (50_000, None, Decimal("25")),
        ],
    },
}


def obtenir_decimales_devise_paie(devise: str | None) -> int:
    try:
        from apps.noyau.devises import obtenir_decimales_devise
        return obtenir_decimales_devise(devise)
    except ImportError:
        norm = (devise or "USD").strip().upper()
        if norm in _DEVISES_SANS_DECIMALE:
            return 0
        if norm in _DEVISES_TROIS_DECIMALES:
            return 3
        return 2


def obtenir_regles_paie_pack(pack_code: str | None) -> tuple[str, dict]:
    norm = (pack_code or "HT_PCGH").strip().upper()
    if norm in PACKS_REGLES_PAIE:
        return norm, PACKS_REGLES_PAIE[norm]
    return "INTL_IFRS", PACKS_REGLES_PAIE["INTL_IFRS"]


def arrondir_half_up_entier(valeur: Decimal) -> int:
    return int(valeur.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def pourcentage_de_centimes(centimes: int, pourcent: Decimal) -> int:
    return arrondir_half_up_entier((Decimal(centimes) * pourcent) / Decimal("100"))


def calculer_impot_revenu_mensuel_selon_pack(
    imposable_mensuel_centimes: int,
    pack_code: str = "HT_PCGH",
    devise: str | None = None,
) -> int:
    """Calcule l'impôt sur le revenu salarial mensuel progressif indicatif selon le pack pays."""
    if imposable_mensuel_centimes <= 0:
        return 0
    _code, regles = obtenir_regles_paie_pack(pack_code)
    dev = devise or regles["primary_currency"]
    decimales = obtenir_decimales_devise_paie(dev)
    facteur = Decimal(10) ** decimales

    abattement = int(regles.get("annual_allowance_cents") or 0)
    annuel_centimes = max(0, imposable_mensuel_centimes * 12 - abattement)
    annuel = Decimal(annuel_centimes) / facteur

    impot_annuel = Decimal("0")
    for min_a, max_a, rate_percent in regles["income_tax_brackets"]:
        min_dec = Decimal(str(min_a))
        if annuel <= min_dec:
            break
        plafond = annuel if max_a is None else min(annuel, Decimal(str(max_a)))
        part_imposable = max(Decimal("0"), plafond - min_dec)
        impot_annuel += part_imposable * (rate_percent / Decimal("100"))

    return arrondir_half_up_entier((impot_annuel * facteur) / Decimal("12"))


def calculer_montants_bulletin_paie(
    *,
    base_salary_cents: int,
    overtime_cents: int = 0,
    bonus_cents: int = 0,
    allowance_cents: int = 0,
    other_deductions_cents: int = 0,
    country_pack_code: str = "HT_PCGH",
    base_currency: str | None = None,
) -> dict:
    """Recalcule intégralement un bulletin de paie côté serveur (indicatif ONA/OFATMA/IRI ou pack pays)."""
    valeurs = {
        "base_salary_cents": base_salary_cents,
        "overtime_cents": overtime_cents,
        "bonus_cents": bonus_cents,
        "allowance_cents": allowance_cents,
        "other_deductions_cents": other_deductions_cents,
    }
    for nom, val in valeurs.items():
        if val is None or int(val) < 0:
            raise ValueError(f"Le champ {nom} ne peut pas être négatif.")

    base = int(base_salary_cents)
    heures_sup = int(overtime_cents)
    primes = int(bonus_cents)
    indemnite = int(allowance_cents)
    autres_retenues = int(other_deductions_cents)

    code, regles = obtenir_regles_paie_pack(country_pack_code)
    dev = base_currency or regles["primary_currency"]

    gross_salary_cents = base + heures_sup + primes + indemnite
    plafond = regles.get("employee_social_ceiling_cents")
    assiette_sociale = min(base, plafond) if plafond is not None else base

    ona_employee_cents = pourcentage_de_centimes(assiette_sociale, regles["employee_social_rate_percent"])
    iri_tax_cents = calculer_impot_revenu_mensuel_selon_pack(
        max(0, gross_salary_cents - ona_employee_cents),
        pack_code=code,
        devise=dev,
    )
    net_payable_cents = gross_salary_cents - ona_employee_cents - iri_tax_cents - autres_retenues
    if net_payable_cents < 0:
        raise ValueError("Les retenues dépassent le salaire brut (net à payer négatif).")

    ona_employer_cents = pourcentage_de_centimes(assiette_sociale, regles["employer_pension_rate_percent"])
    ofatma_employer_cents = pourcentage_de_centimes(base, regles["employer_health_accident_rate_percent"])
    total_employer_cost_cents = gross_salary_cents + ona_employer_cents + ofatma_employer_cents

    return {
        "base_salary_cents": base,
        "overtime_cents": heures_sup,
        "bonus_cents": primes,
        "allowance_cents": indemnite,
        "gross_salary_cents": gross_salary_cents,
        "ona_employee_cents": ona_employee_cents,
        "iri_tax_cents": iri_tax_cents,
        "other_deductions_cents": autres_retenues,
        "net_payable_cents": net_payable_cents,
        "ona_employer_cents": ona_employer_cents,
        "ofatma_employer_cents": ofatma_employer_cents,
        "total_employer_cost_cents": total_employer_cost_cents,
        "tax_disclaimer": AVERTISSEMENT_REGLES_PAIE,
    }
