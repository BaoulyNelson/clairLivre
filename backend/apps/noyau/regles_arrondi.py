"""Règle unique d'arrondi monétaire ClairLivre (entiers de centimes, ROUND_HALF_UP).

Toutes les conversions, taxes indirectes (TCA/TVA), remises et rendus de monnaie
utilisent exclusivement l'arithmétique Decimal exacte avec arrondi commercial
ROUND_HALF_UP vers l'unité mineure (centime entier). Aucun flottant n'est autorisé.
"""
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP


def vers_decimal(valeur) -> Decimal:
    """Convertit une entrée numérique/chaîne en Decimal strict sans passer par float."""
    if isinstance(valeur, Decimal):
        return valeur
    if valeur is None or isinstance(valeur, bool):
        raise ValueError("Valeur numérique invalide.")
    try:
        return Decimal(str(valeur).strip())
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"Nombre décimal invalide : {valeur!r}") from exc


def arrondir_centimes(montant_decimal: Decimal) -> int:
    """Arrondit un montant exprimé en centimes vers l'entier le plus proche (ROUND_HALF_UP)."""
    if not isinstance(montant_decimal, Decimal):
        montant_decimal = vers_decimal(montant_decimal)
    return int(montant_decimal.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def calculer_ligne_montant_brut_centimes(quantite, prix_unitaire_centimes: int) -> int:
    """Calcule le montant brut en centimes d'une ligne : quantite * prix_unitaire_centimes."""
    q = vers_decimal(quantite)
    p = int(prix_unitaire_centimes)
    if q < 0 or p < 0:
        raise ValueError("La quantité et le prix unitaire doivent être positifs ou nuls.")
    return arrondir_centimes(q * Decimal(p))


def calculer_remise_centimes(montant_brut_centimes: int, taux_remise_pourcent) -> int:
    """Calcule la remise en centimes avec arrondi ROUND_HALF_UP."""
    brut = int(montant_brut_centimes)
    taux = vers_decimal(taux_remise_pourcent)
    if brut < 0:
        raise ValueError("Le montant brut ne peut pas être négatif.")
    if taux < 0 or taux > 100:
        raise ValueError("Le taux de remise doit être compris entre 0 et 100 %.")
    return arrondir_centimes((Decimal(brut) * taux) / Decimal("100"))


def calculer_taxe_centimes(base_ht_centimes: int, taux_taxe_pourcent) -> int:
    """Calcule la taxe (TCA/TVA) en centimes à partir de la base HT et du taux en %."""
    base = int(base_ht_centimes)
    taux = vers_decimal(taux_taxe_pourcent)
    if base < 0:
        raise ValueError("La base taxable ne peut pas être négative.")
    if taux < 0 or taux > 100:
        raise ValueError("Le taux de taxe doit être compris entre 0 et 100 %.")
    return arrondir_centimes((Decimal(base) * taux) / Decimal("100"))


def convertir_devise_centimes(
    montant_source_centimes: int,
    taux_change,
    decimales_source: int = 2,
    decimales_cible: int = 2,
) -> int:
    """Convertit un montant en centimes source vers la devise cible selon le taux du jour."""
    montant = int(montant_source_centimes)
    taux = vers_decimal(taux_change)
    if taux <= 0:
        raise ValueError("Le taux de change doit être strictement positif.")
    facteur_source = Decimal(10) ** int(decimales_source)
    facteur_cible = Decimal(10) ** int(decimales_cible)
    montant_unite = Decimal(montant) / facteur_source
    return arrondir_centimes(montant_unite * taux * facteur_cible)
