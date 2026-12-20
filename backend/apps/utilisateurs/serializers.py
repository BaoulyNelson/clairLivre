import re
from rest_framework import serializers
from apps.noyau.devises import est_devise_valide_iso
from apps.noyau.models import Entreprise
from .models import InvitationUtilisateur, MembreEntreprise, Utilisateur
from .services_telephone import normaliser_telephone_e164


MOTIF_USERNAME = re.compile(r"^[a-zA-Z0-9._-]{3,50}$")


def valider_format_username(valeur: str) -> str:
    val = (valeur or "").strip()
    if "@" in val:
        raise serializers.ValidationError("Le nom d'utilisateur ne peut pas contenir le caractère '@'.")
    if not MOTIF_USERNAME.match(val):
        raise serializers.ValidationError(
            "Le nom d'utilisateur doit contenir entre 3 et 50 caractères (lettres, chiffres, '.', '_' ou '-')."
        )
    return val


class UtilisateurSerializer(serializers.ModelSerializer):
    has_usable_password = serializers.SerializerMethodField()

    class Meta:
        model = Utilisateur
        fields = [
            "id",
            "username",
            "email",
            "full_name",
            "avatar_data_url",
            "job_title",
            "phone",
            "phone_e164",
            "phone_verified",
            "phone_verified_at",
            "bio",
            "two_factor_enabled",
            "auth_provider",
            "google_sub",
            "google_email",
            "google_picture_url",
            "has_usable_password",
            "password_updated_at",
            "must_change_password",
            "preferred_language",
            "is_staff",
            "is_superuser",
            "last_active_company",
            "last_login",
        ]
        read_only_fields = [
            "id",
            "phone_verified",
            "phone_verified_at",
            "google_sub",
            "google_picture_url",
            "has_usable_password",
            "password_updated_at",
            "must_change_password",
            "is_staff",
            "is_superuser",
            "last_login",
        ]

    def get_has_usable_password(self, obj: Utilisateur) -> bool:
        return obj.has_usable_password()

    def validate_username(self, value: str) -> str:
        val = valider_format_username(value)
        qs = Utilisateur.objects.filter(username__iexact=val)
        if self.instance is not None:
            qs = qs.exclude(id=self.instance.id)
        if qs.exists():
            raise serializers.ValidationError("Ce nom d'utilisateur est déjà utilisé.")
        return val

    def update(self, instance: Utilisateur, validated_data: dict) -> Utilisateur:
        ancien_tel = instance.phone_e164
        nouveau_tel_e164 = validated_data.get("phone_e164", ancien_tel)
        nouveau_tel_brut = validated_data.get("phone", instance.phone)

        if "phone" in validated_data and "phone_e164" not in validated_data:
            brut = (nouveau_tel_brut or "").strip()
            if not brut:
                nouveau_tel_e164 = None
                validated_data["phone_e164"] = None
            else:
                try:
                    nouveau_tel_e164 = normaliser_telephone_e164(brut)
                except ValueError as exc:
                    raise serializers.ValidationError({"phone": str(exc)}) from exc
                if Utilisateur.objects.filter(phone_e164=nouveau_tel_e164).exclude(id=instance.id).exists():
                    raise serializers.ValidationError(
                        {"phone": "Ce numéro de téléphone est déjà associé à un autre compte."}
                    )
                validated_data["phone_e164"] = nouveau_tel_e164

        if nouveau_tel_e164 != ancien_tel:
            instance.phone_verified = False
            instance.phone_verified_at = None

        return super().update(instance, validated_data)


