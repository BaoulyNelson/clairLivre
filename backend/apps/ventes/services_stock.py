"""Services centralisés de gestion des produits, clients, stocks (CMUP/entrepôts) et écritures de stock."""
from __future__ import annotations

from copy import deepcopy
from datetime import date as date_cls
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import re
from urllib.parse import urlparse
import uuid
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.models import Entrepot, EspaceSnapshot, JournalAudit, TauxTaxe
from apps.noyau.services_snapshot import _projeter_ecriture_comptable
from .models import (
    Client,
    CodeBarreProduit,
    GrilleTarifaire,
    LotStock,
    MouvementStock,
    PosteCaisse,
    Produit,
)
from .services_codes_barres import ErreurCodeBarre, PREFIXE_EAN13_INTERNE, synchroniser_code_principal_produit


_IMAGE_DATA_URI_RE = re.compile(
    r"^data:image/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$",
    re.IGNORECASE,
)


def valider_et_nettoyer_image_url(brut: Any, *, lever_erreur: bool = True) -> str:
    """Valide et nettoie une URL d'image produit (https://, http:// ou data:image raster base64 bornée)."""
    url = str(brut or "").strip()
    if not url:
        return ""
    if any(ch.isspace() for ch in url):
        if lever_erreur:
            raise ValidationError({"imageUrl": "L'URL de l'image contient des espaces ou caractères invalides."})
        return ""
    low = url.lower()
    if low.startswith("data:"):
        if "svg" in low[:40]:
            if lever_erreur:
                raise ValidationError({"imageUrl": "Les images SVG en data URI ne sont pas autorisées."})
            return ""
        if len(url) > 700_000 or not _IMAGE_DATA_URI_RE.match(url):
            if lever_erreur:
                raise ValidationError(
                    {"imageUrl": "Image encodée invalide ou trop volumineuse (PNG/JPEG/WEBP/GIF <= 700 Ko)."}
                )
            return ""
        return url
    if len(url) > 2048:
        if lever_erreur:
            raise ValidationError({"imageUrl": "L'URL de l'image dépasse 2048 caractères."})
        return ""
    parsed = urlparse(url)
    if parsed.scheme.lower() not in ("https", "http") or not parsed.netloc or parsed.username or parsed.password:
        if lever_erreur:
            raise ValidationError({"imageUrl": "Utilisez une URL http:// ou https:// valide sans identifiants intégrés."})
        return ""
    return url


def parse_uuid(valeur: Any) -> uuid.UUID | None:
    if valeur in (None, ""):
        return None
    try:
        return uuid.UUID(str(valeur).strip())
    except (ValueError, TypeError, AttributeError):
        return None


def parse_decimal(valeur: Any, defaut: Decimal = Decimal("0")) -> Decimal:
    try:
        d = Decimal(str(valeur))
        if not d.is_finite():
            return defaut
        return d
    except (InvalidOperation, TypeError, ValueError):
        return defaut


def parse_date_iso(valeur: Any) -> date_cls:
    if isinstance(valeur, date_cls):
        return valeur
    if isinstance(valeur, str):
        try:
            return date_cls.fromisoformat(valeur.strip()[:10])
        except ValueError:
            pass
    return timezone.localdate()


