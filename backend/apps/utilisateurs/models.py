"""Modèles utilisateurs, appartenances RBAC multi-entreprises et invitations."""
import re
import secrets
import unicodedata
import uuid
from django.contrib.auth.models import AbstractUser, BaseUserManager
from django.db import models
from django.utils import timezone
from apps.noyau.models import Entreprise


MOTIF_CARACTERES_USERNAME_INTERDITS = re.compile(r"[^a-zA-Z0-9._-]+")
LONGUEUR_MAX_USERNAME = 50
LONGUEUR_MIN_USERNAME = 3


def normaliser_base_username(valeur: str) -> str:
    """Extrait la partie locale avant '@' et nettoie les caractères non autorisés."""
    local = (valeur or "").split("@", 1)[0].strip().lower()
    sans_accents = unicodedata.normalize("NFKD", local).encode("ascii", "ignore").decode("ascii")
    nettoye = MOTIF_CARACTERES_USERNAME_INTERDITS.sub("", sans_accents)
    nettoye = nettoye.strip("._-")
    if not nettoye:
        nettoye = "user"
    elif len(nettoye) < LONGUEUR_MIN_USERNAME:
        nettoye = nettoye.ljust(LONGUEUR_MIN_USERNAME, "0")
    return nettoye[:LONGUEUR_MAX_USERNAME]


def generer_username_depuis_email(
    model_cls,
    email: str,
    *,
    using: str | None = None,
    exclude_pk=None,
) -> str:
    """Génère un nom d'utilisateur unique à partir du préfixe e-mail (suffixes 1, 2, ...)."""
    base = normaliser_base_username(email)
    manager = model_cls.objects.using(using) if using else model_cls.objects
    qs = manager.all()
    if exclude_pk is not None:
        qs = qs.exclude(pk=exclude_pk)
    if not qs.filter(username__iexact=base).exists():
        return base
    suffix = 1
    while True:
        suffix_str = str(suffix)
        candidat = f"{base[: LONGUEUR_MAX_USERNAME - len(suffix_str)]}{suffix_str}"
        if not qs.filter(username__iexact=candidat).exists():
            return candidat
        suffix += 1


