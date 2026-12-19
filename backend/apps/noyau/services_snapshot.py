"""Services de synchronisation et d'initialisation de EspaceSnapshot (compatibilité frontend)."""
from __future__ import annotations

import json
import re
from typing import Any

from django.utils import timezone

from .models import (
    AbonnementEntreprise,
    Entreprise,
    EspaceSnapshot,
    PeriodeFiscale,
    PlateformeConfig,
)
from apps.utilisateurs.models import InvitationUtilisateur, MembreEntreprise
from .serializers import (
    AbonnementEntrepriseSerializer,
    PaiementAbonnementSerializer,
    PlateformeConfigSerializer,
)
from .utils_timezone import normaliser_langue


def calculer_octets_snapshot(payload: dict[str, Any] | None) -> int:
    """Calcule la taille UTF-8 approximative (en octets) d'un instantané workspace."""
    if not isinstance(payload, dict):
        return 0
    return len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


def _fusionner_projections_sql(projections_sql: list[dict[str, Any]], existants: Any, cle_secondaire: str) -> list[dict[str, Any]]:
    """Conserve les anciennes projections non encore migrées sans dupliquer les lignes SQL."""
    resultat = list(projections_sql)
    ids = {str(item.get("id") or "") for item in resultat}
    cles_secondaires = {str(item.get(cle_secondaire) or "") for item in resultat}
    for item in existants if isinstance(existants, list) else []:
        if not isinstance(item, dict):
            continue
        identifiant = str(item.get("id") or "")
        cle = str(item.get(cle_secondaire) or "")
        if identifiant in ids or (cle and cle in cles_secondaires):
            continue
        resultat.append(item)
        if identifiant:
            ids.add(identifiant)
        if cle:
            cles_secondaires.add(cle)
    return resultat


def _projeter_ecriture_comptable(ecriture: Any) -> dict[str, Any]:
    lignes = [
        {
            "id": str(ligne.id),
            "accountId": str(ligne.account_id),
            "accountCode": ligne.account_code,
            "accountName": ligne.account_name,
            "description": ligne.description,
            "debitCents": ligne.debit_cents,
            "creditCents": ligne.credit_cents,
            "currency": ligne.currency,
            "foreignAmountCents": ligne.foreign_amount_cents,
            "exchangeRate": float(ligne.exchange_rate) if ligne.exchange_rate is not None else None,
            "contactId": ligne.contact_id or None,
            "contactName": ligne.contact_name or None,
            "costCenterId": ligne.cost_center_id or None,
            "locationId": ligne.location_id or None,
            "projectId": ligne.project_id or None,
            "taxRateId": ligne.tax_rate_id or None,
        }
        for ligne in ecriture.lines.all()
    ]
    return {
        "id": str(ecriture.id),
        "entryNumber": ecriture.entry_number,
        "date": ecriture.date.isoformat(),
        "journal": ecriture.journal,
        "reference": ecriture.reference,
        "memo": ecriture.memo,
        "lines": lignes,
        "status": ecriture.status,
        "reversedById": str(ecriture.reversed_by_id) if ecriture.reversed_by_id else None,
        "reversesEntryId": str(ecriture.reverses_entry_id) if ecriture.reverses_entry_id else None,
        "sourceType": ecriture.source_type,
        "sourceId": ecriture.source_id or None,
        "isRecurring": ecriture.is_recurring,
        "recurringFrequency": ecriture.recurring_frequency or None,
        "createdBy": ecriture.created_by,
        "createdAt": ecriture.created_at.isoformat(),
        "chainIndex": ecriture.chain_index,
        "previousHash": ecriture.previous_hash,
        "hash": ecriture.hash,
        "hashAlgorithm": "django-v1",
    }


def _projeter_document_achat(document: Any) -> dict[str, Any]:
    return {
        "id": str(document.id),
        "type": document.type,
        "number": document.number,
        "vendorId": str(document.vendor_id),
        "date": document.date.isoformat(),
        "dueDate": document.due_date.isoformat(),
        "currency": document.currency,
        "exchangeRate": float(document.exchange_rate),
        "paymentMethod": document.payment_method or None,
        "bankAccountId": str(document.bank_account_id) if document.bank_account_id else None,
        "lines": [
            {
                "id": str(ligne.id),
                "productId": str(ligne.product_id) if ligne.product_id else None,
                "description": ligne.description,
                "quantity": float(ligne.quantity),
                "unitPriceCents": ligne.unit_price_cents,
                "discountPercent": float(ligne.discount_percent),
                "taxRateId": str(ligne.tax_rate_id) if ligne.tax_rate_id else None,
                "accountId": str(ligne.account_id) if ligne.account_id else None,
                "costCenterId": str(ligne.cost_center_id) if ligne.cost_center_id else None,
                "locationId": str(ligne.location_id) if ligne.location_id else None,
                "projectId": str(ligne.project_id) if ligne.project_id else None,
                "billableCustomerId": str(ligne.billable_customer_id) if ligne.billable_customer_id else None,
                "subtotalCents": ligne.subtotal_cents,
                "taxCents": ligne.tax_cents,
                "totalCents": ligne.total_cents,
            }
            for ligne in document.lines.all()
        ],
        "subtotalCents": document.subtotal_cents,
        "taxTotalCents": document.tax_total_cents,
        "withholdingCents": document.withholding_cents,
        "totalCents": document.total_cents,
        "paidCents": document.paid_cents,
        "status": document.status,
        "isBillableToCustomer": document.is_billable_to_customer,
        "billableCustomerId": str(document.billable_customer_id) if document.billable_customer_id else None,
        "purchaseOrderId": str(document.purchase_order_id) if document.purchase_order_id else None,
        "locationId": str(document.location_id) if document.location_id else None,
        "costCenterId": str(document.cost_center_id) if document.cost_center_id else None,
        "customFields": document.custom_fields or {},
        "isRecurring": document.is_recurring,
        "recurringInterval": document.recurring_interval or None,
        "attachmentId": str(document.attachment_id) if document.attachment_id else None,
        "notes": document.notes,
        "journalEntryId": str(document.journal_entry_id) if document.journal_entry_id else None,
        "createdAt": document.created_at.isoformat(),
    }


def _projeter_encaissement_client(paiement: Any) -> dict[str, Any]:
    return {
        "id": str(paiement.id),
        "number": paiement.number,
        "customerId": str(paiement.customer_id),
        "date": paiement.date.isoformat(),
        "bankAccountId": str(paiement.bank_account_id),
        "method": paiement.method,
        "currency": paiement.currency,
        "exchangeRate": float(paiement.exchange_rate),
        "amountCents": paiement.amount_cents,
        "isDeposit": paiement.is_deposit,
        "allocations": paiement.allocations or [],
        "reference": paiement.reference,
        "notes": paiement.notes,
        "journalEntryId": str(paiement.journal_entry_id) if paiement.journal_entry_id else None,
        "createdAt": paiement.created_at.isoformat(),
    }


def _projeter_transaction_bancaire(transaction_bancaire: Any) -> dict[str, Any]:
    return {
        "id": str(transaction_bancaire.id),
        "bankAccountId": str(transaction_bancaire.bank_account_id),
        "date": transaction_bancaire.date.isoformat(),
        "description": transaction_bancaire.description,
        "payeeName": transaction_bancaire.payee_name,
        "amountCents": transaction_bancaire.amount_cents,
        "currency": transaction_bancaire.currency,
        "status": transaction_bancaire.status,
        "suggestedAccountId": str(transaction_bancaire.suggested_account_id) if transaction_bancaire.suggested_account_id else None,
        "suggestedContactId": str(transaction_bancaire.suggested_contact_id) if transaction_bancaire.suggested_contact_id else None,
        "suggestedTaxRateId": str(transaction_bancaire.suggested_tax_rate_id) if transaction_bancaire.suggested_tax_rate_id else None,
        "matchedDocId": str(transaction_bancaire.matched_doc_id) if transaction_bancaire.matched_doc_id else None,
        "matchedDocType": transaction_bancaire.matched_doc_type or None,
        "categoryAccountId": str(transaction_bancaire.category_account_id) if transaction_bancaire.category_account_id else None,
        "taxRateId": str(transaction_bancaire.tax_rate_id) if transaction_bancaire.tax_rate_id else None,
        "journalEntryId": str(transaction_bancaire.journal_entry_id) if transaction_bancaire.journal_entry_id else None,
        "reconciliationId": str(transaction_bancaire.reconciliation_id) if transaction_bancaire.reconciliation_id else None,
        "reference": transaction_bancaire.reference,
    }


def _projeter_fournisseur(fournisseur: Any) -> dict[str, Any]:
    return {
        "id": str(fournisseur.id),
        "code": fournisseur.code,
        "name": fournisseur.name,
        "email": fournisseur.email,
        "phone": fournisseur.phone,
        "address": fournisseur.address,
        "city": fournisseur.city,
        "nif": fournisseur.nif,
        "paymentTermsDays": fournisseur.payment_terms_days,
        "currency": fournisseur.currency,
        "defaultExpenseAccountId": str(fournisseur.default_expense_account_id) if fournisseur.default_expense_account_id else "",
        "defaultTaxId": str(fournisseur.default_tax_id) if fournisseur.default_tax_id else "",
        "subjectToWithholding": fournisseur.subject_to_withholding,
        "isContractor": fournisseur.is_contractor,
        "notes": fournisseur.notes,
        "customFields": fournisseur.custom_fields or {},
        "isActive": fournisseur.is_active,
    }


