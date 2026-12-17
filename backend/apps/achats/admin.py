"""Interface Django Admin en lecture seule stricte (isolation comptable SaaS) pour les achats."""
from django.contrib import admin
from apps.noyau.admin_isolation import LectureSeuleTenantAdmin, LectureSeuleTenantInline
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


class LigneBonCommandeInline(LectureSeuleTenantInline):
    model = LigneBonCommande
    fields = ("description", "qty_ordered", "qty_received", "unit_cost_cents")


class LigneDocumentAchatInline(LectureSeuleTenantInline):
    model = LigneDocumentAchat
    fields = ("description", "quantity", "unit_price_cents", "discount_percent", "subtotal_cents", "tax_cents", "total_cents")


@admin.register(Fournisseur)
class FournisseurAdmin(LectureSeuleTenantAdmin):
    list_display = ("code", "name", "entreprise", "email", "phone", "city", "currency", "is_contractor", "is_active")
    list_filter = ("currency", "subject_to_withholding", "is_contractor", "is_active")
    search_fields = ("code", "name", "email", "nif", "entreprise__name")


@admin.register(BonCommandeAchat)
class BonCommandeAchatAdmin(LectureSeuleTenantAdmin):
    list_display = ("number", "entreprise", "vendor", "date", "expected_date", "total_cents", "currency", "status")
    list_filter = ("status", "currency")
    search_fields = ("number", "vendor__name", "entreprise__name")
    inlines = [LigneBonCommandeInline]


@admin.register(LigneBonCommande)
class LigneBonCommandeAdmin(LectureSeuleTenantAdmin):
    list_display = ("purchase_order", "description", "qty_ordered", "qty_received", "unit_cost_cents")
    search_fields = ("purchase_order__number", "description")


@admin.register(ReceptionMarchandise)
class ReceptionMarchandiseAdmin(LectureSeuleTenantAdmin):
    list_display = ("number", "entreprise", "purchase_order_number", "vendor", "date", "total_value_base_cents")
    search_fields = ("number", "purchase_order_number", "vendor__name", "entreprise__name")


@admin.register(DocumentAchat)
class DocumentAchatAdmin(LectureSeuleTenantAdmin):
    list_display = ("number", "type", "entreprise", "vendor", "date", "due_date", "total_cents", "paid_cents", "currency", "status")
    list_filter = ("type", "status", "currency", "is_recurring")
    search_fields = ("number", "vendor__name", "entreprise__name")
    inlines = [LigneDocumentAchatInline]


@admin.register(LigneDocumentAchat)
class LigneDocumentAchatAdmin(LectureSeuleTenantAdmin):
    list_display = ("document", "description", "quantity", "unit_price_cents", "total_cents")
    search_fields = ("document__number", "description")


@admin.register(PaiementFournisseur)
class PaiementFournisseurAdmin(LectureSeuleTenantAdmin):
    list_display = ("number", "entreprise", "vendor", "date", "method", "amount_cents", "currency")
    list_filter = ("method", "currency")
    search_fields = ("number", "vendor__name", "reference", "entreprise__name")


@admin.register(NoteFraisEmploye)
class NoteFraisEmployeAdmin(LectureSeuleTenantAdmin):
    list_display = ("number", "entreprise", "employee_name", "date", "description", "total_cents", "status")
    list_filter = ("status",)
    search_fields = ("number", "employee_name", "description", "entreprise__name")