class GestionnaireUtilisateur(BaseUserManager):
    use_in_migrations = True

    def _create_user(self, email: str, password: str | None, **extra_fields):
        if not email:
            raise ValueError("L'adresse courriel est obligatoire.")
        email_norm = self.normalize_email(email).lower()
        username_brut = (extra_fields.pop("username", None) or "").strip()
        if not username_brut or "@" in username_brut:
            username_final = generer_username_depuis_email(
                self.model,
                email_norm,
                using=self._db,
            )
        else:
            username_final = username_brut
        user = self.model(email=email_norm, username=username_final, **extra_fields)
        if password:
            user.set_password(password)
        else:
            user.set_unusable_password()
        user.save(using=self._db)
        return user

    def create_user(self, email: str, password: str | None = None, **extra_fields):
        extra_fields.setdefault("is_staff", False)
        extra_fields.setdefault("is_superuser", False)
        return self._create_user(email, password, **extra_fields)

    def create_superuser(self, email: str, password: str, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        extra_fields.setdefault("email_verified", True)
        extra_fields.setdefault("email_verified_at", timezone.now())
        return self._create_user(email, password, **extra_fields)


class Utilisateur(AbstractUser):
    class FournisseurAuth(models.TextChoices):
        LOCAL = "local", "Identifiant local"
        GOOGLE = "google", "Google OAuth 2.0"

    class RolePlateforme(models.TextChoices):
        AUCUN = "", "Aucun"
        SUPPORT = "support", "Support"
        FINANCE = "finance", "Finance"
        TECHNIQUE = "technique", "Technique"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email = models.EmailField(unique=True)
    full_name = models.CharField(max_length=160)
    avatar_data_url = models.TextField(blank=True, default="")
    job_title = models.CharField(max_length=120, blank=True, default="")
    phone = models.CharField(max_length=60, blank=True, default="")
    phone_e164 = models.CharField(max_length=24, unique=True, null=True, blank=True, default=None, db_index=True)
    phone_verified = models.BooleanField(default=False)
    phone_verified_at = models.DateTimeField(null=True, blank=True)
    email_verified = models.BooleanField(default=True, db_index=True)
    email_verified_at = models.DateTimeField(null=True, blank=True)
    bio = models.TextField(blank=True, default="")
    two_factor_enabled = models.BooleanField(default=False)
    two_factor_method = models.CharField(max_length=16, blank=True, default="email_otp")
    two_factor_enrolled_at = models.DateTimeField(null=True, blank=True)
    require_2fa_setup = models.BooleanField(default=False)
    platform_role = models.CharField(
        max_length=24,
        choices=RolePlateforme.choices,
        blank=True,
        default="",
        db_index=True,
    )
    auth_provider = models.CharField(max_length=16, choices=FournisseurAuth.choices, default=FournisseurAuth.LOCAL)
    google_sub = models.CharField(max_length=255, blank=True, default="", db_index=True)
    google_email = models.EmailField(blank=True, default="")
    google_picture_url = models.URLField(max_length=2048, blank=True, default="")
    password_updated_at = models.DateTimeField(null=True, blank=True)
    must_change_password = models.BooleanField(default=False)
    credential_version = models.PositiveIntegerField(default=0)
    preferred_language = models.CharField(max_length=8, blank=True, default="")
    has_used_free_trial = models.BooleanField(default=False, db_index=True)
    free_trial_used_at = models.DateTimeField(null=True, blank=True)
    last_active_company = models.ForeignKey(Entreprise, null=True, blank=True, on_delete=models.SET_NULL)

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["full_name"]

    objects = GestionnaireUtilisateur()

    def __str__(self) -> str:
        return f"{self.full_name} ({self.email})"


class CodeVerificationSMS(models.Model):
    """Défi OTP SMS haché en HMAC-SHA256 avec expiration, usage unique et plafond de tentatives."""

    class Objectif(models.TextChoices):
        CONNEXION = "login", "Connexion par téléphone"
        VERIFICATION_PROFIL = "verify_phone", "Vérification du numéro sur le profil"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    utilisateur = models.ForeignKey(Utilisateur, on_delete=models.CASCADE, related_name="codes_sms")
    challenge_id = models.UUIDField(default=uuid.uuid4, unique=True, db_index=True)
    purpose = models.CharField(max_length=24, choices=Objectif.choices, default=Objectif.CONNEXION)
    phone_e164 = models.CharField(max_length=24, db_index=True)
    code_hash = models.CharField(max_length=64)
    salt = models.CharField(max_length=32)
    expires_at = models.DateTimeField(db_index=True)
    used_at = models.DateTimeField(null=True, blank=True)
    invalidated_at = models.DateTimeField(null=True, blank=True)
    attempts_count = models.PositiveSmallIntegerField(default=0)
    max_attempts = models.PositiveSmallIntegerField(default=5)
    resend_available_at = models.DateTimeField()
    request_ip = models.CharField(max_length=64, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Code de vérification SMS"
        verbose_name_plural = "Codes de vérification SMS"
        indexes = [
            models.Index(fields=["utilisateur", "purpose", "created_at"]),
        ]

    def est_actif(self) -> bool:
        now = timezone.now()
        return (
            self.used_at is None
            and self.invalidated_at is None
            and self.attempts_count < self.max_attempts
            and now <= self.expires_at
        )


class JournalLimiteAuth(models.Model):
    """Journal persistant des tentatives d'authentification et d'envoi SMS (compatible multi-workers WSGI)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    scope = models.CharField(max_length=32, db_index=True)
    key_hash = models.CharField(max_length=64, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        indexes = [
            models.Index(fields=["scope", "key_hash", "created_at"]),
        ]


class MembreEntreprise(models.Model):
    """Association utilisateur <-> entreprise avec l'un des 9 rôles ClairLivre."""

    class Role(models.TextChoices):
        PROPRIETAIRE = "Propriétaire", "Propriétaire"
        ADMINISTRATEUR = "Administrateur", "Administrateur"
        COMPTABLE = "Comptable", "Comptable"
        GESTIONNAIRE_VENTES = "Gestionnaire de ventes", "Gestionnaire de ventes"
        GESTIONNAIRE_ACHATS = "Gestionnaire d'achats", "Gestionnaire d'achats"
        CAISSIER = "Caissier", "Caissier"
        EMPLOYE = "Employé", "Employé"
        LECTURE_SEULE = "Lecture seule", "Lecture seule"
        COMPTABLE_EXTERNE = "Comptable externe", "Comptable externe"

    class Formule(models.TextChoices):
        ESSAI_30J = "essai_30j", "Essai 30 jours"
        GRATUIT_LIMITE = "gratuit_limite", "Gratuit limité"
        PRO = "pro", "Pro PME"
        INVITATION = "invitation", "Invitation"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    utilisateur = models.ForeignKey(Utilisateur, on_delete=models.CASCADE, related_name="appartenances")
    entreprise = models.ForeignKey(Entreprise, on_delete=models.CASCADE, related_name="membres")
    role = models.CharField(max_length=40, choices=Role.choices, default=Role.EMPLOYE)
    approval_limit_cents = models.BigIntegerField(null=True, blank=True)
    plan_tier = models.CharField(max_length=24, choices=Formule.choices, default=Formule.ESSAI_30J)
    is_active = models.BooleanField(default=True)
    joined_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = [("utilisateur", "entreprise")]
        verbose_name = "Membre d'entreprise"
        verbose_name_plural = "Membres d'entreprise"


class InvitationUtilisateur(models.Model):
    class Statut(models.TextChoices):
        EN_ATTENTE = "en_attente", "En attente"
        ACCEPTEE = "acceptée", "Acceptée"
        REFUSEE = "refusée", "Refusée"
        REVOQUEE = "révoquée", "Révoquée"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    entreprise = models.ForeignKey(Entreprise, on_delete=models.CASCADE, related_name="invitations")
    code = models.CharField(max_length=40, unique=True)
    email = models.EmailField()
    recipient_name = models.CharField(max_length=160)
    role = models.CharField(max_length=40, choices=MembreEntreprise.Role.choices)
    invited_by_name = models.CharField(max_length=160)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    status = models.CharField(max_length=16, choices=Statut.choices, default=Statut.EN_ATTENTE)
    accepted_at = models.DateTimeField(null=True, blank=True)

    def save(self, *args, **kwargs):
        self.email = (self.email or "").strip().lower()
        self.code = (self.code or "").strip().upper()
        self.recipient_name = (self.recipient_name or "").strip()
        if self.expires_at and timezone.is_naive(self.expires_at):
            self.expires_at = timezone.make_aware(self.expires_at, timezone.get_current_timezone())
        super().save(*args, **kwargs)

    @classmethod
    def generer_code(cls) -> str:
        return f"INV-{secrets.token_hex(3).upper()}"

    def est_expiree(self) -> bool:
        if not self.expires_at:
            return False
        exp = self.expires_at
        if timezone.is_naive(exp):
            exp = timezone.make_aware(exp, timezone.get_current_timezone())
        return timezone.now() > exp


class DefiReinitialisationMotDePasse(models.Model):
    """Défi OTP haché pour réinitialisation de mot de passe (e-mail ou SMS)."""

    class Canal(models.TextChoices):
        EMAIL = "email", "Courriel"
        SMS = "sms", "SMS"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    utilisateur = models.ForeignKey(
        Utilisateur,
        on_delete=models.CASCADE,
        related_name="defis_reinitialisation_mdp",
    )
    challenge_id = models.UUIDField(default=uuid.uuid4, unique=True, db_index=True)
    channel = models.CharField(max_length=12, choices=Canal.choices, default=Canal.EMAIL)
    destination_masked = models.CharField(max_length=160, blank=True, default="")
    code_hash = models.CharField(max_length=64)
    salt = models.CharField(max_length=32)
    expires_at = models.DateTimeField(db_index=True)
    used_at = models.DateTimeField(null=True, blank=True)
    invalidated_at = models.DateTimeField(null=True, blank=True)
    attempts_count = models.PositiveSmallIntegerField(default=0)
    max_attempts = models.PositiveSmallIntegerField(default=5)
    resend_available_at = models.DateTimeField()
    request_ip = models.CharField(max_length=64, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Défi de réinitialisation de mot de passe"
        verbose_name_plural = "Défis de réinitialisation de mot de passe"
        indexes = [
            models.Index(fields=["utilisateur", "created_at"]),
        ]


class JetonVerificationEmail(models.Model):
    """Jeton haché (SHA-256) à usage unique et durée limitée pour confirmer une adresse e-mail."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    utilisateur = models.ForeignKey(
        Utilisateur,
        on_delete=models.CASCADE,
        related_name="jetons_verification_email",
    )
    email = models.EmailField()
    token_hash = models.CharField(max_length=64, unique=True, db_index=True)
    expires_at = models.DateTimeField(db_index=True)
    used_at = models.DateTimeField(null=True, blank=True)
    invalidated_at = models.DateTimeField(null=True, blank=True)
    resend_available_at = models.DateTimeField()
    request_ip = models.CharField(max_length=64, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Jeton de vérification e-mail"
        verbose_name_plural = "Jetons de vérification e-mail"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["utilisateur", "created_at"]),
        ]

    def __str__(self) -> str:
        etat = "utilisé" if self.used_at else ("invalidé" if self.invalidated_at else "actif")
        return f"{self.email} ({etat})"


class DefiOtpInscriptionEmail(models.Model):
    """Défi OTP pré-inscription avec code et preuve d'inscription stockés uniquement hachés."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    challenge_id = models.UUIDField(default=uuid.uuid4, unique=True, db_index=True)
    email = models.EmailField(db_index=True)
    code_hash = models.CharField(max_length=64)
    salt = models.CharField(max_length=32)
    expires_at = models.DateTimeField(db_index=True)
    code_used_at = models.DateTimeField(null=True, blank=True)
    invalidated_at = models.DateTimeField(null=True, blank=True)
    attempts_count = models.PositiveSmallIntegerField(default=0)
    max_attempts = models.PositiveSmallIntegerField(default=5)
    resend_available_at = models.DateTimeField()
    request_ip = models.CharField(max_length=64, blank=True, default="")
    verified_at = models.DateTimeField(null=True, blank=True)
    proof_hash = models.CharField(max_length=64, blank=True, default="")
    proof_expires_at = models.DateTimeField(null=True, blank=True)
    proof_used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Défi OTP d'inscription par e-mail"
        verbose_name_plural = "Défis OTP d'inscription par e-mail"
        indexes = [
            models.Index(fields=["email", "created_at"]),
        ]

    def __str__(self) -> str:
        etat = "utilisé" if self.proof_used_at else ("invalidé" if self.invalidated_at else "actif")
        return f"{self.email} ({etat})"


class SessionActivePlateforme(models.Model):
    """Journal des sessions actives pour supervision plateforme et révocation forcée."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    utilisateur = models.ForeignKey(
        Utilisateur,
        on_delete=models.CASCADE,
        related_name="sessions_actives",
    )
    session_token_id = models.CharField(max_length=80, unique=True, db_index=True)
    ip_address = models.CharField(max_length=64, blank=True, default="")
    user_agent = models.CharField(max_length=255, blank=True, default="")
    is_active = models.BooleanField(default=True, db_index=True)
    last_seen_at = models.DateTimeField(default=timezone.now)
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_by_name = models.CharField(max_length=160, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Session active"
        verbose_name_plural = "Sessions actives"
        ordering = ["-last_seen_at"]


class TentativeConnexionEchouee(models.Model):
    """Historique des connexions échouées (e-mail, IP, motif, date) pour supervision sécurité."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email = models.EmailField(db_index=True)
    utilisateur = models.ForeignKey(
        Utilisateur,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="tentatives_echouees",
    )
    ip_address = models.CharField(max_length=64, blank=True, default="")
    user_agent = models.CharField(max_length=255, blank=True, default="")
    reason = models.CharField(max_length=160, default="Identifiants invalides")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        verbose_name = "Tentative de connexion échouée"
        verbose_name_plural = "Tentatives de connexion échouées"
        ordering = ["-created_at"]