def _projeter_compte_bancaire(compte: Any) -> dict[str, Any]:
    return {
        "id": str(compte.id),
        "name": compte.name,
        "bankName": compte.bank_name,
        "accountNumberMasked": compte.account_number_masked,
        "type": compte.type,
        "currency": compte.currency,
        "glAccountId": str(compte.gl_account_id),
        "openingBalanceCents": compte.opening_balance_cents,
        "lastSyncedAt": compte.last_synced_at.isoformat(),
        "isSimulatedConnected": compte.is_simulated_connected,
    }


def _projeter_compte_comptable(compte: Any) -> dict[str, Any]:
    res = {
        "id": str(compte.id),
        "code": compte.code,
        "name": compte.name,
        "type": compte.type,
        "nature": compte.nature,
        "normalBalance": compte.normal_balance,
        "currency": compte.currency,
        "isActive": bool(compte.is_active),
        "isSystem": bool(compte.is_system),
    }
    if compte.parent_code:
        res["parentCode"] = compte.parent_code
    if compte.description:
        res["description"] = compte.description
    return res


def _projeter_taux_taxe(taux: Any, code_to_id: dict[str, str] | None = None) -> dict[str, Any]:
    mapping = code_to_id or {}
    return {
        "id": str(taux.id),
        "code": taux.code,
        "name": taux.name,
        "ratePercent": float(taux.rate_percent),
        "scope": taux.scope,
        "category": taux.category,
        "isCompound": bool(taux.is_compound),
        "isWithholding": bool(taux.is_withholding),
        "collectedAccountId": mapping.get(taux.collected_account_code, ""),
        "deductibleAccountId": mapping.get(taux.deductible_account_code, ""),
        "isActive": bool(taux.is_active),
    }


def _projeter_etablissement(etab: Any) -> dict[str, Any]:
    return {
        "id": str(etab.id),
        "code": etab.code,
        "name": etab.name,
        "city": etab.city,
        "address": etab.address,
        "isDefault": bool(etab.is_default),
        "isActive": bool(etab.is_active),
    }


def _projeter_entrepot(ent: Any) -> dict[str, Any]:
    return {
        "id": str(ent.id),
        "code": ent.code,
        "name": ent.name,
        "locationId": str(ent.location_id) if ent.location_id else None,
        "city": ent.city,
        "isDefault": bool(ent.is_default),
        "isActive": bool(ent.is_active),
    }


def _projeter_bon_commande(po: Any) -> dict[str, Any]:
    return {
        "id": str(po.id),
        "number": po.number,
        "vendorId": str(po.vendor_id),
        "warehouseId": str(po.warehouse_id) if po.warehouse_id else None,
        "locationId": str(po.location_id) if po.location_id else None,
        "date": po.date.isoformat(),
        "expectedDate": po.expected_date.isoformat(),
        "currency": po.currency,
        "exchangeRate": float(po.exchange_rate),
        "lines": [
            {
                "id": str(ligne.id),
                "productId": str(ligne.product_id) if ligne.product_id else None,
                "description": ligne.description,
                "qtyOrdered": float(ligne.qty_ordered),
                "qtyReceived": float(ligne.qty_received),
                "unitCostCents": int(ligne.unit_cost_cents),
                "taxRateId": str(ligne.tax_rate_id) if ligne.tax_rate_id else "",
                "accountId": str(ligne.account_id) if ligne.account_id else "",
            }
            for ligne in po.lines.all()
        ],
        "subtotalCents": int(po.subtotal_cents),
        "taxTotalCents": int(po.tax_total_cents),
        "totalCents": int(po.total_cents),
        "status": po.status,
        "convertedBillId": str(po.converted_bill_id) if po.converted_bill_id else None,
        "notes": po.notes,
        "createdAt": po.created_at.isoformat() if po.created_at else timezone.now().isoformat(),
    }


def _projeter_reception_marchandise(recp: Any) -> dict[str, Any]:
    return {
        "id": str(recp.id),
        "number": recp.number,
        "purchaseOrderId": str(recp.purchase_order_id),
        "purchaseOrderNumber": recp.purchase_order_number,
        "vendorId": str(recp.vendor_id),
        "warehouseId": str(recp.warehouse_id) if recp.warehouse_id else None,
        "date": recp.date.isoformat(),
        "items": recp.items or [],
        "totalValueBaseCents": int(recp.total_value_base_cents),
        "journalEntryId": str(recp.journal_entry_id) if recp.journal_entry_id else None,
        "createdAt": recp.created_at.isoformat() if recp.created_at else timezone.now().isoformat(),
    }


def _projeter_paiement_fournisseur(paiement: Any) -> dict[str, Any]:
    return {
        "id": str(paiement.id),
        "number": paiement.number,
        "vendorId": str(paiement.vendor_id),
        "date": paiement.date.isoformat(),
        "bankAccountId": str(paiement.bank_account_id),
        "method": paiement.method,
        "currency": paiement.currency,
        "exchangeRate": float(paiement.exchange_rate),
        "amountCents": int(paiement.amount_cents),
        "allocations": paiement.allocations or [],
        "reference": paiement.reference,
        "journalEntryId": str(paiement.journal_entry_id) if paiement.journal_entry_id else None,
        "createdAt": paiement.created_at.isoformat() if paiement.created_at else timezone.now().isoformat(),
    }


