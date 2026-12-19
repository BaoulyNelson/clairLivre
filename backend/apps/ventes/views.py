"""Vues DRF ventes : clients, produits, stocks, facturation et conversion devis -> facture."""
from copy import deepcopy
from decimal import Decimal, InvalidOperation
import re
import unicodedata
import uuid
from urllib.parse import urlsplit
import requests
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from apps.banque.models import CompteBancaire, TransactionBancaire
from apps.noyau.models import Entreprise, EspaceSnapshot, JournalAudit, TauxTaxe
from apps.utilisateurs.services_telephone import extraire_ip_cliente
from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.views import BaseEntrepriseViewSet
from apps.noyau.validators import convertir_centimes_base_decimal
from .models import (
    AvisClient,
    Client,
    CodeBarreProduit,
    CompteurCodeBarre,
    ContratClient,
    DocumentVente,
    EncaissementClient,
    LigneDocumentVente,
    MouvementStock,
    OpportuniteCrm,
    Produit,
)
from .permissions import (
    ROLES_GESTION_PRODUITS,
    ROLES_LECTURE_PRODUITS,
    PeutGererProduits,
    PeutGererVentes,
)
from apps.noyau.services_snapshot import (
    _projeter_ecriture_comptable,
    _projeter_encaissement_client,
    _projeter_transaction_bancaire,
    synchroniser_entreprise_snapshot_depuis_sql,
)
from .services import construire_projection_document_vente, generer_prochain_numero_document_vente
from .services_codes_barres import (
    ErreurCodeBarre,
    PREFIXE_EAN13_INTERNE,
    construire_index_codes_existants,
    extraire_numero_compteur_interne,
    generer_code_barre_interne,
    generer_codes_barres_manquants,
    lire_tableur_produits_texte,
    normaliser_code_barre,
    rechercher_produit_par_code_barre,
    synchroniser_code_principal_produit,
    valider_et_normaliser_code_barre,
    valider_lignes_import_produits,
    verifier_doublon_code_barre,
)
from .services_stock import (
    ajuster_stock_lot_sql,
    ajuster_stock_unitaire_sql,
    appliquer_mouvement_stock_sql,
    arrondir_centimes,
    assembler_kit_sql,
    charger_snapshot_verrouille,
    inserer_projections_dans_snapshot,
    parse_date_iso,
    parse_decimal,
    parse_uuid,
    projeter_client_snapshot,
    projeter_mouvement_stock_snapshot,
    projeter_produit_snapshot,
    remplacer_references_produit_snapshot,
    resoudre_compte_sql,
    resoudre_entrepot_sql,
    resoudre_produit_ou_creer_depuis_snapshot,
    resoudre_taux_sql,
    sauvegarder_company_snapshot,
)
from .serializers import (
    AvisClientSerializer,
    ClientSerializer,
    CodeBarreProduitSerializer,
    ContratClientSerializer,
    DocumentVenteSerializer,
    EncaissementClientSerializer,
    MouvementStockSerializer,
    OpportuniteCrmSerializer,
    ProduitSerializer,
)


def _generer_prochain_sku_produit(skus_utilises: set[str], prefixe: str = "ART") -> str:
    """Calcule un SKU unique séquentiel (ART-1, ART-2, ...) en évitant toute collision."""
    maximum = 0
    motif = re.compile(rf"^{re.escape(prefixe)}-(\d+)$", re.IGNORECASE)
    for sku in skus_utilises:
        m = motif.match(sku.strip())
        if m:
            try:
                maximum = max(maximum, int(m.group(1)))
            except ValueError:
                continue
    numero = maximum + 1
    while f"{prefixe}-{numero}".upper() in skus_utilises:
        numero += 1
    candidat = f"{prefixe}-{numero}"
    skus_utilises.add(candidat.upper())
    return candidat


def _parse_bool_param(valeur, defaut: bool = False) -> bool:
    if isinstance(valeur, bool):
        return valeur
    if valeur is None:
        return defaut
    return str(valeur).strip().lower() in ("1", "true", "oui", "yes", "on")


def _remplacer_references_client_snapshot(valeur, ancien_id: str, nouvel_id: str) -> None:
    if isinstance(valeur, dict):
        for cle, contenu in valeur.items():
            if cle in {"customerId", "billableCustomerId"} and str(contenu) == ancien_id:
                valeur[cle] = nouvel_id
            else:
                _remplacer_references_client_snapshot(contenu, ancien_id, nouvel_id)
    elif isinstance(valeur, list):
        for contenu in valeur:
            _remplacer_references_client_snapshot(contenu, ancien_id, nouvel_id)


def _normaliser_texte_recherche_produit(valeur: object) -> str:
    texte = unicodedata.normalize("NFD", str(valeur or ""))
    texte = texte.encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", " ", texte).strip()


def _extraire_mots_cles_image_produit(source: str) -> str:
    source = str(source or "").strip()
    if not source:
        return ""
    try:
        parsed = urlsplit(source)
        segment = (
            parsed.path.rsplit("/", 1)[-1]
            if parsed.scheme.lower() in {"http", "https"}
            else source.replace("\\", "/").rsplit("/", 1)[-1]
        )
    except ValueError:
        segment = source.replace("\\", "/").rsplit("/", 1)[-1]
    segment = re.sub(r"\.[a-z0-9]{2,5}$", "", segment, flags=re.IGNORECASE)
    segment = re.sub(
        r"\b(img|image|photo|pic|product|produit|thumb|thumbnail|upload|file|copy|final|large|small|medium|scaled|jpg|jpeg|png|webp|gif)\b",
        " ",
        segment,
        flags=re.IGNORECASE,
    )
    segment = re.sub(r"\b\d{6,}\b", " ", segment)
    return re.sub(r"\s+", " ", segment.replace("_", " ").replace("-", " ")).strip()[:80]


def _nettoyer_url_image_produit(valeur: object) -> str:
    url = str(valeur or "").strip()
    if not url or len(url) > 2048 or re.search(r"""[\s"'<>]""", url):
        return ""
    try:
        parsed = urlsplit(url)
        if (
            parsed.scheme.lower() not in {"http", "https"}
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or re.search(r"\.svg(?:[?#]|$)", parsed.path, flags=re.IGNORECASE)
        ):
            return ""
        parsed.port
        return parsed.geturl()
    except ValueError:
        return ""


def _charger_reponse_open_food_facts(url: str, params: dict[str, str]) -> tuple[dict | None, bool]:
    try:
        response = requests.get(
            url,
            params=params,
            timeout=4.5,
            headers={
                "User-Agent": "ClairLivre/1.0 (https://www.clairlivre.com)",
                "Accept": "application/json",
            },
        )
        if not response.ok:
            return None, False
        payload = response.json()
        return (payload, True) if isinstance(payload, dict) else (None, False)
    except (requests.RequestException, ValueError):
        return None, False


class ClientViewSet(BaseEntrepriseViewSet):
    queryset = Client.objects.all()
    serializer_class = ClientSerializer
    permission_classes = [PeutGererVentes]
    search_fields = ["code", "name", "company_name", "email", "nif"]

    @staticmethod
    def _normaliser_donnees(brut, entreprise, comp_snap=None):
        data = deepcopy(brut) if isinstance(brut, dict) else {}
        mapping = {
            "companyName": "company_name",
            "paymentTermsDays": "payment_terms_days",
            "defaultTaxId": "default_tax_id",
            "creditLimitCents": "credit_limit_cents",
            "loyaltyPoints": "loyalty_points",
            "customFields": "custom_fields",
            "isActive": "is_active",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if "credit_limit_cents" in data and data["credit_limit_cents"] in ("", None):
            data["credit_limit_cents"] = None
        if "segment" in data and data["segment"]:
            seg = str(data["segment"]).strip().upper()
            data["segment"] = seg if seg in ("RETAIL", "B2B", "VIP") else "RETAIL"
        if "loyalty_points" in data:
            try:
                data["loyalty_points"] = max(0, int(data["loyalty_points"] or 0))
            except (TypeError, ValueError):
                data["loyalty_points"] = 0
        if data.get("default_tax_id") in ("", None):
            data["default_tax_id"] = None
        elif data.get("default_tax_id"):
            taux = resoudre_taux_sql(entreprise, data["default_tax_id"], comp_snap=comp_snap)
            data["default_tax_id"] = str(taux.id) if taux else None
        if "currency" in data and data["currency"]:
            data["currency"] = str(data["currency"]).strip().upper()[:3]
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        client = serializer.save(entreprise=entreprise)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Client",
            entity_id=str(client.id),
            entity_label=client.name,
        )
        inserer_projections_dans_snapshot(entreprise.id, clients=[client])
        return Response(self.get_serializer(client).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        avant = dict(self.get_serializer(instance).data)
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        client = serializer.save()
        apres = dict(self.get_serializer(client).data)
        champs_modifies = {
            cle for cle in avant.keys() | apres.keys() if avant.get(cle) != apres.get(cle)
        }
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Client",
            entity_id=str(client.id),
            entity_label=client.name,
            before_summary="Avant modification",
            after_summary="Après modification",
            before_values_json={cle: avant[cle] for cle in champs_modifies if cle in avant},
            after_values_json={cle: apres[cle] for cle in champs_modifies if cle in apres},
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )
        inserer_projections_dans_snapshot(entreprise.id, clients=[client])
        return Response(self.get_serializer(client).data)

    @action(detail=False, methods=["post"], url_path="enregistrer")
    @transaction.atomic
    def enregistrer(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        snap, payload, comp_snap = charger_snapshot_verrouille(entreprise.id)
        raw_id = str(request.data.get("id") or "").strip()
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)

        instance = None
        uid = parse_uuid(raw_id)
        if uid:
            instance = Client.objects.select_for_update().filter(entreprise=entreprise, id=uid).first()
        if instance is None and donnees.get("code"):
            instance = Client.objects.select_for_update().filter(
                entreprise=entreprise, code__iexact=str(donnees["code"]).strip()
            ).first()

        est_creation = instance is None
        serializer = (
            self.get_serializer(instance, data=donnees, partial=True)
            if instance is not None
            else self.get_serializer(data=donnees)
        )
        serializer.is_valid(raise_exception=True)
        client = serializer.save(entreprise=entreprise) if est_creation else serializer.save()

        if snap is not None and raw_id and raw_id != str(client.id) and comp_snap:
            _remplacer_references_client_snapshot(comp_snap, raw_id, str(client.id))
            comp_snap["customers"] = [
                projeter_client_snapshot(client)
                if isinstance(c, dict) and str(c.get("id") or "") in {raw_id, str(client.id)}
                else c
                for c in (comp_snap.get("customers") or [])
            ]
            sauvegarder_company_snapshot(snap, payload, entreprise.id, comp_snap)
        else:
            inserer_projections_dans_snapshot(entreprise.id, clients=[client])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION if est_creation else JournalAudit.Action.MODIFICATION,
            entity_type="Client",
            entity_id=str(client.id),
            entity_label=client.name,
        )
        return Response(
            {
                "ok": True,
                "client": self.get_serializer(client).data,
                "projection": projeter_client_snapshot(client),
            },
            status=status.HTTP_201_CREATED if est_creation else status.HTTP_200_OK,
        )


