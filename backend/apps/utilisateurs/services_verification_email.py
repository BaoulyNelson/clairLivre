"""Service de vérification d'adresse e-mail par jeton haché à usage unique (SHA-256)."""
from datetime import timedelta
import hashlib
import logging
import re
import secrets
from urllib.parse import quote, urlparse

from django.conf import settings
from django.core.mail import send_mail
from django.db import DatabaseError, transaction
from django.utils import timezone

from .models import JetonVerificationEmail, Utilisateur

logger = logging.getLogger(__name__)

REGEX_TOKEN_URLSAFE = re.compile(r"^[A-Za-z0-9_-]{24,180}$")


def verification_email_requise() -> bool:
    """Indique si la confirmation d'adresse e-mail est exigée côté serveur."""
    return bool(getattr(settings, "REQUIRE_EMAIL_VERIFICATION", False))


def _url_base_publique() -> str:
    brut = (
        getattr(settings, "PUBLIC_APP_URL", "")
        or ("http://127.0.0.1:3000" if getattr(settings, "DEBUG", False) else "https://clairlivre.pythonanywhere.com")
    ).strip().rstrip("/")
    parsed = urlparse(brut)
    if parsed.scheme in {"http", "https"} and parsed.netloc:
        return brut
    return "https://clairlivre.pythonanywhere.com"


def construire_url_verification_email(token_brut: str) -> str:
    """Construit le lien de confirmation SPA compatible avec le routeur hash (#/verifier-email)."""
    base = _url_base_publique()
    return f"{base}/#/verifier-email?token={quote(token_brut, safe='')}"


def hasher_jeton_verification(token_brut: str) -> str:
    return hashlib.sha256(token_brut.encode("utf-8")).hexdigest()


def _smtp_ou_console_disponible() -> bool:
    backend = (getattr(settings, "EMAIL_BACKEND", "") or "").strip()
    host = (getattr(settings, "EMAIL_HOST", "") or "").strip()
    if backend in {
        "django.core.mail.backends.console.EmailBackend",
        "django.core.mail.backends.locmem.EmailBackend",
    }:
        return True
    return bool(host)


def _envoyer_courriel_verification(
    *,
    destinataire: str,
    nom_complet: str,
    lien_verification: str,
    duree_heures: int,
    language: str = "fr",
) -> bool:
    if not _smtp_ou_console_disponible():
        logger.warning(
            "[EmailVerification] Aucun serveur SMTP configuré (EMAIL_HOST vide) — courriel non envoyé à %s.",
            destinataire,
        )
        return False

    nom = (nom_complet or destinataire).strip()
    lang = (language or "fr").strip().lower()[:2]
    if lang == "en":
        sujet = "ClairLivre — Confirm your email address"
        corps = (
            f"Hello {nom},\n\n"
            "Thank you for creating your ClairLivre account.\n"
            "Please confirm your email address using the one-time link below:\n\n"
            f"{lien_verification}\n\n"
            f"This link expires in {duree_heures} hour(s) and can only be used once.\n"
            "If you did not create this account, you can safely ignore this message.\n"
        )
    elif lang == "es":
        sujet = "ClairLivre — Confirma tu correo electrónico"
        corps = (
            f"Hola {nom},\n\n"
            "Gracias por crear tu cuenta en ClairLivre.\n"
            "Confirma tu dirección de correo haciendo clic en este enlace de un solo uso:\n\n"
            f"{lien_verification}\n\n"
            f"Este enlace caduca en {duree_heures} hora(s) y solo puede utilizarse una vez.\n"
            "Si no creaste esta cuenta, puedes ignorar este mensaje.\n"
        )
    elif lang == "ht":
        sujet = "ClairLivre — Konfime adrès imèl ou"
        corps = (
            f"Bonjou {nom},\n\n"
            "Mèsi dèske ou kreye kont ClairLivre ou.\n"
            "Tanpri konfime adrès imèl ou ak lyen inik sa a:\n\n"
            f"{lien_verification}\n\n"
            f"Lyen sa a ekspire nan {duree_heures} èdtan epi li ka itilize yon sèl fwa.\n"
            "Si ou pa t kreye kont sa a, ou ka inyore mesaj sa a.\n"
        )
    else:
        sujet = "ClairLivre — Confirmez votre adresse e-mail"
        corps = (
            f"Bonjour {nom},\n\n"
            "Merci d'avoir créé votre espace sur ClairLivre.\n"
            "Veuillez confirmer votre adresse e-mail en ouvrant ce lien à usage unique :\n\n"
            f"{lien_verification}\n\n"
            f"Ce lien expire dans {duree_heures} heure(s) et ne peut être utilisé qu'une seule fois.\n"
            "Si vous n'êtes pas à l'origine de cette inscription, vous pouvez ignorer ce message.\n"
        )

    try:
        envoyes = send_mail(
            subject=sujet,
            message=corps,
            from_email=getattr(
                settings,
                "DEFAULT_FROM_EMAIL",
                "ClairLivre <noreply@clairlivre.pythonanywhere.com>",
            ),
            recipient_list=[destinataire],
            fail_silently=False,
        )
        return bool(envoyes and envoyes > 0)
    except Exception as exc:
        logger.exception("[EmailVerification] Échec d'envoi SMTP vers %s : %s", destinataire, exc)
        return False