def arrondir_centimes(valeur: Decimal) -> int:
    return int(valeur.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def charger_snapshot_verrouille(entreprise_id: Any) -> tuple[EspaceSnapshot | None, dict[str, Any], dict[str, Any]]:
    snap = EspaceSnapshot.objects.select_for_update().filter(pk=1).first()
    if snap is None:
        return None, {}, {}
    payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
    companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
    comp = companies.get(str(entreprise_id))
    return snap, payload, dict(comp) if isinstance(comp, dict) else {}


def sauvegarder_company_snapshot(
    snap: EspaceSnapshot | None,
    payload: dict[str, Any],
    entreprise_id: Any,
    comp: dict[str, Any],
) -> None:
    if snap is None:
        return
    companies = dict(payload.get("companies") or {}) if isinstance(payload.get("companies"), dict) else {}
    companies[str(entreprise_id)] = comp
    payload["companies"] = companies
    snap.payload = payload
    snap.save(update_fields=["payload", "updated_at"])


def resoudre_compte_sql(
    entreprise,
    identifiant_ou_codes: Any,
    comp_snap: dict[str, Any] | None = None,
) -> CompteComptable | None:
    if not identifiant_ou_codes:
        return None

    if isinstance(identifiant_ou_codes, (tuple, list)):
        for code in identifiant_ou_codes:
            c = CompteComptable.objects.filter(entreprise=entreprise, code=str(code).strip()).first()
            if c is not None:
                return c
        if isinstance(comp_snap, dict):
            comptes_snap = comp_snap.get("accounts") or []
            for code in identifiant_ou_codes:
                item = next(
                    (a for a in comptes_snap if isinstance(a, dict) and str(a.get("code") or "").strip() == str(code)),
                    None,
                )
                if item:
                    c, _ = CompteComptable.objects.get_or_create(
                        entreprise=entreprise,
                        code=str(item.get("code")).strip()[:20],
                        defaults={
                            "name": str(item.get("name") or item.get("code"))[:160],
                            "type": str(item.get("type") or "actif_courant")[:32],
                            "nature": str(item.get("nature") or "actif")
                            if str(item.get("nature") or "") in CompteComptable.Nature.values
                            else CompteComptable.Nature.ACTIF,
                            "normal_balance": "credit" if item.get("normalBalance") == "credit" else "debit",
                            "currency": str(entreprise.primary_currency or "USD")[:3],
                            "is_active": bool(item.get("isActive", True)),
                        },
                    )
                    return c
        return None

    uid = parse_uuid(identifiant_ou_codes)
    if uid is not None:
        compte = CompteComptable.objects.filter(entreprise=entreprise, id=uid).first()
        if compte is not None:
            return compte

    ident_str = str(identifiant_ou_codes).strip()
    by_code = CompteComptable.objects.filter(entreprise=entreprise, code=ident_str).first()
    if by_code is not None:
        return by_code

    if isinstance(comp_snap, dict):
        comptes_snap = comp_snap.get("accounts") or []
        item = next(
            (a for a in comptes_snap if isinstance(a, dict) and str(a.get("id") or "") == ident_str),
            None,
        )
        if item and item.get("code"):
            return resoudre_compte_sql(entreprise, (str(item.get("code")).strip(),), comp_snap=comp_snap)
    return None


def resoudre_taux_sql(
    entreprise,
    identifiant: Any,
    comp_snap: dict[str, Any] | None = None,
) -> TauxTaxe | None:
    if not identifiant:
        return None
    uid = parse_uuid(identifiant)
    if uid is not None:
        taux = TauxTaxe.objects.filter(entreprise=entreprise, id=uid).first()
        if taux is not None:
            return taux
    ident_str = str(identifiant).strip()
    taux_by_code = TauxTaxe.objects.filter(entreprise=entreprise, code__iexact=ident_str).first()
    if taux_by_code is not None:
        return taux_by_code

    if isinstance(comp_snap, dict):
        taux_snap = next(
            (t for t in (comp_snap.get("taxRates") or []) if isinstance(t, dict) and str(t.get("id") or "") == ident_str),
            None,
        )
        if taux_snap:
            code = str(taux_snap.get("code") or "").strip()[:32]
            name = str(taux_snap.get("name") or "").strip()[:120]
            if code and name:
                existant = TauxTaxe.objects.filter(entreprise=entreprise, code__iexact=code).first()
                if existant:
                    return existant
                rate_percent = parse_decimal(taux_snap.get("ratePercent"), Decimal("0"))
                scope = str(taux_snap.get("scope") or TauxTaxe.Portee.LES_DEUX)
                if scope not in TauxTaxe.Portee.values:
                    scope = TauxTaxe.Portee.LES_DEUX
                cat = str(taux_snap.get("category") or TauxTaxe.Categorie.TCA)
                if cat not in TauxTaxe.Categorie.values:
                    cat = TauxTaxe.Categorie.TCA
                collected_code = "2410"
                deductible_code = "1410"
                comptes_snap = comp_snap.get("accounts") or []
                for c in comptes_snap:
                    if isinstance(c, dict):
                        if str(c.get("id")) == str(taux_snap.get("collectedAccountId")):
                            collected_code = str(c.get("code") or "2410")[:20]
                        if str(c.get("id")) == str(taux_snap.get("deductibleAccountId")):
                            deductible_code = str(c.get("code") or "1410")[:20]
                taux, _ = TauxTaxe.objects.get_or_create(
                    entreprise=entreprise,
                    code=code,
                    defaults={
                        "name": name,
                        "rate_percent": max(Decimal("0"), min(Decimal("100"), rate_percent)),
                        "scope": scope,
                        "category": cat,
                        "is_compound": bool(taux_snap.get("isCompound", False)),
                        "is_withholding": bool(taux_snap.get("isWithholding", False)),
                        "collected_account_code": str(taux_snap.get("collectedAccountCode") or collected_code)[:20],
                        "deductible_account_code": str(taux_snap.get("deductibleAccountCode") or deductible_code)[:20],
                        "is_active": bool(taux_snap.get("isActive", True)),
                    },
                )
                return taux
    return None


def resoudre_entrepot_sql(
    entreprise,
    identifiant: Any,
    comp_snap: dict[str, Any] | None = None,
) -> Entrepot | None:
    if not identifiant:
        return Entrepot.objects.filter(entreprise=entreprise, is_default=True).first() or Entrepot.objects.filter(
            entreprise=entreprise
        ).first()
    uid = parse_uuid(identifiant)
    if uid is not None:
        ent = Entrepot.objects.filter(entreprise=entreprise, id=uid).first()
        if ent is not None:
            return ent
    ident_str = str(identifiant).strip()
    ent_by_code = Entrepot.objects.filter(entreprise=entreprise, code__iexact=ident_str).first()
    if ent_by_code is not None:
        return ent_by_code

    if isinstance(comp_snap, dict):
        wh_snap = next(
            (w for w in (comp_snap.get("warehouses") or []) if isinstance(w, dict) and str(w.get("id") or "") == ident_str),
            None,
        )
        if wh_snap:
            code = str(wh_snap.get("code") or "ENT-01").strip()[:32]
            ex = Entrepot.objects.filter(entreprise=entreprise, code__iexact=code).first()
            if ex:
                return ex
            return Entrepot.objects.create(
                entreprise=entreprise,
                code=code,
                name=str(wh_snap.get("name") or "Entrepôt")[:120],
                city=str(wh_snap.get("city") or "")[:80],
                is_default=bool(wh_snap.get("isDefault", False)),
                is_active=bool(wh_snap.get("isActive", True)),
            )
    return Entrepot.objects.filter(entreprise=entreprise, is_default=True).first() or Entrepot.objects.filter(
        entreprise=entreprise
    ).first()


def projeter_client_snapshot(client: Client) -> dict[str, Any]:
    return {
        "id": str(client.id),
        "code": client.code,
        "name": client.name,
        "companyName": client.company_name,
        "email": client.email,
        "phone": client.phone,
        "address": client.address,
        "city": client.city,
        "nif": client.nif,
        "paymentTermsDays": int(client.payment_terms_days),
        "currency": client.currency,
        "defaultTaxId": str(client.default_tax_id) if client.default_tax_id else "",
        "category": client.category,
        "segment": getattr(client, "segment", "RETAIL") or "RETAIL",
        "loyaltyPoints": int(getattr(client, "loyalty_points", 0) or 0),
        **(
            {"creditLimitCents": int(client.credit_limit_cents)}
            if client.credit_limit_cents is not None
            else {}
        ),
        "notes": client.notes,
        "customFields": client.custom_fields or {},
        "isActive": bool(client.is_active),
        "createdAt": client.created_at.isoformat() if client.created_at else timezone.now().isoformat(),
    }


def projeter_produit_snapshot(produit: Produit) -> dict[str, Any]:
    codes = list(produit.codes_barres.all())
    principal_cb = next((c for c in codes if c.principal), codes[0] if codes else None)
    return {
        "id": str(produit.id),
        "sku": produit.sku,
        "barcode": produit.barcode or "",
        "barcodeType": principal_cb.type if principal_cb else "EAN13",
        "barcodeSource": principal_cb.source if principal_cb else "FABRICANT",
        "barcodes": [
            {
                "id": str(c.id),
                "code": c.code,
                "type": c.type,
                "source": c.source,
                "principal": bool(c.principal),
                "createdAt": c.created_at.isoformat() if c.created_at else None,
            }
            for c in codes
        ],
        "name": produit.name,
        "description": produit.description,
        "type": produit.type,
        "category": produit.category,
        "brand": getattr(produit, "brand", "") or "",
        "imageUrl": getattr(produit, "image_url", "") or "",
        "unit": produit.unit,
        "salePriceCents": int(produit.sale_price_cents),
        "purchaseCostCents": int(produit.purchase_cost_cents),
        "taxRateId": str(produit.tax_rate_id) if produit.tax_rate_id else "",
        "salesAccountId": str(produit.sales_account_id) if produit.sales_account_id else "",
        "cogsAccountId": str(produit.cogs_account_id) if produit.cogs_account_id else "",
        "inventoryAccountId": str(produit.inventory_account_id) if produit.inventory_account_id else "",
        "trackInventory": bool(produit.track_inventory),
        "trackBatches": bool(getattr(produit, "track_batches", False)),
        "trackSerials": bool(getattr(produit, "track_serials", False)),
        "stockQty": float(produit.stock_qty),
        "reservedQty": float(getattr(produit, "reserved_qty", 0) or 0),
        "reorderPoint": float(produit.reorder_point),
        "kitItems": produit.kit_items or [],
        "stockByWarehouse": produit.stock_by_warehouse or {},
        "reservedByWarehouse": getattr(produit, "reserved_by_warehouse", None) or {},
        "variants": list(produit.variants or []),
        "isActive": bool(produit.is_active),
        "createdAt": produit.created_at.isoformat() if getattr(produit, "created_at", None) else None,
        "updatedAt": produit.updated_at.isoformat() if getattr(produit, "updated_at", None) else None,
    }


def projeter_grille_tarifaire_snapshot(grille: GrilleTarifaire) -> dict[str, Any]:
    return {
        "id": str(grille.id),
        "name": grille.name,
        "customerSegment": grille.customer_segment or "",
        "currency": grille.currency,
        "discountPercent": float(grille.discount_percent or 0),
        "itemPrices": dict(grille.item_prices or {}),
        "validFrom": grille.valid_from.isoformat() if grille.valid_from else None,
        "validTo": grille.valid_to.isoformat() if grille.valid_to else None,
        "isActive": bool(grille.is_active),
        "createdAt": grille.created_at.isoformat() if grille.created_at else None,
    }


def projeter_poste_caisse_snapshot(poste: PosteCaisse) -> dict[str, Any]:
    return {
        "id": str(poste.id),
        "code": poste.code,
        "name": poste.name,
        "warehouseId": str(poste.warehouse_id) if poste.warehouse_id else None,
        "bankAccountId": str(poste.bank_account_id) if poste.bank_account_id else None,
        "blindCloseDefault": bool(poste.blind_close_default),
        "isActive": bool(poste.is_active),
        "createdAt": poste.created_at.isoformat() if poste.created_at else None,
    }


def projeter_lot_stock_snapshot(lot: LotStock) -> dict[str, Any]:
    return {
        "id": str(lot.id),
        "productId": str(lot.product_id),
        "warehouseId": str(lot.warehouse_id) if lot.warehouse_id else None,
        "batchNumber": lot.batch_number,
        "expiryDate": lot.expiry_date.isoformat() if lot.expiry_date else None,
        "qty": float(lot.qty or 0),
        "unitCostCents": int(lot.unit_cost_cents or 0),
        "notes": lot.notes or "",
        "createdAt": lot.created_at.isoformat() if lot.created_at else None,
    }


def projeter_mouvement_stock_snapshot(mvt: MouvementStock) -> dict[str, Any]:
    return {
        "id": str(mvt.id),
        "date": mvt.date.isoformat(),
        "productId": str(mvt.product_id),
        "warehouseId": str(mvt.warehouse_id) if mvt.warehouse_id else None,
        "type": mvt.type,
        "qty": float(mvt.qty),
        "unitCostCents": int(mvt.unit_cost_cents),
        "totalCostCents": int(mvt.total_cost_cents),
        "reference": mvt.reference,
        "reason": mvt.reason,
        "journalEntryId": str(mvt.journal_entry_id) if mvt.journal_entry_id else None,
    }


def remplacer_references_produit_snapshot(comp_snap: dict[str, Any], ancien_id: str, nouvel_id: str) -> None:
    if not isinstance(comp_snap, dict) or not ancien_id or ancien_id == nouvel_id:
        return
    for p in comp_snap.get("products") or []:
        if isinstance(p, dict):
            if str(p.get("id") or "") == ancien_id:
                p["id"] = nouvel_id
            for ki in p.get("kitItems") or []:
                if isinstance(ki, dict) and str(ki.get("productId") or "") == ancien_id:
                    ki["productId"] = nouvel_id
    for coll in ("salesDocuments", "purchaseDocuments", "purchaseOrders"):
        for doc in comp_snap.get(coll) or []:
            if not isinstance(doc, dict):
                continue
            for line in doc.get("lines") or []:
                if isinstance(line, dict) and str(line.get("productId") or "") == ancien_id:
                    line["productId"] = nouvel_id
    for mvt in comp_snap.get("inventoryMovements") or []:
        if isinstance(mvt, dict) and str(mvt.get("productId") or "") == ancien_id:
            mvt["productId"] = nouvel_id


def resoudre_produit_ou_creer_depuis_snapshot(
    entreprise,
    identifier: Any,
    *,
    sku: str | None = None,
    comp_snap: dict[str, Any] | None = None,
) -> Produit | None:
    ident_str = str(identifier or "").strip()
    uid = parse_uuid(ident_str)
    if uid is not None:
        prod = Produit.objects.select_for_update().filter(entreprise=entreprise, id=uid).first()
        if prod is not None:
            return prod
    sku_clean = str(sku or "").strip()
    if sku_clean:
        prod = Produit.objects.select_for_update().filter(entreprise=entreprise, sku__iexact=sku_clean).first()
        if prod is not None:
            return prod

    if not isinstance(comp_snap, dict):
        return None

    products_snap = comp_snap.get("products") or []
    prod_snap = next(
        (
            p
            for p in products_snap
            if isinstance(p, dict)
            and (
                (ident_str and str(p.get("id") or "") == ident_str)
                or (sku_clean and str(p.get("sku") or "").strip().lower() == sku_clean.lower())
            )
        ),
        None,
    )
    if prod_snap is None:
        return None

    sku_snap = str(prod_snap.get("sku") or "").strip()[:48] or f"ART-{uuid.uuid4().hex[:6].upper()}"
    prod_sql = Produit.objects.select_for_update().filter(entreprise=entreprise, sku__iexact=sku_snap).first()
    if prod_sql is not None:
        ancien_id = str(prod_snap.get("id") or "")
        remplacer_references_produit_snapshot(comp_snap, ancien_id, str(prod_sql.id))
        return prod_sql

    ptype = str(prod_snap.get("type") or Produit.TypeProduit.PRODUIT)
    if ptype not in Produit.TypeProduit.values:
        ptype = Produit.TypeProduit.PRODUIT

    tax_sql = resoudre_taux_sql(entreprise, prod_snap.get("taxRateId"), comp_snap=comp_snap)
    sales_acc = resoudre_compte_sql(entreprise, prod_snap.get("salesAccountId"), comp_snap=comp_snap)
    cogs_acc = resoudre_compte_sql(entreprise, prod_snap.get("cogsAccountId"), comp_snap=comp_snap)
    inv_acc = resoudre_compte_sql(entreprise, prod_snap.get("inventoryAccountId"), comp_snap=comp_snap)

    kit_items_clean = []
    for ki in prod_snap.get("kitItems") or []:
        if isinstance(ki, dict) and ki.get("productId"):
            comp_prod = resoudre_produit_ou_creer_depuis_snapshot(entreprise, ki.get("productId"), comp_snap=comp_snap)
            kit_items_clean.append(
                {
                    "productId": str(comp_prod.id) if comp_prod else str(ki.get("productId")),
                    "qty": float(parse_decimal(ki.get("qty"), Decimal("1"))),
                }
            )

    sbw_clean = {}
    if isinstance(prod_snap.get("stockByWarehouse"), dict):
        for k, v in prod_snap["stockByWarehouse"].items():
            ent_sql = resoudre_entrepot_sql(entreprise, k, comp_snap=comp_snap)
            clef = str(ent_sql.id) if ent_sql else str(k)
            sbw_clean[clef] = float(parse_decimal(v, Decimal("0")))

    barcode_raw = str(prod_snap.get("barcode") or "").strip()[:64]
    if barcode_raw and Produit.objects.filter(entreprise=entreprise, barcode=barcode_raw).exists():
        barcode_raw = ""

    reserved_bw_clean = {}
    if isinstance(prod_snap.get("reservedByWarehouse"), dict):
        for k, v in prod_snap["reservedByWarehouse"].items():
            ent_sql = resoudre_entrepot_sql(entreprise, k, comp_snap=comp_snap)
            clef = str(ent_sql.id) if ent_sql else str(k)
            reserved_bw_clean[clef] = max(0.0, float(parse_decimal(v, Decimal("0"))))

    prod_sql = Produit.objects.create(
        entreprise=entreprise,
        sku=sku_snap,
        barcode=barcode_raw,
        name=str(prod_snap.get("name") or sku_snap)[:500],
        description=str(prod_snap.get("description") or ""),
        type=ptype,
        category=str(prod_snap.get("category") or "Général")[:80],
        brand=str(prod_snap.get("brand") or "")[:80],
        image_url=valider_et_nettoyer_image_url(prod_snap.get("imageUrl"), lever_erreur=False),
        unit=str(prod_snap.get("unit") or "Unité")[:32],
        sale_price_cents=max(0, int(prod_snap.get("salePriceCents") or 0)),
        purchase_cost_cents=max(0, int(prod_snap.get("purchaseCostCents") or 0)),
        tax_rate_id=tax_sql.id if tax_sql else None,
        sales_account_id=sales_acc.id if sales_acc else None,
        cogs_account_id=cogs_acc.id if cogs_acc else None,
        inventory_account_id=inv_acc.id if inv_acc else None,
        track_inventory=bool(prod_snap.get("trackInventory", True)),
        track_batches=bool(prod_snap.get("trackBatches", False)),
        track_serials=bool(prod_snap.get("trackSerials", False)),
        stock_qty=parse_decimal(prod_snap.get("stockQty"), Decimal("0")),
        reserved_qty=max(Decimal("0"), parse_decimal(prod_snap.get("reservedQty"), Decimal("0"))),
        reorder_point=parse_decimal(prod_snap.get("reorderPoint"), Decimal("0")),
        kit_items=kit_items_clean,
        stock_by_warehouse=sbw_clean,
        reserved_by_warehouse=reserved_bw_clean,
        variants=list(prod_snap.get("variants") or []) if isinstance(prod_snap.get("variants"), list) else [],
        is_active=bool(prod_snap.get("isActive", True)),
    )

    if barcode_raw:
        try:
            source_cb = str(prod_snap.get("barcodeSource") or "").strip() or (
                "GENERE" if len(barcode_raw) == 13 and barcode_raw.startswith(PREFIXE_EAN13_INTERNE) else "FABRICANT"
            )
            synchroniser_code_principal_produit(
                prod_sql,
                barcode_raw,
                type_demande=str(prod_snap.get("barcodeType") or "").strip() or None,
                source=source_cb,
            )
        except (ErreurCodeBarre, IntegrityError):
            pass

    for item in prod_snap.get("barcodes") or []:
        if not isinstance(item, dict):
            continue
        code_sec = str(item.get("code") or "").strip()
        if not code_sec or code_sec == prod_sql.barcode:
            continue
        try:
            CodeBarreProduit.objects.get_or_create(
                entreprise=entreprise,
                code=code_sec,
                defaults={
                    "produit": prod_sql,
                    "type": str(item.get("type") or "EAN13")[:16],
                    "source": str(item.get("source") or "FABRICANT")[:16],
                    "principal": False,
                },
            )
        except (ErreurCodeBarre, IntegrityError):
            continue

    ancien_id = str(prod_snap.get("id") or "")
    remplacer_references_produit_snapshot(comp_snap, ancien_id, str(prod_sql.id))
    return prod_sql


def appliquer_mouvement_stock_sql(
    entreprise,
    produit: Produit,
    *,
    type_mvt: str,
    qty_delta: Decimal,
    qty_mouvement: Decimal | None = None,
    unit_cost_cents: int,
    date_mvt: date_cls,
    reference: str,
    reason: str,
    warehouse_id: uuid.UUID | None = None,
    journal_entry_id: uuid.UUID | None = None,
    maj_cmup: bool = False,
    total_cost_cents: int | None = None,
    variant_id: str | None = None,
) -> tuple[Produit, MouvementStock]:
    produit_verrouille = Produit.objects.select_for_update().get(pk=produit.pk)
    qte_avant = Decimal(produit_verrouille.stock_qty)
    nouvelle_qte = qte_avant + Decimal(qty_delta)
    if produit_verrouille.track_inventory and Decimal(qty_delta) < 0:
        if nouvelle_qte < 0:
            raise DjangoValidationError(
                f"Stock insuffisant pour « {produit_verrouille.name} » "
                f"(disponible : {qte_avant}, requis : {abs(Decimal(qty_delta))})."
            )

    variant_id_clean = str(variant_id or "").strip()
    if variant_id_clean and produit_verrouille.track_inventory and Decimal(qty_delta) < 0:
        variante_stockee = next(
            (
                v for v in (produit_verrouille.variants or [])
                if isinstance(v, dict) and str(v.get("id") or "").strip() == variant_id_clean
            ),
            None,
        )
        if variante_stockee is not None:
            qte_var_avant = parse_decimal(variante_stockee.get("stockQty"), Decimal("0"))
            if qte_var_avant + Decimal(qty_delta) < 0:
                raise DjangoValidationError(
                    f"Stock insuffisant pour « {produit_verrouille.name} » "
                    f"(disponible : {qte_var_avant}, requis : {abs(Decimal(qty_delta))})."
                )

    update_fields = ["stock_qty"]
    if variant_id_clean and isinstance(produit_verrouille.variants, list) and produit_verrouille.variants:
        nouvelles_variantes = []
        variante_trouvee = False
        somme_var = Decimal("0")
        for var in produit_verrouille.variants:
            if isinstance(var, dict):
                v_copie = dict(var)
                if str(v_copie.get("id") or "").strip() == variant_id_clean:
                    q_var_avant = parse_decimal(v_copie.get("stockQty"), Decimal("0"))
                    q_var_apres = q_var_avant + Decimal(qty_delta)
                    v_copie["stockQty"] = float(q_var_apres)
                    variante_trouvee = True
                somme_var += parse_decimal(v_copie.get("stockQty"), Decimal("0"))
                nouvelles_variantes.append(v_copie)
        if variante_trouvee:
            produit_verrouille.variants = nouvelles_variantes
            nouvelle_qte = somme_var
            update_fields.append("variants")

    if maj_cmup and Decimal(qty_delta) > 0 and unit_cost_cents > 0:
        ancienne_val = qte_avant * Decimal(max(0, int(produit_verrouille.purchase_cost_cents)))
        ajout_val = Decimal(qty_delta) * Decimal(unit_cost_cents)
        if nouvelle_qte > 0:
            nouveau_cmup = arrondir_centimes((ancienne_val + ajout_val) / nouvelle_qte)
        else:
            nouveau_cmup = int(unit_cost_cents)
        produit_verrouille.purchase_cost_cents = max(0, nouveau_cmup)
        update_fields.append("purchase_cost_cents")

    produit_verrouille.stock_qty = nouvelle_qte
    if warehouse_id is not None:
        sbw = dict(produit_verrouille.stock_by_warehouse or {})
        wh_key = str(warehouse_id)
        qte_wh_avant = parse_decimal(sbw.get(wh_key), Decimal("0"))
        sbw[wh_key] = float(qte_wh_avant + Decimal(qty_delta))
        produit_verrouille.stock_by_warehouse = sbw
        update_fields.append("stock_by_warehouse")

    produit_verrouille.save(update_fields=update_fields)

    qte_enregistree = qty_mouvement if qty_mouvement is not None else abs(Decimal(qty_delta))
    cout_total = (
        int(total_cost_cents)
        if total_cost_cents is not None
        else arrondir_centimes(abs(Decimal(qty_delta)) * Decimal(max(0, int(unit_cost_cents))))
    )
    mvt = MouvementStock.objects.create(
        entreprise=entreprise,
        date=date_mvt,
        product=produit_verrouille,
        warehouse_id=warehouse_id,
        type=type_mvt,
        qty=qte_enregistree,
        unit_cost_cents=max(0, int(unit_cost_cents)),
        total_cost_cents=max(0, cout_total),
        reference=str(reference)[:80],
        reason=str(reason)[:255],
        journal_entry_id=journal_entry_id,
    )
    return produit_verrouille, mvt


def inserer_projections_dans_snapshot(
    entreprise_id: Any,
    *,
    produits: list[Produit] | None = None,
    clients: list[Client] | None = None,
    mouvements: list[MouvementStock] | None = None,
    ecriture: EcritureComptable | None = None,
    ecriture_extournee: EcritureComptable | None = None,
    encaissement_dict: dict[str, Any] | None = None,
    bank_tx_dict: dict[str, Any] | None = None,
    sales_doc_dict: dict[str, Any] | None = None,
    purchase_doc_dict: dict[str, Any] | None = None,
    purchase_order_dict: dict[str, Any] | None = None,
    goods_receipt_dict: dict[str, Any] | None = None,
    vendor_payment_dict: dict[str, Any] | None = None,
    vendor_dict: dict[str, Any] | None = None,
    audit_dict: dict[str, Any] | None = None,
) -> None:
    snap, payload, comp = charger_snapshot_verrouille(entreprise_id)
    if snap is None or not comp:
        return

    if produits:
        liste = list(comp.get("products") or [])
        par_id = {str(p.id): projeter_produit_snapshot(p) for p in produits}
        nouveaux = []
        vus = set()
        for item in liste:
            if isinstance(item, dict) and str(item.get("id") or "") in par_id:
                pid = str(item.get("id"))
                nouveaux.append(par_id[pid])
                vus.add(pid)
            else:
                nouveaux.append(item)
        for pid, proj in par_id.items():
            if pid not in vus:
                nouveaux.insert(0, proj)
        comp["products"] = nouveaux

    if clients:
        liste = list(comp.get("customers") or [])
        par_id = {str(c.id): projeter_client_snapshot(c) for c in clients}
        nouveaux = []
        vus = set()
        for item in liste:
            if isinstance(item, dict) and str(item.get("id") or "") in par_id:
                cid = str(item.get("id"))
                nouveaux.append(par_id[cid])
                vus.add(cid)
            else:
                nouveaux.append(item)
        for cid, proj in par_id.items():
            if cid not in vus:
                nouveaux.insert(0, proj)
        comp["customers"] = nouveaux

    if mouvements:
        liste = list(comp.get("inventoryMovements") or [])
        proj_mvts = [projeter_mouvement_stock_snapshot(m) for m in mouvements]
        ids_ajoutes = {m["id"] for m in proj_mvts}
        comp["inventoryMovements"] = proj_mvts + [
            x for x in liste if not (isinstance(x, dict) and str(x.get("id") or "") in ids_ajoutes)
        ]

    if ecriture_extournee is not None:
        jes = list(comp.get("journalEntries") or [])
        eid_ext = str(ecriture_extournee.id)
        comp["journalEntries"] = [
            _projeter_ecriture_comptable(ecriture_extournee)
            if isinstance(j, dict) and str(j.get("id") or "") == eid_ext
            else j
            for j in jes
        ]

    if ecriture is not None:
        jes = list(comp.get("journalEntries") or [])
        proj_e = _projeter_ecriture_comptable(ecriture)
        comp["journalEntries"] = [proj_e] + [
            j for j in jes if not (isinstance(j, dict) and str(j.get("id") or "") == proj_e["id"])
        ]

    if encaissement_dict is not None:
        liste = list(comp.get("customerPayments") or [])
        comp["customerPayments"] = [encaissement_dict] + [
            x for x in liste if not (isinstance(x, dict) and str(x.get("id") or "") == str(encaissement_dict.get("id")))
        ]

    if bank_tx_dict is not None:
        liste = list(comp.get("bankTransactions") or [])
        comp["bankTransactions"] = [bank_tx_dict] + [
            x for x in liste if not (isinstance(x, dict) and str(x.get("id") or "") == str(bank_tx_dict.get("id")))
        ]

    if sales_doc_dict is not None:
        liste = list(comp.get("salesDocuments") or [])
        comp["salesDocuments"] = [sales_doc_dict] + [
            x
            for x in liste
            if not (
                isinstance(x, dict)
                and (str(x.get("id") or "") == str(sales_doc_dict.get("id")) or x.get("number") == sales_doc_dict.get("number"))
            )
        ]

    if purchase_doc_dict is not None:
        liste = list(comp.get("purchaseDocuments") or [])
        comp["purchaseDocuments"] = [purchase_doc_dict] + [
            x
            for x in liste
            if not (
                isinstance(x, dict)
                and (str(x.get("id") or "") == str(purchase_doc_dict.get("id")) or x.get("number") == purchase_doc_dict.get("number"))
            )
        ]

    if purchase_order_dict is not None:
        liste = list(comp.get("purchaseOrders") or [])
        comp["purchaseOrders"] = [purchase_order_dict] + [
            x
            for x in liste
            if not (
                isinstance(x, dict)
                and (str(x.get("id") or "") == str(purchase_order_dict.get("id")) or x.get("number") == purchase_order_dict.get("number"))
            )
        ]

    if goods_receipt_dict is not None:
        liste = list(comp.get("goodsReceipts") or [])
        comp["goodsReceipts"] = [goods_receipt_dict] + [
            x for x in liste if not (isinstance(x, dict) and str(x.get("id") or "") == str(goods_receipt_dict.get("id")))
        ]

    if vendor_payment_dict is not None:
        liste = list(comp.get("vendorPayments") or [])
        comp["vendorPayments"] = [vendor_payment_dict] + [
            x for x in liste if not (isinstance(x, dict) and str(x.get("id") or "") == str(vendor_payment_dict.get("id")))
        ]

    if vendor_dict is not None:
        liste = list(comp.get("vendors") or [])
        comp["vendors"] = [vendor_dict] + [
            x for x in liste if not (isinstance(x, dict) and str(x.get("id") or "") == str(vendor_dict.get("id")))
        ]

    if audit_dict is not None:
        liste = list(comp.get("auditLogs") or [])
        comp["auditLogs"] = [audit_dict] + liste

    sauvegarder_company_snapshot(snap, payload, entreprise_id, comp)


def ajuster_stock_unitaire_sql(
    entreprise,
    *,
    produit_id: Any,
    delta_quantite: Any,
    motif: str,
    date_ajustement: Any = None,
    warehouse_id: Any = None,
    user: Any = None,
    user_role: str = "",
) -> dict[str, Any]:
    _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
    prod = resoudre_produit_ou_creer_depuis_snapshot(entreprise, produit_id, comp_snap=comp_snap)
    if prod is None:
        raise ValidationError({"productId": "Produit introuvable dans l'entreprise active."})

    delta = parse_decimal(delta_quantite, Decimal("0"))
    if delta == 0:
        raise ValidationError({"deltaQty": "La variation de quantité doit être non nulle."})
    if Decimal(prod.stock_qty) + delta < 0:
        raise ValidationError({"deltaQty": "La quantité en stock résultante ne peut pas être négative."})

    wh_sql = resoudre_entrepot_sql(entreprise, warehouse_id, comp_snap=comp_snap) if warehouse_id else None
    wh_uuid = wh_sql.id if wh_sql else parse_uuid(warehouse_id)
    date_val = parse_date_iso(date_ajustement)
    motif_clean = str(motif or "Ajustement manuel de stock").strip()[:255] or "Ajustement manuel de stock"
    cout_unitaire = max(0, int(prod.purchase_cost_cents))
    montant_centimes = arrondir_centimes(abs(delta) * Decimal(cout_unitaire))
    created_by = (getattr(user, "full_name", "") or getattr(user, "email", "") or "Système").strip()

    ecriture = None
    if montant_centimes > 0:
        compte_stock = (
            resoudre_compte_sql(entreprise, prod.inventory_account_id, comp_snap=comp_snap)
            or resoudre_compte_sql(entreprise, ("1300", "P4-1300", "1400", "3100", "3700"), comp_snap=comp_snap)
        )
        compte_contrepartie = (
            resoudre_compte_sql(entreprise, prod.cogs_account_id, comp_snap=comp_snap)
            or resoudre_compte_sql(
                entreprise,
                ("7180", "P4-7180", "5100", "P4-5100", "6010")
                if delta > 0
                else ("6185", "P4-6185", "5100", "P4-5100", "6010", "6140"),
                comp_snap=comp_snap,
            )
        )
        if compte_stock is None or compte_contrepartie is None:
            raise ValidationError("Les comptes de stock ou de coût des ventes ne sont pas configurés.")

        num_suffix = uuid.uuid4().hex[:6].upper()
        try:
            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=f"OD-STK-{date_val.year}-{num_suffix}",
                date=date_val,
                journal="OD",
                reference=f"ADJ-{prod.sku}",
                memo=f"Ajustement stock ({motif_clean}) — {prod.name}",
                source_type="ajustement_stock",
                source_id=str(prod.id),
                created_by=created_by,
                lignes_data=[
                    {
                        "account": compte_stock if delta >= 0 else compte_contrepartie,
                        "account_code": (compte_stock if delta >= 0 else compte_contrepartie).code,
                        "account_name": (compte_stock if delta >= 0 else compte_contrepartie).name,
                        "description": motif_clean,
                        "debit_cents": montant_centimes,
                        "credit_cents": 0,
                        "currency": entreprise.primary_currency or "USD",
                    },
                    {
                        "account": compte_contrepartie if delta >= 0 else compte_stock,
                        "account_code": (compte_contrepartie if delta >= 0 else compte_stock).code,
                        "account_name": (compte_contrepartie if delta >= 0 else compte_stock).name,
                        "description": motif_clean,
                        "debit_cents": 0,
                        "credit_cents": montant_centimes,
                        "currency": entreprise.primary_currency or "USD",
                    },
                ],
            )
        except DjangoValidationError as exc:
            raise ValidationError(exc.messages) from exc

    prod_maj, mvt = appliquer_mouvement_stock_sql(
        entreprise,
        prod,
        type_mvt=MouvementStock.TypeMouvement.AJUSTEMENT,
        qty_delta=delta,
        qty_mouvement=abs(delta),
        unit_cost_cents=cout_unitaire,
        total_cost_cents=montant_centimes,
        date_mvt=date_val,
        reference=f"ADJ-{prod.sku}",
        reason=motif_clean,
        warehouse_id=wh_uuid,
        journal_entry_id=ecriture.id if ecriture else None,
    )

    if user is not None:
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(user.id),
            user_name=created_by,
            user_role=user_role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Ajustement stock",
            entity_id=str(prod_maj.id),
            entity_label=prod_maj.sku,
            after_summary=f"{'+' if delta > 0 else ''}{delta} ({motif_clean})",
        )

    inserer_projections_dans_snapshot(
        entreprise.id,
        produits=[prod_maj],
        mouvements=[mvt],
        ecriture=ecriture,
    )
    return {
        "product": prod_maj,
        "movement": mvt,
        "journal_entry": ecriture,
    }