class MembreEntrepriseSerializer(serializers.ModelSerializer):
    email = serializers.EmailField(source="utilisateur.email", read_only=True)
    username = serializers.CharField(source="utilisateur.username", read_only=True)
    full_name = serializers.CharField(source="utilisateur.full_name", read_only=True)
    avatar_data_url = serializers.CharField(source="utilisateur.avatar_data_url", read_only=True)
    two_factor_enabled = serializers.BooleanField(source="utilisateur.two_factor_enabled", read_only=True)
    phone_e164 = serializers.CharField(source="utilisateur.phone_e164", read_only=True)
    phone_verified = serializers.BooleanField(source="utilisateur.phone_verified", read_only=True)

    class Meta:
        model = MembreEntreprise
        fields = [
            "id",
            "utilisateur",
            "username",
            "email",
            "full_name",
            "avatar_data_url",
            "two_factor_enabled",
            "phone_e164",
            "phone_verified",
            "role",
            "approval_limit_cents",
            "plan_tier",
            "is_active",
            "joined_at",
        ]
        read_only_fields = ["id", "utilisateur", "joined_at"]


class InvitationSerializer(serializers.ModelSerializer):
    code = serializers.CharField(max_length=40, required=False, allow_blank=True)
    recipient_name = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    expires_at = serializers.DateTimeField(required=False)

    class Meta:
        model = InvitationUtilisateur
        fields = "__all__"
        read_only_fields = ["id", "entreprise", "invited_by_name", "created_at", "status", "accepted_at"]

    def validate_email(self, value: str) -> str:
        return (value or "").strip().lower()

    def validate_code(self, value: str) -> str:
        return (value or "").strip().upper()

    def validate_recipient_name(self, value: str) -> str:
        return (value or "").strip()


class DemanderOtpEmailInscriptionSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=254)
    full_name = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")
    fullName = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")
    language = serializers.CharField(max_length=8, required=False, allow_blank=True, default="fr")

    def validate_email(self, value: str) -> str:
        return (value or "").strip().lower()


class VerifierOtpEmailInscriptionSerializer(serializers.Serializer):
    challenge_id = serializers.UUIDField(required=False)
    challengeId = serializers.UUIDField(required=False)
    email = serializers.EmailField(max_length=254)
    code = serializers.CharField(max_length=12)

    def validate(self, attrs: dict) -> dict:
        challenge_id = attrs.get("challenge_id") or attrs.get("challengeId")
        if not challenge_id:
            raise serializers.ValidationError({"challengeId": "Identifiant de vérification manquant."})
        attrs["challenge_id"] = str(challenge_id)
        attrs["email"] = attrs["email"].strip().lower()
        attrs["code"] = attrs["code"].strip()
        return attrs


