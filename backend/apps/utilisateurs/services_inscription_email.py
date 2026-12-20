"""OTP par e-mail avant la création d'un compte d'entreprise."""
from datetime import timedelta
import hashlib
import hmac
import logging
import secrets
import uuid

from django.conf import settings
from django.core.mail import send_mail
from django.db import transaction
from django.utils import timezone

from apps.noyau.utils_timezone import normaliser_langue
from .models import DefiOtpInscriptionEmail, Utilisateur
from .services_otp import (
    enregistrer_evenement_limite,
    generer_code_6_chiffres,
    hacher_otp,
    verifier_empreinte_otp,
    verifier_limite,
)

logger = logging.getLogger(__name__)


class ErreurCooldownOtpEmail(Exception):
    def __init__(self, challenge_id: str, retry_after_seconds: int) -> None:
        super().__init__("Un code vient d'être envoyé. Veuillez patienter avant de réessayer.")
        self.challenge_id = challenge_id
        self.retry_after_seconds = retry_after_seconds


class ErreurEmailInscriptionDejaUtilise(Exception):
    pass


class ErreurFournisseurEmailNonConfigure(Exception):
    pass


class ErreurEnvoiOtpEmail(Exception):
    pass


def _email_provider_configured() -> bool:
    backend = str(getattr(settings, "EMAIL_BACKEND", "") or "")
    host = str(getattr(settings, "EMAIL_HOST", "") or "").strip()
    return bool(host) or backend in {
        "django.core.mail.backends.console.EmailBackend",
        "django.core.mail.backends.locmem.EmailBackend",
    }


def _message_otp(code: str, full_name: str, ttl_minutes: int, language: str) -> tuple[str, str]:
    name = (full_name or "").strip()
    lang = normaliser_langue(language)
    if lang == "en":
        subject = "ClairLivre — Verify your email"
        greeting = f"Hello {name}," if name else "Hello,"
        body = (
            f"{greeting}\n\nYour ClairLivre verification code is {code}.\n"
            f"It expires in {ttl_minutes} minute(s) and can only be used once.\n\n"
            "If you did not request this code, you can ignore this message."
        )
    elif lang == "es":
        subject = "ClairLivre — Verifica tu correo electrónico"
        greeting = f"Hola {name}," if name else "Hola,"
        body = (
            f"{greeting}\n\nTu código de verificación de ClairLivre es {code}.\n"
            f"Caduca en {ttl_minutes} minuto(s) y solo puede utilizarse una vez.\n\n"
            "Si no solicitaste este código, puedes ignorar este mensaje."
        )
    elif lang == "ht":
        subject = "ClairLivre — Verifye adrès imèl ou"
        greeting = f"Bonjou {name}," if name else "Bonjou,"
        body = (
            f"{greeting}\n\nKòd verifikasyon ClairLivre ou se {code}.\n"
            f"Li ekspire nan {ttl_minutes} minit epi li ka itilize yon sèl fwa.\n\n"
            "Si ou pa t mande kòd sa a, ou ka inyore mesaj sa a."
        )
    else:
        subject = "ClairLivre — Vérifiez votre adresse e-mail"
        greeting = f"Bonjour {name}," if name else "Bonjour,"
        body = (
            f"{greeting}\n\nVotre code de vérification ClairLivre est : {code}.\n"
            f"Il expire dans {ttl_minutes} minute(s) et ne peut être utilisé qu'une seule fois.\n\n"
            "Si vous n'êtes pas à l'origine de cette demande, vous pouvez ignorer ce message."
        )
    return subject, body


