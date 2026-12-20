"""Endpoint atomique et idempotent d'encaissement Caisse (POS) avec support synchro hors-ligne."""
from __future__ import annotations

from copy import deepcopy
from datetime import date as date_cls
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import json
import logging
import re
import uuid

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.db import transaction
from django.utils import timezone
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.banque.models import CompteBancaire, TransactionBancaire
from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.models import Entrepot, Entreprise, EspaceSnapshot, JournalAudit, TauxChange, TauxTaxe
from apps.noyau.permissions import ROLES_VENTES_SUPERVISION
from apps.noyau.services_snapshot import (
    _projeter_ecriture_comptable,
    _projeter_entrepot,
    _projeter_transaction_bancaire,
)
from apps.utilisateurs.services_telephone import extraire_ip_cliente
from .views import _remplacer_references_client_snapshot

from .models import (
    Client,
    DocumentVente,
    EncaissementClient,
    GrilleTarifaire,
    LigneDocumentVente,
    LotStock,
    MouvementCaisse,
    MouvementStock,
    PosteCaisse,
    Produit,
    Promotion,
    SessionCaisse,
)
from .permissions import PeutGererVentes
from .services import construire_projection_document_vente, generer_prochain_numero_document_vente
from .services_stock import (
    appliquer_mouvement_stock_sql,
    deduire_lots_fefo_sql,
    inserer_projections_dans_snapshot,
    projeter_client_snapshot,
    projeter_grille_tarifaire_snapshot,
    projeter_lot_stock_snapshot,
    projeter_mouvement_stock_snapshot,
    projeter_poste_caisse_snapshot,
    projeter_produit_snapshot,
    resoudre_compte_sql,
    resoudre_entrepot_sql,
    resoudre_produit_ou_creer_depuis_snapshot,
    resoudre_taux_sql,
    restaurer_lots_sql,
)

logger_pos = logging.getLogger(__name__)
_POS_TX_ID_RE = re.compile(r"^[A-Za-z0-9_-]{6,80}$")
_EMAIL_POS_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
_METHODES_AUTORISEES = {
    "especes": EncaissementClient.ModePaiement.ESPECES,
    "carte": EncaissementClient.ModePaiement.CARTE,
    "mobile_money": EncaissementClient.ModePaiement.MOBILE_MONEY,
    "virement": EncaissementClient.ModePaiement.VIREMENT,
    "cheque": EncaissementClient.ModePaiement.CHEQUE,
}
_METHODES_POS_TOUTES = set(_METHODES_AUTORISEES.keys()) | {"credit_client"}


def _parse_uuid(valeur) -> uuid.UUID | None:
    if not valeur:
        return None
    try:
        return uuid.UUID(str(valeur).strip())
    except (ValueError, TypeError, AttributeError):
        return None


def _parse_date_iso(valeur) -> date_cls:
    if isinstance(valeur, str):
        brut = valeur.strip()[:10]
        try:
            return date_cls.fromisoformat(brut)
        except ValueError:
            pass
    return timezone.localdate()


def _parse_decimal(valeur, defaut: Decimal = Decimal("0")) -> Decimal:
    try:
        d = Decimal(str(valeur))
        if not d.is_finite():
            return defaut
        return d
    except (InvalidOperation, TypeError, ValueError):
        return defaut


