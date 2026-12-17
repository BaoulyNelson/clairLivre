from collections import Counter
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from django.conf import settings
from rest_framework.exceptions import ValidationError

from .models import PeriodeFiscale


def _date_iso(value, label):
    if not isinstance(value, str):
        raise ValidationError(f"{label} : date manquante ou invalide.")
    try:
        parsed = date.fromisoformat(value)
    except ValueError as exc:
        raise ValidationError(f"{label} : date invalide.") from exc
    if parsed.isoformat() != value:
        raise ValidationError(f"{label} : date invalide.")
    return parsed


def _verifier_date_periode(date_value, periods, label):
    date_operation = _date_iso(date_value, label)
    if not isinstance(periods, list) or not periods:
        raise ValidationError(f"{label} : aucune période fiscale n'est configurée.")

    periods_matching = []
    for period in periods:
        if not isinstance(period, dict):
            continue
        start = _date_iso(period.get("startDate"), "Période fiscale")
        end = _date_iso(period.get("endDate"), "Période fiscale")
        if start <= date_operation <= end:
            periods_matching.append(period)

    if not periods_matching:
        raise ValidationError(f"{label} : la date est hors des périodes fiscales configurées.")
    if any(period.get("isLocked") is True for period in periods_matching):
        raise ValidationError(f"{label} : la période fiscale est verrouillée.")


def valider_date_periode_fiscale(entreprise, date_operation, label):
    periods = list(PeriodeFiscale.objects.filter(entreprise=entreprise))
    if not periods:
        raise ValidationError(f"{label} : aucune période fiscale n'est configurée.")
    periods_matching = [
        period
        for period in periods
        if period.start_date <= date_operation <= period.end_date
    ]
    if not periods_matching:
        raise ValidationError(f"{label} : la date est hors des périodes fiscales configurées.")
    if any(period.is_locked for period in periods_matching):
        raise ValidationError(f"{label} : la période fiscale est verrouillée.")


def valider_date_apres_document(date_operation, date_document, label):
    if date_operation < date_document:
        raise ValidationError(f"{label} ne peut pas être daté avant le document lié.")


def _records(value, label):
    if value is None:
        return []
    if not isinstance(value, list) or any(not isinstance(record, dict) for record in value):
        raise ValidationError(f"{label} : liste invalide.")
    return value


def _changed_records(previous, current, field):
    previous_by_id = {
        record.get("id"): record
        for record in _records(previous.get(field), field)
        if record.get("id") is not None
    }
    return [
        record
        for record in _records(current.get(field), field)
        if record.get("id") is None or previous_by_id.get(record.get("id")) != record
    ]


def _records_by_id(value, label):
    return {
        record.get("id"): record
        for record in _records(value, label)
        if record.get("id") is not None
    }


def _identique_sauf(record, candidate, fields):
    return (
        {key: value for key, value in record.items() if key not in fields}
        == {key: value for key, value in candidate.items() if key not in fields}
    )


def _document_verrouille(document, ach):
    statuts_verrouilles = (
        {"approuvée", "partiellement_payée", "payée", "en_retard", "annulée"}
        if ach
        else {"envoyée", "vue", "partiellement_payée", "payée", "en_retard", "annulée"}
    )
    types_concernes = (
        {"facture_fournisseur", "depense", "avoir_fournisseur"}
        if ach
        else {"facture", "note_credit", "recu_vente"}
    )
    montant_paye = document.get("paidCents", document.get("paid_cents", 0))
    return document.get("type") in types_concernes and (
        document.get("journalEntryId")
        or document.get("journal_entry_id")
        or (
            isinstance(montant_paye, int)
            and not isinstance(montant_paye, bool)
            and montant_paye > 0
        )
        or document.get("status") in statuts_verrouilles
    )


def _montant_paye(document):
    value = document.get("paidCents", document.get("paid_cents", 0))
    return value if isinstance(value, int) and not isinstance(value, bool) else 0


