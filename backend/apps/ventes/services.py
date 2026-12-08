"""Services métier partagés des ventes et de la facturation (numérotation sans collision, calculs Decimal)."""
import re
from decimal import Decimal, ROUND_HALF_UP
from typing import Iterable


def selectionner_prochain_numero_libre(prefixe: str, annee: int, numeros_existants: Iterable[str]) -> str:
    """Calcule le prochain numéro de document libre sans dépendre de count() + 1."""
    pref = (prefixe or "FAC").strip() or "FAC"
    motif = re.compile(rf"^{re.escape(pref)}-{annee}-(\d+)$")
    existants = set()
    max_seq = 0
    for num in numeros_existants:
        if not num:
            continue
        existants.add(num)
        corresp = motif.match(num)
        if corresp:
            val = int(corresp.group(1))
            if val > max_seq:
                max_seq = val

    suivant = max_seq + 1
    while True:
        candidat = f"{pref}-{annee}-{suivant:04d}"
        if candidat not in existants:
            return candidat
        suivant += 1


def calculer_montant_temps_decimal(hours, hourly_rate_cents: int) -> int:
    """Calcule les centimes d'une saisie d'heures en arithmétique Decimal exacte (ROUND_HALF_UP)."""
    heures_dec = Decimal(str(hours))
    taux_dec = Decimal(str(hourly_rate_cents))
    if heures_dec <= 0:
        raise ValueError("Le nombre d'heures facturable doit être strictement positif.")
    if taux_dec < 0:
        raise ValueError("Le taux horaire ne peut pas être négatif.")
    return int((heures_dec * taux_dec).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def generer_prochain_numero_document_vente(entreprise, prefixe: str | None = None, annee: int | None = None) -> str:
    """Alloue un numéro strictement croissant sous verrou transactionnel."""
    from django.utils import timezone
    from django.db import IntegrityError, transaction
    from apps.ventes.models import DocumentVente, SequenceDocument

    pref = (prefixe or entreprise.invoice_prefix or "FAC").strip() or "FAC"
    an = annee or timezone.localdate().year
    motif_prefixe = f"{pref}-{an}-"
    with transaction.atomic():
        sequence = (
            SequenceDocument.objects.select_for_update()
            .filter(entreprise=entreprise, prefix=pref, year=an)
            .first()
        )
        if sequence is None:
            try:
                sequence = SequenceDocument.objects.create(
                    entreprise=entreprise,
                    prefix=pref,
                    year=an,
                    last_sequence=0,
                )
                sequence = SequenceDocument.objects.select_for_update().get(pk=sequence.pk)
            except IntegrityError:
                sequence = (
                    SequenceDocument.objects.select_for_update()
                    .filter(entreprise=entreprise, prefix=pref, year=an)
                    .get()
                )

            if sequence.last_sequence == 0:
                numeros = (
                    DocumentVente.objects.filter(
                        entreprise=entreprise,
                        number__startswith=motif_prefixe,
                    )
                    .values_list("number", flat=True)
                )
                maximum = 0
                for numero in numeros:
                    suffixe = str(numero).removeprefix(motif_prefixe)
                    try:
                        maximum = max(maximum, int(suffixe))
                    except (TypeError, ValueError):
                        continue
                sequence.last_sequence = maximum
                sequence.save(update_fields=["last_sequence"])

        sequence.last_sequence += 1
        number = f"{pref}-{an}-{sequence.last_sequence:04d}"
        while DocumentVente.objects.filter(
            entreprise=entreprise,
            number=number,
        ).exists():
            sequence.last_sequence += 1
            number = f"{pref}-{an}-{sequence.last_sequence:04d}"
        sequence.save(update_fields=["last_sequence"])
        return number