def _arrondir_centimes(valeur: Decimal) -> int:
    return int(valeur.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _trouver_compte_snapshot(accounts: list, codes: tuple[str, ...], fallback_type: str | None = None, mot_cle: str | None = None) -> dict | None:
    par_code = {str(a.get("code") or "").strip(): a for a in accounts if isinstance(a, dict)}
    for c in codes:
        if c in par_code:
            return par_code[c]
    if mot_cle:
        mk = mot_cle.lower()
        for a in accounts:
            if not isinstance(a, dict):
                continue
            if fallback_type and a.get("type") != fallback_type:
                continue
            if mk in str(a.get("name") or "").lower():
                return a
    if fallback_type:
        for a in accounts:
            if isinstance(a, dict) and a.get("type") == fallback_type:
                return a
    return None


def _trouver_compte_sql(entreprise: Entreprise, codes: tuple[str, ...]) -> CompteComptable | None:
    for code in codes:
        compte = CompteComptable.objects.filter(entreprise=entreprise, code=code).first()
        if compte:
            return compte
    return None


def _obtenir_taux_vers_base(
    entreprise: Entreprise,
    comp_snap: dict,
    devise_src: str,
    devise_base: str,
    taux_fallback: Decimal = Decimal("0"),
) -> Decimal:
    d_src = str(devise_src or devise_base).strip().upper()[:3]
    d_base = str(devise_base or "USD").strip().upper()[:3]
    if d_src == d_base:
        return Decimal("1")
    tx_sql = TauxChange.objects.filter(entreprise=entreprise, currency__iexact=d_src).first()
    if tx_sql is not None and Decimal(tx_sql.rate_to_base or 0) > 0:
        return Decimal(str(tx_sql.rate_to_base))
    for r in comp_snap.get("exchangeRates") or []:
        if isinstance(r, dict) and str(r.get("currency") or "").strip().upper() == d_src:
            t = _parse_decimal(r.get("rateToBase"), Decimal("0"))
            if t > 0:
                return t
    if taux_fallback > 0:
        return taux_fallback
    return Decimal("0")


def _resoudre_compte_banque(
    entreprise: Entreprise,
    bank_accounts_snap: list,
    methode_cle: str,
    req_bank_id: str = "",
) -> tuple[CompteBancaire | None, dict | None, str]:
    compte_bq_sql = None
    bank_uid = _parse_uuid(req_bank_id)
    if bank_uid:
        compte_bq_sql = CompteBancaire.objects.filter(entreprise=entreprise, id=bank_uid).first()
    if compte_bq_sql is None:
        type_pref = (
            CompteBancaire.TypeCompte.CAISSE
            if methode_cle == "especes"
            else (
                CompteBancaire.TypeCompte.MOBILE_MONEY
                if methode_cle == "mobile_money"
                else CompteBancaire.TypeCompte.COURANT
            )
        )
        compte_bq_sql = (
            CompteBancaire.objects.filter(entreprise=entreprise, type=type_pref).first()
            or CompteBancaire.objects.filter(entreprise=entreprise).first()
        )
    compte_bq_snap = None
    if req_bank_id:
        compte_bq_snap = next(
            (b for b in bank_accounts_snap if isinstance(b, dict) and str(b.get("id")) == req_bank_id),
            None,
        )
    if compte_bq_snap is None and bank_accounts_snap:
        type_pref_str = (
            "caisse" if methode_cle == "especes" else ("mobile_money" if methode_cle == "mobile_money" else "courant")
        )
        compte_bq_snap = next(
            (b for b in bank_accounts_snap if isinstance(b, dict) and b.get("type") == type_pref_str),
            bank_accounts_snap[0] if isinstance(bank_accounts_snap[0], dict) else None,
        )
    bank_snap_id = str(
        (compte_bq_sql.id if compte_bq_sql else None)
        or (compte_bq_snap.get("id") if compte_bq_snap else None)
        or uuid.uuid4()
    )
    return compte_bq_sql, compte_bq_snap, bank_snap_id


def _normaliser_balance_devise(entry: dict | None) -> dict:
    e = entry if isinstance(entry, dict) else {}
    opening = int(e.get("openingFloatCents") or 0)
    cash_sales = int(e.get("cashSalesCents") or 0)
    other_sales = int(e.get("otherSalesCents") or 0)
    refunds_cash = int(e.get("refundsCashCents") or 0)
    cash_in = int(e.get("cashInCents") or 0)
    cash_out = int(e.get("cashOutCents") or 0)
    tr_in = int(e.get("cashTransfersInCents") or 0)
    tr_out = int(e.get("cashTransfersOutCents") or 0)
    expected = opening + cash_sales + cash_in + tr_in - refunds_cash - cash_out - tr_out
    res = {
        "openingFloatCents": opening,
        "cashSalesCents": cash_sales,
        "otherSalesCents": other_sales,
        "refundsCashCents": refunds_cash,
        "cashInCents": cash_in,
        "cashOutCents": cash_out,
        "cashTransfersInCents": tr_in,
        "cashTransfersOutCents": tr_out,
        "expectedCashCents": expected,
    }
    if e.get("countedCashCents") is not None:
        res["countedCashCents"] = int(e["countedCashCents"])
    if e.get("varianceCents") is not None:
        res["varianceCents"] = int(e["varianceCents"])
    return res


def _appliquer_delta_balance_session(session: SessionCaisse, devise_cur: str, updates: dict[str, int]) -> None:
    cur = str(devise_cur or "USD").strip().upper()[:3]
    balances = dict(getattr(session, "balances_by_currency", None) or {})
    entry = _normaliser_balance_devise(balances.get(cur))
    for k, delta in updates.items():
        if k in entry:
            entry[k] = max(0, int(entry[k]) + int(delta))
    entry["expectedCashCents"] = (
        entry["openingFloatCents"]
        + entry["cashSalesCents"]
        + entry["cashInCents"]
        + entry["cashTransfersInCents"]
        - entry["refundsCashCents"]
        - entry["cashOutCents"]
        - entry["cashTransfersOutCents"]
    )
    balances[cur] = entry
    session.balances_by_currency = balances


def projeter_session_caisse_snapshot(session: SessionCaisse) -> dict:
    blind_open = bool(getattr(session, "blind_close", False) and session.status == SessionCaisse.Statut.OUVERTE)
    raw_balances = dict(getattr(session, "balances_by_currency", None) or {})
    balances_proj = {}
    for cur_k, cur_v in raw_balances.items():
        norm = _normaliser_balance_devise(cur_v)
        if blind_open:
            norm["expectedCashCents"] = None
            norm["varianceCents"] = None
        balances_proj[cur_k] = norm

    return {
        "id": str(session.id),
        "cashierId": session.cashier_id,
        "cashierName": session.cashier_name,
        "registerId": str(session.register_id) if getattr(session, "register_id", None) else None,
        "registerName": getattr(session, "register_name", "") or "",
        "blindClose": bool(getattr(session, "blind_close", False)),
        "expectedCashHidden": blind_open,
        "bankAccountId": str(session.bank_account_id) if session.bank_account_id else None,
        "warehouseId": str(session.warehouse_id) if session.warehouse_id else None,
        "status": session.status,
        "openedAt": session.opened_at.isoformat() if session.opened_at else None,
        "closedAt": session.closed_at.isoformat() if session.closed_at else None,
        "openingFloatCents": int(session.opening_float_cents or 0),
        "expectedCashCents": None if blind_open else int(session.expected_cash_cents or 0),
        "countedCashCents": int(session.counted_cash_cents) if session.counted_cash_cents is not None else None,
        "varianceCents": None if blind_open else int(session.variance_cents or 0),
        "cashSalesCents": int(session.cash_sales_cents or 0),
        "otherSalesCents": int(session.other_sales_cents or 0),
        "refundsCashCents": int(session.refunds_cash_cents or 0),
        "cashInCents": int(session.cash_in_cents or 0),
        "cashOutCents": int(session.cash_out_cents or 0),
        "cashTransfersOutCents": int(session.cash_transfers_out_cents or 0),
        "cashTransfersInCents": int(session.cash_transfers_in_cents or 0),
        "balancesByCurrency": balances_proj,
        "ticketsCount": int(session.tickets_count or 0),
        "notes": session.notes or "",
        "varianceJournalEntryId": str(session.variance_journal_entry_id) if session.variance_journal_entry_id else None,
        "reconciledAt": session.reconciled_at.isoformat() if getattr(session, "reconciled_at", None) else None,
        "reconciledByName": getattr(session, "reconciled_by_name", "") or "",
        "reconciledNotes": getattr(session, "reconciled_notes", "") or "",
        "createdAt": session.created_at.isoformat() if session.created_at else None,
    }


def projeter_mouvement_caisse_snapshot(mvt: MouvementCaisse) -> dict:
    return {
        "id": str(mvt.id),
        "sessionId": str(mvt.session_id),
        "targetSessionId": str(mvt.target_session_id) if mvt.target_session_id else None,
        "type": mvt.type,
        "amountCents": int(mvt.amount_cents),
        "currency": mvt.currency,
        "reason": mvt.reason,
        "reference": mvt.reference or "",
        "cashierId": mvt.cashier_id or "",
        "cashierName": mvt.cashier_name or "",
        "createdAt": mvt.created_at.isoformat() if mvt.created_at else timezone.now().isoformat(),
    }


def projeter_promotion_snapshot(pr: Promotion) -> dict:
    return {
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


def _upsert_session_caisse_snapshot(comp_snap: dict, session: SessionCaisse) -> None:
    liste = list(comp_snap.get("posSessions") or [])
    proj = projeter_session_caisse_snapshot(session)
    comp_snap["posSessions"] = [proj] + [
        s for s in liste if not (isinstance(s, dict) and str(s.get("id") or "") == proj["id"])
    ]


class PosEncaisserView(APIView):
    """Encaisse une vente comptoir (POS) : reçu de vente, sortie de stock, encaissement et écriture comptable."""

    permission_classes = [PeutGererVentes]

    @transaction.atomic
    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        membre = request.membre_entreprise
        entreprise = Entreprise.objects.select_for_update().get(pk=membre.entreprise_id)
        cid = str(entreprise.id)

        pos_tx_id = str(body.get("posTxId") or "").strip()
        if not _POS_TX_ID_RE.match(pos_tx_id):
            return Response(
                {"ok": False, "detail": "Identifiant de transaction POS invalide (6 à 80 caractères alphanumériques)."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        lignes_brutes = body.get("lines")
        if not isinstance(lignes_brutes, list) or len(lignes_brutes) == 0:
            return Response(
                {"ok": False, "detail": "Le panier est vide : ajoutez au moins un article avant d'encaisser."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if len(lignes_brutes) > 200:
            return Response(
                {"ok": False, "detail": "Un ticket POS ne peut pas dépasser 200 lignes."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        methode_cle = str(body.get("paymentMethod") or "especes").strip().lower()
        if methode_cle not in _METHODES_POS_TOUTES:
            return Response(
                {"ok": False, "detail": "Mode de paiement non supporté."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        peut_modifier_prix = bool(
            getattr(request.user, "is_superuser", False) or membre.role in ROLES_VENTES_SUPERVISION
        )
        canal_label = str(body.get("paymentChannelLabel") or "").strip()[:60]
        promo_code_req = str(body.get("promoCode") or "").strip().upper()[:40]

        remise_panier_pct = _parse_decimal(body.get("cartDiscountPercent", 0))
        if remise_panier_pct < 0 or remise_panier_pct > 100:
            return Response(
                {"ok": False, "detail": "La remise globale doit être comprise entre 0 % et 100 %."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        date_vente = _parse_date_iso(body.get("date") or body.get("occurredAt"))
        tag_idempotence = f"[POS:{pos_tx_id}]"

        # 1. Vérification d'idempotence (sécurise la synchronisation hors-ligne contre les doublons)
        snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        companies_snap = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        comp_snap = dict(companies_snap.get(cid) or {}) if isinstance(companies_snap.get(cid), dict) else {}

        doc_existant = (
            DocumentVente.objects.filter(entreprise=entreprise, notes__contains=tag_idempotence).first()
        )
        if doc_existant is not None:
            cf_sync = doc_existant.custom_fields if isinstance(doc_existant.custom_fields, dict) else {}
            return Response(
                {
                    "ok": True,
                    "alreadySynced": True,
                    "posTxId": pos_tx_id,
                    "documentId": str(doc_existant.id),
                    "receiptNumber": doc_existant.number,
                    "date": doc_existant.date.isoformat(),
                    "subtotalCents": doc_existant.subtotal_cents,
                    "discountTotalCents": doc_existant.discount_total_cents,
                    **({"promoCode": cf_sync.get("promoCode")} if cf_sync.get("promoCode") else {}),
                    **(
                        {"promoDiscountCents": int(cf_sync["promoDiscountCents"])}
                        if cf_sync.get("promoDiscountCents")
                        else {}
                    ),
                    "taxTotalCents": doc_existant.tax_total_cents,
                    "totalCents": doc_existant.total_cents,
                    "paidCents": doc_existant.paid_cents,
                    "creditBalanceCents": max(0, int(doc_existant.total_cents) - int(doc_existant.paid_cents)),
                    "currency": doc_existant.currency,
                },
                status=status.HTTP_200_OK,
            )

        for d_snap in comp_snap.get("salesDocuments") or []:
            if not isinstance(d_snap, dict):
                continue
            cf = d_snap.get("customFields") if isinstance(d_snap.get("customFields"), dict) else {}
            if cf.get("posTxId") == pos_tx_id or tag_idempotence in str(d_snap.get("notes") or ""):
                tot_s = int(d_snap.get("totalCents") or 0)
                paid_s = int(d_snap.get("paidCents") or 0)
                return Response(
                    {
                        "ok": True,
                        "alreadySynced": True,
                        "posTxId": pos_tx_id,
                        "documentId": str(d_snap.get("id") or ""),
                        "receiptNumber": str(d_snap.get("number") or ""),
                        "date": str(d_snap.get("date") or date_vente.isoformat()),
                        "subtotalCents": int(d_snap.get("subtotalCents") or 0),
                        "discountTotalCents": int(d_snap.get("discountTotalCents") or 0),
                        **({"promoCode": cf.get("promoCode")} if cf.get("promoCode") else {}),
                        **(
                            {"promoDiscountCents": int(cf["promoDiscountCents"])}
                            if cf.get("promoDiscountCents")
                            else {}
                        ),
                        "taxTotalCents": int(d_snap.get("taxTotalCents") or 0),
                        "totalCents": tot_s,
                        "paidCents": paid_s,
                        "creditBalanceCents": max(0, tot_s - paid_s),
                        "currency": str(d_snap.get("currency") or entreprise.primary_currency or "USD"),
                    },
                    status=status.HTTP_200_OK,
                )

        # 2. Résolution devise transactionnelle, taux de change, client et grille tarifaire
        primary_devise = str(
            (comp_snap.get("settings") or {}).get("primaryCurrency")
            or entreprise.primary_currency
            or "USD"
        ).upper()[:3]
        tx_devise_raw = str(body.get("txCurrency") or body.get("currency") or primary_devise).strip().upper()[:3]
        devise = tx_devise_raw or primary_devise
        fx_tx_to_base = (
            Decimal("1")
            if devise == primary_devise
            else _obtenir_taux_vers_base(
                entreprise,
                comp_snap,
                devise,
                primary_devise,
                _parse_decimal(body.get("exchangeRate"), Decimal("0")),
            )
        )
        if fx_tx_to_base <= 0:
            return Response(
                {
                    "ok": False,
                    "detail": f"Taux de change introuvable pour la devise {devise}. Configurez-le dans les paramètres de change.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        customer_id_raw = str(body.get("customerId") or "").strip()
        customer_name_raw = str(body.get("customerName") or "").strip()[:180]
        client_sql = None
        client_uid = _parse_uuid(customer_id_raw)
        if client_uid:
            client_sql = Client.objects.filter(entreprise=entreprise, id=client_uid).first()

        customers_snap = list(comp_snap.get("customers") or [])
        client_snap_id = customer_id_raw
        client_snap_nom = customer_name_raw
        if not client_sql and customer_id_raw:
            for c_s in customers_snap:
                if isinstance(c_s, dict) and str(c_s.get("id")) == customer_id_raw:
                    client_snap_nom = str(c_s.get("name") or client_snap_nom or "Client au comptoir")
                    code_s = str(c_s.get("code") or "").strip()[:32]
                    if code_s:
                        client_sql = Client.objects.filter(entreprise=entreprise, code=code_s).first()
                    if not client_sql:
                        client_sql = Client.objects.create(
                            entreprise=entreprise,
                            code=code_s or f"CL-{uuid.uuid4().hex[:6].upper()}",
                            name=client_snap_nom[:180],
                            email=str(c_s.get("email") or "")[:254],
                            phone=str(c_s.get("phone") or "")[:60],
                            currency=devise,
                            payment_terms_days=0,
                            category=Client.Categorie.PARTICULIER,
                        )
                    break

        client_comptoir_cree = False
        if client_sql is None:
            client_sql = Client.objects.filter(entreprise=entreprise, code="CPT-POS").first()
            if client_sql is None:
                client_sql = Client.objects.create(
                    entreprise=entreprise,
                    code="CPT-POS",
                    name="Client au comptoir",
                    currency=devise,
                    payment_terms_days=0,
                    category=Client.Categorie.PARTICULIER,
                    notes="Client générique créé automatiquement pour les ventes comptoir (POS).",
                )
                client_comptoir_cree = True
            client_snap_id = str(client_sql.id)
            client_snap_nom = client_sql.name
            if not any(isinstance(c, dict) and (str(c.get("id")) == client_snap_id or c.get("code") == "CPT-POS") for c in customers_snap):
                customers_snap.append(
                    {
                        "id": client_snap_id,
                        "code": client_sql.code,
                        "name": client_sql.name,
                        "email": "",
                        "phone": "",
                        "address": "",
                        "city": "",
                        "paymentTermsDays": 0,
                        "currency": devise,
                        "defaultTaxId": "",
                        "category": "particulier",
                        "isActive": True,
                        "createdAt": timezone.now().isoformat(),
                    }
                )
        else:
            if not client_snap_id:
                client_snap_id = str(client_sql.id)
            if not client_snap_nom:
                client_snap_nom = client_sql.name
            ancien_client_id = client_snap_id
            client_snap_id = str(client_sql.id)
            if ancien_client_id != client_snap_id:
                for client_snapshot in customers_snap:
                    if isinstance(client_snapshot, dict) and str(client_snapshot.get("id") or "") == ancien_client_id:
                        client_snapshot["id"] = client_snap_id
                _remplacer_references_client_snapshot(comp_snap, ancien_client_id, client_snap_id)

        # Résolution éventuelle d'une grille tarifaire (PriceList)
        price_list_id_req = str(body.get("priceListId") or "").strip()
        grille_active: dict | None = None
        fx_pl_to_tx = Decimal("1")
        if price_list_id_req:
            pl_uid = _parse_uuid(price_list_id_req)
            pl_sql = (
                GrilleTarifaire.objects.filter(entreprise=entreprise, id=pl_uid).first()
                if pl_uid
                else None
            )
            pl_snap = next(
                (
                    g
                    for g in (comp_snap.get("posPriceLists") or [])
                    if isinstance(g, dict) and str(g.get("id") or "") == price_list_id_req
                ),
                None,
            )
            pl_obj = projeter_grille_tarifaire_snapshot(pl_sql) if pl_sql is not None else pl_snap
            if not pl_obj or not pl_obj.get("isActive", True):
                return Response(
                    {"ok": False, "detail": "La grille tarifaire sélectionnée est introuvable ou inactive."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            pl_from = str(pl_obj.get("validFrom") or "").strip()[:10]
            pl_to = str(pl_obj.get("validTo") or "").strip()[:10]
            date_iso_pl = date_vente.isoformat()
            if (pl_from and date_iso_pl < pl_from) or (pl_to and date_iso_pl > pl_to):
                return Response(
                    {"ok": False, "detail": f"La grille tarifaire « {pl_obj.get('name')} » n'est pas valide à cette date."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            pl_cur = str(pl_obj.get("currency") or primary_devise).strip().upper()[:3]
            fx_pl_to_base = _obtenir_taux_vers_base(entreprise, comp_snap, pl_cur, primary_devise, Decimal("1")) or Decimal("1")
            fx_pl_to_tx = fx_pl_to_base / fx_tx_to_base
            grille_active = pl_obj

        # 3. Calcul serveur autoritaire des lignes, remises, taxes et coûts de stock
        products_snap = list(comp_snap.get("products") or [])
        produits_snap_par_id = {
            str(p.get("id")): p for p in products_snap if isinstance(p, dict) and p.get("id")
        }
        produits_snap_par_sku = {
            str(p.get("sku") or "").strip().lower(): p
            for p in products_snap
            if isinstance(p, dict) and str(p.get("sku") or "").strip()
        }
        taxes_snap_par_id = {
            str(tx.get("id")): tx
            for tx in (comp_snap.get("taxRates") or [])
            if isinstance(tx, dict) and tx.get("id")
        }

        lignes_calculees = []
        overridden_lines = []
        subtotal_cents = 0
        discount_lignes_cents = 0
        cout_stock_total_cents = 0

        for idx, lb in enumerate(lignes_brutes):
            if not isinstance(lb, dict):
                return Response(
                    {"ok": False, "detail": f"Ligne {idx + 1} invalide."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            qty = _parse_decimal(lb.get("quantity"), Decimal("0"))
            if qty <= 0 or qty > Decimal("100000"):
                return Response(
                    {"ok": False, "detail": f"Quantité invalide à la ligne {idx + 1}."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            disc_pct = _parse_decimal(lb.get("discountPercent", 0))
            if disc_pct < 0 or disc_pct > 100:
                return Response(
                    {"ok": False, "detail": f"Remise invalide à la ligne {idx + 1}."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            prod_id_raw = str(lb.get("productId") or "").strip()
            sku_raw = str(lb.get("sku") or "").strip()

            prod_sql = resoudre_produit_ou_creer_depuis_snapshot(
                entreprise,
                prod_id_raw,
                sku=sku_raw,
                comp_snap=comp_snap,
            )
            prod_snap = produits_snap_par_id.get(prod_id_raw) or (
                produits_snap_par_sku.get(sku_raw.lower()) if sku_raw else None
            )
            if prod_sql is not None and prod_snap is not None:
                prod_snap["id"] = str(prod_sql.id)

            variant_id_raw = str(lb.get("variantId") or "").strip()
            variant_label_raw = str(lb.get("variantLabel") or "").strip()
            matched_variant = None
            if variant_id_raw:
                vars_source = (
                    (prod_sql.variants if prod_sql is not None else None)
                    or (prod_snap.get("variants") if isinstance(prod_snap, dict) else None)
                    or []
                )
                for v_cand in vars_source:
                    if isinstance(v_cand, dict) and str(v_cand.get("id") or "").strip() == variant_id_raw:
                        matched_variant = v_cand
                        break

            # Prix catalogue + gestion RBAC de la modification manuelle en caisse
            has_requested_price = lb.get("unitPriceCents") is not None and str(lb.get("unitPriceCents")).strip() != ""
            requested_price_cents = 0
            if has_requested_price:
                try:
                    requested_price_cents = int(round(float(lb.get("unitPriceCents"))))
                except (TypeError, ValueError):
                    return Response(
                        {"ok": False, "detail": f"Prix unitaire invalide à la ligne {idx + 1}."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                if requested_price_cents < 0:
                    return Response(
                        {"ok": False, "detail": f"Le prix unitaire ne peut pas être négatif (ligne {idx + 1})."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

            if prod_sql is not None:
                catalog_base_cents = max(
                    0,
                    int(
                        matched_variant["salePriceCents"]
                        if matched_variant and matched_variant.get("salePriceCents") is not None
                        else prod_sql.sale_price_cents
                    ),
                )
                unit_cost_cents = max(
                    0,
                    int(
                        matched_variant["purchaseCostCents"]
                        if matched_variant and matched_variant.get("purchaseCostCents") is not None
                        else prod_sql.purchase_cost_cents
                    ),
                )
                var_lbl = str((matched_variant or {}).get("label") or variant_label_raw).strip()
                desc_def = f"{prod_sql.name} — {var_lbl}" if var_lbl else prod_sql.name
                description = str(lb.get("description") or desc_def).strip()[:255] or desc_def
                track_inv = bool(prod_sql.track_inventory and prod_sql.type != Produit.TypeProduit.SERVICE)
                tax_id_ref = str(lb.get("taxRateId") or prod_sql.tax_rate_id or "").strip()
            elif prod_snap is not None:
                catalog_base_cents = max(
                    0,
                    int(
                        matched_variant["salePriceCents"]
                        if matched_variant and matched_variant.get("salePriceCents") is not None
                        else (prod_snap.get("salePriceCents") or 0)
                    ),
                )
                unit_cost_cents = max(
                    0,
                    int(
                        matched_variant["purchaseCostCents"]
                        if matched_variant and matched_variant.get("purchaseCostCents") is not None
                        else (prod_snap.get("purchaseCostCents") or 0)
                    ),
                )
                var_lbl = str((matched_variant or {}).get("label") or variant_label_raw).strip()
                desc_def = f"{prod_snap.get('name') or 'Article'} — {var_lbl}" if var_lbl else (prod_snap.get("name") or "Article")
                description = str(lb.get("description") or desc_def).strip()[:255]
                track_inv = bool(prod_snap.get("trackInventory") and prod_snap.get("type") != "service")
                tax_id_ref = str(lb.get("taxRateId") or prod_snap.get("taxRateId") or "").strip()
            else:
                var_lbl = variant_label_raw
                catalog_base_cents = requested_price_cents if has_requested_price else 0
                unit_cost_cents = 0
                description = str(lb.get("description") or "Article divers").strip()[:255] or "Article divers"
                track_inv = False
                tax_id_ref = str(lb.get("taxRateId") or "").strip()

            # Application éventuelle de la grille tarifaire + conversion vers tx_devise
            est_catalogue = prod_sql is not None or prod_snap is not None
            if est_catalogue:
                prod_key = str(prod_sql.id) if prod_sql is not None else prod_id_raw
                item_prices_pl = (grille_active.get("itemPrices") or {}) if isinstance(grille_active, dict) else {}
                if grille_active and prod_key in item_prices_pl and item_prices_pl.get(prod_key) is not None:
                    pl_item_cents = max(0, int(item_prices_pl[prod_key]))
                    catalog_price_cents = _arrondir_centimes(Decimal(pl_item_cents) * fx_pl_to_tx)
                else:
                    prix_base_apres_grille = Decimal(catalog_base_cents)
                    if grille_active and _parse_decimal(grille_active.get("discountPercent"), Decimal("0")) > 0:
                        pl_disc = min(Decimal("100"), max(Decimal("0"), _parse_decimal(grille_active.get("discountPercent"))))
                        prix_base_apres_grille = prix_base_apres_grille * (Decimal("100") - pl_disc) / Decimal("100")
                    catalog_price_cents = (
                        _arrondir_centimes(prix_base_apres_grille)
                        if devise == primary_devise
                        else _arrondir_centimes(prix_base_apres_grille / fx_tx_to_base)
                    )
            else:
                catalog_price_cents = catalog_base_cents

            # Validation des numéros de série si suivi par série activé
            serials_req = lb.get("serialNumbers")
            serials_clean: list[str] = []
            if isinstance(serials_req, list):
                serials_clean = [str(s).strip()[:80] for s in serials_req if str(s or "").strip()]
            if prod_sql is not None and getattr(prod_sql, "track_serials", False):
                if qty != int(qty) or len(set(serials_clean)) != int(qty):
                    return Response(
                        {
                            "ok": False,
                            "detail": (
                                f"Veuillez saisir {int(qty)} numéro(s) de série unique(s) pour « {prod_sql.name} »."
                            ),
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            batch_number_req = str(lb.get("batchNumber") or "").strip()[:64]

            is_catalog_override = bool(
                est_catalogue
                and (
                    bool(lb.get("priceOverridden"))
                    or (has_requested_price and requested_price_cents != catalog_price_cents)
                )
            )
            if is_catalog_override and not peut_modifier_prix:
                return Response(
                    {
                        "ok": False,
                        "detail": (
                            "Accès refusé : seuls les responsables des ventes, comptables et "
                            "administrateurs peuvent modifier le prix unitaire en caisse."
                        ),
                    },
                    status=status.HTTP_403_FORBIDDEN,
                )
            unit_price_cents = requested_price_cents if (is_catalog_override and has_requested_price) else catalog_price_cents
            price_overridden = bool(est_catalogue and unit_price_cents != catalog_price_cents)
            if price_overridden:
                overridden_lines.append(
                    {
                        "description": description,
                        "originalCents": catalog_price_cents,
                        "newCents": unit_price_cents,
                    }
                )

            taux_pct = Decimal("0")
            tax_sql = resoudre_taux_sql(entreprise, tax_id_ref, comp_snap=comp_snap) if tax_id_ref else None
            tax_uid = tax_sql.id if tax_sql else _parse_uuid(tax_id_ref)
            if tax_sql is not None and tax_sql.is_active and not getattr(tax_sql, "is_withholding", False):
                taux_pct = Decimal(str(tax_sql.rate_percent or 0))
            if taux_pct == 0 and tax_id_ref and tax_id_ref in taxes_snap_par_id:
                tx_s = taxes_snap_par_id[tax_id_ref]
                if tx_s.get("isActive", True) and not tx_s.get("isWithholding", False):
                    taux_pct = _parse_decimal(tx_s.get("ratePercent", 0))

            brut_ligne = _arrondir_centimes(qty * Decimal(unit_price_cents))
            remise_ligne = _arrondir_centimes(Decimal(brut_ligne) * disc_pct / Decimal("100"))
            net_ligne_avant_panier = max(0, brut_ligne - remise_ligne)

            subtotal_cents += brut_ligne
            discount_lignes_cents += remise_ligne

            lignes_calculees.append(
                {
                    "id": f"line_{uuid.uuid4().hex[:10]}",
                    "product_sql": prod_sql,
                    "product_snap": prod_snap,
                    "product_id_snap": str(prod_sql.id) if prod_sql else (str(prod_snap.get("id")) if prod_snap else None),
                    "variant_id": str((matched_variant or {}).get("id") or variant_id_raw) or None,
                    "variant_label": var_lbl or None,
                    "batch_number": batch_number_req,
                    "serial_numbers": serials_clean,
                    "description": description,
                    "qty": qty,
                    "unit_price_cents": unit_price_cents,
                    "original_unit_price_cents": catalog_price_cents,
                    "price_overridden": price_overridden,
                    "unit_cost_cents": unit_cost_cents,
                    "discount_percent": disc_pct,
                    "tax_id_ref": str(tax_uid) if tax_uid else tax_id_ref,
                    "tax_uid": tax_uid,
                    "tax_sql": tax_sql,
                    "taux_pct": taux_pct,
                    "track_inv": track_inv,
                    "brut_cents": brut_ligne,
                    "net_avant_panier_cents": net_ligne_avant_panier,
                }
            )

        net_avant_remise_panier = max(0, subtotal_cents - discount_lignes_cents)
        remise_manuelle_panier_cents = _arrondir_centimes(
            Decimal(net_avant_remise_panier) * remise_panier_pct / Decimal("100")
        )

        # Validation & calcul serveur autoritaire du code promotionnel
        promo_applied_code = ""
        promo_discount_cents = 0
        if promo_code_req:
            promo_sql = Promotion.objects.filter(entreprise=entreprise, code__iexact=promo_code_req).first()
            promo_snap = next(
                (
                    pr
                    for pr in (comp_snap.get("posPromotions") or [])
                    if isinstance(pr, dict) and str(pr.get("code") or "").strip().upper() == promo_code_req
                ),
                None,
            )
            promo_obj = projeter_promotion_snapshot(promo_sql) if promo_sql is not None else promo_snap
            if not promo_obj or not promo_obj.get("isActive", True):
                return Response(
                    {"ok": False, "detail": f"Code promotionnel « {promo_code_req} » introuvable ou inactif."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            v_from = str(promo_obj.get("validFrom") or "").strip()[:10]
            v_to = str(promo_obj.get("validTo") or "").strip()[:10]
            date_iso = date_vente.isoformat()
            if v_from and date_iso < v_from:
                return Response(
                    {"ok": False, "detail": f"Le code promo « {promo_code_req} » n'est pas encore actif."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if v_to and date_iso > v_to:
                return Response(
                    {"ok": False, "detail": f"Le code promo « {promo_code_req} » est expiré."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            fx_promo_base = _obtenir_taux_vers_base(
                entreprise,
                comp_snap,
                str(promo_obj.get("currency") or primary_devise),
                primary_devise,
                Decimal("1"),
            ) or Decimal("1")
            fx_promo = fx_promo_base / fx_tx_to_base
            min_sub_cents = _arrondir_centimes(
                Decimal(int(promo_obj.get("minSubtotalCents") or 0)) * fx_promo
            )
            base_apres_remise_manuelle = max(0, net_avant_remise_panier - remise_manuelle_panier_cents)
            if min_sub_cents > 0 and base_apres_remise_manuelle < min_sub_cents:
                return Response(
                    {
                        "ok": False,
                        "detail": f"Sous-total insuffisant pour le code « {promo_code_req} » (minimum {min_sub_cents / 100:.2f} {devise}).",
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            promo_val = _parse_decimal(promo_obj.get("value"), Decimal("0"))
            if str(promo_obj.get("type") or "").upper() == "PERCENTAGE":
                pct = min(Decimal("100"), max(Decimal("0"), promo_val))
                promo_discount_cents = min(
                    base_apres_remise_manuelle,
                    _arrondir_centimes(Decimal(base_apres_remise_manuelle) * pct / Decimal("100")),
                )
            else:
                promo_discount_cents = min(
                    base_apres_remise_manuelle,
                    max(0, _arrondir_centimes(promo_val * fx_promo)),
                )
            promo_applied_code = promo_code_req

        # Points de fidélité utilisés en caisse (1 pt = 1,00 unité en devise de base = 100 cts base)
        try:
            loyalty_pts_req = max(0, int(body.get("loyaltyPointsRedeemed") or 0))
        except (TypeError, ValueError):
            loyalty_pts_req = 0
        loyalty_points_used = 0
        loyalty_discount_cents = 0
        if loyalty_pts_req > 0:
            if client_sql.code == "CPT-POS":
                return Response(
                    {"ok": False, "detail": "Le client générique au comptoir ne dispose pas de points de fidélité."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            solde_pts = int(getattr(client_sql, "loyalty_points", 0) or 0)
            if loyalty_pts_req > solde_pts:
                return Response(
                    {"ok": False, "detail": f"Points de fidélité insuffisants (disponible : {solde_pts})."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            reste_net_tx = max(0, net_avant_remise_panier - remise_manuelle_panier_cents - promo_discount_cents)
            reste_net_base = (
                reste_net_tx
                if devise == primary_devise
                else _arrondir_centimes(Decimal(reste_net_tx) * fx_tx_to_base)
            )
            loyalty_points_used = min(loyalty_pts_req, reste_net_base // 100)
            if loyalty_points_used > 0:
                base_remise_fid = loyalty_points_used * 100
                loyalty_discount_cents = min(
                    reste_net_tx,
                    base_remise_fid if devise == primary_devise else _arrondir_centimes(Decimal(base_remise_fid) / fx_tx_to_base),
                )

        remise_panier_cents = min(
            net_avant_remise_panier,
            remise_manuelle_panier_cents + promo_discount_cents + loyalty_discount_cents,
        )
        discount_total_cents = discount_lignes_cents + remise_panier_cents
        tax_total_cents = 0

        for lc in lignes_calculees:
            part_remise_panier = (
                _arrondir_centimes(
                    Decimal(lc["net_avant_panier_cents"]) * Decimal(remise_panier_cents) / Decimal(net_avant_remise_panier)
                )
                if net_avant_remise_panier > 0 and remise_panier_cents > 0
                else 0
            )
            base_taxable = max(0, lc["net_avant_panier_cents"] - part_remise_panier)
            tax_cents = _arrondir_centimes(Decimal(base_taxable) * lc["taux_pct"] / Decimal("100"))
            lc["subtotal_cents"] = base_taxable
            lc["tax_cents"] = tax_cents
            lc["total_cents"] = base_taxable + tax_cents
            tax_total_cents += tax_cents

        net_ht_cents = max(0, subtotal_cents - discount_total_cents)
        total_cents = net_ht_cents + tax_total_cents

        # Règlement simple ou fractionné / multi-devises + crédit client
        paiements_bruts = (
            body.get("payments")
            if isinstance(body.get("payments"), list) and len(body.get("payments")) > 0
            else None
        )
        paiements_normalises: list[dict] = []
        if paiements_bruts:
            if len(paiements_bruts) > 20:
                return Response(
                    {"ok": False, "detail": "Maximum 20 lignes de paiement par ticket."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            for pi, pb in enumerate(paiements_bruts):
                if not isinstance(pb, dict):
                    return Response(
                        {"ok": False, "detail": f"Ligne de règlement #{pi + 1} invalide."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                m = str(pb.get("method") or "").strip().lower()
                if m not in _METHODES_POS_TOUTES:
                    return Response(
                        {"ok": False, "detail": f"Mode de paiement invalide à la ligne de règlement {pi + 1}."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                orig_raw = pb.get("originalAmountCents") if pb.get("originalAmountCents") is not None else pb.get("amountCents")
                try:
                    orig_cents = int(round(float(orig_raw or 0)))
                except (TypeError, ValueError):
                    orig_cents = 0
                if orig_cents <= 0:
                    return Response(
                        {"ok": False, "detail": f"Le montant du règlement #{pi + 1} doit être strictement positif."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                cur_p = str(pb.get("currency") or devise).strip().upper()[:3]
                if cur_p == devise:
                    fx_p_to_tx = Decimal("1")
                else:
                    fx_p_to_base = _obtenir_taux_vers_base(
                        entreprise,
                        comp_snap,
                        cur_p,
                        primary_devise,
                        _parse_decimal(pb.get("exchangeRate"), Decimal("0")),
                    )
                    if fx_p_to_base <= 0:
                        return Response(
                            {
                                "ok": False,
                                "detail": f"Taux de change introuvable pour la devise {cur_p}. Configurez-le dans les paramètres de change.",
                            },
                            status=status.HTTP_400_BAD_REQUEST,
                        )
                    fx_p_to_tx = fx_p_to_base / fx_tx_to_base
                tx_equiv_cents = orig_cents if cur_p == devise else _arrondir_centimes(Decimal(orig_cents) * fx_p_to_tx)
                paiements_normalises.append(
                    {
                        "method": m,
                        "channelLabel": str(pb.get("channelLabel") or "").strip()[:60],
                        "currency": cur_p,
                        "exchangeRate": float(fx_p_to_tx),
                        "originalAmountCents": orig_cents,
                        "amountCents": tx_equiv_cents,
                        "reference": str(pb.get("reference") or "").strip()[:80],
                        "bankAccountId": str(pb.get("bankAccountId") or body.get("bankAccountId") or "").strip(),
                    }
                )
        else:
            amount_tendered_raw = body.get("amountTenderedCents")
            try:
                amount_tendered_single = int(amount_tendered_raw) if amount_tendered_raw is not None else total_cents
            except (TypeError, ValueError):
                amount_tendered_single = total_cents
            if amount_tendered_single < 0:
                return Response(
                    {"ok": False, "detail": "Montant reçu invalide."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if methode_cle == "especes" and amount_tendered_single < total_cents:
                return Response(
                    {"ok": False, "detail": "Le montant reçu en espèces est inférieur au total du ticket."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if total_cents > 0:
                paiements_normalises.append(
                    {
                        "method": methode_cle,
                        "channelLabel": canal_label,
                        "currency": devise,
                        "exchangeRate": 1.0,
                        "originalAmountCents": amount_tendered_single,
                        "amountCents": amount_tendered_single,
                        "reference": "",
                        "bankAccountId": str(body.get("bankAccountId") or "").strip(),
                    }
                )

        cash_tendered_cents = sum(p["amountCents"] for p in paiements_normalises if p["method"] == "especes")
        credit_requested_cents = sum(p["amountCents"] for p in paiements_normalises if p["method"] == "credit_client")
        non_cash_paid_cents = sum(
            p["amountCents"] for p in paiements_normalises if p["method"] not in ("especes", "credit_client")
        )
        total_tendered_all_cents = cash_tendered_cents + non_cash_paid_cents + credit_requested_cents
        if total_cents > 0 and total_tendered_all_cents < total_cents:
            return Response(
                {"ok": False, "detail": "Le montant total des règlements est inférieur au total du ticket."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        change_due_cents = (
            min(cash_tendered_cents, max(0, total_tendered_all_cents - total_cents))
            if cash_tendered_cents > 0
            else 0
        )
        cash_applied_cents = max(0, cash_tendered_cents - change_due_cents)
        credit_balance_cents = min(total_cents, credit_requested_cents)
        paid_cents = max(0, total_cents - credit_balance_cents)
        amount_tendered_cents = total_tendered_all_cents

        # Contrôle crédit client & plafond de crédit
        if credit_balance_cents > 0:
            if client_sql.code == "CPT-POS":
                return Response(
                    {
                        "ok": False,
                        "detail": (
                            "La vente à crédit client est impossible pour le client générique au comptoir. "
                            "Sélectionnez un client enregistré."
                        ),
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if client_sql.credit_limit_cents is not None:
                plafond = max(0, int(client_sql.credit_limit_cents))
                encours_sql = 0
                docs_ouverts = (
                    DocumentVente.objects.filter(
                        entreprise=entreprise,
                        customer=client_sql,
                        type__in=[DocumentVente.TypeDocument.FACTURE, DocumentVente.TypeDocument.RECU_VENTE],
                    )
                    .exclude(status=DocumentVente.Statut.ANNULEE)
                    .values_list("total_cents", "paid_cents")
                )
                for tot_d, pay_d in docs_ouverts:
                    encours_sql += max(0, int(tot_d or 0) - int(pay_d or 0))
                if encours_sql + credit_balance_cents > plafond:
                    return Response(
                        {
                            "ok": False,
                            "code": "credit_limit_exceeded",
                            "detail": (
                                f"Plafond de crédit client dépassé (encours {encours_sql / 100:.2f} + "
                                f"crédit {credit_balance_cents / 100:.2f} > plafond {plafond / 100:.2f} {devise})."
                            ),
                        },
                        status=status.HTTP_409_CONFLICT,
                    )

        methode_principale = (
            paiements_normalises[0]["method"]
            if len(paiements_normalises) == 1
            else next((p["method"] for p in paiements_normalises if p["method"] != "credit_client"), methode_cle)
        )
        canal_principal = (
            " + ".join((p["channelLabel"] or p["method"]) for p in paiements_normalises)[:60]
            if len(paiements_normalises) > 1
            else (paiements_normalises[0]["channelLabel"] or canal_label if paiements_normalises else canal_label)
        )

        # 4. Numérotation contiguë POS-AAAA-XXXX
        numero_recu = generer_prochain_numero_document_vente(entreprise, prefixe="POS", annee=date_vente.year)
        caissier_nom = request.user.full_name or request.user.email
        note_user = str(body.get("notes") or "").strip()[:400]
        note_finale = f"{note_user} {tag_idempotence}".strip() if note_user else f"Vente comptoir POS {tag_idempotence}"

        # Session de caisse ouverte strictement obligatoire et propre au caissier connecté
        session_id_raw = str(body.get("sessionId") or "").strip()
        if not session_id_raw:
            return Response(
                {
                    "ok": False,
                    "code": "session_caisse_requise",
                    "detail": "Aucune session de caisse ouverte. Veuillez ouvrir une caisse avant d'encaisser.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        session_uid = _parse_uuid(session_id_raw)
        if not session_uid:
            return Response(
                {"ok": False, "code": "session_caisse_invalide", "detail": "Identifiant de session de caisse invalide."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        session_sql = (
            SessionCaisse.objects.select_for_update()
            .filter(entreprise=entreprise, id=session_uid, status=SessionCaisse.Statut.OUVERTE)
            .first()
        )
        if session_sql is None:
            return Response(
                {
                    "ok": False,
                    "code": "session_caisse_fermee",
                    "detail": "La session de caisse sélectionnée est fermée ou introuvable.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        if str(session_sql.cashier_id or "") != str(request.user.id):
            return Response(
                {
                    "ok": False,
                    "code": "session_caisse_autre_caissier",
                    "detail": "Cette session de caisse appartient à un autre caissier. Ouvrez votre propre session pour encaisser.",
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        wh_raw = body.get("warehouseId") or (str(session_sql.warehouse_id) if session_sql and session_sql.warehouse_id else None)
        wh_sql = resoudre_entrepot_sql(entreprise, wh_raw, comp_snap=comp_snap)
        wh_uuid = wh_sql.id if wh_sql else _parse_uuid(wh_raw)

        # Parts nettes collectées par ligne de règlement (après déduction du rendu espèces)
        reste_rendu_cash = change_due_cents
        reglements_appliques: list[dict] = []
        for p_item in paiements_normalises:
            if p_item["method"] == "especes" and reste_rendu_cash > 0:
                ded = min(p_item["amountCents"], reste_rendu_cash)
                reste_rendu_cash -= ded
                net_tx = p_item["amountCents"] - ded
                if p_item["currency"] == devise:
                    net_orig = net_tx
                else:
                    fx_pt = _parse_decimal(p_item.get("exchangeRate"), Decimal("1")) or Decimal("1")
                    net_orig = max(0, int(p_item["originalAmountCents"]) - _arrondir_centimes(Decimal(ded) / fx_pt))
                reglements_appliques.append({**p_item, "netAmountCents": net_tx, "netOrigAmountCents": net_orig})
            else:
                reglements_appliques.append(
                    {**p_item, "netAmountCents": p_item["amountCents"], "netOrigAmountCents": p_item["originalAmountCents"]}
                )

        # Programme de fidélité : 1 pt gagné par 100,00 unités payées en devise de base (hors client comptoir)
        loyalty_points_earned = 0
        if client_sql.code != "CPT-POS":
            paid_base_cents = (
                paid_cents
                if devise == primary_devise
                else _arrondir_centimes(Decimal(paid_cents) * fx_tx_to_base)
            )
            loyalty_points_earned = max(0, paid_base_cents // 10_000)
            if loyalty_points_used > 0 or loyalty_points_earned > 0:
                client_sql.loyalty_points = max(
                    0, int(getattr(client_sql, "loyalty_points", 0) or 0) - loyalty_points_used + loyalty_points_earned
                )
                client_sql.save(update_fields=["loyalty_points"])
                customers_snap = [
                    projeter_client_snapshot(client_sql)
                    if isinstance(c, dict) and str(c.get("id") or "") == str(client_sql.id)
                    else c
                    for c in customers_snap
                ]

        payments_custom_json = json.dumps(
            [
                {
                    "method": p_app["method"],
                    "channelLabel": p_app["channelLabel"],
                    "currency": p_app["currency"],
                    "exchangeRate": p_app["exchangeRate"],
                    "originalAmountCents": p_app["originalAmountCents"],
                    "netOrigAmountCents": p_app["netOrigAmountCents"],
                    "amountCents": p_app["amountCents"],
                    **({"reference": p_app["reference"]} if p_app.get("reference") else {}),
                }
                for p_app in reglements_appliques
            ]
        )

        statut_doc_sql = (
            DocumentVente.Statut.PAYEE
            if paid_cents >= total_cents
            else (DocumentVente.Statut.PARTIELLEMENT_PAYEE if paid_cents > 0 else DocumentVente.Statut.ENVOYEE)
        )
        statut_doc_snap = (
            "payée"
            if paid_cents >= total_cents
            else ("partiellement_payée" if paid_cents > 0 else "envoyée")
        )

        custom_fields_doc = {
            "isPos": "true",
            "posTxId": pos_tx_id,
            "paymentMethod": methode_principale,
            "paymentChannelLabel": canal_principal,
            "payments": payments_custom_json,
            "amountTenderedCents": str(amount_tendered_cents),
            "changeDueCents": str(change_due_cents),
            "creditBalanceCents": str(credit_balance_cents),
            **({"promoCode": promo_applied_code, "promoDiscountCents": str(promo_discount_cents)} if promo_applied_code else {}),
            **({"priceListId": str(grille_active["id"]), "priceListName": str(grille_active.get("name") or "")} if grille_active else {}),
            **(
                {
                    "loyaltyPointsRedeemed": str(loyalty_points_used),
                    "loyaltyDiscountCents": str(loyalty_discount_cents),
                }
                if loyalty_points_used > 0
                else {}
            ),
            **({"loyaltyPointsEarned": str(loyalty_points_earned)} if loyalty_points_earned > 0 else {}),
            **({"priceOverridden": "true", "overriddenLines": overridden_lines} if overridden_lines else {}),
            "cashierName": caissier_nom,
            **({"sessionId": str(session_sql.id)} if session_sql else {}),
            **({"warehouseId": str(wh_uuid)} if wh_uuid else {}),
        }

        # Vérification atomique du stock avant toute création de reçu ou mouvement.
        quantites_produits: dict[str, Decimal] = {}
        quantites_variantes: dict[tuple[str, str], Decimal] = {}
        produits_verrouilles: dict[str, Produit] = {}
        for lc in lignes_calculees:
            p = lc["product_sql"]
            if not lc["track_inv"] or p is None:
                continue
            p_verrouille = Produit.objects.select_for_update().get(pk=p.pk)
            pid = str(p_verrouille.id)
            produits_verrouilles[pid] = p_verrouille
            variant_id = str(lc.get("variant_id") or "").strip()
            if variant_id:
                quantites_variantes[(pid, variant_id)] = (
                    quantites_variantes.get((pid, variant_id), Decimal("0")) + lc["qty"]
                )
            else:
                quantites_produits[pid] = quantites_produits.get(pid, Decimal("0")) + lc["qty"]

        for pid, qty_demande in quantites_produits.items():
            p = produits_verrouilles[pid]
            disponible = max(Decimal("0"), Decimal(p.stock_qty) - Decimal(p.reserved_qty or 0))
            if qty_demande > disponible:
                return Response(
                    {
                        "ok": False,
                        "code": "stock_insufficient",
                        "detail": (
                            f"Stock insuffisant pour « {p.name} » "
                            f"(disponible : {disponible}, demandé : {qty_demande})."
                        ),
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

        for (pid, variant_id), qty_demande in quantites_variantes.items():
            p = produits_verrouilles[pid]
            variante = next(
                (
                    v for v in (p.variants or [])
                    if isinstance(v, dict) and str(v.get("id") or "").strip() == variant_id
                ),
                None,
            )
            if variante is not None:
                disponible = max(Decimal("0"), _parse_decimal(variante.get("stockQty"), Decimal("0")))
                if qty_demande > disponible:
                    return Response(
                        {
                            "ok": False,
                            "code": "stock_insufficient",
                            "detail": (
                                f"Stock insuffisant pour « {p.name} » "
                                f"(disponible : {disponible}, demandé : {qty_demande})."
                            ),
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )

        # 5. Création du reçu de vente SQL
        doc = DocumentVente.objects.create(
            entreprise=entreprise,
            type=DocumentVente.TypeDocument.RECU_VENTE,
            number=numero_recu,
            customer=client_sql,
            date=date_vente,
            due_date=date_vente,
            currency=devise,
            exchange_rate=fx_tx_to_base,
            subtotal_cents=subtotal_cents,
            discount_total_cents=discount_total_cents,
            tax_total_cents=tax_total_cents,
            withholding_cents=0,
            shipping_cents=0,
            deposit_applied_cents=0,
            total_cents=total_cents,
            paid_cents=paid_cents,
            status=statut_doc_sql,
            notes=note_finale,
            custom_fields=custom_fields_doc,
        )

        # 6. Lignes + sorties de stock automatiques (+ lots FEFO & séries)
        mouvements_snap_ajoutes = []
        lignes_snap = []
        produits_sql_maj: dict[str, Produit] = {}
        variant_by_line_id: dict[str, dict[str, str]] = {}
        batch_by_line_id: dict[str, list[dict]] = {}
        serials_by_line_id: dict[str, list[str]] = {}
        for lc in lignes_calculees:
            ligne_sql = LigneDocumentVente.objects.create(
                document=doc,
                product=lc["product_sql"],
                description=lc["description"],
                quantity=lc["qty"],
                unit_price_cents=lc["unit_price_cents"],
                discount_percent=lc["discount_percent"],
                tax_rate_id=lc["tax_uid"],
                account_id=(lc["product_sql"].sales_account_id if lc["product_sql"] else None),
                subtotal_cents=lc["subtotal_cents"],
                tax_cents=lc["tax_cents"],
                total_cents=lc["total_cents"],
            )
            if lc.get("variant_id"):
                variant_by_line_id[str(ligne_sql.id)] = {
                    "variantId": lc["variant_id"],
                    "variantLabel": lc.get("variant_label") or "",
                }
            if lc.get("serial_numbers"):
                serials_by_line_id[str(ligne_sql.id)] = list(lc["serial_numbers"])
            alloc_lots: list[dict] = []
            if lc["track_inv"] and lc["product_sql"] is not None and getattr(lc["product_sql"], "track_batches", False):
                alloc_lots = deduire_lots_fefo_sql(
                    entreprise,
                    lc["product_sql"],
                    qty=lc["qty"],
                    warehouse_id=wh_uuid,
                    batch_number=lc.get("batch_number") or "",
                    date_ref=date_vente,
                )
                if alloc_lots:
                    batch_by_line_id[str(ligne_sql.id)] = alloc_lots
            lignes_snap.append(
                {
                    "id": str(ligne_sql.id),
                    "productId": lc["product_id_snap"] or "",
                    **(
                        {
                            "variantId": lc["variant_id"],
                            "variantLabel": lc.get("variant_label") or "",
                        }
                        if lc.get("variant_id")
                        else {}
                    ),
                    **({"batchNumber": alloc_lots[0]["batchNumber"]} if alloc_lots else ({"batchNumber": lc["batch_number"]} if lc.get("batch_number") else {})),
                    **({"serialNumbers": lc["serial_numbers"]} if lc.get("serial_numbers") else {}),
                    "description": lc["description"],
                    "quantity": float(lc["qty"]),
                    "unitPriceCents": lc["unit_price_cents"],
                    **(
                        {
                            "priceOverridden": True,
                            "originalUnitPriceCents": lc["original_unit_price_cents"],
                        }
                        if lc.get("price_overridden")
                        else {}
                    ),
                    "discountPercent": float(lc["discount_percent"]),
                    "taxRateId": lc["tax_id_ref"],
                    "subtotalCents": lc["subtotal_cents"],
                    "taxCents": lc["tax_cents"],
                    "totalCents": lc["total_cents"],
                }
            )
            if lc["track_inv"]:
                cout_ligne = _arrondir_centimes(lc["qty"] * Decimal(lc["unit_cost_cents"]))
                cout_stock_total_cents += cout_ligne
                lc["cout_stock_ligne"] = cout_ligne
                if lc["product_sql"] is not None:
                    p_maj, mvt_sql = appliquer_mouvement_stock_sql(
                        entreprise,
                        lc["product_sql"],
                        type_mvt=MouvementStock.TypeMouvement.SORTIE,
                        qty_delta=-lc["qty"],
                        qty_mouvement=lc["qty"],
                        unit_cost_cents=lc["unit_cost_cents"],
                        total_cost_cents=cout_ligne,
                        date_mvt=date_vente,
                        reference=numero_recu,
                        reason=f"Vente comptoir POS ({client_snap_nom})",
                        warehouse_id=wh_uuid,
                        variant_id=lc.get("variant_id"),
                    )
                    produits_sql_maj[str(p_maj.id)] = p_maj
                    mouvements_snap_ajoutes.append(projeter_mouvement_stock_snapshot(mvt_sql))
                else:
                    mvt_id = f"mvt_{uuid.uuid4().hex[:10]}"
                    if lc["product_snap"] is not None:
                        if lc.get("variant_id") and isinstance(lc["product_snap"].get("variants"), list):
                            somme_v = Decimal("0")
                            for v_s in lc["product_snap"]["variants"]:
                                if isinstance(v_s, dict):
                                    if str(v_s.get("id") or "") == lc["variant_id"]:
                                        v_s["stockQty"] = float(_parse_decimal(v_s.get("stockQty", 0)) - lc["qty"])
                                    somme_v += _parse_decimal(v_s.get("stockQty", 0))
                            lc["product_snap"]["stockQty"] = float(somme_v)
                        else:
                            q_avant = _parse_decimal(lc["product_snap"].get("stockQty", 0))
                            lc["product_snap"]["stockQty"] = float(q_avant - lc["qty"])
                    if lc["product_id_snap"]:
                        mouvements_snap_ajoutes.append(
                            {
                                "id": mvt_id,
                                "date": date_vente.isoformat(),
                                "productId": lc["product_id_snap"],
                                "warehouseId": str(wh_uuid) if wh_uuid else None,
                                "type": "sortie",
                                "qty": float(lc["qty"]),
                                "unitCostCents": lc["unit_cost_cents"],
                                "totalCostCents": cout_ligne,
                                "reference": numero_recu,
                                "reason": f"Vente comptoir POS ({client_snap_nom})",
                            }
                        )
            else:
                lc["cout_stock_ligne"] = 0

        if variant_by_line_id or batch_by_line_id or serials_by_line_id:
            cf_doc = dict(doc.custom_fields or {})
            if variant_by_line_id:
                cf_doc["variantByLineId"] = variant_by_line_id
            if batch_by_line_id:
                cf_doc["batchByLineId"] = batch_by_line_id
            if serials_by_line_id:
                cf_doc["serialsByLineId"] = serials_by_line_id
            doc.custom_fields = cf_doc
            doc.save(update_fields=["custom_fields"])

        # Sync snapshot products list from authoritative SQL states
        if produits_sql_maj:
            updated_products_snap = []
            seen_pids = set()
            for p_s in products_snap:
                if isinstance(p_s, dict) and str(p_s.get("id") or "") in produits_sql_maj:
                    pid_s = str(p_s.get("id"))
                    updated_products_snap.append(projeter_produit_snapshot(produits_sql_maj[pid_s]))
                    seen_pids.add(pid_s)
                else:
                    updated_products_snap.append(p_s)
            for pid_s, p_obj in produits_sql_maj.items():
                if pid_s not in seen_pids:
                    updated_products_snap.insert(0, projeter_produit_snapshot(p_obj))
            products_snap = updated_products_snap

        # 7. Résolution compte caisse / banque principal
        bank_id_raw = str(body.get("bankAccountId") or "").strip()
        bank_accounts_snap = list(comp_snap.get("bankAccounts") or [])
        compte_bq_sql, compte_bq_snap, bank_snap_id = _resoudre_compte_banque(
            entreprise, bank_accounts_snap, methode_principale, bank_id_raw
        )

        # 8. Écriture comptable équilibrée en devise de base (ventilation multi-règlements + créance client ; Crédit Ventes + Taxes ; + CMV/Stock)
        entry_sql = None
        entry_id_str = f"je_{uuid.uuid4().hex[:10]}"
        entry_number = f"VE-{numero_recu}"
        def _vers_base(montant_tx: int) -> int:
            return montant_tx if devise == primary_devise else _arrondir_centimes(Decimal(montant_tx) * fx_tx_to_base)

        if total_cents > 0:
            compte_ventes_defaut = resoudre_compte_sql(entreprise, ("4100", "P4-4100", "7010", "7000", "4000"), comp_snap=comp_snap)
            compte_taxes_defaut = resoudre_compte_sql(entreprise, ("2410", "P4-2410", "4457", "4430", "2200"), comp_snap=comp_snap)
            compte_clients_sql = resoudre_compte_sql(entreprise, ("1200", "P4-1200", "4110", "1120"), comp_snap=comp_snap)

            lignes_ecriture_sql = []
            somme_debits_tx = 0
            somme_debits_base = 0
            for p_app in reglements_appliques:
                net_p_tx = int(p_app.get("netAmountCents") or 0)
                if net_p_tx <= 0:
                    continue
                net_p_base = _vers_base(net_p_tx)
                if p_app["method"] == "credit_client":
                    if compte_clients_sql is not None:
                        somme_debits_tx += net_p_tx
                        somme_debits_base += net_p_base
                        lignes_ecriture_sql.append(
                            {
                                "account": compte_clients_sql,
                                "account_code": compte_clients_sql.code,
                                "account_name": compte_clients_sql.name,
                                "description": f"Créance client POS {numero_recu}",
                                "debit_cents": net_p_base,
                                "credit_cents": 0,
                                "currency": primary_devise,
                                "foreign_amount_cents": net_p_tx,
                                "exchange_rate": fx_tx_to_base,
                                "contact_id": str(client_sql.id),
                                "contact_name": client_snap_nom,
                            }
                        )
                else:
                    bq_l_sql, _, _ = _resoudre_compte_banque(
                        entreprise, bank_accounts_snap, p_app["method"], p_app.get("bankAccountId") or bank_id_raw
                    )
                    c_treso_l = None
                    if bq_l_sql is not None and bq_l_sql.gl_account_id:
                        c_treso_l = CompteComptable.objects.filter(
                            entreprise=entreprise, id=bq_l_sql.gl_account_id
                        ).first()
                    if c_treso_l is None:
                        codes_tr = (
                            ("1010", "5700", "5300", "1000", "1100", "5120")
                            if p_app["method"] == "especes"
                            else ("1100", "1020", "5120", "5200", "1010")
                        )
                        c_treso_l = resoudre_compte_sql(entreprise, codes_tr, comp_snap=comp_snap)
                    if c_treso_l is not None:
                        somme_debits_tx += net_p_tx
                        somme_debits_base += net_p_base
                        est_devise_etr = p_app["currency"] != primary_devise
                        fx_leg_base = (
                            Decimal("1")
                            if not est_devise_etr
                            else (_obtenir_taux_vers_base(entreprise, comp_snap, p_app["currency"], primary_devise, fx_tx_to_base) or fx_tx_to_base)
                        )
                        lignes_ecriture_sql.append(
                            {
                                "account": c_treso_l,
                                "account_code": c_treso_l.code,
                                "account_name": c_treso_l.name,
                                "description": f"Encaissement POS {numero_recu} ({p_app['channelLabel'] or p_app['method']})",
                                "debit_cents": net_p_base,
                                "credit_cents": 0,
                                "currency": primary_devise,
                                "foreign_amount_cents": p_app["netOrigAmountCents"] if est_devise_etr else net_p_base,
                                "exchange_rate": fx_leg_base,
                                "contact_id": str(client_sql.id),
                                "contact_name": client_snap_nom,
                            }
                        )

            if compte_ventes_defaut is None:
                transaction.set_rollback(True)
                return Response(
                    {
                        "ok": False,
                        "code": "comptabilite_non_configuree",
                        "detail": "Aucun compte de ventes par défaut n'est configuré. Configurez le plan comptable avant d'encaisser.",
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if somme_debits_tx != total_cents:
                transaction.set_rollback(True)
                return Response(
                    {
                        "ok": False,
                        "code": "compte_tresorerie_non_configure",
                        "detail": "Les règlements ne peuvent pas être reliés à des comptes de trésorerie ou de créances. Vérifiez le plan comptable et les comptes de caisse.",
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

            if somme_debits_tx == total_cents and compte_ventes_defaut:
                credit_ventes_par_compte: dict[str, tuple[CompteComptable, int]] = {}
                credit_taxes_par_compte: dict[str, tuple[CompteComptable, int]] = {}
                for lc in lignes_calculees:
                    p_sql = lc["product_sql"]
                    c_vente = (
                        resoudre_compte_sql(entreprise, p_sql.sales_account_id, comp_snap=comp_snap)
                        if (p_sql and p_sql.sales_account_id)
                        else None
                    ) or compte_ventes_defaut
                    ht_ligne_base = _vers_base(lc["subtotal_cents"])
                    tax_ligne_base = _vers_base(lc["tax_cents"])
                    c_taxe = None
                    if tax_ligne_base > 0:
                        t_sql = lc.get("tax_sql")
                        if t_sql and t_sql.collected_account_code:
                            c_taxe = resoudre_compte_sql(entreprise, (t_sql.collected_account_code, "2410"), comp_snap=comp_snap)
                        c_taxe = c_taxe or compte_taxes_defaut
                    if tax_ligne_base > 0 and not c_taxe:
                        transaction.set_rollback(True)
                        return Response(
                            {
                                "ok": False,
                                "code": "compte_taxe_non_configure",
                                "detail": "Le compte de taxe collectée n'est pas configuré; la vente n'a pas été comptabilisée.",
                            },
                            status=status.HTTP_400_BAD_REQUEST,
                        )
                    if ht_ligne_base > 0:
                        cle_v = str(c_vente.id)
                        prev_v = credit_ventes_par_compte.get(cle_v)
                        credit_ventes_par_compte[cle_v] = (c_vente, (prev_v[1] if prev_v else 0) + ht_ligne_base)
                    if tax_ligne_base > 0 and c_taxe is not None:
                        cle_t = str(c_taxe.id)
                        prev_t = credit_taxes_par_compte.get(cle_t)
                        credit_taxes_par_compte[cle_t] = (c_taxe, (prev_t[1] if prev_t else 0) + tax_ligne_base)

                # Ajustement d'arrondi (remise panier répartie / FX) pour garantir Débit == Crédit en devise de base
                somme_credits_ca_tx = sum(v for _, v in credit_ventes_par_compte.values()) + sum(
                    v for _, v in credit_taxes_par_compte.values()
                )
                ecart_pos = somme_debits_base - somme_credits_ca_tx
                if ecart_pos != 0:
                    cle_def = str(compte_ventes_defaut.id)
                    prev_def = credit_ventes_par_compte.get(cle_def)
                    nv_def = max(0, (prev_def[1] if prev_def else 0) + ecart_pos)
                    credit_ventes_par_compte[cle_def] = (compte_ventes_defaut, nv_def)

                for c_vente, m_v in credit_ventes_par_compte.values():
                    if m_v <= 0:
                        continue
                    lignes_ecriture_sql.append(
                        {
                            "account": c_vente,
                            "account_code": c_vente.code,
                            "account_name": c_vente.name,
                            "description": f"Vente comptoir {numero_recu}",
                            "debit_cents": 0,
                            "credit_cents": m_v,
                            "currency": primary_devise,
                            "foreign_amount_cents": net_ht_cents if devise != primary_devise else m_v,
                            "exchange_rate": fx_tx_to_base,
                            "contact_id": str(client_sql.id),
                            "contact_name": client_snap_nom,
                        }
                    )
                for c_taxe, m_t in credit_taxes_par_compte.values():
                    if m_t <= 0:
                        continue
                    lignes_ecriture_sql.append(
                        {
                            "account": c_taxe,
                            "account_code": c_taxe.code,
                            "account_name": c_taxe.name,
                            "description": f"Taxe collectée POS {numero_recu}",
                            "debit_cents": 0,
                            "credit_cents": m_t,
                            "currency": primary_devise,
                            "foreign_amount_cents": tax_total_cents if devise != primary_devise else m_t,
                            "exchange_rate": fx_tx_to_base,
                            "contact_id": str(client_sql.id),
                            "contact_name": client_snap_nom,
                        }
                    )

                if cout_stock_total_cents > 0:
                    compte_cmv_def = resoudre_compte_sql(entreprise, ("5100", "P4-5100", "6010", "6031", "5000"), comp_snap=comp_snap)
                    compte_stk_def = resoudre_compte_sql(entreprise, ("1300", "P4-1300", "1400", "3100", "3700"), comp_snap=comp_snap)
                    if not compte_cmv_def or not compte_stk_def:
                        transaction.set_rollback(True)
                        return Response(
                            {
                                "ok": False,
                                "code": "comptes_stock_non_configures",
                                "detail": "Les comptes de coût des ventes et de stock sont requis pour comptabiliser cette sortie.",
                            },
                            status=status.HTTP_400_BAD_REQUEST,
                        )
                    if compte_cmv_def and compte_stk_def:
                        for lc in lignes_calculees:
                            c_ligne = int(lc.get("cout_stock_ligne") or 0)
                            if c_ligne <= 0:
                                continue
                            p_sql = lc["product_sql"]
                            c_cmv = (
                                resoudre_compte_sql(entreprise, p_sql.cogs_account_id, comp_snap=comp_snap)
                                if (p_sql and p_sql.cogs_account_id)
                                else None
                            ) or compte_cmv_def
                            c_stk = (
                                resoudre_compte_sql(entreprise, p_sql.inventory_account_id, comp_snap=comp_snap)
                                if (p_sql and p_sql.inventory_account_id)
                                else None
                            ) or compte_stk_def
                            lignes_ecriture_sql.extend(
                                [
                                    {
                                        "account": c_cmv,
                                        "account_code": c_cmv.code,
                                        "account_name": c_cmv.name,
                                        "description": f"Coût des marchandises vendues {numero_recu}",
                                        "debit_cents": c_ligne,
                                        "credit_cents": 0,
                                        "currency": primary_devise,
                                        "foreign_amount_cents": c_ligne,
                                        "exchange_rate": Decimal("1"),
                                    },
                                    {
                                        "account": c_stk,
                                        "account_code": c_stk.code,
                                        "account_name": c_stk.name,
                                        "description": f"Sortie de stock {numero_recu}",
                                        "debit_cents": 0,
                                        "credit_cents": c_ligne,
                                        "currency": primary_devise,
                                        "foreign_amount_cents": c_ligne,
                                        "exchange_rate": Decimal("1"),
                                    },
                                ]
                            )
                try:
                    entry_sql = EcritureComptable.comptabiliser_avec_lignes(
                        entreprise=entreprise,
                        entry_number=entry_number,
                        date=date_vente,
                        journal="VE",
                        reference=numero_recu,
                        memo=f"Vente comptoir POS — {client_snap_nom}",
                        source_type="document_vente",
                        source_id=str(doc.id),
                        created_by=caissier_nom,
                        lignes_data=lignes_ecriture_sql,
                    )
                    entry_id_str = str(entry_sql.id)
                    doc.journal_entry_id = entry_sql.id
                    doc.save(update_fields=["journal_entry_id"])
                except DjangoValidationError as exc:
                    transaction.set_rollback(True)
                    return Response(
                        {"ok": False, "detail": "; ".join(exc.messages) if hasattr(exc, "messages") else str(exc)},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

        # 9. Encaissements & transactions bancaires SQL (uniquement sur les règlements encaissés hors crédit client)
        non_credit_appliques = [
            p_app for p_app in reglements_appliques if p_app["method"] != "credit_client" and p_app["netAmountCents"] > 0
        ]
        encaissements_proj: list[dict] = []
        btx_proj: list[dict] = []
        for idx_p, p_app in enumerate(non_credit_appliques):
            bq_l_sql, bq_l_snap, bq_l_snap_id = _resoudre_compte_banque(
                entreprise, bank_accounts_snap, p_app["method"], p_app.get("bankAccountId") or bank_id_raw
            )
            suf = f"-{idx_p + 1}" if len(non_credit_appliques) > 1 else ""
            enc_num_l = f"ENC-{numero_recu}{suf}"
            ref_l = p_app.get("reference") or numero_recu
            methode_sql_l = _METHODES_AUTORISEES.get(p_app["method"], EncaissementClient.ModePaiement.ESPECES)
            enc_l_sql = None
            tx_l_sql = None
            if bq_l_sql is not None:
                enc_l_sql = EncaissementClient.objects.create(
                    entreprise=entreprise,
                    number=enc_num_l,
                    customer=client_sql,
                    date=date_vente,
                    bank_account_id=bq_l_sql.id,
                    method=methode_sql_l,
                    currency=devise,
                    exchange_rate=Decimal("1"),
                    amount_cents=p_app["netAmountCents"],
                    allocations=[
                        {"documentId": str(doc.id), "documentNumber": numero_recu, "amountCents": p_app["netAmountCents"]}
                    ],
                    reference=ref_l,
                    notes=f"Encaissement POS ({p_app['channelLabel'] or p_app['method']}) {tag_idempotence}",
                    journal_entry_id=entry_sql.id if entry_sql else None,
                )
                tx_l_sql = TransactionBancaire.objects.create(
                    entreprise=entreprise,
                    bank_account=bq_l_sql,
                    date=date_vente,
                    description=f"Vente POS {numero_recu} — {client_snap_nom}",
                    payee_name=client_snap_nom,
                    amount_cents=p_app["netAmountCents"],
                    currency=devise,
                    status=TransactionBancaire.Statut.CATEGORISEE,
                    matched_doc_id=doc.id,
                    matched_doc_type="recu_vente",
                    journal_entry_id=entry_sql.id if entry_sql else None,
                    reference=ref_l,
                )
            encaissements_proj.append(
                {
                    "id": str(enc_l_sql.id) if enc_l_sql else f"cpay_{uuid.uuid4().hex[:10]}",
                    "number": enc_num_l,
                    "customerId": client_snap_id,
                    "date": date_vente.isoformat(),
                    "bankAccountId": bq_l_snap_id,
                    "method": p_app["method"],
                    "currency": devise,
                    "exchangeRate": 1,
                    "amountCents": p_app["netAmountCents"],
                    "allocations": [
                        {"documentId": str(doc.id), "documentNumber": numero_recu, "amountCents": p_app["netAmountCents"]}
                    ],
                    "reference": ref_l,
                    "notes": f"Encaissement POS ({p_app['channelLabel'] or p_app['method']})",
                    "journalEntryId": entry_id_str,
                    "createdAt": timezone.now().isoformat(),
                }
            )
            btx_proj.append(
                _projeter_transaction_bancaire(tx_l_sql)
                if tx_l_sql
                else {
                    "id": f"btx_{uuid.uuid4().hex[:10]}",
                    "bankAccountId": bq_l_snap_id,
                    "date": date_vente.isoformat(),
                    "description": f"Vente POS {numero_recu} — {client_snap_nom}",
                    "payeeName": client_snap_nom,
                    "amountCents": p_app["netAmountCents"],
                    "currency": devise,
                    "status": "catégorisée",
                    "matchedDocId": str(doc.id),
                    "matchedDocType": "recu_vente",
                    "journalEntryId": entry_id_str,
                    "reference": ref_l,
                }
            )

        # 10. Journal d'audit scellé
        audit_details = [f"Reçu {numero_recu} ({total_cents / 100:.2f} {devise}, {canal_principal or methode_principale})"]
        if promo_applied_code:
            audit_details.append(f"Promo {promo_applied_code} -{promo_discount_cents / 100:.2f}")
        if credit_balance_cents > 0:
            audit_details.append(f"Crédit client {credit_balance_cents / 100:.2f}")
        if overridden_lines:
            audit_details.append(
                "Prix modifiés: "
                + ", ".join(
                    f"{o['description']} {o['originalCents'] / 100:.2f}->{o['newCents'] / 100:.2f}"
                    for o in overridden_lines
                )
            )
        audit_summary = " · ".join(audit_details)[:500]
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=caissier_nom,
            user_role=membre.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Vente comptoir (POS)",
            entity_id=str(doc.id),
            entity_label=numero_recu,
            after_summary=audit_summary,
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        # 11. Projection atomique dans EspaceSnapshot (pour affichage immédiat dans tous les modules SPA)
        now_iso = timezone.now().isoformat()
        if isinstance(companies_snap, dict) and cid in companies_snap:
            comp_snap["customers"] = customers_snap
            comp_snap["products"] = products_snap

            docs_snap = list(comp_snap.get("salesDocuments") or [])
            docs_snap.insert(
                0,
                {
                    "id": str(doc.id),
                    "type": "recu_vente",
                    "number": numero_recu,
                    "customerId": client_snap_id,
                    "date": date_vente.isoformat(),
                    "dueDate": date_vente.isoformat(),
                    "currency": devise,
                    "exchangeRate": float(fx_tx_to_base),
                    "lines": lignes_snap,
                    "subtotalCents": subtotal_cents,
                    "discountTotalCents": discount_total_cents,
                    "taxTotalCents": tax_total_cents,
                    "withholdingCents": 0,
                    "shippingCents": 0,
                    "depositAppliedCents": 0,
                    "totalCents": total_cents,
                    "paidCents": paid_cents,
                    "status": statut_doc_snap,
                    "notes": note_finale,
                    "templateStyle": "minimal",
                    "customFields": {
                        **custom_fields_doc,
                        **({"variantByLineId": variant_by_line_id} if variant_by_line_id else {}),
                        **({"batchByLineId": batch_by_line_id} if batch_by_line_id else {}),
                        **({"serialsByLineId": serials_by_line_id} if serials_by_line_id else {}),
                    },
                    "journalEntryId": entry_id_str if total_cents > 0 else None,
                    "createdAt": now_iso,
                },
            )
            comp_snap["salesDocuments"] = docs_snap
            if batch_by_line_id:
                comp_snap["stockBatches"] = [
                    projeter_lot_stock_snapshot(l)
                    for l in LotStock.objects.filter(entreprise=entreprise).order_by("expiry_date", "created_at")
                ]

            if session_sql is not None:
                cash_base = _vers_base(cash_applied_cents)
                non_cash_base = _vers_base(non_cash_paid_cents)
                session_sql.tickets_count += 1
                session_sql.cash_sales_cents += cash_base
                session_sql.expected_cash_cents += cash_base
                session_sql.other_sales_cents += non_cash_base
                for p_app in reglements_appliques:
                    net_orig = int(p_app.get("netOrigAmountCents") or 0)
                    if net_orig <= 0 or p_app["method"] == "credit_client":
                        continue
                    if p_app["method"] == "especes":
                        _appliquer_delta_balance_session(session_sql, p_app["currency"], {"cashSalesCents": net_orig})
                    else:
                        _appliquer_delta_balance_session(session_sql, p_app["currency"], {"otherSalesCents": net_orig})
                session_sql.save(
                    update_fields=[
                        "tickets_count",
                        "cash_sales_cents",
                        "other_sales_cents",
                        "expected_cash_cents",
                        "balances_by_currency",
                    ]
                )
                _upsert_session_caisse_snapshot(comp_snap, session_sql)

            if mouvements_snap_ajoutes:
                mvts_exist = list(comp_snap.get("inventoryMovements") or [])
                comp_snap["inventoryMovements"] = mouvements_snap_ajoutes + mvts_exist

            if paid_cents > 0:
                encs_snap = list(comp_snap.get("customerPayments") or [])
                comp_snap["customerPayments"] = list(reversed(encaissements_proj)) + encs_snap

                btx_snap = list(comp_snap.get("bankTransactions") or [])
                comp_snap["bankTransactions"] = list(reversed(btx_proj)) + btx_snap

            if total_cents > 0:
                if entry_sql is not None:
                    jes_snap = list(comp_snap.get("journalEntries") or [])
                    jes_snap.insert(0, _projeter_ecriture_comptable(entry_sql))
                    comp_snap["journalEntries"] = jes_snap
                else:
                    accounts_snap = list(comp_snap.get("accounts") or [])
                    acc_ventes = _trouver_compte_snapshot(
                        accounts_snap, ("4100", "7010", "7000", "4000"), fallback_type="Produit", mot_cle="vente"
                    )
                    acc_taxes = _trouver_compte_snapshot(
                        accounts_snap, ("2410", "4457", "4430", "2200"), fallback_type="Passif", mot_cle="tax"
                    )
                    acc_clients = _trouver_compte_snapshot(
                        accounts_snap, ("1200", "4110", "1120"), fallback_type="Actif", mot_cle="client"
                    )
                    lignes_je_snap = []
                    somme_debits_snap = 0
                    for p_app in reglements_appliques:
                        net_p = int(p_app.get("netAmountCents") or 0)
                        if net_p <= 0:
                            continue
                        if p_app["method"] == "credit_client":
                            if acc_clients:
                                somme_debits_snap += net_p
                                lignes_je_snap.append(
                                    {
                                        "id": f"jel_{uuid.uuid4().hex[:8]}",
                                        "accountId": str(acc_clients.get("id")),
                                        "accountCode": str(acc_clients.get("code") or ""),
                                        "accountName": str(acc_clients.get("name") or "Clients"),
                                        "description": f"Créance client POS {numero_recu}",
                                        "debitCents": net_p,
                                        "creditCents": 0,
                                        "currency": devise,
                                        "contactId": client_snap_id,
                                        "contactName": client_snap_nom,
                                    }
                                )
                        else:
                            _, bq_s, _ = _resoudre_compte_banque(
                                entreprise, bank_accounts_snap, p_app["method"], p_app.get("bankAccountId") or bank_id_raw
                            )
                            acc_tr_s = None
                            if bq_s and bq_s.get("glAccountId"):
                                acc_tr_s = next(
                                    (a for a in accounts_snap if isinstance(a, dict) and str(a.get("id")) == str(bq_s.get("glAccountId"))),
                                    None,
                                )
                            if acc_tr_s is None:
                                acc_tr_s = _trouver_compte_snapshot(
                                    accounts_snap,
                                    ("1010", "5700", "5300", "1000", "1100", "5120")
                                    if p_app["method"] == "especes"
                                    else ("1100", "1020", "5120", "5200", "1010"),
                                    fallback_type="Actif",
                                    mot_cle="caisse" if p_app["method"] == "especes" else "banque",
                                )
                            if acc_tr_s:
                                somme_debits_snap += net_p
                                lignes_je_snap.append(
                                    {
                                        "id": f"jel_{uuid.uuid4().hex[:8]}",
                                        "accountId": str(acc_tr_s.get("id")),
                                        "accountCode": str(acc_tr_s.get("code") or ""),
                                        "accountName": str(acc_tr_s.get("name") or "Caisse / Banque"),
                                        "description": f"Encaissement POS {numero_recu} ({p_app['channelLabel'] or p_app['method']})",
                                        "debitCents": net_p,
                                        "creditCents": 0,
                                        "currency": devise,
                                        **(
                                            {
                                                "foreignAmountCents": p_app["originalAmountCents"],
                                                "exchangeRate": p_app["exchangeRate"],
                                            }
                                            if p_app["currency"] != devise
                                            else {}
                                        ),
                                        "contactId": client_snap_id,
                                        "contactName": client_snap_nom,
                                    }
                                )
                    if acc_ventes and somme_debits_snap == total_cents:
                        lignes_je_snap.append(
                            {
                                "id": f"jel_{uuid.uuid4().hex[:8]}",
                                "accountId": str(acc_ventes.get("id")),
                                "accountCode": str(acc_ventes.get("code") or ""),
                                "accountName": str(acc_ventes.get("name") or "Ventes"),
                                "description": f"Vente comptoir {numero_recu}",
                                "debitCents": 0,
                                "creditCents": net_ht_cents if (tax_total_cents > 0 and acc_taxes) else total_cents,
                                "currency": devise,
                                "contactId": client_snap_id,
                                "contactName": client_snap_nom,
                            }
                        )
                        if tax_total_cents > 0 and acc_taxes:
                            lignes_je_snap.append(
                                {
                                    "id": f"jel_{uuid.uuid4().hex[:8]}",
                                    "accountId": str(acc_taxes.get("id")),
                                    "accountCode": str(acc_taxes.get("code") or ""),
                                    "accountName": str(acc_taxes.get("name") or "Taxes collectées"),
                                    "description": f"Taxe collectée POS {numero_recu}",
                                    "debitCents": 0,
                                    "creditCents": tax_total_cents,
                                    "currency": devise,
                                    "contactId": client_snap_id,
                                    "contactName": client_snap_nom,
                                }
                            )
                        if cout_stock_total_cents > 0:
                            acc_cmv = _trouver_compte_snapshot(accounts_snap, ("5100", "6010", "6031", "5000"), fallback_type="Charge")
                            acc_stk = _trouver_compte_snapshot(accounts_snap, ("1300", "1400", "3100", "3700"), fallback_type="Actif", mot_cle="stock")
                            if acc_cmv and acc_stk:
                                lignes_je_snap.extend(
                                    [
                                        {
                                            "id": f"jel_{uuid.uuid4().hex[:8]}",
                                            "accountId": str(acc_cmv.get("id")),
                                            "accountCode": str(acc_cmv.get("code") or ""),
                                            "accountName": str(acc_cmv.get("name") or "Coût des ventes"),
                                            "description": f"CMV {numero_recu}",
                                            "debitCents": cout_stock_total_cents,
                                            "creditCents": 0,
                                            "currency": devise,
                                        },
                                        {
                                            "id": f"jel_{uuid.uuid4().hex[:8]}",
                                            "accountId": str(acc_stk.get("id")),
                                            "accountCode": str(acc_stk.get("code") or ""),
                                            "accountName": str(acc_stk.get("name") or "Stocks"),
                                            "description": f"Sortie de stock {numero_recu}",
                                            "debitCents": 0,
                                            "creditCents": cout_stock_total_cents,
                                            "currency": devise,
                                        },
                                    ]
                                )
                        jes_snap = list(comp_snap.get("journalEntries") or [])
                        jes_snap.insert(
                            0,
                            {
                                "id": entry_id_str,
                                "entryNumber": entry_number,
                                "date": date_vente.isoformat(),
                                "journal": "VE",
                                "reference": numero_recu,
                                "memo": f"Vente comptoir POS — {client_snap_nom}",
                                "lines": lignes_je_snap,
                                "status": "validée",
                                "sourceType": "document_vente",
                                "sourceId": str(doc.id),
                                "createdBy": caissier_nom,
                                "createdAt": now_iso,
                            },
                        )
                        comp_snap["journalEntries"] = jes_snap

            audit_snap = list(comp_snap.get("auditLogs") or [])
            audit_snap.insert(
                0,
                {
                    "id": f"aud_{uuid.uuid4().hex[:10]}",
                    "timestamp": now_iso,
                    "userId": str(request.user.id),
                    "userName": caissier_nom,
                    "userRole": membre.role,
                    "action": "création",
                    "entityType": "Vente comptoir (POS)",
                    "entityId": str(doc.id),
                    "entityLabel": numero_recu,
                    "afterSummary": audit_summary,
                },
            )
            comp_snap["auditLogs"] = audit_snap
            companies_snap[cid] = comp_snap
            payload["companies"] = companies_snap
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])
        else:
            # S'assurer que la session SQL est tout de même incrémentée si snapshot absent
            if session_sql is not None:
                cash_base = _vers_base(cash_applied_cents)
                non_cash_base = _vers_base(non_cash_paid_cents)
                session_sql.tickets_count += 1
                session_sql.cash_sales_cents += cash_base
                session_sql.expected_cash_cents += cash_base
                session_sql.other_sales_cents += non_cash_base
                for p_app in reglements_appliques:
                    net_orig = int(p_app.get("netOrigAmountCents") or 0)
                    if net_orig <= 0 or p_app["method"] == "credit_client":
                        continue
                    if p_app["method"] == "especes":
                        _appliquer_delta_balance_session(session_sql, p_app["currency"], {"cashSalesCents": net_orig})
                    else:
                        _appliquer_delta_balance_session(session_sql, p_app["currency"], {"otherSalesCents": net_orig})
                session_sql.save(
                    update_fields=[
                        "tickets_count",
                        "cash_sales_cents",
                        "other_sales_cents",
                        "expected_cash_cents",
                        "balances_by_currency",
                    ]
                )

        return Response(
            {
                "ok": True,
                "alreadySynced": False,
                "posTxId": pos_tx_id,
                "documentId": str(doc.id),
                "receiptNumber": numero_recu,
                "date": date_vente.isoformat(),
                "customerId": client_snap_id,
                "customerName": client_snap_nom,
                "walkInCustomerCreated": client_comptoir_cree,
                "paymentMethod": methode_principale,
                "paymentChannelLabel": canal_principal,
                "subtotalCents": subtotal_cents,
                "discountTotalCents": discount_total_cents,
                **({"promoCode": promo_applied_code, "promoDiscountCents": promo_discount_cents} if promo_applied_code else {}),
                **({"priceListId": str(grille_active["id"])} if grille_active else {}),
                **({"loyaltyPointsRedeemed": loyalty_points_used, "loyaltyDiscountCents": loyalty_discount_cents} if loyalty_points_used > 0 else {}),
                "loyaltyPointsEarned": loyalty_points_earned,
                "customerLoyaltyPoints": int(getattr(client_sql, "loyalty_points", 0) or 0),
                "taxTotalCents": tax_total_cents,
                "totalCents": total_cents,
                "paidCents": paid_cents,
                "creditBalanceCents": credit_balance_cents,
                "amountTenderedCents": amount_tendered_cents,
                "changeDueCents": change_due_cents,
                "currency": devise,
                "exchangeRate": float(fx_tx_to_base),
                "stockMovementsCount": len(mouvements_snap_ajoutes),
                "journalEntryNumber": entry_number if total_cents > 0 else None,
                "session": projeter_session_caisse_snapshot(session_sql) if session_sql else None,
            },
            status=status.HTTP_201_CREATED,
        )


def undefined_to_empty() -> str:
    return ""


class PosSessionViewSet(viewsets.ViewSet):
    """Gestion des sessions de caisse POS (ouverture, suivi temps réel, clôture Z et écart comptable)."""

    permission_classes = [PeutGererVentes]

    def list(self, request):
        entreprise = request.membre_entreprise.entreprise
        sessions = SessionCaisse.objects.filter(entreprise=entreprise).order_by("-opened_at")[:50]
        return Response({"ok": True, "results": [projeter_session_caisse_snapshot(s) for s in sessions]})

    @action(detail=False, methods=["get"])
    def courante(self, request):
        entreprise = request.membre_entreprise.entreprise
        uid = str(request.user.id)
        ouverte = (
            SessionCaisse.objects.filter(
                entreprise=entreprise,
                status=SessionCaisse.Statut.OUVERTE,
                cashier_id=uid,
            )
            .order_by("-opened_at")
            .first()
        )
        recentes = SessionCaisse.objects.filter(entreprise=entreprise).order_by("-opened_at")[:25]
        return Response(
            {
                "ok": True,
                "session": projeter_session_caisse_snapshot(ouverte) if ouverte else None,
                "sessions": [projeter_session_caisse_snapshot(s) for s in recentes],
            }
        )

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def ouvrir(self, request):
        membre = request.membre_entreprise
        entreprise = Entreprise.objects.select_for_update().get(pk=membre.entreprise_id)
        body = request.data if isinstance(request.data, dict) else {}
        snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        cid = str(entreprise.id)
        comp_snap = dict(companies.get(cid) or {}) if isinstance(companies.get(cid), dict) else {}

        try:
            opening_float_cents = int(body.get("openingFloatCents") or body.get("opening_float_cents") or 0)
        except (TypeError, ValueError):
            return Response(
                {"ok": False, "detail": "Le fond de caisse initial doit être un entier en centimes."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if opening_float_cents < 0:
            return Response(
                {"ok": False, "detail": "Le fond de caisse initial ne peut pas être négatif."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        register_raw = body.get("registerId") or body.get("register_id")
        register_obj = None
        if register_raw:
            reg_uid = _parse_uuid(register_raw)
            if not reg_uid:
                return Response({"ok": False, "detail": "Identifiant de poste de caisse invalide."}, status=status.HTTP_400_BAD_REQUEST)
            register_obj = PosteCaisse.objects.filter(entreprise=entreprise, id=reg_uid, is_active=True).first()
            if register_obj is None:
                return Response({"ok": False, "detail": "Poste de caisse introuvable ou inactif."}, status=status.HTTP_404_NOT_FOUND)

        wh_raw = body.get("warehouseId") or body.get("warehouse_id") or (str(register_obj.warehouse_id) if register_obj and register_obj.warehouse_id else None)
        wh_uid = _parse_uuid(wh_raw)
        wh_sql = None
        if wh_uid:
            wh_sql = Entrepot.objects.filter(entreprise=entreprise, id=wh_uid).first()
            if wh_sql is None:
                return Response({"ok": False, "detail": "Entrepôt introuvable dans cette entreprise."}, status=status.HTTP_400_BAD_REQUEST)
        elif wh_raw:
            wh_snapshot = next(
                (
                    w for w in (comp_snap.get("warehouses") or [])
                    if isinstance(w, dict) and str(w.get("id") or "") == str(wh_raw).strip()
                ),
                None,
            )
            if wh_snapshot is None and str(wh_raw).strip() == f"wh_{entreprise.id}_1":
                wh_snapshot = {
                    "id": str(wh_raw).strip(),
                    "code": "ENT-01",
                    "name": "Entrepôt Principal",
                    "city": entreprise.city or "",
                    "isDefault": True,
                    "isActive": True,
                }
            if wh_snapshot is None:
                return Response({"ok": False, "detail": "Entrepôt invalide."}, status=status.HTTP_400_BAD_REQUEST)
            comp_for_resolution = dict(comp_snap)
            warehouses = list(comp_for_resolution.get("warehouses") or [])
            if wh_snapshot not in warehouses:
                warehouses.append(wh_snapshot)
            comp_for_resolution["warehouses"] = warehouses
            wh_sql = resoudre_entrepot_sql(entreprise, wh_raw, comp_snap=comp_for_resolution)
            if wh_sql is None:
                return Response({"ok": False, "detail": "Entrepôt introuvable dans cette entreprise."}, status=status.HTTP_400_BAD_REQUEST)
            wh_uid = wh_sql.id

        bank_raw = body.get("bankAccountId") or body.get("bank_account_id") or (str(register_obj.bank_account_id) if register_obj and register_obj.bank_account_id else None)
        bank_uid = _parse_uuid(bank_raw)
        if bank_raw and not bank_uid:
            return Response({"ok": False, "detail": "Compte caisse/banque invalide."}, status=status.HTTP_400_BAD_REQUEST)
        if bank_uid and not CompteBancaire.objects.filter(entreprise=entreprise, id=bank_uid).exists():
            return Response({"ok": False, "detail": "Compte caisse/banque introuvable."}, status=status.HTTP_400_BAD_REQUEST)
        if bank_uid is None:
            caisse_def = (
                CompteBancaire.objects.filter(entreprise=entreprise, type=CompteBancaire.TypeCompte.CAISSE).first()
                or CompteBancaire.objects.filter(entreprise=entreprise).first()
            )
            bank_uid = caisse_def.id if caisse_def else None

        uid = str(request.user.id)
        deja_ouverte = SessionCaisse.objects.select_for_update().filter(
            entreprise=entreprise,
            status=SessionCaisse.Statut.OUVERTE,
            cashier_id=uid,
        )
        if register_obj is not None:
            deja_ouverte = deja_ouverte.filter(register_id=register_obj.id)
        elif wh_uid is not None:
            deja_ouverte = deja_ouverte.filter(warehouse_id=wh_uid)
        if deja_ouverte.exists():
            return Response(
                {"ok": False, "detail": "Une session de caisse est déjà ouverte pour cet utilisateur."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        blind_close = (
            bool(body.get("blindClose"))
            if "blindClose" in body
            else (bool(register_obj.blind_close_default) if register_obj else False)
        )
        primary_cur = (entreprise.primary_currency or "USD").upper()[:3]
        balances_init: dict[str, dict] = {
            primary_cur: _normaliser_balance_devise({"openingFloatCents": opening_float_cents})
        }
        raw_floats_by_cur = body.get("openingFloatsByCurrency")
        if isinstance(raw_floats_by_cur, dict):
            for c_k, c_v in raw_floats_by_cur.items():
                cur_code = str(c_k or "").strip().upper()[:3]
                if len(cur_code) == 3:
                    try:
                        v_cts = max(0, int(c_v or 0))
                    except (TypeError, ValueError):
                        v_cts = 0
                    balances_init[cur_code] = _normaliser_balance_devise({"openingFloatCents": v_cts})

        caissier_nom = (request.user.full_name or request.user.email or "Caissier").strip()[:120]
        session = SessionCaisse.objects.create(
            entreprise=entreprise,
            cashier_id=uid,
            cashier_name=caissier_nom,
            register_id=register_obj.id if register_obj else None,
            register_name=register_obj.name if register_obj else "",
            blind_close=blind_close,
            bank_account_id=bank_uid,
            warehouse_id=wh_uid,
            status=SessionCaisse.Statut.OUVERTE,
            opened_at=timezone.now(),
            opening_float_cents=opening_float_cents,
            expected_cash_cents=opening_float_cents,
            balances_by_currency=balances_init,
            notes=str(body.get("notes") or "").strip()[:500],
        )

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=uid,
            user_name=caissier_nom,
            user_role=membre.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Session caisse POS",
            entity_id=str(session.id),
            entity_label=f"Ouverture {register_obj.name if register_obj else caissier_nom}",
            after_summary=f"Fond initial {opening_float_cents / 100:.2f} {primary_cur}{' (clôture aveugle)' if blind_close else ''}",
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        if isinstance(companies.get(cid), dict):
            comp_snap = dict(companies[cid])
            if wh_sql and wh_raw and not _parse_uuid(wh_raw):
                warehouse_projection = _projeter_entrepot(wh_sql)
                warehouse_snapshots = list(comp_snap.get("warehouses") or [])
                replaced = False
                for index, warehouse_snapshot in enumerate(warehouse_snapshots):
                    if (
                        isinstance(warehouse_snapshot, dict)
                        and str(warehouse_snapshot.get("id") or "") == str(wh_raw).strip()
                    ):
                        warehouse_snapshots[index] = warehouse_projection
                        replaced = True
                        break
                if not replaced:
                    warehouse_snapshots.append(warehouse_projection)
                comp_snap["warehouses"] = warehouse_snapshots
            _upsert_session_caisse_snapshot(comp_snap, session)
            companies[cid] = comp_snap
            payload["companies"] = companies
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])

        return Response(
            {"ok": True, "session": projeter_session_caisse_snapshot(session)},
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def cloturer(self, request, pk=None):
        membre = request.membre_entreprise
        entreprise = Entreprise.objects.select_for_update().get(pk=membre.entreprise_id)
        session = SessionCaisse.objects.select_for_update().filter(entreprise=entreprise, id=pk).first()
        if session is None:
            return Response({"ok": False, "detail": "Session de caisse introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if session.status != SessionCaisse.Statut.OUVERTE:
            return Response({"ok": False, "detail": "Cette session de caisse est déjà fermée."}, status=status.HTTP_400_BAD_REQUEST)

        body = request.data if isinstance(request.data, dict) else {}
        counted_raw = body.get("countedCashCents") if "countedCashCents" in body else body.get("counted_cash_cents")
        try:
            counted_cash_cents = int(counted_raw)
        except (TypeError, ValueError):
            return Response(
                {"ok": False, "detail": "Le montant compté en caisse est requis (en centimes)."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if counted_cash_cents < 0:
            return Response(
                {"ok": False, "detail": "Le montant compté en caisse ne peut pas être négatif."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        variance_cents = counted_cash_cents - int(session.expected_cash_cents or 0)
        note_cloture = str(body.get("notes") or "").strip()[:500]
        if note_cloture:
            session.notes = f"{session.notes}\n{note_cloture}".strip() if session.notes else note_cloture

        # Mise à jour des comptages par devise dans balances_by_currency
        balances = dict(getattr(session, "balances_by_currency", None) or {})
        primary_cur = (entreprise.primary_currency or "USD").upper()[:3]
        counted_by_cur = body.get("countedCashByCurrency") if isinstance(body.get("countedCashByCurrency"), dict) else {}
        if primary_cur not in balances:
            balances[primary_cur] = _normaliser_balance_devise({"openingFloatCents": session.opening_float_cents})
        for cur_k, raw_bal in list(balances.items()):
            norm_b = _normaliser_balance_devise(raw_bal)
            if cur_k in counted_by_cur and counted_by_cur[cur_k] is not None:
                try:
                    c_cur = max(0, int(counted_by_cur[cur_k]))
                except (TypeError, ValueError):
                    c_cur = norm_b["expectedCashCents"]
            elif cur_k == primary_cur:
                c_cur = counted_cash_cents
            else:
                c_cur = norm_b["expectedCashCents"]
            norm_b["countedCashCents"] = c_cur
            norm_b["varianceCents"] = c_cur - int(norm_b["expectedCashCents"])
            balances[cur_k] = norm_b

        session.balances_by_currency = balances
        session.counted_cash_cents = counted_cash_cents
        session.variance_cents = variance_cents
        session.status = SessionCaisse.Statut.FERMEE
        session.closed_at = timezone.now()

        ecriture = None
        if variance_cents != 0:
            compte_caisse = None
            if session.bank_account_id:
                bq = CompteBancaire.objects.filter(entreprise=entreprise, id=session.bank_account_id).first()
                if bq and bq.gl_account_id:
                    compte_caisse = CompteComptable.objects.filter(entreprise=entreprise, id=bq.gl_account_id).first()
            if compte_caisse is None:
                compte_caisse = resoudre_compte_sql(entreprise, ("1010", "5700", "5300", "1000"))

            if variance_cents < 0:
                compte_ecart = resoudre_compte_sql(entreprise, ("6780", "6580", "6185", "6140", "6010"))
            else:
                compte_ecart = resoudre_compte_sql(entreprise, ("7780", "7580", "7180", "4100", "7010"))

            if compte_caisse and compte_ecart:
                abs_var = abs(variance_cents)
                devise = entreprise.primary_currency or "USD"
                date_cloture = timezone.localdate()
                ref_cloture = f"Z-{str(session.id)[:8].upper()}"
                caissier_nom = (request.user.full_name or request.user.email or session.cashier_name or "Caissier").strip()
                debit_acc = compte_ecart if variance_cents < 0 else compte_caisse
                credit_acc = compte_caisse if variance_cents < 0 else compte_ecart
                libelle_ecart = "Manquant de caisse POS" if variance_cents < 0 else "Excédent de caisse POS"
                try:
                    ecriture = EcritureComptable.comptabiliser_avec_lignes(
                        entreprise=entreprise,
                        entry_number=f"OD-Z-{date_cloture.year}-{uuid.uuid4().hex[:6].upper()}",
                        date=date_cloture,
                        journal="OD",
                        reference=ref_cloture,
                        memo=f"{libelle_ecart} — {session.cashier_name or caissier_nom}",
                        source_type="session_caisse",
                        source_id=str(session.id),
                        created_by=caissier_nom,
                        lignes_data=[
                            {
                                "account": debit_acc,
                                "account_code": debit_acc.code,
                                "account_name": debit_acc.name,
                                "description": libelle_ecart,
                                "debit_cents": abs_var,
                                "credit_cents": 0,
                                "currency": devise,
                            },
                            {
                                "account": credit_acc,
                                "account_code": credit_acc.code,
                                "account_name": credit_acc.name,
                                "description": libelle_ecart,
                                "debit_cents": 0,
                                "credit_cents": abs_var,
                                "currency": devise,
                            },
                        ],
                    )
                    session.variance_journal_entry_id = ecriture.id
                except DjangoValidationError as exc:
                    return Response(
                        {"ok": False, "detail": "; ".join(exc.messages) if hasattr(exc, "messages") else str(exc)},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

        session.save()

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=membre.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Clôture caisse POS",
            entity_id=str(session.id),
            entity_label=f"Clôture {session.cashier_name or session.id}",
            after_summary=f"Attendu {session.expected_cash_cents / 100:.2f}, compté {counted_cash_cents / 100:.2f}, écart {variance_cents / 100:.2f}",
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        cid = str(entreprise.id)
        if isinstance(companies.get(cid), dict):
            comp_snap = dict(companies[cid])
            _upsert_session_caisse_snapshot(comp_snap, session)
            if ecriture is not None:
                jes = list(comp_snap.get("journalEntries") or [])
                jes.insert(0, _projeter_ecriture_comptable(ecriture))
                comp_snap["journalEntries"] = jes
            companies[cid] = comp_snap
            payload["companies"] = companies
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])

        return Response(
            {
                "ok": True,
                "session": projeter_session_caisse_snapshot(session),
                "journalEntry": _projeter_ecriture_comptable(ecriture) if ecriture else None,
            }
        )

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def reconcilier(self, request, pk=None):
        membre = request.membre_entreprise
        entreprise = Entreprise.objects.select_for_update().get(pk=membre.entreprise_id)
        session = SessionCaisse.objects.select_for_update().filter(entreprise=entreprise, pk=pk).first()
        if not session:
            return Response({"ok": False, "detail": "Session de caisse introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if session.status != SessionCaisse.Statut.FERMEE:
            return Response(
                {"ok": False, "detail": "Seule une session clôturée peut être réconciliée."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if session.reconciled_at is not None:
            return Response(
                {"ok": False, "detail": "Cette clôture Z est déjà réconciliée."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        body = request.data if isinstance(request.data, dict) else {}
        notes = str(body.get("notes") or "").strip()[:500]
        acteur = (request.user.full_name or request.user.email or "Superviseur").strip()[:120]
        session.reconciled_at = timezone.now()
        session.reconciled_by_name = acteur
        session.reconciled_notes = notes
        session.save(update_fields=["reconciled_at", "reconciled_by_name", "reconciled_notes"])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=acteur,
            user_role=membre.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Réconciliation clôture Z",
            entity_id=str(session.id),
            entity_label=f"Clôture {session.register_name or session.cashier_name or session.id}",
            after_summary=notes or "Clôture Z validée par superviseur",
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        cid = str(entreprise.id)
        if isinstance(companies.get(cid), dict):
            comp_snap = dict(companies[cid])
            _upsert_session_caisse_snapshot(comp_snap, session)
            companies[cid] = comp_snap
            payload["companies"] = companies
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])

        return Response({"ok": True, "session": projeter_session_caisse_snapshot(session)})


class PosRetourTicketView(APIView):
    """Retour POS complet ou partiel sur un reçu de vente : note de crédit, retour stock et extourne caisse/GL."""

    permission_classes = [PeutGererVentes]

    @transaction.atomic
    def post(self, request, pk):
        membre = request.membre_entreprise
        entreprise = Entreprise.objects.select_for_update().get(pk=membre.entreprise_id)
        doc = (
            DocumentVente.objects.select_for_update()
            .prefetch_related("lines__product")
            .filter(entreprise=entreprise, id=pk)
            .first()
        )
        if doc is None:
            return Response({"ok": False, "detail": "Ticket POS introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if doc.type != DocumentVente.TypeDocument.RECU_VENTE:
            return Response(
                {"ok": False, "detail": "Seuls les reçus de vente POS peuvent faire l'objet d'un retour direct."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        body = request.data if isinstance(request.data, dict) else {}
        motif = str(body.get("reason") or "Retour article comptoir POS").strip()[:300]
        methode_cle = str(
            body.get("paymentMethod")
            or (doc.custom_fields or {}).get("paymentMethod")
            or "especes"
        ).strip().lower()
        if methode_cle not in _METHODES_AUTORISEES:
            return Response({"ok": False, "detail": "Mode de remboursement non supporté."}, status=status.HTTP_400_BAD_REQUEST)

        # Quantités déjà retournées sur ce reçu
        retours_existants = list(
            DocumentVente.objects.prefetch_related("lines")
            .filter(
                entreprise=entreprise,
                type=DocumentVente.TypeDocument.NOTE_CREDIT,
                converted_from_id=doc.id,
            )
            .exclude(status=DocumentVente.Statut.ANNULEE)
        )
        deja_retourne_par_ligne: dict[str, Decimal] = {}
        for ret_doc in retours_existants:
            cf_r = ret_doc.custom_fields or {}
            line_map = cf_r.get("returnedByLineId") if isinstance(cf_r.get("returnedByLineId"), dict) else None
            if line_map:
                for lid, qv in line_map.items():
                    deja_retourne_par_ligne[str(lid)] = deja_retourne_par_ligne.get(str(lid), Decimal("0")) + _parse_decimal(qv)
            else:
                # Fallback par produit + description si pas de map exacte
                for rl in ret_doc.lines.all():
                    for orig in doc.lines.all():
                        if orig.product_id == rl.product_id and orig.description == rl.description:
                            k = str(orig.id)
                            deja_retourne_par_ligne[k] = deja_retourne_par_ligne.get(k, Decimal("0")) + Decimal(rl.quantity)
                            break

        lignes_orig = list(doc.lines.all())
        if not lignes_orig:
            return Response({"ok": False, "detail": "Ce ticket ne contient aucune ligne retournable."}, status=status.HTTP_400_BAD_REQUEST)

        lignes_demandees = body.get("lines")
        selection: list[tuple[LigneDocumentVente, Decimal]] = []
        if not lignes_demandees:
            for orig in lignes_orig:
                restant = Decimal(orig.quantity) - deja_retourne_par_ligne.get(str(orig.id), Decimal("0"))
                if restant > 0:
                    selection.append((orig, restant))
        else:
            if not isinstance(lignes_demandees, list):
                return Response({"ok": False, "detail": "Format des lignes de retour invalide."}, status=status.HTTP_400_BAD_REQUEST)
            orig_par_id = {str(l.id): l for l in lignes_orig}
            cumul_demande: dict[str, Decimal] = {}
            for item in lignes_demandees:
                if not isinstance(item, dict):
                    continue
                lid = str(item.get("lineId") or item.get("id") or "").strip()
                if lid not in orig_par_id:
                    return Response({"ok": False, "detail": f"Ligne {lid} absente du ticket d'origine."}, status=status.HTTP_400_BAD_REQUEST)
                q = _parse_decimal(item.get("quantity"), Decimal("0"))
                if q <= 0:
                    return Response({"ok": False, "detail": "La quantité retournée doit être strictement positive."}, status=status.HTTP_400_BAD_REQUEST)
                cumul_demande[lid] = cumul_demande.get(lid, Decimal("0")) + q

            for lid, q in cumul_demande.items():
                orig = orig_par_id[lid]
                restant = Decimal(orig.quantity) - deja_retourne_par_ligne.get(lid, Decimal("0"))
                if q > restant:
                    return Response(
                        {"ok": False, "detail": f"Quantité retournée supérieure au restant sur « {orig.description} » ({restant})."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                selection.append((orig, q))

        if not selection:
            return Response(
                {"ok": False, "detail": "Toutes les lignes de ce ticket ont déjà été retournées."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        date_retour = _parse_date_iso(body.get("date"))
        numero_nc = generer_prochain_numero_document_vente(entreprise, prefixe="NC", annee=date_retour.year)
        caissier_nom = (request.user.full_name or request.user.email or "Caissier").strip()

        snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        comp_snap = dict(companies.get(str(entreprise.id)) or {}) if isinstance(companies.get(str(entreprise.id)), dict) else {}

        wh_raw = body.get("warehouseId") or (doc.custom_fields or {}).get("warehouseId")
        wh_sql = resoudre_entrepot_sql(entreprise, wh_raw, comp_snap=comp_snap) if wh_raw else None
        wh_uuid = wh_sql.id if wh_sql else _parse_uuid(wh_raw)

        retour_ht_cents = 0
        retour_tax_cents = 0
        retour_total_cents = 0
        returned_map: dict[str, str] = {}
        lignes_nc_info = []
        cout_stock_retour_cents = 0
        produits_maj: list[Produit] = []
        mouvements_crees: list[MouvementStock] = []

        for orig, q_ret in selection:
            ratio = q_ret / Decimal(orig.quantity)
            sub_ret = int(orig.subtotal_cents) if q_ret == Decimal(orig.quantity) else _arrondir_centimes(Decimal(orig.subtotal_cents) * ratio)
            tax_ret = int(orig.tax_cents) if q_ret == Decimal(orig.quantity) else _arrondir_centimes(Decimal(orig.tax_cents) * ratio)
            tot_ret = sub_ret + tax_ret
            retour_ht_cents += sub_ret
            retour_tax_cents += tax_ret
            retour_total_cents += tot_ret
            returned_map[str(orig.id)] = str(q_ret)

            prod_sql = orig.product
            variant_info = (
                (doc.custom_fields or {}).get("variantByLineId", {}).get(str(orig.id))
                if isinstance((doc.custom_fields or {}).get("variantByLineId"), dict)
                else None
            )
            variant_id_ret = str(variant_info.get("variantId") or "").strip() if isinstance(variant_info, dict) else None
            cout_ligne_ret = 0
            if prod_sql is not None and prod_sql.track_inventory and prod_sql.type != Produit.TypeProduit.SERVICE:
                cout_unit = max(0, int(prod_sql.purchase_cost_cents or 0))
                cout_ligne_ret = _arrondir_centimes(q_ret * Decimal(cout_unit))
                cout_stock_retour_cents += cout_ligne_ret
                batch_map_orig = (
                    (doc.custom_fields or {}).get("batchByLineId")
                    if isinstance((doc.custom_fields or {}).get("batchByLineId"), dict)
                    else {}
                )
                allocs_ligne = batch_map_orig.get(str(orig.id))
                if isinstance(allocs_ligne, list):
                    restaurer_lots_sql(entreprise, prod_sql, allocs_ligne, ratio=ratio)
                p_maj, mvt = appliquer_mouvement_stock_sql(
                    entreprise,
                    prod_sql,
                    type_mvt=MouvementStock.TypeMouvement.ENTREE,
                    qty_delta=q_ret,
                    qty_mouvement=q_ret,
                    unit_cost_cents=cout_unit,
                    total_cost_cents=cout_ligne_ret,
                    date_mvt=date_retour,
                    reference=numero_nc,
                    reason=f"Retour POS {doc.number} ({motif})",
                    warehouse_id=wh_uuid,
                    variant_id=variant_id_ret,
                )
                produits_maj.append(p_maj)
                mouvements_crees.append(mvt)

            lignes_nc_info.append(
                {
                    "orig": orig,
                    "qty": q_ret,
                    "subtotal_cents": sub_ret,
                    "tax_cents": tax_ret,
                    "total_cents": tot_ret,
                    "cout_stock_ligne": cout_ligne_ret,
                }
            )

        # Ajustement proportionnel des points de fidélité sur retour
        cf_doc_orig = doc.custom_fields if isinstance(doc.custom_fields, dict) else {}
        loyalty_earned_orig = int(cf_doc_orig.get("loyaltyPointsEarned") or 0)
        loyalty_redeemed_orig = int(cf_doc_orig.get("loyaltyPointsRedeemed") or 0)
        loyalty_reversed = 0
        loyalty_restored = 0
        client_maj_list = []
        if doc.customer and doc.customer.code != "CPT-POS" and doc.total_cents > 0 and (loyalty_earned_orig > 0 or loyalty_redeemed_orig > 0):
            ret_ratio = Decimal(retour_total_cents) / Decimal(doc.total_cents)
            already_rev = sum(int((r.custom_fields or {}).get("loyaltyPointsReversed") or 0) for r in retours_existants)
            already_res = sum(int((r.custom_fields or {}).get("loyaltyPointsRestored") or 0) for r in retours_existants)
            if loyalty_earned_orig > 0:
                loyalty_reversed = min(
                    max(0, loyalty_earned_orig - already_rev),
                    int((Decimal(loyalty_earned_orig) * ret_ratio).quantize(Decimal("1"), rounding=ROUND_HALF_UP)),
                )
            if loyalty_redeemed_orig > 0:
                loyalty_restored = min(
                    max(0, loyalty_redeemed_orig - already_res),
                    int((Decimal(loyalty_redeemed_orig) * ret_ratio).quantize(Decimal("1"), rounding=ROUND_HALF_UP)),
                )
            if loyalty_reversed > 0 or loyalty_restored > 0:
                cli_lock = Client.objects.select_for_update().get(pk=doc.customer_id)
                cli_lock.loyalty_points = max(0, int(cli_lock.loyalty_points or 0) - loyalty_reversed + loyalty_restored)
                cli_lock.save(update_fields=["loyalty_points"])
                client_maj_list.append(cli_lock)

        doc_retour = DocumentVente.objects.create(
            entreprise=entreprise,
            type=DocumentVente.TypeDocument.NOTE_CREDIT,
            number=numero_nc,
            customer=doc.customer,
            date=date_retour,
            due_date=date_retour,
            currency=doc.currency,
            exchange_rate=doc.exchange_rate or Decimal("1"),
            subtotal_cents=retour_ht_cents,
            discount_total_cents=0,
            tax_total_cents=retour_tax_cents,
            withholding_cents=0,
            shipping_cents=0,
            deposit_applied_cents=0,
            total_cents=retour_total_cents,
            paid_cents=retour_total_cents,
            status=DocumentVente.Statut.PAYEE,
            converted_from_id=doc.id,
            notes=f"Retour POS sur {doc.number} — {motif}",
            custom_fields={
                "isPosReturn": "true",
                "returnedFromDocId": str(doc.id),
                "returnedFromNumber": doc.number,
                "returnedByLineId": returned_map,
                "paymentMethod": methode_cle,
                "reason": motif,
                "cashierName": caissier_nom,
                **({"loyaltyPointsReversed": str(loyalty_reversed)} if loyalty_reversed > 0 else {}),
                **({"loyaltyPointsRestored": str(loyalty_restored)} if loyalty_restored > 0 else {}),
                **({"warehouseId": str(wh_uuid)} if wh_uuid else {}),
            },
        )
        for info in lignes_nc_info:
            orig = info["orig"]
            LigneDocumentVente.objects.create(
                document=doc_retour,
                product=orig.product,
                description=orig.description,
                quantity=info["qty"],
                unit_price_cents=orig.unit_price_cents,
                discount_percent=orig.discount_percent,
                tax_rate_id=orig.tax_rate_id,
                account_id=orig.account_id,
                subtotal_cents=info["subtotal_cents"],
                tax_cents=info["tax_cents"],
                total_cents=info["total_cents"],
            )

        # Résolution compte bancaire / caisse de remboursement
        bank_id_raw = str(body.get("bankAccountId") or "").strip()
        bank_uid = _parse_uuid(bank_id_raw)
        compte_bq_sql = CompteBancaire.objects.filter(entreprise=entreprise, id=bank_uid).first() if bank_uid else None
        if compte_bq_sql is None:
            type_pref = (
                CompteBancaire.TypeCompte.CAISSE
                if methode_cle == "especes"
                else (
                    CompteBancaire.TypeCompte.MOBILE_MONEY
                    if methode_cle == "mobile_money"
                    else CompteBancaire.TypeCompte.COURANT
                )
            )
            compte_bq_sql = (
                CompteBancaire.objects.filter(entreprise=entreprise, type=type_pref).first()
                or CompteBancaire.objects.filter(entreprise=entreprise).first()
            )

        primary_devise_ret = (entreprise.primary_currency or "USD").upper()[:3]
        fx_ret_base = Decimal(str(doc.exchange_rate or 1)) if doc.currency != primary_devise_ret else Decimal("1")
        if fx_ret_base <= 0:
            fx_ret_base = Decimal("1")
        retour_ht_base = retour_ht_cents if doc.currency == primary_devise_ret else _arrondir_centimes(Decimal(retour_ht_cents) * fx_ret_base)
        retour_tax_base = retour_tax_cents if doc.currency == primary_devise_ret else _arrondir_centimes(Decimal(retour_tax_cents) * fx_ret_base)
        retour_total_base = retour_total_cents if doc.currency == primary_devise_ret else _arrondir_centimes(Decimal(retour_total_cents) * fx_ret_base)
        if doc.currency != primary_devise_ret and (retour_ht_base + retour_tax_base) != retour_total_base:
            retour_ht_base = max(0, retour_total_base - retour_tax_base)

        entry_sql = None
        if retour_total_cents > 0:
            compte_treso = None
            if compte_bq_sql and compte_bq_sql.gl_account_id:
                compte_treso = CompteComptable.objects.filter(entreprise=entreprise, id=compte_bq_sql.gl_account_id).first()
            if compte_treso is None:
                codes_tr = ("1010", "5700", "5300", "1000") if methode_cle == "especes" else ("1100", "1020", "5120", "5200", "1010")
                compte_treso = resoudre_compte_sql(entreprise, codes_tr, comp_snap=comp_snap)
            compte_ventes = resoudre_compte_sql(entreprise, ("4100", "P4-4100", "7010", "7000", "4000"), comp_snap=comp_snap)
            compte_taxes = resoudre_compte_sql(entreprise, ("2410", "P4-2410", "4457", "4430", "2200"), comp_snap=comp_snap)

            if compte_treso and compte_ventes:
                lignes_gl = []
                if retour_ht_base > 0 or not (retour_tax_base > 0 and compte_taxes):
                    debit_v = retour_ht_base if (retour_tax_base == 0 or compte_taxes) else retour_total_base
                    if debit_v > 0:
                        lignes_gl.append(
                            {
                                "account": compte_ventes,
                                "account_code": compte_ventes.code,
                                "account_name": compte_ventes.name,
                                "description": f"Retour ventes POS {doc.number}",
                                "debit_cents": debit_v,
                                "credit_cents": 0,
                                "currency": primary_devise_ret,
                                "contact_id": str(doc.customer_id),
                                "contact_name": doc.customer.name,
                            }
                        )
                if retour_tax_base > 0 and compte_taxes:
                    lignes_gl.append(
                        {
                            "account": compte_taxes,
                            "account_code": compte_taxes.code,
                            "account_name": compte_taxes.name,
                            "description": f"Régularisation taxe retour {doc.number}",
                            "debit_cents": retour_tax_base,
                            "credit_cents": 0,
                            "currency": primary_devise_ret,
                            "contact_id": str(doc.customer_id),
                            "contact_name": doc.customer.name,
                        }
                    )
                lignes_gl.append(
                    {
                        "account": compte_treso,
                        "account_code": compte_treso.code,
                        "account_name": compte_treso.name,
                        "description": f"Remboursement POS {numero_nc}",
                        "debit_cents": 0,
                        "credit_cents": retour_total_base,
                        "currency": primary_devise_ret,
                        "contact_id": str(doc.customer_id),
                        "contact_name": doc.customer.name,
                    }
                )

                if cout_stock_retour_cents > 0:
                    c_stk = resoudre_compte_sql(entreprise, ("1300", "P4-1300", "1400", "3100", "3700"), comp_snap=comp_snap)
                    c_cmv = resoudre_compte_sql(entreprise, ("5100", "P4-5100", "6010", "6031", "5000"), comp_snap=comp_snap)
                    if c_stk and c_cmv:
                        lignes_gl.extend(
                            [
                                {
                                    "account": c_stk,
                                    "account_code": c_stk.code,
                                    "account_name": c_stk.name,
                                    "description": f"Réintégration stock {numero_nc}",
                                    "debit_cents": cout_stock_retour_cents,
                                    "credit_cents": 0,
                                    "currency": primary_devise_ret,
                                },
                                {
                                    "account": c_cmv,
                                    "account_code": c_cmv.code,
                                    "account_name": c_cmv.name,
                                    "description": f"Annulation CMV {numero_nc}",
                                    "debit_cents": 0,
                                    "credit_cents": cout_stock_retour_cents,
                                    "currency": primary_devise_ret,
                                },
                            ]
                        )
                try:
                    entry_sql = EcritureComptable.comptabiliser_avec_lignes(
                        entreprise=entreprise,
                        entry_number=f"VE-RET-{numero_nc}",
                        date=date_retour,
                        journal="VE",
                        reference=numero_nc,
                        memo=f"Retour POS sur {doc.number} ({motif})",
                        source_type="document_vente",
                        source_id=str(doc_retour.id),
                        created_by=caissier_nom,
                        lignes_data=lignes_gl,
                    )
                    doc_retour.journal_entry_id = entry_sql.id
                    doc_retour.save(update_fields=["journal_entry_id"])
                except DjangoValidationError as exc:
                    return Response(
                        {"ok": False, "detail": "; ".join(exc.messages) if hasattr(exc, "messages") else str(exc)},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

        tx_bq = None
        if retour_total_cents > 0 and compte_bq_sql is not None:
            tx_bq = TransactionBancaire.objects.create(
                entreprise=entreprise,
                bank_account=compte_bq_sql,
                date=date_retour,
                description=f"Remboursement POS {numero_nc} (sur {doc.number})",
                payee_name=doc.customer.name,
                amount_cents=-retour_total_cents,
                currency=doc.currency,
                status=TransactionBancaire.Statut.CATEGORISEE,
                matched_doc_id=doc_retour.id,
                matched_doc_type="note_credit",
                journal_entry_id=entry_sql.id if entry_sql else None,
                reference=numero_nc,
            )

        session_sql = None
        if methode_cle == "especes" and retour_total_cents > 0:
            orig_sid = _parse_uuid((doc.custom_fields or {}).get("sessionId"))
            if orig_sid:
                session_sql = (
                    SessionCaisse.objects.select_for_update()
                    .filter(entreprise=entreprise, id=orig_sid, status=SessionCaisse.Statut.OUVERTE)
                    .first()
                )
            if session_sql is None:
                session_sql = (
                    SessionCaisse.objects.select_for_update()
                    .filter(entreprise=entreprise, status=SessionCaisse.Statut.OUVERTE, cashier_id=str(request.user.id))
                    .order_by("-opened_at")
                    .first()
                    or SessionCaisse.objects.select_for_update()
                    .filter(entreprise=entreprise, status=SessionCaisse.Statut.OUVERTE)
                    .order_by("-opened_at")
                    .first()
                )
            if session_sql is not None:
                session_sql.refunds_cash_cents += retour_total_base
                session_sql.expected_cash_cents -= retour_total_base
                _appliquer_delta_balance_session(session_sql, doc.currency, {"refundsCashCents": retour_total_cents})
                session_sql.save(update_fields=["refunds_cash_cents", "expected_cash_cents", "balances_by_currency"])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=caissier_nom,
            user_role=membre.role,
            action=JournalAudit.Action.EXTOURNE,
            entity_type="Retour POS",
            entity_id=str(doc_retour.id),
            entity_label=numero_nc,
            after_summary=f"Retour sur {doc.number} ({retour_total_cents / 100:.2f} {doc.currency})",
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        inserer_projections_dans_snapshot(
            entreprise.id,
            produits=produits_maj or None,
            clients=client_maj_list or None,
            mouvements=mouvements_crees or None,
            ecriture=entry_sql,
            sales_doc_dict=construire_projection_document_vente(doc_retour),
            bank_tx_dict=_projeter_transaction_bancaire(tx_bq) if tx_bq else None,
        )
        snap2, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        pl2 = deepcopy(snap2.payload) if isinstance(snap2.payload, dict) else {}
        cs2 = pl2.get("companies") if isinstance(pl2.get("companies"), dict) else {}
        cid = str(entreprise.id)
        if isinstance(cs2.get(cid), dict):
            c2 = dict(cs2[cid])
            if session_sql is not None:
                _upsert_session_caisse_snapshot(c2, session_sql)
            c2["stockBatches"] = [
                projeter_lot_stock_snapshot(l)
                for l in LotStock.objects.filter(entreprise=entreprise).order_by("expiry_date", "created_at")
            ]
            cs2[cid] = c2
            pl2["companies"] = cs2
            snap2.payload = pl2
            snap2.save(update_fields=["payload", "updated_at"])

        return Response(
            {
                "ok": True,
                "creditNote": construire_projection_document_vente(doc_retour),
                "totalRefundedCents": retour_total_cents,
                "stockRestoredCount": len(mouvements_crees),
                "loyaltyPointsReversed": loyalty_reversed,
                "loyaltyPointsRestored": loyalty_restored,
                "session": projeter_session_caisse_snapshot(session_sql) if session_sql else None,
            },
            status=status.HTTP_201_CREATED,
        )


class PosAnnulerTicketView(APIView):
    """Annulation directe et contre-passation comptable/stock d'un ticket POS (superviseurs ventes)."""

    permission_classes = [PeutGererVentes]

    @transaction.atomic
    def post(self, request, pk):
        membre = request.membre_entreprise
        if not (getattr(request.user, "is_superuser", False) or membre.role in ROLES_VENTES_SUPERVISION):
            return Response(
                {
                    "ok": False,
                    "detail": (
                        "Accès refusé : seuls les responsables des ventes, comptables et "
                        "administrateurs peuvent annuler un ticket POS."
                    ),
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        entreprise = Entreprise.objects.select_for_update().get(pk=membre.entreprise_id)
        doc = (
            DocumentVente.objects.select_for_update()
            .prefetch_related("lines__product")
            .filter(entreprise=entreprise, id=pk)
            .first()
        )
        if doc is None:
            return Response({"ok": False, "detail": "Ticket POS introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if doc.type != DocumentVente.TypeDocument.RECU_VENTE:
            return Response(
                {"ok": False, "detail": "Seuls les reçus de vente POS peuvent être annulés directement."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if doc.status == DocumentVente.Statut.ANNULEE:
            return Response({"ok": False, "detail": "Ce ticket POS est déjà annulé."}, status=status.HTTP_400_BAD_REQUEST)

        retour_lie = (
            DocumentVente.objects.filter(
                entreprise=entreprise,
                type=DocumentVente.TypeDocument.NOTE_CREDIT,
                converted_from_id=doc.id,
            )
            .exclude(status=DocumentVente.Statut.ANNULEE)
            .first()
        )
        if retour_lie is not None:
            return Response(
                {
                    "ok": False,
                    "detail": f"Impossible d'annuler ce ticket : un retour ({retour_lie.number}) y est déjà rattaché.",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        body = request.data if isinstance(request.data, dict) else {}
        motif = str(body.get("reason") or "Annulation directe ticket POS").strip()[:300] or "Annulation directe ticket POS"
        date_annul = timezone.localdate()
        now_iso = timezone.now().isoformat()
        actor_name = (request.user.full_name or request.user.email or "Responsable").strip()

        snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        cid = str(entreprise.id)
        comp_snap = dict(companies.get(cid) or {}) if isinstance(companies.get(cid), dict) else {}

        wh_raw = (doc.custom_fields or {}).get("warehouseId")
        wh_sql = resoudre_entrepot_sql(entreprise, wh_raw, comp_snap=comp_snap) if wh_raw else None
        wh_uuid = wh_sql.id if wh_sql else _parse_uuid(wh_raw)

        produits_maj: list[Produit] = []
        mouvements_crees: list[MouvementStock] = []
        variant_map = (
            (doc.custom_fields or {}).get("variantByLineId")
            if isinstance((doc.custom_fields or {}).get("variantByLineId"), dict)
            else {}
        )
        batch_map_orig = (
            (doc.custom_fields or {}).get("batchByLineId")
            if isinstance((doc.custom_fields or {}).get("batchByLineId"), dict)
            else {}
        )
        for ligne in doc.lines.all():
            prod_sql = ligne.product
            if prod_sql is None or not prod_sql.track_inventory or prod_sql.type == Produit.TypeProduit.SERVICE:
                continue
            qty = Decimal(ligne.quantity or 0)
            if qty <= 0:
                continue
            v_info = variant_map.get(str(ligne.id))
            v_id = str(v_info.get("variantId") or "").strip() if isinstance(v_info, dict) else None
            allocs_ligne = batch_map_orig.get(str(ligne.id))
            if isinstance(allocs_ligne, list):
                restaurer_lots_sql(entreprise, prod_sql, allocs_ligne, ratio=Decimal("1"))
            cout_unit = max(0, int(prod_sql.purchase_cost_cents or 0))
            cout_tot = _arrondir_centimes(qty * Decimal(cout_unit))
            p_maj, mvt = appliquer_mouvement_stock_sql(
                entreprise,
                prod_sql,
                type_mvt=MouvementStock.TypeMouvement.ENTREE,
                qty_delta=qty,
                qty_mouvement=qty,
                unit_cost_cents=cout_unit,
                total_cost_cents=cout_tot,
                date_mvt=date_annul,
                reference=f"ANN-{doc.number}",
                reason=f"Annulation POS {doc.number} ({motif})",
                warehouse_id=wh_uuid,
                variant_id=v_id or None,
            )
            produits_maj.append(p_maj)
            mouvements_crees.append(mvt)

        rev_je = None
        if doc.journal_entry_id:
            orig_je = (
                EcritureComptable.objects.select_for_update()
                .prefetch_related("lines__account")
                .filter(entreprise=entreprise, id=doc.journal_entry_id)
                .first()
            )
            if orig_je is not None and orig_je.status != EcritureComptable.Statut.EXTOURNEE:
                lignes_inv = [
                    {
                        "account": l.account,
                        "account_code": l.account_code,
                        "account_name": l.account_name,
                        "description": f"Extourne {l.description or doc.number}"[:255],
                        "debit_cents": int(l.credit_cents or 0),
                        "credit_cents": int(l.debit_cents or 0),
                        "currency": l.currency,
                        "cost_center_id": l.cost_center_id,
                        "location_id": l.location_id,
                        "project_id": l.project_id,
                        "contact_id": l.contact_id,
                        "contact_name": l.contact_name,
                    }
                    for l in orig_je.lines.all()
                ]
                if lignes_inv:
                    try:
                        rev_je = EcritureComptable.comptabiliser_avec_lignes(
                            entreprise=entreprise,
                            entry_number=f"OD-ANN-{doc.number}",
                            date=date_annul,
                            journal="OD",
                            reference=doc.number,
                            memo=f"Annulation ticket POS {doc.number} ({motif})",
                            source_type="extourne_pos",
                            source_id=str(doc.id),
                            reverses_entry_id=orig_je.id,
                            created_by=actor_name,
                            lignes_data=lignes_inv,
                        )
                        orig_je.status = EcritureComptable.Statut.EXTOURNEE
                        orig_je.reversed_by_id = rev_je.id
                        orig_je.save(update_fields=["status", "reversed_by_id"])
                    except DjangoValidationError as exc:
                        return Response(
                            {"ok": False, "detail": "; ".join(exc.messages) if hasattr(exc, "messages") else str(exc)},
                            status=status.HTTP_400_BAD_REQUEST,
                        )

        # Restauration/annulation des points de fidélité sur annulation
        cf_orig_ann = doc.custom_fields if isinstance(doc.custom_fields, dict) else {}
        loyalty_earned_ann = int(cf_orig_ann.get("loyaltyPointsEarned") or 0)
        loyalty_redeemed_ann = int(cf_orig_ann.get("loyaltyPointsRedeemed") or 0)
        client_maj_ann = []
        if doc.customer and doc.customer.code != "CPT-POS" and (loyalty_earned_ann > 0 or loyalty_redeemed_ann > 0):
            cli_lock = Client.objects.select_for_update().get(pk=doc.customer_id)
            cli_lock.loyalty_points = max(0, int(cli_lock.loyalty_points or 0) - loyalty_earned_ann + loyalty_redeemed_ann)
            cli_lock.save(update_fields=["loyalty_points"])
            client_maj_ann.append(cli_lock)

        session_sql = None
        orig_sid = _parse_uuid((doc.custom_fields or {}).get("sessionId"))
        if orig_sid:
            session_sql = (
                SessionCaisse.objects.select_for_update()
                .filter(entreprise=entreprise, id=orig_sid, status=SessionCaisse.Statut.OUVERTE)
                .first()
            )
        if session_sql is not None:
            cf_orig = doc.custom_fields if isinstance(doc.custom_fields, dict) else {}
            raw_pay = cf_orig.get("payments")
            payments_parsed = []
            if isinstance(raw_pay, str) and raw_pay.strip():
                try:
                    payments_parsed = json.loads(raw_pay)
                except (ValueError, TypeError):
                    payments_parsed = []
            elif isinstance(raw_pay, list):
                payments_parsed = raw_pay

            primary_devise_ann = (entreprise.primary_currency or "USD").upper()[:3]
            fx_ann = Decimal(str(doc.exchange_rate or 1)) if doc.currency != primary_devise_ann else Decimal("1")
            cash_paid_tx = 0
            other_paid_tx = 0
            if payments_parsed:
                try:
                    change_orig = int(cf_orig.get("changeDueCents") or 0)
                except (TypeError, ValueError):
                    change_orig = 0
                cash_raw = 0
                for p_item in payments_parsed:
                    if not isinstance(p_item, dict):
                        continue
                    m_p = str(p_item.get("method") or "")
                    amt_p = int(p_item.get("amountCents") or 0)
                    net_orig_p = int(p_item.get("netOrigAmountCents") or p_item.get("originalAmountCents") or amt_p)
                    cur_p = str(p_item.get("currency") or doc.currency).upper()[:3]
                    if m_p == "especes":
                        cash_raw += amt_p
                        if net_orig_p > 0:
                            _appliquer_delta_balance_session(session_sql, cur_p, {"cashSalesCents": -net_orig_p})
                    elif m_p and m_p != "credit_client":
                        other_paid_tx += amt_p
                        if net_orig_p > 0:
                            _appliquer_delta_balance_session(session_sql, cur_p, {"otherSalesCents": -net_orig_p})
                cash_paid_tx = max(0, cash_raw - change_orig)
            else:
                m_orig = str(cf_orig.get("paymentMethod") or "especes")
                if m_orig == "especes":
                    cash_paid_tx = int(doc.paid_cents or 0)
                    _appliquer_delta_balance_session(session_sql, doc.currency, {"cashSalesCents": -cash_paid_tx})
                elif m_orig != "credit_client":
                    other_paid_tx = int(doc.paid_cents or 0)
                    _appliquer_delta_balance_session(session_sql, doc.currency, {"otherSalesCents": -other_paid_tx})

            cash_paid_base = cash_paid_tx if doc.currency == primary_devise_ann else _arrondir_centimes(Decimal(cash_paid_tx) * fx_ann)
            other_paid_base = other_paid_tx if doc.currency == primary_devise_ann else _arrondir_centimes(Decimal(other_paid_tx) * fx_ann)
            session_sql.tickets_count = max(0, int(session_sql.tickets_count or 0) - 1)
            session_sql.cash_sales_cents = max(0, int(session_sql.cash_sales_cents or 0) - cash_paid_base)
            session_sql.expected_cash_cents = int(session_sql.expected_cash_cents or 0) - cash_paid_base
            session_sql.other_sales_cents = max(0, int(session_sql.other_sales_cents or 0) - other_paid_base)
            session_sql.save(
                update_fields=["tickets_count", "cash_sales_cents", "expected_cash_cents", "other_sales_cents", "balances_by_currency"]
            )

        cf_maj = dict(doc.custom_fields or {})
        cf_maj["voidedAt"] = now_iso
        cf_maj["voidedBy"] = actor_name
        cf_maj["voidReason"] = motif
        doc.status = DocumentVente.Statut.ANNULEE
        doc.custom_fields = cf_maj
        doc.save(update_fields=["status", "custom_fields"])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=actor_name,
            user_role=membre.role,
            action=JournalAudit.Action.EXTOURNE,
            entity_type="Annulation ticket POS",
            entity_id=str(doc.id),
            entity_label=doc.number,
            after_summary=f"Annulation directe {doc.number} ({motif})",
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        inserer_projections_dans_snapshot(
            entreprise.id,
            produits=produits_maj or None,
            clients=client_maj_ann or None,
            mouvements=mouvements_crees or None,
            ecriture=rev_je,
            sales_doc_dict=construire_projection_document_vente(doc),
        )
        if isinstance(companies.get(cid), dict):
            snap2, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
            pl2 = deepcopy(snap2.payload) if isinstance(snap2.payload, dict) else {}
            cs2 = pl2.get("companies") if isinstance(pl2.get("companies"), dict) else {}
            c2 = dict(cs2.get(cid) or {})
            if session_sql is not None:
                _upsert_session_caisse_snapshot(c2, session_sql)
            c2["stockBatches"] = [
                projeter_lot_stock_snapshot(l)
                for l in LotStock.objects.filter(entreprise=entreprise).order_by("expiry_date", "created_at")
            ]
            if rev_je is not None:
                c2["journalEntries"] = [
                    (
                        {**j, "status": "extournée", "reversedById": str(rev_je.id)}
                        if isinstance(j, dict) and str(j.get("id") or "") == str(doc.journal_entry_id)
                        else j
                    )
                    for j in (c2.get("journalEntries") or [])
                ]
            cs2[cid] = c2
            pl2["companies"] = cs2
            snap2.payload = pl2
            snap2.save(update_fields=["payload", "updated_at"])

        return Response(
            {
                "ok": True,
                "receiptNumber": doc.number,
                "session": projeter_session_caisse_snapshot(session_sql) if session_sql else None,
            }
        )


class PosMouvementCaisseView(APIView):
    """Entrées de fonds, prélèvements coffre et transferts inter-caisses en session ouverte."""

    permission_classes = [PeutGererVentes]

    def get(self, request):
        entreprise = request.membre_entreprise.entreprise
        sid = str(request.query_params.get("sessionId") or "").strip()
        qs = MouvementCaisse.objects.filter(entreprise=entreprise).order_by("-created_at")
        if sid:
            s_uid = _parse_uuid(sid)
            if s_uid:
                from django.db.models import Q

                qs = qs.filter(Q(session_id=s_uid) | Q(target_session_id=s_uid))
        results = [projeter_mouvement_caisse_snapshot(m) for m in qs[:100]]
        return Response({"ok": True, "results": results})

    @transaction.atomic
    def post(self, request):
        membre = request.membre_entreprise
        entreprise = Entreprise.objects.select_for_update().get(pk=membre.entreprise_id)
        body = request.data if isinstance(request.data, dict) else {}

        sid = str(body.get("sessionId") or "").strip()
        s_uid = _parse_uuid(sid)
        type_mvt = str(body.get("type") or "").strip().lower()
        if type_mvt not in ("entree", "sortie", "transfert"):
            return Response({"ok": False, "detail": "Type de mouvement de caisse invalide."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            amount_cents = int(round(float(body.get("amountCents") or 0)))
        except (TypeError, ValueError):
            amount_cents = 0
        if amount_cents <= 0:
            return Response(
                {"ok": False, "detail": "Le montant du mouvement doit être strictement positif."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        reason = str(body.get("reason") or "").strip()[:300]
        if len(reason) < 3:
            return Response(
                {"ok": False, "detail": "Un motif d’au moins 3 caractères est obligatoire."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        source_session = (
            SessionCaisse.objects.select_for_update()
            .filter(entreprise=entreprise, id=s_uid, status=SessionCaisse.Statut.OUVERTE)
            .first()
            if s_uid
            else None
        )
        if source_session is None:
            return Response(
                {"ok": False, "detail": "Session de caisse source introuvable ou fermée."},
                status=status.HTTP_404_NOT_FOUND,
            )

        primary_devise = (entreprise.primary_currency or "USD").upper()[:3]
        devise_mvt = str(body.get("currency") or primary_devise).strip().upper()[:3] or primary_devise
        snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        cid = str(entreprise.id)
        comp_snap_mvt = dict(companies.get(cid) or {}) if isinstance(companies.get(cid), dict) else {}
        fx_mvt = (
            Decimal("1")
            if devise_mvt == primary_devise
            else _obtenir_taux_vers_base(entreprise, comp_snap_mvt, devise_mvt, primary_devise, Decimal("0"))
        )
        if fx_mvt <= 0:
            return Response(
                {"ok": False, "detail": f"Taux de change introuvable pour {devise_mvt}."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        amount_base_cents = amount_cents if devise_mvt == primary_devise else _arrondir_centimes(Decimal(amount_cents) * fx_mvt)

        if type_mvt in ("sortie", "transfert"):
            bal_cur = _normaliser_balance_devise((getattr(source_session, "balances_by_currency", None) or {}).get(devise_mvt))
            if devise_mvt == primary_devise and int(source_session.expected_cash_cents or 0) < amount_base_cents:
                return Response(
                    {"ok": False, "detail": "Solde théorique en caisse insuffisant pour effectuer cette sortie ou ce transfert."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if devise_mvt != primary_devise and int(bal_cur.get("expectedCashCents") or 0) < amount_cents and int(source_session.expected_cash_cents or 0) < amount_base_cents:
                return Response(
                    {"ok": False, "detail": f"Solde théorique en {devise_mvt} insuffisant pour effectuer cette sortie ou ce transfert."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        target_session = None
        if type_mvt == "transfert":
            target_sid = str(body.get("targetSessionId") or "").strip()
            target_uid = _parse_uuid(target_sid)
            if not target_uid or str(target_uid) == str(source_session.id):
                return Response(
                    {"ok": False, "detail": "Sélectionnez une autre caisse ouverte destinataire."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            target_session = (
                SessionCaisse.objects.select_for_update()
                .filter(entreprise=entreprise, id=target_uid, status=SessionCaisse.Statut.OUVERTE)
                .first()
            )
            if target_session is None:
                return Response(
                    {"ok": False, "detail": "Caisse destinataire introuvable ou fermée."},
                    status=status.HTTP_404_NOT_FOUND,
                )

        if type_mvt == "entree":
            source_session.cash_in_cents = int(source_session.cash_in_cents or 0) + amount_base_cents
            source_session.expected_cash_cents = int(source_session.expected_cash_cents or 0) + amount_base_cents
            _appliquer_delta_balance_session(source_session, devise_mvt, {"cashInCents": amount_cents})
            source_session.save(update_fields=["cash_in_cents", "expected_cash_cents", "balances_by_currency"])
        elif type_mvt == "sortie":
            source_session.cash_out_cents = int(source_session.cash_out_cents or 0) + amount_base_cents
            source_session.expected_cash_cents = int(source_session.expected_cash_cents or 0) - amount_base_cents
            _appliquer_delta_balance_session(source_session, devise_mvt, {"cashOutCents": amount_cents})
            source_session.save(update_fields=["cash_out_cents", "expected_cash_cents", "balances_by_currency"])
        elif type_mvt == "transfert" and target_session is not None:
            source_session.cash_transfers_out_cents = int(source_session.cash_transfers_out_cents or 0) + amount_base_cents
            source_session.expected_cash_cents = int(source_session.expected_cash_cents or 0) - amount_base_cents
            _appliquer_delta_balance_session(source_session, devise_mvt, {"cashTransfersOutCents": amount_cents})
            source_session.save(update_fields=["cash_transfers_out_cents", "expected_cash_cents", "balances_by_currency"])
            target_session.cash_transfers_in_cents = int(target_session.cash_transfers_in_cents or 0) + amount_base_cents
            target_session.expected_cash_cents = int(target_session.expected_cash_cents or 0) + amount_base_cents
            _appliquer_delta_balance_session(target_session, devise_mvt, {"cashTransfersInCents": amount_cents})
            target_session.save(update_fields=["cash_transfers_in_cents", "expected_cash_cents", "balances_by_currency"])

        devise = devise_mvt
        cashier_name = (request.user.full_name or request.user.email or "Caissier").strip()[:120]
        mvt = MouvementCaisse.objects.create(
            entreprise=entreprise,
            session=source_session,
            target_session=target_session,
            type=type_mvt,
            amount_cents=amount_cents,
            currency=devise,
            reason=reason,
            reference=str(body.get("reference") or "").strip()[:80],
            cashier_id=str(request.user.id),
            cashier_name=cashier_name,
        )
        proj_mvt = projeter_mouvement_caisse_snapshot(mvt)

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=cashier_name,
            user_role=membre.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Mouvement caisse POS",
            entity_id=str(mvt.id),
            entity_label=f"{type_mvt.upper()} {amount_cents / 100:.2f} {devise}",
            after_summary=f"{reason}{f' -> {target_session.cashier_name}' if target_session else ''}"[:500],
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        cid = str(entreprise.id)
        if isinstance(companies.get(cid), dict):
            comp_snap = dict(companies[cid])
            _upsert_session_caisse_snapshot(comp_snap, source_session)
            if target_session is not None:
                _upsert_session_caisse_snapshot(comp_snap, target_session)
            mvts_snap = list(comp_snap.get("posCashMovements") or [])
            comp_snap["posCashMovements"] = [proj_mvt] + mvts_snap[:99]
            companies[cid] = comp_snap
            payload["companies"] = companies
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])

        return Response(
            {
                "ok": True,
                "movement": proj_mvt,
                "session": projeter_session_caisse_snapshot(source_session),
            },
            status=status.HTTP_201_CREATED,
        )


class PosPromotionView(APIView):
    """Codes promotionnels POS : consultation (caisse) et gestion (superviseurs ventes)."""

    permission_classes = [PeutGererVentes]

    def get(self, request):
        entreprise = request.membre_entreprise.entreprise
        promos = [projeter_promotion_snapshot(p) for p in Promotion.objects.filter(entreprise=entreprise).order_by("-created_at")]
        return Response({"ok": True, "results": promos})

    @transaction.atomic
    def post(self, request):
        membre = request.membre_entreprise
        if not (getattr(request.user, "is_superuser", False) or membre.role in ROLES_VENTES_SUPERVISION):
            return Response(
                {
                    "ok": False,
                    "detail": (
                        "Accès refusé : seuls les responsables des ventes, comptables et "
                        "administrateurs peuvent gérer les promotions."
                    ),
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        entreprise = Entreprise.objects.select_for_update().get(pk=membre.entreprise_id)
        body = request.data if isinstance(request.data, dict) else {}

        code = re.sub(r"[^A-Z0-9_-]", "", str(body.get("code") or "").strip().upper())[:40]
        name = (str(body.get("name") or code).strip()[:120]) or code
        promo_type = str(body.get("type") or "PERCENTAGE").strip().upper()
        if len(code) < 2:
            return Response(
                {"ok": False, "detail": "Le code promotionnel doit contenir au moins 2 caractères alphanumériques."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if promo_type not in (Promotion.TypePromo.PERCENTAGE, Promotion.TypePromo.FIXED_AMOUNT):
            return Response({"ok": False, "detail": "Type de promotion invalide."}, status=status.HTTP_400_BAD_REQUEST)

        val_dec = _parse_decimal(body.get("value"), Decimal("0"))
        if val_dec <= 0 or (promo_type == Promotion.TypePromo.PERCENTAGE and val_dec > 100):
            return Response({"ok": False, "detail": "Valeur de promotion invalide."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            min_subtotal_cents = max(0, int(round(float(body.get("minSubtotalCents") or 0))))
        except (TypeError, ValueError):
            min_subtotal_cents = 0

        devise_promo = str(body.get("currency") or entreprise.primary_currency or "USD").strip().upper()[:3]
        valid_from = None
        if body.get("validFrom"):
            try:
                valid_from = date_cls.fromisoformat(str(body.get("validFrom")).strip()[:10])
            except ValueError:
                return Response({"ok": False, "detail": "Date de début invalide."}, status=status.HTTP_400_BAD_REQUEST)
        valid_to = None
        if body.get("validTo"):
            try:
                valid_to = date_cls.fromisoformat(str(body.get("validTo")).strip()[:10])
            except ValueError:
                return Response({"ok": False, "detail": "Date de fin invalide."}, status=status.HTTP_400_BAD_REQUEST)
        is_active = bool(body["isActive"]) if "isActive" in body else True

        req_uid = _parse_uuid(body.get("id"))
        existant = (
            Promotion.objects.select_for_update().filter(entreprise=entreprise, id=req_uid).first()
            if req_uid
            else Promotion.objects.select_for_update().filter(entreprise=entreprise, code__iexact=code).first()
        )
        conflit = Promotion.objects.filter(entreprise=entreprise, code__iexact=code)
        if existant is not None:
            conflit = conflit.exclude(id=existant.id)
        if conflit.exists():
            return Response(
                {"ok": False, "detail": f"Le code promotionnel « {code} » existe déjà."},
                status=status.HTTP_409_CONFLICT,
            )

        val_norm = (
            val_dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            if promo_type == Promotion.TypePromo.PERCENTAGE
            else Decimal(str(int(val_dec.quantize(Decimal("1"), rounding=ROUND_HALF_UP))))
        )
        est_modif = existant is not None
        if existant is not None:
            existant.code = code
            existant.name = name
            existant.type = promo_type
            existant.value = val_norm
            existant.currency = devise_promo
            existant.min_subtotal_cents = min_subtotal_cents
            existant.valid_from = valid_from
            existant.valid_to = valid_to
            existant.is_active = is_active
            existant.save()
            promo_obj = existant
        else:
            promo_obj = Promotion.objects.create(
                entreprise=entreprise,
                code=code,
                name=name,
                type=promo_type,
                value=val_norm,
                currency=devise_promo,
                min_subtotal_cents=min_subtotal_cents,
                valid_from=valid_from,
                valid_to=valid_to,
                is_active=is_active,
            )

        proj = projeter_promotion_snapshot(promo_obj)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=(request.user.full_name or request.user.email or "Responsable").strip(),
            user_role=membre.role,
            action=JournalAudit.Action.MODIFICATION if est_modif else JournalAudit.Action.CREATION,
            entity_type="Promotion POS",
            entity_id=str(promo_obj.id),
            entity_label=promo_obj.code,
            after_summary=(
                f"{promo_obj.code} ({promo_obj.value}%)"
                if promo_type == Promotion.TypePromo.PERCENTAGE
                else f"{promo_obj.code} ({int(promo_obj.value) / 100:.2f} {devise_promo})"
            ),
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        cid = str(entreprise.id)
        if isinstance(companies.get(cid), dict):
            comp_snap = dict(companies[cid])
            comp_snap["posPromotions"] = [
                projeter_promotion_snapshot(pr)
                for pr in Promotion.objects.filter(entreprise=entreprise).order_by("-created_at")
            ]
            companies[cid] = comp_snap
            payload["companies"] = companies
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])

        return Response(
            {"ok": True, "promotion": proj},
            status=status.HTTP_200_OK if est_modif else status.HTTP_201_CREATED,
        )


class PosPromotionDetailView(APIView):
    """Suppression sécurisée d'un code promotionnel POS (superviseurs ventes)."""

    permission_classes = [PeutGererVentes]

    @transaction.atomic
    def delete(self, request, pk):
        membre = request.membre_entreprise
        if not (getattr(request.user, "is_superuser", False) or membre.role in ROLES_VENTES_SUPERVISION):
            return Response(
                {
                    "ok": False,
                    "detail": (
                        "Accès refusé : seuls les responsables des ventes, comptables et "
                        "administrateurs peuvent supprimer des promotions."
                    ),
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        entreprise = Entreprise.objects.select_for_update().get(pk=membre.entreprise_id)
        promo = Promotion.objects.select_for_update().filter(entreprise=entreprise, id=pk).first()
        if promo is None:
            return Response({"ok": False, "detail": "Promotion introuvable."}, status=status.HTTP_404_NOT_FOUND)

        promo_id_str = str(promo.id)
        promo_code = promo.code
        promo.delete()

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=(request.user.full_name or request.user.email or "Responsable").strip(),
            user_role=membre.role,
            action=JournalAudit.Action.SUPPRESSION,
            entity_type="Promotion POS",
            entity_id=promo_id_str,
            entity_label=promo_code,
            after_summary=f"Promotion {promo_code} supprimée",
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        cid = str(entreprise.id)
        if isinstance(companies.get(cid), dict):
            comp_snap = dict(companies[cid])
            comp_snap["posPromotions"] = [
                projeter_promotion_snapshot(pr)
                for pr in Promotion.objects.filter(entreprise=entreprise).order_by("-created_at")
            ]
            companies[cid] = comp_snap
            payload["companies"] = companies
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])

        return Response({"ok": True, "deletedId": promo_id_str})


class PosEnvoyerRecuEmailView(APIView):
    """Envoi d'un reçu de caisse POS par e-mail via SMTP Django ou repli mailto."""

    permission_classes = [PeutGererVentes]

    def post(self, request):
        entreprise = request.membre_entreprise.entreprise
        body = request.data if isinstance(request.data, dict) else {}
        email = str(body.get("email") or "").strip().lower()[:254]
        if not _EMAIL_POS_RE.match(email):
            return Response({"ok": False, "detail": "Adresse e-mail invalide."}, status=status.HTTP_400_BAD_REQUEST)

        receipt_number = str(body.get("receiptNumber") or "POS").strip()[:60]
        summary_text = str(body.get("summaryText") or "").strip()[:12000]
        ticket_html = body.get("ticketHtml")
        html_msg = str(ticket_html)[:60000] if isinstance(ticket_html, str) and ticket_html.strip() else None
        sujet = f"{(entreprise.name or 'ClairLivre')[:80]} — Reçu {receipt_number}"

        email_backend = (getattr(settings, "EMAIL_BACKEND", "") or "").strip()
        email_host = (getattr(settings, "EMAIL_HOST", "") or "").strip()
        envoi_possible = bool(
            email_host
            or email_backend == "django.core.mail.backends.console.EmailBackend"
            or email_backend == "django.core.mail.backends.locmem.EmailBackend"
        )
        sent = False
        if envoi_possible:
            try:
                nb = send_mail(
                    subject=sujet,
                    message=summary_text or sujet,
                    from_email=getattr(settings, "DEFAULT_FROM_EMAIL", "noreply@clairlivre.local"),
                    recipient_list=[email],
                    html_message=html_msg,
                    fail_silently=False,
                )
                sent = nb > 0
            except Exception as exc:
                logger_pos.warning("Envoi reçu POS par e-mail échoué (%s): %s", receipt_number, exc)
                sent = False

        return Response({"ok": True, "sent": sent, "fallbackMailto": not sent})


class PosGrilleTarifaireView(APIView):
    """Grilles tarifaires POS par segment client (RETAIL / B2B / VIP) et devise."""

    permission_classes = [PeutGererVentes]

    def get(self, request):
        entreprise = request.membre_entreprise.entreprise
        rows = [
            projeter_grille_tarifaire_snapshot(g)
            for g in GrilleTarifaire.objects.filter(entreprise=entreprise).order_by("-created_at")
        ]
        return Response({"ok": True, "results": rows})

    @transaction.atomic
    def post(self, request):
        membre = request.membre_entreprise
        if not (getattr(request.user, "is_superuser", False) or membre.role in ROLES_VENTES_SUPERVISION):
            return Response(
                {
                    "ok": False,
                    "detail": (
                        "Accès refusé : seuls les responsables des ventes, comptables et "
                        "administrateurs peuvent gérer les grilles tarifaires."
                    ),
                },
                status=status.HTTP_403_FORBIDDEN,
            )
        entreprise = Entreprise.objects.select_for_update().get(pk=membre.entreprise_id)
        body = request.data if isinstance(request.data, dict) else {}

        name = str(body.get("name") or "").strip()[:120]
        if len(name) < 2:
            return Response({"ok": False, "detail": "Le nom de la grille tarifaire est requis."}, status=status.HTTP_400_BAD_REQUEST)
        seg = str(body.get("customerSegment") or "").strip().upper()
        if seg and seg not in ("RETAIL", "B2B", "VIP"):
            return Response({"ok": False, "detail": "Segment client invalide (RETAIL, B2B, VIP ou vide)."}, status=status.HTTP_400_BAD_REQUEST)
        cur = str(body.get("currency") or entreprise.primary_currency or "USD").strip().upper()[:3]
        disc = _parse_decimal(body.get("discountPercent", 0), Decimal("0"))
        if disc < 0 or disc > 100:
            return Response({"ok": False, "detail": "La remise par défaut doit être entre 0 et 100 %."}, status=status.HTTP_400_BAD_REQUEST)

        item_prices_clean = {}
        if isinstance(body.get("itemPrices"), dict):
            for k, v in body["itemPrices"].items():
                pid = str(k or "").strip()
                if not pid or v in (None, ""):
                    continue
                try:
                    c = int(round(float(v)))
                except (TypeError, ValueError):
                    continue
                if c >= 0:
                    item_prices_clean[pid] = c

        valid_from = None
        if body.get("validFrom"):
            try:
                valid_from = date_cls.fromisoformat(str(body.get("validFrom")).strip()[:10])
            except ValueError:
                return Response({"ok": False, "detail": "Date de début invalide."}, status=status.HTTP_400_BAD_REQUEST)
        valid_to = None
        if body.get("validTo"):
            try:
                valid_to = date_cls.fromisoformat(str(body.get("validTo")).strip()[:10])
            except ValueError:
                return Response({"ok": False, "detail": "Date de fin invalide."}, status=status.HTTP_400_BAD_REQUEST)
        is_active = bool(body["isActive"]) if "isActive" in body else True

        req_uid = _parse_uuid(body.get("id"))
        existant = GrilleTarifaire.objects.select_for_update().filter(entreprise=entreprise, id=req_uid).first() if req_uid else None
        est_modif = existant is not None
        if existant is not None:
            existant.name = name
            existant.customer_segment = seg
            existant.currency = cur
            existant.discount_percent = disc.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            existant.item_prices = item_prices_clean
            existant.valid_from = valid_from
            existant.valid_to = valid_to
            existant.is_active = is_active
            existant.save()
            grille = existant
        else:
            grille = GrilleTarifaire.objects.create(
                entreprise=entreprise,
                name=name,
                customer_segment=seg,
                currency=cur,
                discount_percent=disc.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
                item_prices=item_prices_clean,
                valid_from=valid_from,
                valid_to=valid_to,
                is_active=is_active,
            )

        proj = projeter_grille_tarifaire_snapshot(grille)
        snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        cid = str(entreprise.id)
        if isinstance(companies.get(cid), dict):
            comp_snap = dict(companies[cid])
            comp_snap["posPriceLists"] = [
                projeter_grille_tarifaire_snapshot(g)
                for g in GrilleTarifaire.objects.filter(entreprise=entreprise).order_by("-created_at")
            ]
            companies[cid] = comp_snap
            payload["companies"] = companies
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])

        return Response(
            {"ok": True, "priceList": proj},
            status=status.HTTP_200_OK if est_modif else status.HTTP_201_CREATED,
        )


class PosGrilleTarifaireDetailView(APIView):
    """Suppression d'une grille tarifaire POS (superviseurs ventes)."""

    permission_classes = [PeutGererVentes]

    @transaction.atomic
    def delete(self, request, pk):
        membre = request.membre_entreprise
        if not (getattr(request.user, "is_superuser", False) or membre.role in ROLES_VENTES_SUPERVISION):
            return Response({"ok": False, "detail": "Accès refusé."}, status=status.HTTP_403_FORBIDDEN)
        entreprise = Entreprise.objects.select_for_update().get(pk=membre.entreprise_id)
        grille = GrilleTarifaire.objects.select_for_update().filter(entreprise=entreprise, id=pk).first()
        if grille is None:
            return Response({"ok": False, "detail": "Grille tarifaire introuvable."}, status=status.HTTP_404_NOT_FOUND)
        gid = str(grille.id)
        grille.delete()

        snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        cid = str(entreprise.id)
        if isinstance(companies.get(cid), dict):
            comp_snap = dict(companies[cid])
            comp_snap["posPriceLists"] = [
                projeter_grille_tarifaire_snapshot(g)
                for g in GrilleTarifaire.objects.filter(entreprise=entreprise).order_by("-created_at")
            ]
            companies[cid] = comp_snap
            payload["companies"] = companies
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])
        return Response({"ok": True, "deletedId": gid})


class PosPosteCaisseView(APIView):
    """Postes / terminaux de caisse POS nommés."""

    permission_classes = [PeutGererVentes]

    def get(self, request):
        entreprise = request.membre_entreprise.entreprise
        rows = [
            projeter_poste_caisse_snapshot(p)
            for p in PosteCaisse.objects.filter(entreprise=entreprise).order_by("code", "name")
        ]
        return Response({"ok": True, "results": rows})

    @transaction.atomic
    def post(self, request):
        membre = request.membre_entreprise
        if not (getattr(request.user, "is_superuser", False) or membre.role in ROLES_VENTES_SUPERVISION):
            return Response(
                {
                    "ok": False,
                    "detail": "Accès refusé : seuls les responsables des ventes, comptables et administrateurs peuvent gérer les postes de caisse.",
                },
                status=status.HTTP_403_FORBIDDEN,
            )
        entreprise = Entreprise.objects.select_for_update().get(pk=membre.entreprise_id)
        body = request.data if isinstance(request.data, dict) else {}
        code = re.sub(r"[^A-Z0-9_-]", "", str(body.get("code") or "").strip().upper())[:32]
        name = str(body.get("name") or "").strip()[:120]
        if len(code) < 2 or len(name) < 2:
            return Response(
                {"ok": False, "detail": "Le code et le nom du poste de caisse sont obligatoires."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        wh_uid = _parse_uuid(body.get("warehouseId"))
        if wh_uid and not Entrepot.objects.filter(entreprise=entreprise, id=wh_uid).exists():
            return Response({"ok": False, "detail": "Entrepôt introuvable."}, status=status.HTTP_400_BAD_REQUEST)
        bank_uid = _parse_uuid(body.get("bankAccountId"))
        if bank_uid and not CompteBancaire.objects.filter(entreprise=entreprise, id=bank_uid).exists():
            return Response({"ok": False, "detail": "Compte caisse/banque introuvable."}, status=status.HTTP_400_BAD_REQUEST)
        blind_def = bool(body.get("blindCloseDefault", False))
        is_active = bool(body.get("isActive", True))

        req_uid = _parse_uuid(body.get("id"))
        existant = (
            PosteCaisse.objects.select_for_update().filter(entreprise=entreprise, id=req_uid).first()
            if req_uid
            else PosteCaisse.objects.select_for_update().filter(entreprise=entreprise, code__iexact=code).first()
        )
        conflit = PosteCaisse.objects.filter(entreprise=entreprise, code__iexact=code)
        if existant is not None:
            conflit = conflit.exclude(id=existant.id)
        if conflit.exists():
            return Response({"ok": False, "detail": f"Le code poste « {code} » existe déjà."}, status=status.HTTP_409_CONFLICT)

        est_modif = existant is not None
        if existant is not None:
            existant.code = code
            existant.name = name
            existant.warehouse_id = wh_uid
            existant.bank_account_id = bank_uid
            existant.blind_close_default = blind_def
            existant.is_active = is_active
            existant.save()
            poste = existant
        else:
            poste = PosteCaisse.objects.create(
                entreprise=entreprise,
                code=code,
                name=name,
                warehouse_id=wh_uid,
                bank_account_id=bank_uid,
                blind_close_default=blind_def,
                is_active=is_active,
            )

        proj = projeter_poste_caisse_snapshot(poste)
        snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        cid = str(entreprise.id)
        if isinstance(companies.get(cid), dict):
            comp_snap = dict(companies[cid])
            comp_snap["posRegisters"] = [
                projeter_poste_caisse_snapshot(p)
                for p in PosteCaisse.objects.filter(entreprise=entreprise).order_by("code", "name")
            ]
            companies[cid] = comp_snap
            payload["companies"] = companies
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])

        return Response(
            {"ok": True, "register": proj},
            status=status.HTTP_200_OK if est_modif else status.HTTP_201_CREATED,
        )


class PosPosteCaisseDetailView(APIView):
    """Suppression d'un poste de caisse POS (superviseurs ventes)."""

    permission_classes = [PeutGererVentes]

    @transaction.atomic
    def delete(self, request, pk):
        membre = request.membre_entreprise
        if not (getattr(request.user, "is_superuser", False) or membre.role in ROLES_VENTES_SUPERVISION):
            return Response({"ok": False, "detail": "Accès refusé."}, status=status.HTTP_403_FORBIDDEN)
        entreprise = Entreprise.objects.select_for_update().get(pk=membre.entreprise_id)
        poste = PosteCaisse.objects.select_for_update().filter(entreprise=entreprise, id=pk).first()
        if poste is None:
            return Response({"ok": False, "detail": "Poste de caisse introuvable."}, status=status.HTTP_404_NOT_FOUND)
        rid = str(poste.id)
        poste.delete()

        snap, _ = EspaceSnapshot.objects.select_for_update().get_or_create(id=1)
        payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        cid = str(entreprise.id)
        if isinstance(companies.get(cid), dict):
            comp_snap = dict(companies[cid])
            comp_snap["posRegisters"] = [
                projeter_poste_caisse_snapshot(p)
                for p in PosteCaisse.objects.filter(entreprise=entreprise).order_by("code", "name")
            ]
            companies[cid] = comp_snap
            payload["companies"] = companies
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])
        return Response({"ok": True, "deletedId": rid})


class PosPaiementEnLigneConfigView(APIView):
    """Retourne les passerelles Stripe/PayPal actives de l'entreprise pour la caisse POS (sans secret)."""

    permission_classes = [PeutGererVentes]

    def get(self, request):
        from .services_paiement_facture import obtenir_config_public_passerelles_factures

        membre = request.membre_entreprise
        entreprise = membre.entreprise
        currency = str(
            request.query_params.get("currency") or entreprise.primary_currency or "USD"
        ).strip().upper()[:3]
        return Response(
            {
                "ok": True,
                "onlineGateways": obtenir_config_public_passerelles_factures(entreprise, currency),
            }
        )


class PosPaiementEnLigneSessionView(APIView):
    """Initialise un PaymentIntent Stripe ou une commande PayPal v2 depuis la caisse POS avec la config marchande."""

    permission_classes = [PeutGererVentes]

    def post(self, request):
        from .models import ConfigPasserelleFacturesEntreprise
        from .services_paiement_facture import (
            construire_adaptateur_paypal_entreprise,
            construire_adaptateur_stripe_entreprise,
        )

        membre = request.membre_entreprise
        entreprise = membre.entreprise
        body = request.data if isinstance(request.data, dict) else {}

        pos_tx_id = str(body.get("posTxId") or body.get("transactionReference") or "").strip()
        if not _POS_TX_ID_RE.match(pos_tx_id):
            return Response(
                {"detail": "Identifiant de transaction POS invalide."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        method_code = str(body.get("paymentMethod") or body.get("method") or "").strip().lower()
        if method_code not in {"carte_en_ligne", "stripe", "paypal"}:
            return Response(
                {"detail": "Moyen de paiement en ligne POS non supporté (carte_en_ligne ou paypal)."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            amount_cents = int(body.get("amountCents") or 0)
        except (TypeError, ValueError):
            amount_cents = 0
        if amount_cents <= 0:
            return Response(
                {"detail": "Le montant à encaisser doit être strictement positif."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        currency = str(body.get("currency") or entreprise.primary_currency or "USD").strip().upper()[:3]
        customer_email = str(body.get("customerEmail") or "").strip()

        config = ConfigPasserelleFacturesEntreprise.objects.filter(entreprise=entreprise).first()
        if not config:
            return Response(
                {
                    "detail": "Aucune passerelle Stripe/PayPal n'est encore configurée pour cette entreprise.",
                    "configured": False,
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        supported = list(config.supported_currencies or ["USD"])
        is_paypal = method_code == "paypal"
        adapter = (
            construire_adaptateur_paypal_entreprise(config)
            if is_paypal
            else construire_adaptateur_stripe_entreprise(config)
        )
        if not adapter.est_configuree or (is_paypal and not config.paypal_enabled) or (not is_paypal and not config.stripe_enabled):
            return Response(
                {
                    "detail": (
                        "La passerelle PayPal n'est pas activée pour cette entreprise."
                        if is_paypal
                        else "La passerelle Stripe n'est pas activée pour cette entreprise."
                    ),
                    "configured": False,
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        try:
            session_gw = adapter.creer_session_paiement(
                transaction_reference=pos_tx_id,
                amount_cents=amount_cents,
                currency=currency,
                plan_name="Vente POS",
                billing_cycle="comptoir",
                customer_email=customer_email,
                company_name=entreprise.name,
                company_id=str(entreprise.id),
                plan_code="pos_comptoir",
                idempotency_key=f"cl_pos_{'pp' if is_paypal else 'st'}_{entreprise.id}_{pos_tx_id}_{amount_cents}",
                supported_currencies=supported,
                description=f"Vente comptoir {entreprise.name} ({pos_tx_id})",
                extra_metadata={"target_type": "pos"},
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

        if not session_gw.configured or not session_gw.ok:
            return Response(
                {
                    "detail": session_gw.message or "Passerelle non configurée.",
                    "configured": False,
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        return Response(
            {
                "ok": True,
                "session": {
                    "gatewayCode": session_gw.gateway_code,
                    "configured": session_gw.configured,
                    "clientSecret": session_gw.client_secret,
                    "publishableKey": session_gw.publishable_key,
                    "providerOrderId": session_gw.provider_order_id,
                    "providerTransactionId": session_gw.provider_transaction_id,
                    "checkoutUrl": session_gw.checkout_url,
                    "amountCents": session_gw.amount_cents,
                    "currency": session_gw.currency,
                    "transactionReference": pos_tx_id,
                    "message": session_gw.message,
                },
            }
        )


class PosPaiementEnLigneCapturerPayPalView(APIView):
    """Capture côté serveur une commande PayPal v2 approuvée à la caisse POS."""

    permission_classes = [PeutGererVentes]

    def post(self, request):
        from .models import ConfigPasserelleFacturesEntreprise
        from .services_paiement_facture import construire_adaptateur_paypal_entreprise

        membre = request.membre_entreprise
        entreprise = membre.entreprise
        body = request.data if isinstance(request.data, dict) else {}

        order_id = str(body.get("orderId") or body.get("providerOrderId") or "").strip()
        pos_tx_id = str(body.get("posTxId") or body.get("transactionReference") or "").strip()
        expected_amount = body.get("amountCents")
        expected_currency = str(body.get("currency") or "").strip().upper()
        if not order_id or not pos_tx_id:
            return Response(
                {"detail": "orderId et posTxId sont requis."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        config = ConfigPasserelleFacturesEntreprise.objects.filter(entreprise=entreprise).first()
        if not config or not config.paypal_enabled:
            return Response(
                {"detail": "Passerelle PayPal non activée pour cette entreprise."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        adapter = construire_adaptateur_paypal_entreprise(config)
        if not adapter.est_configuree:
            return Response(
                {"detail": "Identifiants PayPal incomplets."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        try:
            capture = adapter.capturer_commande(order_id)
        except RuntimeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

        if capture.get("company_id") and str(capture["company_id"]) != str(entreprise.id):
            return Response(
                {"detail": "Identifiant d'entreprise PayPal incohérent."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if capture.get("transaction_reference") and capture["transaction_reference"] != pos_tx_id:
            return Response(
                {"detail": "Référence de ticket POS incohérente avec la commande PayPal."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if expected_amount is not None:
            try:
                expected_amount_int = int(expected_amount)
            except (TypeError, ValueError):
                return Response(
                    {"detail": "expectedAmount invalide."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if capture.get("amount_cents") is None or int(capture["amount_cents"]) != expected_amount_int:
                return Response(
                    {"detail": "Montant capturé PayPal incohérent avec le ticket POS."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        if expected_currency and str(capture.get("currency") or "").upper() != expected_currency:
            return Response(
                {"detail": "Devise capturée PayPal incohérente avec le ticket POS."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if capture.get("status") != "COMPLETED":
            return Response(
                {"detail": f"Capture PayPal non finalisée ({capture.get('status') or 'INCONNU'})."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        return Response(
            {
                "ok": True,
                "orderId": capture.get("order_id") or order_id,
                "captureId": capture.get("capture_id") or order_id,
                "amountCents": capture.get("amount_cents"),
                "currency": capture.get("currency"),
            }
        )