def _paiements_nouveaux_couvrent(
    ancien_workspace, nouveau_workspace, collection_paiements, document_id, delta
):
    anciens = _records_by_id(ancien_workspace.get(collection_paiements), collection_paiements)
    paiements_nouveaux = [
        paiement
        for paiement in _records(nouveau_workspace.get(collection_paiements), collection_paiements)
        if paiement.get("id") not in anciens and paiement.get("journalEntryId")
    ]
    montant_alloue = 0
    for paiement in paiements_nouveaux:
        for allocation in paiement.get("allocations") or []:
            if not isinstance(allocation, dict):
                continue
            if allocation.get("documentId") != document_id and allocation.get("document_id") != document_id:
                continue
            montant = allocation.get("amountCents", allocation.get("amount_cents", 0))
            if isinstance(montant, int) and not isinstance(montant, bool) and montant > 0:
                montant_alloue += montant
    return montant_alloue == delta


def _avoir_nouveau_couvre(ancien_workspace, nouveau_workspace, document_id, delta):
    anciens = _records_by_id(ancien_workspace.get("salesDocuments"), "Documents de vente")
    for document in _records(nouveau_workspace.get("salesDocuments"), "Documents de vente"):
        if document.get("id") == document_id or document.get("type") != "note_credit":
            continue
        ancien = anciens.get(document.get("id"))
        if ancien is None:
            continue
        if _montant_paye(document) - _montant_paye(ancien) == delta:
            return True
    return False


def _lignes_ecriture_inversee(ancienne, candidate):
    def signature(ligne, inverser=False):
        debit = ligne.get("debitCents", ligne.get("debit_cents", 0))
        credit = ligne.get("creditCents", ligne.get("credit_cents", 0))
        return (
            ligne.get("accountId", ligne.get("account_id", ligne.get("accountCode", ligne.get("account_code")))),
            credit if inverser else debit,
            debit if inverser else credit,
            ligne.get("currency"),
            ligne.get("costCenterId", ligne.get("cost_center_id")),
            ligne.get("locationId", ligne.get("location_id")),
            ligne.get("projectId", ligne.get("project_id")),
        )

    anciennes_lignes = ancienne.get("lines") or []
    nouvelles_lignes = candidate.get("lines") or []
    if not isinstance(anciennes_lignes, list) or not isinstance(nouvelles_lignes, list):
        return False
    try:
        return Counter(signature(ligne) for ligne in anciennes_lignes) == Counter(
            signature(ligne, inverser=True) for ligne in nouvelles_lignes
        )
    except (AttributeError, TypeError):
        return False


def _est_extourne_autorisee(ancienne, candidate, entries):
    if ancienne.get("status") != "validée" or candidate.get("status") != "extournée":
        return False
    if not _identique_sauf(ancienne, candidate, {"status", "reversedById", "reversed_by_id"}):
        return False
    reversed_by_id = candidate.get("reversedById", candidate.get("reversed_by_id"))
    reversal = entries.get(reversed_by_id)
    return bool(
        reversal
        and reversal.get("reversesEntryId", reversal.get("reverses_entry_id")) == ancienne.get("id")
        and reversal.get("sourceType", reversal.get("source_type")) == "extourne"
        and _lignes_ecriture_inversee(ancienne, reversal)
    )


def _est_annulation_document_autorisee(ancienne, candidate, company):
    if candidate.get("status") != "annulée" or ancienne.get("status") == "annulée":
        return False
    journal_id = ancienne.get("journalEntryId", ancienne.get("journal_entry_id"))
    entries = _records_by_id(company.get("journalEntries"), "Écritures comptables")
    if _identique_sauf(ancienne, candidate, {"status"}):
        original = entries.get(journal_id)
        reversal_id = original.get("reversedById", original.get("reversed_by_id")) if original else None
        reversal = entries.get(reversal_id)
        return bool(
            original
            and original.get("status") == "extournée"
            and reversal
            and reversal.get("reversesEntryId", reversal.get("reverses_entry_id")) == journal_id
        )
    if _identique_sauf(ancienne, candidate, {"status", "notes"}):
        return any(
            entry.get("sourceId", entry.get("source_id")) == ancienne.get("id")
            and "créance irrécouvrable" in str(entry.get("memo", "")).lower()
            for entry in _records(company.get("journalEntries"), "Écritures comptables")
        )
    return False


