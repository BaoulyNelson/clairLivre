"""Interface Django Admin pour la plateforme, les entreprises, la fiscalité, les forfaits et les abonnements."""
from django.contrib import admin
from .models import (
    AbonnementEntreprise,
    CentreCout,
    DeclarationTaxe,
    DemandeContact,
    Entrepot,
    Entreprise,
    EspaceSnapshot,
    Etablissement,
    HistoriqueAbonnement,
    IntegrationExterne,
    JournalAudit,
    NotificationLue,
    PaiementAbonnement,
    PeriodeFiscale,
    PieceJointe,
    PlanAbonnement,
    PlateformeConfig,
    RegleAutomatisation,
    TauxChange,
    TauxTaxe,
)


@admin.register(PlateformeConfig)
class PlateformeConfigAdmin(admin.ModelAdmin):
    list_display = ("platform_name", "default_currency", "allow_public_signup", "updated_at")


@admin.register(EspaceSnapshot)
class EspaceSnapshotAdmin(admin.ModelAdmin):
    list_display = ("id", "schema_version", "updated_at")
    readonly_fields = ("id", "updated_at")


@admin.register(DemandeContact)
class DemandeContactAdmin(admin.ModelAdmin):
    list_display = ("name", "email", "sector", "language", "status", "email_notified", "created_at")
    list_filter = ("status", "sector", "language", "email_notified")
    search_fields = ("name", "email", "message")
    readonly_fields = ("created_at", "source_ip", "email_notified")


@admin.register(PlanAbonnement)
class PlanAbonnementAdmin(admin.ModelAdmin):
    list_display = (
        "code",
        "name",
        "currency",
        "monthly_price_cents",
        "annual_price_cents",
        "trial_eligible",
        "trial_duration_days",
        "is_free",
        "is_active",
        "display_order",
    )
    list_filter = ("is_active", "is_free", "trial_eligible", "currency")
    ordering = ("display_order", "code")
    readonly_fields = ("updated_at",)


@admin.register(AbonnementEntreprise)
class AbonnementEntrepriseAdmin(admin.ModelAdmin):
    list_display = (
        "entreprise",
        "plan_code",
        "status",
        "modality",
        "billing_cycle",
        "unit_price_cents_snapshot",
        "trial_end_at",
        "current_period_end",
        "auto_renew",
    )
    list_filter = ("status", "modality", "billing_cycle", "plan_code")
    search_fields = ("entreprise__name", "plan_code", "plan_name_snapshot")
    readonly_fields = (
        "id",
        "plan_name_snapshot",
        "unit_price_cents_snapshot",
        "currency_snapshot",
        "trial_days_snapshot",
        "started_at",
        "updated_at",
    )


@admin.register(PaiementAbonnement)
class PaiementAbonnementAdmin(admin.ModelAdmin):
    list_display = (
        "transaction_reference",
        "entreprise",
        "plan_code",
        "billing_cycle",
        "amount_cents",
        "currency",
        "payment_method",
        "proof_reference",
        "status",
        "gateway_code",
        "paid_at",
        "created_at",
    )
    list_filter = ("status", "billing_cycle", "payment_method", "gateway_code", "currency")
    search_fields = ("transaction_reference", "proof_reference", "provider_transaction_id", "entreprise__name")
    readonly_fields = (
        "id",
        "entreprise",
        "abonnement",
        "transaction_reference",
        "idempotency_key",
        "amount_cents",
        "currency",
        "proof_submitted_at",
        "created_at",
        "updated_at",
    )


@admin.register(HistoriqueAbonnement)
class HistoriqueAbonnementAdmin(admin.ModelAdmin):
    list_display = (
        "created_at",
        "entreprise",
        "action",
        "previous_plan_code",
        "new_plan_code",
        "new_status",
        "amount_cents",
        "actor_name",
    )
    list_filter = ("action", "new_status", "new_plan_code")
    readonly_fields = [f.name for f in HistoriqueAbonnement._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(NotificationLue)
class NotificationLueAdmin(admin.ModelAdmin):
    list_display = ("utilisateur", "notification_key", "read_at")
    search_fields = ("utilisateur__email", "notification_key")
    readonly_fields = ("id", "utilisateur", "notification_key", "read_at")
    ordering = ("-read_at",)


@admin.register(Entreprise)
class EntrepriseAdmin(admin.ModelAdmin):
    list_display = ("name", "sector", "city", "primary_currency", "nif", "created_at")
    list_filter = ("sector", "primary_currency", "onboarding_completed")
    search_fields = ("name", "nif", "city", "email")


@admin.register(Etablissement)
class EtablissementAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "entreprise", "city", "is_default", "is_active")
    list_filter = ("is_default", "is_active")
    search_fields = ("code", "name", "city", "entreprise__name")


@admin.register(Entrepot)
class EntrepotAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "entreprise", "location", "city", "is_default", "is_active")
    list_filter = ("is_default", "is_active")
    search_fields = ("code", "name", "city", "entreprise__name")


@admin.register(CentreCout)
class CentreCoutAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "entreprise", "type", "is_active")
    list_filter = ("type", "is_active")
    search_fields = ("code", "name", "entreprise__name")


@admin.register(TauxChange)
class TauxChangeAdmin(admin.ModelAdmin):
    list_display = ("entreprise", "currency", "rate_to_base", "updated_at")
    list_filter = ("currency",)
    search_fields = ("entreprise__name",)


@admin.register(PeriodeFiscale)
class PeriodeFiscaleAdmin(admin.ModelAdmin):
    list_display = ("name", "entreprise", "start_date", "end_date", "is_locked", "locked_by")
    list_filter = ("is_locked",)
    search_fields = ("name", "entreprise__name")


@admin.register(TauxTaxe)
class TauxTaxeAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "entreprise", "rate_percent", "scope", "category", "is_withholding", "is_active")
    list_filter = ("scope", "category", "is_withholding", "is_active")
    search_fields = ("code", "name", "entreprise__name")


@admin.register(DeclarationTaxe)
class DeclarationTaxeAdmin(admin.ModelAdmin):
    list_display = ("period_label", "entreprise", "start_date", "end_date", "net_payable_cents", "status", "filed_at")
    list_filter = ("status",)
    search_fields = ("period_label", "entreprise__name")


@admin.register(JournalAudit)
class JournalAuditAdmin(admin.ModelAdmin):
    list_display = ("timestamp", "entreprise", "user_name", "action", "entity_type", "entity_label")
    list_filter = ("action",)
    search_fields = ("user_name", "entity_type", "entity_label", "entreprise__name")
    readonly_fields = [f.name for f in JournalAudit._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(PieceJointe)
class PieceJointeAdmin(admin.ModelAdmin):
    list_display = ("file_name", "entreprise", "fiscal_year", "uploaded_by", "linked_type", "linked_label", "size_bytes")
    list_filter = ("fiscal_year", "linked_type")
    search_fields = ("file_name", "linked_label", "extracted_vendor", "entreprise__name")


@admin.register(IntegrationExterne)
class IntegrationExterneAdmin(admin.ModelAdmin):
    list_display = ("name", "entreprise", "category", "status", "last_sync_at")
    list_filter = ("category", "status")
    search_fields = ("name", "entreprise__name")


@admin.register(RegleAutomatisation)
class RegleAutomatisationAdmin(admin.ModelAdmin):
    list_display = ("name", "entreprise", "trigger", "threshold_value", "is_active", "last_triggered_count")
    list_filter = ("trigger", "is_active")
    search_fields = ("name", "action_label", "entreprise__name")
