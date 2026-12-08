"""Interface Django Admin pour la comptabilité générale, les écritures SHA-256 et les immobilisations."""
from django.contrib import admin
from .models import (
    CalendrierEtalement,
    CommentaireComptable,
    CompteComptable,
    EcritureComptable,
    Immobilisation,
    LigneBudget,
    LigneEcriture,
    TacheRevisionComptable,
    VueRapportEnregistree,
)


class LigneEcritureInline(admin.TabularInline):
    model = LigneEcriture
    extra = 0
    fields = (
        "account",
        "account_code",
        "account_name",
        "description",
        "debit_cents",
        "credit_cents",
        "currency",
    )


@admin.register(CompteComptable)
class CompteComptableAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "entreprise", "nature", "type", "normal_balance", "currency", "is_active", "is_system")
    list_filter = ("nature", "normal_balance", "currency", "is_active", "is_system")
    search_fields = ("code", "name", "entreprise__name")
    ordering = ("entreprise", "code")


@admin.register(EcritureComptable)
class EcritureComptableAdmin(admin.ModelAdmin):
    list_display = ("entry_number", "date", "entreprise", "journal", "reference", "status", "chain_index", "created_by")
    list_filter = ("journal", "status", "source_type", "is_recurring")
    search_fields = ("entry_number", "reference", "memo", "created_by", "entreprise__name")
    readonly_fields = ("id", "chain_index", "previous_hash", "hash", "created_at")
    inlines = [LigneEcritureInline]


@admin.register(LigneEcriture)
class LigneEcritureAdmin(admin.ModelAdmin):
    list_display = ("ecriture", "account_code", "account_name", "debit_cents", "credit_cents", "currency")
    list_filter = ("currency",)
    search_fields = ("ecriture__entry_number", "account_code", "account_name", "description")


@admin.register(Immobilisation)
class ImmobilisationAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "entreprise", "category", "acquisition_date", "acquisition_cost_cents", "accumulated_dep_cents", "status")
    list_filter = ("status", "method", "category")
    search_fields = ("code", "name", "entreprise__name")


@admin.register(LigneBudget)
class LigneBudgetAdmin(admin.ModelAdmin):
    list_display = ("fiscal_year", "entreprise", "account", "cost_center_id", "project_id")
    list_filter = ("fiscal_year",)
    search_fields = ("account__code", "account__name", "entreprise__name")


@admin.register(CalendrierEtalement)
class CalendrierEtalementAdmin(admin.ModelAdmin):
    list_display = ("code", "label", "entreprise", "kind", "total_amount_cents", "start_date", "months_count", "status")
    list_filter = ("kind", "status")
    search_fields = ("code", "label", "source_doc_number", "entreprise__name")


@admin.register(TacheRevisionComptable)
class TacheRevisionComptableAdmin(admin.ModelAdmin):
    list_display = ("title", "entreprise", "category", "assigned_to", "due_date", "is_completed")
    list_filter = ("is_completed", "category")
    search_fields = ("title", "assigned_to", "entreprise__name")


@admin.register(CommentaireComptable)
class CommentaireComptableAdmin(admin.ModelAdmin):
    list_display = ("target_type", "target_label", "entreprise", "author_name", "is_resolved", "created_at")
    list_filter = ("is_resolved", "target_type")
    search_fields = ("target_label", "author_name", "message", "entreprise__name")


@admin.register(VueRapportEnregistree)
class VueRapportEnregistreeAdmin(admin.ModelAdmin):
    list_display = ("name", "entreprise", "report_tab", "start_date", "end_date", "compare_prior")
    list_filter = ("report_tab", "compare_prior")
    search_fields = ("name", "entreprise__name")