def ajuster_stock_lot_sql(
    entreprise,
    *,
    items: list[dict[str, Any]],
    reason: str,
    date_ajustement: Any = None,
    warehouse_id: Any = None,
    user: Any = None,
    user_role: str = "",
) -> dict[str, Any]:
    _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
    date_val = parse_date_iso(date_ajustement)
    motif_clean = str(reason or "Inventaire physique multi-lignes").strip()[:255] or "Inventaire physique multi-lignes"
    wh_sql = resoudre_entrepot_sql(entreprise, warehouse_id, comp_snap=comp_snap) if warehouse_id else None
    wh_uuid = wh_sql.id if wh_sql else parse_uuid(warehouse_id)

    lignes_valides = []
    for item in items or []:
        if not isinstance(item, dict):
            continue
        delta = parse_decimal(item.get("qtyDelta") if "qtyDelta" in item else item.get("qty_delta"), Decimal("0"))
        if delta == 0:
            continue
        prod = resoudre_produit_ou_creer_depuis_snapshot(
            entreprise,
            item.get("productId") or item.get("product_id"),
            comp_snap=comp_snap,
        )
        if prod is None:
            raise ValidationError({"items": "Un article sélectionné pour l'ajustement est introuvable."})
        if Decimal(prod.stock_qty) + delta < 0:
            raise ValidationError({"items": f"Stock négatif interdit pour « {prod.name} »."})
        lignes_valides.append((prod, delta))

    if not lignes_valides:
        raise ValidationError({"items": "Aucune ligne valide avec une variation de quantité non nulle."})

    compte_perte = resoudre_compte_sql(entreprise, ("6185", "P4-6185", "6140", "P4-6140", "5100"), comp_snap=comp_snap)
    compte_gain = resoudre_compte_sql(entreprise, ("7180", "P4-7180", "4100", "P4-4100"), comp_snap=comp_snap)
    ref = f"INV-ADJ-{uuid.uuid4().hex[:6].upper()}"
    devise_base = entreprise.primary_currency or "USD"
    created_by = (getattr(user, "full_name", "") or getattr(user, "email", "") or "Système").strip()

    lignes_ecriture = []
    for prod, delta in lignes_valides:
        if not prod.track_inventory:
            continue
        val_centimes = arrondir_centimes(abs(delta) * Decimal(max(0, int(prod.purchase_cost_cents))))
        if val_centimes <= 0:
            continue
        compte_stock = (
            resoudre_compte_sql(entreprise, prod.inventory_account_id, comp_snap=comp_snap)
            or resoudre_compte_sql(entreprise, ("1300", "P4-1300", "1400", "3100", "3700"), comp_snap=comp_snap)
        )
        if compte_stock is None or compte_perte is None or compte_gain is None:
            raise ValidationError("Comptes comptables de stock ou de régularisation (1300 / 6185 / 7180) non configurés.")
        if delta > 0:
            lignes_ecriture.extend(
                [
                    {
                        "account": compte_stock,
                        "account_code": compte_stock.code,
                        "account_name": compte_stock.name,
                        "description": f"Entrée stock (+{delta}) — {prod.name}",
                        "debit_cents": val_centimes,
                        "credit_cents": 0,
                        "currency": devise_base,
                    },
                    {
                        "account": compte_gain,
                        "account_code": compte_gain.code,
                        "account_name": compte_gain.name,
                        "description": f"Régularisation stock (+) — {motif_clean}",
                        "debit_cents": 0,
                        "credit_cents": val_centimes,
                        "currency": devise_base,
                    },
                ]
            )
        else:
            lignes_ecriture.extend(
                [
                    {
                        "account": compte_perte,
                        "account_code": compte_perte.code,
                        "account_name": compte_perte.name,
                        "description": f"Écart / perte d'inventaire ({delta}) — {motif_clean}",
                        "debit_cents": val_centimes,
                        "credit_cents": 0,
                        "currency": devise_base,
                    },
                    {
                        "account": compte_stock,
                        "account_code": compte_stock.code,
                        "account_name": compte_stock.name,
                        "description": f"Sortie stock ({delta}) — {prod.name}",
                        "debit_cents": 0,
                        "credit_cents": val_centimes,
                        "currency": devise_base,
                    },
                ]
            )

    ecriture = None
    if lignes_ecriture:
        try:
            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=f"IM-{date_val.year}-{uuid.uuid4().hex[:6].upper()}",
                date=date_val,
                journal="IM",
                reference=ref,
                memo=f"Ajustement d'inventaire ({motif_clean})",
                source_type="ajustement_stock",
                created_by=created_by,
                lignes_data=lignes_ecriture,
            )
        except DjangoValidationError as exc:
            raise ValidationError(exc.messages) from exc

    produits_maj = []
    mouvements = []
    for prod, delta in lignes_valides:
        cout_u = max(0, int(prod.purchase_cost_cents))
        prod_maj, mvt = appliquer_mouvement_stock_sql(
            entreprise,
            prod,
            type_mvt=MouvementStock.TypeMouvement.AJUSTEMENT,
            qty_delta=delta,
            qty_mouvement=delta,
            unit_cost_cents=cout_u,
            total_cost_cents=arrondir_centimes(abs(delta) * Decimal(cout_u)),
            date_mvt=date_val,
            reference=ref,
            reason=motif_clean,
            warehouse_id=wh_uuid,
            journal_entry_id=ecriture.id if ecriture else None,
        )
        produits_maj.append(prod_maj)
        mouvements.append(mvt)

    if user is not None:
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(user.id),
            user_name=created_by,
            user_role=user_role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Ajustement stock multi-lignes",
            entity_id=str(ecriture.id if ecriture else entreprises_fallback_id(entreprise)),
            entity_label=ref,
            after_summary=f"{len(lignes_valides)} article(s) — {motif_clean}",
        )

    inserer_projections_dans_snapshot(
        entreprise.id,
        produits=produits_maj,
        mouvements=mouvements,
        ecriture=ecriture,
    )
    return {
        "reference": ref,
        "products": produits_maj,
        "movements": mouvements,
        "journal_entry": ecriture,
    }