class InscriptionEspaceSerializer(serializers.Serializer):
    full_name = serializers.CharField(max_length=160)
    email = serializers.EmailField()
    email_verification_proof = serializers.CharField(max_length=128, required=False, allow_blank=True, write_only=True)
    email_verification_challenge_id = serializers.UUIDField(required=False, allow_null=True, write_only=True)
    username = serializers.CharField(max_length=50, required=False, allow_blank=True, default="")
    phone = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    country_code = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    countryCode = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    password = serializers.CharField(min_length=8, write_only=True)
    company_name = serializers.CharField(max_length=180)
    sector = serializers.ChoiceField(choices=Entreprise.Secteur.choices, default=Entreprise.Secteur.COMMERCE)
    country = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")
    company_country_code = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    companyCountryCode = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    city = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")
    primary_currency = serializers.CharField(max_length=3, required=False, allow_blank=True, default="")
    nif = serializers.CharField(max_length=60, required=False, allow_blank=True, default="")
    locale = serializers.CharField(max_length=16, required=False, allow_blank=True, default="")
    language = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    timezone = serializers.CharField(max_length=64, required=False, allow_blank=True, default="")
    date_format = serializers.CharField(max_length=16, required=False, allow_blank=True, default="")
    dateFormat = serializers.CharField(max_length=16, required=False, allow_blank=True, default="")
    country_pack_code = serializers.CharField(max_length=32, required=False, allow_blank=True, default="")
    countryPackCode = serializers.CharField(max_length=32, required=False, allow_blank=True, default="")
    accounting_standard = serializers.CharField(max_length=32, required=False, allow_blank=True, default="")
    accountingStandard = serializers.CharField(max_length=32, required=False, allow_blank=True, default="")
    tax_id_label = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    taxIdLabel = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    indirect_tax_label = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    indirectTaxLabel = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    tax_authority_name = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")
    taxAuthorityName = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")
    fiscal_year_start_month = serializers.IntegerField(min_value=1, max_value=12, required=False, default=None, allow_null=True)
    plan_tier = serializers.ChoiceField(
        choices=MembreEntreprise.Formule.choices,
        required=False,
        default=MembreEntreprise.Formule.ESSAI_30J,
    )
    plan_code = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    planCode = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    modality = serializers.ChoiceField(
        choices=["gratuit", "essai", "achat"],
        required=False,
        allow_blank=True,
        default="",
    )
    billing_cycle = serializers.ChoiceField(
        choices=["aucun", "mensuel", "annuel"],
        required=False,
        allow_blank=True,
        default="",
    )
    billingCycle = serializers.ChoiceField(
        choices=["aucun", "mensuel", "annuel"],
        required=False,
        allow_blank=True,
        default="",
    )
    idempotency_key = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")
    idempotencyKey = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")
    two_factor_enabled = serializers.BooleanField(default=False)

    def validate_username(self, value: str) -> str:
        val = (value or "").strip()
        if not val:
            return ""
        return valider_format_username(val)

    def validate_primary_currency(self, value: str) -> str:
        norm = (value or "").strip().upper()
        if not norm:
            return ""
        if not est_devise_valide_iso(norm):
            raise serializers.ValidationError("Code devise ISO 4217 invalide (3 lettres requises).")
        return norm


class ConnexionSerializer(serializers.Serializer):
    identifier = serializers.CharField(max_length=160, required=False, allow_blank=True)
    email = serializers.CharField(max_length=160, required=False, allow_blank=True)
    password = serializers.CharField(write_only=True)

    def validate(self, attrs: dict) -> dict:
        identifiant = (attrs.get("identifier") or attrs.get("email") or "").strip()
        if not identifiant:
            raise serializers.ValidationError({"identifier": "Veuillez saisir votre adresse e-mail ou nom d'utilisateur."})
        attrs["identifier"] = identifiant
        return attrs


class ConnexionTelephoneSerializer(serializers.Serializer):
    phone = serializers.CharField(max_length=40)
    country_code = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    countryCode = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    password = serializers.CharField(write_only=True)


class VerifierOtpTelephoneSerializer(serializers.Serializer):
    challenge_id = serializers.UUIDField(required=False)
    challengeId = serializers.UUIDField(required=False)
    code = serializers.CharField(max_length=12)

    def validate(self, attrs: dict) -> dict:
        cid = attrs.get("challenge_id") or attrs.get("challengeId")
        if not cid:
            raise serializers.ValidationError({"challenge_id": "Identifiant de vérification manquant."})
        attrs["challenge_id"] = str(cid)
        return attrs


class RenvoyerOtpTelephoneSerializer(serializers.Serializer):
    challenge_id = serializers.UUIDField(required=False)
    challengeId = serializers.UUIDField(required=False)

    def validate(self, attrs: dict) -> dict:
        cid = attrs.get("challenge_id") or attrs.get("challengeId")
        if not cid:
            raise serializers.ValidationError({"challenge_id": "Identifiant de vérification manquant."})
        attrs["challenge_id"] = str(cid)
        return attrs


class ProfilTelephoneDemanderOtpSerializer(serializers.Serializer):
    phone = serializers.CharField(max_length=40)
    country_code = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    countryCode = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")


class ProfilTelephoneVerifierOtpSerializer(VerifierOtpTelephoneSerializer):
    pass


class VerifierInvitationSerializer(serializers.Serializer):
    code_or_email = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    codeOrEmail = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")

    def validate(self, attrs: dict) -> dict:
        cle = (attrs.get("code_or_email") or attrs.get("codeOrEmail") or "").strip()
        if not cle:
            raise serializers.ValidationError({"code_or_email": "Le code d'invitation ou courriel est requis."})
        attrs["code_or_email"] = cle
        return attrs


class RepondreInvitationSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=["accepter", "refuser"])


class AccepterInvitationSerializer(serializers.Serializer):
    code_or_email = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    codeOrEmail = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    full_name = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    fullName = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    email = serializers.EmailField(required=False, allow_blank=True, default="")
    username = serializers.CharField(max_length=50, required=False, allow_blank=True, default="")
    phone = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    country_code = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    countryCode = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    language = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    password = serializers.CharField(min_length=6, write_only=True)
    two_factor_enabled = serializers.BooleanField(required=False, default=False)
    twoFactorEnabled = serializers.BooleanField(required=False, default=False)

    def validate_email(self, value: str) -> str:
        return (value or "").strip().lower()

    def validate_username(self, value: str) -> str:
        val = (value or "").strip()
        if not val:
            return ""
        return valider_format_username(val)

    def validate(self, attrs: dict) -> dict:
        cle = (attrs.get("code_or_email") or attrs.get("codeOrEmail") or "").strip()
        if not cle:
            raise serializers.ValidationError({"code_or_email": "Le code d'invitation ou courriel est requis."})
        attrs["code_or_email"] = cle
        attrs["full_name"] = (attrs.get("full_name") or attrs.get("fullName") or "").strip()
        attrs["email"] = (attrs.get("email") or "").strip().lower()
        attrs["two_factor_enabled"] = bool(attrs.get("two_factor_enabled") or attrs.get("twoFactorEnabled"))
        return attrs


class GoogleAuthSerializer(serializers.Serializer):
    id_token = serializers.CharField()
    flow = serializers.ChoiceField(choices=["login", "register", "invite"], default="login")
    invitation_code = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")
    phone = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    country_code = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    countryCode = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    company_name = serializers.CharField(max_length=180, required=False, allow_blank=True, default="")
    sector = serializers.ChoiceField(choices=Entreprise.Secteur.choices, default=Entreprise.Secteur.COMMERCE)
    country = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")
    company_country_code = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    companyCountryCode = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    city = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")
    primary_currency = serializers.CharField(max_length=3, required=False, allow_blank=True, default="")
    nif = serializers.CharField(max_length=60, required=False, allow_blank=True, default="")
    locale = serializers.CharField(max_length=16, required=False, allow_blank=True, default="")
    language = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    timezone = serializers.CharField(max_length=64, required=False, allow_blank=True, default="")
    date_format = serializers.CharField(max_length=16, required=False, allow_blank=True, default="")
    dateFormat = serializers.CharField(max_length=16, required=False, allow_blank=True, default="")
    country_pack_code = serializers.CharField(max_length=32, required=False, allow_blank=True, default="")
    countryPackCode = serializers.CharField(max_length=32, required=False, allow_blank=True, default="")
    accounting_standard = serializers.CharField(max_length=32, required=False, allow_blank=True, default="")
    accountingStandard = serializers.CharField(max_length=32, required=False, allow_blank=True, default="")
    tax_id_label = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    taxIdLabel = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    indirect_tax_label = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    indirectTaxLabel = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    tax_authority_name = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")
    taxAuthorityName = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")
    fiscal_year_start_month = serializers.IntegerField(min_value=1, max_value=12, required=False, default=None, allow_null=True)
    plan_tier = serializers.ChoiceField(
        choices=MembreEntreprise.Formule.choices,
        required=False,
        default=MembreEntreprise.Formule.ESSAI_30J,
    )
    plan_code = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    planCode = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")
    modality = serializers.ChoiceField(
        choices=["gratuit", "essai", "achat"],
        required=False,
        allow_blank=True,
        default="",
    )
    billing_cycle = serializers.ChoiceField(
        choices=["aucun", "mensuel", "annuel"],
        required=False,
        allow_blank=True,
        default="",
    )
    billingCycle = serializers.ChoiceField(
        choices=["aucun", "mensuel", "annuel"],
        required=False,
        allow_blank=True,
        default="",
    )
    idempotency_key = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")
    idempotencyKey = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")
    two_factor_enabled = serializers.BooleanField(required=False, default=False)

    def validate_primary_currency(self, value: str) -> str:
        norm = (value or "").strip().upper()
        if not norm:
            return ""
        if not est_devise_valide_iso(norm):
            raise serializers.ValidationError("Code devise ISO 4217 invalide (3 lettres requises).")
        return norm


