"""Vues DRF pour les transferts inter-entrepôts et campagnes d'inventaire physique."""
from copy import deepcopy
from decimal import Decimal
import uuid

from django.db import transaction
from django.utils import timezone
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.noyau.models import Entreprise, Entrepot, EspaceSnapshot, JournalAudit
from apps.noyau.permissions import ROLES_ACHATS, ROLES_TOUS, EstMembreEntreprise
from apps.utilisateurs.services_telephone import extraire_ip_cliente
from .models import CampagneInventaire, LotStock, MouvementStock, Produit, SequenceDocument, TransfertStock
from .permissions import ROLES_GESTION_PRODUITS
from .services_stock import (
    ajuster_stock_lot_sql,
    appliquer_mouvement_stock_sql,
    arrondir_centimes,
    charger_snapshot_verrouille,
    inserer_projections_dans_snapshot,
    parse_date_iso,
    parse_decimal,
    parse_uuid,
    projeter_lot_stock_snapshot,
    projeter_mouvement_stock_snapshot,
    projeter_produit_snapshot,
    resoudre_entrepot_sql,
    resoudre_produit_ou_creer_depuis_snapshot,
    sauvegarder_company_snapshot,
)

ROLES_STOCKS_AVANCES = ROLES_GESTION_PRODUITS | ROLES_ACHATS


class PeutGererStocksAvances(EstMembreEntreprise):
    """Lecture pour tous les membres actifs; mutations réservées aux gestionnaires ventes/achats/compta."""

    message = "Accès refusé : votre rôle ne permet pas de gérer les transferts ou campagnes d'inventaire."

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        role = getattr(getattr(request, "membre_entreprise", None), "role", None)
        if request.method in permissions.SAFE_METHODS:
            return role in ROLES_TOUS
        return role in ROLES_STOCKS_AVANCES


def _generer_numero_stock(entreprise: Entreprise, prefixe: str, annee: int) -> str:
    seq, _ = SequenceDocument.objects.select_for_update().get_or_create(
        entreprise=entreprise,
        prefix=prefixe[:16],
        year=annee,
        defaults={"last_sequence": 0},
    )
    seq.last_sequence += 1
    seq.save(update_fields=["last_sequence"])
    return f"{prefixe}-{annee}-{seq.last_sequence:04d}"


def _quantite_entrepot_produit(prod: Produit, wh: Entrepot) -> Decimal:
    sbw = prod.stock_by_warehouse if isinstance(prod.stock_by_warehouse, dict) else {}
    wh_key = str(wh.id)
    if wh_key in sbw:
        return parse_decimal(sbw.get(wh_key), Decimal("0"))
    if not sbw and wh.is_default:
        return Decimal(prod.stock_qty)
    return Decimal("0")


def _initialiser_entrepot_si_absent(prod: Produit, wh: Entrepot) -> None:
    sbw = dict(prod.stock_by_warehouse or {}) if isinstance(prod.stock_by_warehouse, dict) else {}
    wh_key = str(wh.id)
    if wh_key not in sbw and not sbw and wh.is_default:
        sbw[wh_key] = float(Decimal(prod.stock_qty))
        prod.stock_by_warehouse = sbw
        prod.save(update_fields=["stock_by_warehouse"])


