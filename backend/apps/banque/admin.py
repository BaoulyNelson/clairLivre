"""Interface Django Admin pour la trésorerie et la banque : comptes, transactions, règles, rapprochements et chèques."""
from django.contrib import admin
from .models import (
    ChequeEmis,
    CompteBancaire,
    RapprochementBancaire,
    RegleBancaire,
    TransactionBancaire,
)


@admin.register(CompteBancaire)
class CompteBancaireAdmin(admin.ModelAdmin):
    list_display = ("name", "bank_name", "entreprise", "type", "currency", "account_number_masked", "opening_balance_cents", "last_synced_at")
    list_filter = ("type", "currency", "is_simulated_connected")
    search_fields = ("name", "bank_name", "account_number_masked", "entreprise__name")


@admin.register(TransactionBancaire)
class TransactionBancaireAdmin(admin.ModelAdmin):
    list_display = ("date", "entreprise", "bank_account", "description", "payee_name", "amount_cents", "currency", "status")
    list_filter = ("status", "currency")
    search_fields = ("description", "payee_name", "reference", "bank_account__name", "entreprise__name")


@admin.register(RegleBancaire)
class RegleBancaireAdmin(admin.ModelAdmin):
    list_display = ("name", "entreprise", "priority", "direction", "match_field", "match_operator", "match_value", "auto_apply", "is_active")
    list_filter = ("direction", "match_field", "match_operator", "auto_apply", "is_active")
    search_fields = ("name", "match_value", "entreprise__name")


@admin.register(RapprochementBancaire)
class RapprochementBancaireAdmin(admin.ModelAdmin):
    list_display = ("bank_account", "entreprise", "statement_date", "opening_balance_cents", "statement_ending_balance_cents", "status", "closed_at")
    list_filter = ("status",)
    search_fields = ("bank_account__name", "closed_by", "entreprise__name")


@admin.register(ChequeEmis)
class ChequeEmisAdmin(admin.ModelAdmin):
    list_display = ("check_number", "entreprise", "bank_account", "date", "payee_name", "amount_cents", "status")
    list_filter = ("status",)
    search_fields = ("check_number", "payee_name", "memo", "entreprise__name")