def _autoriser_mise_a_jour_document_verrouille(
    ancienne, candidate, ancien_workspace, nouveau_workspace, collection_paiements, ach, company
):
    if _identique_sauf(ancienne, candidate, {"paidCents", "paid_cents", "status"}):
        delta_paye = _montant_paye(candidate) - _montant_paye(ancienne)
        if delta_paye > 0:
            paiements_couvrent = _paiements_nouveaux_couvrent(
                ancien_workspace,
                nouveau_workspace,
                collection_paiements,
                ancienne.get("id"),
                delta_paye,
            )
            avoir_couvre = (
                not ach
                and _avoir_nouveau_couvre(
                    ancien_workspace, nouveau_workspace, ancienne.get("id"), delta_paye
                )
            )
            return (
                candidate.get("status") in {"partiellement_payée", "payée"}
                and (paiements_couvrent or avoir_couvre)
            )
        if delta_paye == 0:
            if candidate.get("status") == "en_retard":
                return True
            if (
                ach
                and ancienne.get("status") == "à_approuver"
                and candidate.get("status") == "approuvée"
            ):
                return True
    return not ach and _est_annulation_document_autorisee(ancienne, candidate, company)


def _valider_collection_immutable(
    ancien_workspace,
    nouveau_workspace,
    collection,
    label,
    est_verrouille,
    transition_autorisee=None,
):
    anciennes = _records_by_id(ancien_workspace.get(collection), label)
    nouvelles = _records_by_id(nouveau_workspace.get(collection), label)
    for record_id, ancienne in anciennes.items():
        if not est_verrouille(ancienne):
            continue
        candidate = nouvelles.get(record_id)
        if candidate is None:
            raise ValidationError(
                f"{label} verrouillé : suppression interdite; utilisez un avoir ou une contre-passation."
            )
        if candidate == ancienne:
            continue
        if transition_autorisee and transition_autorisee(ancienne, candidate):
            continue
        raise ValidationError(
            f"{label} verrouillé : modification directe interdite; utilisez un avoir ou une contre-passation."
        )


def _valider_immutabilite_entreprise(nouveau, ancien):
    for collection, label, est_achat in (
        ("salesDocuments", "Document de vente", False),
        ("purchaseDocuments", "Document d'achat", True),
    ):
        _valider_collection_immutable(
            ancien,
            nouveau,
            collection,
            label,
            lambda record: _document_verrouille(record, est_achat),
            lambda ancienne, candidate: _autoriser_mise_a_jour_document_verrouille(
                ancienne,
                candidate,
                ancien,
                nouveau,
                "vendorPayments" if est_achat else "customerPayments",
                est_achat,
                nouveau,
            ),
        )

    for collection, label in (
        ("customerPayments", "Encaissement client"),
        ("vendorPayments", "Paiement fournisseur"),
    ):
        _valider_collection_immutable(
            ancien,
            nouveau,
            collection,
            label,
            lambda record: bool(record.get("journalEntryId") or record.get("journal_entry_id")),
        )

    ancienne_ecritures = _records_by_id(ancien.get("journalEntries"), "Écritures comptables")
    nouvelles_ecritures = _records_by_id(nouveau.get("journalEntries"), "Écritures comptables")
    for entry_id, ancienne in ancienne_ecritures.items():
        candidate = nouvelles_ecritures.get(entry_id)
        if candidate is None:
            raise ValidationError(
                "Écriture comptable validée : suppression interdite; créez une contre-passation."
            )
        if candidate == ancienne:
            continue
        if _est_extourne_autorisee(ancienne, candidate, nouvelles_ecritures):
            continue
        raise ValidationError(
            "Écriture comptable validée : modification directe interdite; créez une contre-passation."
        )