def projeter_transfert_stock_snapshot(tr: TransfertStock) -> dict:
    return {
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


def projeter_campagne_inventaire_snapshot(inv: CampagneInventaire) -> dict:
    return {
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


def _mettre_a_jour_snapshot_collection(entreprise_id: uuid.UUID, cle: str, proj: dict) -> None:
    snap, payload, comp_snap = charger_snapshot_verrouille(entreprise_id)
    if snap is None or comp_snap is None:
        return
    liste = list(comp_snap.get(cle) or [])
    comp_snap[cle] = [proj] + [
        x for x in liste if not (isinstance(x, dict) and str(x.get("id") or "") == str(proj.get("id")))
    ]
    sauvegarder_company_snapshot(snap, payload, entreprise_id, comp_snap)


class TransfertStockViewSet(viewsets.ViewSet):
    """Transferts inter-entrepôts avec déduction source et réception destination."""

    permission_classes = [PeutGererStocksAvances]

    def list(self, request):
        entreprise = request.membre_entreprise.entreprise
        rows = [
            projeter_transfert_stock_snapshot(tr)
            for tr in TransfertStock.objects.filter(entreprise=entreprise).order_by("-date", "-created_at")
        ]
        return Response({"ok": True, "results": rows})

    @transaction.atomic
    def create(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        body = request.data if isinstance(request.data, dict) else {}

        src_raw = body.get("sourceWarehouseId") or body.get("source_warehouse_id")
        dst_raw = body.get("destWarehouseId") or body.get("dest_warehouse_id")
        src_wh = resoudre_entrepot_sql(entreprise, src_raw, comp_snap=comp_snap) if src_raw else None
        dst_wh = resoudre_entrepot_sql(entreprise, dst_raw, comp_snap=comp_snap) if dst_raw else None
        if src_wh is None or dst_wh is None:
            raise ValidationError({"sourceWarehouseId": "Sélectionnez un entrepôt source et un entrepôt destination valides."})
        if src_wh.id == dst_wh.id:
            raise ValidationError({"destWarehouseId": "L'entrepôt destination doit être différent de l'entrepôt source."})

        raw_lines = body.get("lines") or []
        if not isinstance(raw_lines, list) or len(raw_lines) == 0:
            raise ValidationError({"lines": "Ajoutez au moins un article à transférer."})

        lignes_resolues: list[tuple[Produit, Decimal]] = []
        lignes_json: list[dict] = []
        for item in raw_lines:
            if not isinstance(item, dict):
                continue
            qty = parse_decimal(item.get("quantity"), Decimal("0"))
            if qty <= 0:
                raise ValidationError({"lines": "Chaque quantité transférée doit être strictement positive."})
            prod = resoudre_produit_ou_creer_depuis_snapshot(
                entreprise,
                item.get("productId") or item.get("product_id"),
                comp_snap=comp_snap,
            )
            if prod is None:
                raise ValidationError({"lines": "Un article sélectionné pour le transfert est introuvable."})
            lignes_resolues.append((prod, qty))
            lignes_json.append(
                {
                    "productId": str(prod.id),
                    "productName": prod.name,
                    "sku": prod.sku,
                    "quantity": float(qty),
                    "unitCostCents": max(0, int(prod.purchase_cost_cents)),
                }
            )

        statut_demande = str(body.get("status") or TransfertStock.Statut.EN_TRANSIT).strip()
        if statut_demande not in (TransfertStock.Statut.BROUILLON, TransfertStock.Statut.EN_TRANSIT):
            statut_demande = TransfertStock.Statut.EN_TRANSIT

        date_val = parse_date_iso(body.get("date"))
        notes = str(body.get("notes") or "").strip()[:1000]
        created_by = (getattr(request.user, "full_name", "") or getattr(request.user, "email", "") or "Utilisateur").strip()[:120]
        numero = _generer_numero_stock(entreprise, "TRF", date_val.year)
        now = timezone.now()

        produits_maj = []
        mouvements = []
        if statut_demande == TransfertStock.Statut.EN_TRANSIT:
            for prod, qty in lignes_resolues:
                _initialiser_entrepot_si_absent(prod, src_wh)
                dispo_src = _quantite_entrepot_produit(prod, src_wh)
                if prod.track_inventory and (dispo_src < qty or Decimal(prod.stock_qty) < qty):
                    raise ValidationError(
                        {
                            "lines": f"Stock insuffisant dans « {src_wh.name} » pour « {prod.name} » (disponible : {dispo_src})."
                        }
                    )
                cout_u = max(0, int(prod.purchase_cost_cents))
                prod_maj, mvt = appliquer_mouvement_stock_sql(
                    entreprise,
                    prod,
                    type_mvt=MouvementStock.TypeMouvement.SORTIE,
                    qty_delta=-qty,
                    qty_mouvement=qty,
                    unit_cost_cents=cout_u,
                    total_cost_cents=arrondir_centimes(qty * Decimal(cout_u)),
                    date_mvt=date_val,
                    reference=numero,
                    reason=f"Transfert vers {dst_wh.name}",
                    warehouse_id=src_wh.id,
                )
                produits_maj.append(prod_maj)
                mouvements.append(mvt)

        tr = TransfertStock.objects.create(
            entreprise=entreprise,
            number=numero,
            date=date_val,
            source_warehouse_id=src_wh.id,
            dest_warehouse_id=dst_wh.id,
            status=statut_demande,
            lines=lignes_json,
            notes=notes,
            created_by=created_by,
            dispatched_at=now if statut_demande == TransfertStock.Statut.EN_TRANSIT else None,
        )

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=created_by,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Transfert de stock",
            entity_id=str(tr.id),
            entity_label=tr.number,
            after_summary=f"{src_wh.code} → {dst_wh.code} ({len(lignes_json)} article(s), statut {tr.status})",
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        if produits_maj or mouvements:
            inserer_projections_dans_snapshot(entreprise.id, produits=produits_maj, mouvements=mouvements)
        proj = projeter_transfert_stock_snapshot(tr)
        _mettre_a_jour_snapshot_collection(entreprise.id, "stockTransfers", proj)
        return Response({"ok": True, "transfer": proj}, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="dispatch")
    @transaction.atomic
    def dispatch_transfer(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        tr = TransfertStock.objects.select_for_update().filter(entreprise=entreprise, id=pk).first()
        if tr is None:
            return Response({"ok": False, "detail": "Transfert introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if tr.status != TransfertStock.Statut.BROUILLON:
            return Response({"ok": False, "detail": "Seul un transfert en brouillon peut être expédié."}, status=status.HTTP_400_BAD_REQUEST)

        src_wh = Entrepot.objects.filter(entreprise=entreprise, id=tr.source_warehouse_id).first()
        dst_wh = Entrepot.objects.filter(entreprise=entreprise, id=tr.dest_warehouse_id).first()
        if src_wh is None or dst_wh is None:
            raise ValidationError("Entrepôt source ou destination introuvable.")

        produits_maj = []
        mouvements = []
        for item in tr.lines or []:
            if not isinstance(item, dict):
                continue
            prod = Produit.objects.select_for_update().filter(entreprise=entreprise, id=item.get("productId")).first()
            if prod is None:
                raise ValidationError("Un article du transfert est introuvable.")
            qty = parse_decimal(item.get("quantity"), Decimal("0"))
            _initialiser_entrepot_si_absent(prod, src_wh)
            dispo_src = _quantite_entrepot_produit(prod, src_wh)
            if prod.track_inventory and (dispo_src < qty or Decimal(prod.stock_qty) < qty):
                raise ValidationError(f"Stock insuffisant dans « {src_wh.name} » pour « {prod.name} » (disponible : {dispo_src}).")
            cout_u = max(0, int(prod.purchase_cost_cents))
            prod_maj, mvt = appliquer_mouvement_stock_sql(
                entreprise,
                prod,
                type_mvt=MouvementStock.TypeMouvement.SORTIE,
                qty_delta=-qty,
                qty_mouvement=qty,
                unit_cost_cents=cout_u,
                total_cost_cents=arrondir_centimes(qty * Decimal(cout_u)),
                date_mvt=timezone.localdate(),
                reference=tr.number,
                reason=f"Expédition transfert vers {dst_wh.name}",
                warehouse_id=src_wh.id,
            )
            produits_maj.append(prod_maj)
            mouvements.append(mvt)

        tr.status = TransfertStock.Statut.EN_TRANSIT
        tr.dispatched_at = timezone.now()
        tr.save(update_fields=["status", "dispatched_at"])

        inserer_projections_dans_snapshot(entreprise.id, produits=produits_maj, mouvements=mouvements)
        proj = projeter_transfert_stock_snapshot(tr)
        _mettre_a_jour_snapshot_collection(entreprise.id, "stockTransfers", proj)
        return Response({"ok": True, "transfer": proj})

    @action(detail=True, methods=["post"], url_path="recevoir")
    @transaction.atomic
    def recevoir(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        tr = TransfertStock.objects.select_for_update().filter(entreprise=entreprise, id=pk).first()
        if tr is None:
            return Response({"ok": False, "detail": "Transfert introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if tr.status != TransfertStock.Statut.EN_TRANSIT:
            return Response({"ok": False, "detail": "Seul un transfert en transit peut être réceptionné."}, status=status.HTTP_400_BAD_REQUEST)

        src_wh = Entrepot.objects.filter(entreprise=entreprise, id=tr.source_warehouse_id).first()
        dst_wh = Entrepot.objects.filter(entreprise=entreprise, id=tr.dest_warehouse_id).first()
        if dst_wh is None:
            raise ValidationError("Entrepôt destination introuvable.")

        produits_maj = []
        mouvements = []
        for item in tr.lines or []:
            if not isinstance(item, dict):
                continue
            prod = Produit.objects.select_for_update().filter(entreprise=entreprise, id=item.get("productId")).first()
            if prod is None:
                raise ValidationError("Un article du transfert est introuvable.")
            qty = parse_decimal(item.get("quantity"), Decimal("0"))
            cout_u = max(0, int(item.get("unitCostCents") or prod.purchase_cost_cents))
            prod_maj, mvt = appliquer_mouvement_stock_sql(
                entreprise,
                prod,
                type_mvt=MouvementStock.TypeMouvement.ENTREE,
                qty_delta=qty,
                qty_mouvement=qty,
                unit_cost_cents=cout_u,
                total_cost_cents=arrondir_centimes(qty * Decimal(cout_u)),
                date_mvt=timezone.localdate(),
                reference=tr.number,
                reason=f"Réception transfert depuis {src_wh.name if src_wh else 'source'}",
                warehouse_id=dst_wh.id,
            )
            produits_maj.append(prod_maj)
            mouvements.append(mvt)

        tr.status = TransfertStock.Statut.RECU
        tr.received_at = timezone.now()
        tr.save(update_fields=["status", "received_at"])

        user_name = (getattr(request.user, "full_name", "") or getattr(request.user, "email", "") or "Utilisateur").strip()
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=user_name,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Transfert de stock",
            entity_id=str(tr.id),
            entity_label=tr.number,
            after_summary=f"Réceptionné dans {dst_wh.code}",
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        inserer_projections_dans_snapshot(entreprise.id, produits=produits_maj, mouvements=mouvements)
        proj = projeter_transfert_stock_snapshot(tr)
        _mettre_a_jour_snapshot_collection(entreprise.id, "stockTransfers", proj)
        return Response({"ok": True, "transfer": proj})

    @action(detail=True, methods=["post"], url_path="annuler")
    @transaction.atomic
    def annuler(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        tr = TransfertStock.objects.select_for_update().filter(entreprise=entreprise, id=pk).first()
        if tr is None:
            return Response({"ok": False, "detail": "Transfert introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if tr.status in (TransfertStock.Statut.RECU, TransfertStock.Statut.ANNULE):
            return Response(
                {"ok": False, "detail": "Ce transfert est déjà réceptionné ou annulé."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        produits_maj = []
        mouvements = []
        if tr.status == TransfertStock.Statut.EN_TRANSIT:
            src_wh = Entrepot.objects.filter(entreprise=entreprise, id=tr.source_warehouse_id).first()
            for item in tr.lines or []:
                if not isinstance(item, dict):
                    continue
                prod = Produit.objects.select_for_update().filter(entreprise=entreprise, id=item.get("productId")).first()
                if prod is None:
                    continue
                qty = parse_decimal(item.get("quantity"), Decimal("0"))
                cout_u = max(0, int(item.get("unitCostCents") or prod.purchase_cost_cents))
                prod_maj, mvt = appliquer_mouvement_stock_sql(
                    entreprise,
                    prod,
                    type_mvt=MouvementStock.TypeMouvement.ENTREE,
                    qty_delta=qty,
                    qty_mouvement=qty,
                    unit_cost_cents=cout_u,
                    total_cost_cents=arrondir_centimes(qty * Decimal(cout_u)),
                    date_mvt=timezone.localdate(),
                    reference=tr.number,
                    reason=f"Annulation transfert ({src_wh.name if src_wh else 'retour source'})",
                    warehouse_id=src_wh.id if src_wh else tr.source_warehouse_id,
                )
                produits_maj.append(prod_maj)
                mouvements.append(mvt)

        tr.status = TransfertStock.Statut.ANNULE
        tr.cancelled_at = timezone.now()
        tr.save(update_fields=["status", "cancelled_at"])

        user_name = (getattr(request.user, "full_name", "") or getattr(request.user, "email", "") or "Utilisateur").strip()
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=user_name,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.EXTOURNE,
            entity_type="Transfert de stock",
            entity_id=str(tr.id),
            entity_label=tr.number,
            after_summary="Transfert annulé et stock source restauré",
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        if produits_maj or mouvements:
            inserer_projections_dans_snapshot(entreprise.id, produits=produits_maj, mouvements=mouvements)
        proj = projeter_transfert_stock_snapshot(tr)
        _mettre_a_jour_snapshot_collection(entreprise.id, "stockTransfers", proj)
        return Response({"ok": True, "transfer": proj})


class CampagneInventaireViewSet(viewsets.ViewSet):
    """Campagnes d'inventaire physique par entrepôt avec réconciliation comptable."""

    permission_classes = [PeutGererStocksAvances]

    def list(self, request):
        entreprise = request.membre_entreprise.entreprise
        rows = [
            projeter_campagne_inventaire_snapshot(inv)
            for inv in CampagneInventaire.objects.filter(entreprise=entreprise).order_by("-date", "-created_at")
        ]
        return Response({"ok": True, "results": rows})

    @transaction.atomic
    def create(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        body = request.data if isinstance(request.data, dict) else {}

        wh_raw = body.get("warehouseId") or body.get("warehouse_id")
        wh_sql = resoudre_entrepot_sql(entreprise, wh_raw, comp_snap=comp_snap)
        if wh_sql is None:
            raise ValidationError({"warehouseId": "Aucun entrepôt actif trouvé pour cette entreprise."})

        date_val = parse_date_iso(body.get("date"))
        notes = str(body.get("notes") or "").strip()[:1000]
        created_by = (getattr(request.user, "full_name", "") or getattr(request.user, "email", "") or "Utilisateur").strip()[:120]
        numero = _generer_numero_stock(entreprise, "INV", date_val.year)

        raw_lines = body.get("lines")
        lignes_json: list[dict] = []
        if isinstance(raw_lines, list) and len(raw_lines) > 0:
            for item in raw_lines:
                if not isinstance(item, dict):
                    continue
                prod = resoudre_produit_ou_creer_depuis_snapshot(
                    entreprise,
                    item.get("productId") or item.get("product_id"),
                    comp_snap=comp_snap,
                )
                if prod is None or not prod.track_inventory:
                    continue
                attendu = _quantite_entrepot_produit(prod, wh_sql)
                compte = (
                    parse_decimal(item.get("countedQty"), attendu)
                    if item.get("countedQty") is not None
                    else attendu
                )
                if compte < 0:
                    raise ValidationError({"lines": f"La quantité comptée pour « {prod.name} » ne peut pas être négative."})
                lignes_json.append(
                    {
                        "productId": str(prod.id),
                        "productName": prod.name,
                        "sku": prod.sku,
                        "expectedQty": float(attendu),
                        "countedQty": float(compte),
                        "varianceQty": float(compte - attendu),
                        "unitCostCents": max(0, int(prod.purchase_cost_cents)),
                    }
                )
        else:
            for prod in Produit.objects.filter(entreprise=entreprise, track_inventory=True, is_active=True).order_by("name"):
                attendu = _quantite_entrepot_produit(prod, wh_sql)
                lignes_json.append(
                    {
                        "productId": str(prod.id),
                        "productName": prod.name,
                        "sku": prod.sku,
                        "expectedQty": float(attendu),
                        "countedQty": float(attendu),
                        "varianceQty": 0.0,
                        "unitCostCents": max(0, int(prod.purchase_cost_cents)),
                    }
                )

        if not lignes_json:
            raise ValidationError({"lines": "Aucun article suivi en stock à inventorier."})

        inv = CampagneInventaire.objects.create(
            entreprise=entreprise,
            number=numero,
            date=date_val,
            warehouse_id=wh_sql.id,
            status=CampagneInventaire.Statut.EN_COURS,
            lines=lignes_json,
            notes=notes,
            created_by=created_by,
        )

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=created_by,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Campagne d'inventaire",
            entity_id=str(inv.id),
            entity_label=inv.number,
            after_summary=f"Entrepôt {wh_sql.code} · {len(lignes_json)} article(s)",
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        proj = projeter_campagne_inventaire_snapshot(inv)
        _mettre_a_jour_snapshot_collection(entreprise.id, "inventoryCounts", proj)
        return Response({"ok": True, "campaign": proj}, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def partial_update(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        inv = CampagneInventaire.objects.select_for_update().filter(entreprise=entreprise, id=pk).first()
        if inv is None:
            return Response({"ok": False, "detail": "Campagne d'inventaire introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if inv.status != CampagneInventaire.Statut.EN_COURS:
            return Response({"ok": False, "detail": "Cette campagne est déjà clôturée ou annulée."}, status=status.HTTP_400_BAD_REQUEST)

        body = request.data if isinstance(request.data, dict) else {}
        if "notes" in body:
            inv.notes = str(body.get("notes") or "").strip()[:1000]
        if isinstance(body.get("lines"), list):
            saisies_par_id = {
                str(x.get("productId") or x.get("product_id")): x
                for x in body["lines"]
                if isinstance(x, dict) and (x.get("productId") or x.get("product_id"))
            }
            nouvelles = []
            for ligne in inv.lines or []:
                if not isinstance(ligne, dict):
                    continue
                pid = str(ligne.get("productId") or "")
                maj = saisies_par_id.get(pid)
                attendu = parse_decimal(ligne.get("expectedQty"), Decimal("0"))
                compte = (
                    parse_decimal(maj.get("countedQty"), parse_decimal(ligne.get("countedQty"), attendu))
                    if maj and maj.get("countedQty") is not None
                    else parse_decimal(ligne.get("countedQty"), attendu)
                )
                if compte < 0:
                    raise ValidationError({"lines": f"Quantité comptée négative interdite pour {ligne.get('productName', pid)}."})
                nouvelles.append(
                    {
                        **ligne,
                        "expectedQty": float(attendu),
                        "countedQty": float(compte),
                        "varianceQty": float(compte - attendu),
                    }
                )
            inv.lines = nouvelles
        inv.save(update_fields=["notes", "lines"])
        proj = projeter_campagne_inventaire_snapshot(inv)
        _mettre_a_jour_snapshot_collection(entreprise.id, "inventoryCounts", proj)
        return Response({"ok": True, "campaign": proj})

    @action(detail=True, methods=["post"], url_path="reconcilier")
    @transaction.atomic
    def reconcilier(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        inv = CampagneInventaire.objects.select_for_update().filter(entreprise=entreprise, id=pk).first()
        if inv is None:
            return Response({"ok": False, "detail": "Campagne d'inventaire introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if inv.status != CampagneInventaire.Statut.EN_COURS:
            return Response({"ok": False, "detail": "Cette campagne est déjà réconciliée ou annulée."}, status=status.HTTP_400_BAD_REQUEST)

        wh_sql = Entrepot.objects.filter(entreprise=entreprise, id=inv.warehouse_id).first()
        body = request.data if isinstance(request.data, dict) else {}
        saisies_par_id = (
            {
                str(x.get("productId") or x.get("product_id")): x
                for x in body.get("lines") or []
                if isinstance(x, dict) and (x.get("productId") or x.get("product_id"))
            }
            if isinstance(body.get("lines"), list)
            else {}
        )

        lignes_finales: list[dict] = []
        items_ecarts: list[dict] = []
        for ligne in inv.lines or []:
            if not isinstance(ligne, dict):
                continue
            pid = str(ligne.get("productId") or "")
            prod = Produit.objects.select_for_update().filter(entreprise=entreprise, id=pid).first()
            if prod is None:
                continue
            if wh_sql is not None:
                _initialiser_entrepot_si_absent(prod, wh_sql)
                attendu = _quantite_entrepot_produit(prod, wh_sql)
            else:
                attendu = Decimal(prod.stock_qty)
            maj = saisies_par_id.get(pid)
            compte = (
                parse_decimal(maj.get("countedQty"), parse_decimal(ligne.get("countedQty"), attendu))
                if maj and maj.get("countedQty") is not None
                else parse_decimal(ligne.get("countedQty"), attendu)
            )
            if compte < 0:
                raise ValidationError({"lines": f"La quantité comptée pour « {prod.name} » ne peut pas être négative."})
            delta = compte - attendu
            lignes_finales.append(
                {
                    "productId": pid,
                    "productName": prod.name,
                    "sku": prod.sku,
                    "expectedQty": float(attendu),
                    "countedQty": float(compte),
                    "varianceQty": float(delta),
                    "unitCostCents": max(0, int(prod.purchase_cost_cents)),
                }
            )
            if delta != 0:
                if Decimal(prod.stock_qty) + delta < 0:
                    raise ValidationError({"lines": f"La réconciliation rendrait le stock global négatif pour « {prod.name} »."})
                items_ecarts.append({"productId": pid, "qtyDelta": float(delta)})

        ecriture = None
        if items_ecarts:
            res = ajuster_stock_lot_sql(
                entreprise,
                items=items_ecarts,
                reason=f"Réconciliation inventaire {inv.number}",
                date_ajustement=inv.date.isoformat(),
                warehouse_id=str(wh_sql.id) if wh_sql else None,
                user=request.user,
                user_role=request.membre_entreprise.role,
            )
            ecriture = res.get("journal_entry")

        inv.lines = lignes_finales
        inv.status = CampagneInventaire.Statut.RECONCILIE
        inv.reconciled_at = timezone.now()
        inv.journal_entry_id = ecriture.id if ecriture else None
        inv.save(update_fields=["lines", "status", "reconciled_at", "journal_entry_id"])

        user_name = (getattr(request.user, "full_name", "") or getattr(request.user, "email", "") or "Utilisateur").strip()
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=user_name,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Campagne d'inventaire",
            entity_id=str(inv.id),
            entity_label=inv.number,
            after_summary=f"Réconciliée ({len(items_ecarts)} écart(s) comptabilisé(s))",
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        proj = projeter_campagne_inventaire_snapshot(inv)
        _mettre_a_jour_snapshot_collection(entreprise.id, "inventoryCounts", proj)
        return Response(
            {
                "ok": True,
                "campaign": proj,
                "adjustmentsCount": len(items_ecarts),
                "journalEntryId": str(ecriture.id) if ecriture else None,
            }
        )

    @action(detail=True, methods=["post"], url_path="annuler")
    @transaction.atomic
    def annuler(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        inv = CampagneInventaire.objects.select_for_update().filter(entreprise=entreprise, id=pk).first()
        if inv is None:
            return Response({"ok": False, "detail": "Campagne d'inventaire introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if inv.status != CampagneInventaire.Statut.EN_COURS:
            return Response({"ok": False, "detail": "Seule une campagne en cours peut être annulée."}, status=status.HTTP_400_BAD_REQUEST)

        inv.status = CampagneInventaire.Statut.ANNULE
        inv.save(update_fields=["status"])
        proj = projeter_campagne_inventaire_snapshot(inv)
        _mettre_a_jour_snapshot_collection(entreprise.id, "inventoryCounts", proj)
        return Response({"ok": True, "campaign": proj})


class LotStockViewSet(viewsets.ViewSet):
    """Gestion des lots et dates de péremption par produit et entrepôt (FEFO)."""

    permission_classes = [PeutGererStocksAvances]

    def list(self, request):
        entreprise = request.membre_entreprise.entreprise
        qs = LotStock.objects.filter(entreprise=entreprise).order_by("expiry_date", "created_at")
        pid = str(request.query_params.get("productId") or "").strip()
        if pid:
            p_uid = parse_uuid(pid)
            if p_uid:
                qs = qs.filter(product_id=p_uid)
        rows = [projeter_lot_stock_snapshot(l) for l in qs]
        return Response({"ok": True, "results": rows})

    @transaction.atomic
    def create(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        body = request.data if isinstance(request.data, dict) else {}

        prod = resoudre_produit_ou_creer_depuis_snapshot(
            entreprise, body.get("productId") or body.get("product_id"), comp_snap=comp_snap
        )
        if prod is None:
            raise ValidationError({"productId": "Produit introuvable dans l'entreprise active."})

        batch_number = str(body.get("batchNumber") or body.get("batch_number") or "").strip()[:64]
        if not batch_number:
            raise ValidationError({"batchNumber": "Le numéro de lot est obligatoire."})

        wh_raw = body.get("warehouseId") or body.get("warehouse_id")
        wh_sql = resoudre_entrepot_sql(entreprise, wh_raw, comp_snap=comp_snap) if wh_raw else None
        wh_uid = wh_sql.id if wh_sql else parse_uuid(wh_raw)

        qty = parse_decimal(body.get("qty"), Decimal("0"))
        if qty < 0:
            raise ValidationError({"qty": "La quantité du lot ne peut pas être négative."})

        expiry_raw = body.get("expiryDate") or body.get("expiry_date")
        expiry_date = parse_date_iso(expiry_raw) if expiry_raw else None
        try:
            unit_cost_cents = max(0, int(body.get("unitCostCents") or prod.purchase_cost_cents or 0))
        except (TypeError, ValueError):
            unit_cost_cents = max(0, int(prod.purchase_cost_cents or 0))
        notes = str(body.get("notes") or "").strip()[:500]

        lot, created = LotStock.objects.update_or_create(
            entreprise=entreprise,
            product=prod,
            warehouse_id=wh_uid,
            batch_number=batch_number,
            defaults={
                "expiry_date": expiry_date,
                "qty": qty,
                "unit_cost_cents": unit_cost_cents,
                "notes": notes,
            },
        )
        if not prod.track_batches:
            prod.track_batches = True
            prod.save(update_fields=["track_batches"])

        proj = projeter_lot_stock_snapshot(lot)
        _mettre_a_jour_snapshot_collection(entreprise.id, "stockBatches", proj)
        inserer_projections_dans_snapshot(
            entreprise.id,
            produits=[Produit.objects.prefetch_related("codes_barres").get(pk=prod.pk)],
        )
        return Response(
            {"ok": True, "batch": proj},
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    @transaction.atomic
    def partial_update(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        lot = LotStock.objects.select_for_update().filter(entreprise=entreprise, id=pk).first()
        if lot is None:
            return Response({"ok": False, "detail": "Lot de stock introuvable."}, status=status.HTTP_404_NOT_FOUND)
        body = request.data if isinstance(request.data, dict) else {}
        if "qty" in body:
            qty = parse_decimal(body.get("qty"), Decimal("0"))
            if qty < 0:
                raise ValidationError({"qty": "La quantité du lot ne peut pas être négative."})
            lot.qty = qty
        if "expiryDate" in body or "expiry_date" in body:
            exp_raw = body.get("expiryDate") if "expiryDate" in body else body.get("expiry_date")
            lot.expiry_date = parse_date_iso(exp_raw) if exp_raw else None
        if "notes" in body:
            lot.notes = str(body.get("notes") or "").strip()[:500]
        if "unitCostCents" in body:
            try:
                lot.unit_cost_cents = max(0, int(body.get("unitCostCents") or 0))
            except (TypeError, ValueError):
                pass
        lot.save()
        proj = projeter_lot_stock_snapshot(lot)
        _mettre_a_jour_snapshot_collection(entreprise.id, "stockBatches", proj)
        return Response({"ok": True, "batch": proj})

    @transaction.atomic
    def destroy(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        lot = LotStock.objects.select_for_update().filter(entreprise=entreprise, id=pk).first()
        if lot is None:
            return Response({"ok": False, "detail": "Lot de stock introuvable."}, status=status.HTTP_404_NOT_FOUND)
        lot_id = str(lot.id)
        lot.delete()
        snap, payload, comp_snap = charger_snapshot_verrouille(entreprise.id)
        if snap is not None and comp_snap:
            comp_snap["stockBatches"] = [
                b for b in (comp_snap.get("stockBatches") or [])
                if not (isinstance(b, dict) and str(b.get("id") or "") == lot_id)
            ]
            sauvegarder_company_snapshot(snap, payload, entreprise.id, comp_snap)
        return Response({"ok": True, "deletedId": lot_id})


class ReserverStockView(APIView):
    """Réserve ou libère une quantité de stock (globale et par entrepôt)."""

    permission_classes = [PeutGererStocksAvances]

    @transaction.atomic
    def post(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        body = request.data if isinstance(request.data, dict) else {}

        action_op = str(body.get("action") or "reserver").strip().lower()
        if action_op not in ("reserver", "liberer"):
            raise ValidationError({"action": "Action invalide (attendu : reserver ou liberer)."})

        prod = resoudre_produit_ou_creer_depuis_snapshot(
            entreprise, body.get("productId") or body.get("product_id"), comp_snap=comp_snap
        )
        if prod is None:
            raise ValidationError({"productId": "Produit introuvable dans l'entreprise active."})
        if not prod.track_inventory or prod.type == Produit.TypeProduit.SERVICE:
            raise ValidationError({"productId": "Cet article n'est pas suivi en stock."})

        qty = parse_decimal(body.get("qty"), Decimal("0"))
        if qty <= 0:
            raise ValidationError({"qty": "La quantité doit être strictement positive."})

        wh_raw = body.get("warehouseId") or body.get("warehouse_id")
        wh_sql = resoudre_entrepot_sql(entreprise, wh_raw, comp_snap=comp_snap) if wh_raw else None
        wh_key = str(wh_sql.id) if wh_sql else (str(parse_uuid(wh_raw)) if parse_uuid(wh_raw) else None)
        ref = str(body.get("reference") or "").strip()[:120]

        prod_lock = Produit.objects.select_for_update().get(pk=prod.pk)
        cur_reserved = Decimal(getattr(prod_lock, "reserved_qty", 0) or 0)
        stock_total = Decimal(prod_lock.stock_qty or 0)
        rbw = dict(getattr(prod_lock, "reserved_by_warehouse", None) or {})

        if action_op == "reserver":
            dispo_global = stock_total - cur_reserved
            if qty > dispo_global:
                raise ValidationError(
                    {"qty": f"Stock disponible insuffisant pour « {prod_lock.name} » (disponible : {dispo_global})."}
                )
            if wh_key:
                sbw_wh = parse_decimal((prod_lock.stock_by_warehouse or {}).get(wh_key), Decimal("0"))
                if not prod_lock.stock_by_warehouse and wh_sql and wh_sql.is_default:
                    sbw_wh = stock_total
                res_wh = parse_decimal(rbw.get(wh_key), Decimal("0"))
                if qty > (sbw_wh - res_wh):
                    raise ValidationError(
                        {"qty": f"Stock disponible insuffisant sur l'entrepôt sélectionné (disponible : {sbw_wh - res_wh})."}
                    )
                rbw[wh_key] = float(res_wh + qty)
            prod_lock.reserved_qty = cur_reserved + qty
        else:
            if qty > cur_reserved:
                raise ValidationError(
                    {"qty": f"Quantité à libérer supérieure au stock réservé ({cur_reserved})."}
                )
            if wh_key:
                res_wh = parse_decimal(rbw.get(wh_key), Decimal("0"))
                if qty > res_wh:
                    raise ValidationError(
                        {"qty": f"Quantité à libérer supérieure à la réservation sur cet entrepôt ({res_wh})."}
                    )
                nouv_wh = res_wh - qty
                if nouv_wh <= 0:
                    rbw.pop(wh_key, None)
                else:
                    rbw[wh_key] = float(nouv_wh)
            prod_lock.reserved_qty = max(Decimal("0"), cur_reserved - qty)

        prod_lock.reserved_by_warehouse = rbw
        prod_lock.save(update_fields=["reserved_qty", "reserved_by_warehouse"])

        user_name = (getattr(request.user, "full_name", "") or getattr(request.user, "email", "") or "Utilisateur").strip()
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=user_name,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Réservation stock",
            entity_id=str(prod_lock.id),
            entity_label=prod_lock.sku,
            after_summary=f"{'Réservation' if action_op == 'reserver' else 'Libération'} {qty}{f' ({ref})' if ref else ''}",
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        prod_maj = Produit.objects.prefetch_related("codes_barres").get(pk=prod_lock.pk)
        inserer_projections_dans_snapshot(entreprise.id, produits=[prod_maj])
        return Response({"ok": True, "product": projeter_produit_snapshot(prod_maj)})

