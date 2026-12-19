from rest_framework import serializers
from .devises import est_devise_valide_iso
from .models import (
    AbonnementEntreprise,
    CentreCout,
    DeclarationTaxe,
    DemandeContact,
    Entrepot,
    Entreprise,
    Etablissement,
    HistoriqueAbonnement,
    IntegrationExterne,
    JournalAudit,
    PaiementAbonnement,
    PeriodeFiscale,
    PieceJointe,
    PlanAbonnement,
    PlateformeConfig,
    RegleAutomatisation,
    TauxChange,
    TauxTaxe,
)


class DemandeContactSerializer(serializers.ModelSerializer):
    name = serializers.CharField(min_length=2, max_length=160, trim_whitespace=True)
    email = serializers.EmailField(max_length=254)
    sector = serializers.CharField(max_length=80, required=False, default="commerce", trim_whitespace=True)
    message = serializers.CharField(max_length=3000, required=False, allow_blank=True, default="")
    language = serializers.CharField(max_length=8, required=False, allow_blank=True, default="fr")

    class Meta:
        model = DemandeContact
        fields = [
            "id",
            "name",
            "email",
            "sector",
            "message",
            "language",
            "status",
            "email_notified",
            "created_at",
        ]
        read_only_fields = ["id", "status", "email_notified", "created_at"]

    def to_internal_value(self, data):
        if isinstance(data, dict):
            mapped = dict(data)
            aliases = {
                "nom": "name",
                "fullName": "name",
                "courriel": "email",
                "secteur": "sector",
                "sectorLabel": "sector",
                "langue": "language",
            }
            for src, dst in aliases.items():
                if src in mapped and dst not in mapped:
                    mapped[dst] = mapped[src]
            data = mapped
        return super().to_internal_value(data)

    def validate_email(self, value: str) -> str:
        return value.strip().lower()

    def validate_message(self, value: str) -> str:
        return (value or "").strip()

    def validate_sector(self, value: str) -> str:
        nettoye = (value or "").strip()
        return nettoye or "commerce"

    def validate_language(self, value: str) -> str:
        code = (value or "fr").strip().lower()[:8]
        return code if code in {"fr", "en", "ht", "es"} else "fr"


_PLATEFORME_CAMEL_TO_SNAKE = {
    "platformName": "platform_name",
    "logoDataUrl": "logo_data_url",
    "accentColor": "accent_color",
    "supportEmail": "support_email",
    "supportPhone": "support_phone",
    "cityCountry": "city_country",
    "defaultCurrency": "default_currency",
    "copyrightText": "copyright_text",
    "legalNotice": "legal_notice",
    "allowPublicSignup": "allow_public_signup",
    "maintenanceNotice": "maintenance_notice",
    "defaultTrialDays": "default_trial_days",
    "senderEmail": "sender_email",
    "maintenanceMode": "maintenance_mode",
    "requirePlatform2fa": "require_platform_2fa",
    "dataRetentionDays": "data_retention_days",
}


class PlateformeConfigSerializer(serializers.ModelSerializer):
    class Meta:
        model = PlateformeConfig
        fields = "__all__"

    def to_internal_value(self, data):
        if isinstance(data, dict):
            mapped = dict(data)
            for camel, snake in _PLATEFORME_CAMEL_TO_SNAKE.items():
                if camel in mapped and snake not in mapped:
                    mapped[snake] = mapped.pop(camel)
            data = mapped
        return super().to_internal_value(data)

    def to_representation(self, instance):
        return {
            "id": instance.id,
            "platformName": instance.platform_name,
            "tagline": instance.tagline,
            "description": instance.description,
            "logoDataUrl": instance.logo_data_url or "",
            "accentColor": instance.accent_color,
            "supportEmail": instance.support_email,
            "supportPhone": instance.support_phone or "",
            "cityCountry": instance.city_country or "",
            "defaultCurrency": instance.default_currency,
            "copyrightText": instance.copyright_text,
            "legalNotice": instance.legal_notice,
            "allowPublicSignup": bool(instance.allow_public_signup),
            "maintenanceNotice": instance.maintenance_notice or "",
            "defaultTrialDays": int(getattr(instance, "default_trial_days", 30) or 30),
            "senderEmail": getattr(instance, "sender_email", "noreply@clairlivre.com") or "noreply@clairlivre.com",
            "maintenanceMode": bool(getattr(instance, "maintenance_mode", False)),
            "requirePlatform2fa": bool(getattr(instance, "require_platform_2fa", True)),
            "dataRetentionDays": int(getattr(instance, "data_retention_days", 30) or 30),
            "updatedAt": instance.updated_at.isoformat() if instance.updated_at else None,
        }

    def validate_default_currency(self, value: str) -> str:
        norm = (value or "").strip().upper()
        if not est_devise_valide_iso(norm):
            raise serializers.ValidationError("Code devise ISO 4217 invalide (3 lettres requises).")
        return norm

    def validate_default_trial_days(self, value: int) -> int:
        v = int(value or 0)
        if v < 1 or v > 365:
            raise serializers.ValidationError("La durée d'essai par défaut doit être entre 1 et 365 jours.")
        return v

    def validate_data_retention_days(self, value: int) -> int:
        v = int(value or 0)
        if v < 7 or v > 365:
            raise serializers.ValidationError("La rétention après suppression doit être entre 7 et 365 jours.")
        return v


