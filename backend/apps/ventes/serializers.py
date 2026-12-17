from decimal import Decimal
import uuid
from django.db import IntegrityError, transaction
from rest_framework import serializers

from apps.banque.models import CompteBancaire
from apps.comptabilite.models import CompteComptable
from apps.noyau.models import CentreCout, Entrepot, Etablissement, TauxTaxe
from apps.noyau.validators import (
    obtenir_entreprise_contexte,
    valider_appartenance_entreprise,
    valider_uuid_appartenance,
)
from apps.noyau.validations_documents import (
    valider_date_document_hors_periode_verrouillee,
    valider_totaux_document,
)
from apps.paie_projets.models import Projet
from .models import (
    AvisClient,
    Client,
    CodeBarreProduit,
    ContratClient,
    DocumentVente,
    EncaissementClient,
    LigneDocumentVente,
    MouvementStock,
    OpportuniteCrm,
    Produit,
    SessionCaisse,
)
from .services_codes_barres import (
    ErreurCodeBarre,
    PREFIXE_EAN13_INTERNE,
    SOURCES_CODE_BARRE,
    TYPES_CODE_BARRE,
    normaliser_code_barre,
    synchroniser_code_principal_produit,
    valider_et_normaliser_code_barre,
    variantes_recherche_code_barre,
    verifier_doublon_code_barre,
    verifier_non_float,
)
from .services_stock import valider_et_nettoyer_image_url


