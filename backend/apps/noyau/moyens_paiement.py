"""Catalogue officiel des moyens de paiement ClairLivre (manuels + passerelles en ligne) et conversion serveur."""

from decimal import Decimal, ROUND_HALF_UP
from typing import Any

MOYENS_PAIEMENT: list[dict[str, Any]] = [
    {
        "code": "moncash",
        "name": "Moncash",
        "actionLabel": "Paiement",
        "flowType": "manual_proof",
        "currency": "HTG",
        "ratePerUsd": "133.50",
        "rateDisplay": "1 USD = 133,50 HTG",
        "logoFilename": "moncash.png",
        "logoUrl": "/static/images/moncash.png",
        "accountLabel": "Numéro Moncash",
        "accountValue": "+509 44521822",
        "holderName": "Baouly NELSON",
        "city": "Port-au-Prince",
        "phone": "+509 44521822",
        "email": "",
        "requiresAgentApproval": False,
        "instructions": "Envoyez le montant exact en HTG sur le numéro Moncash +509 44521822 (Titulaire : Baouly NELSON), puis saisissez la référence de transaction reçue par SMS.",
    },
    {
        "code": "natcash_agent",
        "name": "Agent Natcash",
        "actionLabel": "Approbation de l'agent",
        "flowType": "manual_proof",
        "currency": "HTG",
        "ratePerUsd": "135.00",
        "rateDisplay": "1 USD = 135,00 HTG",
        "logoFilename": "natcash.png",
        "logoUrl": "/static/images/natcash.png",
        "accountLabel": "Numéro Natcash",
        "accountValue": "+509 55270304",
        "holderName": "Clavensky JOSEPH",
        "city": "Port-au-Prince",
        "phone": "+509 55270304",
        "email": "",
        "requiresAgentApproval": True,
        "instructions": "Effectuez le transfert Natcash vers le +509 55270304 (Titulaire : Clavensky JOSEPH) et transmettez votre référence pour approbation de l'agent.",
    },
    {
        "code": "sogebank_gds",
        "name": "Sogebank GDS",
        "actionLabel": "Paiement",
        "flowType": "manual_proof",
        "currency": "HTG",
        "ratePerUsd": "133.00",
        "rateDisplay": "1 USD = 133,00 HTG",
        "logoFilename": "sogebank-gds.png",
        "logoUrl": "/static/images/sogebank-gds.png",
        "accountLabel": "Compte Sogebank (HTG)",
        "accountValue": "210-129-05-97",
        "holderName": "Baouly NELSON",
        "city": "Port-au-Prince",
        "phone": "+509 44521822",
        "email": "",
        "requiresAgentApproval": False,
        "instructions": "Effectuez un dépôt ou virement en gourdes (HTG) sur le compte Sogebank 210-129-05-97 (Baouly NELSON, Port-au-Prince), puis indiquez le numéro de bordereau ou de référence.",
    },
    {
        "code": "sogebank_usd",
        "name": "Sogebank US",
        "actionLabel": "Paiement",
        "flowType": "manual_proof",
        "currency": "USD",
        "ratePerUsd": "1.00",
        "rateDisplay": "1 USD = 1,00 USD",
        "logoFilename": "sogebank-usd.png",
        "logoUrl": "/static/images/sogebank-usd.png",
        "accountLabel": "Compte Sogebank (USD)",
        "accountValue": "211-1151-565",
        "holderName": "Baouly NELSON",
        "city": "Port-au-Prince",
        "phone": "+509 44521822",
        "email": "",
        "requiresAgentApproval": False,
        "instructions": "Effectuez un dépôt ou virement en dollars (USD) sur le compte Sogebank 211-1151-565 (Baouly NELSON, Port-au-Prince), puis saisissez votre référence de virement.",
    },
    {
        "code": "unibank_usd",
        "name": "Unibank USD",
        "actionLabel": "Paiement",
        "flowType": "manual_proof",
        "currency": "USD",
        "ratePerUsd": "1.00",
        "rateDisplay": "1 USD = 1,00 USD",
        "logoFilename": "unibank-usd.png",
        "logoUrl": "/static/images/unibank-usd.png",
        "accountLabel": "Compte Unibank (USD)",
        "accountValue": "000-2316-2648-5345",
        "holderName": "Baouly NELSON",
        "city": "Port-au-Prince",
        "phone": "+509 44521822",
        "email": "",
        "requiresAgentApproval": False,
        "instructions": "Effectuez un dépôt ou virement en dollars (USD) sur le compte Unibank 000-2316-2648-5345 (Baouly NELSON, Port-au-Prince), puis saisissez le numéro de référence.",
    },
    {
        "code": "unibank_gds",
        "name": "Unibank GDS",
        "actionLabel": "Paiement",
        "flowType": "manual_proof",
        "currency": "HTG",
        "ratePerUsd": "133.00",
        "rateDisplay": "1 USD = 133,00 HTG",
        "logoFilename": "unibank-gds.png",
        "logoUrl": "/static/images/unibank-gds.png",
        "accountLabel": "Contact confirmation Unibank (HTG)",
        "accountValue": "+509 44521822",
        "holderName": "Baouly NELSON",
        "city": "Port-au-Prince",
        "phone": "+509 44521822",
        "email": "",
        "requiresAgentApproval": False,
        "instructions": "Confirmez les coordonnées du dépôt Unibank HTG auprès de Baouly NELSON au +509 44521822 (Port-au-Prince), puis saisissez votre référence de bordereau.",
    },
    {
        "code": "zelle_usd",
        "name": "ZELLE USD",
        "actionLabel": "Paiement",
        "flowType": "manual_proof",
        "currency": "USD",
        "ratePerUsd": "1.00",
        "rateDisplay": "1 USD = 1,00 USD",
        "logoFilename": "zelle-usd.png",
        "logoUrl": "/static/images/zelle-usd.png",
        "accountLabel": "Adresse courriel Zelle",
        "accountValue": "elconquistadorbaoulyn@gmail.com",
        "holderName": "Baouly",
        "city": "",
        "phone": "",
        "email": "elconquistadorbaoulyn@gmail.com",
        "requiresAgentApproval": False,
        "instructions": "Envoyez le montant exact en USD via Zelle à elconquistadorbaoulyn@gmail.com (Titulaire : Baouly), en indiquant votre référence PAY-... dans le mémo.",
    },
]

