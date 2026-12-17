"""Shared server-side arithmetic checks for sales and purchase document lines."""
from decimal import Decimal, ROUND_HALF_UP

from django.utils.dateparse import parse_date
from rest_framework.exceptions import ValidationError

from apps.noyau.models import PeriodeFiscale


def _centimes_arrondis(value: Decimal) -> int:
    return int(value.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def valider_totaux_document(
    lignes,
    taux_taxes,
    *,
    sous_total_document: int,
    total_taxes_document: int,
    retenues_document: int,
    total_document: int,
    remise_document: int | None = None,
    frais_livraison: int = 0,
) -> None:
    sous_total_calcule = 0
    remise_calculee = 0
    taxes_calculees = 0
    retenues_calculees = 0
    total_calcule = 0

    for index, ligne in enumerate(lignes, start=1):
        quantite = Decimal(ligne.get("quantity", 1))
        prix_unitaire = int(ligne.get("unit_price_cents", 0) or 0)
        remise = Decimal(ligne.get("discount_percent", 0) or 0)
        brut = _centimes_arrondis(Decimal(prix_unitaire) * quantite)
        montant_remise = _centimes_arrondis(Decimal(brut) * remise / Decimal(100))
        sous_total = brut - montant_remise
        remise_calculee += montant_remise

        taux_id = ligne.get("tax_rate_id")
        taux = taux_taxes.get(str(taux_id)) if taux_id else None
        montant_taxe = (
            _centimes_arrondis(Decimal(sous_total) * taux.rate_percent / Decimal(100))
            if taux and not taux.is_withholding
            else 0
        )
        montant_retenue = (
            _centimes_arrondis(Decimal(sous_total) * taux.rate_percent / Decimal(100))
            if taux and taux.is_withholding
            else 0
        )
        montant_total = sous_total + montant_taxe

        montants_attendus = {
            "subtotal_cents": sous_total,
            "tax_cents": montant_taxe,
            "total_cents": montant_total,
        }
        for champ, attendu in montants_attendus.items():
            if int(ligne.get(champ, 0) or 0) != attendu:
                raise ValidationError(
                    {"lines": f"Ligne {index} : {champ} ne correspond pas au calcul serveur ({attendu} centimes)."}
                )

        sous_total_calcule += sous_total
        taxes_calculees += montant_taxe
        retenues_calculees += montant_retenue
        total_calcule += montant_total

    totaux_attendus = {
        "subtotal_cents": sous_total_calcule,
        "tax_total_cents": taxes_calculees,
        "withholding_cents": retenues_calculees,
        "total_cents": total_calcule + int(frais_livraison or 0),
    }
    if remise_document is not None:
        totaux_attendus["discount_total_cents"] = remise_calculee
    totaux_fournis = {
        "subtotal_cents": sous_total_document,
        "tax_total_cents": total_taxes_document,
        "withholding_cents": retenues_document,
        "total_cents": total_document,
    }
    if remise_document is not None:
        totaux_fournis["discount_total_cents"] = remise_document
    for champ, attendu in totaux_attendus.items():
        if int(totaux_fournis[champ] or 0) != attendu:
            raise ValidationError(
                {champ: f"Le montant du document ne correspond pas aux lignes ({attendu} centimes attendus)."}
            )


def valider_date_document_hors_periode_verrouillee(entreprise, date_document) -> None:
    if isinstance(date_document, str):
        date_document = parse_date(date_document)
    if date_document is None:
        raise ValidationError({"date": "La date du document est invalide."})
    if PeriodeFiscale.objects.filter(
        entreprise=entreprise,
        start_date__lte=date_document,
        end_date__gte=date_document,
        is_locked=True,
    ).exists():
        raise ValidationError({"date": "Impossible d'enregistrer un document dans une période verrouillée."})
