"""Endpoint atomique et idempotent d'encaissement Caisse (POS) avec support synchro hors-ligne."""
from __future__ import annotations

from copy import deepcopy
from datetime import date as date_cls
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import re
import uuid

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.banque.models import CompteBancaire, TransactionBancaire
from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.models import Entreprise, EspaceSnapshot, JournalAudit, TauxTaxe
from apps.utilisateurs.services_telephone import extraire_ip_cliente
from .views import _remplacer_references_client_snapshot

from .models import (
    Client,
    DocumentVente,
    EncaissementClient,
    LigneDocumentVente,
    MouvementStock,
    Produit,
)
from .permissions import PeutGererVentes
from .services import generer_prochain_numero_document_vente

_POS_TX_ID_RE = re.compile(r"^[A-Za-z0-9_-]{6,80}$")
_METHODES_AUTORISEES = {
    "especes": EncaissementClient.ModePaiement.ESPECES,
    "carte": EncaissementClient.ModePaiement.CARTE,
    "mobile_money": EncaissementClient.ModePaiement.MOBILE_MONEY,
    "virement": EncaissementClient.ModePaiement.VIREMENT,
    "cheque": EncaissementClient.ModePaiement.CHEQUE,
}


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
        if methode_cle not in _METHODES_AUTORISEES:
            return Response(
                {"ok": False, "detail": "Mode de paiement non supporté."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        methode_sql = _METHODES_AUTORISEES[methode_cle]
        canal_label = str(body.get("paymentChannelLabel") or "").strip()[:60]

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
                    "taxTotalCents": doc_existant.tax_total_cents,
                    "totalCents": doc_existant.total_cents,
                    "paidCents": doc_existant.paid_cents,
                    "currency": doc_existant.currency,
                },
                status=status.HTTP_200_OK,
            )

        for d_snap in comp_snap.get("salesDocuments") or []:
            if not isinstance(d_snap, dict):
                continue
            cf = d_snap.get("customFields") if isinstance(d_snap.get("customFields"), dict) else {}
            if cf.get("posTxId") == pos_tx_id or tag_idempotence in str(d_snap.get("notes") or ""):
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
                        "taxTotalCents": int(d_snap.get("taxTotalCents") or 0),
                        "totalCents": int(d_snap.get("totalCents") or 0),
                        "paidCents": int(d_snap.get("paidCents") or 0),
                        "currency": str(d_snap.get("currency") or entreprise.primary_currency or "USD"),
                    },
                    status=status.HTTP_200_OK,
                )

        # 2. Résolution client (ou création automatique du client comptoir réutilisable)
        devise = str(
            (comp_snap.get("settings") or {}).get("primaryCurrency")
            or entreprise.primary_currency
            or "USD"
        ).upper()[:3]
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

            prod_sql = None
            prod_uid = _parse_uuid(prod_id_raw)
            if prod_uid:
                prod_sql = Produit.objects.select_for_update().filter(entreprise=entreprise, id=prod_uid).first()
            if prod_sql is None and sku_raw:
                prod_sql = Produit.objects.select_for_update().filter(entreprise=entreprise, sku__iexact=sku_raw).first()

            prod_snap = produits_snap_par_id.get(prod_id_raw) or (
                produits_snap_par_sku.get(sku_raw.lower()) if sku_raw else None
            )
            if prod_sql is None and prod_snap is not None:
                sku_snapshot = str(prod_snap.get("sku") or "").strip()
                if sku_snapshot:
                    prod_sql = Produit.objects.select_for_update().filter(
                        entreprise=entreprise,
                        sku__iexact=sku_snapshot,
                    ).first()
            if prod_sql is not None and prod_snap is not None:
                prod_snap["id"] = str(prod_sql.id)

            # Prix autoritaire côté serveur dès que l'article appartient au catalogue
            if prod_sql is not None:
                unit_price_cents = max(0, int(prod_sql.sale_price_cents))
                unit_cost_cents = max(0, int(prod_sql.purchase_cost_cents))
                description = str(lb.get("description") or prod_sql.name).strip()[:255] or prod_sql.name
                track_inv = bool(prod_sql.track_inventory and prod_sql.type != Produit.TypeProduit.SERVICE)
                tax_id_ref = str(lb.get("taxRateId") or prod_sql.tax_rate_id or "").strip()
            elif prod_snap is not None:
                unit_price_cents = max(0, int(prod_snap.get("salePriceCents") or 0))
                unit_cost_cents = max(0, int(prod_snap.get("purchaseCostCents") or 0))
                description = str(lb.get("description") or prod_snap.get("name") or "Article").strip()[:255]
                track_inv = bool(prod_snap.get("trackInventory") and prod_snap.get("type") != "service")
                tax_id_ref = str(lb.get("taxRateId") or prod_snap.get("taxRateId") or "").strip()
            else:
                try:
                    unit_price_cents = int(lb.get("unitPriceCents") or 0)
                except (TypeError, ValueError):
                    return Response(
                        {"ok": False, "detail": f"Prix unitaire invalide à la ligne {idx + 1}."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                if unit_price_cents < 0:
                    return Response(
                        {"ok": False, "detail": f"Le prix unitaire ne peut pas être négatif (ligne {idx + 1})."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                unit_cost_cents = 0
                description = str(lb.get("description") or "Article divers").strip()[:255] or "Article divers"
                track_inv = False
                tax_id_ref = str(lb.get("taxRateId") or "").strip()

            taux_pct = Decimal("0")
            tax_uid = _parse_uuid(tax_id_ref)
            if tax_uid:
                tax_sql = TauxTaxe.objects.filter(entreprise=entreprise, id=tax_uid, is_active=True).first()
                if tax_sql is not None and not getattr(tax_sql, "is_withholding", False):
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
                    "product_id_snap": str(prod_snap.get("id")) if prod_snap else (str(prod_sql.id) if prod_sql else None),
                    "description": description,
                    "qty": qty,
                    "unit_price_cents": unit_price_cents,
                    "unit_cost_cents": unit_cost_cents,
                    "discount_percent": disc_pct,
                    "tax_id_ref": tax_id_ref,
                    "tax_uid": tax_uid,
                    "taux_pct": taux_pct,
                    "track_inv": track_inv,
                    "brut_cents": brut_ligne,
                    "net_avant_panier_cents": net_ligne_avant_panier,
                }
            )

        net_avant_remise_panier = max(0, subtotal_cents - discount_lignes_cents)
        remise_panier_cents = _arrondir_centimes(
            Decimal(net_avant_remise_panier) * remise_panier_pct / Decimal("100")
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

        amount_tendered_raw = body.get("amountTenderedCents")
        try:
            amount_tendered_cents = int(amount_tendered_raw) if amount_tendered_raw is not None else total_cents
        except (TypeError, ValueError):
            amount_tendered_cents = total_cents
        if methode_cle == "especes" and amount_tendered_cents < total_cents:
            return Response(
                {"ok": False, "detail": "Le montant remis en espèces est inférieur au total du ticket."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        change_due_cents = max(0, amount_tendered_cents - total_cents) if methode_cle == "especes" else 0

        # 4. Numérotation contiguë POS-AAAA-XXXX
        numero_recu = generer_prochain_numero_document_vente(entreprise, prefixe="POS", annee=date_vente.year)
        caissier_nom = request.user.full_name or request.user.email
        note_user = str(body.get("notes") or "").strip()[:400]
        note_finale = f"{note_user} {tag_idempotence}".strip() if note_user else f"Vente comptoir POS {tag_idempotence}"

        # 5. Création du reçu de vente SQL (type='recu_vente', statut='payée')
        doc = DocumentVente.objects.create(
            entreprise=entreprise,
            type=DocumentVente.TypeDocument.RECU_VENTE,
            number=numero_recu,
            customer=client_sql,
            date=date_vente,
            due_date=date_vente,
            currency=devise,
            exchange_rate=Decimal("1"),
            subtotal_cents=subtotal_cents,
            discount_total_cents=discount_total_cents,
            tax_total_cents=tax_total_cents,
            withholding_cents=0,
            shipping_cents=0,
            deposit_applied_cents=0,
            total_cents=total_cents,
            paid_cents=total_cents,
            status=DocumentVente.Statut.PAYEE,
            notes=note_finale,
            custom_fields={
                "isPos": "true",
                "posTxId": pos_tx_id,
                "paymentMethod": methode_cle,
                "paymentChannelLabel": canal_label,
                "amountTenderedCents": str(amount_tendered_cents),
                "changeDueCents": str(change_due_cents),
                "cashierName": caissier_nom,
            },
        )

        # 6. Lignes + sorties de stock automatiques
        mouvements_snap_ajoutes = []
        lignes_snap = []
        for lc in lignes_calculees:
            ligne_sql = LigneDocumentVente.objects.create(
                document=doc,
                product=lc["product_sql"],
                description=lc["description"],
                quantity=lc["qty"],
                unit_price_cents=lc["unit_price_cents"],
                discount_percent=lc["discount_percent"],
                tax_rate_id=lc["tax_uid"],
                subtotal_cents=lc["subtotal_cents"],
                tax_cents=lc["tax_cents"],
                total_cents=lc["total_cents"],
            )
            lignes_snap.append(
                {
                    "id": str(ligne_sql.id),
                    "productId": lc["product_id_snap"] or undefined_to_empty(),
                    "description": lc["description"],
                    "quantity": float(lc["qty"]),
                    "unitPriceCents": lc["unit_price_cents"],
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
                if lc["product_sql"] is not None:
                    p_sql = lc["product_sql"]
                    p_sql.stock_qty = Decimal(p_sql.stock_qty) - lc["qty"]
                    p_sql.save(update_fields=["stock_qty"])
                    mvt_sql = MouvementStock.objects.create(
                        entreprise=entreprise,
                        date=date_vente,
                        product=p_sql,
                        type=MouvementStock.TypeMouvement.SORTIE,
                        qty=lc["qty"],
                        unit_cost_cents=lc["unit_cost_cents"],
                        total_cost_cents=cout_ligne,
                        reference=numero_recu,
                        reason=f"Vente comptoir POS ({client_snap_nom})",
                    )
                    mvt_id = str(mvt_sql.id)
                else:
                    mvt_id = f"mvt_{uuid.uuid4().hex[:10]}"

                if lc["product_snap"] is not None:
                    q_avant = _parse_decimal(lc["product_snap"].get("stockQty", 0))
                    lc["product_snap"]["stockQty"] = float(q_avant - lc["qty"])

                if lc["product_id_snap"]:
                    mouvements_snap_ajoutes.append(
                        {
                            "id": mvt_id,
                            "date": date_vente.isoformat(),
                            "productId": lc["product_id_snap"],
                            "type": "sortie",
                            "qty": float(lc["qty"]),
                            "unitCostCents": lc["unit_cost_cents"],
                            "totalCostCents": cout_ligne,
                            "reference": numero_recu,
                            "reason": f"Vente comptoir POS ({client_snap_nom})",
                        }
                    )

        # 7. Résolution compte caisse / banque
        bank_id_raw = str(body.get("bankAccountId") or "").strip()
        bank_accounts_snap = list(comp_snap.get("bankAccounts") or [])
        compte_bq_sql = None
        bank_uid = _parse_uuid(bank_id_raw)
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
        if bank_id_raw:
            compte_bq_snap = next(
                (b for b in bank_accounts_snap if isinstance(b, dict) and str(b.get("id")) == bank_id_raw),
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
            (compte_bq_snap.get("id") if compte_bq_snap else None)
            or (compte_bq_sql.id if compte_bq_sql else None)
            or uuid.uuid4()
        )

        # 8. Écriture comptable équilibrée (Débit Trésorerie, Crédit Ventes + Taxes ; + CMV/Stock si configuré)
        entry_sql = None
        entry_id_str = f"je_{uuid.uuid4().hex[:10]}"
        entry_number = f"VE-{numero_recu}"
        if total_cents > 0:
            compte_treso_sql = None
            if compte_bq_sql is not None and compte_bq_sql.gl_account_id:
                compte_treso_sql = CompteComptable.objects.filter(
                    entreprise=entreprise, id=compte_bq_sql.gl_account_id
                ).first()
            if compte_treso_sql is None:
                codes_treso = ("1010", "5700", "5300", "1000", "1100", "5120") if methode_cle == "especes" else ("1100", "1020", "5120", "5200", "1010")
                compte_treso_sql = _trouver_compte_sql(entreprise, codes_treso)
            compte_ventes_sql = _trouver_compte_sql(entreprise, ("4100", "P4-4100", "7010", "7000", "4000"))
            compte_taxes_sql = _trouver_compte_sql(entreprise, ("2410", "P4-2410", "4457", "4430", "2200"))

            if compte_treso_sql and compte_ventes_sql:
                lignes_ecriture_sql = [
                    {
                        "account": compte_treso_sql,
                        "account_code": compte_treso_sql.code,
                        "account_name": compte_treso_sql.name,
                        "description": f"Encaissement POS {numero_recu} ({canal_label or methode_cle})",
                        "debit_cents": total_cents,
                        "credit_cents": 0,
                        "currency": devise,
                        "foreign_amount_cents": total_cents,
                        "exchange_rate": Decimal("1"),
                        "contact_id": str(client_sql.id),
                        "contact_name": client_snap_nom,
                    },
                    {
                        "account": compte_ventes_sql,
                        "account_code": compte_ventes_sql.code,
                        "account_name": compte_ventes_sql.name,
                        "description": f"Vente comptoir {numero_recu}",
                        "debit_cents": 0,
                        "credit_cents": net_ht_cents if (tax_total_cents and compte_taxes_sql) else total_cents,
                        "currency": devise,
                        "foreign_amount_cents": net_ht_cents if (tax_total_cents and compte_taxes_sql) else total_cents,
                        "exchange_rate": Decimal("1"),
                        "contact_id": str(client_sql.id),
                        "contact_name": client_snap_nom,
                    },
                ]
                if tax_total_cents > 0 and compte_taxes_sql:
                    lignes_ecriture_sql.append(
                        {
                            "account": compte_taxes_sql,
                            "account_code": compte_taxes_sql.code,
                            "account_name": compte_taxes_sql.name,
                            "description": f"Taxe collectée POS {numero_recu}",
                            "debit_cents": 0,
                            "credit_cents": tax_total_cents,
                            "currency": devise,
                            "foreign_amount_cents": tax_total_cents,
                            "exchange_rate": Decimal("1"),
                            "contact_id": str(client_sql.id),
                            "contact_name": client_snap_nom,
                        }
                    )
                if cout_stock_total_cents > 0:
                    compte_cmv_sql = _trouver_compte_sql(entreprise, ("5100", "6010", "6031", "5000"))
                    compte_stock_sql = _trouver_compte_sql(entreprise, ("1400", "3100", "3700", "1300"))
                    if compte_cmv_sql and compte_stock_sql:
                        lignes_ecriture_sql.extend(
                            [
                                {
                                    "account": compte_cmv_sql,
                                    "account_code": compte_cmv_sql.code,
                                    "account_name": compte_cmv_sql.name,
                                    "description": f"Coût des marchandises vendues {numero_recu}",
                                    "debit_cents": cout_stock_total_cents,
                                    "credit_cents": 0,
                                    "currency": devise,
                                    "foreign_amount_cents": cout_stock_total_cents,
                                    "exchange_rate": Decimal("1"),
                                },
                                {
                                    "account": compte_stock_sql,
                                    "account_code": compte_stock_sql.code,
                                    "account_name": compte_stock_sql.name,
                                    "description": f"Sortie de stock {numero_recu}",
                                    "debit_cents": 0,
                                    "credit_cents": cout_stock_total_cents,
                                    "currency": devise,
                                    "foreign_amount_cents": cout_stock_total_cents,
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
                    return Response(
                        {"ok": False, "detail": "; ".join(exc.messages) if hasattr(exc, "messages") else str(exc)},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

        # 9. Encaissement & transaction bancaire SQL
        enc_number = f"ENC-{numero_recu}"
        enc_sql = None
        if total_cents > 0 and compte_bq_sql is not None:
            enc_sql = EncaissementClient.objects.create(
                entreprise=entreprise,
                number=enc_number,
                customer=client_sql,
                date=date_vente,
                bank_account_id=compte_bq_sql.id,
                method=methode_sql,
                currency=devise,
                exchange_rate=Decimal("1"),
                amount_cents=total_cents,
                allocations=[{"documentId": str(doc.id), "documentNumber": numero_recu, "amountCents": total_cents}],
                reference=numero_recu,
                notes=f"Encaissement POS ({canal_label or methode_cle}) {tag_idempotence}",
                journal_entry_id=entry_sql.id if entry_sql else None,
            )
            TransactionBancaire.objects.create(
                entreprise=entreprise,
                bank_account=compte_bq_sql,
                date=date_vente,
                description=f"Vente POS {numero_recu} — {client_snap_nom}",
                payee_name=client_snap_nom,
                amount_cents=total_cents,
                currency=devise,
                status=TransactionBancaire.Statut.CATEGORISEE,
                matched_doc_id=doc.id,
                matched_doc_type="recu_vente",
                journal_entry_id=entry_sql.id if entry_sql else None,
                reference=numero_recu,
            )

        # 10. Journal d'audit scellé
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=caissier_nom,
            user_role=membre.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Vente comptoir (POS)",
            entity_id=str(doc.id),
            entity_label=numero_recu,
            after_summary=f"Reçu {numero_recu} payé ({total_cents / 100:.2f} {devise}, {canal_label or methode_cle})",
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
                    "exchangeRate": 1,
                    "lines": lignes_snap,
                    "subtotalCents": subtotal_cents,
                    "discountTotalCents": discount_total_cents,
                    "taxTotalCents": tax_total_cents,
                    "withholdingCents": 0,
                    "shippingCents": 0,
                    "depositAppliedCents": 0,
                    "totalCents": total_cents,
                    "paidCents": total_cents,
                    "status": "payée",
                    "notes": note_finale,
                    "templateStyle": "minimal",
                    "customFields": {
                        "isPos": "true",
                        "posTxId": pos_tx_id,
                        "paymentMethod": methode_cle,
                        "paymentChannelLabel": canal_label,
                        "amountTenderedCents": str(amount_tendered_cents),
                        "changeDueCents": str(change_due_cents),
                        "cashierName": caissier_nom,
                    },
                    "journalEntryId": entry_id_str if total_cents > 0 else None,
                    "createdAt": now_iso,
                },
            )
            comp_snap["salesDocuments"] = docs_snap

            if mouvements_snap_ajoutes:
                mvts_exist = list(comp_snap.get("inventoryMovements") or [])
                comp_snap["inventoryMovements"] = mouvements_snap_ajoutes + mvts_exist

            if total_cents > 0:
                encs_snap = list(comp_snap.get("customerPayments") or [])
                encs_snap.insert(
                    0,
                    {
                        "id": str(enc_sql.id) if enc_sql else f"cpay_{uuid.uuid4().hex[:10]}",
                        "number": enc_number,
                        "customerId": client_snap_id,
                        "date": date_vente.isoformat(),
                        "bankAccountId": bank_snap_id,
                        "method": methode_cle,
                        "currency": devise,
                        "exchangeRate": 1,
                        "amountCents": total_cents,
                        "allocations": [
                            {"documentId": str(doc.id), "documentNumber": numero_recu, "amountCents": total_cents}
                        ],
                        "reference": numero_recu,
                        "notes": f"Encaissement POS ({canal_label or methode_cle})",
                        "journalEntryId": entry_id_str,
                        "createdAt": now_iso,
                    },
                )
                comp_snap["customerPayments"] = encs_snap

                btx_snap = list(comp_snap.get("bankTransactions") or [])
                btx_snap.insert(
                    0,
                    {
                        "id": f"btx_{uuid.uuid4().hex[:10]}",
                        "bankAccountId": bank_snap_id,
                        "date": date_vente.isoformat(),
                        "description": f"Vente POS {numero_recu} — {client_snap_nom}",
                        "payeeName": client_snap_nom,
                        "amountCents": total_cents,
                        "currency": devise,
                        "status": "catégorisée",
                        "matchedDocId": str(doc.id),
                        "matchedDocType": "recu_vente",
                        "journalEntryId": entry_id_str,
                        "reference": numero_recu,
                    },
                )
                comp_snap["bankTransactions"] = btx_snap

                # Projection de l'écriture comptable équilibrée
                accounts_snap = list(comp_snap.get("accounts") or [])
                acc_treso = None
                if compte_bq_snap and compte_bq_snap.get("glAccountId"):
                    acc_treso = next(
                        (a for a in accounts_snap if isinstance(a, dict) and str(a.get("id")) == str(compte_bq_snap.get("glAccountId"))),
                        None,
                    )
                if acc_treso is None:
                    acc_treso = _trouver_compte_snapshot(
                        accounts_snap,
                        ("1010", "5700", "5300", "1000", "1100", "5120") if methode_cle == "especes" else ("1100", "1020", "5120", "5200", "1010"),
                        fallback_type="Actif",
                        mot_cle="caisse" if methode_cle == "especes" else "banque",
                    )
                acc_ventes = _trouver_compte_snapshot(
                    accounts_snap, ("4100", "7010", "7000", "4000"), fallback_type="Produit", mot_cle="vente"
                )
                acc_taxes = _trouver_compte_snapshot(
                    accounts_snap, ("2410", "4457", "4430", "2200"), fallback_type="Passif", mot_cle="tax"
                )
                if acc_treso and acc_ventes:
                    lignes_je_snap = [
                        {
                            "id": f"jel_{uuid.uuid4().hex[:8]}",
                            "accountId": str(acc_treso.get("id")),
                            "accountCode": str(acc_treso.get("code") or ""),
                            "accountName": str(acc_treso.get("name") or "Caisse / Banque"),
                            "description": f"Encaissement POS {numero_recu} ({canal_label or methode_cle})",
                            "debitCents": total_cents,
                            "creditCents": 0,
                            "currency": devise,
                            "contactId": client_snap_id,
                            "contactName": client_snap_nom,
                        },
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
                        },
                    ]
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
                        acc_stk = _trouver_compte_snapshot(accounts_snap, ("1400", "3100", "3700", "1300"), fallback_type="Actif", mot_cle="stock")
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
                    "afterSummary": f"Ticket {numero_recu} encaissé ({total_cents / 100:.2f} {devise})",
                },
            )
            comp_snap["auditLogs"] = audit_snap
            companies_snap[cid] = comp_snap
            payload["companies"] = companies_snap
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])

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
                "paymentMethod": methode_cle,
                "paymentChannelLabel": canal_label,
                "subtotalCents": subtotal_cents,
                "discountTotalCents": discount_total_cents,
                "taxTotalCents": tax_total_cents,
                "totalCents": total_cents,
                "paidCents": total_cents,
                "amountTenderedCents": amount_tendered_cents,
                "changeDueCents": change_due_cents,
                "currency": devise,
                "stockMovementsCount": len(mouvements_snap_ajoutes),
                "journalEntryNumber": entry_number if total_cents > 0 else None,
            },
            status=status.HTTP_201_CREATED,
        )


def undefined_to_empty() -> str:
    return ""