MOYENS_PAIEMENT_EN_LIGNE: list[dict[str, Any]] = [
    {
        "code": "carte_en_ligne",
        "name": "Carte bancaire, Apple Pay & Google Pay",
        "actionLabel": "Paiement instantané",
        "flowType": "stripe_element",
        "acceptedBrands": ["visa", "mastercard", "amex", "apple_pay", "google_pay"],
        "currency": "USD",
        "ratePerUsd": "1.00",
        "rateDisplay": "1 USD = 1,00 USD",
        "logoFilename": "carte-en-ligne.svg",
        "logoUrl": "/static/images/carte-en-ligne.svg",
        "accountLabel": "Checkout sécurisé Stripe",
        "accountValue": "Visa · Mastercard · Amex · Apple Pay · Google Pay",
        "holderName": "ClairLivre Billing",
        "city": "",
        "phone": "",
        "email": "",
        "requiresAgentApproval": False,
        "instructions": "Réglez instantanément par Visa, Mastercard, American Express, Apple Pay ou Google Pay via le formulaire chiffré Stripe. Aucun numéro de carte ni CVV ne transite par ClairLivre.",
    },
    {
        "code": "paypal",
        "name": "PayPal",
        "actionLabel": "Paiement instantané",
        "flowType": "paypal_checkout",
        "acceptedBrands": ["paypal"],
        "currency": "USD",
        "ratePerUsd": "1.00",
        "rateDisplay": "1 USD = 1,00 USD",
        "logoFilename": "paypal.svg",
        "logoUrl": "/static/images/paypal.svg",
        "accountLabel": "Portefeuille PayPal",
        "accountValue": "PayPal Checkout (USD)",
        "holderName": "ClairLivre Billing",
        "city": "",
        "phone": "",
        "email": "",
        "requiresAgentApproval": False,
        "instructions": "Autorisez votre paiement en un clic depuis votre compte PayPal en USD. L'abonnement est activé automatiquement dès la confirmation serveur.",
    },
]

TOUS_MOYENS_PAIEMENT: list[dict[str, Any]] = [
    *MOYENS_PAIEMENT_EN_LIGNE,
    *MOYENS_PAIEMENT,
]

MOYENS_PAIEMENT_PAR_CODE: dict[str, dict[str, Any]] = {
    item["code"]: item for item in TOUS_MOYENS_PAIEMENT
}


def obtenir_moyen_paiement(code: str | None) -> dict[str, Any] | None:
    if not code:
        return None
    return MOYENS_PAIEMENT_PAR_CODE.get(str(code).strip().lower())


def obtenir_catalogue_moyens_paiement(inclure_en_ligne: bool = True) -> list[dict[str, Any]]:
    return list(TOUS_MOYENS_PAIEMENT if inclure_en_ligne else MOYENS_PAIEMENT)


def calculer_montant_converti_serveur(
    *, amount_cents: int, base_currency: str, method_code: str
) -> dict[str, Any]:
    """Calcule de façon autoritaire côté serveur le taux et le montant converti."""
    moyen = obtenir_moyen_paiement(method_code)
    if not moyen:
        raise ValueError("Moyen de paiement non reconnu.")

    base = (base_currency or "USD").strip().upper()
    cible = moyen["currency"]
    taux_par_usd = Decimal(moyen["ratePerUsd"])
    montant_base = Decimal(int(amount_cents)) / Decimal("100")

    if base == cible:
        taux_effectif = Decimal("1.00")
        montant_converti = montant_base
    elif base == "USD" and cible == "HTG":
        taux_effectif = taux_par_usd
        montant_converti = montant_base * taux_par_usd
    elif base == "HTG" and cible == "USD":
        taux_ref = Decimal("133.00")
        taux_effectif = (Decimal("1.00") / taux_ref).quantize(
            Decimal("0.000001"), rounding=ROUND_HALF_UP
        )
        montant_converti = montant_base / taux_ref
    elif cible == "HTG":
        taux_effectif = taux_par_usd
        montant_converti = montant_base * taux_par_usd
    else:
        taux_effectif = Decimal("1.00")
        montant_converti = montant_base

    converted_cents = int(
        (montant_converti * Decimal("100")).quantize(
            Decimal("1"), rounding=ROUND_HALF_UP
        )
    )
    return {
        "method": moyen,
        "paymentMethod": moyen["code"],
        "exchangeRateApplied": (
            taux_par_usd if (base == "USD" or cible == "HTG") else taux_effectif
        ),
        "convertedAmountCents": max(0, converted_cents),
        "convertedCurrency": cible,
    }