def entreprises_fallback_id(entreprise) -> str:
    return str(getattr(entreprise, "id", ""))


def assembler_kit_sql(
    entreprise,
    *,
    kit_id: Any,
    qty: Any,
    date_assemblage: Any = None,
    warehouse_id: Any = None,
    user: Any = None,
    user_role: str = "",
) -> dict[str, Any]:
    _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
    kit = resoudre_produit_ou_creer_depuis_snapshot(entreprise, kit_id, comp_snap=comp_snap)
    if kit is None:
        raise ValidationError({"kitId": "Kit / lot introuvable dans l'entreprise active."})

    kit_items = kit.kit_items if isinstance(kit.kit_items, list) else []
    if not kit_items:
        raise ValidationError({"kitId": "Ce produit ne contient aucun composant de nomenclature (kitItems)."})

    assemble_qty = parse_decimal(qty, Decimal("0"))
    if assemble_qty <= 0:
        raise ValidationError({"qty": "La quantité à assembler doit être strictement positive."})

    date_val = parse_date_iso(date_assemblage)
    wh_sql = resoudre_entrepot_sql(entreprise, warehouse_id, comp_snap=comp_snap) if warehouse_id else None
    wh_uuid = wh_sql.id if wh_sql else parse_uuid(warehouse_id)
    devise_base = entreprise.primary_currency or "USD"
    created_by = (getattr(user, "full_name", "") or getattr(user, "email", "") or "Système").strip()
    ref = f"KIT-{uuid.uuid4().hex[:6].upper()}"

    lignes_ecriture = []
    composants_a_consommer = []
    total_cout_composants_centimes = 0

    for ki in kit_items:
        if not isinstance(ki, dict) or not ki.get("productId"):
            continue
        comp = resoudre_produit_ou_creer_depuis_snapshot(entreprise, ki.get("productId"), comp_snap=comp_snap)
        if comp is None:
            raise ValidationError({"kitItems": f"Composant introuvable ({ki.get('productId')})."})
        qte_par_kit = parse_decimal(ki.get("qty"), Decimal("0"))
        if qte_par_kit <= 0:
            continue
        requis = qte_par_kit * assemble_qty
        if comp.track_inventory and Decimal(comp.stock_qty) < requis:
            raise ValidationError(
                {"qty": f"Stock insuffisant pour « {comp.name} » : disponible {comp.stock_qty}, requis {requis}."}
            )
        val_comp = arrondir_centimes(requis * Decimal(max(0, int(comp.purchase_cost_cents))))
        total_cout_composants_centimes += val_comp
        composants_a_consommer.append((comp, requis, val_comp))
        if val_comp > 0:
            compte_stk_comp = (
                resoudre_compte_sql(entreprise, comp.inventory_account_id, comp_snap=comp_snap)
                or resoudre_compte_sql(entreprise, ("1300", "P4-1300", "1400", "3100", "3700"), comp_snap=comp_snap)
            )
            if compte_stk_comp is None:
                raise ValidationError("Le compte de stock des composants n'est pas configuré.")
            lignes_ecriture.append(
                {
                    "account": compte_stk_comp,
                    "account_code": compte_stk_comp.code,
                    "account_name": compte_stk_comp.name,
                    "description": f"Consommation composant ({requis}) — {comp.name}",
                    "debit_cents": 0,
                    "credit_cents": val_comp,
                    "currency": devise_base,
                }
            )

    unit_kit_cost = arrondir_centimes(Decimal(total_cout_composants_centimes) / assemble_qty)
    valeur_assemblee_exacte = arrondir_centimes(Decimal(unit_kit_cost) * assemble_qty)
    ancienne_val = (
        arrondir_centimes(Decimal(kit.stock_qty) * Decimal(max(0, int(kit.purchase_cost_cents))))
        if kit.track_inventory
        else 0
    )
    nouvelle_qte = Decimal(kit.stock_qty) + assemble_qty
    nouveau_cout_unitaire = (
        arrondir_centimes((Decimal(ancienne_val) + Decimal(valeur_assemblee_exacte)) / nouvelle_qte)
        if nouvelle_qte > 0
        else unit_kit_cost
    )
    delta_valorisation = arrondir_centimes(nouvelle_qte * Decimal(nouveau_cout_unitaire)) - ancienne_val
    ecart_residuel = total_cout_composants_centimes - delta_valorisation

    if delta_valorisation > 0:
        compte_stk_kit = (
            resoudre_compte_sql(entreprise, kit.inventory_account_id, comp_snap=comp_snap)
            or resoudre_compte_sql(entreprise, ("1300", "P4-1300", "1400", "3100", "3700"), comp_snap=comp_snap)
        )
        if compte_stk_kit is None:
            raise ValidationError("Le compte de stock du kit n'est pas configuré.")
        lignes_ecriture.append(
            {
                "account": compte_stk_kit,
                "account_code": compte_stk_kit.code,
                "account_name": compte_stk_kit.name,
                "description": f"Entrée kit assemblé (+{assemble_qty}) — {kit.name}",
                "debit_cents": delta_valorisation,
                "credit_cents": 0,
                "currency": devise_base,
            }
        )

    if ecart_residuel != 0:
        compte_ecart = (
            resoudre_compte_sql(entreprise, ("6185", "P4-6185", "6140", "P4-6140"), comp_snap=comp_snap)
            if ecart_residuel > 0
            else resoudre_compte_sql(entreprise, ("7180", "P4-7180", "4100", "P4-4100"), comp_snap=comp_snap)
        )
        if compte_ecart is None:
            raise ValidationError("Compte d'écart d'arrondi de stock non configuré.")
        lignes_ecriture.append(
            {
                "account": compte_ecart,
                "account_code": compte_ecart.code,
                "account_name": compte_ecart.name,
                "description": f"Arrondi d'assemblage kit — {kit.name}",
                "debit_cents": max(0, ecart_residuel),
                "credit_cents": max(0, -ecart_residuel),
                "currency": devise_base,
            }
        )

    ecriture = None
    if lignes_ecriture:
        try:
            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=f"IM-{date_val.year}-{uuid.uuid4().hex[:6].upper()}",
                date=date_val,
                journal="IM",
                reference=ref,
                memo=f"Assemblage de {assemble_qty} × {kit.name}",
                source_type="assemblage_kit",
                source_id=str(kit.id),
                created_by=created_by,
                lignes_data=lignes_ecriture,
            )
        except DjangoValidationError as exc:
            raise ValidationError(exc.messages) from exc

    produits_maj = []
    mouvements = []
    for comp, requis, val_comp in composants_a_consommer:
        if comp.track_inventory:
            comp_maj, mvt_c = appliquer_mouvement_stock_sql(
                entreprise,
                comp,
                type_mvt=MouvementStock.TypeMouvement.SORTIE,
                qty_delta=-requis,
                qty_mouvement=requis,
                unit_cost_cents=max(0, int(comp.purchase_cost_cents)),
                total_cost_cents=val_comp,
                date_mvt=date_val,
                reference=ref,
                reason=f"Consommation pour assemblage {kit.name}",
                warehouse_id=wh_uuid,
                journal_entry_id=ecriture.id if ecriture else None,
            )
            produits_maj.append(comp_maj)
            mouvements.append(mvt_c)

    kit_verrouille = Produit.objects.select_for_update().get(pk=kit.pk)
    kit_verrouille.track_inventory = True
    kit_verrouille.purchase_cost_cents = max(0, nouveau_cout_unitaire)
    kit_verrouille.save(update_fields=["track_inventory", "purchase_cost_cents"])

    kit_maj, mvt_kit = appliquer_mouvement_stock_sql(
        entreprise,
        kit_verrouille,
        type_mvt=MouvementStock.TypeMouvement.ASSEMBLAGE,
        qty_delta=assemble_qty,
        qty_mouvement=assemble_qty,
        unit_cost_cents=nouveau_cout_unitaire,
        total_cost_cents=arrondir_centimes(assemble_qty * Decimal(nouveau_cout_unitaire)),
        date_mvt=date_val,
        reference=ref,
        reason=f"Assemblage kit ({assemble_qty} unités)",
        warehouse_id=wh_uuid,
        journal_entry_id=ecriture.id if ecriture else None,
    )
    produits_maj.append(kit_maj)
    mouvements.insert(0, mvt_kit)

    if user is not None:
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(user.id),
            user_name=created_by,
            user_role=user_role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Assemblage kit",
            entity_id=str(kit_maj.id),
            entity_label=f"{assemble_qty} × {kit_maj.name}",
            after_summary=f"Coût unitaire : {nouveau_cout_unitaire} cts",
        )

    inserer_projections_dans_snapshot(
        entreprise.id,
        produits=produits_maj,
        mouvements=mouvements,
        ecriture=ecriture,
    )
    return {
        "reference": ref,
        "kit": kit_maj,
        "unit_kit_cost_cents": nouveau_cout_unitaire,
        "movements": mouvements,
        "journal_entry": ecriture,
    }


