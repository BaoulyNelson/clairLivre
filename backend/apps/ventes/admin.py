"""Interface Django Admin en lecture seule stricte (isolation comptable SaaS) pour les ventes."""
from django.contrib import admin
from apps.noyau.admin_isolation import LectureSeuleTenantAdmin, LectureSeuleTenantInline
from .models import (
    AvisClient,
    CampagneInventaire,
    Client,
    CodeBarreProduit,
    CompteurCodeBarre,
    ConfigPasserelleFacturesEntreprise,
    ContratClient,
    DocumentVente,
    EncaissementClient,
    LigneDocumentVente,
    MouvementCaisse,
    MouvementStock,
    OpportuniteCrm,
    PaiementEnLigneFacture,
    Produit,
    Promotion,
    SessionCaisse,
    TransfertStock,
)


class CodeBarreProduitInline(LectureSeuleTenantInline):
    model = CodeBarreProduit
    fields = ("code", "type", "source", "principal", "created_at")


class LigneDocumentVenteInline(LectureSeuleTenantInline):
    model = LigneDocumentVente
    fields = ("product", "description", "quantity", "unit_price_cents", "discount_percent", "subtotal_cents", "tax_cents", "total_cents")


@admin.register(Client)
class ClientAdmin(LectureSeuleTenantAdmin):
    list_display = ("code", "name", "company_name", "entreprise", "email", "phone", "city", "currency", "is_active")
    list_filter = ("category", "currency", "is_active")
    search_fields = ("code", "name", "company_name", "email", "nif", "entreprise__name")


@admin.register(Produit)
class ProduitAdmin(LectureSeuleTenantAdmin):
    list_display = ("sku", "barcode", "name", "entreprise", "type", "category", "sale_price_cents", "stock_qty", "track_inventory", "is_active")
    list_filter = ("type", "track_inventory", "is_active")
    search_fields = ("sku", "barcode", "codes_barres__code", "name", "category", "entreprise__name")
    inlines = [CodeBarreProduitInline]


@admin.register(CodeBarreProduit)
class CodeBarreProduitAdmin(LectureSeuleTenantAdmin):
    list_display = ("code", "type", "source", "principal", "produit", "entreprise", "created_at")
    list_filter = ("type", "source", "principal")
    search_fields = ("code", "produit__sku", "produit__name", "entreprise__name")


@admin.register(CompteurCodeBarre)
class CompteurCodeBarreAdmin(LectureSeuleTenantAdmin):
    list_display = ("entreprise", "dernier_numero", "updated_at")
    search_fields = ("entreprise__name",)


@admin.register(MouvementStock)
class MouvementStockAdmin(LectureSeuleTenantAdmin):
    list_display = ("date", "entreprise", "product", "type", "qty", "unit_cost_cents", "total_cost_cents", "reference")
    list_filter = ("type",)
    search_fields = ("product__sku", "product__name", "reference", "reason", "entreprise__name")


@admin.register(DocumentVente)
class DocumentVenteAdmin(LectureSeuleTenantAdmin):
    list_display = ("number", "type", "entreprise", "customer", "date", "due_date", "total_cents", "paid_cents", "currency", "status")
    list_filter = ("type", "status", "currency", "template_style", "is_recurring")
    search_fields = ("number", "customer__name", "entreprise__name")
    inlines = [LigneDocumentVenteInline]


@admin.register(LigneDocumentVente)
class LigneDocumentVenteAdmin(LectureSeuleTenantAdmin):
    list_display = ("document", "description", "quantity", "unit_price_cents", "total_cents")
    search_fields = ("document__number", "description")


@admin.register(EncaissementClient)
class EncaissementClientAdmin(LectureSeuleTenantAdmin):
    list_display = ("number", "entreprise", "customer", "date", "method", "amount_cents", "currency", "is_deposit")
    list_filter = ("method", "currency", "is_deposit")
    search_fields = ("number", "customer__name", "reference", "entreprise__name")


@admin.register(SessionCaisse)
class SessionCaisseAdmin(LectureSeuleTenantAdmin):
    list_display = ("cashier_name", "entreprise", "status", "opened_at", "closed_at", "opening_float_cents", "expected_cash_cents", "variance_cents", "tickets_count")
    list_filter = ("status",)
    search_fields = ("cashier_name", "entreprise__name")


@admin.register(MouvementCaisse)
class MouvementCaisseAdmin(LectureSeuleTenantAdmin):
    list_display = ("type", "entreprise", "session", "amount_cents", "currency", "reason", "cashier_name", "created_at")
    list_filter = ("type", "currency")
    search_fields = ("reason", "reference", "cashier_name", "entreprise__name")


@admin.register(Promotion)
class PromotionAdmin(LectureSeuleTenantAdmin):
    list_display = ("code", "name", "entreprise", "type", "value", "currency", "is_active")
    list_filter = ("type", "is_active", "currency")
    search_fields = ("code", "name", "entreprise__name")


@admin.register(TransfertStock)
class TransfertStockAdmin(LectureSeuleTenantAdmin):
    list_display = ("number", "date", "entreprise", "source_warehouse_id", "dest_warehouse_id", "status")
    list_filter = ("status",)
    search_fields = ("number", "notes", "entreprise__name")


@admin.register(CampagneInventaire)
class CampagneInventaireAdmin(LectureSeuleTenantAdmin):
    list_display = ("number", "date", "entreprise", "warehouse_id", "status", "reconciled_at")
    list_filter = ("status",)
    search_fields = ("number", "notes", "entreprise__name")


@admin.register(OpportuniteCrm)
class OpportuniteCrmAdmin(LectureSeuleTenantAdmin):
    list_display = ("code", "title", "entreprise", "prospect_name", "stage", "estimated_amount_cents", "probability_percent", "expected_close_date")
    list_filter = ("stage", "currency")
    search_fields = ("code", "title", "prospect_name", "entreprise__name")


@admin.register(ContratClient)
class ContratClientAdmin(LectureSeuleTenantAdmin):
    list_display = ("number", "title", "entreprise", "customer", "billing_frequency", "value_cents", "end_date", "status")
    list_filter = ("status", "billing_frequency", "auto_renew")
    search_fields = ("number", "title", "customer__name", "entreprise__name")


@admin.register(AvisClient)
class AvisClientAdmin(LectureSeuleTenantAdmin):
    list_display = ("customer_name", "entreprise", "rating", "source", "date", "is_published")
    list_filter = ("rating", "source", "is_published")
    search_fields = ("customer_name", "comment", "entreprise__name")


@admin.register(ConfigPasserelleFacturesEntreprise)
class ConfigPasserelleFacturesEntrepriseAdmin(LectureSeuleTenantAdmin):
    list_display = ("entreprise", "stripe_enabled", "paypal_enabled", "paypal_env", "default_bank_account_id", "updated_at")
    list_filter = ("stripe_enabled", "paypal_enabled", "paypal_env")
    search_fields = ("entreprise__name",)
    exclude = (
        "stripe_secret_key_encrypted",
        "stripe_webhook_secret_encrypted",
        "paypal_client_secret_encrypted",
    )


@admin.register(PaiementEnLigneFacture)
class PaiementEnLigneFactureAdmin(LectureSeuleTenantAdmin):
    list_display = (
        "transaction_reference",
        "entreprise",
        "document",
        "customer",
        "amount_cents",
        "currency",
        "gateway_code",
        "status",
        "paid_at",
    )
    list_filter = ("status", "gateway_code", "payment_method", "currency")
    search_fields = ("transaction_reference", "provider_transaction_id", "document__number", "customer__name", "entreprise__name")