class DefinirMotDePasseSerializer(serializers.Serializer):
    current_password = serializers.CharField(required=False, allow_blank=True, default="", write_only=True)
    currentPassword = serializers.CharField(required=False, allow_blank=True, default="", write_only=True)
    new_password = serializers.CharField(min_length=8, required=False, allow_blank=True, default="", write_only=True)
    newPassword = serializers.CharField(min_length=8, required=False, allow_blank=True, default="", write_only=True)
    revoke_other_sessions = serializers.BooleanField(required=False, default=False)
    revokeOtherSessions = serializers.BooleanField(required=False, default=False)

    def validate(self, attrs: dict) -> dict:
        curr = attrs.get("current_password") or attrs.get("currentPassword") or ""
        new_pwd = attrs.get("new_password") or attrs.get("newPassword") or ""
        if len(new_pwd) < 8:
            raise serializers.ValidationError({"new_password": "Le nouveau mot de passe doit contenir au moins 8 caractères."})
        attrs["current_password"] = curr
        attrs["new_password"] = new_pwd
        attrs["revoke_other_sessions"] = bool(attrs.get("revoke_other_sessions") or attrs.get("revokeOtherSessions"))
        return attrs


class DemanderReinitialisationMotDePasseSerializer(serializers.Serializer):
    identifier = serializers.CharField(max_length=160)
    channel = serializers.ChoiceField(choices=["auto", "email", "sms"], required=False, default="auto")
    country_code = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")
    countryCode = serializers.CharField(max_length=8, required=False, allow_blank=True, default="")

    def validate(self, attrs: dict) -> dict:
        attrs["identifier"] = (attrs.get("identifier") or "").strip()
        if not attrs["identifier"]:
            raise serializers.ValidationError({"identifier": "Veuillez saisir votre e-mail, identifiant ou téléphone."})
        attrs["country_code"] = (attrs.get("countryCode") or attrs.get("country_code") or "").strip().upper()
        return attrs


class RenvoyerReinitialisationMotDePasseSerializer(serializers.Serializer):
    challenge_id = serializers.UUIDField(required=False)
    challengeId = serializers.UUIDField(required=False)

    def validate(self, attrs: dict) -> dict:
        cid = attrs.get("challenge_id") or attrs.get("challengeId")
        if not cid:
            raise serializers.ValidationError({"challenge_id": "Identifiant de réinitialisation manquant."})
        attrs["challenge_id"] = str(cid)
        return attrs


class ConfirmerReinitialisationMotDePasseSerializer(serializers.Serializer):
    challenge_id = serializers.UUIDField(required=False)
    challengeId = serializers.UUIDField(required=False)
    code = serializers.CharField(max_length=12)
    new_password = serializers.CharField(min_length=8, required=False, allow_blank=True, default="", write_only=True)
    newPassword = serializers.CharField(min_length=8, required=False, allow_blank=True, default="", write_only=True)
    confirm_password = serializers.CharField(required=False, allow_blank=True, default="", write_only=True)
    confirmPassword = serializers.CharField(required=False, allow_blank=True, default="", write_only=True)

    def validate(self, attrs: dict) -> dict:
        cid = attrs.get("challenge_id") or attrs.get("challengeId")
        if not cid:
            raise serializers.ValidationError({"challenge_id": "Identifiant de réinitialisation manquant."})
        new_pwd = attrs.get("new_password") or attrs.get("newPassword") or ""
        confirm_pwd = attrs.get("confirm_password") or attrs.get("confirmPassword") or ""
        if len(new_pwd) < 8:
            raise serializers.ValidationError({"new_password": "Le nouveau mot de passe doit contenir au moins 8 caractères."})
        if confirm_pwd and new_pwd != confirm_pwd:
            raise serializers.ValidationError({"confirm_password": "Les deux mots de passe ne correspondent pas."})
        attrs["challenge_id"] = str(cid)
        attrs["new_password"] = new_pwd
        return attrs