def creer_et_envoyer_otp_email_inscription(
    *,
    email: str,
    full_name: str,
    request_ip: str,
    language: str,
) -> dict:
    ttl = max(60, int(getattr(settings, "SIGNUP_EMAIL_OTP_TTL_SECONDS", 900) or 900))
    cooldown = max(15, int(getattr(settings, "OTP_RESEND_COOLDOWN_SECONDS", 60) or 60))
    max_attempts = max(1, int(getattr(settings, "OTP_MAX_ATTEMPTS", 5) or 5))
    rate_limit_ip = max(1, int(getattr(settings, "AUTH_RATE_LIMIT_IP_15M", 20) or 20))
    rate_limit_email = max(1, int(getattr(settings, "SIGNUP_EMAIL_OTP_RATE_LIMIT_EMAIL_15M", 6) or 6))

    verifier_limite("signup_email_ip", request_ip, rate_limit_ip)
    verifier_limite("signup_email_addr", email, rate_limit_email)
    enregistrer_evenement_limite("signup_email_ip", request_ip)
    enregistrer_evenement_limite("signup_email_addr", email)

    if Utilisateur.objects.filter(email__iexact=email).exists():
        raise ErreurEmailInscriptionDejaUtilise

    maintenant = timezone.now()
    with transaction.atomic():
        defi_existant = (
            DefiOtpInscriptionEmail.objects.filter(
                email__iexact=email,
                invalidated_at__isnull=True,
                code_used_at__isnull=True,
                expires_at__gt=maintenant,
            )
            .order_by("-created_at")
            .first()
        )
        if defi_existant and defi_existant.resend_available_at > maintenant:
            restant = max(1, int((defi_existant.resend_available_at - maintenant).total_seconds()))
            raise ErreurCooldownOtpEmail(str(defi_existant.challenge_id), restant)

        DefiOtpInscriptionEmail.objects.filter(
            email__iexact=email,
            invalidated_at__isnull=True,
            proof_used_at__isnull=True,
        ).update(invalidated_at=maintenant)

        challenge_uuid = uuid.uuid4()
        code = generer_code_6_chiffres()
        salt = secrets.token_hex(16)
        defi = DefiOtpInscriptionEmail.objects.create(
            challenge_id=challenge_uuid,
            email=email,
            code_hash=hacher_otp(f"signup_email:{challenge_uuid}", salt, code),
            salt=salt,
            expires_at=maintenant + timedelta(seconds=ttl),
            max_attempts=max_attempts,
            resend_available_at=maintenant + timedelta(seconds=cooldown),
            request_ip=(request_ip or "")[:64],
        )

    provider_configured = _email_provider_configured()
    if not provider_configured:
        if settings.DEBUG:
            return {
                "challengeId": str(defi.challenge_id),
                "expiresInSeconds": ttl,
                "resendCooldownSeconds": cooldown,
                "emailSent": False,
                "providerConfigured": False,
                "devCode": code,
            }
        defi.invalidated_at = timezone.now()
        defi.save(update_fields=["invalidated_at"])
        raise ErreurFournisseurEmailNonConfigure

    sujet, corps = _message_otp(code, full_name, max(1, ttl // 60), language)
    try:
        envoyes = send_mail(
            subject=sujet,
            message=corps,
            from_email=getattr(
                settings,
                "DEFAULT_FROM_EMAIL",
                "ClairLivre <noreply@clairlivre.pythonanywhere.com>",
            ),
            recipient_list=[email],
            fail_silently=False,
        )
        if not envoyes:
            raise ErreurEnvoiOtpEmail
    except Exception as exc:
        DefiOtpInscriptionEmail.objects.filter(pk=defi.pk).update(invalidated_at=timezone.now())
        logger.exception("[SignupEmailOTP] Échec d'envoi SMTP.")
        if isinstance(exc, ErreurEnvoiOtpEmail):
            raise
        raise ErreurEnvoiOtpEmail from exc

    return {
        "challengeId": str(defi.challenge_id),
        "expiresInSeconds": ttl,
        "resendCooldownSeconds": cooldown,
        "emailSent": True,
        "providerConfigured": True,
    }


@transaction.atomic
def valider_otp_email_inscription(
    *,
    challenge_id: str,
    email: str,
    code: str,
    request_ip: str,
) -> tuple[bool, str, DefiOtpInscriptionEmail | None, str | None]:
    verifier_limite(
        "signup_email_verify_ip",
        request_ip,
        max(1, int(getattr(settings, "AUTH_RATE_LIMIT_IP_15M", 20) or 20)),
    )
    verifier_limite("signup_email_verify_addr", email, 10)
    enregistrer_evenement_limite("signup_email_verify_ip", request_ip)
    enregistrer_evenement_limite("signup_email_verify_addr", email)

    code_net = "".join(caractere for caractere in (code or "") if caractere.isdigit())
    if len(code_net) != 6:
        return False, "Saisissez un code de vérification à 6 chiffres.", None, None

    try:
        challenge_uuid = uuid.UUID(str(challenge_id))
    except (ValueError, TypeError):
        return False, "Code de vérification invalide ou expiré.", None, None

    defi = (
        DefiOtpInscriptionEmail.objects.select_for_update()
        .filter(challenge_id=challenge_uuid, email__iexact=email)
        .first()
    )
    if not defi:
        return False, "Code de vérification introuvable pour cette adresse courriel.", None, None

    maintenant = timezone.now()
    if defi.invalidated_at is not None:
        return False, "Ce code a été remplacé ou révoqué. Demandez un nouveau code.", defi, None
    if defi.code_used_at is not None:
        return False, "Ce code de vérification a déjà été utilisé.", defi, None
    if maintenant > defi.expires_at:
        return False, "Ce code de vérification a expiré. Demandez un nouveau code.", defi, None
    if defi.attempts_count >= defi.max_attempts:
        return False, "Nombre maximal de tentatives atteint. Demandez un nouveau code.", defi, None

    if not verifier_empreinte_otp(
        f"signup_email:{defi.challenge_id}",
        defi.salt,
        code_net,
        defi.code_hash,
    ):
        defi.attempts_count += 1
        fields = ["attempts_count"]
        if defi.attempts_count >= defi.max_attempts:
            defi.invalidated_at = maintenant
            fields.append("invalidated_at")
        defi.save(update_fields=fields)
        restant = max(0, defi.max_attempts - defi.attempts_count)
        if restant == 0:
            return False, "Code incorrect. Nombre maximal de tentatives atteint.", defi, None
        return False, f"Code de vérification incorrect ({restant} tentative(s) restante(s)).", defi, None

    preuve = secrets.token_urlsafe(24)
    delai_preuve = max(300, int(getattr(settings, "SIGNUP_EMAIL_PROOF_TTL_SECONDS", 3600) or 3600))
    defi.code_used_at = maintenant
    defi.verified_at = maintenant
    defi.proof_hash = hacher_preuve_email_inscription(preuve)
    defi.proof_expires_at = maintenant + timedelta(seconds=delai_preuve)
    defi.save(update_fields=["code_used_at", "verified_at", "proof_hash", "proof_expires_at"])
    return True, "", defi, preuve


def hacher_preuve_email_inscription(preuve: str) -> str:
    return hashlib.sha256(preuve.encode("utf-8")).hexdigest()


def verrouiller_preuve_email_inscription(
    *,
    challenge_id: str,
    email: str,
    preuve: str,
) -> DefiOtpInscriptionEmail | None:
    try:
        challenge_uuid = uuid.UUID(str(challenge_id))
    except (ValueError, TypeError):
        return None

    defi = (
        DefiOtpInscriptionEmail.objects.select_for_update()
        .filter(challenge_id=challenge_uuid, email__iexact=email)
        .first()
    )
    if (
        not defi
        or defi.invalidated_at is not None
        or defi.code_used_at is None
        or defi.verified_at is None
        or defi.proof_used_at is not None
        or defi.proof_expires_at is None
        or defi.proof_expires_at <= timezone.now()
        or not defi.proof_hash
        or not hmac.compare_digest(defi.proof_hash, hacher_preuve_email_inscription(preuve))
    ):
        return None
    return defi