def _synchroniser_projections_financieres(entreprise: Any, comp: dict[str, Any]) -> dict[str, Any]:
    from apps.achats.models import BonCommandeAchat, DocumentAchat, Fournisseur, PaiementFournisseur, ReceptionMarchandise
    from apps.banque.models import CompteBancaire, TransactionBancaire
    from apps.comptabilite.models import CompteComptable, EcritureComptable
    from apps.noyau.models import Entrepot, Etablissement, TauxTaxe
    from apps.ventes.models import (
        Client,
        DocumentVente,
        EncaissementClient,
        GrilleTarifaire,
        LotStock,
        MouvementStock,
        PosteCaisse,
        Produit,
    )
    from apps.ventes.services import construire_projection_document_vente
    from apps.ventes.services_stock import (
        projeter_client_snapshot,
        projeter_grille_tarifaire_snapshot,
        projeter_lot_stock_snapshot,
        projeter_mouvement_stock_snapshot,
        projeter_poste_caisse_snapshot,
        projeter_produit_snapshot,
    )
    from apps.ventes.views_pos import projeter_session_caisse_snapshot

    comp["settings"] = construire_settings_snapshot_depuis_sql(
        entreprise,
        comp.get("settings") if isinstance(comp.get("settings"), dict) else None,
    )

    periodes_sql_qs = list(PeriodeFiscale.objects.filter(entreprise=entreprise).order_by("-start_date"))
    periodes_sql = [
        {
            "id": str(per.id),
            "name": per.name,
            "startDate": per.start_date.isoformat() if hasattr(per.start_date, "isoformat") else str(per.start_date),
            "endDate": per.end_date.isoformat() if hasattr(per.end_date, "isoformat") else str(per.end_date),
            "isLocked": bool(per.is_locked),
            **(
                {"lockedAt": per.locked_at.isoformat() if hasattr(per.locked_at, "isoformat") else str(per.locked_at)}
                if per.locked_at
                else {}
            ),
        }
        for per in periodes_sql_qs
    ]
    comp["fiscalPeriods"] = periodes_sql

    comptes_sql_qs = list(CompteComptable.objects.filter(entreprise=entreprise).order_by("code"))
    comptes_sql = [_projeter_compte_comptable(c) for c in comptes_sql_qs]
    comp["accounts"] = comptes_sql

    code_to_id = {
        str(c.get("code") or ""): str(c.get("id") or "")
        for c in (comp.get("accounts") or [])
        if isinstance(c, dict) and c.get("code") and c.get("id")
    }
    taxes_sql_qs = list(TauxTaxe.objects.filter(entreprise=entreprise).order_by("code"))
    taxes_sql = [_projeter_taux_taxe(t, code_to_id) for t in taxes_sql_qs]
    comp["taxRates"] = taxes_sql

    etabs_sql_qs = list(Etablissement.objects.filter(entreprise=entreprise).order_by("code"))
    etabs_sql = [_projeter_etablissement(e) for e in etabs_sql_qs]
    comp["locations"] = etabs_sql

    entrepots_sql_qs = list(Entrepot.objects.filter(entreprise=entreprise).order_by("code"))
    entrepots_sql = [_projeter_entrepot(w) for w in entrepots_sql_qs]
    comp["warehouses"] = entrepots_sql

    clients_sql = [
        projeter_client_snapshot(c)
        for c in Client.objects.filter(entreprise=entreprise).order_by("name", "id")
    ]
    if comp.get("customers") != clients_sql:
        comp["customers"] = clients_sql

    produits_sql = [
        projeter_produit_snapshot(p)
        for p in Produit.objects.filter(entreprise=entreprise).prefetch_related("codes_barres").order_by("-created_at", "-id")
    ]
    if comp.get("products") != produits_sql:
        comp["products"] = produits_sql

    mouvements_sql = [
        projeter_mouvement_stock_snapshot(m)
        for m in MouvementStock.objects.filter(entreprise=entreprise).order_by("-date", "-created_at")
    ]
    if comp.get("inventoryMovements") != mouvements_sql:
        comp["inventoryMovements"] = mouvements_sql

    sales_sql = [
        construire_projection_document_vente(document)
        for document in DocumentVente.objects.filter(entreprise=entreprise)
        .prefetch_related("lines")
        .order_by("-date", "-created_at")
    ]
    if comp.get("salesDocuments") != sales_sql:
        comp["salesDocuments"] = sales_sql

    ecritures_sql = [
        _projeter_ecriture_comptable(ecriture)
        for ecriture in EcritureComptable.objects.filter(entreprise=entreprise)
        .prefetch_related("lines")
        .order_by("-date", "-chain_index")
    ]
    if comp.get("journalEntries") != ecritures_sql:
        comp["journalEntries"] = ecritures_sql

    achats_sql = [
        _projeter_document_achat(document)
        for document in DocumentAchat.objects.filter(entreprise=entreprise)
        .prefetch_related("lines")
        .order_by("-date", "-created_at")
    ]
    if comp.get("purchaseDocuments") != achats_sql:
        comp["purchaseDocuments"] = achats_sql

    pos_sql = [
        _projeter_bon_commande(po)
        for po in BonCommandeAchat.objects.filter(entreprise=entreprise)
        .prefetch_related("lines")
        .order_by("-date", "-created_at")
    ]
    if comp.get("purchaseOrders") != pos_sql:
        comp["purchaseOrders"] = pos_sql

    receptions_sql = [
        _projeter_reception_marchandise(recp)
        for recp in ReceptionMarchandise.objects.filter(entreprise=entreprise).order_by("-date", "-created_at")
    ]
    if comp.get("goodsReceipts") != receptions_sql:
        comp["goodsReceipts"] = receptions_sql

    encaissements_sql = [
        _projeter_encaissement_client(paiement)
        for paiement in EncaissementClient.objects.filter(entreprise=entreprise).order_by("-date", "-created_at")
    ]
    if comp.get("customerPayments") != encaissements_sql:
        comp["customerPayments"] = encaissements_sql

    paiements_fourn_sql = [
        _projeter_paiement_fournisseur(paiement)
        for paiement in PaiementFournisseur.objects.filter(entreprise=entreprise).order_by("-date", "-created_at")
    ]
    if comp.get("vendorPayments") != paiements_fourn_sql:
        comp["vendorPayments"] = paiements_fourn_sql

    transactions_sql = [
        _projeter_transaction_bancaire(transaction_bancaire)
        for transaction_bancaire in TransactionBancaire.objects.filter(entreprise=entreprise)
        .select_related("bank_account")
        .order_by("-date", "-created_at")
    ]
    if comp.get("bankTransactions") != transactions_sql:
        comp["bankTransactions"] = transactions_sql

    fournisseurs_sql = [
        _projeter_fournisseur(fournisseur)
        for fournisseur in Fournisseur.objects.filter(entreprise=entreprise).order_by("name", "id")
    ]
    if comp.get("vendors") != fournisseurs_sql:
        comp["vendors"] = fournisseurs_sql

    banques_sql = [
        _projeter_compte_bancaire(compte)
        for compte in CompteBancaire.objects.filter(entreprise=entreprise).order_by("name", "id")
    ]
    if comp.get("bankAccounts") != banques_sql:
        comp["bankAccounts"] = banques_sql

    from apps.achats.models import NoteFraisEmploye
    from apps.banque.models import ChequeEmis, RapprochementBancaire, RegleBancaire
    from apps.comptabilite.models import (
        CalendrierEtalement,
        CommentaireComptable,
        Immobilisation,
        LigneBudget,
        TacheRevisionComptable,
        VueRapportEnregistree,
    )
    from apps.noyau.models import (
        CentreCout,
        DeclarationTaxe,
        PieceJointe,
        RegleAutomatisation,
        TauxChange,
    )
    from apps.paie_projets.models import (
        CyclePaie,
        DemandeConge,
        Employe,
        Projet,
        SaisieTemps,
        TacheInterne,
    )
    from apps.ventes.models import (
        AvisClient,
        CampagneInventaire,
        ContratClient,
        MouvementCaisse,
        OpportuniteCrm,
        Promotion,
        SessionCaisse,
        TransfertStock,
    )

    regles_bq_sql = [
        {
            "id": str(r.id),
            "name": r.name,
            "priority": int(r.priority),
            "direction": r.direction,
            "matchField": r.match_field,
            "matchOperator": r.match_operator,
            "matchValue": r.match_value,
            "assignAccountId": str(r.assign_account_id),
            "assignTaxRateId": str(r.assign_tax_rate_id) if r.assign_tax_rate_id else None,
            "assignContactId": str(r.assign_contact_id) if r.assign_contact_id else None,
            "autoApply": bool(r.auto_apply),
            "isActive": bool(r.is_active),
        }
        for r in RegleBancaire.objects.filter(entreprise=entreprise).order_by("priority", "name")
    ]
    if comp.get("bankRules") != regles_bq_sql:
        comp["bankRules"] = regles_bq_sql

    rapps_sql = [
        {
            "id": str(r.id),
            "bankAccountId": str(r.bank_account_id),
            "statementDate": r.statement_date.isoformat(),
            "openingBalanceCents": int(r.opening_balance_cents),
            "statementEndingBalanceCents": int(r.statement_ending_balance_cents),
            "clearedTransactionIds": [str(x) for x in (r.cleared_transaction_ids or [])],
            "status": r.status,
            "closedAt": r.closed_at.isoformat() if r.closed_at else None,
            "closedBy": r.closed_by or None,
        }
        for r in RapprochementBancaire.objects.filter(entreprise=entreprise).order_by("-statement_date", "-created_at")
    ]
    if comp.get("bankReconciliations") != rapps_sql:
        comp["bankReconciliations"] = rapps_sql

    cheques_sql = [
        {
            "id": str(c.id),
            "checkNumber": c.check_number,
            "bankAccountId": str(c.bank_account_id),
            "date": c.date.isoformat(),
            "payeeName": c.payee_name,
            "vendorId": str(c.vendor_id) if c.vendor_id else None,
            "amountCents": int(c.amount_cents),
            "memo": c.memo,
            "status": c.status,
            "journalEntryId": str(c.journal_entry_id) if c.journal_entry_id else None,
        }
        for c in ChequeEmis.objects.filter(entreprise=entreprise).order_by("-date", "-created_at")
    ]
    if comp.get("checks") != cheques_sql:
        comp["checks"] = cheques_sql

    decl_sql = [
        {
            "id": str(d.id),
            "periodLabel": d.period_label,
            "startDate": d.start_date.isoformat(),
            "endDate": d.end_date.isoformat(),
            "dueDate": d.due_date.isoformat(),
            "taxableSalesCents": int(d.taxable_sales_cents),
            "tcaCollectedCents": int(d.tca_collected_cents),
            "taxablePurchasesCents": int(d.taxable_purchases_cents),
            "tcaDeductibleCents": int(d.tca_deductible_cents),
            "withholdingCents": int(d.withholding_cents),
            "acomptesVersesCents": int(d.acomptes_verses_cents),
            "netPayableCents": int(d.net_payable_cents),
            "status": d.status,
            "filedAt": d.filed_at.isoformat() if d.filed_at else None,
            "paidAt": d.paid_at.isoformat() if d.paid_at else None,
            "journalEntryId": str(d.journal_entry_id) if d.journal_entry_id else None,
        }
        for d in DeclarationTaxe.objects.filter(entreprise=entreprise).order_by("-start_date", "-created_at")
    ]
    if comp.get("taxDeclarations") != decl_sql:
        comp["taxDeclarations"] = decl_sql

    emp_sql = [
        {
            "id": str(e.id),
            "code": e.code,
            "firstName": e.first_name,
            "lastName": e.last_name,
            "roleTitle": e.role_title,
            "department": e.department,
            "email": e.email,
            "phone": e.phone,
            "nif": e.nif,
            "cin": e.cin,
            "hireDate": e.hire_date.isoformat(),
            "contractType": e.contract_type,
            "baseSalaryCents": int(e.base_salary_cents),
            "transportAllowanceCents": int(e.transport_allowance_cents),
            "paymentMethod": e.payment_method,
            "bankAccountInfo": e.bank_account_info,
            "leaveBalanceDays": float(e.leave_balance_days),
            "isActive": bool(e.is_active),
        }
        for e in Employe.objects.filter(entreprise=entreprise).order_by("last_name", "first_name")
    ]
    if comp.get("employees") != emp_sql:
        comp["employees"] = emp_sql

    cycles_sql = [
        {
            "id": str(c.id),
            "periodLabel": c.period_label,
            "payDate": c.pay_date.isoformat(),
            "startDate": c.start_date.isoformat(),
            "endDate": c.end_date.isoformat(),
            "payslips": [
                {
                    "id": str(b.id),
                    "payRunId": str(c.id),
                    "employeeId": str(b.employee_id),
                    "employeeName": b.employee_name,
                    "periodLabel": b.period_label,
                    "baseSalaryCents": int(b.base_salary_cents),
                    "overtimeCents": int(b.overtime_cents),
                    "bonusCents": int(b.bonus_cents),
                    "allowanceCents": int(b.allowance_cents),
                    "grossSalaryCents": int(b.gross_salary_cents),
                    "onaEmployeeCents": int(b.ona_employee_cents),
                    "iriTaxCents": int(b.iri_tax_cents),
                    "otherDeductionsCents": int(b.other_deductions_cents),
                    "netPayableCents": int(b.net_payable_cents),
                    "onaEmployerCents": int(b.ona_employer_cents),
                    "ofatmaEmployerCents": int(b.ofatma_employer_cents),
                    "totalEmployerCostCents": int(b.total_employer_cost_cents),
                    "status": b.status,
                }
                for b in c.payslips.all()
            ],
            "totalGrossCents": int(c.total_gross_cents),
            "totalNetCents": int(c.total_net_cents),
            "totalEmployerCostCents": int(c.total_employer_cost_cents),
            "status": c.status,
            "bankAccountId": str(c.bank_account_id) if c.bank_account_id else None,
            "journalEntryId": str(c.journal_entry_id) if c.journal_entry_id else None,
        }
        for c in CyclePaie.objects.filter(entreprise=entreprise).prefetch_related("payslips").order_by("-pay_date", "-created_at")
    ]
    if comp.get("payRuns") != cycles_sql:
        comp["payRuns"] = cycles_sql

    conges_sql = [
        {
            "id": str(d.id),
            "employeeId": str(d.employee_id),
            "type": d.type,
            "startDate": d.start_date.isoformat(),
            "endDate": d.end_date.isoformat(),
            "daysCount": float(d.days_count),
            "reason": d.reason,
            "status": d.status,
        }
        for d in DemandeConge.objects.filter(entreprise=entreprise).order_by("-start_date", "-created_at")
    ]
    if comp.get("leaveRequests") != conges_sql:
        comp["leaveRequests"] = conges_sql

    projets_sql = [
        {
            "id": str(p.id),
            "code": p.code,
            "name": p.name,
            "customerId": str(p.customer_id),
            "startDate": p.start_date.isoformat(),
            "endDate": p.end_date.isoformat(),
            "budgetRevenueCents": int(p.budget_revenue_cents),
            "budgetCostCents": int(p.budget_cost_cents),
            "hourlyRateCents": int(p.hourly_rate_cents),
            "status": p.status,
            "progressPercent": int(p.progress_percent),
            "tasks": [
                {
                    "id": str(t.id),
                    "title": t.title,
                    "assigneeName": t.assignee_name,
                    "estimatedHours": float(t.estimated_hours),
                    "loggedHours": float(t.logged_hours),
                    "status": t.status,
                }
                for t in p.tasks.all()
            ],
        }
        for p in Projet.objects.filter(entreprise=entreprise).prefetch_related("tasks").order_by("-start_date", "name")
    ]
    if comp.get("projects") != projets_sql:
        comp["projects"] = projets_sql

    temps_sql = [
        {
            "id": str(s.id),
            "projectId": str(s.project_id),
            "taskId": str(s.task_id) if s.task_id else None,
            "employeeId": str(s.employee_id),
            "date": s.date.isoformat(),
            "hours": float(s.hours),
            "hourlyRateCents": int(s.hourly_rate_cents),
            "description": s.description,
            "isBillable": bool(s.is_billable),
            "isBilled": bool(s.is_billed),
            "invoiceId": str(s.invoice_id) if s.invoice_id else None,
        }
        for s in SaisieTemps.objects.filter(entreprise=entreprise).order_by("-date", "-created_at")
    ]
    if comp.get("timeEntries") != temps_sql:
        comp["timeEntries"] = temps_sql

    taches_int_sql = [
        {
            "id": str(t.id),
            "title": t.title,
            "description": t.description,
            "priority": t.priority,
            "dueDate": t.due_date.isoformat(),
            "assigneeName": t.assignee_name,
            "linkedType": t.linked_type,
            "linkedLabel": t.linked_label,
            "status": t.status,
            "createdAt": t.created_at.isoformat() if t.created_at else timezone.now().isoformat(),
        }
        for t in TacheInterne.objects.filter(entreprise=entreprise).order_by("due_date", "-created_at")
    ]
    if comp.get("internalTasks") != taches_int_sql:
        comp["internalTasks"] = taches_int_sql

    immos_sql = [
        {
            "id": str(i.id),
            "code": i.code,
            "name": i.name,
            "category": i.category,
            "acquisitionDate": i.acquisition_date.isoformat(),
            "acquisitionCostCents": int(i.acquisition_cost_cents),
            "residualValueCents": int(i.residual_value_cents),
            "usefulLifeYears": int(i.useful_life_years),
            "method": i.method,
            "assetAccountId": str(i.asset_account_id),
            "accumulatedDepAccountId": str(i.accumulated_dep_account_id),
            "expenseDepAccountId": str(i.expense_dep_account_id),
            "accumulatedDepCents": int(i.accumulated_dep_cents),
            "status": i.status,
            "disposalDate": i.disposal_date.isoformat() if i.disposal_date else None,
            "disposalAmountCents": int(i.disposal_amount_cents) if i.disposal_amount_cents is not None else None,
        }
        for i in Immobilisation.objects.filter(entreprise=entreprise).order_by("code")
    ]
    if comp.get("fixedAssets") != immos_sql:
        comp["fixedAssets"] = immos_sql

    budgets_sql = [
        {
            "id": str(b.id),
            "fiscalYear": b.fiscal_year,
            "accountId": str(b.account_id),
            "costCenterId": b.cost_center_id or None,
            "projectId": b.project_id or None,
            "monthlyAmountsCents": [int(x) for x in (b.monthly_amounts_cents or [])],
        }
        for b in LigneBudget.objects.filter(entreprise=entreprise).order_by("fiscal_year", "id")
    ]
    if comp.get("budgets") != budgets_sql:
        comp["budgets"] = budgets_sql

    etalements_sql = [
        {
            "id": str(e.id),
            "code": e.code,
            "kind": e.kind,
            "label": e.label,
            "sourceDocNumber": e.source_doc_number or None,
            "totalAmountCents": int(e.total_amount_cents),
            "startDate": e.start_date.isoformat(),
            "monthsCount": int(e.months_count),
            "balanceAccountId": str(e.balance_account_id),
            "recognitionAccountId": str(e.recognition_account_id),
            "installments": e.installments or [],
            "status": e.status,
        }
        for e in CalendrierEtalement.objects.filter(entreprise=entreprise).order_by("-start_date", "code")
    ]
    if comp.get("deferredSchedules") != etalements_sql:
        comp["deferredSchedules"] = etalements_sql

    checklist_sql = [
        {
            "id": str(t.id),
            "category": t.category,
            "title": t.title,
            "isCompleted": bool(t.is_completed),
            "assignedTo": t.assigned_to,
            "dueDate": t.due_date.isoformat(),
        }
        for t in TacheRevisionComptable.objects.filter(entreprise=entreprise).order_by("due_date", "id")
    ]
    if comp.get("accountantChecklist") != checklist_sql:
        comp["accountantChecklist"] = checklist_sql

    comments_sql = [
        {
            "id": str(c.id),
            "targetType": c.target_type,
            "targetId": c.target_id,
            "targetLabel": c.target_label,
            "authorName": c.author_name,
            "createdAt": c.created_at.isoformat() if c.created_at else timezone.now().isoformat(),
            "message": c.message,
            "isResolved": bool(c.is_resolved),
        }
        for c in CommentaireComptable.objects.filter(entreprise=entreprise).order_by("-created_at")
    ]
    if comp.get("accountantComments") != comments_sql:
        comp["accountantComments"] = comments_sql

    rapports_sql = [
        {
            "id": str(v.id),
            "name": v.name,
            "reportTab": v.report_tab,
            "startDate": v.start_date.isoformat(),
            "endDate": v.end_date.isoformat(),
            "costCenterId": v.cost_center_id or None,
            "locationId": v.location_id or None,
            "comparePrior": bool(v.compare_prior),
            "showPercentOfRevenue": bool(v.show_percent_of_revenue),
            "createdAt": v.created_at.isoformat() if v.created_at else timezone.now().isoformat(),
        }
        for v in VueRapportEnregistree.objects.filter(entreprise=entreprise).order_by("name", "id")
    ]
    if comp.get("savedReports") != rapports_sql:
        comp["savedReports"] = rapports_sql

    notes_frais_sql = [
        {
            "id": str(n.id),
            "number": n.number,
            "employeeId": str(n.employee_id),
            "employeeName": n.employee_name,
            "date": n.date.isoformat(),
            "categoryAccountId": str(n.category_account_id),
            "taxRateId": str(n.tax_rate_id) if n.tax_rate_id else "",
            "projectId": str(n.project_id) if n.project_id else None,
            "description": n.description,
            "subtotalCents": int(n.subtotal_cents),
            "taxCents": int(n.tax_cents),
            "totalCents": int(n.total_cents),
            "status": n.status,
            "accrualEntryId": str(n.accrual_entry_id) if n.accrual_entry_id else None,
            "reimbursementEntryId": str(n.reimbursement_entry_id) if n.reimbursement_entry_id else None,
            "reimbursedBankAccountId": str(n.reimbursed_bank_account_id) if n.reimbursed_bank_account_id else None,
            "reimbursedAt": n.reimbursed_at.isoformat() if n.reimbursed_at else None,
        }
        for n in NoteFraisEmploye.objects.filter(entreprise=entreprise).order_by("-date", "-created_at")
    ]
    if comp.get("expenseClaims") != notes_frais_sql:
        comp["expenseClaims"] = notes_frais_sql

    opps_sql = [
        {
            "id": str(o.id),
            "code": o.code,
            "title": o.title,
            "customerId": str(o.customer_id) if o.customer_id else None,
            "prospectName": o.prospect_name,
            "prospectEmail": o.prospect_email,
            "prospectPhone": o.prospect_phone,
            "stage": o.stage,
            "estimatedAmountCents": int(o.estimated_amount_cents),
            "currency": o.currency,
            "probabilityPercent": int(o.probability_percent),
            "expectedCloseDate": o.expected_close_date.isoformat(),
            "notes": o.notes,
            "convertedDocId": str(o.converted_doc_id) if o.converted_doc_id else None,
            "createdAt": o.created_at.isoformat() if o.created_at else timezone.now().isoformat(),
        }
        for o in OpportuniteCrm.objects.filter(entreprise=entreprise).order_by("-created_at")
    ]
    if comp.get("crmOpportunities") != opps_sql:
        comp["crmOpportunities"] = opps_sql

    contrats_sql = [
        {
            "id": str(c.id),
            "number": c.number,
            "title": c.title,
            "customerId": str(c.customer_id),
            "startDate": c.start_date.isoformat(),
            "endDate": c.end_date.isoformat(),
            "valueCents": int(c.value_cents),
            "currency": c.currency,
            "billingFrequency": c.billing_frequency,
            "autoRenew": bool(c.auto_renew),
            "status": c.status,
            "notes": c.notes,
            "createdAt": c.created_at.isoformat() if c.created_at else timezone.now().isoformat(),
        }
        for c in ContratClient.objects.filter(entreprise=entreprise).order_by("-start_date", "-created_at")
    ]
    if comp.get("crmContracts") != contrats_sql:
        comp["crmContracts"] = contrats_sql

    avis_sql = [
        {
            "id": str(a.id),
            "customerId": str(a.customer_id),
            "customerName": a.customer_name,
            "rating": int(a.rating),
            "comment": a.comment,
            "source": a.source,
            "date": a.date.isoformat(),
            "isPublished": bool(a.is_published),
        }
        for a in AvisClient.objects.filter(entreprise=entreprise).order_by("-date", "-created_at")
    ]
    if comp.get("customerReviews") != avis_sql:
        comp["customerReviews"] = avis_sql

    centres_sql = [
        {
            "id": str(c.id),
            "code": c.code,
            "name": c.name,
            "type": c.type,
            "isActive": bool(c.is_active),
        }
        for c in CentreCout.objects.filter(entreprise=entreprise).order_by("code")
    ]
    if comp.get("costCenters") != centres_sql:
        comp["costCenters"] = centres_sql

    taux_change_sql = [
        {
            "currency": t.currency,
            "rateToBase": float(t.rate_to_base),
            "updatedAt": t.updated_at.isoformat() if t.updated_at else timezone.now().isoformat(),
        }
        for t in TauxChange.objects.filter(entreprise=entreprise).order_by("currency")
    ]
    if comp.get("exchangeRates") != taux_change_sql:
        comp["exchangeRates"] = taux_change_sql

    regles_auto_sql = [
        {
            "id": str(r.id),
            "name": r.name,
            "trigger": r.trigger,
            "thresholdValue": int(r.threshold_value),
            "actionLabel": r.action_label,
            "notifyEmail": r.notify_email,
            "isActive": bool(r.is_active),
            "lastTriggeredCount": int(r.last_triggered_count),
        }
        for r in RegleAutomatisation.objects.filter(entreprise=entreprise).order_by("name")
    ]
    if comp.get("workflowRules") != regles_auto_sql:
        comp["workflowRules"] = regles_auto_sql

    pjs_sql = [
        {
            "id": str(p.id),
            "fileName": p.file_name,
            "fileType": p.file_type,
            "sizeBytes": int(p.size_bytes),
            "fiscalYear": p.fiscal_year,
            "uploadedAt": p.created_at.isoformat() if p.created_at else timezone.now().isoformat(),
            "uploadedBy": p.uploaded_by,
            "linkedType": p.linked_type or None,
            "linkedId": p.linked_id or None,
            "linkedLabel": p.linked_label or None,
            "extractedVendor": p.extracted_vendor or None,
            "extractedDate": p.extracted_date.isoformat() if p.extracted_date else None,
            "extractedAmountCents": int(p.extracted_amount_cents) if p.extracted_amount_cents is not None else None,
            "extractedTaxCents": int(p.extracted_tax_cents) if p.extracted_tax_cents is not None else None,
        }
        for p in PieceJointe.objects.filter(entreprise=entreprise).order_by("-created_at")
    ]
    if comp.get("attachments") != pjs_sql:
        comp["attachments"] = pjs_sql

    sessions_pos_sql = [
        projeter_session_caisse_snapshot(s)
        for s in SessionCaisse.objects.filter(entreprise=entreprise).order_by("-opened_at")[:50]
    ]
    if comp.get("posSessions") != sessions_pos_sql:
        comp["posSessions"] = sessions_pos_sql

    mouvements_caisse_sql = [
        {
            "id": str(m.id),
            "sessionId": str(m.session_id),
            "targetSessionId": str(m.target_session_id) if m.target_session_id else None,
            "type": m.type,
            "amountCents": int(m.amount_cents),
            "currency": m.currency,
            "reason": m.reason,
            "reference": m.reference or "",
            "cashierId": m.cashier_id or "",
            "cashierName": m.cashier_name or "",
            "createdAt": m.created_at.isoformat() if m.created_at else timezone.now().isoformat(),
        }
        for m in MouvementCaisse.objects.filter(entreprise=entreprise).order_by("-created_at")[:100]
    ]
    if comp.get("posCashMovements") != mouvements_caisse_sql:
        comp["posCashMovements"] = mouvements_caisse_sql

    promos_sql = [
        {
            "id": str(pr.id),
            "code": pr.code,
            "name": pr.name,
            "type": pr.type,
            "value": float(pr.value) if pr.type == Promotion.TypePromo.PERCENTAGE else int(pr.value),
            "currency": pr.currency,
            "minSubtotalCents": int(pr.min_subtotal_cents or 0),
            "validFrom": pr.valid_from.isoformat() if pr.valid_from else None,
            "validTo": pr.valid_to.isoformat() if pr.valid_to else None,
            "isActive": bool(pr.is_active),
            "createdAt": pr.created_at.isoformat() if pr.created_at else None,
        }
        for pr in Promotion.objects.filter(entreprise=entreprise).order_by("-created_at")
    ]
    if comp.get("posPromotions") != promos_sql:
        comp["posPromotions"] = promos_sql

    grilles_sql = [
        projeter_grille_tarifaire_snapshot(g)
        for g in GrilleTarifaire.objects.filter(entreprise=entreprise).order_by("name", "-created_at")
    ]
    if comp.get("posPriceLists") != grilles_sql:
        comp["posPriceLists"] = grilles_sql

    postes_sql = [
        projeter_poste_caisse_snapshot(pc)
        for pc in PosteCaisse.objects.filter(entreprise=entreprise).order_by("code", "name")
    ]
    if comp.get("posRegisters") != postes_sql:
        comp["posRegisters"] = postes_sql

    lots_sql = [
        projeter_lot_stock_snapshot(lot)
        for lot in LotStock.objects.filter(entreprise=entreprise).order_by("expiry_date", "batch_number")[:500]
    ]
    if comp.get("stockBatches") != lots_sql:
        comp["stockBatches"] = lots_sql

    transferts_sql = [
        {
            "id": str(tr.id),
            "number": tr.number,
            "date": tr.date.isoformat(),
            "sourceWarehouseId": str(tr.source_warehouse_id),
            "destWarehouseId": str(tr.dest_warehouse_id),
            "status": tr.status,
            "lines": list(tr.lines or []),
            "notes": tr.notes or "",
            "createdBy": tr.created_by or "",
            "dispatchedAt": tr.dispatched_at.isoformat() if tr.dispatched_at else None,
            "receivedAt": tr.received_at.isoformat() if tr.received_at else None,
            "cancelledAt": tr.cancelled_at.isoformat() if tr.cancelled_at else None,
            "createdAt": tr.created_at.isoformat() if tr.created_at else None,
        }
        for tr in TransfertStock.objects.filter(entreprise=entreprise).order_by("-date", "-created_at")[:100]
    ]
    if comp.get("stockTransfers") != transferts_sql:
        comp["stockTransfers"] = transferts_sql

    inventaires_sql = [
        {
            "id": str(inv.id),
            "number": inv.number,
            "date": inv.date.isoformat(),
            "warehouseId": str(inv.warehouse_id) if inv.warehouse_id else None,
            "status": inv.status,
            "lines": list(inv.lines or []),
            "notes": inv.notes or "",
            "createdBy": inv.created_by or "",
            "reconciledAt": inv.reconciled_at.isoformat() if inv.reconciled_at else None,
            "journalEntryId": str(inv.journal_entry_id) if inv.journal_entry_id else None,
            "createdAt": inv.created_at.isoformat() if inv.created_at else None,
        }
        for inv in CampagneInventaire.objects.filter(entreprise=entreprise).order_by("-date", "-created_at")[:100]
    ]
    if comp.get("inventoryCounts") != inventaires_sql:
        comp["inventoryCounts"] = inventaires_sql

    settings_snapshot = comp.get("settings")
    if isinstance(settings_snapshot, dict):
        steps = settings_snapshot.get("onboardingSteps")
        if not isinstance(steps, dict):
            steps = {}
        steps = {
            "identity": bool(steps.get("identity")),
            "taxes": bool(steps.get("taxes"))
            or any(taux.get("isActive", True) for taux in comp.get("taxRates", []) if isinstance(taux, dict)),
            "bank": bool(steps.get("bank")) or bool(comp.get("bankAccounts")),
            "firstInvoice": bool(steps.get("firstInvoice"))
            or any(
                document.get("type") == "facture" and document.get("status") != "annulée"
                for document in comp.get("salesDocuments", [])
                if isinstance(document, dict)
            ),
            "firstExpense": bool(steps.get("firstExpense"))
            or any(
                document.get("type") in {"depense", "facture_fournisseur"}
                and document.get("status") != "annulée"
                for document in comp.get("purchaseDocuments", [])
                if isinstance(document, dict)
            )
            or any(
                note.get("status") != "refusée"
                for note in comp.get("expenseClaims", [])
                if isinstance(note, dict)
            ),
        }
        settings_snapshot["onboardingSteps"] = steps

    return comp