from .validators import obtenir_entreprise_contexte, valider_appartenance_entreprise


class EntrepriseSerializer(serializers.ModelSerializer):
    class Meta:
        model = Entreprise
        fields = "__all__"

    def validate_primary_currency(self, value: str) -> str:
        norm = (value or "").strip().upper()
        if not est_devise_valide_iso(norm):
            raise serializers.ValidationError("Code devise ISO 4217 invalide (3 lettres requises).")
        return norm

    def validate_expense_approval_threshold_cents(self, value: int) -> int:
        if value is not None and value < 0:
            raise serializers.ValidationError("Le seuil d'approbation des achats ne peut pas être négatif.")
        return value

    def validate_fiscal_year_start_month(self, value: int) -> int:
        if value is not None and not (1 <= int(value) <= 12):
            raise serializers.ValidationError("Le mois de début d'exercice doit être compris entre 1 et 12.")
        return value


class EtablissementSerializer(serializers.ModelSerializer):
    class Meta:
        model = Etablissement
        fields = "__all__"
        read_only_fields = ["entreprise"]


class EntrepotSerializer(serializers.ModelSerializer):
    class Meta:
        model = Entrepot
        fields = "__all__"
        read_only_fields = ["entreprise"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        valider_appartenance_entreprise(attrs.get("location"), entreprise, "location", "L'établissement")
        return attrs


class CentreCoutSerializer(serializers.ModelSerializer):
    class Meta:
        model = CentreCout
        fields = "__all__"
        read_only_fields = ["entreprise"]


class TauxChangeSerializer(serializers.ModelSerializer):
    class Meta:
        model = TauxChange
        fields = "__all__"
        read_only_fields = ["entreprise"]

    def validate_currency(self, value: str) -> str:
        norm = (value or "").strip().upper()
        if not est_devise_valide_iso(norm):
            raise serializers.ValidationError("Code devise ISO 4217 invalide (3 lettres requises).")
        return norm

    def validate_rate_to_base(self, value):
        if value is not None and value <= 0:
            raise serializers.ValidationError("Le taux de change doit être strictement positif.")
        return value


class PeriodeFiscaleSerializer(serializers.ModelSerializer):
    class Meta:
        model = PeriodeFiscale
        fields = "__all__"
        read_only_fields = ["entreprise", "is_locked", "locked_at", "locked_by"]

    def validate(self, attrs: dict) -> dict:
        start_date = attrs.get("start_date", getattr(self.instance, "start_date", None))
        end_date = attrs.get("end_date", getattr(self.instance, "end_date", None))
        if start_date and end_date and end_date < start_date:
            raise serializers.ValidationError(
                {"end_date": "La date de fin de la période fiscale doit être postérieure ou égale à la date de début."}
            )
        return attrs


class TauxTaxeSerializer(serializers.ModelSerializer):
    class Meta:
        model = TauxTaxe
        fields = "__all__"
        read_only_fields = ["entreprise"]


class DeclarationTaxeSerializer(serializers.ModelSerializer):
    class Meta:
        model = DeclarationTaxe
        fields = "__all__"
        read_only_fields = ["entreprise"]


class JournalAuditSerializer(serializers.ModelSerializer):
    class Meta:
        model = JournalAudit
        fields = "__all__"
        read_only_fields = ["entreprise", "chain_index", "previous_hash", "hash"]


class PieceJointeSerializer(serializers.ModelSerializer):
    class Meta:
        model = PieceJointe
        fields = "__all__"
        read_only_fields = ["entreprise"]


class IntegrationExterneSerializer(serializers.ModelSerializer):
    endpointUrl = serializers.CharField(source="endpoint_url", allow_blank=True, required=False)
    apiKeyHint = serializers.CharField(source="api_key_hint", read_only=True)
    hasSecret = serializers.SerializerMethodField()
    syncFrequency = serializers.CharField(source="sync_frequency", required=False)
    sandboxMode = serializers.BooleanField(source="sandbox_mode", required=False)
    lastSyncAt = serializers.DateTimeField(source="last_sync_at", read_only=True)
    lastTestAt = serializers.DateTimeField(source="last_test_at", read_only=True)
    lastTestStatus = serializers.CharField(source="last_test_status", read_only=True)
    lastTestMessage = serializers.CharField(source="last_test_message", read_only=True)

    def get_hasSecret(self, obj):
        return bool(obj.encrypted_api_key)

    class Meta:
        model = IntegrationExterne
        fields = [
            "id",
            "name",
            "category",
            "description",
            "status",
            "mode",
            "endpointUrl",
            "apiKeyHint",
            "hasSecret",
            "syncFrequency",
            "sandboxMode",
            "lastSyncAt",
            "lastTestAt",
            "lastTestStatus",
            "lastTestMessage",
            "sync_logs",
        ]
        read_only_fields = [
            "id",
            "name",
            "category",
            "description",
            "status",
            "mode",
            "sync_logs",
            "apiKeyHint",
            "hasSecret",
            "lastSyncAt",
            "lastTestAt",
            "lastTestStatus",
            "lastTestMessage",
        ]


class RegleAutomatisationSerializer(serializers.ModelSerializer):
    class Meta:
        model = RegleAutomatisation
        fields = "__all__"
        read_only_fields = ["entreprise"]


class PlanAbonnementSerializer(serializers.ModelSerializer):
    monthlyPriceCents = serializers.IntegerField(source="monthly_price_cents")
    annualPriceCents = serializers.IntegerField(source="annual_price_cents")
    allowsMonthly = serializers.BooleanField(source="allows_monthly")
    allowsAnnual = serializers.BooleanField(source="allows_annual")
    trialEligible = serializers.BooleanField(source="trial_eligible")
    trialDurationDays = serializers.IntegerField(source="trial_duration_days")
    isFree = serializers.BooleanField(source="is_free")
    isActive = serializers.BooleanField(source="is_active")
    displayOrder = serializers.IntegerField(source="display_order")
    updatedAt = serializers.DateTimeField(source="updated_at", read_only=True)

    class Meta:
        model = PlanAbonnement
        fields = [
            "code",
            "name",
            "tagline",
            "description",
            "currency",
            "monthlyPriceCents",
            "annualPriceCents",
            "allowsMonthly",
            "allowsAnnual",
            "trialEligible",
            "trialDurationDays",
            "isFree",
            "isActive",
            "displayOrder",
            "features",
            "limits",
            "updatedAt",
        ]
        read_only_fields = ["code", "isFree", "updatedAt"]

    def validate_currency(self, value: str) -> str:
        norm = (value or "").strip().upper()
        if not est_devise_valide_iso(norm):
            raise serializers.ValidationError("Code devise ISO 4217 invalide (3 lettres requises).")
        return norm

    def validate(self, attrs):
        if self.instance is None:
            return attrs

        trial_eligible = attrs.get("trial_eligible", self.instance.trial_eligible)
        trial_duration_days = attrs.get(
            "trial_duration_days",
            self.instance.trial_duration_days,
        )
        if self.instance.code == "pro" and (trial_eligible or trial_duration_days > 0):
            raise serializers.ValidationError(
                {"trialDurationDays": "La Formule Pro PME ne propose pas de période d'essai."}
            )
        if self.instance.code == "gratuit_limite" and (
            not trial_eligible or trial_duration_days < 1
        ):
            raise serializers.ValidationError(
                {
                    "trialDurationDays": (
                        "Le forfait Gratuit limité doit conserver une période d'essai "
                        "d'au moins un jour."
                    )
                }
            )
        return attrs


class AbonnementEntrepriseSerializer(serializers.ModelSerializer):
    companyId = serializers.UUIDField(source="entreprise_id", read_only=True)
    planCode = serializers.CharField(source="plan_code", read_only=True)
    planNameSnapshot = serializers.CharField(source="plan_name_snapshot", read_only=True)
    billingCycle = serializers.CharField(source="billing_cycle", read_only=True)
    unitPriceCentsSnapshot = serializers.IntegerField(source="unit_price_cents_snapshot", read_only=True)
    currencySnapshot = serializers.CharField(source="currency_snapshot", read_only=True)
    trialDaysSnapshot = serializers.IntegerField(source="trial_days_snapshot", read_only=True)
    startedAt = serializers.DateTimeField(source="started_at", read_only=True)
    trialStartAt = serializers.DateTimeField(source="trial_start_at", read_only=True)
    trialEndAt = serializers.DateTimeField(source="trial_end_at", read_only=True)
    currentPeriodStart = serializers.DateTimeField(source="current_period_start", read_only=True)
    currentPeriodEnd = serializers.DateTimeField(source="current_period_end", read_only=True)
    nextBillingAt = serializers.DateTimeField(source="next_billing_at", read_only=True)
    autoRenew = serializers.BooleanField(source="auto_renew", read_only=True)
    cancelAtPeriodEnd = serializers.BooleanField(source="cancel_at_period_end", read_only=True)
    cancelledAt = serializers.DateTimeField(source="cancelled_at", read_only=True)
    expirationNotifiedAt = serializers.DateTimeField(source="expiration_notified_at", read_only=True)
    pendingUpgradePlanCode = serializers.CharField(source="pending_upgrade_plan_code", read_only=True)
    pendingUpgradeCycle = serializers.CharField(source="pending_upgrade_cycle", read_only=True)
    updatedAt = serializers.DateTimeField(source="updated_at", read_only=True)

    class Meta:
        model = AbonnementEntreprise
        fields = [
            "id",
            "companyId",
            "planCode",
            "planNameSnapshot",
            "status",
            "modality",
            "billingCycle",
            "unitPriceCentsSnapshot",
            "currencySnapshot",
            "trialDaysSnapshot",
            "startedAt",
            "trialStartAt",
            "trialEndAt",
            "currentPeriodStart",
            "currentPeriodEnd",
            "nextBillingAt",
            "autoRenew",
            "cancelAtPeriodEnd",
            "cancelledAt",
            "expirationNotifiedAt",
            "pendingUpgradePlanCode",
            "pendingUpgradeCycle",
            "updatedAt",
        ]


class AbonnementEntrepriseReduitSerializer(serializers.ModelSerializer):
    planCode = serializers.CharField(source="plan_code", read_only=True)
    planName = serializers.CharField(source="plan_name_snapshot", read_only=True)
    currentPeriodEnd = serializers.DateTimeField(source="current_period_end", read_only=True)
    trialEndAt = serializers.DateTimeField(source="trial_end_at", read_only=True)

    class Meta:
        model = AbonnementEntreprise
        fields = [
            "planCode",
            "planName",
            "status",
            "currentPeriodEnd",
            "trialEndAt",
        ]


class PaiementAbonnementSerializer(serializers.ModelSerializer):
    companyId = serializers.UUIDField(source="entreprise_id", read_only=True)
    subscriptionId = serializers.UUIDField(source="abonnement_id", read_only=True)
    planCode = serializers.CharField(source="plan_code", read_only=True)
    planName = serializers.CharField(source="plan_name_snapshot", read_only=True)
    planNameSnapshot = serializers.CharField(source="plan_name_snapshot", read_only=True)
    billingCycle = serializers.CharField(source="billing_cycle", read_only=True)
    initiatedByUserId = serializers.CharField(source="initiated_by_id", read_only=True)
    initiatedByName = serializers.CharField(source="initiated_by_name", read_only=True)
    amountCents = serializers.IntegerField(source="amount_cents", read_only=True)
    gatewayCode = serializers.CharField(source="gateway_code", read_only=True)
    provider = serializers.SerializerMethodField()
    paymentMethod = serializers.CharField(source="payment_method", read_only=True)
    cardBrand = serializers.CharField(source="payment_sub_brand", read_only=True)
    cardLast4 = serializers.CharField(source="payment_last4", read_only=True)
    walletType = serializers.CharField(source="wallet_type", read_only=True)
    exchangeRateApplied = serializers.SerializerMethodField()
    convertedAmountCents = serializers.IntegerField(source="converted_amount_cents", read_only=True)
    convertedCurrency = serializers.CharField(source="converted_currency", read_only=True)
    proofReference = serializers.CharField(source="proof_reference", read_only=True)
    proofNote = serializers.CharField(source="proof_note", read_only=True)
    proofImageDataUrl = serializers.CharField(source="proof_image_data_url", read_only=True)
    proofSubmittedAt = serializers.DateTimeField(source="proof_submitted_at", read_only=True)
    transactionReference = serializers.CharField(source="transaction_reference", read_only=True)
    providerTransactionId = serializers.CharField(source="provider_transaction_id", read_only=True)
    checkoutUrl = serializers.CharField(source="checkout_url", read_only=True)
    idempotencyKey = serializers.CharField(source="idempotency_key", read_only=True)
    targetAction = serializers.CharField(source="target_action", read_only=True)
    failureReason = serializers.CharField(source="failure_reason", read_only=True)
    reviewedById = serializers.CharField(source="reviewed_by_id", read_only=True)
    reviewedByName = serializers.CharField(source="reviewed_by_name", read_only=True)
    reviewedAt = serializers.DateTimeField(source="reviewed_at", read_only=True)
    refundedById = serializers.CharField(source="refunded_by_id", read_only=True)
    refundedByName = serializers.CharField(source="refunded_by_name", read_only=True)
    refundedAt = serializers.DateTimeField(source="refunded_at", read_only=True)
    refundReason = serializers.CharField(source="refund_reason", read_only=True)
    paidAt = serializers.DateTimeField(source="paid_at", read_only=True)
    createdAt = serializers.DateTimeField(source="created_at", read_only=True)
    updatedAt = serializers.DateTimeField(source="updated_at", read_only=True)

    def get_provider(self, obj):
        from .moyens_paiement import obtenir_moyen_paiement

        moyen = obtenir_moyen_paiement(obj.payment_method or obj.gateway_code)
        if moyen:
            return moyen["name"]
        gw = (obj.gateway_code or "").strip().lower()
        if gw == "stripe":
            return "Carte bancaire / Apple Pay / Google Pay"
        if gw == "paypal":
            return "PayPal"
        if obj.gateway_code and obj.gateway_code != "non_configuree":
            return obj.gateway_code
        return "Transfert manuel / Mobile Money"

    def get_exchangeRateApplied(self, obj):
        if obj.exchange_rate_applied is None:
            return None
        return float(obj.exchange_rate_applied)

    class Meta:
        model = PaiementAbonnement
        fields = [
            "id",
            "companyId",
            "subscriptionId",
            "planCode",
            "planName",
            "planNameSnapshot",
            "billingCycle",
            "initiatedByUserId",
            "initiatedByName",
            "amountCents",
            "currency",
            "status",
            "gatewayCode",
            "provider",
            "paymentMethod",
            "cardBrand",
            "cardLast4",
            "walletType",
            "exchangeRateApplied",
            "convertedAmountCents",
            "convertedCurrency",
            "proofReference",
            "proofNote",
            "proofImageDataUrl",
            "proofSubmittedAt",
            "transactionReference",
            "providerTransactionId",
            "checkoutUrl",
            "idempotencyKey",
            "targetAction",
            "failureReason",
            "reviewedById",
            "reviewedByName",
            "reviewedAt",
            "refundedById",
            "refundedByName",
            "refundedAt",
            "refundReason",
            "paidAt",
            "createdAt",
            "updatedAt",
        ]


class HistoriqueAbonnementSerializer(serializers.ModelSerializer):
    companyId = serializers.UUIDField(source="entreprise_id", read_only=True)
    subscriptionId = serializers.UUIDField(source="abonnement_id", read_only=True)
    previousPlanCode = serializers.CharField(source="previous_plan_code", read_only=True)
    newPlanCode = serializers.CharField(source="new_plan_code", read_only=True)
    previousStatus = serializers.CharField(source="previous_status", read_only=True)
    newStatus = serializers.CharField(source="new_status", read_only=True)
    previousCycle = serializers.CharField(source="previous_cycle", read_only=True)
    newCycle = serializers.CharField(source="new_cycle", read_only=True)
    amountCents = serializers.IntegerField(source="amount_cents", read_only=True)
    actorUserId = serializers.CharField(source="actor_user_id", read_only=True)
    actorName = serializers.CharField(source="actor_name", read_only=True)
    createdAt = serializers.DateTimeField(source="created_at", read_only=True)

    class Meta:
        model = HistoriqueAbonnement
        fields = [
            "id",
            "companyId",
            "subscriptionId",
            "action",
            "previousPlanCode",
            "newPlanCode",
            "previousStatus",
            "newStatus",
            "previousCycle",
            "newCycle",
            "amountCents",
            "currency",
            "actorUserId",
            "actorName",
            "reason",
            "createdAt",
        ]