class ClientSerializer(serializers.ModelSerializer):
    class Meta:
        model = Client
        fields = "__all__"
        read_only_fields = ["entreprise"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        valider_uuid_appartenance(TauxTaxe, attrs.get("default_tax_id"), entreprise, "default_tax_id", "La taxe par défaut")
        if attrs.get("credit_limit_cents") is not None and int(attrs["credit_limit_cents"]) < 0:
            raise serializers.ValidationError({"credit_limit_cents": "Le plafond de crédit ne peut pas être négatif."})
        if attrs.get("loyalty_points") is not None and int(attrs["loyalty_points"]) < 0:
            raise serializers.ValidationError({"loyalty_points": "Les points de fidélité ne peuvent pas être négatifs."})
        if "segment" in attrs and attrs["segment"] not in Client.Segment.values:
            raise serializers.ValidationError({"segment": "Segment client invalide (RETAIL, B2B ou VIP)."})
        return attrs


class CodeBarreProduitSerializer(serializers.ModelSerializer):
    class Meta:
        model = CodeBarreProduit
        fields = ["id", "produit", "code", "type", "source", "principal", "created_at"]
        read_only_fields = ["id", "produit", "created_at"]


class ProduitSerializer(serializers.ModelSerializer):
    codes_barres = CodeBarreProduitSerializer(many=True, read_only=True)
    barcode_type = serializers.ChoiceField(
        choices=[(t, t) for t in TYPES_CODE_BARRE],
        required=False,
        allow_blank=True,
        allow_null=True,
        write_only=True,
    )
    barcode_source = serializers.ChoiceField(
        choices=[(s, s) for s in SOURCES_CODE_BARRE],
        required=False,
        allow_blank=True,
        allow_null=True,
        write_only=True,
    )
    barcode_list = serializers.ListField(
        child=serializers.DictField(),
        required=False,
        write_only=True,
    )

    class Meta:
        model = Produit
        fields = "__all__"
        read_only_fields = ["entreprise"]

    def _verifier_float_initial_barcode(self):
        initial = getattr(self, "initial_data", None)
        if isinstance(initial, dict) and "barcode" in initial:
            raw = initial.get("barcode")
            if raw not in (None, ""):
                try:
                    verifier_non_float(raw)
                except ErreurCodeBarre as exc:
                    raise serializers.ValidationError({"barcode": str(exc)}) from exc

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        valider_uuid_appartenance(TauxTaxe, attrs.get("tax_rate_id"), entreprise, "tax_rate_id", "Le taux de taxe")
        valider_uuid_appartenance(CompteComptable, attrs.get("sales_account_id"), entreprise, "sales_account_id", "Le compte de ventes")
        valider_uuid_appartenance(CompteComptable, attrs.get("cogs_account_id"), entreprise, "cogs_account_id", "Le compte de coût des ventes")
        valider_uuid_appartenance(CompteComptable, attrs.get("inventory_account_id"), entreprise, "inventory_account_id", "Le compte de stock")
        for champ in ("sale_price_cents", "purchase_cost_cents"):
            if attrs.get(champ, 0) < 0:
                raise serializers.ValidationError({champ: "Les montants ne peuvent pas être négatifs."})
        if attrs.get("reserved_qty") is not None and Decimal(str(attrs["reserved_qty"])) < 0:
            raise serializers.ValidationError({"reserved_qty": "La quantité réservée ne peut pas être négative."})
        if "image_url" in attrs:
            attrs["image_url"] = valider_et_nettoyer_image_url(attrs.get("image_url"), lever_erreur=True)

        self._verifier_float_initial_barcode()

        exclure_id = self.instance.id if self.instance is not None else None
        barcode_type = (attrs.get("barcode_type") or "").strip() or None
        barcode_source = (attrs.get("barcode_source") or "").strip() or None
        variantes_principal: set[str] = set()

        if "barcode" in attrs:
            raw_cb = attrs.get("barcode")
            if raw_cb in (None, ""):
                attrs["barcode"] = ""
            else:
                try:
                    norm_preview = normaliser_code_barre(raw_cb, barcode_type)
                    source_eff = barcode_source or (
                        "GENERE"
                        if len(norm_preview) == 13 and norm_preview.startswith(PREFIXE_EAN13_INTERNE)
                        else "FABRICANT"
                    )
                    res = valider_et_normaliser_code_barre(raw_cb, type_demande=barcode_type, source=source_eff)
                except ErreurCodeBarre as exc:
                    raise serializers.ValidationError({"barcode": str(exc)}) from exc

                conflit = verifier_doublon_code_barre(entreprise, res.code, exclure_produit_id=exclure_id)
                if conflit is not None:
                    autre_prod, _ = conflit
                    raise serializers.ValidationError(
                        {
                            "barcode": (
                                f"Ce code-barres ({res.code}) est déjà attribué au produit "
                                f"« {autre_prod.name} » ({autre_prod.sku})."
                            )
                        }
                    )
                attrs["barcode"] = res.code
                attrs["_barcode_res"] = res
                variantes_principal.update(variantes_recherche_code_barre(res.code))

        if "barcode_list" in attrs:
            liste_validee = []
            vus_liste: set[str] = set(variantes_principal)
            for idx, item in enumerate(attrs.get("barcode_list") or []):
                raw_val = item.get("code")
                if raw_val in (None, ""):
                    continue
                try:
                    verifier_non_float(raw_val)
                    t_item = (str(item.get("type") or "").strip() or None)
                    norm_i = normaliser_code_barre(raw_val, t_item)
                    s_item = (
                        str(item.get("source") or "").strip()
                        or (
                            "GENERE"
                            if len(norm_i) == 13 and norm_i.startswith(PREFIXE_EAN13_INTERNE)
                            else "FABRICANT"
                        )
                    )
                    res_i = valider_et_normaliser_code_barre(raw_val, type_demande=t_item, source=s_item)
                except ErreurCodeBarre as exc:
                    raise serializers.ValidationError(
                        {"barcode_list": f"Code-barres secondaire #{idx + 1} invalide : {exc}"}
                    ) from exc

                vars_i = variantes_recherche_code_barre(res_i.code)
                if any(v in vus_liste for v in vars_i):
                    raise serializers.ValidationError(
                        {"barcode_list": f"Le code-barres « {res_i.code} » est saisi en double sur ce produit."}
                    )
                conflit_i = verifier_doublon_code_barre(entreprise, res_i.code, exclure_produit_id=exclure_id)
                if conflit_i is not None:
                    autre_prod, _ = conflit_i
                    raise serializers.ValidationError(
                        {
                            "barcode_list": (
                                f"Le code-barres « {res_i.code} » est déjà attribué au produit "
                                f"« {autre_prod.name} » ({autre_prod.sku})."
                            )
                        }
                    )
                vus_liste.update(vars_i)
                liste_validee.append(
                    {
                        "code": res_i.code,
                        "type": res_i.type_code,
                        "source": res_i.source,
                        "principal": bool(item.get("principal", False)),
                    }
                )
            attrs["_barcode_list_validee"] = liste_validee

        if "variants" in attrs:
            brutes_vars = attrs.get("variants")
            if brutes_vars is None:
                brutes_vars = []
            if not isinstance(brutes_vars, list):
                raise serializers.ValidationError({"variants": "Le format des variantes est invalide."})
            vars_validees: list[dict] = []
            skus_vus: set[str] = set()
            codes_vars_vus: set[str] = set(variantes_principal)
            if "_barcode_list_validee" in attrs:
                for b_item in attrs["_barcode_list_validee"]:
                    codes_vars_vus.update(variantes_recherche_code_barre(b_item["code"]))

            for idx, v_raw in enumerate(brutes_vars):
                if not isinstance(v_raw, dict):
                    raise serializers.ValidationError({"variants": f"Variante #{idx + 1} invalide."})
                label_v = str(v_raw.get("label") or "").strip()[:120]
                if not label_v:
                    raise serializers.ValidationError({"variants": f"Le libellé de la variante #{idx + 1} est obligatoire."})
                sku_v = str(v_raw.get("sku") or "").strip()[:48]
                if not sku_v:
                    sku_base = str(attrs.get("sku") or (self.instance.sku if self.instance else "ART")).strip()[:36]
                    sku_v = f"{sku_base}-V{idx + 1}"
                if sku_v.lower() in skus_vus:
                    raise serializers.ValidationError({"variants": f"Le SKU de variante « {sku_v} » est saisi en double."})
                skus_vus.add(sku_v.lower())

                id_v = str(v_raw.get("id") or "").strip()[:64] or f"var_{uuid.uuid4().hex[:10]}"
                sale_p_raw = v_raw.get("salePriceCents")
                sale_p_v = None
                if sale_p_raw not in (None, ""):
                    try:
                        sale_p_v = int(sale_p_raw)
                    except (TypeError, ValueError):
                        raise serializers.ValidationError({"variants": f"Prix de vente invalide pour la variante « {label_v} »."})
                    if sale_p_v < 0:
                        raise serializers.ValidationError({"variants": f"Le prix de vente de « {label_v} » ne peut pas être négatif."})

                cost_p_raw = v_raw.get("purchaseCostCents")
                cost_p_v = None
                if cost_p_raw not in (None, ""):
                    try:
                        cost_p_v = int(cost_p_raw)
                    except (TypeError, ValueError):
                        raise serializers.ValidationError({"variants": f"Coût d'achat invalide pour la variante « {label_v} »."})
                    if cost_p_v < 0:
                        raise serializers.ValidationError({"variants": f"Le coût d'achat de « {label_v} » ne peut pas être négatif."})

                try:
                    qte_v = float(Decimal(str(v_raw.get("stockQty") if v_raw.get("stockQty") not in (None, "") else 0)))
                except Exception:
                    raise serializers.ValidationError({"variants": f"Quantité en stock invalide pour « {label_v} »."})

                raw_cb_v = v_raw.get("barcode")
                cb_code_v = ""
                cb_type_v = str(v_raw.get("barcodeType") or "").strip() or None
                cb_source_v = str(v_raw.get("barcodeSource") or "").strip() or None
                if raw_cb_v not in (None, ""):
                    try:
                        verifier_non_float(raw_cb_v)
                        norm_v = normaliser_code_barre(raw_cb_v, cb_type_v)
                        s_v = cb_source_v or (
                            "GENERE"
                            if len(norm_v) == 13 and norm_v.startswith(PREFIXE_EAN13_INTERNE)
                            else "FABRICANT"
                        )
                        res_v = valider_et_normaliser_code_barre(raw_cb_v, type_demande=cb_type_v, source=s_v)
                    except ErreurCodeBarre as exc:
                        raise serializers.ValidationError(
                            {"variants": f"Code-barres de variante « {label_v} » invalide : {exc}"}
                        ) from exc
                    vars_cb_v = variantes_recherche_code_barre(res_v.code)
                    if any(vc in codes_vars_vus for vc in vars_cb_v):
                        raise serializers.ValidationError(
                            {"variants": f"Le code-barres « {res_v.code} » de la variante « {label_v} » est en double sur ce produit."}
                        )
                    conflit_v = verifier_doublon_code_barre(entreprise, res_v.code, exclure_produit_id=exclure_id)
                    if conflit_v is not None:
                        autre_prod, _ = conflit_v
                        raise serializers.ValidationError(
                            {
                                "variants": (
                                    f"Le code-barres « {res_v.code} » (variante « {label_v} ») est déjà attribué au produit "
                                    f"« {autre_prod.name} » ({autre_prod.sku})."
                                )
                            }
                        )
                    codes_vars_vus.update(vars_cb_v)
                    cb_code_v = res_v.code
                    cb_type_v = res_v.type_code
                    cb_source_v = res_v.source

                attrs_v = {}
                if isinstance(v_raw.get("attributes"), dict):
                    for ak, av in v_raw["attributes"].items():
                        k_clean = str(ak or "").strip()[:40]
                        v_clean = str(av or "").strip()[:80]
                        if k_clean and v_clean:
                            attrs_v[k_clean] = v_clean

                var_obj = {
                    "id": id_v,
                    "sku": sku_v,
                    "label": label_v,
                    "stockQty": qte_v,
                    "isActive": bool(v_raw.get("isActive", True)),
                }
                if attrs_v:
                    var_obj["attributes"] = attrs_v
                if cb_code_v:
                    var_obj["barcode"] = cb_code_v
                    var_obj["barcodeType"] = cb_type_v or "EAN13"
                    var_obj["barcodeSource"] = cb_source_v or "FABRICANT"
                if sale_p_v is not None:
                    var_obj["salePriceCents"] = sale_p_v
                if cost_p_v is not None:
                    var_obj["purchaseCostCents"] = cost_p_v
                vars_validees.append(var_obj)

            attrs["variants"] = vars_validees
            track_eff = attrs.get("track_inventory", self.instance.track_inventory if self.instance else True)
            if vars_validees and track_eff:
                somme_stock = sum(Decimal(str(v["stockQty"])) for v in vars_validees)
                attrs["stock_qty"] = somme_stock

        return attrs

    def _appliquer_codes_secondaires(self, produit: Produit, liste_validee: list[dict] | None):
        if liste_validee is None:
            return
        codes_secondaires_demandes = {item["code"] for item in liste_validee}
        CodeBarreProduit.objects.filter(
            entreprise=produit.entreprise,
            produit=produit,
            principal=False,
        ).exclude(code__in=codes_secondaires_demandes).delete()

        for item in liste_validee:
            CodeBarreProduit.objects.update_or_create(
                entreprise=produit.entreprise,
                code=item["code"],
                defaults={
                    "produit": produit,
                    "type": item["type"],
                    "source": item["source"],
                    "principal": False,
                },
            )

    @transaction.atomic
    def create(self, validated_data):
        barcode_type = validated_data.pop("barcode_type", None) or None
        barcode_source = validated_data.pop("barcode_source", None) or None
        validated_data.pop("barcode_list", None)
        barcode_res = validated_data.pop("_barcode_res", None)
        liste_validee = validated_data.pop("_barcode_list_validee", None)
        try:
            produit = Produit.objects.create(**validated_data)
            if produit.barcode:
                synchroniser_code_principal_produit(
                    produit,
                    produit.barcode,
                    type_demande=(barcode_res.type_code if barcode_res else barcode_type),
                    source=(barcode_res.source if barcode_res else barcode_source),
                )
            self._appliquer_codes_secondaires(produit, liste_validee)
        except ErreurCodeBarre as exc:
            raise serializers.ValidationError({"barcode": str(exc)}) from exc
        except IntegrityError as exc:
            msg = str(exc).lower()
            if "codebarre" in msg or "barcode" in msg or "code" in msg:
                raise serializers.ValidationError(
                    {"barcode": "Ce code-barres est déjà utilisé par un autre produit dans votre entreprise."}
                ) from exc
            raise
        return produit

    @transaction.atomic
    def update(self, instance, validated_data):
        barcode_fourni = "barcode" in validated_data
        barcode_type = validated_data.pop("barcode_type", None) or None
        barcode_source = validated_data.pop("barcode_source", None) or None
        validated_data.pop("barcode_list", None)
        barcode_res = validated_data.pop("_barcode_res", None)
        liste_validee = validated_data.pop("_barcode_list_validee", None)
        nouveau_code = validated_data.get("barcode", instance.barcode)

        try:
            for attr, valeur in validated_data.items():
                setattr(instance, attr, valeur)
            instance.save()
            if barcode_fourni:
                synchroniser_code_principal_produit(
                    instance,
                    nouveau_code,
                    type_demande=(barcode_res.type_code if barcode_res else barcode_type),
                    source=(barcode_res.source if barcode_res else barcode_source),
                )
            self._appliquer_codes_secondaires(instance, liste_validee)
        except ErreurCodeBarre as exc:
            raise serializers.ValidationError({"barcode": str(exc)}) from exc
        except IntegrityError as exc:
            msg = str(exc).lower()
            if "codebarre" in msg or "barcode" in msg or "code" in msg:
                raise serializers.ValidationError(
                    {"barcode": "Ce code-barres est déjà utilisé par un autre produit dans votre entreprise."}
                ) from exc
            raise
        return instance



class MouvementStockSerializer(serializers.ModelSerializer):
    class Meta:
        model = MouvementStock
        fields = "__all__"
        read_only_fields = ["entreprise", "journal_entry_id"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        valider_appartenance_entreprise(attrs.get("product"), entreprise, "product", "Le produit")
        valider_uuid_appartenance(Entrepot, attrs.get("warehouse_id"), entreprise, "warehouse_id", "L'entrepôt")
        return attrs


class LigneDocumentVenteSerializer(serializers.ModelSerializer):
    class Meta:
        model = LigneDocumentVente
        fields = [
            "id",
            "product",
            "description",
            "quantity",
            "unit_price_cents",
            "discount_percent",
            "tax_rate_id",
            "account_id",
            "cost_center_id",
            "location_id",
            "project_id",
            "billable_customer_id",
            "subtotal_cents",
            "tax_cents",
            "total_cents",
        ]

    def validate(self, attrs: dict) -> dict:
        if attrs.get("quantity", Decimal("1")) <= 0:
            raise serializers.ValidationError({"quantity": "La quantité doit être strictement positive."})
        if attrs.get("unit_price_cents", 0) < 0:
            raise serializers.ValidationError({"unit_price_cents": "Le prix unitaire ne peut pas être négatif."})
        remise = attrs.get("discount_percent", Decimal("0"))
        if remise < 0 or remise > 100:
            raise serializers.ValidationError({"discount_percent": "La remise doit être comprise entre 0 et 100 %."})
        for champ in ("subtotal_cents", "tax_cents", "total_cents"):
            if attrs.get(champ, 0) < 0:
                raise serializers.ValidationError({champ: "Les montants de ligne ne peuvent pas être négatifs."})
        return attrs


class DocumentVenteSerializer(serializers.ModelSerializer):
    lines = LigneDocumentVenteSerializer(many=True)

    class Meta:
        model = DocumentVente
        fields = "__all__"
        read_only_fields = ["entreprise", "paid_cents", "journal_entry_id", "converted_from_id", "share_token", "created_at"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        customer = attrs.get("customer", getattr(self.instance, "customer", None))
        valider_appartenance_entreprise(customer, entreprise, "customer", "Le client")
        valider_uuid_appartenance(Etablissement, attrs.get("location_id"), entreprise, "location_id", "L'établissement")
        valider_uuid_appartenance(CentreCout, attrs.get("cost_center_id"), entreprise, "cost_center_id", "Le centre de coût")

        if self.instance is not None and (
            self.instance.status != DocumentVente.Statut.BROUILLON
            or self.instance.journal_entry_id is not None
        ):
            raise serializers.ValidationError(
                "Seul un brouillon peut être modifié directement ; les pièces envoyées ou comptabilisées sont verrouillées."
            )

        statut_actuel = getattr(self.instance, "status", DocumentVente.Statut.BROUILLON)
        if self.instance is not None and "status" in self.initial_data and self.initial_data["status"] != statut_actuel:
            raise serializers.ValidationError(
                {"status": "Le statut doit être modifié par l'action métier correspondante."}
            )
        if "paid_cents" in self.initial_data and int(self.initial_data.get("paid_cents") or 0) != 0:
            raise serializers.ValidationError({"paid_cents": "Le montant payé est géré exclusivement par les encaissements."})
        if "journal_entry_id" in self.initial_data and self.initial_data.get("journal_entry_id") not in (None, ""):
            raise serializers.ValidationError({"journal_entry_id": "La référence d'écriture comptable est gérée par le serveur."})

        if attrs.get("exchange_rate", Decimal("1")) <= 0:
            raise serializers.ValidationError({"exchange_rate": "Le taux de change doit être strictement positif."})
        valider_date_document_hors_periode_verrouillee(
            entreprise,
            attrs.get("date", getattr(self.instance, "date", None)),
        )
        for champ in ("shipping_cents", "deposit_applied_cents", "subtotal_cents", "discount_total_cents", "tax_total_cents", "withholding_cents", "total_cents"):
            if attrs.get(champ, 0) < 0:
                raise serializers.ValidationError({champ: "Les montants ne peuvent pas être négatifs."})

        for ligne in attrs.get("lines") or []:
            valider_appartenance_entreprise(ligne.get("product"), entreprise, "product", "Le produit")
            valider_uuid_appartenance(TauxTaxe, ligne.get("tax_rate_id"), entreprise, "tax_rate_id", "Le taux de taxe")
            valider_uuid_appartenance(CompteComptable, ligne.get("account_id"), entreprise, "account_id", "Le compte comptable")
            valider_uuid_appartenance(CentreCout, ligne.get("cost_center_id"), entreprise, "cost_center_id", "Le centre de coût")
            valider_uuid_appartenance(Etablissement, ligne.get("location_id"), entreprise, "location_id", "L'établissement")
            valider_uuid_appartenance(Projet, ligne.get("project_id"), entreprise, "project_id", "Le projet")
            valider_uuid_appartenance(Client, ligne.get("billable_customer_id"), entreprise, "billable_customer_id", "Le client")

        lignes = attrs.get("lines")
        if lignes is None and self.instance is not None:
            lignes = list(
                self.instance.lines.values(
                    "quantity",
                    "unit_price_cents",
                    "discount_percent",
                    "tax_rate_id",
                    "subtotal_cents",
                    "tax_cents",
                    "total_cents",
                )
            )
        lignes = lignes or []
        tax_ids = [ligne.get("tax_rate_id") for ligne in lignes if ligne.get("tax_rate_id")]
        taux_taxes = {
            str(taux.id): taux
            for taux in TauxTaxe.objects.filter(entreprise=entreprise, id__in=tax_ids)
        }
        valider_totaux_document(
            lignes,
            taux_taxes,
            sous_total_document=attrs.get("subtotal_cents", getattr(self.instance, "subtotal_cents", 0)),
            total_taxes_document=attrs.get("tax_total_cents", getattr(self.instance, "tax_total_cents", 0)),
            retenues_document=attrs.get("withholding_cents", getattr(self.instance, "withholding_cents", 0)),
            total_document=attrs.get("total_cents", getattr(self.instance, "total_cents", 0)),
            remise_document=attrs.get("discount_total_cents", getattr(self.instance, "discount_total_cents", 0)),
            frais_livraison=attrs.get("shipping_cents", getattr(self.instance, "shipping_cents", 0)),
        )

        return attrs

    @transaction.atomic
    def create(self, validated_data):
        lignes_data = validated_data.pop("lines", [])
        doc = DocumentVente.objects.create(**validated_data)
        for ligne in lignes_data:
            LigneDocumentVente.objects.create(document=doc, **ligne)
        return doc

    @transaction.atomic
    def update(self, instance, validated_data):
        lignes_data = validated_data.pop("lines", None)
        for attr, valeur in validated_data.items():
            setattr(instance, attr, valeur)
        instance.save()
        if lignes_data is not None:
            instance.lines.all().delete()
            for ligne in lignes_data:
                LigneDocumentVente.objects.create(document=instance, **ligne)
        return instance


class EncaissementClientSerializer(serializers.ModelSerializer):
    class Meta:
        model = EncaissementClient
        fields = "__all__"
        read_only_fields = ["entreprise", "journal_entry_id"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        customer = attrs.get("customer")
        valider_appartenance_entreprise(customer, entreprise, "customer", "Le client")
        valider_uuid_appartenance(CompteBancaire, attrs.get("bank_account_id"), entreprise, "bank_account_id", "Le compte bancaire")
        if int(attrs.get("amount_cents") or 0) <= 0:
            raise serializers.ValidationError({"amount_cents": "Le montant encaissé doit être strictement positif."})
        if attrs.get("exchange_rate", Decimal("1")) <= 0:
            raise serializers.ValidationError({"exchange_rate": "Le taux de change doit être strictement positif."})
        allocs = attrs.get("allocations") or []
        if isinstance(allocs, list):
            for item in allocs:
                if not isinstance(item, dict):
                    raise serializers.ValidationError({"allocations": "Format d'imputation invalide."})
                raw_id = item.get("documentId") or item.get("document_id")
                if raw_id:
                    try:
                        doc_uuid = uuid.UUID(str(raw_id))
                    except (ValueError, TypeError) as exc:
                        raise serializers.ValidationError({"allocations": "Identifiant de document invalide."}) from exc
                    doc = DocumentVente.objects.filter(entreprise=entreprise, id=doc_uuid).first()
                    if doc is None or (customer and doc.customer_id != customer.id):
                        raise serializers.ValidationError({"allocations": "Document de vente introuvable dans l'entreprise active ou client incohérent."})
        return attrs


class OpportuniteCrmSerializer(serializers.ModelSerializer):
    class Meta:
        model = OpportuniteCrm
        fields = "__all__"
        read_only_fields = ["entreprise", "converted_doc_id", "created_at"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        valider_appartenance_entreprise(attrs.get("customer"), entreprise, "customer", "Le client")
        if attrs.get("estimated_amount_cents", 0) < 0:
            raise serializers.ValidationError({"estimated_amount_cents": "Le montant estimé ne peut pas être négatif."})
        return attrs


class ContratClientSerializer(serializers.ModelSerializer):
    class Meta:
        model = ContratClient
        fields = "__all__"
        read_only_fields = ["entreprise", "created_at"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        valider_appartenance_entreprise(attrs.get("customer"), entreprise, "customer", "Le client")
        return attrs


class SessionCaisseSerializer(serializers.ModelSerializer):
    class Meta:
        model = SessionCaisse
        fields = "__all__"
        read_only_fields = [
            "entreprise",
            "status",
            "closed_at",
            "expected_cash_cents",
            "counted_cash_cents",
            "variance_cents",
            "cash_sales_cents",
            "other_sales_cents",
            "refunds_cash_cents",
            "tickets_count",
            "variance_journal_entry_id",
            "created_at",
        ]



class AvisClientSerializer(serializers.ModelSerializer):
    class Meta:
        model = AvisClient
        fields = "__all__"
        read_only_fields = ["entreprise", "created_at"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        valider_appartenance_entreprise(attrs.get("customer"), entreprise, "customer", "Le client")
        return attrs