def synchroniser_entreprise_snapshot_depuis_sql(
    entreprise: Entreprise,
    *,
    supprimer_cles: dict[str, set[str]] | None = None,
) -> None:
    """Met à jour les projections financières du dossier d'entreprise dans EspaceSnapshot(id=1) depuis MySQL."""
    from copy import deepcopy

    snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
    payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
    companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
    cid = str(entreprise.id)
    comp = dict(companies.get(cid) or {}) if isinstance(companies.get(cid), dict) else None
    if comp is None:
        return
    if supprimer_cles:
        for cle_liste, ids_suppr in supprimer_cles.items():
            if isinstance(comp.get(cle_liste), list) and ids_suppr:
                comp[cle_liste] = [
                    x
                    for x in comp[cle_liste]
                    if not (isinstance(x, dict) and str(x.get("id") or "") in ids_suppr)
                ]
    comp = _synchroniser_projections_financieres(entreprise, comp)
    companies[cid] = comp
    payload["companies"] = companies
    snap.payload = payload
    snap.save(update_fields=["payload", "updated_at"])



def construire_utilisateur_snapshot(
    utilisateur: Any,
    *,
    role: str,
    plan_tier: str = "essai_30j",
    langue_defaut: str = "fr",
) -> dict[str, Any]:
    """Formate un Utilisateur Django au format CompteUtilisateur attendu par le frontend."""
    now_iso = timezone.now().isoformat()
    pref_lang = normaliser_langue(getattr(utilisateur, "preferred_language", "") or langue_defaut, repli="fr")
    entry: dict[str, Any] = {
        "id": str(utilisateur.id),
        "name": (getattr(utilisateur, "full_name", "") or getattr(utilisateur, "email", "") or "").strip(),
        "email": (getattr(utilisateur, "email", "") or "").strip().lower(),
        "role": role,
        "isActive": bool(getattr(utilisateur, "is_active", True)),
        "twoFactorEnabled": bool(getattr(utilisateur, "two_factor_enabled", False)),
        "preferredLanguage": pref_lang,
        "hasUsablePassword": bool(utilisateur.has_usable_password()),
        "mustChangePassword": bool(getattr(utilisateur, "must_change_password", False)),
        "lastLoginAt": (
            utilisateur.last_login.isoformat() if getattr(utilisateur, "last_login", None) else now_iso
        ),
        "planTier": plan_tier,
        "authProvider": getattr(utilisateur, "auth_provider", "local") or "local",
    }
    username = (getattr(utilisateur, "username", "") or "").strip()
    if username:
        entry["username"] = username
    phone = (getattr(utilisateur, "phone_e164", "") or getattr(utilisateur, "phone", "") or "").strip()
    if phone:
        entry["phone"] = phone
        entry["phoneE164"] = getattr(utilisateur, "phone_e164", None) or phone
    entry["phoneVerified"] = bool(getattr(utilisateur, "phone_verified", False))
    if getattr(utilisateur, "phone_verified_at", None):
        entry["phoneVerifiedAt"] = utilisateur.phone_verified_at.isoformat()
    if getattr(utilisateur, "password_updated_at", None):
        entry["passwordUpdatedAt"] = utilisateur.password_updated_at.isoformat()
    if getattr(utilisateur, "avatar_data_url", ""):
        entry["avatarDataUrl"] = utilisateur.avatar_data_url
    if getattr(utilisateur, "job_title", ""):
        entry["jobTitle"] = utilisateur.job_title
    if getattr(utilisateur, "bio", ""):
        entry["bio"] = utilisateur.bio
    if getattr(utilisateur, "google_email", ""):
        entry["googleEmail"] = utilisateur.google_email
    if getattr(utilisateur, "google_sub", ""):
        entry["googleSub"] = utilisateur.google_sub
    if getattr(utilisateur, "is_superuser", False):
        entry["isSuperuser"] = True
    if getattr(utilisateur, "is_staff", False):
        entry["isStaff"] = True
    return entry


