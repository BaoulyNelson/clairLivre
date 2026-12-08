"""Interface Django Admin pour les achats : fournisseurs, commandes, réceptions, factures et notes de frais."""
from django.contrib import admin
from .models import (
    BonCommandeAchat,
    DocumentAchat,
    Fournisseur,
    LigneBonCommande,
    LigneDocumentAchat,
    NoteFraisEmploye,
    PaiementFournisseur,
    ReceptionMarchandise,
)


class LigneBonCommandeInline(admin.TabularInline):
    model = LigneBonCommande
    extra = 0
    fields = ("description", "qty_ordered", "qty_received", "unit_cost_cents")


class LigneDocumentAchatInline(admin.TabularInline):
    model = LigneDocumentAchat
    extra = 0
    fields = ("description", "quantity", "unit_price_cents", "discount_percent", "subtotal_cents", "tax_cents", "total_cents")


@admin.register(Fournisseur)
class FournisseurAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "entreprise", "email", "phone", "city", "currency", "is_contractor", "is_active")
    list_filter = ("currency", "subject_to_withholding", "is_contractor", "is_active")
    search_fields = ("code", "name", "email", "nif", "entreprise__name")


@admin.register(BonCommandeAchat)
class BonCommandeAchatAdmin(admin.ModelAdmin):
    list_display = ("number", "entreprise", "vendor", "date", "expected_date", "total_cents", "currency", "status")
    list_filter = ("status", "currency")
    search_fields = ("number", "vendor__name", "entreprise__name")
    inlines = [LigneBonCommandeInline]


@admin.register(LigneBonCommande)
class LigneBonCommandeAdmin(admin.ModelAdmin):
    list_display = ("purchase_order", "description", "qty_ordered", "qty_received", "unit_cost_cents")
    search_fields = ("purchase_order__number", "description")


@admin.register(ReceptionMarchandise)
class ReceptionMarchandiseAdmin(admin.ModelAdmin):
    list_display = ("number", "entreprise", "purchase_order_number", "vendor", "date", "total_value_base_cents")
    search_fields = ("number", "purchase_order_number", "vendor__name", "entreprise__name")


@admin.register(DocumentAchat)
class DocumentAchatAdmin(admin.ModelAdmin):
    list_display = ("number", "type", "entreprise", "vendor", "date", "due_date", "total_cents", "paid_cents", "currency", "status")
    list_filter = ("type", "status", "currency", "is_recurring")
    search_fields = ("number", "vendor__name", "entreprise__name")
    inlines = [LigneDocumentAchatInline]


@admin.register(LigneDocumentAchat)
class LigneDocumentAchatAdmin(admin.ModelAdmin):
    list_display = ("document", "description", "quantity", "unit_price_cents", "total_cents")
    search_fields = ("document__number", "description")


@admin.register(PaiementFournisseur)
class PaiementFournisseurAdmin(admin.ModelAdmin):
    list_display = ("number", "entreprise", "vendor", "date", "method", "amount_cents", "currency")
    list_filter = ("method", "currency")
    search_fields = ("number", "vendor__name", "reference", "entreprise__name")


@admin.register(NoteFraisEmploye)
class NoteFraisEmployeAdmin(admin.ModelAdmin):
    list_display = ("number", "entreprise", "employee_name", "date", "description", "total_cents", "status")
    list_filter = ("status",)
    search_fields = ("number", "employee_name", "description", "entreprise__name")
