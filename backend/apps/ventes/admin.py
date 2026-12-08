"""Interface Django Admin pour les ventes : clients, catalogue produits, stocks, factures et encaissements."""
from django.contrib import admin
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


class CodeBarreProduitInline(admin.TabularInline):
    model = CodeBarreProduit
    extra = 0
    fields = ("code", "type", "source", "principal", "created_at")
    readonly_fields = ("created_at",)


class LigneDocumentVenteInline(admin.TabularInline):
    model = LigneDocumentVente
    extra = 0
    fields = ("product", "description", "quantity", "unit_price_cents", "discount_percent", "subtotal_cents", "tax_cents", "total_cents")


@admin.register(Client)
class ClientAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "company_name", "entreprise", "email", "phone", "city", "currency", "is_active")
    list_filter = ("category", "currency", "is_active")
    search_fields = ("code", "name", "company_name", "email", "nif", "entreprise__name")


@admin.register(Produit)
class ProduitAdmin(admin.ModelAdmin):
    list_display = ("sku", "barcode", "name", "entreprise", "type", "category", "sale_price_cents", "stock_qty", "track_inventory", "is_active")
    list_filter = ("type", "track_inventory", "is_active")
    search_fields = ("sku", "barcode", "codes_barres__code", "name", "category", "entreprise__name")
    inlines = [CodeBarreProduitInline]


@admin.register(CodeBarreProduit)
class CodeBarreProduitAdmin(admin.ModelAdmin):
    list_display = ("code", "type", "source", "principal", "produit", "entreprise", "created_at")
    list_filter = ("type", "source", "principal")
    search_fields = ("code", "produit__sku", "produit__name", "entreprise__name")
    readonly_fields = ("id", "created_at", "updated_at")


@admin.register(CompteurCodeBarre)
class CompteurCodeBarreAdmin(admin.ModelAdmin):
    list_display = ("entreprise", "dernier_numero", "updated_at")
    search_fields = ("entreprise__name",)
    readonly_fields = ("id", "created_at", "updated_at")



@admin.register(MouvementStock)
class MouvementStockAdmin(admin.ModelAdmin):
    list_display = ("date", "entreprise", "product", "type", "qty", "unit_cost_cents", "total_cost_cents", "reference")
    list_filter = ("type",)
    search_fields = ("product__sku", "product__name", "reference", "reason", "entreprise__name")


@admin.register(DocumentVente)
class DocumentVenteAdmin(admin.ModelAdmin):
    list_display = ("number", "type", "entreprise", "customer", "date", "due_date", "total_cents", "paid_cents", "currency", "status")
    list_filter = ("type", "status", "currency", "template_style", "is_recurring")
    search_fields = ("number", "customer__name", "entreprise__name")
    readonly_fields = ("id", "share_token", "created_at")
    inlines = [LigneDocumentVenteInline]


@admin.register(LigneDocumentVente)
class LigneDocumentVenteAdmin(admin.ModelAdmin):
    list_display = ("document", "description", "quantity", "unit_price_cents", "total_cents")
    search_fields = ("document__number", "description")


@admin.register(EncaissementClient)
class EncaissementClientAdmin(admin.ModelAdmin):
    list_display = ("number", "entreprise", "customer", "date", "method", "amount_cents", "currency", "is_deposit")
    list_filter = ("method", "currency", "is_deposit")
    search_fields = ("number", "customer__name", "reference", "entreprise__name")


@admin.register(OpportuniteCrm)
class OpportuniteCrmAdmin(admin.ModelAdmin):
    list_display = ("code", "title", "entreprise", "prospect_name", "stage", "estimated_amount_cents", "probability_percent", "expected_close_date")
    list_filter = ("stage", "currency")
    search_fields = ("code", "title", "prospect_name", "entreprise__name")


@admin.register(ContratClient)
class ContratClientAdmin(admin.ModelAdmin):
    list_display = ("number", "title", "entreprise", "customer", "billing_frequency", "value_cents", "end_date", "status")
    list_filter = ("status", "billing_frequency", "auto_renew")
    search_fields = ("number", "title", "customer__name", "entreprise__name")


@admin.register(AvisClient)
class AvisClientAdmin(admin.ModelAdmin):
    list_display = ("customer_name", "entreprise", "rating", "source", "date", "is_published")
    list_filter = ("rating", "source", "is_published")
    search_fields = ("customer_name", "comment", "entreprise__name")