class ProduitViewSet(BaseEntrepriseViewSet):
    queryset = Produit.objects.prefetch_related("codes_barres")
    serializer_class = ProduitSerializer
    permission_classes = [PeutGererProduits]
    roles_autorises = ROLES_GESTION_PRODUITS
    roles_lecture = ROLES_LECTURE_PRODUITS
    search_fields = ["sku", "barcode", "codes_barres__code", "name", "category", "brand"]

    def get_queryset(self):
        return super().get_queryset().distinct().order_by("-created_at", "-id")

    @action(detail=False, methods=["post"], url_path="rechercher-relatifs")
    def rechercher_relatifs(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        query = str(body.get("query") or "").strip()[:160]
        brand = str(body.get("brand") or "").strip()[:80]
        image_url = str(body.get("imageUrl") or "").strip()[:2048]
        image_file_name = str(body.get("imageFileName") or "").strip()[:240]
        exclude_product_id = parse_uuid(
            body.get("exclureProduitId") or body.get("excludeProductId")
        )
        try:
            barcode = normaliser_code_barre(body.get("barcode") or "")
        except ErreurCodeBarre as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        query_candidate = (
            query
            or _extraire_mots_cles_image_produit(image_file_name)
            or _extraire_mots_cles_image_produit(image_url)
        )
        query_normalisee = _normaliser_texte_recherche_produit(
            " ".join(valeur for valeur in (query_candidate, brand) if valeur)
        )
        tokens = list(dict.fromkeys(token for token in query_normalisee.split() if len(token) >= 2))
        if not barcode and not tokens:
            return Response(
                {
                    "ok": False,
                    "detail": (
                        "Saisissez une désignation, un code-barres, une URL d’image descriptive "
                        "ou téléversez une photo nommée."
                    ),
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        critere = Q()
        if barcode:
            critere |= Q(barcode__iexact=barcode) | Q(codes_barres__code__iexact=barcode)
        for token in tokens:
            critere |= (
                Q(name__icontains=token)
                | Q(brand__icontains=token)
                | Q(category__icontains=token)
                | Q(sku__icontains=token)
            )

        produits = self.get_queryset().filter(is_active=True).filter(critere).distinct()
        if exclude_product_id:
            produits = produits.exclude(pk=exclude_product_id)

        suggestions: list[dict] = []
        cles_vues: set[str] = set()
        for produit in produits[:100]:
            nom_normalise = _normaliser_texte_recherche_produit(produit.name)
            marque_normalisee = _normaliser_texte_recherche_produit(produit.brand)
            categorie_normalisee = _normaliser_texte_recherche_produit(produit.category)
            sku_normalise = _normaliser_texte_recherche_produit(produit.sku)
            codes = [produit.barcode, *(code.code for code in produit.codes_barres.all())]
            correspond_code = bool(barcode and any(code.upper() == barcode.upper() for code in codes if code))

            score = 100 if correspond_code else 0
            if query_normalisee and nom_normalise == query_normalisee:
                score += 60
            elif query_normalisee and query_normalisee in nom_normalise:
                score += 35
            for token in tokens:
                if token in nom_normalise:
                    score += 12
                elif token in marque_normalisee:
                    score += 8
                elif token in categorie_normalisee:
                    score += 5
                elif token in sku_normalise:
                    score += 6
            if score < 8:
                continue

            name_key = f"name:{nom_normalise}"
            barcode_key = f"bc:{produit.barcode.upper()}" if produit.barcode else ""
            if f"cat:{produit.pk}" in cles_vues or name_key in cles_vues:
                continue
            cles_vues.add(f"cat:{produit.pk}")
            cles_vues.add(name_key)
            if barcode_key:
                cles_vues.add(barcode_key)
            suggestions.append(
                {
                    "id": str(produit.pk),
                    "name": produit.name.strip(),
                    "brand": produit.brand.strip() or None,
                    "category": produit.category.strip() or None,
                    "imageUrl": _nettoyer_url_image_produit(produit.image_url) or None,
                    "barcode": produit.barcode.strip() or None,
                    "sku": produit.sku.strip() or None,
                    "source": "catalogue",
                    "alreadyInCatalog": True,
                    "score": score,
                }
            )
        suggestions.sort(key=lambda suggestion: suggestion["score"], reverse=True)

        external_lookup_ok = False
        champs_off = (
            "code,product_name,product_name_fr,generic_name,generic_name_fr,brands,"
            "categories,image_front_small_url,image_front_url,image_url"
        )

        def ajouter_off(item: dict) -> None:
            nom = str(
                item.get("product_name_fr")
                or item.get("product_name")
                or item.get("generic_name_fr")
                or item.get("generic_name")
                or ""
            ).strip()
            if not nom:
                return
            code = str(item.get("code") or "").strip()
            nom_normalise = _normaliser_texte_recherche_produit(nom)
            if (code and f"bc:{code.upper()}" in cles_vues) or (
                nom_normalise and f"name:{nom_normalise}" in cles_vues
            ):
                return

            marque_externe = str(item.get("brands") or "").split(",")[0].strip()
            categorie_externe = next(
                (
                    valeur.strip().replace("en:", "").replace("fr:", "")
                    for valeur in str(item.get("categories") or "").split(",")
                    if valeur.strip()
                ),
                "",
            )
            image_externe = (
                _nettoyer_url_image_produit(item.get("image_front_small_url"))
                or _nettoyer_url_image_produit(item.get("image_front_url"))
                or _nettoyer_url_image_produit(item.get("image_url"))
            )
            if nom_normalise:
                cles_vues.add(f"name:{nom_normalise}")
            if code:
                cles_vues.add(f"bc:{code.upper()}")
            id_externe = code or re.sub(r"\s+", "_", nom_normalise[:24])
            suggestions.append(
                {
                    "id": f"off_{id_externe}",
                    "name": nom,
                    "brand": marque_externe or None,
                    "category": categorie_externe or None,
                    "imageUrl": image_externe or None,
                    "barcode": code or None,
                    "sku": None,
                    "source": "openfoodfacts",
                    "alreadyInCatalog": False,
                    "score": 90 if code and code == barcode else 20,
                }
            )

        if barcode and re.fullmatch(r"\d{8,14}", barcode):
            payload, external_lookup_ok = _charger_reponse_open_food_facts(
                f"https://world.openfoodfacts.org/api/v2/product/{barcode}.json",
                {"fields": champs_off},
            )
            if payload and payload.get("status") == 1 and isinstance(payload.get("product"), dict):
                ajouter_off(payload["product"])

        if query_candidate and len(query_candidate) >= 2:
            suggestions_externes = sum(
                1 for suggestion in suggestions if suggestion["source"] == "openfoodfacts"
            )
            if suggestions_externes < 6:
                payload, requete_ok = _charger_reponse_open_food_facts(
                    "https://world.openfoodfacts.org/cgi/search.pl",
                    {
                        "search_terms": query_candidate,
                        "search_simple": "1",
                        "action": "process",
                        "json": "1",
                        "page_size": "8",
                        "fields": champs_off,
                    },
                )
                external_lookup_ok = external_lookup_ok or requete_ok
                for item in (payload or {}).get("products", []):
                    if not isinstance(item, dict):
                        continue
                    if sum(
                        1 for suggestion in suggestions if suggestion["source"] == "openfoodfacts"
                    ) >= 6:
                        break
                    ajouter_off(item)

        return Response(
            {
                "ok": True,
                "queryUsed": query_candidate or barcode,
                "externalLookupOk": external_lookup_ok,
                "suggestions": [
                    {key: value for key, value in suggestion.items() if key != "score"}
                    for suggestion in suggestions[:10]
                ],
            }
        )

    @staticmethod
    def _normaliser_donnees(brut, entreprise, comp_snap=None):
        data = deepcopy(brut) if isinstance(brut, dict) else {}
        mapping = {
            "salePriceCents": "sale_price_cents",
            "purchaseCostCents": "purchase_cost_cents",
            "taxRateId": "tax_rate_id",
            "salesAccountId": "sales_account_id",
            "cogsAccountId": "cogs_account_id",
            "inventoryAccountId": "inventory_account_id",
            "trackInventory": "track_inventory",
            "trackBatches": "track_batches",
            "trackSerials": "track_serials",
            "stockQty": "stock_qty",
            "reservedQty": "reserved_qty",
            "reorderPoint": "reorder_point",
            "kitItems": "kit_items",
            "stockByWarehouse": "stock_by_warehouse",
            "reservedByWarehouse": "reserved_by_warehouse",
            "imageUrl": "image_url",
            "isActive": "is_active",
            "barcodeType": "barcode_type",
            "barcodeSource": "barcode_source",
            "barcodes": "barcode_list",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)

        if "brand" in data:
            data["brand"] = str(data.get("brand") or "").strip()[:80]

        if "tax_rate_id" in data:
            val_t = data["tax_rate_id"]
            if val_t in ("", None):
                data["tax_rate_id"] = None
            else:
                t_sql = resoudre_taux_sql(entreprise, val_t, comp_snap=comp_snap)
                data["tax_rate_id"] = str(t_sql.id) if t_sql else None

        for acc_field in ("sales_account_id", "cogs_account_id", "inventory_account_id"):
            if acc_field in data:
                val_a = data[acc_field]
                if val_a in ("", None):
                    data[acc_field] = None
                else:
                    acc_sql = resoudre_compte_sql(entreprise, val_a, comp_snap=comp_snap)
                    data[acc_field] = str(acc_sql.id) if acc_sql else None

        if isinstance(data.get("kit_items"), list):
            clean_kit = []
            for ki in data["kit_items"]:
                if isinstance(ki, dict) and ki.get("productId"):
                    comp_prod = resoudre_produit_ou_creer_depuis_snapshot(
                        entreprise, ki.get("productId"), comp_snap=comp_snap
                    )
                    clean_kit.append(
                        {
                            "productId": str(comp_prod.id) if comp_prod else str(ki.get("productId")),
                            "qty": float(parse_decimal(ki.get("qty"), Decimal("1"))),
                        }
                    )
            data["kit_items"] = clean_kit

        if isinstance(data.get("stock_by_warehouse"), dict):
            clean_sbw = {}
            for k, v in data["stock_by_warehouse"].items():
                ent_sql = resoudre_entrepot_sql(entreprise, k, comp_snap=comp_snap)
                clef = str(ent_sql.id) if ent_sql else str(k)
                clean_sbw[clef] = float(parse_decimal(v, Decimal("0")))
            data["stock_by_warehouse"] = clean_sbw

        if isinstance(data.get("reserved_by_warehouse"), dict):
            clean_rbw = {}
            for k, v in data["reserved_by_warehouse"].items():
                ent_sql = resoudre_entrepot_sql(entreprise, k, comp_snap=comp_snap)
                clef = str(ent_sql.id) if ent_sql else str(k)
                clean_rbw[clef] = max(0.0, float(parse_decimal(v, Decimal("0"))))
            data["reserved_by_warehouse"] = clean_rbw

        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        produit = serializer.save(entreprise=entreprise)
        produit = Produit.objects.prefetch_related("codes_barres").get(pk=produit.pk)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Produit/Service",
            entity_id=str(produit.id),
            entity_label=produit.name[:180],
        )
        inserer_projections_dans_snapshot(entreprise.id, produits=[produit])
        return Response(self.get_serializer(produit).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        produit = serializer.save()
        produit = Produit.objects.prefetch_related("codes_barres").get(pk=produit.pk)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Produit/Service",
            entity_id=str(produit.id),
            entity_label=produit.name[:180],
        )
        inserer_projections_dans_snapshot(entreprise.id, produits=[produit])
        return Response(self.get_serializer(produit).data)

    @action(detail=False, methods=["post"], url_path="enregistrer")
    @transaction.atomic
    def enregistrer(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        snap, payload, comp_snap = charger_snapshot_verrouille(entreprise.id)
        raw_id = str(request.data.get("id") or "").strip()
        donnees = self._normaliser_donnees(request.data, entreprise, comp_snap)

        instance = None
        uid = parse_uuid(raw_id)
        if uid:
            instance = Produit.objects.select_for_update().filter(entreprise=entreprise, id=uid).first()
        if instance is None and donnees.get("sku"):
            instance = Produit.objects.select_for_update().filter(
                entreprise=entreprise, sku__iexact=str(donnees["sku"]).strip()
            ).first()

        est_creation = instance is None
        serializer = (
            self.get_serializer(instance, data=donnees, partial=True)
            if instance is not None
            else self.get_serializer(data=donnees)
        )
        serializer.is_valid(raise_exception=True)
        produit = serializer.save(entreprise=entreprise) if est_creation else serializer.save()
        produit = Produit.objects.prefetch_related("codes_barres").get(pk=produit.pk)

        if snap is not None and raw_id and raw_id != str(produit.id) and comp_snap:
            remplacer_references_produit_snapshot(comp_snap, raw_id, str(produit.id))
            sauvegarder_company_snapshot(snap, payload, entreprise.id, comp_snap)
        inserer_projections_dans_snapshot(entreprise.id, produits=[produit])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION if est_creation else JournalAudit.Action.MODIFICATION,
            entity_type="Produit/Service",
            entity_id=str(produit.id),
            entity_label=produit.name[:180],
        )
        return Response(
            {
                "ok": True,
                "product": self.get_serializer(produit).data,
                "projection": projeter_produit_snapshot(produit),
            },
            status=status.HTTP_201_CREATED if est_creation else status.HTTP_200_OK,
        )

    @action(detail=False, methods=["post"], url_path="generer-code-barre")
    def generer_code_barre(self, request):
        """Génère un code-barres EAN-13 interne unique (préfixe 20) via select_for_update()."""
        entreprise = request.membre_entreprise.entreprise
        produit = None
        produit_id = request.data.get("produit_id") or request.data.get("product_id")
        if produit_id not in (None, ""):
            try:
                uid = uuid.UUID(str(produit_id))
            except (ValueError, TypeError):
                return Response(
                    {"detail": "Identifiant de produit invalide."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            produit = Produit.objects.filter(entreprise=entreprise, id=uid).first()
            if produit is None:
                return Response(
                    {"detail": "Produit introuvable dans votre entreprise."},
                    status=status.HTTP_404_NOT_FOUND,
                )

        principal_brut = request.data.get("principal")
        principal = None if principal_brut is None else _parse_bool_param(principal_brut, True)
        type_demande = (request.data.get("type") or request.data.get("format") or "").strip() or None
        try:
            res = generer_code_barre_interne(
                entreprise,
                produit=produit,
                principal=principal,
                type_demande=type_demande,
            )
        except ErreurCodeBarre as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        payload = {
            "ok": True,
            "code": res["code"],
            "type": res["type"],
            "source": res["source"],
            "sequence": res["sequence"],
        }
        if res["code_barre_obj"] is not None:
            payload["code_barre"] = CodeBarreProduitSerializer(res["code_barre_obj"]).data
            payload["produit_id"] = str(produit.id)

        return Response(payload, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["get"], url_path=r"par-code-barre/(?P<code>[^/]+)")
    def par_code_barre(self, request, code=None):
        """Retrouve un produit (et sa variante éventuelle) par son code-barres."""
        from .services_codes_barres import rechercher_produit_et_variante_par_code_barre

        entreprise = request.membre_entreprise.entreprise
        code_brut = str(code or "").strip()
        if not code_brut:
            return Response(
                {"detail": "Veuillez fournir un code-barres à rechercher."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        produit, matched_variant = rechercher_produit_et_variante_par_code_barre(entreprise, code_brut)
        if produit is None:
            return Response(
                {"detail": f"Aucun produit trouvé pour le code-barres « {code_brut} »."},
                status=status.HTTP_404_NOT_FOUND,
            )
        produit = Produit.objects.prefetch_related("codes_barres").get(pk=produit.pk)
        data = ProduitSerializer(produit).data
        if matched_variant is not None:
            data["matchedVariant"] = matched_variant
        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=["get"], url_path="verifier-code-barre")
    def verifier_code_barre(self, request):
        """Valide un code-barres et vérifie en temps réel l'absence de doublon dans l'entreprise."""
        entreprise = request.membre_entreprise.entreprise
        code_brut = request.query_params.get("code", "")
        type_demande = (request.query_params.get("type") or "").strip() or None
        exclure_brut = (request.query_params.get("exclure_produit_id") or "").strip()
        exclure_id = None
        if exclure_brut:
            try:
                exclure_id = uuid.UUID(exclure_brut)
            except (ValueError, TypeError):
                exclure_id = None

        if not str(code_brut or "").strip():
            return Response(
                {
                    "valide": True,
                    "code_normalise": "",
                    "type_detecte": None,
                    "converti_depuis_isbn10": False,
                    "erreur": None,
                    "existe": False,
                    "doublon": None,
                },
                status=status.HTTP_200_OK,
            )

        try:
            res = valider_et_normaliser_code_barre(code_brut, type_demande=type_demande, source="FABRICANT")
        except ErreurCodeBarre as exc:
            return Response(
                {
                    "valide": False,
                    "code_normalise": normaliser_code_barre(code_brut, type_demande)
                    if isinstance(code_brut, str)
                    else "",
                    "type_detecte": type_demande,
                    "converti_depuis_isbn10": False,
                    "erreur": str(exc),
                    "existe": False,
                    "doublon": None,
                },
                status=status.HTTP_200_OK,
            )

        conflit = verifier_doublon_code_barre(entreprise, res.code, exclure_produit_id=exclure_id)
        doublon_data = None
        if conflit is not None:
            autre_prod, cb_obj = conflit
            doublon_data = {
                "id": str(autre_prod.id),
                "name": autre_prod.name,
                "sku": autre_prod.sku,
                "code": cb_obj.code if cb_obj is not None else autre_prod.barcode,
            }

        return Response(
            {
                "valide": True,
                "code_normalise": res.code,
                "type_detecte": res.type_code,
                "converti_depuis_isbn10": res.converti_depuis_isbn10,
                "erreur": None,
                "existe": doublon_data is not None,
                "doublon": doublon_data,
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["post"], url_path="generer-codes-manquants")
    def generer_codes_manquants(self, request):
        """Attribue un code-barres EAN-13 interne (préfixe 20) à tous les produits sans code."""
        entreprise = request.membre_entreprise.entreprise
        dry_run = _parse_bool_param(request.data.get("dry_run") or request.data.get("simulation"), False)
        generes: list[dict[str, str]] = []
        with transaction.atomic():
            snapshot = (
                EspaceSnapshot.objects.select_for_update()
                .filter(pk=1)
                .first()
            )
            payload = deepcopy(snapshot.payload) if snapshot and isinstance(snapshot.payload, dict) else {}
            companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
            cid = str(entreprise.id)
            company_snapshot = companies.get(cid)
            produits_snapshot = (
                company_snapshot.get("products")
                if isinstance(company_snapshot, dict) and isinstance(company_snapshot.get("products"), list)
                else []
            )
            produits_snapshot_sans_code = [
                produit
                for produit in produits_snapshot
                if isinstance(produit, dict)
                and not str(produit.get("barcode") or "").strip()
                and not any(
                    isinstance(item, dict) and str(item.get("code") or "").strip()
                    for item in (produit.get("barcodes") or [])
                )
            ]

            if not dry_run and snapshot and company_snapshot is not None:
                codes_existants_snapshot = [
                    str(item.get("code") or "")
                    for produit in produits_snapshot
                    if isinstance(produit, dict)
                    for item in (produit.get("barcodes") or [])
                    if isinstance(item, dict)
                ]
                codes_existants_snapshot.extend(
                    str(produit.get("barcode") or "")
                    for produit in produits_snapshot
                    if isinstance(produit, dict)
                )
                maximum_snapshot = max(
                    (
                        numero
                        for code in codes_existants_snapshot
                        if (numero := extraire_numero_compteur_interne(code))
                    ),
                    default=0,
                )
                compteur, _ = CompteurCodeBarre.objects.get_or_create(entreprise=entreprise)
                compteur = CompteurCodeBarre.objects.select_for_update().get(pk=compteur.pk)
                if compteur.dernier_numero < maximum_snapshot:
                    compteur.dernier_numero = maximum_snapshot
                    compteur.save(update_fields=["dernier_numero", "updated_at"])

            generes_sql = generer_codes_barres_manquants(entreprise, dry_run=dry_run)
            generes.extend(generes_sql)
            if produits_snapshot_sans_code:
                par_sku = {
                    str(item.get("sku") or "").strip().casefold(): item
                    for item in generes_sql
                    if item.get("sku")
                }
                produits_modifies = False
                for produit in produits_snapshot_sans_code:
                    sku = str(produit.get("sku") or "").strip()
                    genere_sql = par_sku.get(sku.casefold())
                    if genere_sql:
                        code = genere_sql["code"]
                    else:
                        existant_sql = Produit.objects.filter(entreprise=entreprise, sku=sku).first() if sku else None
                        if existant_sql and existant_sql.barcode:
                            code = existant_sql.barcode
                        elif dry_run:
                            code = "(simulation)"
                            generes.append(
                                {
                                    "id": str(produit.get("id") or ""),
                                    "sku": sku,
                                    "name": str(produit.get("name") or ""),
                                    "code": code,
                                }
                            )
                        else:
                            code = str(generer_code_barre_interne(entreprise)["code"])
                            generes.append(
                                {
                                    "id": str(produit.get("id") or ""),
                                    "sku": sku,
                                    "name": str(produit.get("name") or ""),
                                    "code": code,
                                }
                            )
                    if not dry_run:
                        produit["barcode"] = code
                        produit["barcodeType"] = "EAN13"
                        produit["barcodeSource"] = "GENERE"
                        produit["barcodes"] = [
                            *[
                                item
                                for item in (produit.get("barcodes") or [])
                                if isinstance(item, dict) and str(item.get("code") or "").strip()
                            ],
                            {
                                "id": str(uuid.uuid4()),
                                "code": code,
                                "type": "EAN13",
                                "source": "GENERE",
                                "principal": True,
                                "createdAt": timezone.now().isoformat(),
                            },
                        ]
                        produits_modifies = True
                if produits_modifies:
                    companies[cid] = company_snapshot
                    payload["companies"] = companies
                    snapshot.payload = payload
                    snapshot.save(update_fields=["payload", "updated_at"])
        if not dry_run and generes:
            JournalAudit.enregistrer_scelle(
                entreprise=entreprise,
                user_id=str(request.user.id),
                user_name=request.user.full_name or request.user.email,
                user_role=request.membre_entreprise.role,
                action=JournalAudit.Action.MODIFICATION,
                entity_type="Catalogue produits",
                entity_id=str(entreprise.id),
                entity_label="Génération codes-barres manquants",
                before_summary=f"{len(generes)} produit(s) sans code-barres",
                after_summary=f"{len(generes)} code(s) EAN-13 interne(s) généré(s)",
                ip_address=extraire_ip_cliente(request),
                user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
            )
        return Response(
            {
                "ok": True,
                "simulation": dry_run,
                "count": len(generes),
                "produits": generes,
            },
            status=status.HTTP_200_OK,
        )

    @action(
        detail=False,
        methods=["post"],
        url_path="importer",
        parser_classes=[MultiPartParser, FormParser, JSONParser],
    )
    def importer(self, request):
        """Importe des produits avec codes-barres depuis un fichier Excel (.xlsx), CSV ou JSON (texte strict)."""
        entreprise = request.membre_entreprise.entreprise
        generer_manquants = _parse_bool_param(
            request.data.get("generer_manquants") or request.data.get("generate_missing"),
            False,
        )
        simulation = _parse_bool_param(
            request.data.get("simulation") or request.data.get("dry_run"),
            False,
        )

        fichier = request.FILES.get("fichier") or request.FILES.get("file")
        if fichier is not None:
            try:
                lignes = lire_tableur_produits_texte(fichier.read(), fichier.name)
            except ErreurCodeBarre as exc:
                return Response({"ok": False, "detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        elif isinstance(request.data.get("lignes"), list):
            lignes = request.data.get("lignes")
        else:
            return Response(
                {"ok": False, "detail": "Fournissez un fichier .xlsx / .csv (champ « fichier ») ou une liste « lignes »."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if not lignes:
            return Response(
                {"ok": False, "detail": "Le fichier ne contient aucune ligne de produit à importer."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        codes_existants = construire_index_codes_existants(entreprise)
        skus_existants = {
            s.strip().upper()
            for s in Produit.objects.filter(entreprise=entreprise).values_list("sku", flat=True)
            if s
        }
        rapport = valider_lignes_import_produits(
            lignes,
            codes_existants_base=codes_existants,
            skus_existants_base=skus_existants,
            generer_manquants=generer_manquants,
        )

        if simulation:
            return Response(
                {
                    "ok": True,
                    "simulation": True,
                    "total_lignes": rapport["total_lignes"],
                    "nb_valides": rapport["nb_valides"],
                    "nb_erreurs": rapport["nb_erreurs"],
                    "nb_sans_code": rapport["nb_sans_code"],
                    "valides": [
                        {**v, "stock_qty": float(v["stock_qty"])}
                        for v in rapport["valides"]
                    ],
                    "erreurs": rapport["erreurs"],
                    "crees": [],
                    "nb_crees": 0,
                },
                status=status.HTTP_200_OK,
            )

        if rapport["nb_erreurs"]:
            return Response(
                {
                    "ok": False,
                    "simulation": False,
                    "total_lignes": rapport["total_lignes"],
                    "nb_crees": 0,
                    "nb_erreurs": rapport["nb_erreurs"],
                    "nb_sans_code": rapport["nb_sans_code"],
                    "crees": [],
                    "erreurs": rapport["erreurs"],
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        crees_serialises = []
        erreurs_finales = []
        erreur_creation = None
        with transaction.atomic():
            for item in rapport["valides"]:
                try:
                    with transaction.atomic():
                        sku_final = item["sku"] or _generer_prochain_sku_produit(skus_existants)
                        skus_existants.add(sku_final.upper())
                        produit = Produit.objects.create(
                            entreprise=entreprise,
                            sku=sku_final,
                            barcode=item["barcode"] or "",
                            name=item["name"],
                            description=item["description"],
                            type=item["type"],
                            category=item["category"],
                            unit=item["unit"],
                            sale_price_cents=item["sale_price_cents"],
                            purchase_cost_cents=item["purchase_cost_cents"],
                            track_inventory=item["track_inventory"],
                            stock_qty=item["stock_qty"],
                            is_active=True,
                        )
                        if item["barcode"]:
                            synchroniser_code_principal_produit(
                                produit,
                                item["barcode"],
                                type_demande=item["barcode_type"] or None,
                                source="FABRICANT",
                            )
                        elif item["generer_code_barre"]:
                            generer_code_barre_interne(entreprise, produit=produit, principal=True)
                        produit = Produit.objects.prefetch_related("codes_barres").get(pk=produit.pk)
                        crees_serialises.append(ProduitSerializer(produit).data)
                except (ErreurCodeBarre, IntegrityError) as exc:
                    erreur_creation = {
                        "ligne": item["ligne"],
                        "name": item["name"],
                        "sku": item["sku"],
                        "barcode": item["barcode"],
                        "erreurs": [
                            str(exc)
                            if isinstance(exc, ErreurCodeBarre)
                            else "Conflit d'unicité (code-barres ou référence SKU déjà présent en base)."
                        ],
                    }
                    transaction.set_rollback(True)
                    break

            if erreur_creation is None and crees_serialises:
                JournalAudit.enregistrer_scelle(
                    entreprise=entreprise,
                    user_id=str(request.user.id),
                    user_name=request.user.full_name or request.user.email,
                    user_role=request.membre_entreprise.role,
                    action=JournalAudit.Action.CREATION,
                    entity_type="Catalogue produits",
                    entity_id=str(entreprise.id),
                    entity_label="Import produits / codes-barres",
                    before_summary="Import tableur",
                    after_summary=f"{len(crees_serialises)} produit(s) créé(s)",
                    ip_address=extraire_ip_cliente(request),
                    user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
                )

                produits_crees_objs = list(
                    Produit.objects.filter(
                        entreprise=entreprise,
                        id__in=[c["id"] for c in crees_serialises if c.get("id")],
                    ).prefetch_related("codes_barres")
                )
                inserer_projections_dans_snapshot(entreprise.id, produits=produits_crees_objs)

        if erreur_creation is not None:
            erreurs_finales.append(erreur_creation)
            return Response(
                {
                    "ok": False,
                    "simulation": False,
                    "total_lignes": rapport["total_lignes"],
                    "nb_crees": 0,
                    "nb_erreurs": len(erreurs_finales),
                    "nb_sans_code": rapport["nb_sans_code"],
                    "crees": [],
                    "erreurs": erreurs_finales,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        code_http = status.HTTP_201_CREATED if crees_serialises else status.HTTP_400_BAD_REQUEST
        return Response(
            {
                "ok": len(crees_serialises) > 0,
                "simulation": False,
                "total_lignes": rapport["total_lignes"],
                "nb_crees": len(crees_serialises),
                "nb_erreurs": len(erreurs_finales),
                "nb_sans_code": rapport["nb_sans_code"],
                "crees": crees_serialises,
                "erreurs": erreurs_finales,
            },
            status=code_http,
        )

    @action(detail=True, methods=["post"], url_path="codes-barres")
    def ajouter_code_barre(self, request, pk=None):
        """Associe un code-barres supplémentaire (ou remplace le principal) à un produit."""
        entreprise = request.membre_entreprise.entreprise
        produit = self.get_object()
        raw_code = request.data.get("code")
        type_demande = (request.data.get("type") or "").strip() or None
        source_demande = (request.data.get("source") or "").strip() or None
        est_principal = _parse_bool_param(request.data.get("principal"), False)

        try:
            norm = normaliser_code_barre(raw_code, type_demande)
            source_eff = source_demande or (
                "GENERE"
                if len(norm) == 13 and norm.startswith(PREFIXE_EAN13_INTERNE)
                else "FABRICANT"
            )
            res = valider_et_normaliser_code_barre(raw_code, type_demande=type_demande, source=source_eff)
        except ErreurCodeBarre as exc:
            return Response({"code": [str(exc)], "detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        conflit = verifier_doublon_code_barre(entreprise, res.code)
        if conflit is not None:
            autre_prod, _ = conflit
            if autre_prod.id == produit.id:
                msg = f"Le code-barres « {res.code} » est déjà associé à ce produit."
            else:
                msg = f"Ce code-barres ({res.code}) est déjà attribué au produit « {autre_prod.name} » ({autre_prod.sku})."
            return Response({"code": [msg], "detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        try:
            with transaction.atomic():
                aucun_principal = not CodeBarreProduit.objects.filter(
                    entreprise=entreprise, produit=produit, principal=True
                ).exists()
                devient_principal = est_principal or aucun_principal
                if devient_principal:
                    CodeBarreProduit.objects.filter(
                        entreprise=entreprise, produit=produit, principal=True
                    ).update(principal=False)
                cb = CodeBarreProduit.objects.create(
                    entreprise=entreprise,
                    produit=produit,
                    code=res.code,
                    type=res.type_code,
                    source=res.source,
                    principal=devient_principal,
                )
                if devient_principal or not (produit.barcode or "").strip():
                    produit.barcode = res.code
                    produit.save(update_fields=["barcode", "updated_at"])
                prod_maj = Produit.objects.prefetch_related("codes_barres").get(pk=produit.pk)
                inserer_projections_dans_snapshot(entreprise.id, produits=[prod_maj])
        except IntegrityError:
            return Response(
                {"detail": "Ce code-barres est déjà utilisé dans votre entreprise."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        return Response(CodeBarreProduitSerializer(cb).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["delete"], url_path=r"codes-barres/(?P<cb_id>[^/]+)")
    def supprimer_code_barre(self, request, pk=None, cb_id=None):
        """Supprime un code-barres d'un produit et promeut automatiquement le suivant s'il était principal."""
        entreprise = request.membre_entreprise.entreprise
        produit = self.get_object()
        try:
            uid = uuid.UUID(str(cb_id))
        except (ValueError, TypeError):
            return Response({"detail": "Identifiant de code-barres invalide."}, status=status.HTTP_400_BAD_REQUEST)

        cb = CodeBarreProduit.objects.filter(entreprise=entreprise, produit=produit, id=uid).first()
        if cb is None:
            return Response({"detail": "Code-barres introuvable pour ce produit."}, status=status.HTTP_404_NOT_FOUND)

        with transaction.atomic():
            etait_principal = cb.principal
            cb.delete()
            if etait_principal:
                suivant = (
                    CodeBarreProduit.objects.filter(entreprise=entreprise, produit=produit)
                    .order_by("created_at")
                    .first()
                )
                if suivant is not None:
                    suivant.principal = True
                    suivant.save(update_fields=["principal", "updated_at"])
                    produit.barcode = suivant.code
                else:
                    produit.barcode = ""
                produit.save(update_fields=["barcode", "updated_at"])
            prod_maj = Produit.objects.prefetch_related("codes_barres").get(pk=produit.pk)
            inserer_projections_dans_snapshot(entreprise.id, produits=[prod_maj])

        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"], url_path="dupliquer")
    @transaction.atomic
    def dupliquer(self, request, pk=None):
        """Duplique un produit avec un SKU unique et sans collision de code-barres."""
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        source = Produit.objects.select_for_update().filter(entreprise=entreprise, pk=pk).first()
        if source is None:
            return Response({"detail": "Produit introuvable."}, status=status.HTTP_404_NOT_FOUND)

        skus_existants = {
            s.upper()
            for s in Produit.objects.filter(entreprise=entreprise).values_list("sku", flat=True)
        }
        base_sku = f"{source.sku}-COPY"[:40]
        candidat = base_sku
        suffixe = 2
        while candidat.upper() in skus_existants:
            candidat = f"{base_sku[:36]}-{suffixe}"
            suffixe += 1

        variantes_copiees = []
        for v in source.variants or []:
            if not isinstance(v, dict):
                continue
            v_copy = dict(v)
            v_copy["id"] = f"var_{uuid.uuid4().hex[:8]}"
            v_copy["sku"] = f"{str(v_copy.get('sku') or 'VAR')[:36]}-COPY"
            v_copy["barcode"] = ""
            v_copy["barcodes"] = []
            variantes_copiees.append(v_copy)

        suffixe_copie = " (Copie)"
        copie = Produit.objects.create(
            entreprise=entreprise,
            sku=candidat,
            barcode="",
            name=f"{source.name[:500 - len(suffixe_copie)]}{suffixe_copie}",
            description=source.description,
            type=source.type,
            category=source.category,
            brand=source.brand,
            image_url=source.image_url,
            unit=source.unit,
            sale_price_cents=source.sale_price_cents,
            purchase_cost_cents=source.purchase_cost_cents,
            tax_rate_id=source.tax_rate_id,
            sales_account_id=source.sales_account_id,
            cogs_account_id=source.cogs_account_id,
            inventory_account_id=source.inventory_account_id,
            track_inventory=source.track_inventory,
            track_batches=source.track_batches,
            track_serials=source.track_serials,
            stock_qty=Decimal("0"),
            reserved_qty=Decimal("0"),
            reorder_point=source.reorder_point,
            kit_items=deepcopy(source.kit_items or []),
            stock_by_warehouse={},
            reserved_by_warehouse={},
            variants=variantes_copiees,
            is_active=True,
        )
        copie = Produit.objects.prefetch_related("codes_barres").get(pk=copie.pk)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Produit/Service",
            entity_id=str(copie.id),
            entity_label=copie.name,
            after_summary=f"Dupliqué depuis {source.sku}",
        )
        inserer_projections_dans_snapshot(entreprise.id, produits=[copie])
        return Response(
            {
                "ok": True,
                "product": self.get_serializer(copie).data,
                "projection": projeter_produit_snapshot(copie),
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=["post"], url_path="action-groupee")
    @transaction.atomic
    def action_groupee(self, request):
        """Applique une action en masse sur une sélection de produits (activer, archiver, catégorie, prix %)."""
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        body = request.data if isinstance(request.data, dict) else {}
        raw_ids = body.get("productIds") or body.get("product_ids") or []
        action_nom = str(body.get("action") or "").strip().upper()
        if not isinstance(raw_ids, list) or not raw_ids:
            return Response({"detail": "Sélectionnez au moins un produit."}, status=status.HTTP_400_BAD_REQUEST)
        if action_nom not in {"ACTIVER", "ARCHIVER", "CATEGORIE", "AJUSTER_PRIX_PCT"}:
            return Response({"detail": "Action groupée non reconnue."}, status=status.HTTP_400_BAD_REQUEST)

        uuids = [parse_uuid(i) for i in raw_ids if parse_uuid(i)]
        produits = list(Produit.objects.select_for_update().filter(entreprise=entreprise, id__in=uuids))
        if not produits:
            return Response({"detail": "Aucun produit valide trouvé."}, status=status.HTTP_404_NOT_FOUND)

        if action_nom == "CATEGORIE":
            cat = str(body.get("category") or "").strip()[:80]
            if not cat:
                return Response({"detail": "Veuillez indiquer la catégorie cible."}, status=status.HTTP_400_BAD_REQUEST)
            for p in produits:
                p.category = cat
                p.save(update_fields=["category"])
        elif action_nom == "AJUSTER_PRIX_PCT":
            try:
                pct = Decimal(str(body.get("percent") or "0"))
            except Exception:
                return Response({"detail": "Pourcentage d'ajustement invalide."}, status=status.HTTP_400_BAD_REQUEST)
            if pct < Decimal("-90") or pct > Decimal("500"):
                return Response({"detail": "Le pourcentage doit être compris entre -90 % et +500 %."}, status=status.HTTP_400_BAD_REQUEST)
            facteur = Decimal("1") + (pct / Decimal("100"))
            for p in produits:
                p.sale_price_cents = max(0, arrondir_centimes(Decimal(p.sale_price_cents) * facteur))
                p.save(update_fields=["sale_price_cents"])
        else:
            actif = action_nom == "ACTIVER"
            for p in produits:
                p.is_active = actif
                p.save(update_fields=["is_active"])

        produits_maj = list(Produit.objects.prefetch_related("codes_barres").filter(id__in=[p.id for p in produits]))
        inserer_projections_dans_snapshot(entreprise.id, produits=produits_maj)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Catalogue produits",
            entity_id=str(entreprise.id),
            entity_label=f"Action groupée {action_nom}",
            after_summary=f"{len(produits_maj)} produit(s) mis à jour",
        )
        return Response(
            {
                "ok": True,
                "updatedCount": len(produits_maj),
                "products": [projeter_produit_snapshot(p) for p in produits_maj],
            }
        )


class MouvementStockViewSet(BaseEntrepriseViewSet):
    queryset = MouvementStock.objects.select_related("product")
    serializer_class = MouvementStockSerializer
    permission_classes = [PeutGererVentes]

    @action(detail=False, methods=["post"], url_path="ajuster")
    @transaction.atomic
    def ajuster(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        res = ajuster_stock_unitaire_sql(
            entreprise,
            produit_id=request.data.get("productId") or request.data.get("product_id"),
            delta_quantite=request.data.get("deltaQty") if "deltaQty" in request.data else request.data.get("delta_qty"),
            motif=request.data.get("reason") or request.data.get("motif") or "",
            date_ajustement=request.data.get("date"),
            warehouse_id=request.data.get("warehouseId") or request.data.get("warehouse_id"),
            user=request.user,
            user_role=request.membre_entreprise.role,
        )
        return Response(
            {
                "ok": True,
                "product": projeter_produit_snapshot(
                    Produit.objects.prefetch_related("codes_barres").get(pk=res["product"].pk)
                ),
                "movement": projeter_mouvement_stock_snapshot(res["movement"]),
                "journalEntryId": str(res["journal_entry"].id) if res["journal_entry"] else None,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=["post"], url_path="ajuster-lot")
    @transaction.atomic
    def ajuster_lot(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        res = ajuster_stock_lot_sql(
            entreprise,
            items=request.data.get("items") or [],
            reason=request.data.get("reason") or "",
            date_ajustement=request.data.get("date"),
            warehouse_id=request.data.get("warehouseId") or request.data.get("warehouse_id"),
            user=request.user,
            user_role=request.membre_entreprise.role,
        )
        return Response(
            {
                "ok": True,
                "reference": res["reference"],
                "movements": [projeter_mouvement_stock_snapshot(m) for m in res["movements"]],
                "journalEntryId": str(res["journal_entry"].id) if res["journal_entry"] else None,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=["post"], url_path="assembler-kit")
    @transaction.atomic
    def assembler_kit(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        res = assembler_kit_sql(
            entreprise,
            kit_id=request.data.get("kitId") or request.data.get("kit_id"),
            qty=request.data.get("qty"),
            date_assemblage=request.data.get("date"),
            warehouse_id=request.data.get("warehouseId") or request.data.get("warehouse_id"),
            user=request.user,
            user_role=request.membre_entreprise.role,
        )
        return Response(
            {
                "ok": True,
                "reference": res["reference"],
                "kitId": str(res["kit"].id),
                "unitKitCostCents": res["unit_kit_cost_cents"],
                "movements": [projeter_mouvement_stock_snapshot(m) for m in res["movements"]],
                "journalEntryId": str(res["journal_entry"].id) if res["journal_entry"] else None,
            },
            status=status.HTTP_201_CREATED,
        )


class DocumentVenteViewSet(BaseEntrepriseViewSet):
    queryset = DocumentVente.objects.select_related("customer").prefetch_related("lines")
    serializer_class = DocumentVenteSerializer
    permission_classes = [PeutGererVentes]
    filterset_fields = ["type", "status", "customer", "currency"]
    search_fields = ["number", "customer__name"]

    def _mettre_a_jour_projection_snapshot(self, document):
        snap, _ = EspaceSnapshot.objects.get_or_create(id=1)
        if not isinstance(snap.payload, dict):
            return
        payload = deepcopy(snap.payload)
        companies = payload.get("companies")
        company = (
            dict(companies.get(str(document.entreprise_id)) or {})
            if isinstance(companies, dict)
            else {}
        )
        projection = construire_projection_document_vente(document)
        documents = list(company.get("salesDocuments") or [])
        documents = [
            item
            for item in documents
            if not (
                isinstance(item, dict)
                and (item.get("id") == str(document.id) or item.get("number") == document.number)
            )
        ]
        documents.insert(0, projection)
        company["salesDocuments"] = documents
        if isinstance(companies, dict):
            companies[str(document.entreprise_id)] = company
        else:
            payload["companies"] = {str(document.entreprise_id): company}
        snap.payload = payload
        snap.save(update_fields=["payload", "updated_at"])

    def _resoudre_client_legacy(self, identifiant, entreprise):
        if identifiant in (None, ""):
            return identifiant
        try:
            return str(uuid.UUID(str(identifiant)))
        except (ValueError, TypeError, AttributeError):
            pass

        ancien_id = str(identifiant)
        snap = EspaceSnapshot.objects.select_for_update().filter(pk=1).first()
        payload = snap.payload if snap and isinstance(snap.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        company = companies.get(str(entreprise.id))
        clients = company.get("customers") if isinstance(company, dict) else None
        client_snapshot = next(
            (
                item
                for item in clients or []
                if isinstance(item, dict) and str(item.get("id") or "") == ancien_id
            ),
            None,
        )
        if client_snapshot is None:
            raise ValidationError(
                {"customer": "Ce client n'a pas été trouvé dans l'espace actif. Actualisez la page puis réessayez."}
            )

        code = str(client_snapshot.get("code") or "").strip().upper()
        if not code:
            legacy_key = f"{entreprise.id}:{ancien_id}"
            code = f"LEG-{uuid.uuid5(uuid.NAMESPACE_URL, legacy_key).hex[:12].upper()}"
        client = Client.objects.filter(entreprise=entreprise, code__iexact=code).first()
        if client is None:
            category = str(client_snapshot.get("category") or "")
            if category not in Client.Categorie.values:
                category = Client.Categorie.COMMERCE
            try:
                payment_terms_days = int(client_snapshot.get("paymentTermsDays") or 30)
            except (TypeError, ValueError):
                payment_terms_days = 30
            payment_terms_days = min(max(payment_terms_days, 0), 32767)
            devise = str(client_snapshot.get("currency") or entreprise.primary_currency or "USD").upper()
            if len(devise) != 3 or not devise.isalpha():
                devise = entreprise.primary_currency or "USD"
            client = Client.objects.create(
                entreprise=entreprise,
                code=code[:32],
                name=str(client_snapshot.get("name") or client_snapshot.get("email") or code)[:180],
                company_name=str(client_snapshot.get("companyName") or "")[:180],
                email=str(client_snapshot.get("email") or "")[:254],
                phone=str(client_snapshot.get("phone") or "")[:60],
                address=str(client_snapshot.get("address") or ""),
                city=str(client_snapshot.get("city") or "")[:80],
                nif=str(client_snapshot.get("nif") or "")[:60],
                payment_terms_days=payment_terms_days,
                currency=devise,
                category=category,
                notes=str(client_snapshot.get("notes") or ""),
                custom_fields=(
                    client_snapshot.get("customFields")
                    if isinstance(client_snapshot.get("customFields"), dict)
                    else {}
                ),
                is_active=bool(client_snapshot.get("isActive", True)),
            )

        if snap and isinstance(company, dict):
            payload = deepcopy(payload)
            company = dict(payload["companies"][str(entreprise.id)])
            customers = []
            for item in company.get("customers") or []:
                if isinstance(item, dict) and str(item.get("id") or "") == ancien_id:
                    customers.append({**item, "id": str(client.id)})
                else:
                    customers.append(item)
            company["customers"] = customers
            _remplacer_references_client_snapshot(company, ancien_id, str(client.id))
            payload["companies"][str(entreprise.id)] = company
            snap.payload = payload
            snap.save(update_fields=["payload", "updated_at"])

        return str(client.id)

    def _resoudre_taux_legacy(self, identifiant, entreprise, taux_snapshot):
        if identifiant in (None, ""):
            return None
        try:
            return str(uuid.UUID(str(identifiant)))
        except (ValueError, TypeError, AttributeError):
            pass

        identifiant_legacy = str(identifiant)
        taux = next(
            (
                item
                for item in taux_snapshot
                if isinstance(item, dict) and str(item.get("id") or "") == identifiant_legacy
            ),
            None,
        )
        if taux is None:
            raise ValidationError(
                {"lines": f"Le taux de taxe « {identifiant_legacy} » est absent de l'espace actif."}
            )

        code = str(taux.get("code") or "").strip()[:32]
        name = str(taux.get("name") or "").strip()[:120]
        if not code or not name:
            raise ValidationError({"lines": f"Le taux de taxe « {identifiant_legacy} » est incomplet."})

        taux_sql = TauxTaxe.objects.filter(entreprise=entreprise, code__iexact=code).first()
        if taux_sql is not None:
            return str(taux_sql.id)

        try:
            rate_percent = Decimal(str(taux.get("ratePercent")))
        except (InvalidOperation, TypeError, ValueError) as exc:
            raise ValidationError({"lines": f"Le pourcentage du taux « {code} » est invalide."}) from exc
        scope = str(taux.get("scope") or TauxTaxe.Portee.LES_DEUX)
        category = str(taux.get("category") or "")
        if not rate_percent.is_finite() or rate_percent < 0 or rate_percent > 100:
            raise ValidationError({"lines": f"Le pourcentage du taux « {code} » doit être compris entre 0 et 100."})
        if scope not in TauxTaxe.Portee.values:
            raise ValidationError({"lines": f"La portée du taux « {code} » est invalide."})
        if category not in TauxTaxe.Categorie.values:
            raise ValidationError({"lines": f"La catégorie du taux « {code} » est invalide."})

        taux_sql, _ = TauxTaxe.objects.get_or_create(
            entreprise=entreprise,
            code=code,
            defaults={
                "name": name,
                "rate_percent": rate_percent,
                "scope": scope,
                "category": category,
                "is_compound": bool(taux.get("isCompound", False)),
                "is_withholding": bool(taux.get("isWithholding", False)),
                "collected_account_code": str(taux.get("collectedAccountCode") or "2410")[:20],
                "deductible_account_code": str(taux.get("deductibleAccountCode") or "1410")[:20],
                "is_active": bool(taux.get("isActive", True)),
            },
        )
        return str(taux_sql.id)

    def _resoudre_produit_legacy(self, identifiant, entreprise, produits_snapshot, taux_snapshot):
        if identifiant in (None, ""):
            return None
        try:
            return str(uuid.UUID(str(identifiant)))
        except (ValueError, TypeError, AttributeError):
            pass

        identifiant_legacy = str(identifiant)
        produit_snapshot = next(
            (
                item
                for item in produits_snapshot
                if isinstance(item, dict) and str(item.get("id") or "") == identifiant_legacy
            ),
            None,
        )
        if produit_snapshot is None:
            raise ValidationError(
                {"lines": f"Le produit « {identifiant_legacy} » est absent de l'espace actif."}
            )

        sku = str(produit_snapshot.get("sku") or "").strip()[:48]
        name = str(produit_snapshot.get("name") or "").strip()[:500]
        if not sku or not name:
            raise ValidationError({"lines": f"Le produit « {identifiant_legacy} » est incomplet."})

        produit_sql = Produit.objects.filter(entreprise=entreprise, sku__iexact=sku).first()
        if produit_sql is not None:
            return str(produit_sql.id)

        product_type = str(produit_snapshot.get("type") or Produit.TypeProduit.PRODUIT)
        if product_type not in Produit.TypeProduit.values:
            raise ValidationError({"lines": f"Le type du produit « {sku} » est invalide."})
        try:
            sale_price_cents = int(produit_snapshot.get("salePriceCents") or 0)
            purchase_cost_cents = int(produit_snapshot.get("purchaseCostCents") or 0)
        except (TypeError, ValueError) as exc:
            raise ValidationError({"lines": f"Les prix du produit « {sku} » sont invalides."}) from exc
        if sale_price_cents < 0 or purchase_cost_cents < 0:
            raise ValidationError({"lines": f"Les prix du produit « {sku} » ne peuvent pas être négatifs."})

        tax_rate_id = self._resoudre_taux_legacy(
            produit_snapshot.get("taxRateId"),
            entreprise,
            taux_snapshot,
        )
        produit_sql, _ = Produit.objects.get_or_create(
            entreprise=entreprise,
            sku=sku,
            defaults={
                "name": name,
                "description": str(produit_snapshot.get("description") or ""),
                "type": product_type,
                "category": str(produit_snapshot.get("category") or "Général")[:80],
                "unit": str(produit_snapshot.get("unit") or "Unité")[:32],
                "sale_price_cents": sale_price_cents,
                "purchase_cost_cents": purchase_cost_cents,
                "tax_rate_id": tax_rate_id,
                "track_inventory": bool(produit_snapshot.get("trackInventory", True)),
                "is_active": bool(produit_snapshot.get("isActive", True)),
            },
        )
        return str(produit_sql.id)

    def _resoudre_references_lignes_legacy(self, lignes, entreprise):
        if not isinstance(lignes, list):
            return lignes

        snapshot = EspaceSnapshot.objects.select_for_update().filter(pk=1).first()
        payload = snapshot.payload if snapshot and isinstance(snapshot.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        company = companies.get(str(entreprise.id))
        company = company if isinstance(company, dict) else {}
        produits_snapshot = company.get("products") if isinstance(company.get("products"), list) else []
        taux_snapshot = company.get("taxRates") if isinstance(company.get("taxRates"), list) else []

        lignes_resolues = []
        for ligne in lignes:
            if not isinstance(ligne, dict):
                lignes_resolues.append(ligne)
                continue
            ligne_resolue = dict(ligne)
            if ligne_resolue.get("tax_rate_id") not in (None, ""):
                ligne_resolue["tax_rate_id"] = self._resoudre_taux_legacy(
                    ligne_resolue["tax_rate_id"],
                    entreprise,
                    taux_snapshot,
                )
            if ligne_resolue.get("account_id") not in (None, ""):
                c_acc = resoudre_compte_sql(entreprise, ligne_resolue["account_id"], comp_snap=company)
                ligne_resolue["account_id"] = str(c_acc.id) if c_acc else None
            if ligne_resolue.get("product") not in (None, ""):
                p_sql = resoudre_produit_ou_creer_depuis_snapshot(
                    entreprise,
                    ligne_resolue["product"],
                    comp_snap=company,
                )
                ligne_resolue["product"] = (
                    str(p_sql.id)
                    if p_sql is not None
                    else self._resoudre_produit_legacy(
                        ligne_resolue["product"],
                        entreprise,
                        produits_snapshot,
                        taux_snapshot,
                    )
                )
            lignes_resolues.append(ligne_resolue)
        return lignes_resolues

    def _resoudre_references_document_legacy(self, donnees, entreprise):
        donnees = donnees.copy()
        if "customer" in donnees:
            donnees["customer"] = self._resoudre_client_legacy(donnees["customer"], entreprise)
        if "lines" in donnees:
            donnees["lines"] = self._resoudre_references_lignes_legacy(donnees["lines"], entreprise)
        return donnees

    def _resoudre_compte_comptable(self, entreprise, codes):
        for code in codes:
            compte = CompteComptable.objects.filter(entreprise=entreprise, code=code).first()
            if compte is not None:
                return compte

        snapshot = EspaceSnapshot.objects.select_for_update().filter(pk=1).first()
        payload = snapshot.payload if snapshot and isinstance(snapshot.payload, dict) else {}
        companies = payload.get("companies") if isinstance(payload.get("companies"), dict) else {}
        company = companies.get(str(entreprise.id))
        comptes_snapshot = company.get("accounts") if isinstance(company, dict) else None
        if not isinstance(comptes_snapshot, list):
            return None

        compte_snapshot = next(
            (
                item
                for item in comptes_snapshot
                if isinstance(item, dict) and str(item.get("code") or "").strip() in codes
            ),
            None,
        )
        if compte_snapshot is None:
            return None

        code = str(compte_snapshot.get("code") or "").strip()[:20]
        name = str(compte_snapshot.get("name") or "").strip()[:160]
        account_type = str(compte_snapshot.get("type") or "").strip()[:32]
        nature = str(compte_snapshot.get("nature") or "")
        normal_balance = str(compte_snapshot.get("normalBalance") or "debit")
        if not code or not name or not account_type or nature not in CompteComptable.Nature.values:
            raise ValidationError({"detail": f"Le compte « {code or codes[0]} » est incomplet dans l'espace actif."})
        if normal_balance not in ("debit", "credit"):
            raise ValidationError({"detail": f"Le solde normal du compte « {code} » est invalide."})

        compte, _ = CompteComptable.objects.get_or_create(
            entreprise=entreprise,
            code=code,
            defaults={
                "name": name,
                "type": account_type,
                "nature": nature,
                "normal_balance": normal_balance,
                "currency": entreprise.primary_currency,
                "is_active": bool(compte_snapshot.get("isActive", True)),
                "description": str(compte_snapshot.get("description") or ""),
            },
        )
        return compte

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        donnees = self._resoudre_references_document_legacy(request.data, entreprise)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        from .services import generer_prochain_numero_document_vente
        requested_number = str(serializer.validated_data.get("number") or "").strip()
        if serializer.validated_data.get("type") == DocumentVente.TypeDocument.FACTURE:
            prefix = request.membre_entreprise.entreprise.invoice_prefix or "FAC"
            serializer.validated_data["number"] = generer_prochain_numero_document_vente(
                request.membre_entreprise.entreprise,
                prefixe=prefix,
            )
        elif requested_number:
            serializer.validated_data["number"] = requested_number
        requested_status = str(serializer.validated_data.get("status") or DocumentVente.Statut.BROUILLON)
        if requested_status not in {
            DocumentVente.Statut.BROUILLON,
            DocumentVente.Statut.ENVOYEE,
        }:
            return Response(
                {"detail": "Une pièce validée ne peut pas être créée directement avec un statut payé, annulé ou partiel."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        document = serializer.save(entreprise=entreprise)

        if document.status != DocumentVente.Statut.BROUILLON:
            self._comptabiliser_document(document, request)

        self._mettre_a_jour_projection_snapshot(document)

        headers = self.get_success_headers(serializer.data)
        return Response(DocumentVenteSerializer(document).data, status=status.HTTP_201_CREATED, headers=headers)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        instance = DocumentVente.objects.select_for_update().get(pk=instance.pk)
        donnees = self._resoudre_references_document_legacy(request.data, entreprise)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        self.perform_update(serializer)
        if getattr(instance, "_prefetched_objects_cache", None):
            instance._prefetched_objects_cache = {}
        return Response(serializer.data)

    def _comptabiliser_document(self, document, request):
        entreprise = document.entreprise
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        taux = Decimal(str(document.exchange_rate or "1"))
        compte_clients = self._resoudre_compte_comptable(entreprise, ("1200", "P4-1200"))
        compte_ventes_def = self._resoudre_compte_comptable(entreprise, ("4100", "P4-4100", "7010", "7000"))
        compte_taxes_def = (
            self._resoudre_compte_comptable(entreprise, ("2410", "P4-2410", "4457", "4430"))
            if document.tax_total_cents
            else None
        )
        compte_retenues = (
            self._resoudre_compte_comptable(entreprise, ("1420", "P4-1420", "1410", "P4-1410"))
            if document.withholding_cents
            else None
        )
        compte_port = (
            self._resoudre_compte_comptable(entreprise, ("4150", "P4-4150")) or compte_ventes_def
            if document.shipping_cents
            else compte_ventes_def
        )

        if not compte_clients or not compte_ventes_def:
            raise ValidationError("Comptes clients ou ventes non configurés pour la comptabilisation.")
        if document.tax_total_cents and not compte_taxes_def:
            raise ValidationError("Le compte de taxes collectées n'est pas configuré.")
        if document.withholding_cents and not compte_retenues:
            raise ValidationError("Le compte de retenues à la source n'est pas configuré.")
        if document.shipping_cents and not compte_port:
            raise ValidationError("Le compte de produits de ventes n'est pas configuré.")

        total_base = convertir_centimes_base_decimal(document.total_cents, taux)
        montant_client_base = convertir_centimes_base_decimal(
            max(0, document.total_cents - document.withholding_cents),
            taux,
        )
        retenue_base = max(0, total_base - montant_client_base)

        lines = [
            {
                "account": compte_clients,
                "account_code": compte_clients.code,
                "account_name": compte_clients.name,
                "description": (
                    f"Avoir client {document.number}"
                    if document.type == DocumentVente.TypeDocument.NOTE_CREDIT
                    else f"Créance client {document.number}"
                ),
                "debit_cents": montant_client_base,
                "credit_cents": 0,
                "currency": document.currency,
                "foreign_amount_cents": max(0, document.total_cents - document.withholding_cents),
                "exchange_rate": taux,
                "contact_id": str(document.customer_id),
                "contact_name": document.customer.name,
            }
        ]
        if retenue_base > 0 and compte_retenues:
            lines.append(
                {
                    "account": compte_retenues,
                    "account_code": compte_retenues.code,
                    "account_name": compte_retenues.name,
                    "description": f"Retenue à la source client {document.number}",
                    "debit_cents": retenue_base,
                    "credit_cents": 0,
                    "currency": document.currency,
                    "foreign_amount_cents": document.withholding_cents,
                    "exchange_rate": taux,
                    "contact_id": str(document.customer_id),
                    "contact_name": document.customer.name,
                }
            )

        credits_base = 0
        doc_lignes = list(document.lines.select_related("product").all())
        for ligne in doc_lignes:
            p_sql = ligne.product
            compte_rev = (
                resoudre_compte_sql(entreprise, ligne.account_id, comp_snap=comp_snap)
                if ligne.account_id
                else None
            ) or (
                resoudre_compte_sql(entreprise, p_sql.sales_account_id, comp_snap=comp_snap)
                if (p_sql and p_sql.sales_account_id)
                else None
            ) or compte_ventes_def
            sub_base = convertir_centimes_base_decimal(ligne.subtotal_cents, taux)
            if sub_base > 0:
                credits_base += sub_base
                lines.append(
                    {
                        "account": compte_rev,
                        "account_code": compte_rev.code,
                        "account_name": compte_rev.name,
                        "description": f"{ligne.description} — {document.number}",
                        "debit_cents": 0,
                        "credit_cents": sub_base,
                        "currency": document.currency,
                        "foreign_amount_cents": ligne.subtotal_cents,
                        "exchange_rate": taux,
                        "contact_id": str(document.customer_id),
                        "contact_name": document.customer.name,
                        "cost_center_id": str(ligne.cost_center_id or ""),
                        "location_id": str(ligne.location_id or ""),
                        "project_id": str(ligne.project_id or ""),
                    }
                )
            if ligne.tax_cents > 0:
                tax_sql = (
                    TauxTaxe.objects.filter(entreprise=entreprise, id=ligne.tax_rate_id).first()
                    if ligne.tax_rate_id
                    else None
                )
                c_tax = (
                    self._resoudre_compte_comptable(entreprise, (tax_sql.collected_account_code, "2410", "P4-2410"))
                    if (tax_sql and tax_sql.collected_account_code)
                    else compte_taxes_def
                ) or compte_taxes_def
                tax_base = convertir_centimes_base_decimal(ligne.tax_cents, taux)
                if tax_base > 0:
                    credits_base += tax_base
                    lines.append(
                        {
                            "account": c_tax,
                            "account_code": c_tax.code,
                            "account_name": c_tax.name,
                            "description": f"Taxe collectée {document.number}",
                            "debit_cents": 0,
                            "credit_cents": tax_base,
                            "currency": document.currency,
                            "foreign_amount_cents": ligne.tax_cents,
                            "exchange_rate": taux,
                            "contact_id": str(document.customer_id),
                            "contact_name": document.customer.name,
                            "tax_rate_id": str(ligne.tax_rate_id or ""),
                        }
                    )

        if document.shipping_cents:
            ship_base = convertir_centimes_base_decimal(document.shipping_cents, taux)
            if ship_base > 0:
                credits_base += ship_base
                lines.append(
                    {
                        "account": compte_port,
                        "account_code": compte_port.code,
                        "account_name": compte_port.name,
                        "description": f"Frais de livraison {document.number}",
                        "debit_cents": 0,
                        "credit_cents": ship_base,
                        "currency": document.currency,
                        "foreign_amount_cents": document.shipping_cents,
                        "exchange_rate": taux,
                        "contact_id": str(document.customer_id),
                        "contact_name": document.customer.name,
                    }
                )

        ecart_arrondi = total_base - credits_base
        if ecart_arrondi != 0:
            lines.append(
                {
                    "account": compte_ventes_def,
                    "account_code": compte_ventes_def.code,
                    "account_name": compte_ventes_def.name,
                    "description": f"Ajustement d'arrondi — {document.number}",
                    "debit_cents": max(0, -ecart_arrondi),
                    "credit_cents": max(0, ecart_arrondi),
                    "currency": entreprise.primary_currency,
                }
            )

        if document.type == DocumentVente.TypeDocument.NOTE_CREDIT:
            lines = [
                {**ligne, "debit_cents": ligne["credit_cents"], "credit_cents": ligne["debit_cents"]}
                for ligne in lines
            ]

        # Mouvements de stock & écriture CMV / Stock pour articles suivis en inventaire
        est_avoir = document.type == DocumentVente.TypeDocument.NOTE_CREDIT
        wh_default = resoudre_entrepot_sql(entreprise, None, comp_snap=comp_snap)
        wh_uuid = wh_default.id if wh_default else None
        mvts_crees_info = []
        compte_cmv_def = resoudre_compte_sql(entreprise, ("5100", "P4-5100", "6010", "6031", "5000"), comp_snap=comp_snap)
        compte_stk_def = resoudre_compte_sql(entreprise, ("1300", "P4-1300", "1400", "3100", "3700"), comp_snap=comp_snap)

        for ligne in doc_lignes:
            p_sql = ligne.product
            if p_sql is None or not p_sql.track_inventory or p_sql.type == Produit.TypeProduit.SERVICE:
                continue
            qty_dec = Decimal(ligne.quantity)
            unit_cost = max(0, int(p_sql.purchase_cost_cents))
            cout_ligne = arrondir_centimes(qty_dec * Decimal(unit_cost))
            mvts_crees_info.append((p_sql, qty_dec, unit_cost, cout_ligne))
            if cout_ligne > 0 and compte_cmv_def and compte_stk_def:
                c_cmv = (
                    resoudre_compte_sql(entreprise, p_sql.cogs_account_id, comp_snap=comp_snap)
                    if p_sql.cogs_account_id
                    else None
                ) or compte_cmv_def
                c_stk = (
                    resoudre_compte_sql(entreprise, p_sql.inventory_account_id, comp_snap=comp_snap)
                    if p_sql.inventory_account_id
                    else None
                ) or compte_stk_def
                lines.extend(
                    [
                        {
                            "account": c_stk if est_avoir else c_cmv,
                            "account_code": (c_stk if est_avoir else c_cmv).code,
                            "account_name": (c_stk if est_avoir else c_cmv).name,
                            "description": (
                                f"Retour en stock {document.number} — {p_sql.name}"
                                if est_avoir
                                else f"Coût des ventes {document.number} — {p_sql.name}"
                            ),
                            "debit_cents": cout_ligne,
                            "credit_cents": 0,
                            "currency": entreprise.primary_currency,
                        },
                        {
                            "account": c_cmv if est_avoir else c_stk,
                            "account_code": (c_cmv if est_avoir else c_stk).code,
                            "account_name": (c_cmv if est_avoir else c_stk).name,
                            "description": (
                                f"Extourne CMV {document.number} — {p_sql.name}"
                                if est_avoir
                                else f"Sortie de stock {document.number} — {p_sql.name}"
                            ),
                            "debit_cents": 0,
                            "credit_cents": cout_ligne,
                            "currency": entreprise.primary_currency,
                        },
                    ]
                )

        source_type_ecriture = (
            "note_credit"
            if est_avoir
            else ("recu_vente" if document.type == DocumentVente.TypeDocument.RECU_VENTE else "facture_vente")
        )
        try:
            entry = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=f"VE-{document.number}",
                date=document.date,
                journal="VE",
                reference=document.number,
                memo=f"{'Avoir client' if est_avoir else 'Facturation client'} {document.customer.name}",
                source_type=source_type_ecriture,
                source_id=str(document.id),
                created_by=request.user.full_name or request.user.email,
                lignes_data=lines,
            )
        except DjangoValidationError as exc:
            raise ValidationError(exc.messages) from exc

        produits_maj = []
        mouvements_crees = []
        for p_sql, qty_dec, unit_cost, cout_ligne in mvts_crees_info:
            p_maj, mvt = appliquer_mouvement_stock_sql(
                entreprise,
                p_sql,
                type_mvt=MouvementStock.TypeMouvement.ENTREE if est_avoir else MouvementStock.TypeMouvement.SORTIE,
                qty_delta=qty_dec if est_avoir else -qty_dec,
                qty_mouvement=qty_dec,
                unit_cost_cents=unit_cost,
                total_cost_cents=cout_ligne,
                date_mvt=document.date,
                reference=document.number,
                reason=f"{'Retour avoir' if est_avoir else 'Vente'} {document.number} — {document.customer.name}",
                warehouse_id=wh_uuid,
                journal_entry_id=entry.id,
            )
            produits_maj.append(Produit.objects.prefetch_related("codes_barres").get(pk=p_maj.pk))
            mouvements_crees.append(mvt)

        document.journal_entry_id = entry.id
        document.save(update_fields=["journal_entry_id"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Document de vente",
            entity_id=str(document.id),
            entity_label=document.number,
            before_summary="Brouillon",
            after_summary=f"Validée; écriture {entry.entry_number}",
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )
        inserer_projections_dans_snapshot(
            entreprise.id,
            produits=produits_maj or None,
            mouvements=mouvements_crees or None,
            ecriture=entry,
        )

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def valider(self, request, pk=None):
        Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        document = DocumentVente.objects.select_for_update().get(pk=self.get_object().pk)
        if document.type not in {
            DocumentVente.TypeDocument.FACTURE,
            DocumentVente.TypeDocument.NOTE_CREDIT,
            DocumentVente.TypeDocument.RECU_VENTE,
        }:
            return Response(
                {"detail": "Seules les factures, notes de crédit et reçus peuvent être validés depuis cette action."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if document.status != DocumentVente.Statut.BROUILLON or document.journal_entry_id is not None:
            return Response(
                {"detail": "Seul un brouillon non comptabilisé peut être validé."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        self._comptabiliser_document(document, request)
        document.status = DocumentVente.Statut.ENVOYEE
        document.save(update_fields=["status"])
        self._mettre_a_jour_projection_snapshot(document)
        return Response(DocumentVenteSerializer(document).data)

    @action(detail=True, methods=["post"], url_path="marquer-envoi")
    @transaction.atomic
    def marquer_envoi(self, request, pk=None):
        Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        document = DocumentVente.objects.select_for_update().get(pk=self.get_object().pk)
        cible = str((request.data or {}).get("status") or DocumentVente.Statut.ENVOYEE).strip()
        if cible not in {
            DocumentVente.Statut.ENVOYEE,
            DocumentVente.Statut.VUE,
            DocumentVente.Statut.EN_RETARD,
        }:
            return Response(
                {"detail": "Statut de diffusion invalide pour cette action."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if document.status == DocumentVente.Statut.ANNULEE:
            return Response(
                {"detail": "Un document annulé ne peut plus changer de statut."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if (
            document.status == DocumentVente.Statut.BROUILLON
            and document.journal_entry_id is None
            and document.type in {
                DocumentVente.TypeDocument.FACTURE,
                DocumentVente.TypeDocument.NOTE_CREDIT,
                DocumentVente.TypeDocument.RECU_VENTE,
            }
        ):
            self._comptabiliser_document(document, request)
        update_fields = ["status"]
        document.status = cible
        maintenant = timezone.now()
        if cible == DocumentVente.Statut.ENVOYEE and not document.sent_at:
            document.sent_at = maintenant
            update_fields.append("sent_at")
        if cible == DocumentVente.Statut.VUE and not document.viewed_at:
            document.viewed_at = maintenant
            update_fields.append("viewed_at")
        document.save(update_fields=update_fields)
        JournalAudit.enregistrer_scelle(
            entreprise=document.entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Document de vente",
            entity_id=str(document.id),
            entity_label=document.number,
            after_summary=f"Statut → {cible}",
        )
        self._mettre_a_jour_projection_snapshot(document)
        return Response(DocumentVenteSerializer(document).data)

    def perform_update(self, serializer):
        instance = self.get_object()
        if instance.status != DocumentVente.Statut.BROUILLON or instance.journal_entry_id is not None:
            raise ValidationError(
                "Une pièce validée ne peut pas être modifiée directement : "
                "utilisez une annulation, une extourne ou un avoir."
            )
        doc = serializer.save()
        self._mettre_a_jour_projection_snapshot(doc)

    def perform_destroy(self, instance):
        if instance.status != DocumentVente.Statut.BROUILLON or instance.journal_entry_id is not None:
            raise ValidationError(
                "Une pièce validée ne peut pas être supprimée directement : "
                "utilisez une annulation, une extourne ou un avoir."
            )
        super().perform_destroy(instance)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def convertir_en_facture(self, request, pk=None):
        Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        source = DocumentVente.objects.select_for_update().get(pk=self.get_object().pk)
        if source.type not in (
            DocumentVente.TypeDocument.DEVIS,
            DocumentVente.TypeDocument.PREFACTURE,
            DocumentVente.TypeDocument.COMMANDE,
        ):
            return Response(
                {"detail": "Seuls les devis, préfactures et commandes clients peuvent être convertis en facture."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if source.status == DocumentVente.Statut.CONVERTI:
            return Response({"detail": "Ce document a déjà été converti."}, status=status.HTTP_400_BAD_REQUEST)

        entreprise = source.entreprise
        prefixe = entreprise.invoice_prefix or "FAC"
        numero_facture = generer_prochain_numero_document_vente(entreprise, prefixe=prefixe)
        aujourdhui = timezone.localdate()

        facture = DocumentVente.objects.create(
            entreprise=entreprise,
            type=DocumentVente.TypeDocument.FACTURE,
            number=numero_facture,
            customer=source.customer,
            date=aujourdhui,
            due_date=aujourdhui + timezone.timedelta(days=int(source.customer.payment_terms_days or 30)),
            currency=source.currency,
            exchange_rate=source.exchange_rate,
            shipping_cents=source.shipping_cents,
            deposit_applied_cents=source.deposit_applied_cents,
            subtotal_cents=source.subtotal_cents,
            discount_total_cents=source.discount_total_cents,
            tax_total_cents=source.tax_total_cents,
            withholding_cents=source.withholding_cents,
            total_cents=source.total_cents,
            paid_cents=0,
            status=DocumentVente.Statut.ENVOYEE,
            notes=source.notes,
            legal_mentions=source.legal_mentions,
            template_style=source.template_style,
            location_id=source.location_id,
            cost_center_id=source.cost_center_id,
            custom_fields=source.custom_fields,
            converted_from_id=source.id,
        )
        for ligne in source.lines.all():
            LigneDocumentVente.objects.create(
                document=facture,
                product=ligne.product,
                description=ligne.description,
                quantity=ligne.quantity,
                unit_price_cents=ligne.unit_price_cents,
                discount_percent=ligne.discount_percent,
                tax_rate_id=ligne.tax_rate_id,
                account_id=ligne.account_id,
                cost_center_id=ligne.cost_center_id,
                location_id=ligne.location_id,
                project_id=ligne.project_id,
                billable_customer_id=ligne.billable_customer_id,
                subtotal_cents=ligne.subtotal_cents,
                tax_cents=ligne.tax_cents,
                total_cents=ligne.total_cents,
            )
        source.status = DocumentVente.Statut.CONVERTI
        source.save(update_fields=["status"])

        self._comptabiliser_document(facture, request)
        self._mettre_a_jour_projection_snapshot(source)
        self._mettre_a_jour_projection_snapshot(facture)

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Facture client",
            entity_id=str(facture.id),
            entity_label=facture.number,
            after_summary=f"Convertie depuis {source.number}",
        )
        return Response(DocumentVenteSerializer(facture).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def annuler(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        doc = DocumentVente.objects.select_for_update().get(pk=self.get_object().pk)
        if doc.status == DocumentVente.Statut.ANNULEE:
            return Response({"detail": "Ce document est déjà annulé."}, status=status.HTTP_400_BAD_REQUEST)

        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        ecriture_extourne = None
        ecriture_orig = None
        if doc.journal_entry_id:
            ecriture_orig = (
                EcritureComptable.objects.select_for_update()
                .prefetch_related("lines__account")
                .filter(entreprise=entreprise, id=doc.journal_entry_id)
                .first()
            )
            if ecriture_orig is not None and ecriture_orig.status == EcritureComptable.Statut.VALIDEE:
                date_ext = timezone.localdate()
                lignes_inv = [
                    {
                        "account": l.account,
                        "account_code": l.account_code,
                        "account_name": l.account_name,
                        "description": f"Extourne annulation {doc.number} — {l.description}",
                        "debit_cents": l.credit_cents,
                        "credit_cents": l.debit_cents,
                        "currency": l.currency,
                        "foreign_amount_cents": l.foreign_amount_cents,
                        "exchange_rate": l.exchange_rate,
                        "contact_id": l.contact_id,
                        "contact_name": l.contact_name,
                        "cost_center_id": l.cost_center_id,
                        "location_id": l.location_id,
                        "project_id": l.project_id,
                        "tax_rate_id": l.tax_rate_id,
                    }
                    for l in ecriture_orig.lines.all()
                ]
                try:
                    ecriture_extourne = EcritureComptable.comptabiliser_avec_lignes(
                        entreprise=entreprise,
                        entry_number=f"OD-EXT-{date_ext.year}-{uuid.uuid4().hex[:6].upper()}",
                        date=date_ext,
                        journal="OD",
                        reference=doc.number,
                        memo=f"Annulation document {doc.number}",
                        source_type="extourne",
                        source_id=str(doc.id),
                        reverses_entry_id=ecriture_orig.id,
                        created_by=request.user.full_name or request.user.email,
                        lignes_data=lignes_inv,
                    )
                except DjangoValidationError as exc:
                    raise ValidationError(exc.messages) from exc
                ecriture_orig.status = EcritureComptable.Statut.EXTOURNEE
                ecriture_orig.reversed_by_id = ecriture_extourne.id
                ecriture_orig.save(update_fields=["status", "reversed_by_id"])

        produits_maj = []
        mouvements_crees = []
        if doc.journal_entry_id and doc.type in {
            DocumentVente.TypeDocument.FACTURE,
            DocumentVente.TypeDocument.RECU_VENTE,
            DocumentVente.TypeDocument.NOTE_CREDIT,
        }:
            est_avoir = doc.type == DocumentVente.TypeDocument.NOTE_CREDIT
            wh_default = resoudre_entrepot_sql(entreprise, None, comp_snap=comp_snap)
            wh_uuid = wh_default.id if wh_default else None
            date_ext = ecriture_extourne.date if ecriture_extourne else timezone.localdate()
            for ligne in doc.lines.select_related("product").all():
                p_sql = ligne.product
                if p_sql is None or not p_sql.track_inventory or p_sql.type == Produit.TypeProduit.SERVICE:
                    continue
                qty_dec = Decimal(ligne.quantity)
                unit_cost = max(0, int(p_sql.purchase_cost_cents))
                p_maj, mvt = appliquer_mouvement_stock_sql(
                    entreprise,
                    p_sql,
                    type_mvt=MouvementStock.TypeMouvement.SORTIE if est_avoir else MouvementStock.TypeMouvement.ENTREE,
                    qty_delta=-qty_dec if est_avoir else qty_dec,
                    qty_mouvement=qty_dec,
                    unit_cost_cents=unit_cost,
                    date_mvt=date_ext,
                    reference=doc.number,
                    reason=f"Extourne annulation {doc.number}",
                    warehouse_id=wh_uuid,
                    journal_entry_id=ecriture_extourne.id if ecriture_extourne else None,
                )
                produits_maj.append(Produit.objects.prefetch_related("codes_barres").get(pk=p_maj.pk))
                mouvements_crees.append(mvt)

        doc.status = DocumentVente.Statut.ANNULEE
        doc.save(update_fields=["status"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.EXTOURNE if ecriture_extourne else JournalAudit.Action.MODIFICATION,
            entity_type="Document de vente",
            entity_id=str(doc.id),
            entity_label=doc.number,
            after_summary="Annulée par écriture inverse" if ecriture_extourne else "Annulée",
        )
        inserer_projections_dans_snapshot(
            entreprise.id,
            produits=produits_maj or None,
            mouvements=mouvements_crees or None,
            ecriture=ecriture_extourne,
            ecriture_extournee=ecriture_orig,
            sales_doc_dict=construire_projection_document_vente(doc),
        )
        return Response(DocumentVenteSerializer(doc).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def radier(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        doc = DocumentVente.objects.select_for_update().get(pk=self.get_object().pk)
        ouvert = max(0, doc.total_cents - doc.withholding_cents - doc.paid_cents)
        if ouvert <= 0:
            return Response({"detail": "Cette facture est déjà entièrement soldée."}, status=status.HTTP_400_BAD_REQUEST)

        taux = Decimal(str(doc.exchange_rate or "1"))
        perte_base = convertir_centimes_base_decimal(ouvert, taux)
        compte_perte = self._resoudre_compte_comptable(entreprise, ("6160", "P4-6160", "6540", "6140"))
        compte_clients = self._resoudre_compte_comptable(entreprise, ("1200", "P4-1200"))
        if compte_perte is None or compte_clients is None:
            return Response(
                {"detail": "Les comptes 6160 (créances irrécouvrables) ou 1200 (clients) ne sont pas configurés."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        date_rad = parse_date_iso(request.data.get("date"))
        try:
            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=f"OD-RAD-{date_rad.year}-{uuid.uuid4().hex[:6].upper()}",
                date=date_rad,
                journal="OD",
                reference=f"RAD-{doc.number}",
                memo=f"Radiation de créance irrécouvrable — {doc.number}",
                source_type="ecriture_manuelle",
                source_id=str(doc.id),
                created_by=request.user.full_name or request.user.email,
                lignes_data=[
                    {
                        "account": compte_perte,
                        "account_code": compte_perte.code,
                        "account_name": compte_perte.name,
                        "description": f"Créance irrécouvrable {doc.number}",
                        "debit_cents": perte_base,
                        "credit_cents": 0,
                        "currency": entreprise.primary_currency,
                    },
                    {
                        "account": compte_clients,
                        "account_code": compte_clients.code,
                        "account_name": compte_clients.name,
                        "description": f"Solde client {doc.number}",
                        "debit_cents": 0,
                        "credit_cents": perte_base,
                        "currency": entreprise.primary_currency,
                        "contact_id": str(doc.customer_id),
                        "contact_name": doc.customer.name,
                    },
                ],
            )
        except DjangoValidationError as exc:
            raise ValidationError(exc.messages) from exc

        doc.status = DocumentVente.Statut.ANNULEE
        doc.notes = f"{doc.notes} [Créance radiée]".strip()
        doc.save(update_fields=["status", "notes"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Radiation créance",
            entity_id=str(doc.id),
            entity_label=doc.number,
            after_summary=f"Montant radié : {perte_base} cts",
        )
        inserer_projections_dans_snapshot(
            entreprise.id,
            ecriture=ecriture,
            sales_doc_dict=construire_projection_document_vente(doc),
        )
        return Response({"ok": True, "document": DocumentVenteSerializer(doc).data})

    @action(detail=False, methods=["post"], url_path="imputer-avoir")
    @transaction.atomic
    def imputer_avoir(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        cn_id = parse_uuid(request.data.get("creditNoteId") or request.data.get("credit_note_id"))
        inv_id = parse_uuid(request.data.get("invoiceId") or request.data.get("invoice_id"))
        if not cn_id or not inv_id:
            return Response({"detail": "Avoir ou facture introuvable."}, status=status.HTTP_400_BAD_REQUEST)

        avoir = DocumentVente.objects.select_for_update().filter(
            entreprise=entreprise, id=cn_id, type=DocumentVente.TypeDocument.NOTE_CREDIT
        ).first()
        facture = DocumentVente.objects.select_for_update().filter(
            entreprise=entreprise, id=inv_id, type=DocumentVente.TypeDocument.FACTURE
        ).first()
        if avoir is None or facture is None:
            return Response({"detail": "Avoir ou facture introuvable dans l'entreprise."}, status=status.HTTP_404_NOT_FOUND)
        if avoir.customer_id != facture.customer_id:
            return Response({"detail": "L'avoir et la facture doivent appartenir au même client."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            montant_demande = int(request.data.get("amountForeignCents") or request.data.get("amount_cents") or 0)
        except (TypeError, ValueError):
            montant_demande = 0

        dispo_avoir = max(0, avoir.total_cents - avoir.withholding_cents - avoir.paid_cents)
        ouvert_facture = max(0, facture.total_cents - facture.withholding_cents - facture.paid_cents)
        impute = min(montant_demande, dispo_avoir, ouvert_facture)
        if impute <= 0:
            return Response({"detail": "Aucun montant disponible à imputer."}, status=status.HTTP_400_BAD_REQUEST)

        for d in (avoir, facture):
            d.paid_cents += impute
            net = max(0, d.total_cents - d.withholding_cents)
            d.status = DocumentVente.Statut.PAYEE if d.paid_cents >= net else DocumentVente.Statut.PARTIELLEMENT_PAYEE
            d.save(update_fields=["paid_cents", "status"])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Lettrage avoir",
            entity_id=str(facture.id),
            entity_label=f"{avoir.number} → {facture.number}",
            after_summary=f"{impute} cts",
        )
        self._mettre_a_jour_projection_snapshot(avoir)
        self._mettre_a_jour_projection_snapshot(facture)
        return Response({"ok": True, "imputedCents": impute})

    @action(detail=False, methods=["post"], url_path="imputer-acompte")
    @transaction.atomic
    def imputer_acompte(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        dep_id = parse_uuid(request.data.get("depositPaymentId") or request.data.get("deposit_payment_id"))
        inv_id = parse_uuid(request.data.get("invoiceId") or request.data.get("invoice_id"))
        if not dep_id or not inv_id:
            return Response({"detail": "Acompte ou facture introuvable."}, status=status.HTTP_400_BAD_REQUEST)

        acompte = EncaissementClient.objects.select_for_update().filter(entreprise=entreprise, id=dep_id).first()
        facture = DocumentVente.objects.select_for_update().filter(
            entreprise=entreprise, id=inv_id, type=DocumentVente.TypeDocument.FACTURE
        ).first()
        if acompte is None or facture is None:
            return Response({"detail": "Acompte ou facture introuvable dans l'entreprise."}, status=status.HTTP_404_NOT_FOUND)
        if acompte.customer_id != facture.customer_id:
            return Response({"detail": "L'acompte et la facture doivent concerner le même client."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            montant_demande = int(request.data.get("amountForeignCents") or request.data.get("amount_cents") or 0)
        except (TypeError, ValueError):
            montant_demande = 0

        allocs = list(acompte.allocations or [])
        deja_alloue = sum(int(a.get("amountCents") or a.get("amount_cents") or 0) for a in allocs if isinstance(a, dict))
        dispo = max(0, acompte.amount_cents - deja_alloue)
        ouvert = max(0, facture.total_cents - facture.withholding_cents - facture.paid_cents)
        impute = min(montant_demande, dispo, ouvert)
        if impute <= 0:
            return Response({"detail": "Montant d'acompte disponible ou solde facture insuffisant."}, status=status.HTTP_400_BAD_REQUEST)

        taux = Decimal(str(facture.exchange_rate or "1"))
        base_avant = convertir_centimes_base_decimal(ouvert, taux)
        base_apres = convertir_centimes_base_decimal(ouvert - impute, taux)
        base_centimes = base_avant - base_apres

        compte_acompte = self._resoudre_compte_comptable(entreprise, ("2190", "P4-2190", "2100", "P4-2100"))
        compte_clients = self._resoudre_compte_comptable(entreprise, ("1200", "P4-1200"))
        if compte_acompte is None or compte_clients is None:
            return Response({"detail": "Comptes acomptes (2190) ou clients (1200) non configurés."}, status=status.HTTP_400_BAD_REQUEST)

        date_imp = parse_date_iso(request.data.get("date"))
        try:
            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=f"OD-ACP-{date_imp.year}-{uuid.uuid4().hex[:6].upper()}",
                date=date_imp,
                journal="OD",
                reference=f"IMP-{facture.number}",
                memo=f"Imputation acompte client sur {facture.number} ({facture.customer.name})",
                source_type="encaissement",
                source_id=str(facture.id),
                created_by=request.user.full_name or request.user.email,
                lignes_data=[
                    {
                        "account": compte_acompte,
                        "account_code": compte_acompte.code,
                        "account_name": compte_acompte.name,
                        "description": f"Imputation avance reçue — {facture.customer.name}",
                        "debit_cents": base_centimes,
                        "credit_cents": 0,
                        "currency": facture.currency,
                        "foreign_amount_cents": impute,
                        "exchange_rate": taux,
                        "contact_id": str(facture.customer_id),
                        "contact_name": facture.customer.name,
                    },
                    {
                        "account": compte_clients,
                        "account_code": compte_clients.code,
                        "account_name": compte_clients.name,
                        "description": f"Solde partiel {facture.number} par acompte",
                        "debit_cents": 0,
                        "credit_cents": base_centimes,
                        "currency": facture.currency,
                        "foreign_amount_cents": impute,
                        "exchange_rate": taux,
                        "contact_id": str(facture.customer_id),
                        "contact_name": facture.customer.name,
                    },
                ],
            )
        except DjangoValidationError as exc:
            raise ValidationError(exc.messages) from exc

        allocs.append({"documentId": str(facture.id), "documentNumber": facture.number, "amountCents": impute})
        acompte.allocations = allocs
        acompte.is_deposit = (dispo - impute) > 0
        acompte.save(update_fields=["allocations", "is_deposit"])

        facture.deposit_applied_cents += impute
        facture.paid_cents += impute
        net = max(0, facture.total_cents - facture.withholding_cents)
        facture.status = DocumentVente.Statut.PAYEE if facture.paid_cents >= net else DocumentVente.Statut.PARTIELLEMENT_PAYEE
        facture.save(update_fields=["deposit_applied_cents", "paid_cents", "status"])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Imputation acompte",
            entity_id=str(facture.id),
            entity_label=f"{acompte.number} → {facture.number}",
        )
        inserer_projections_dans_snapshot(
            entreprise.id,
            ecriture=ecriture,
            encaissement_dict=_projeter_encaissement_client(acompte),
            sales_doc_dict=construire_projection_document_vente(facture),
        )
        return Response({"ok": True, "imputedCents": impute})

    @action(detail=False, methods=["post"], url_path="rembourser-client")
    @transaction.atomic
    def rembourser_client(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        cust_id = parse_uuid(self._resoudre_client_legacy(request.data.get("customerId") or request.data.get("customer_id"), entreprise))
        bank_id = parse_uuid(request.data.get("bankAccountId") or request.data.get("bank_account_id"))
        cn_id = parse_uuid(request.data.get("creditNoteId") or request.data.get("credit_note_id"))

        client = Client.objects.select_for_update().filter(entreprise=entreprise, id=cust_id).first() if cust_id else None
        banque = CompteBancaire.objects.select_for_update().filter(entreprise=entreprise, id=bank_id).first() if bank_id else None
        if client is None or banque is None:
            return Response({"detail": "Client ou compte bancaire introuvable."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            amount_cents = int(request.data.get("amountCents") or request.data.get("amount_cents") or 0)
        except (TypeError, ValueError):
            amount_cents = 0
        if amount_cents <= 0:
            return Response({"detail": "Le montant du remboursement doit être positif."}, status=status.HTTP_400_BAD_REQUEST)

        avoir = None
        if cn_id:
            avoir = DocumentVente.objects.select_for_update().filter(
                entreprise=entreprise, id=cn_id, type=DocumentVente.TypeDocument.NOTE_CREDIT
            ).first()
            if avoir is None or avoir.customer_id != client.id:
                return Response({"detail": "Note de crédit introuvable pour ce client."}, status=status.HTTP_404_NOT_FOUND)
            disponible = max(0, avoir.total_cents - avoir.withholding_cents - avoir.paid_cents)
            if amount_cents > disponible:
                return Response({"detail": "Le remboursement dépasse le solde disponible de l'avoir."}, status=status.HTTP_400_BAD_REQUEST)

        compte_clients = self._resoudre_compte_comptable(entreprise, ("1200", "P4-1200"))
        compte_banque_gl = CompteComptable.objects.filter(entreprise=entreprise, id=banque.gl_account_id).first()
        if compte_clients is None or compte_banque_gl is None:
            return Response({"detail": "Comptes clients (1200) ou GL bancaire non configurés."}, status=status.HTTP_400_BAD_REQUEST)

        taux = Decimal(str(request.data.get("exchangeRate") or "1"))
        montant_base = convertir_centimes_base_decimal(amount_cents, taux)
        date_rmb = parse_date_iso(request.data.get("date"))
        method = str(request.data.get("method") or "virement")
        ref = str(request.data.get("reference") or f"RMB-{date_rmb.year}-{uuid.uuid4().hex[:5].upper()}")[:120]
        notes = str(request.data.get("notes") or f"Remboursement client {client.name}")[:255]

        try:
            ecriture = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=f"BQ-RMB-{date_rmb.year}-{uuid.uuid4().hex[:6].upper()}",
                date=date_rmb,
                journal="BQ",
                reference=ref,
                memo=f"Remboursement client — {client.name}{f' ({avoir.number})' if avoir else ''}",
                source_type="remboursement_client",
                source_id=str(avoir.id if avoir else client.id),
                created_by=request.user.full_name or request.user.email,
                lignes_data=[
                    {
                        "account": compte_clients,
                        "account_code": compte_clients.code,
                        "account_name": compte_clients.name,
                        "description": notes,
                        "debit_cents": montant_base,
                        "credit_cents": 0,
                        "currency": banque.currency,
                        "contact_id": str(client.id),
                        "contact_name": client.name,
                    },
                    {
                        "account": compte_banque_gl,
                        "account_code": compte_banque_gl.code,
                        "account_name": compte_banque_gl.name,
                        "description": f"Sortie {method} — {ref}",
                        "debit_cents": 0,
                        "credit_cents": montant_base,
                        "currency": banque.currency,
                    },
                ],
            )
        except DjangoValidationError as exc:
            raise ValidationError(exc.messages) from exc

        tx_bq = TransactionBancaire.objects.create(
            entreprise=entreprise,
            bank_account=banque,
            date=date_rmb,
            description=f"Remboursement client {ref} — {client.name}",
            payee_name=client.name,
            amount_cents=-amount_cents,
            currency=banque.currency,
            status=TransactionBancaire.Statut.CATEGORISEE,
            matched_doc_id=avoir.id if avoir else None,
            matched_doc_type="note_credit" if avoir else "",
            category_account_id=compte_clients.id,
            journal_entry_id=ecriture.id,
            reference=ref,
        )

        if avoir is not None:
            avoir.paid_cents += amount_cents
            net = max(0, avoir.total_cents - avoir.withholding_cents)
            avoir.status = DocumentVente.Statut.PAYEE if avoir.paid_cents >= net else DocumentVente.Statut.PARTIELLEMENT_PAYEE
            avoir.save(update_fields=["paid_cents", "status"])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Remboursement client",
            entity_id=str(ecriture.id),
            entity_label=ref,
            after_summary=f"{client.name} · {montant_base} cts",
        )
        inserer_projections_dans_snapshot(
            entreprise.id,
            ecriture=ecriture,
            bank_tx_dict=_projeter_transaction_bancaire(tx_bq),
            sales_doc_dict=construire_projection_document_vente(avoir) if avoir else None,
        )
        return Response({"ok": True, "reference": ref, "journalEntryId": str(ecriture.id)}, status=status.HTTP_201_CREATED)


class EncaissementClientViewSet(BaseEntrepriseViewSet):
    queryset = EncaissementClient.objects.select_related("customer")
    serializer_class = EncaissementClientSerializer
    permission_classes = [PeutGererVentes]
    filterset_fields = ["customer", "method", "currency"]

    @staticmethod
    def _resoudre_donnees_encaissement(brut, entreprise):
        donnees = deepcopy(brut) if isinstance(brut, dict) else {}
        mapping = {
            "customerId": "customer",
            "bankAccountId": "bank_account_id",
            "amountCents": "amount_cents",
            "exchangeRate": "exchange_rate",
            "isDeposit": "is_deposit",
        }
        for camel, snake in mapping.items():
            if camel in donnees and snake not in donnees:
                donnees[snake] = donnees.pop(camel)

        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        if donnees.get("customer") and not parse_uuid(donnees.get("customer")):
            doc_helper = DocumentVenteViewSet()
            donnees["customer"] = doc_helper._resoudre_client_legacy(donnees["customer"], entreprise)

        if donnees.get("bank_account_id") and not parse_uuid(donnees.get("bank_account_id")):
            bid = str(donnees["bank_account_id"])
            snap_bank = next(
                (b for b in (comp_snap.get("bankAccounts") or []) if isinstance(b, dict) and str(b.get("id") or "") == bid),
                None,
            )
            if snap_bank:
                gl_acc = resoudre_compte_sql(entreprise, snap_bank.get("glAccountId"), comp_snap=comp_snap)
                banque_sql = CompteBancaire.objects.filter(
                    entreprise=entreprise,
                    gl_account_id=gl_acc.id if gl_acc else None,
                    currency=str(snap_bank.get("currency") or "").upper(),
                ).first()
                if banque_sql:
                    donnees["bank_account_id"] = str(banque_sql.id)

        if isinstance(donnees.get("allocations"), list):
            allocs_resolues = []
            for item in donnees["allocations"]:
                if not isinstance(item, dict):
                    allocs_resolues.append(item)
                    continue
                it = dict(item)
                raw_doc_id = it.get("documentId") or it.get("document_id")
                if raw_doc_id and not parse_uuid(raw_doc_id):
                    num_cible = it.get("documentNumber")
                    if not num_cible:
                        snap_doc = next(
                            (
                                d
                                for d in (comp_snap.get("salesDocuments") or [])
                                if isinstance(d, dict) and str(d.get("id") or "") == str(raw_doc_id)
                            ),
                            None,
                        )
                        num_cible = snap_doc.get("number") if snap_doc else None
                    if num_cible:
                        doc_sql = DocumentVente.objects.filter(entreprise=entreprise, number=num_cible).first()
                        if doc_sql:
                            it["documentId"] = str(doc_sql.id)
                            it.pop("document_id", None)
                allocs_resolues.append(it)
            donnees["allocations"] = allocs_resolues

        if "number" not in donnees or not str(donnees.get("number") or "").strip():
            donnees["number"] = f"ENC-{timezone.localdate().year}-{uuid.uuid4().hex[:6].upper()}"
        return donnees

    def create(self, request, *args, **kwargs):
        try:
            with transaction.atomic():
                entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
                donnees = self._resoudre_donnees_encaissement(request.data, entreprise)
                serializer = self.get_serializer(data=donnees)
                serializer.is_valid(raise_exception=True)
                paiement = serializer.save(entreprise=entreprise)
                client = paiement.customer
                compte_bancaire = CompteBancaire.objects.select_for_update().get(
                    entreprise=entreprise,
                    id=paiement.bank_account_id,
                )
                compte_treso = CompteComptable.objects.filter(
                    entreprise=entreprise,
                    id=compte_bancaire.gl_account_id,
                ).first()
                compte_clients = next(
                    (
                        compte
                        for code in ("1200", "P4-1200")
                        if (compte := CompteComptable.objects.filter(entreprise=entreprise, code=code).first())
                    ),
                    None,
                )
                if compte_treso is None or compte_clients is None:
                    raise ValidationError(
                        "Le compte de trésorerie ou le compte clients associé n'est pas configuré."
                    )

                taux_paiement = Decimal(str(paiement.exchange_rate or "1"))
                tresorerie_base = convertir_centimes_base_decimal(paiement.amount_cents, taux_paiement)
                allocations = paiement.allocations if isinstance(paiement.allocations, list) else []
                lignes_ecriture = [
                    {
                        "account": compte_treso,
                        "account_code": compte_treso.code,
                        "account_name": compte_treso.name,
                        "description": f"Encaissement {paiement.number} — {client.name}",
                        "debit_cents": tresorerie_base,
                        "credit_cents": 0,
                        "currency": paiement.currency,
                        "foreign_amount_cents": paiement.amount_cents,
                        "exchange_rate": taux_paiement,
                        "contact_id": str(client.id),
                        "contact_name": client.name,
                    }
                ]

                montant_alloue = 0
                creance_soldee_base = 0
                allocations_normalisees = []
                docs_maj = []
                for allocation in allocations:
                    document_id = allocation.get("documentId") or allocation.get("document_id")
                    document = DocumentVente.objects.select_for_update().filter(
                        entreprise=entreprise,
                        id=document_id,
                    ).first()
                    if (
                        document is None
                        or document.customer_id != client.id
                        or document.type not in {
                            DocumentVente.TypeDocument.FACTURE,
                            DocumentVente.TypeDocument.RECU_VENTE,
                        }
                        or document.status in {
                            DocumentVente.Statut.BROUILLON,
                            DocumentVente.Statut.ANNULEE,
                        }
                    ):
                        raise ValidationError(
                            {"allocations": "Une facture sélectionnée est introuvable, non validée ou appartient à un autre client."}
                        )
                    try:
                        montant = int(allocation.get("amountCents") or allocation.get("amount_cents") or 0)
                    except (TypeError, ValueError) as exc:
                        raise ValidationError({"allocations": "Le montant affecté à une facture est invalide."}) from exc
                    restant_facture = max(
                        0,
                        document.total_cents - document.withholding_cents - document.paid_cents,
                    )
                    if montant <= 0 or montant > restant_facture:
                        raise ValidationError(
                            {"allocations": f"Le montant affecté à {document.number} dépasse son solde ouvert."}
                        )
                    montant_alloue += montant
                    restant_base_avant = convertir_centimes_base_decimal(
                        restant_facture,
                        document.exchange_rate,
                    )
                    restant_base_apres = convertir_centimes_base_decimal(
                        restant_facture - montant,
                        document.exchange_rate,
                    )
                    montant_base = restant_base_avant - restant_base_apres
                    creance_soldee_base += montant_base
                    allocations_normalisees.append(
                        {
                            "documentId": str(document.id),
                            "documentNumber": document.number,
                            "amountCents": montant,
                        }
                    )
                    document.paid_cents += montant
                    montant_net = max(0, document.total_cents - document.withholding_cents)
                    if document.paid_cents >= montant_net:
                        document.status = DocumentVente.Statut.PAYEE
                    elif document.paid_cents > 0:
                        document.status = DocumentVente.Statut.PARTIELLEMENT_PAYEE
                    document.save(update_fields=["paid_cents", "status"])
                    docs_maj.append(document)
                    lignes_ecriture.append(
                        {
                            "account": compte_clients,
                            "account_code": compte_clients.code,
                            "account_name": compte_clients.name,
                            "description": f"Règlement {document.number} — {client.name}",
                            "debit_cents": 0,
                            "credit_cents": montant_base,
                            "currency": document.currency,
                            "foreign_amount_cents": montant,
                            "exchange_rate": document.exchange_rate,
                            "contact_id": str(client.id),
                            "contact_name": client.name,
                        }
                    )

                if montant_alloue > paiement.amount_cents:
                    raise ValidationError(
                        {"allocations": "Le total affecté dépasse le montant encaissé."}
                    )

                montant_acompte = paiement.amount_cents - montant_alloue
                if montant_acompte > 0:
                    compte_acompte = next(
                        (
                            compte
                            for code in ("2190", "P4-2190", "2100", "P4-2100")
                            if (compte := CompteComptable.objects.filter(entreprise=entreprise, code=code).first())
                        ),
                        None,
                    )
                    if compte_acompte is None:
                        raise ValidationError("Le compte des acomptes clients n'est pas configuré.")
                    acompte_base = convertir_centimes_base_decimal(montant_acompte, taux_paiement)
                    creance_soldee_base += acompte_base
                    lignes_ecriture.append(
                        {
                            "account": compte_acompte,
                            "account_code": compte_acompte.code,
                            "account_name": compte_acompte.name,
                            "description": f"Acompte client reçu — {client.name}",
                            "debit_cents": 0,
                            "credit_cents": acompte_base,
                            "currency": paiement.currency,
                            "foreign_amount_cents": montant_acompte,
                            "exchange_rate": taux_paiement,
                            "contact_id": str(client.id),
                            "contact_name": client.name,
                        }
                    )

                ecart_change = tresorerie_base - creance_soldee_base
                if ecart_change:
                    code_change = "4810" if ecart_change > 0 else "6810"
                    compte_change = CompteComptable.objects.filter(
                        entreprise=entreprise,
                        code=code_change,
                    ).first()
                    if compte_change is None:
                        raise ValidationError(
                            f"Le compte de change {code_change} est requis pour équilibrer cet encaissement."
                        )
                    lignes_ecriture.append(
                        {
                            "account": compte_change,
                            "account_code": compte_change.code,
                            "account_name": compte_change.name,
                            "description": f"{'Gain' if ecart_change > 0 else 'Perte'} de change — {paiement.number}",
                            "debit_cents": max(0, -ecart_change),
                            "credit_cents": max(0, ecart_change),
                            "currency": entreprise.primary_currency,
                        }
                    )

                try:
                    ecriture = EcritureComptable.comptabiliser_avec_lignes(
                        entreprise=entreprise,
                        entry_number=f"BQ-{paiement.number}",
                        date=paiement.date,
                        journal="BQ",
                        reference=paiement.number,
                        memo=f"Encaissement {paiement.number} — {client.name}",
                        source_type="encaissement",
                        source_id=str(paiement.id),
                        created_by=request.user.full_name or request.user.email,
                        lignes_data=lignes_ecriture,
                    )
                except DjangoValidationError as exc:
                    raise ValidationError(exc.messages) from exc

                paiement.allocations = allocations_normalisees
                paiement.is_deposit = montant_alloue == 0
                paiement.journal_entry_id = ecriture.id
                paiement.save(update_fields=["allocations", "is_deposit", "journal_entry_id"])
                tx_bq = TransactionBancaire.objects.create(
                    entreprise=entreprise,
                    bank_account=compte_bancaire,
                    date=paiement.date,
                    description=f"Encaissement {paiement.number} — {client.name}",
                    payee_name=client.name,
                    amount_cents=paiement.amount_cents,
                    currency=paiement.currency,
                    status=TransactionBancaire.Statut.CATEGORISEE,
                    matched_doc_id=allocations_normalisees[0]["documentId"] if allocations_normalisees else None,
                    matched_doc_type="facture" if allocations_normalisees else "",
                    category_account_id=compte_clients.id if allocations_normalisees else None,
                    journal_entry_id=ecriture.id,
                    reference=paiement.reference,
                )
                JournalAudit.enregistrer_scelle(
                    entreprise=entreprise,
                    user_id=str(request.user.id),
                    user_name=request.user.full_name or request.user.email,
                    user_role=request.membre_entreprise.role,
                    action=JournalAudit.Action.CREATION,
                    entity_type="Encaissement client",
                    entity_id=str(paiement.id),
                    entity_label=paiement.number,
                    after_summary=f"Encaissement comptabilisé par {ecriture.entry_number}",
                )
                inserer_projections_dans_snapshot(
                    entreprise.id,
                    ecriture=ecriture,
                    encaissement_dict=_projeter_encaissement_client(paiement),
                    bank_tx_dict=_projeter_transaction_bancaire(tx_bq),
                )
                for doc_maj in docs_maj:
                    inserer_projections_dans_snapshot(
                        entreprise.id,
                        sales_doc_dict=construire_projection_document_vente(doc_maj),
                    )
                reponse = self.get_serializer(paiement).data
        except DjangoValidationError as exc:
            return Response({"detail": exc.messages}, status=status.HTTP_400_BAD_REQUEST)
        return Response(reponse, status=status.HTTP_201_CREATED)


class OpportuniteCrmViewSet(BaseEntrepriseViewSet):
    queryset = OpportuniteCrm.objects.select_related("customer")
    serializer_class = OpportuniteCrmSerializer
    permission_classes = [PeutGererVentes]
    filterset_fields = ["stage", "customer", "currency"]
    search_fields = ["code", "title", "prospect_name", "customer__name"]

    @staticmethod
    def _normaliser_donnees(brut, entreprise):
        data = deepcopy(brut) if isinstance(brut, dict) else {}
        mapping = {
            "customerId": "customer",
            "prospectName": "prospect_name",
            "prospectEmail": "prospect_email",
            "prospectPhone": "prospect_phone",
            "estimatedAmountCents": "estimated_amount_cents",
            "probabilityPercent": "probability_percent",
            "expectedCloseDate": "expected_close_date",
            "convertedDocId": "converted_doc_id",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if not str(data.get("code") or "").strip():
            seq = OpportuniteCrm.objects.filter(entreprise=entreprise).count() + 1
            while OpportuniteCrm.objects.filter(entreprise=entreprise, code=f"OPP-{seq:03d}").exists():
                seq += 1
            data["code"] = f"OPP-{seq:03d}"
        if data.get("customer") == "":
            data["customer"] = None
        elif data.get("customer") and not parse_uuid(data.get("customer")):
            data["customer"] = DocumentVenteViewSet()._resoudre_client_legacy(data["customer"], entreprise)
        if "currency" in data and data["currency"]:
            data["currency"] = str(data["currency"]).strip().upper()[:3]
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        donnees = self._normaliser_donnees(request.data, entreprise)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        opp = serializer.save(entreprise=entreprise)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Opportunité CRM",
            entity_id=str(opp.id),
            entity_label=opp.title,
            after_summary=f"Étape : {opp.stage}",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(OpportuniteCrmSerializer(opp).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        donnees = self._normaliser_donnees(request.data, entreprise)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        opp = serializer.save()
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Opportunité CRM",
            entity_id=str(opp.id),
            entity_label=opp.title,
            after_summary=f"Étape : {opp.stage}",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(OpportuniteCrmSerializer(opp).data)

    @transaction.atomic
    def perform_destroy(self, instance):
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        synchroniser_entreprise_snapshot_depuis_sql(
            entreprise,
            supprimer_cles={"crmOpportunities": {id_suppr}},
        )

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def convertir_en_devis(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        opp = OpportuniteCrm.objects.select_for_update().get(pk=self.get_object().pk)
        client = opp.customer or Client.objects.filter(entreprise=entreprise).first()
        if not client:
            return Response({"detail": "Aucun client disponible pour créer le devis."}, status=status.HTTP_400_BAD_REQUEST)

        prefixe = entreprise.quote_prefix or "DEV"
        numero = generer_prochain_numero_document_vente(entreprise, prefixe=prefixe)
        taux_taxe = (
            TauxTaxe.objects.filter(entreprise=entreprise, id=client.default_tax_id, is_active=True).first()
            if client.default_tax_id
            else None
        )
        taux_pct = Decimal(str(taux_taxe.rate_percent)) if (taux_taxe and not taux_taxe.is_withholding) else Decimal("0")
        sous_total = int(opp.estimated_amount_cents or 0)
        taxe = arrondir_centimes((Decimal(sous_total) * taux_pct) / Decimal("100")) if taux_pct > 0 else 0
        total = sous_total + taxe

        devis = DocumentVente.objects.create(
            entreprise=entreprise,
            type=DocumentVente.TypeDocument.DEVIS,
            number=numero,
            customer=client,
            date=timezone.localdate(),
            due_date=opp.expected_close_date or timezone.localdate(),
            currency=opp.currency or client.currency,
            subtotal_cents=sous_total,
            tax_total_cents=taxe,
            total_cents=total,
            status=DocumentVente.Statut.ENVOYEE,
            notes=opp.notes or f"Devis issu de l'opportunité CRM : {opp.title}",
        )
        LigneDocumentVente.objects.create(
            document=devis,
            description=opp.title[:255],
            quantity=1,
            unit_price_cents=sous_total,
            tax_rate_id=taux_taxe.id if taux_taxe else None,
            subtotal_cents=sous_total,
            tax_cents=taxe,
            total_cents=total,
        )
        opp.converted_doc_id = devis.id
        if opp.stage in (OpportuniteCrm.Etape.PROSPECT, OpportuniteCrm.Etape.QUALIFICATION):
            opp.stage = OpportuniteCrm.Etape.OFFRE_ENVOYEE
        opp.save(update_fields=["converted_doc_id", "stage"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Devis CRM",
            entity_id=str(devis.id),
            entity_label=devis.number,
            after_summary=f"Converti depuis {opp.code}",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(DocumentVenteSerializer(devis).data, status=status.HTTP_201_CREATED)


class ContratClientViewSet(BaseEntrepriseViewSet):
    queryset = ContratClient.objects.select_related("customer")
    serializer_class = ContratClientSerializer
    permission_classes = [PeutGererVentes]
    filterset_fields = ["status", "billing_frequency", "customer"]
    search_fields = ["number", "title", "customer__name"]

    @staticmethod
    def _normaliser_donnees(brut, entreprise):
        data = deepcopy(brut) if isinstance(brut, dict) else {}
        mapping = {
            "customerId": "customer",
            "startDate": "start_date",
            "endDate": "end_date",
            "valueCents": "value_cents",
            "billingFrequency": "billing_frequency",
            "autoRenew": "auto_renew",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if not str(data.get("number") or "").strip():
            annee = timezone.localdate().year
            seq = ContratClient.objects.filter(entreprise=entreprise).count() + 1
            while ContratClient.objects.filter(entreprise=entreprise, number=f"CTR-{annee}-{seq:03d}").exists():
                seq += 1
            data["number"] = f"CTR-{annee}-{seq:03d}"
        if data.get("customer") and not parse_uuid(data.get("customer")):
            data["customer"] = DocumentVenteViewSet()._resoudre_client_legacy(data["customer"], entreprise)
        if "currency" in data and data["currency"]:
            data["currency"] = str(data["currency"]).strip().upper()[:3]
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        donnees = self._normaliser_donnees(request.data, entreprise)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        contrat = serializer.save(entreprise=entreprise)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.CREATION,
            entity_type="Contrat client",
            entity_id=str(contrat.id),
            entity_label=contrat.number,
            after_summary=contrat.title,
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(ContratClientSerializer(contrat).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        donnees = self._normaliser_donnees(request.data, entreprise)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        contrat = serializer.save()
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Contrat client",
            entity_id=str(contrat.id),
            entity_label=contrat.number,
            after_summary=contrat.title,
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(ContratClientSerializer(contrat).data)

    @transaction.atomic
    def perform_destroy(self, instance):
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        synchroniser_entreprise_snapshot_depuis_sql(
            entreprise,
            supprimer_cles={"crmContracts": {id_suppr}},
        )


class AvisClientViewSet(BaseEntrepriseViewSet):
    queryset = AvisClient.objects.select_related("customer")
    serializer_class = AvisClientSerializer
    permission_classes = [PeutGererVentes]
    filterset_fields = ["customer", "is_published", "source"]
    search_fields = ["customer_name", "comment"]

    @staticmethod
    def _normaliser_donnees(brut, entreprise):
        data = deepcopy(brut) if isinstance(brut, dict) else {}
        mapping = {
            "customerId": "customer",
            "customerName": "customer_name",
            "isPublished": "is_published",
        }
        for camel, snake in mapping.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        if data.get("customer") and not parse_uuid(data.get("customer")):
            data["customer"] = DocumentVenteViewSet()._resoudre_client_legacy(data["customer"], entreprise)
        if data.get("customer") and not str(data.get("customer_name") or "").strip():
            cli = Client.objects.filter(entreprise=entreprise, id=data["customer"]).first()
            if cli is not None:
                data["customer_name"] = cli.name
        return data

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        donnees = self._normaliser_donnees(request.data, entreprise)
        serializer = self.get_serializer(data=donnees)
        serializer.is_valid(raise_exception=True)
        avis = serializer.save(entreprise=entreprise)
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(AvisClientSerializer(avis).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        donnees = self._normaliser_donnees(request.data, entreprise)
        serializer = self.get_serializer(instance, data=donnees, partial=partial)
        serializer.is_valid(raise_exception=True)
        avis = serializer.save()
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(AvisClientSerializer(avis).data)

    @action(detail=True, methods=["post"], url_path="basculer-publication")
    @transaction.atomic
    def basculer_publication(self, request, pk=None):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        avis = AvisClient.objects.select_for_update().get(pk=self.get_object().pk)
        avis.is_published = not avis.is_published
        avis.save(update_fields=["is_published"])
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(AvisClientSerializer(avis).data)

    @transaction.atomic
    def perform_destroy(self, instance):
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        synchroniser_entreprise_snapshot_depuis_sql(
            entreprise,
            supprimer_cles={"customerReviews": {id_suppr}},
        )
