"""Interface Django Admin : administration plateforme SaaS + isolation stricte lecture seule des tables métier tenants."""
from django.contrib import admin
from .admin_isolation import LectureSeuleTenantAdmin
from .models import (
    AbonnementEntreprise,
    AccesSupportExceptionnel,
    AnnonceGlobalePlateforme,
    AuditPlateforme,
    CentreCout,
    CouponPlateforme,
    DeclarationTaxe,
    DemandeContact,
    DemandeRGPDPlateforme,
    DonPlateforme,
    Entrepot,
    Entreprise,
    EspaceSnapshot,
    Etablissement,
    EvenementWebhookPaiement,
    FeatureFlagPlateforme,
    HistoriqueAbonnement,
    IntegrationExterne,
    JournalAudit,
    ModeleEmailPlateforme,
    NotificationLue,
    PaiementAbonnement,
    PeriodeFiscale,
    PieceJointe,
    PlanAbonnement,
    PlateformeConfig,
    RegleAutomatisation,
    TauxChange,
    TauxTaxe,
    TicketSupportPlateforme,
)


@admin.register(PlateformeConfig)
class PlateformeConfigAdmin(admin.ModelAdmin):
    list_display = ("platform_name", "default_currency", "default_trial_days", "maintenance_mode", "require_platform_2fa", "allow_public_signup", "updated_at")


@admin.register(EspaceSnapshot)
class EspaceSnapshotAdmin(LectureSeuleTenantAdmin):
    list_display = ("id", "schema_version", "updated_at")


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
        "reviewed_by_name",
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
        "payment_sub_brand",
        "payment_last4",
        "wallet_type",
        "proof_submitted_at",
        "reviewed_by_id",
        "reviewed_by_name",
        "reviewed_at",
        "refunded_by_id",
        "refunded_by_name",
        "refunded_at",
        "created_at",
        "updated_at",
    )


@admin.register(DonPlateforme)
class DonPlateformeAdmin(admin.ModelAdmin):
    list_display = (
        "transaction_reference",
        "donor_name",
        "donor_email",
        "amount_cents",
        "currency",
        "payment_method",
        "gateway_code",
        "status",
        "paid_at",
        "created_at",
    )
    list_filter = ("status", "payment_method", "gateway_code", "currency")
    search_fields = (
        "transaction_reference",
        "provider_transaction_id",
        "proof_reference",
        "donor_name",
        "donor_email",
        "company_name",
    )
    readonly_fields = (
        "id",
        "entreprise",
        "utilisateur",
        "transaction_reference",
        "amount_cents",
        "currency",
        "payment_sub_brand",
        "payment_last4",
        "wallet_type",
        "source_ip",
        "paid_at",
        "refunded_at",
        "created_at",
        "updated_at",
    )