def _valider_approbations_achats(nouveau, ancien, role):
    roles_autorises = {"Propriétaire", "Administrateur", "Comptable", "Superutilisateur plateforme"}
    role_autorise = role in roles_autorises
    settings_nouveau = nouveau.get("settings") or {}
    settings_ancien = ancien.get("settings") or {}
    if not isinstance(settings_nouveau, dict) or not isinstance(settings_ancien, dict):
        raise ValidationError("Paramètres d'entreprise invalides.")

    seuil_ancien = settings_ancien.get("expenseApprovalThresholdCents", 0)
    if isinstance(seuil_ancien, bool) or not isinstance(seuil_ancien, int) or seuil_ancien < 0:
        seuil_ancien = 0
    seuil_nouveau = settings_nouveau.get("expenseApprovalThresholdCents", seuil_ancien)
    if isinstance(seuil_nouveau, bool) or not isinstance(seuil_nouveau, int) or seuil_nouveau < 0:
        raise ValidationError("Le seuil d'approbation des dépenses est invalide.")
    if not role_autorise and settings_ancien and seuil_nouveau != seuil_ancien:
        raise ValidationError("Seuls les rôles autorisés peuvent modifier le seuil d'approbation.")

    anciennes_depenses = _records_by_id(ancien.get("purchaseDocuments"), "Documents d'achat")
    for depense in _changed_records(ancien, nouveau, "purchaseDocuments"):
        ancienne = anciennes_depenses.get(depense.get("id"))
        statut = depense.get("status")
        montant_paye = _montant_paye(depense)
        journal_id = depense.get("journalEntryId", depense.get("journal_entry_id"))
        if statut == "à_approuver" and (montant_paye > 0 or journal_id):
            raise ValidationError("Un document d'achat en attente d'approbation ne peut pas être payé.")

        if (
            ancienne
            and ancienne.get("status") == "à_approuver"
            and statut in {"approuvée", "partiellement_payée", "payée", "en_retard"}
            and not role_autorise
        ):
            raise ValidationError("Votre rôle ne permet pas d'approuver ce document d'achat.")

        if role_autorise:
            continue

        montant = depense.get("totalCents", depense.get("total_cents"))
        taux = depense.get("exchangeRate", depense.get("exchange_rate", 1))
        if isinstance(montant, bool) or not isinstance(montant, int) or montant < 0:
            raise ValidationError("Le montant de la dépense est invalide.")
        try:
            taux_decimal = Decimal(str(taux))
        except (InvalidOperation, ValueError):
            raise ValidationError("Le taux de change de la dépense est invalide.")
        if not taux_decimal.is_finite() or taux_decimal <= 0:
            raise ValidationError("Le taux de change de la dépense est invalide.")
        montant_base = int(
            (Decimal(montant) * taux_decimal).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
        )
        if montant_base > seuil_ancien and statut != "à_approuver":
            raise ValidationError("Ce document d'achat dépasse le seuil et doit être approuvé.")


def _valider_equilibre_ecriture(ecriture):
    lignes = ecriture.get("lines")
    if not isinstance(lignes, list):
        raise ValidationError("Écriture comptable invalide : lignes manquantes.")

    debit_total = 0
    credit_total = 0
    lignes_actives = 0
    for ligne in lignes:
        if not isinstance(ligne, dict):
            raise ValidationError("Écriture comptable invalide : ligne incorrecte.")
        debit = ligne.get("debitCents", ligne.get("debit_cents", 0))
        credit = ligne.get("creditCents", ligne.get("credit_cents", 0))
        if (
            isinstance(debit, bool)
            or not isinstance(debit, int)
            or debit < 0
            or isinstance(credit, bool)
            or not isinstance(credit, int)
            or credit < 0
        ):
            raise ValidationError("Écriture comptable invalide : les montants doivent être des centimes entiers positifs.")
        debit_total += debit
        credit_total += credit
        if debit > 0 or credit > 0:
            lignes_actives += 1

    if lignes_actives < 2 or debit_total <= 0 or debit_total != credit_total:
        raise ValidationError(
            f"Écriture déséquilibrée : débit={debit_total} cts, crédit={credit_total} cts."
        )


