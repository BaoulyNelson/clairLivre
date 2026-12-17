"""Services métier partagés des ventes et de la facturation (numérotation sans collision, calculs Decimal)."""
import re
from decimal import Decimal, ROUND_HALF_UP
from typing import Iterable

from apps.noyau.models import TauxTaxe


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


def construire_projection_document_vente(document) -> dict:
    """Construit la représentation camelCase d'un document pour l'espace frontend."""
    lignes = list(document.lines.all())
    taux_taxes = {
        str(taux.id): taux.code
        for taux in TauxTaxe.objects.filter(
            entreprise_id=document.entreprise_id,
            id__in=[ligne.tax_rate_id for ligne in lignes if ligne.tax_rate_id],
        )
    }
    variant_map = (
        document.custom_fields.get("variantByLineId")
        if isinstance(document.custom_fields, dict) and isinstance(document.custom_fields.get("variantByLineId"), dict)
        else {}
    )
    batch_map = (
        document.custom_fields.get("batchByLineId")
        if isinstance(document.custom_fields, dict) and isinstance(document.custom_fields.get("batchByLineId"), dict)
        else {}
    )
    serials_map = (
        document.custom_fields.get("serialsByLineId")
        if isinstance(document.custom_fields, dict) and isinstance(document.custom_fields.get("serialsByLineId"), dict)
        else {}
    )
    return {
        "id": str(document.id),
        "type": document.type,
        "number": document.number,
        "customerId": str(document.customer_id),
        "date": document.date.isoformat(),
        "dueDate": document.due_date.isoformat(),
        "currency": document.currency,
        "exchangeRate": float(document.exchange_rate),
        "lines": [
            {
                "id": str(ligne.id),
                "productId": str(ligne.product_id) if ligne.product_id else None,
                **(
                    {
                        "variantId": variant_map[str(ligne.id)].get("variantId"),
                        "variantLabel": variant_map[str(ligne.id)].get("variantLabel"),
                    }
                    if isinstance(variant_map.get(str(ligne.id)), dict)
                    else {}
                ),
                **(
                    {"batchNumber": str(batch_map[str(ligne.id)].get("batchNumber"))}
                    if isinstance(batch_map.get(str(ligne.id)), dict) and batch_map[str(ligne.id)].get("batchNumber")
                    else (
                        {"batchNumber": str(batch_map[str(ligne.id)][0].get("batchNumber"))}
                        if isinstance(batch_map.get(str(ligne.id)), list)
                        and len(batch_map.get(str(ligne.id))) > 0
                        and isinstance(batch_map[str(ligne.id)][0], dict)
                        and batch_map[str(ligne.id)][0].get("batchNumber")
                        else {}
                    )
                ),
                **(
                    {"serialNumbers": list(serials_map[str(ligne.id)])}
                    if isinstance(serials_map.get(str(ligne.id)), list) and serials_map.get(str(ligne.id))
                    else {}
                ),
                "description": ligne.description,
                "quantity": float(ligne.quantity),
                "unitPriceCents": ligne.unit_price_cents,
                "discountPercent": float(ligne.discount_percent),
                "taxRateId": str(ligne.tax_rate_id) if ligne.tax_rate_id else "",
                "taxRateCode": taux_taxes.get(str(ligne.tax_rate_id), ""),
                "accountId": str(ligne.account_id) if ligne.account_id else "",
                "costCenterId": str(ligne.cost_center_id) if ligne.cost_center_id else None,
                "locationId": str(ligne.location_id) if ligne.location_id else None,
                "projectId": str(ligne.project_id) if ligne.project_id else None,
                "billableCustomerId": str(ligne.billable_customer_id) if ligne.billable_customer_id else None,
                "subtotalCents": ligne.subtotal_cents,
                "taxCents": ligne.tax_cents,
                "totalCents": ligne.total_cents,
            }
            for ligne in lignes
        ],
        "shippingCents": document.shipping_cents,
        "depositAppliedCents": document.deposit_applied_cents,
        "subtotalCents": document.subtotal_cents,
        "discountTotalCents": document.discount_total_cents,
        "taxTotalCents": document.tax_total_cents,
        "withholdingCents": document.withholding_cents,
        "totalCents": document.total_cents,
        "paidCents": document.paid_cents,
        "status": document.status,
        "notes": document.notes,
        "legalMentions": document.legal_mentions,
        "templateStyle": document.template_style,
        "locationId": str(document.location_id) if document.location_id else None,
        "costCenterId": str(document.cost_center_id) if document.cost_center_id else None,
        "customFields": document.custom_fields or {},
        "isRecurring": document.is_recurring,
        "recurringInterval": document.recurring_interval or None,
        "nextRecurringDate": document.next_recurring_date.isoformat() if document.next_recurring_date else None,
        "convertedFromId": str(document.converted_from_id) if document.converted_from_id else None,
        "shareToken": str(document.share_token),
        "sentAt": document.sent_at.isoformat() if document.sent_at else None,
        "viewedAt": document.viewed_at.isoformat() if document.viewed_at else None,
        "journalEntryId": str(document.journal_entry_id) if document.journal_entry_id else None,
        "createdAt": document.created_at.isoformat(),
    }
