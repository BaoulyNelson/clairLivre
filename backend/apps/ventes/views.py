"""Vues DRF ventes : clients, produits, stocks, facturation et conversion devis -> facture."""
from copy import deepcopy
from decimal import Decimal, InvalidOperation
import re
import uuid
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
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


class ClientViewSet(BaseEntrepriseViewSet):
    queryset = Client.objects.all()
    serializer_class = ClientSerializer
    permission_classes = [PeutGererVentes]
    search_fields = ["code", "name", "company_name", "email", "nif"]


class ProduitViewSet(BaseEntrepriseViewSet):
    queryset = Produit.objects.prefetch_related("codes_barres")
    serializer_class = ProduitSerializer
    permission_classes = [PeutGererProduits]
    roles_autorises = ROLES_GESTION_PRODUITS
    roles_lecture = ROLES_LECTURE_PRODUITS
    search_fields = ["sku", "barcode", "codes_barres__code", "name", "category"]

    def get_queryset(self):
        return super().get_queryset().distinct()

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
        try:
            res = generer_code_barre_interne(entreprise, produit=produit, principal=principal)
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
        """Retrouve un produit par son code-barres (UPC-A 12 ↔ EAN-13 0+12, ISBN-10 → ISBN-13)."""
        entreprise = request.membre_entreprise.entreprise
        code_brut = str(code or "").strip()
        if not code_brut:
            return Response(
                {"detail": "Veuillez fournir un code-barres à rechercher."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        produit = rechercher_produit_par_code_barre(entreprise, code_brut)
        if produit is None:
            return Response(
                {"detail": f"Aucun produit trouvé pour le code-barres « {code_brut} »."},
                status=status.HTTP_404_NOT_FOUND,
            )
        produit = Produit.objects.prefetch_related("codes_barres").get(pk=produit.pk)
        return Response(ProduitSerializer(produit).data, status=status.HTTP_200_OK)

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

        crees_serialises = []
        erreurs_finales = list(rapport["erreurs"])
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
                    erreurs_finales.append(
                        {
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
                    )

        if crees_serialises:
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
                after_summary=f"{len(crees_serialises)} produit(s) créé(s), {len(erreurs_finales)} erreur(s)",
                ip_address=extraire_ip_cliente(request),
                user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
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

        return Response(status=status.HTTP_204_NO_CONTENT)



class MouvementStockViewSet(BaseEntrepriseViewSet):
    queryset = MouvementStock.objects.select_related("product")
    serializer_class = MouvementStockSerializer
    permission_classes = [PeutGererVentes]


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
        name = str(produit_snapshot.get("name") or "").strip()[:180]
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
            if ligne_resolue.get("product") not in (None, ""):
                ligne_resolue["product"] = self._resoudre_produit_legacy(
                    ligne_resolue["product"],
                    entreprise,
                    produits_snapshot,
                    taux_snapshot,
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
        compte_clients = self._resoudre_compte_comptable(entreprise, ("1200", "P4-1200"))
        compte_ventes = self._resoudre_compte_comptable(entreprise, ("4100", "P4-4100"))
        compte_taxes = (
            self._resoudre_compte_comptable(entreprise, ("2410", "P4-2410"))
            if document.tax_total_cents
            else None
        )
        compte_retenues = (
            self._resoudre_compte_comptable(entreprise, ("1420", "P4-1420", "1410", "P4-1410"))
            if document.withholding_cents
            else None
        )
        compte_port = compte_ventes
        if document.shipping_cents:
            compte_port = (
                self._resoudre_compte_comptable(entreprise, ("4150", "P4-4150"))
                or compte_ventes
            )

        if not compte_clients or not compte_ventes:
            raise ValidationError("Comptes clients ou ventes non configurés pour la comptabilisation.")
        if document.tax_total_cents and not compte_taxes:
            raise ValidationError("Le compte de taxes collectées n'est pas configuré.")
        if document.withholding_cents and not compte_retenues:
            raise ValidationError("Le compte de retenues à la source n'est pas configuré.")
        if document.shipping_cents and not compte_port:
            raise ValidationError("Le compte de produits de ventes n'est pas configuré.")

        montant_client = document.total_cents - document.withholding_cents
        lines = [
            {
                "account": compte_clients,
                "account_code": compte_clients.code,
                "account_name": compte_clients.name,
                "description": f"Créance client {document.number}",
                "debit_cents": montant_client,
                "credit_cents": 0,
                "currency": document.currency,
                "foreign_amount_cents": montant_client,
                "exchange_rate": document.exchange_rate,
                "contact_id": str(document.customer_id),
                "contact_name": document.customer.name,
            },
            {
                "account": compte_ventes,
                "account_code": compte_ventes.code,
                "account_name": compte_ventes.name,
                "description": f"Produit des ventes {document.number}",
                "debit_cents": 0,
                "credit_cents": document.subtotal_cents,
                "currency": document.currency,
                "foreign_amount_cents": document.subtotal_cents,
                "exchange_rate": document.exchange_rate,
                "contact_id": str(document.customer_id),
                "contact_name": document.customer.name,
            },
        ]
        if document.withholding_cents:
            lines.append(
                {
                    "account": compte_retenues,
                    "account_code": compte_retenues.code,
                    "account_name": compte_retenues.name,
                    "description": f"Retenue à la source client {document.number}",
                    "debit_cents": document.withholding_cents,
                    "credit_cents": 0,
                    "currency": document.currency,
                    "foreign_amount_cents": document.withholding_cents,
                    "exchange_rate": document.exchange_rate,
                    "contact_id": str(document.customer_id),
                    "contact_name": document.customer.name,
                }
            )
        if document.tax_total_cents:
            lines.append(
                {
                    "account": compte_taxes,
                    "account_code": compte_taxes.code,
                    "account_name": compte_taxes.name,
                    "description": f"Taxe collectée {document.number}",
                    "debit_cents": 0,
                    "credit_cents": document.tax_total_cents,
                    "currency": document.currency,
                    "foreign_amount_cents": document.tax_total_cents,
                    "exchange_rate": document.exchange_rate,
                    "contact_id": str(document.customer_id),
                    "contact_name": document.customer.name,
                }
            )
        if document.shipping_cents:
            lines.append(
                {
                    "account": compte_port,
                    "account_code": compte_port.code,
                    "account_name": compte_port.name,
                    "description": f"Frais de livraison {document.number}",
                    "debit_cents": 0,
                    "credit_cents": document.shipping_cents,
                    "currency": document.currency,
                    "foreign_amount_cents": document.shipping_cents,
                    "exchange_rate": document.exchange_rate,
                    "contact_id": str(document.customer_id),
                    "contact_name": document.customer.name,
                }
            )

        try:
            entry = EcritureComptable.comptabiliser_avec_lignes(
                entreprise=entreprise,
                entry_number=f"VE-{document.number}",
                date=document.date,
                journal="VE",
                reference=document.number,
                memo=f"Facturation client {document.customer.name}",
                source_type="document_vente",
                source_id=str(document.id),
                created_by=request.user.full_name or request.user.email,
                lignes_data=lines,
            )
        except DjangoValidationError as exc:
            raise ValidationError(exc.messages) from exc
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

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def valider(self, request, pk=None):
        Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        document = DocumentVente.objects.select_for_update().get(pk=self.get_object().pk)
        if document.type != DocumentVente.TypeDocument.FACTURE:
            return Response(
                {"detail": "Seules les factures client peuvent être validées depuis cette action."},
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

    def perform_update(self, serializer):
        instance = self.get_object()
        if instance.status != DocumentVente.Statut.BROUILLON or instance.journal_entry_id is not None:
            raise ValidationError(
                "Une pièce validée ne peut pas être modifiée directement : "
                "utilisez une annulation, une extourne ou un avoir."
            )
        super().perform_update(serializer)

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

        facture = DocumentVente.objects.create(
            entreprise=entreprise,
            type=DocumentVente.TypeDocument.FACTURE,
            number=numero_facture,
            customer=source.customer,
            date=timezone.localdate(),
            due_date=timezone.localdate(),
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


class EncaissementClientViewSet(BaseEntrepriseViewSet):
    queryset = EncaissementClient.objects.select_related("customer")
    serializer_class = EncaissementClientSerializer
    permission_classes = [PeutGererVentes]
    filterset_fields = ["customer", "method", "currency"]

    def create(self, request, *args, **kwargs):
        try:
            with transaction.atomic():
                serializer = self.get_serializer(data=request.data)
                serializer.is_valid(raise_exception=True)
                paiement = serializer.save(entreprise=request.membre_entreprise.entreprise)
                entreprise = paiement.entreprise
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
                for allocation in allocations:
                    document_id = allocation.get("documentId") or allocation.get("document_id")
                    document = DocumentVente.objects.select_for_update().filter(
                        entreprise=entreprise,
                        id=document_id,
                    ).first()
                    if (
                        document is None
                        or document.customer_id != client.id
                        or document.type != DocumentVente.TypeDocument.FACTURE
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
                TransactionBancaire.objects.create(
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

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def convertir_en_devis(self, request, pk=None):
        Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        opp = OpportuniteCrm.objects.select_for_update().get(pk=self.get_object().pk)
        entreprise = opp.entreprise
        client = opp.customer or Client.objects.filter(entreprise=entreprise).first()
        if not client:
            return Response({"detail": "Aucun client disponible pour créer le devis."}, status=status.HTTP_400_BAD_REQUEST)

        prefixe = entreprise.quote_prefix or "DEV"
        numero = generer_prochain_numero_document_vente(entreprise, prefixe=prefixe)

        devis = DocumentVente.objects.create(
            entreprise=entreprise,
            type=DocumentVente.TypeDocument.DEVIS,
            number=numero,
            customer=client,
            date=timezone.localdate(),
            due_date=opp.expected_close_date or timezone.localdate(),
            currency=opp.currency or client.currency,
            subtotal_cents=opp.estimated_amount_cents,
            total_cents=opp.estimated_amount_cents,
            status=DocumentVente.Statut.ENVOYEE,
            notes=opp.notes or f"Devis issu de l'opportunité CRM : {opp.title}",
        )
        LigneDocumentVente.objects.create(
            document=devis,
            description=opp.title,
            quantity=1,
            unit_price_cents=opp.estimated_amount_cents,
            subtotal_cents=opp.estimated_amount_cents,
            total_cents=opp.estimated_amount_cents,
        )
        opp.converted_doc_id = devis.id
        if opp.stage in (OpportuniteCrm.Etape.PROSPECT, OpportuniteCrm.Etape.QUALIFICATION):
            opp.stage = OpportuniteCrm.Etape.OFFRE_ENVOYEE
        opp.save(update_fields=["converted_doc_id", "stage"])
        return Response(DocumentVenteSerializer(devis).data, status=status.HTTP_201_CREATED)


class ContratClientViewSet(BaseEntrepriseViewSet):
    queryset = ContratClient.objects.select_related("customer")
    serializer_class = ContratClientSerializer
    permission_classes = [PeutGererVentes]
    filterset_fields = ["status", "billing_frequency", "customer"]
    search_fields = ["number", "title", "customer__name"]


class AvisClientViewSet(BaseEntrepriseViewSet):
    queryset = AvisClient.objects.select_related("customer")
    serializer_class = AvisClientSerializer
    permission_classes = [PeutGererVentes]
    filterset_fields = ["customer", "is_published", "source"]
    search_fields = ["customer_name", "comment"]