class AdminReinitialiserMotDePasseMembreSerializer(serializers.Serializer):
    mode = serializers.ChoiceField(choices=["temp_password", "send_reset"], default="temp_password")
    temporary_password = serializers.CharField(required=False, allow_blank=True, default="", write_only=True)
    temporaryPassword = serializers.CharField(required=False, allow_blank=True, default="", write_only=True)
    must_change_password = serializers.BooleanField(required=False, default=True)
    mustChangePassword = serializers.BooleanField(required=False, default=True)
    revoke_sessions = serializers.BooleanField(required=False, default=True)
    revokeSessions = serializers.BooleanField(required=False, default=True)
    channel = serializers.ChoiceField(choices=["auto", "email", "sms"], required=False, default="auto")

    def validate(self, attrs: dict) -> dict:
        temp_pwd = attrs.get("temporary_password") or attrs.get("temporaryPassword") or ""
        if attrs.get("mode") == "temp_password" and len(temp_pwd) < 8:
            raise serializers.ValidationError(
                {"temporary_password": "Le mot de passe temporaire doit contenir au moins 8 caractères."}
            )
        attrs["temporary_password"] = temp_pwd
        attrs["must_change_password"] = bool(
            attrs.get("must_change_password") if "must_change_password" in self.initial_data else attrs.get("mustChangePassword", True)
        )
        attrs["revoke_sessions"] = bool(
            attrs.get("revoke_sessions") if "revoke_sessions" in self.initial_data else attrs.get("revokeSessions", True)
        )
        return attrs


class AdminCreerMembreDirectSerializer(serializers.Serializer):
    full_name = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    fullName = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    name = serializers.CharField(max_length=160, required=False, allow_blank=True, default="")
    email = serializers.EmailField()
    username = serializers.CharField(max_length=50, required=False, allow_blank=True, default="")
    role = serializers.ChoiceField(choices=MembreEntreprise.Role.choices, default=MembreEntreprise.Role.COMPTABLE)
    temporary_password = serializers.CharField(required=False, allow_blank=True, default="", write_only=True)
    temporaryPassword = serializers.CharField(required=False, allow_blank=True, default="", write_only=True)
    must_change_password = serializers.BooleanField(required=False, default=True)
    mustChangePassword = serializers.BooleanField(required=False, default=True)

    def validate_email(self, value: str) -> str:
        return (value or "").strip().lower()

    def validate_username(self, value: str) -> str:
        val = (value or "").strip()
        if not val:
            return ""
        return valider_format_username(val)

    def validate(self, attrs: dict) -> dict:
        nom = (attrs.get("full_name") or attrs.get("fullName") or attrs.get("name") or "").strip()
        if not nom:
            raise serializers.ValidationError({"full_name": "Le nom complet est obligatoire."})
        temp_pwd = attrs.get("temporary_password") or attrs.get("temporaryPassword") or ""
        if len(temp_pwd) < 8:
            raise serializers.ValidationError(
                {"temporary_password": "Définissez un mot de passe initial d'au moins 8 caractères."}
            )
        attrs["full_name"] = nom
        attrs["temporary_password"] = temp_pwd
        attrs["must_change_password"] = bool(
            attrs.get("must_change_password") if "must_change_password" in self.initial_data else attrs.get("mustChangePassword", True)
        )
        return attrs