def creer_et_envoyer_verification_email(
    utilisateur: Utilisateur,
    *,
    request_ip: str = "",
    language: str = "fr",
    forcer: bool = False,
) -> dict:
    """Crée un jeton haché à usage unique, invalide les précédents et envoie le courriel de confirmation."""
    maintenant = timezone.now()
    ttl = max(300, int(getattr(settings, "EMAIL_VERIFICATION_TTL_SECONDS", 86400) or 86400))
    cooldown = max(15, int(getattr(settings, "EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS", 60) or 60))

    if not forcer:
        dernier = (
            JetonVerificationEmail.objects.filter(
                utilisateur=utilisateur,
                used_at__isnull=True,
                invalidated_at__isnull=True,
            )
            .order_by("-created_at")
            .first()
        )
        if dernier and dernier.resend_available_at and dernier.resend_available_at > maintenant:
            restant = max(1, int((dernier.resend_available_at - maintenant).total_seconds()))
            return {
                "sent": False,
                "cooldownActive": True,
                "retryAfterSeconds": restant,
                "resendCooldownSeconds": cooldown,
                "expiresInSeconds": ttl,
            }

    token_brut = secrets.token_urlsafe(32)
    token_hash = hasher_jeton_verification(token_brut)
    email_norm = (utilisateur.email or "").strip().lower()

    with transaction.atomic():
        JetonVerificationEmail.objects.filter(
            utilisateur=utilisateur,
            used_at__isnull=True,
            invalidated_at__isnull=True,
        ).update(invalidated_at=maintenant)

        JetonVerificationEmail.objects.create(
            utilisateur=utilisateur,
            email=email_norm,
            token_hash=token_hash,
            expires_at=maintenant + timedelta(seconds=ttl),
            resend_available_at=maintenant + timedelta(seconds=cooldown),
            request_ip=(request_ip or "")[:64],
        )

    lien = construire_url_verification_email(token_brut)
    duree_heures = max(1, round(ttl / 3600))
    envoye = _envoyer_courriel_verification(
        destinataire=email_norm,
        nom_complet=utilisateur.full_name,
        lien_verification=lien,
        duree_heures=duree_heures,
        language=language or getattr(utilisateur, "preferred_language", "") or "fr",
    )

    resultat = {
        "sent": envoye,
        "cooldownActive": False,
        "resendCooldownSeconds": cooldown,
        "expiresInSeconds": ttl,
    }
    # En développement local uniquement sans SMTP configuré, renvoyer le lien pour faciliter les tests
    if getattr(settings, "DEBUG", False) and not (getattr(settings, "EMAIL_HOST", "") or "").strip():
        logger.info("[EmailVerification][DEV] Lien pour %s : %s", email_norm, lien)
        resultat["devVerificationUrl"] = lien
    return resultat


def consommer_jeton_verification_email(token_brut: str) -> dict:
    """Valide et consomme de façon atomique un jeton de confirmation d'adresse e-mail."""
    brut = (token_brut or "").strip()
    if not REGEX_TOKEN_URLSAFE.match(brut):
        return {
            "ok": False,
            "code": "INVALID_TOKEN",
            "error": "Lien de confirmation invalide ou incomplet.",
        }

    token_hash = hasher_jeton_verification(brut)
    maintenant = timezone.now()

    try:
        with transaction.atomic():
            jeton = (
                JetonVerificationEmail.objects.select_for_update()
                .select_related("utilisateur")
                .filter(token_hash=token_hash)
                .first()
            )
            if not jeton:
                return {
                    "ok": False,
                    "code": "INVALID_TOKEN",
                    "error": "Ce lien de confirmation est introuvable ou invalide.",
                }
            utilisateur = jeton.utilisateur
            if not utilisateur.is_active:
                return {
                    "ok": False,
                    "code": "ACCOUNT_DISABLED",
                    "error": "Ce compte est désactivé. Contactez un administrateur.",
                }
            if jeton.used_at is not None:
                if utilisateur.email_verified and utilisateur.email.lower() == jeton.email.lower():
                    return {
                        "ok": True,
                        "alreadyVerified": True,
                        "email": utilisateur.email,
                        "message": "Votre adresse e-mail est déjà confirmée. Vous pouvez vous connecter.",
                    }
                return {
                    "ok": False,
                    "code": "TOKEN_USED",
                    "error": "Ce lien de confirmation a déjà été utilisé.",
                }
            if jeton.invalidated_at is not None:
                return {
                    "ok": False,
                    "code": "TOKEN_SUPERSEDED",
                    "error": "Un nouveau lien de confirmation a été envoyé. Veuillez utiliser le plus récent.",
                }
            if jeton.expires_at <= maintenant:
                return {
                    "ok": False,
                    "code": "TOKEN_EXPIRED",
                    "email": jeton.email,
                    "error": "Ce lien de confirmation a expiré. Demandez un nouvel e-mail de confirmation.",
                }
            if (utilisateur.email or "").strip().lower() != (jeton.email or "").strip().lower():
                return {
                    "ok": False,
                    "code": "EMAIL_MISMATCH",
                    "error": "Ce lien ne correspond plus à l'adresse e-mail du compte.",
                }

            jeton.used_at = maintenant
            jeton.save(update_fields=["used_at"])
            JetonVerificationEmail.objects.filter(
                utilisateur=utilisateur,
                used_at__isnull=True,
                invalidated_at__isnull=True,
            ).exclude(pk=jeton.pk).update(invalidated_at=maintenant)

            if not utilisateur.email_verified:
                utilisateur.email_verified = True
                utilisateur.email_verified_at = maintenant
                utilisateur.save(update_fields=["email_verified", "email_verified_at"])

            return {
                "ok": True,
                "alreadyVerified": False,
                "email": utilisateur.email,
                "message": "Adresse e-mail confirmée avec succès ! Vous pouvez maintenant vous connecter.",
            }
    except DatabaseError:
        return {
            "ok": False,
            "code": "SCHEMA_NOT_READY",
            "error": "La table de vérification e-mail n'est pas encore migrée (python manage.py migrate).",
        }