def deduire_lots_fefo_sql(
    entreprise,
    produit: Produit,
    *,
    qty: Decimal,
    warehouse_id: uuid.UUID | None = None,
    batch_number: str = "",
    date_ref: date_cls | None = None,
) -> list[dict[str, Any]]:
    """Déduit une quantité depuis les lots du produit (lot ciblé ou FEFO non expirés en priorité)."""
    if qty <= 0 or not produit.track_batches:
        return []
    qs = LotStock.objects.select_for_update().filter(entreprise=entreprise, product=produit, qty__gt=0)
    if warehouse_id is not None:
        qs_wh = qs.filter(warehouse_id=warehouse_id)
        if qs_wh.exists():
            qs = qs_wh
    batch_clean = str(batch_number or "").strip()
    if batch_clean:
        lot = qs.filter(batch_number__iexact=batch_clean).first()
        if lot is None or Decimal(lot.qty) < qty:
            raise ValidationError(
                {"batchNumber": f"Quantité disponible insuffisante sur le lot « {batch_clean} » pour « {produit.name} »."}
            )
        lot.qty = Decimal(lot.qty) - qty
        lot.save(update_fields=["qty"])
        return [{"batchId": str(lot.id), "batchNumber": lot.batch_number, "qty": float(qty)}]

    today = date_ref or timezone.localdate()
    lots_all = list(qs.order_by("expiry_date", "created_at"))
    if not lots_all:
        return []
    # Exclure les lots explicitement expirés sauf s'il n'en existe aucun non expiré
    lots_valides = [l for l in lots_all if l.expiry_date is None or l.expiry_date >= today]
    # Trier : dates les plus proches d'abord, puis lots sans date d'expiration
    lots_tries = sorted(
        lots_valides,
        key=lambda l: (0 if l.expiry_date is not None else 1, l.expiry_date or date_cls.max, l.created_at),
    )
    total_dispo = sum(Decimal(l.qty) for l in lots_tries)
    if total_dispo < qty:
        raise ValidationError(
            {"batchNumber": f"Stock en lots non expirés insuffisant pour « {produit.name} » (disponible : {total_dispo})."}
        )

    restant = qty
    allocations: list[dict[str, Any]] = []
    for lot in lots_tries:
        if restant <= 0:
            break
        prendre = min(Decimal(lot.qty), restant)
        if prendre > 0:
            lot.qty = Decimal(lot.qty) - prendre
            lot.save(update_fields=["qty"])
            allocations.append({"batchId": str(lot.id), "batchNumber": lot.batch_number, "qty": float(prendre)})
            restant -= prendre
    return allocations


def restaurer_lots_sql(
    entreprise,
    produit: Produit,
    allocations: list[dict[str, Any]] | None,
    *,
    ratio: Decimal = Decimal("1"),
) -> list[LotStock]:
    """Restaure les quantités de lots lors d'un retour ou d'une annulation POS."""
    if not allocations or not produit.track_batches:
        return []
    lots_maj: list[LotStock] = []
    for alloc in allocations:
        if not isinstance(alloc, dict):
            continue
        q_orig = parse_decimal(alloc.get("qty"), Decimal("0"))
        q_restore = (q_orig * ratio).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)
        if q_restore <= 0:
            continue
        lot = None
        lot_uid = parse_uuid(alloc.get("batchId"))
        if lot_uid:
            lot = LotStock.objects.select_for_update().filter(entreprise=entreprise, product=produit, id=lot_uid).first()
        if lot is None and alloc.get("batchNumber"):
            lot = LotStock.objects.select_for_update().filter(
                entreprise=entreprise, product=produit, batch_number=str(alloc.get("batchNumber"))[:64]
            ).first()
        if lot is not None:
            lot.qty = Decimal(lot.qty) + q_restore
            lot.save(update_fields=["qty"])
            lots_maj.append(lot)
    return lots_maj

