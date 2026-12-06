"""Interface Django Admin pour les comptes utilisateurs, appartenances RBAC, invitations et OTP SMS."""
from django.contrib import admin
from django.contrib.auth.admin import UserAdmin
from .models import (
    CodeVerificationSMS,
    DefiReinitialisationMotDePasse,
    InvitationUtilisateur,
    JetonVerificationEmail,
    JournalLimiteAuth,
    MembreEntreprise,
    Utilisateur,
)


@admin.register(Utilisateur)
class UtilisateurAdmin(UserAdmin):
    model = Utilisateur
    list_display = (
        "email",
        "username",
        "full_name",
        "phone_e164",
        "phone_verified",
        "email_verified",
        "is_staff",
        "is_superuser",
        "is_active",
        "last_login",
    )
    list_filter = (
        "is_superuser",
        "is_staff",
        "is_active",
        "email_verified",
        "phone_verified",
        "auth_provider",
        "two_factor_enabled",
    )
    search_fields = ("email", "username", "full_name", "phone_e164")
    ordering = ("email",)
    readonly_fields = ("id", "last_login", "date_joined", "google_sub", "phone_verified_at", "email_verified_at")

    fieldsets = (
        ("Identifiants", {"fields": ("id", "email", "username", "password")}),
        (
            "Profil ClairLivre",
            {
                "fields": (
                    "full_name",
                    "job_title",
                    "bio",
                    "email_verified",
                    "email_verified_at",
                    "phone",
                    "phone_e164",
                    "phone_verified",
                    "phone_verified_at",
                    "two_factor_enabled",
                    "last_active_company",
                )
            },
        ),
        (
            "Fournisseur OAuth & Sécurité MDP",
            {"fields": ("auth_provider", "google_sub", "google_email", "must_change_password", "password_updated_at")},
        ),
        (
            "Permissions plateforme",
            {
                "fields": (
                    "is_active",
                    "is_staff",
                    "is_superuser",
                    "groups",
                    "user_permissions",
                )
            },
        ),
        ("Dates importantes", {"fields": ("last_login", "date_joined")}),
    )

    add_fieldsets = (
        (
            None,
            {
                "classes": ("wide",),
                "fields": (
                    "email",
                    "username",
                    "full_name",
                    "password1",
                    "password2",
                    "is_active",
                    "is_staff",
                    "is_superuser",
                ),
            },
        ),
    )


@admin.register(MembreEntreprise)
class MembreEntrepriseAdmin(admin.ModelAdmin):
    list_display = ("utilisateur", "entreprise", "role", "plan_tier", "is_active", "joined_at")
    list_filter = ("role", "plan_tier", "is_active")
    search_fields = ("utilisateur__email", "utilisateur__full_name", "entreprise__name")


@admin.register(InvitationUtilisateur)
class InvitationUtilisateurAdmin(admin.ModelAdmin):
    list_display = ("code", "email", "entreprise", "role", "status", "expires_at")
    list_filter = ("status", "role")
    search_fields = ("code", "email", "recipient_name")


@admin.register(CodeVerificationSMS)
class CodeVerificationSMSAdmin(admin.ModelAdmin):
    list_display = ("challenge_id", "utilisateur", "purpose", "phone_e164", "attempts_count", "expires_at", "used_at")
    list_filter = ("purpose",)
    readonly_fields = ("id", "challenge_id", "code_hash", "salt", "created_at")


@admin.register(JournalLimiteAuth)
class JournalLimiteAuthAdmin(admin.ModelAdmin):
    list_display = ("scope", "key_hash", "created_at")
    list_filter = ("scope",)


@admin.register(JetonVerificationEmail)
class JetonVerificationEmailAdmin(admin.ModelAdmin):
    list_display = ("email", "utilisateur", "expires_at", "used_at", "invalidated_at", "created_at")
    search_fields = ("email", "utilisateur__email")
    readonly_fields = (
        "id",
        "utilisateur",
        "email",
        "token_hash",
        "expires_at",
        "used_at",
        "invalidated_at",
        "resend_available_at",
        "request_ip",
        "created_at",
    )
    ordering = ("-created_at",)


@admin.register(DefiReinitialisationMotDePasse)
class DefiReinitialisationMotDePasseAdmin(admin.ModelAdmin):
    list_display = ("challenge_id", "utilisateur", "channel", "destination_masked", "attempts_count", "expires_at", "used_at")
    list_filter = ("channel",)
    readonly_fields = ("id", "challenge_id", "code_hash", "salt", "created_at")