_RE_AVATAR_DATA_URL = re.compile(
    r"^data:image/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$",
    re.IGNORECASE,
)
_MAX_AVATAR_DATA_URL_LEN = 700_000


def valider_avatar_data_url(brut: Any) -> tuple[bool, str, str]:
    """Valide une image profil en data URL base64 (PNG/JPEG/WebP/GIF, max ~500 Ko)."""
    if brut is None or brut == "":
        return True, "", ""
    if not isinstance(brut, str):
        return False, "", "Valeur avatarDataUrl invalide."
    propre = brut.strip()
    if not propre:
        return True, "", ""
    if len(propre) > _MAX_AVATAR_DATA_URL_LEN:
        return False, "", "Image trop volumineuse (max 500 Ko encodé)."
    if not _RE_AVATAR_DATA_URL.match(propre):
        return (
            False,
            "",
            "Format d’image non pris en charge (PNG, JPEG, WebP ou GIF requis).",
        )
    return True, propre, ""


def construire_superuser_snapshot(utilisateur: Any) -> dict[str, Any]:
    """Formate un superutilisateur Django au format SuperutilisateurPlateforme attendu par le frontend."""
    now_iso = timezone.now().isoformat()
    entry: dict[str, Any] = {
        "id": str(utilisateur.id),
        "name": (getattr(utilisateur, "full_name", "") or getattr(utilisateur, "email", "") or "").strip(),
        "email": (getattr(utilisateur, "email", "") or "").strip().lower(),
        "role": "Superutilisateur plateforme",
        "isSuperuser": bool(getattr(utilisateur, "is_superuser", False)),
        "isStaff": bool(getattr(utilisateur, "is_staff", False)),
        "isActive": bool(getattr(utilisateur, "is_active", True)),
        "authProvider": getattr(utilisateur, "auth_provider", "local") or "local",
        "hasUsablePassword": bool(utilisateur.has_usable_password()),
        "twoFactorEnabled": bool(getattr(utilisateur, "two_factor_enabled", False)),
        "mustChangePassword": bool(getattr(utilisateur, "must_change_password", False)),
        "lastLoginAt": (
            utilisateur.last_login.isoformat() if getattr(utilisateur, "last_login", None) else now_iso
        ),
    }
    username = (getattr(utilisateur, "username", "") or "").strip()
    if username:
        entry["username"] = username
    phone = (getattr(utilisateur, "phone_e164", "") or getattr(utilisateur, "phone", "") or "").strip()
    if phone:
        entry["phone"] = phone
        entry["phoneE164"] = getattr(utilisateur, "phone_e164", None) or phone
    entry["phoneVerified"] = bool(getattr(utilisateur, "phone_verified", False))
    if getattr(utilisateur, "phone_verified_at", None):
        entry["phoneVerifiedAt"] = utilisateur.phone_verified_at.isoformat()
    avatar = (getattr(utilisateur, "avatar_data_url", "") or "").strip()
    if avatar:
        entry["avatarDataUrl"] = avatar
    job_title = (getattr(utilisateur, "job_title", "") or "").strip()
    if job_title:
        entry["jobTitle"] = job_title
    bio = (getattr(utilisateur, "bio", "") or "").strip()
    if bio:
        entry["bio"] = bio
    google_email = (getattr(utilisateur, "google_email", "") or "").strip()
    if google_email:
        entry["googleEmail"] = google_email
    if getattr(utilisateur, "password_updated_at", None):
        entry["passwordUpdatedAt"] = utilisateur.password_updated_at.isoformat()
    return entry