def _valider_numeros_uniques(entreprise, ancien_workspace):
    champs_documents = (
        "salesDocuments",
        "customerPayments",
        "purchaseDocuments",
        "vendorPayments",
    )
    numeros = []
    documents_par_champ = {}
    anciens_par_champ = {}
    for champ in champs_documents:
        documents = _records(entreprise.get(champ), champ)
        anciens = _records(ancien_workspace.get(champ), champ)
        documents_par_champ[champ] = documents
        anciens_par_champ[champ] = _records_by_id(anciens, champ)
        numeros.extend(
            document["number"]
            for document in documents
            if isinstance(document.get("number"), str) and document["number"].strip()
        )
    repetitions = Counter(numeros)

    for champ, documents in documents_par_champ.items():
        anciens = anciens_par_champ[champ]
        for document in documents:
            numero = document.get("number")
            if not isinstance(numero, str) or not numero.strip():
                continue
            precedent = anciens.get(document.get("id"))
            if precedent and precedent.get("number") == numero:
                continue
            if repetitions[numero] > 1:
                raise ValidationError(f"Numéro de document déjà utilisé : {numero}.")


def _valider_transactions_bancaires_simulees(entreprise):
    for transaction in _records(entreprise.get("bankTransactions"), "Transactions bancaires"):
        if transaction.get("isSimulation") is not True:
            continue
        if not getattr(settings, "ALLOW_SIMULATED_BANK_FEED", False):
            raise ValidationError(
                "Les transactions bancaires simulées sont désactivées côté serveur."
            )
        if (
            transaction.get("journalEntryId")
            or transaction.get("matchedDocId")
            or transaction.get("matchedTransactionId")
            or transaction.get("status") in {"catégorisée", "rapprochée"}
        ):
            raise ValidationError(
                "Une transaction bancaire simulée ne peut pas être rapprochée ni comptabilisée."
            )


def _verifier_paiements(paiements, documents, label, statuts_documents_interdits=()):
    for paiement in paiements:
        date_paiement = _date_iso(paiement.get("date"), label)
        for allocation in paiement.get("allocations") or []:
            if not isinstance(allocation, dict):
                raise ValidationError(f"{label} : affectation invalide.")
            document = documents.get(allocation.get("documentId") or allocation.get("document_id"))
            if document is None:
                continue
            if document.get("status") in statuts_documents_interdits:
                raise ValidationError(
                    f"{label} : un document en attente d'approbation ne peut pas être payé."
                )
            date_document = _date_iso(document.get("date"), "Document lié")
            if date_paiement < date_document:
                raise ValidationError(f"{label} : le paiement ne peut pas précéder le document lié.")


def _periodes_pour_validation_snapshot(company_id, company, previous):
    anciennes = previous.get("fiscalPeriods")
    nouvelles = company.get("fiscalPeriods")
    periodes = [dict(p) for p in anciennes if isinstance(p, dict)] if isinstance(anciennes, list) else []
    periodes_sql = {
        str(p.id): p
        for p in PeriodeFiscale.objects.filter(entreprise_id=company_id)
    }

    if not periodes:
        periodes = [
            {
                "id": str(p.id),
                "name": p.name,
                "startDate": p.start_date.isoformat(),
                "endDate": p.end_date.isoformat(),
                "isLocked": p.is_locked,
            }
            for p in periodes_sql.values()
        ]

    nouvelles_par_id = {
        str(p.get("id")): p
        for p in nouvelles
        if isinstance(p, dict) and p.get("id")
    } if isinstance(nouvelles, list) else {}
    for periode in periodes:
        periode_id = str(periode.get("id") or "")
        periode_sql = periodes_sql.get(periode_id)
        candidate = nouvelles_par_id.get(periode_id)
        if periode_sql:
            periode["startDate"] = periode_sql.start_date.isoformat()
            periode["endDate"] = periode_sql.end_date.isoformat()
            periode["isLocked"] = bool(periode.get("isLocked") or periode_sql.is_locked)
        if candidate and candidate.get("isLocked") is True:
            periode["isLocked"] = True
    return periodes