@admin.register(EvenementWebhookPaiement)
class EvenementWebhookPaiementAdmin(admin.ModelAdmin):
    list_display = ("processed_at", "provider", "target_type", "event_id", "event_type", "transaction_reference", "status", "entreprise")
    list_filter = ("provider", "target_type", "status", "event_type")
    search_fields = ("event_id", "transaction_reference", "error_detail")
    readonly_fields = [f.name for f in EvenementWebhookPaiement._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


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

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(AuditPlateforme)
class AuditPlateformeAdmin(admin.ModelAdmin):
    list_display = ("created_at", "actor_name", "actor_role", "action", "target_type", "company_name", "ip_address")
    list_filter = ("action", "target_type", "actor_role")
    search_fields = ("actor_name", "actor_email", "company_name", "reason", "ip_address")
    readonly_fields = [f.name for f in AuditPlateforme._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(CouponPlateforme)
class CouponPlateformeAdmin(admin.ModelAdmin):
    list_display = ("code", "discount_type", "discount_value", "currency", "applicable_plan_code", "redemptions_count", "max_redemptions", "is_active")
    list_filter = ("discount_type", "is_active", "currency")
    search_fields = ("code", "description")


@admin.register(FeatureFlagPlateforme)
class FeatureFlagPlateformeAdmin(admin.ModelAdmin):
    list_display = ("key", "name", "enabled_globally", "updated_at")
    list_filter = ("enabled_globally",)
    search_fields = ("key", "name", "description")


@admin.register(TicketSupportPlateforme)
class TicketSupportPlateformeAdmin(admin.ModelAdmin):
    list_display = ("reference", "subject", "company_name", "requester_email", "priority", "status", "assigned_to_name", "created_at")
    list_filter = ("status", "priority", "category")
    search_fields = ("reference", "subject", "company_name", "requester_email")


@admin.register(AnnonceGlobalePlateforme)
class AnnonceGlobalePlateformeAdmin(admin.ModelAdmin):
    list_display = ("title", "severity", "is_active", "show_banner", "emails_sent_count", "created_by_name", "created_at")
    list_filter = ("severity", "is_active", "show_banner")
    search_fields = ("title", "message")


@admin.register(DemandeRGPDPlateforme)
class DemandeRGPDPlateformeAdmin(admin.ModelAdmin):
    list_display = ("company_name", "request_type", "requester_email", "status", "processed_by_name", "created_at")
    list_filter = ("request_type", "status")
    search_fields = ("company_name", "requester_email", "reason")


@admin.register(ModeleEmailPlateforme)
class ModeleEmailPlateformeAdmin(admin.ModelAdmin):
    list_display = ("key", "name", "subject", "updated_at")
    search_fields = ("key", "name", "subject")


@admin.register(AccesSupportExceptionnel)
class AccesSupportExceptionnelAdmin(admin.ModelAdmin):
    list_display = ("entreprise", "target_staff_name", "granted_by_name", "is_active", "expires_at", "revoked_at", "created_at")
    list_filter = ("is_active",)
    search_fields = ("entreprise__name", "target_staff_name", "reason")


@admin.register(NotificationLue)
class NotificationLueAdmin(admin.ModelAdmin):
    list_display = ("utilisateur", "notification_key", "read_at")
    search_fields = ("utilisateur__email", "notification_key")
    readonly_fields = ("id", "utilisateur", "notification_key", "read_at")
    ordering = ("-read_at",)


@admin.register(Entreprise)
class EntrepriseAdmin(admin.ModelAdmin):
    list_display = ("name", "sector", "city", "country", "primary_currency", "is_suspended", "is_deleted", "created_at")
    list_filter = ("sector", "primary_currency", "onboarding_completed", "is_suspended", "is_deleted")
    search_fields = ("name", "nif", "city", "email")
    ordering = ("-created_at",)


# Modèles métier tenants : strictement en lecture seule avec permission explicite (isolation comptable)
@admin.register(Etablissement)
class EtablissementAdmin(LectureSeuleTenantAdmin):
    list_display = ("code", "name", "entreprise", "city", "is_default", "is_active")
    list_filter = ("is_default", "is_active")
    search_fields = ("code", "name", "city", "entreprise__name")


@admin.register(Entrepot)
class EntrepotAdmin(LectureSeuleTenantAdmin):
    list_display = ("code", "name", "entreprise", "location", "city", "is_default", "is_active")
    list_filter = ("is_default", "is_active")
    search_fields = ("code", "name", "city", "entreprise__name")


@admin.register(CentreCout)
class CentreCoutAdmin(LectureSeuleTenantAdmin):
    list_display = ("code", "name", "entreprise", "type", "is_active")
    list_filter = ("type", "is_active")
    search_fields = ("code", "name", "entreprise__name")


@admin.register(TauxChange)
class TauxChangeAdmin(LectureSeuleTenantAdmin):
    list_display = ("entreprise", "currency", "rate_to_base", "updated_at")
    list_filter = ("currency",)
    search_fields = ("entreprise__name",)


@admin.register(PeriodeFiscale)
class PeriodeFiscaleAdmin(LectureSeuleTenantAdmin):
    list_display = ("name", "entreprise", "start_date", "end_date", "is_locked", "locked_by")
    list_filter = ("is_locked",)
    search_fields = ("name", "entreprise__name")


@admin.register(TauxTaxe)
class TauxTaxeAdmin(LectureSeuleTenantAdmin):
    list_display = ("code", "name", "entreprise", "rate_percent", "scope", "category", "is_withholding", "is_active")
    list_filter = ("scope", "category", "is_withholding", "is_active")
    search_fields = ("code", "name", "entreprise__name")


@admin.register(DeclarationTaxe)
class DeclarationTaxeAdmin(LectureSeuleTenantAdmin):
    list_display = ("period_label", "entreprise", "start_date", "end_date", "net_payable_cents", "status", "filed_at")
    list_filter = ("status",)
    search_fields = ("period_label", "entreprise__name")


@admin.register(JournalAudit)
class JournalAuditAdmin(LectureSeuleTenantAdmin):
    list_display = ("timestamp", "entreprise", "user_name", "action", "entity_type", "entity_label")
    list_filter = ("action",)
    search_fields = ("user_name", "entity_type", "entity_label", "entreprise__name")


@admin.register(PieceJointe)
class PieceJointeAdmin(LectureSeuleTenantAdmin):
    list_display = ("file_name", "entreprise", "fiscal_year", "uploaded_by", "linked_type", "linked_label", "size_bytes")
    list_filter = ("fiscal_year", "linked_type")
    search_fields = ("file_name", "linked_label", "extracted_vendor", "entreprise__name")


@admin.register(IntegrationExterne)
class IntegrationExterneAdmin(LectureSeuleTenantAdmin):
    list_display = ("name", "entreprise", "category", "status", "last_sync_at")
    list_filter = ("category", "status")
    search_fields = ("name", "entreprise__name")


@admin.register(RegleAutomatisation)
class RegleAutomatisationAdmin(LectureSeuleTenantAdmin):
    list_display = ("name", "entreprise", "trigger", "threshold_value", "is_active", "last_triggered_count")
    list_filter = ("trigger", "is_active")
    search_fields = ("name", "action_label", "entreprise__name")