def construire_workspace_minimal_superuser(
    utilisateur: Any,
    source: dict[str, Any] | None = None,
    plateforme_data: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Construit un conteneur workspace léger pour un superutilisateur sans entreprise rattachée."""
    src = source if isinstance(source, dict) else {}
    version = max(3, int(src.get("schemaVersion") or src.get("version") or 3))
    workspace: dict[str, Any] = {
        "version": version,
        "schemaVersion": version,
        "activeCompanyId": "",
        "darkMode": bool(src.get("darkMode", False)),
        "companies": {},
        "platformSuperusers": [construire_superuser_snapshot(utilisateur)],
    }
    if isinstance(plateforme_data, dict):
        workspace["platform"] = plateforme_data
    elif isinstance(src.get("platform"), dict):
        workspace["platform"] = src["platform"]
    if isinstance(src.get("plans"), list):
        workspace["plans"] = src["plans"]
    return workspace


def construire_invitations_snapshot_depuis_sql(entreprise: Entreprise) -> list[dict[str, Any]]:
    invitations = (
        InvitationUtilisateur.objects.select_related("entreprise")
        .filter(entreprise=entreprise)
        .order_by("-created_at")
    )
    return [
        {
            "id": str(invitation.id),
            "code": invitation.code,
            "email": invitation.email,
            "recipientName": invitation.recipient_name,
            "role": invitation.role,
            "companyId": str(entreprise.id),
            "companyName": entreprise.name,
            "invitedByName": invitation.invited_by_name,
            "createdAt": (
                invitation.created_at.isoformat()
                if invitation.created_at
                else timezone.now().isoformat()
            ),
            "expiresAt": invitation.expires_at.isoformat() if invitation.expires_at else "",
            "status": invitation.status,
            "hasActiveMembership": MembreEntreprise.objects.filter(
                entreprise=entreprise,
                utilisateur__email__iexact=invitation.email,
                is_active=True,
            ).exists(),
            **({"acceptedAt": invitation.accepted_at.isoformat()} if invitation.accepted_at else {}),
        }
        for invitation in invitations
    ]


def construire_settings_snapshot_depuis_sql(
    entreprise: Entreprise,
    existing_settings: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Projette les paramètres Entreprise depuis SQL en priorité absolue."""
    cid = str(entreprise.id)
    secondaires = list(entreprise.secondary_currencies or [])
    if not secondaires:
        secondaires = ["USD"] if (entreprise.primary_currency or "USD") != "USD" else ["EUR"]
    base = dict(existing_settings or {}) if isinstance(existing_settings, dict) else {}
    steps_stockees = (
        entreprise.onboarding_steps
        if isinstance(getattr(entreprise, "onboarding_steps", None), dict)
        else {}
    )
    steps_snapshot = (
        existing_settings.get("onboardingSteps")
        if isinstance(existing_settings, dict)
        and isinstance(existing_settings.get("onboardingSteps"), dict)
        else {}
    )
    identite_configuree = bool(
        (entreprise.name or "").strip()
        and (entreprise.country_code or entreprise.country or "").strip()
        and (entreprise.address or entreprise.city or "").strip()
        and (entreprise.primary_currency or "").strip()
        and (entreprise.fiscal_year_label or "").strip()
    )
    base.update(
        {
            "id": cid,
            "name": entreprise.name,
            "sector": entreprise.sector or "commerce",
            "countryCode": entreprise.country_code or "",
            "country": entreprise.country or "",
            "city": entreprise.city or "",
            "address": entreprise.address or "",
            "phone": entreprise.phone or "",
            "email": entreprise.email or "",
            "nif": entreprise.nif or "",
            "registreCommerce": getattr(entreprise, "registre_commerce", "") or "",
            "primaryCurrency": entreprise.primary_currency or "USD",
            "secondaryCurrencies": secondaires,
            "locale": entreprise.locale or "fr-FR",
            "language": normaliser_langue(entreprise.language or "fr", repli="fr"),
            "timezone": entreprise.timezone or "UTC",
            "dateFormat": entreprise.date_format or "DD/MM/YYYY",
            "countryPackCode": entreprise.country_pack_code or "INTL_IFRS",
            "accountingStandard": entreprise.accounting_standard or "IFRS_SME",
            "taxIdLabel": entreprise.tax_id_label or "Tax ID / NIF",
            "indirectTaxLabel": entreprise.indirect_tax_label or "TVA",
            "taxAuthorityName": entreprise.tax_authority_name or "Administration fiscale",
            "fiscalYearStartMonth": int(entreprise.fiscal_year_start_month or 1),
            "fiscalYearLabel": entreprise.fiscal_year_label or "",
            "costingMethod": getattr(entreprise, "costing_method", "FIFO") or "FIFO",
            "expenseApprovalThresholdCents": int(getattr(entreprise, "expense_approval_threshold_cents", 0) or 0),
            "invoicePrefix": getattr(entreprise, "invoice_prefix", "FAC") or "FAC",
            "quotePrefix": getattr(entreprise, "quote_prefix", "DEV") or "DEV",
            "billPrefix": getattr(entreprise, "bill_prefix", "ACH") or "ACH",
            "defaultInvoiceTerms": getattr(entreprise, "default_invoice_terms", "") or "",
            "defaultLegalMentions": getattr(entreprise, "default_legal_mentions", "") or "",
            "brandColor": getattr(entreprise, "brand_color", "#2563EB") or "#2563EB",
            "logoDataUrl": (getattr(entreprise, "logo_data_url", "") or "").strip(),
            "onboardingCompleted": bool(getattr(entreprise, "onboarding_completed", False)),
            "onboardingSteps": {
                "identity": bool(
                    steps_stockees.get("identity")
                    or steps_snapshot.get("identity")
                    or identite_configuree
                ),
                "taxes": bool(steps_stockees.get("taxes") or steps_snapshot.get("taxes")),
                "bank": bool(steps_stockees.get("bank") or steps_snapshot.get("bank")),
                "firstInvoice": bool(
                    steps_stockees.get("firstInvoice") or steps_snapshot.get("firstInvoice")
                ),
                "firstExpense": bool(
                    steps_stockees.get("firstExpense") or steps_snapshot.get("firstExpense")
                ),
            },
            "posPaymentMethodsConfig": (
                entreprise.pos_payment_methods_config
                if isinstance(getattr(entreprise, "pos_payment_methods_config", None), list)
                else []
            ),
            "notificationPreferences": (
                entreprise.notification_preferences
                if isinstance(getattr(entreprise, "notification_preferences", None), dict)
                else {}
            ),
        }
    )
    return base


def construire_dossier_snapshot_depuis_sql(
    entreprise: Entreprise,
    utilisateur: Any | None = None,
    *,
    role: str = "Propriétaire",
    plan_tier: str = "essai_30j",
    abonnement: AbonnementEntreprise | None = None,
    paiement: Any | None = None,
    periode: PeriodeFiscale | None = None,
) -> dict[str, Any]:
    """Construit un DossierEntreprise minimal compatible avec migrerInstantaneEspace côté frontend."""
    cid = str(entreprise.id)
    periodes_list: list[dict[str, Any]] = []
    periodes_sql = (
        [periode]
        if periode is not None
        else list(PeriodeFiscale.objects.filter(entreprise=entreprise).order_by("-start_date")[:12])
    )
    for per in periodes_sql:
        start_iso = per.start_date.isoformat() if hasattr(per.start_date, "isoformat") else str(per.start_date)
        end_iso = per.end_date.isoformat() if hasattr(per.end_date, "isoformat") else str(per.end_date)
        locked_iso = (
            per.locked_at.isoformat() if hasattr(per.locked_at, "isoformat") else str(per.locked_at)
        ) if per.locked_at else None
        periodes_list.append(
            {
                "id": str(per.id),
                "name": per.name,
                "startDate": start_iso,
                "endDate": end_iso,
                "isLocked": bool(per.is_locked),
                **({"lockedAt": locked_iso} if locked_iso else {}),
            }
        )

    users_list: list[dict[str, Any]] = []
    membres_sql = list(entreprise.membres.select_related("utilisateur").filter(is_active=True))
    seen_ids: set[str] = set()
    for m in membres_sql:
        uid = str(m.utilisateur_id)
        seen_ids.add(uid)
        users_list.append(
            construire_utilisateur_snapshot(
                m.utilisateur,
                role=m.role,
                plan_tier=m.plan_tier or plan_tier,
                langue_defaut=entreprise.language or "fr",
            )
        )
    if utilisateur is not None and str(utilisateur.id) not in seen_ids:
        users_list.append(
            construire_utilisateur_snapshot(
                utilisateur,
                role=role,
                plan_tier=plan_tier,
                langue_defaut=entreprise.language or "fr",
            )
        )

    sub_obj = abonnement
    if sub_obj is None:
        sub_obj = AbonnementEntreprise.objects.filter(entreprise=entreprise).first()
    sub_data = AbonnementEntrepriseSerializer(sub_obj).data if sub_obj is not None else None
    peut_gerer_facturation = bool(
        getattr(utilisateur, "is_superuser", False)
        or role in {"Propriétaire", "Administrateur"}
    )
    payments_data = (
        [PaiementAbonnementSerializer(paiement).data]
        if paiement is not None and peut_gerer_facturation
        else []
    )

    settings_dict = construire_settings_snapshot_depuis_sql(entreprise)

    dossier: dict[str, Any] = {
        "settings": settings_dict,
        **({"subscription": sub_data} if sub_data is not None else {}),
        "payments": payments_data,
        "subscriptionHistory": [],
        "accounts": [],
        "journalEntries": [],
        "fiscalPeriods": periodes_list,
        "invitations": (
            construire_invitations_snapshot_depuis_sql(entreprise)
            if role in {"Propriétaire", "Administrateur"}
            or getattr(utilisateur, "is_superuser", False)
            else []
        ),
        "taxRates": [],
        "taxDeclarations": [],
        "customers": [],
        "vendors": [],
        "products": [],
        "inventoryMovements": [],
        "salesDocuments": [],
        "customerPayments": [],
        "purchaseDocuments": [],
        "vendorPayments": [],
        "bankAccounts": [],
        "bankTransactions": [],
        "bankRules": [],
        "bankReconciliations": [],
        "checks": [],
        "employees": [],
        "payRuns": [],
        "leaveRequests": [],
        "projects": [],
        "timeEntries": [],
        "fixedAssets": [],
        "budgets": [],
        "costCenters": [],
        "locations": [
            {
                "id": f"loc_{cid}_1",
                "code": "SUC-01",
                "name": "Siège Principal",
                "city": entreprise.city or "",
                "isDefault": True,
                "isActive": True,
            }
        ],
        "warehouses": [
            {
                "id": f"wh_{cid}_1",
                "code": "ENT-01",
                "name": "Entrepôt Principal",
                "city": entreprise.city or "",
                "isDefault": True,
                "isActive": True,
            }
        ],
        "customFieldDefs": [],
        "recurringTemplates": [],
        "purchaseOrders": [],
        "goodsReceipts": [],
        "deferredSchedules": [],
        "workflowRules": [],
        "expenseClaims": [],
        "savedReports": [],
        "attachments": [],
        "integrations": [],
        "users": users_list,
        "auditLogs": [],
        "exchangeRates": [],
        "accountantChecklist": [],
        "accountantComments": [],
        "crmOpportunities": [],
        "crmContracts": [],
        "customerReviews": [],
        "internalTasks": [],
        "posSessions": [],
        "posCashMovements": [],
        "posPromotions": [],
        "posPriceLists": [],
        "posRegisters": [],
        "stockBatches": [],
        "stockTransfers": [],
        "inventoryCounts": [],
    }
    return dossier


def enregistrer_entreprise_dans_snapshot(
    entreprise: Entreprise,
    utilisateur: Any | None = None,
    *,
    role: str = "Propriétaire",
    plan_tier: str = "essai_30j",
    abonnement: AbonnementEntreprise | None = None,
    paiement: Any | None = None,
    periode: PeriodeFiscale | None = None,
    set_active: bool = True,
) -> dict[str, Any]:
    """Ajoute ou met à jour l'entreprise dans EspaceSnapshot(id=1) sans écraser les autres dossiers."""
    snap, _ = EspaceSnapshot.objects.get_or_create(id=1)
    payload = dict(snap.payload) if isinstance(snap.payload, dict) else {}
    companies = dict(payload.get("companies") or {}) if isinstance(payload.get("companies"), dict) else {}
    cid = str(entreprise.id)
    if cid not in companies or not isinstance(companies.get(cid), dict):
        companies[cid] = construire_dossier_snapshot_depuis_sql(
            entreprise,
            utilisateur,
            role=role,
            plan_tier=plan_tier,
            abonnement=abonnement,
            paiement=paiement,
            periode=periode,
        )
    elif utilisateur is not None:
        comp = dict(companies[cid])
        users_comp = list(comp.get("users") or [])
        uid_str = str(utilisateur.id)
        email_u = (getattr(utilisateur, "email", "") or "").strip().lower()
        if not any(
            isinstance(u, dict)
            and (str(u.get("id") or "") == uid_str or (email_u and str(u.get("email") or "").strip().lower() == email_u))
            for u in users_comp
        ):
            users_comp.append(
                construire_utilisateur_snapshot(
                    utilisateur,
                    role=role,
                    plan_tier=plan_tier,
                    langue_defaut=entreprise.language or "fr",
                )
            )
            comp["users"] = users_comp
            companies[cid] = comp

    cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
    payload.setdefault("version", 3)
    payload.setdefault("schemaVersion", 3)
    payload.setdefault("darkMode", False)
    payload["platform"] = PlateformeConfigSerializer(cfg).data
    payload["companies"] = companies
    if set_active or not payload.get("activeCompanyId"):
        payload["activeCompanyId"] = cid

    snap.schema_version = int(payload.get("schemaVersion") or 3)
    snap.payload = payload
    snap.save(update_fields=["schema_version", "payload", "updated_at"])
    return payload


def assurer_entreprises_utilisateur_dans_snapshot(
    utilisateur: Any,
    appartenances: list[Any],
) -> dict[str, Any] | None:
    """Garantit que toutes les entreprises SQL d'un utilisateur existent dans EspaceSnapshot."""
    if not appartenances:
        return None

    snap, _ = EspaceSnapshot.objects.get_or_create(id=1)
    payload = dict(snap.payload) if isinstance(snap.payload, dict) else {}
    companies = dict(payload.get("companies") or {}) if isinstance(payload.get("companies"), dict) else {}
    modifie = False

    for m in appartenances:
        cid = str(m.entreprise_id)
        if cid not in companies:
            companies[cid] = construire_dossier_snapshot_depuis_sql(
                m.entreprise,
                utilisateur,
                role=m.role,
                plan_tier=m.plan_tier or "essai_30j",
            )
            modifie = True
            comp = dict(companies[cid])
        else:
            comp = dict(companies[cid]) if isinstance(companies[cid], dict) else {}
            membres_actifs = [
                membre
                for membre in m.entreprise.membres.select_related("utilisateur")
                .filter(is_active=True)
                .order_by("joined_at", "id")
                if getattr(membre.utilisateur, "is_active", True)
            ]
            users_sql = [
                construire_utilisateur_snapshot(
                    membre.utilisateur,
                    role=membre.role,
                    plan_tier=membre.plan_tier or "essai_30j",
                    langue_defaut=m.entreprise.language or "fr",
                )
                for membre in membres_actifs
            ]
            if comp.get("users") != users_sql:
                comp["users"] = users_sql
                companies[cid] = comp
                modifie = True
            settings_sql = construire_settings_snapshot_depuis_sql(
                m.entreprise,
                comp.get("settings") if isinstance(comp.get("settings"), dict) else None,
            )
            if comp.get("settings") != settings_sql:
                comp["settings"] = settings_sql
                companies[cid] = comp
                modifie = True
            invitations_sql = construire_invitations_snapshot_depuis_sql(m.entreprise)
            if comp.get("invitations") != invitations_sql:
                comp["invitations"] = invitations_sql
                companies[cid] = comp
                modifie = True
        comp_avant = dict(comp)
        comp = _synchroniser_projections_financieres(m.entreprise, comp)
        if comp != comp_avant:
            companies[cid] = comp
            modifie = True

    if not companies:
        return None

    if modifie:
        cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
        payload.setdefault("version", 3)
        payload.setdefault("schemaVersion", 3)
        payload.setdefault("darkMode", False)
        payload["platform"] = PlateformeConfigSerializer(cfg).data
        payload["companies"] = companies
        if not payload.get("activeCompanyId") or payload["activeCompanyId"] not in companies:
            if getattr(utilisateur, "last_active_company_id", None) and str(utilisateur.last_active_company_id) in companies:
                payload["activeCompanyId"] = str(utilisateur.last_active_company_id)
            else:
                payload["activeCompanyId"] = next(iter(companies))
        snap.schema_version = int(payload.get("schemaVersion") or 3)
        snap.payload = payload
        snap.save(update_fields=["schema_version", "payload", "updated_at"])
        return payload

    return payload


def synchroniser_langue_utilisateur_depuis_snapshot(utilisateur: Any, payload: dict[str, Any]) -> None:
    """Reporte la langue préférée choisie dans le snapshot vers Utilisateur.preferred_language."""
    if not utilisateur or not getattr(utilisateur, "is_authenticated", False):
        return
    companies = payload.get("companies")
    if not isinstance(companies, dict):
        return
    uid_str = str(utilisateur.id)
    email_u = (getattr(utilisateur, "email", "") or "").strip().lower()
    active_cid = str(payload.get("activeCompanyId") or "")
    ordre = [active_cid] + [cid for cid in companies if cid != active_cid]
    for cid in ordre:
        comp = companies.get(cid)
        if not isinstance(comp, dict):
            continue
        for u in comp.get("users") or []:
            if not isinstance(u, dict):
                continue
            if str(u.get("id") or "") == uid_str or (
                email_u and str(u.get("email") or "").strip().lower() == email_u
            ):
                pref = str(u.get("preferredLanguage") or "").strip().lower()
                if pref in {"fr", "en", "ht", "es"} and getattr(utilisateur, "preferred_language", "") != pref:
                    utilisateur.preferred_language = pref
                    utilisateur.save(update_fields=["preferred_language"])
                return