def valider_dates_snapshot(
    nouveau_workspace,
    ancien_workspace,
    roles_par_entreprise=None,
    company_ids=None,
):
    anciennes_entreprises = ancien_workspace.get("companies") or {}
    nouvelles_entreprises = nouveau_workspace.get("companies") or {}
    if not isinstance(anciennes_entreprises, dict) or not isinstance(nouvelles_entreprises, dict):
        raise ValidationError("L'objet workspace doit contenir une liste d'entreprises valide.")

    ids_a_valider = set(map(str, company_ids)) if company_ids is not None else None
    for company_id, previous in anciennes_entreprises.items():
        if ids_a_valider is not None and str(company_id) not in ids_a_valider:
            continue
        if company_id not in nouvelles_entreprises and isinstance(previous, dict):
            _valider_immutabilite_entreprise({}, previous)

    for company_id, company in nouvelles_entreprises.items():
        if ids_a_valider is not None and str(company_id) not in ids_a_valider:
            continue
        if not isinstance(company, dict):
            raise ValidationError("Données d'entreprise invalides.")
        previous = anciennes_entreprises.get(company_id) or {}
        if not isinstance(previous, dict):
            previous = {}
        role = (roles_par_entreprise or {}).get(str(company_id))
        _valider_approbations_achats(company, previous, role)
        _valider_immutabilite_entreprise(company, previous)
        _valider_numeros_uniques(company, previous)
        _valider_transactions_bancaires_simulees(company)
        periods = _periodes_pour_validation_snapshot(company_id, company, previous)

        sales_documents = _records(company.get("salesDocuments"), "Documents de vente")
        sales_by_id = _records_by_id(sales_documents, "Documents de vente")
        for document in _changed_records(previous, company, "salesDocuments"):
            if document.get("type") == "facture" and document.get("convertedFromId"):
                source = sales_by_id.get(document.get("convertedFromId"))
                if source is None:
                    raise ValidationError("La facture convertie ne référence pas un devis de cet espace.")
                if _date_iso(document.get("date"), "Facture") < _date_iso(source.get("date"), "Devis"):
                    raise ValidationError("La date de la facture ne peut pas précéder celle du devis.")
            if document.get("journalEntryId"):
                _verifier_date_periode(document.get("date"), periods, "Document de vente")

        purchase_documents = _records(company.get("purchaseDocuments"), "Documents d'achat")
        purchase_by_id = _records_by_id(purchase_documents, "Documents d'achat")
        for document in _changed_records(previous, company, "purchaseDocuments"):
            if document.get("journalEntryId"):
                _verifier_date_periode(document.get("date"), periods, "Document d'achat")

        changed_customer_payments = _changed_records(previous, company, "customerPayments")
        _verifier_paiements(
            changed_customer_payments,
            sales_by_id,
            "Encaissement client",
        )
        for payment in changed_customer_payments:
            if payment.get("journalEntryId"):
                _verifier_date_periode(payment.get("date"), periods, "Encaissement client")

        changed_vendor_payments = _changed_records(previous, company, "vendorPayments")
        _verifier_paiements(
            changed_vendor_payments,
            purchase_by_id,
            "Paiement fournisseur",
            {"à_approuver"},
        )
        for payment in changed_vendor_payments:
            if payment.get("journalEntryId"):
                _verifier_date_periode(payment.get("date"), periods, "Paiement fournisseur")

        for entry in _changed_records(previous, company, "journalEntries"):
            _valider_equilibre_ecriture(entry)
            _verifier_date_periode(entry.get("date"), periods, "Écriture comptable")
