"""Services cryptographiques OTP SMS (HMAC-SHA256) et limitation de débit persistante."""
from datetime import timedelta
import hashlib
import hmac
import secrets
import uuid
from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.noyau.utils_timezone import normaliser_langue
from .fournisseurs_sms import obtenir_fournisseur_sms
from .models import CodeVerificationSMS, JournalLimiteAuth, Utilisateur
from .services_telephone import extraire_region_e164


class ErreurLimiteDebit(Exception):
    """Trop de tentatives ou d'envois SMS dans la fenêtre autorisée."""

    def __init__(self, message: str, retry_after_seconds: int = 60) -> None:
        super().__init__(message)
        self.retry_after_seconds = retry_after_seconds


def _secret_hmac() -> bytes:
    secret = getattr(settings, "OTP_HMAC_SECRET", "") or settings.SECRET_KEY
    return str(secret).encode("utf-8")


def _hash_cle_limite(scope: str, raw_key: str) -> str:
    return hmac.new(
        _secret_hmac(),
        f"limit:{scope}:{raw_key}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def generer_code_6_chiffres() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def hacher_otp(challenge_id: str, salt: str, code: str) -> str:
    payload = f"otp:v1:{challenge_id}:{salt}:{code}".encode("utf-8")
    return hmac.new(_secret_hmac(), payload, hashlib.sha256).hexdigest()


def verifier_empreinte_otp(challenge_id: str, salt: str, code: str, expected_hash: str) -> bool:
    calcule = hacher_otp(challenge_id, salt, code)
    return hmac.compare_digest(calcule, expected_hash)


def verifier_limite(scope: str, raw_key: str, limite: int, fenetre_secondes: int = 900) -> None:
    maintenant = timezone.now()
    seuil = maintenant - timedelta(seconds=fenetre_secondes)
    key_hash = _hash_cle_limite(scope, raw_key)
    nb = JournalLimiteAuth.objects.filter(
        scope=scope,
        key_hash=key_hash,
        created_at__gte=seuil,
    ).count()
    if nb >= limite:
        raise ErreurLimiteDebit(
            "Trop de tentatives récentes. Veuillez patienter quelques minutes avant de réessayer.",
            retry_after_seconds=fenetre_secondes,
        )


def enregistrer_evenement_limite(scope: str, raw_key: str) -> None:
    key_hash = _hash_cle_limite(scope, raw_key)
    JournalLimiteAuth.objects.create(scope=scope, key_hash=key_hash)
    if secrets.randbelow(20) == 0:
        JournalLimiteAuth.objects.filter(
            created_at__lt=timezone.now() - timedelta(hours=24)
        ).delete()


def verifier_et_enregistrer_limite(scope: str, raw_key: str, limite: int, fenetre_secondes: int = 900) -> None:
    verifier_limite(scope, raw_key, limite, fenetre_secondes=fenetre_secondes)
    enregistrer_evenement_limite(scope, raw_key)


def _formater_sms_otp(code_clair: str, ttl_min: int, language: str = "fr") -> str:
    lang = normaliser_langue(language)
    if lang == "en":
        return f"ClairLivre: your verification code is {code_clair}. Valid for {ttl_min} min."
    if lang == "ht":
        return f"ClairLivre: kòd verifikasyon ou se {code_clair}. Valab pou {ttl_min} min."
    if lang == "es":
        return f"ClairLivre: su código de verificación es {code_clair}. Válido por {ttl_min} min."
    return f"ClairLivre : votre code de vérification est {code_clair}. Valable {ttl_min} min."


def creer_et_envoyer_otp(
    *,
    utilisateur: Utilisateur,
    phone_e164: str,
    purpose: str,
    request_ip: str,
    language: str = "fr",
) -> CodeVerificationSMS:
    """Crée un défi OTP haché, invalide les précédents et envoie le SMS (jamais de code en clair stocké)."""
    ttl = int(getattr(settings, "OTP_TTL_SECONDS", 300))
    max_attempts = int(getattr(settings, "OTP_MAX_ATTEMPTS", 5))
    cooldown = int(getattr(settings, "OTP_RESEND_COOLDOWN_SECONDS", 60))
    limite_tel = int(getattr(settings, "SMS_RATE_LIMIT_PHONE_15M", 5))
    limite_ip = int(getattr(settings, "SMS_RATE_LIMIT_IP_15M", 10))

    verifier_limite("sms_phone", phone_e164, limite_tel, fenetre_secondes=900)
    verifier_limite("sms_ip", request_ip, limite_ip, fenetre_secondes=900)

    country_code = extraire_region_e164(phone_e164)
    fournisseur = obtenir_fournisseur_sms(country_code=country_code)
    code_clair = generer_code_6_chiffres()
    challenge_uuid = uuid.uuid4()
    salt = secrets.token_hex(16)
    code_hash = hacher_otp(str(challenge_uuid), salt, code_clair)
    maintenant = timezone.now()

    with transaction.atomic():
        CodeVerificationSMS.objects.filter(
            utilisateur=utilisateur,
            purpose=purpose,
            used_at__isnull=True,
            invalidated_at__isnull=True,
        ).update(invalidated_at=maintenant)

        defi = CodeVerificationSMS.objects.create(
            utilisateur=utilisateur,
            challenge_id=challenge_uuid,
            purpose=purpose,
            phone_e164=phone_e164,
            code_hash=code_hash,
            salt=salt,
            expires_at=maintenant + timedelta(seconds=ttl),
            max_attempts=max_attempts,
            resend_available_at=maintenant + timedelta(seconds=cooldown),
            request_ip=request_ip,
        )

    message_sms = _formater_sms_otp(code_clair, max(1, ttl // 60), language=language)
    try:
        fournisseur.envoyer_sms(phone_e164, message_sms)
    except Exception:
        defi.invalidated_at = timezone.now()
        defi.save(update_fields=["invalidated_at"])
        raise

    enregistrer_evenement_limite("sms_phone", phone_e164)
    enregistrer_evenement_limite("sms_ip", request_ip)
    return defi


@transaction.atomic
def valider_code_otp(
    *,
    challenge_id: str,
    code: str,
    purpose: str,
) -> tuple[bool, str, CodeVerificationSMS | None]:
    """Valide un code OTP de façon atomique et à temps constant."""
    code_net = "".join(ch for ch in (code or "") if ch.isdigit())
    if len(code_net) != 6:
        return False, "Saisissez un code de vérification à 6 chiffres.", None

    defi = (
        CodeVerificationSMS.objects.select_for_update()
        .select_related("utilisateur")
        .filter(challenge_id=challenge_id, purpose=purpose)
        .first()
    )
    if not defi:
        return False, "Demande de vérification introuvable ou expirée.", None

    maintenant = timezone.now()
    if defi.invalidated_at is not None:
        return False, "Ce code a été remplacé ou révoqué. Demandez un nouveau code.", defi
    if defi.used_at is not None:
        return False, "Ce code de vérification a déjà été utilisé.", defi
    if maintenant > defi.expires_at:
        return False, "Ce code de vérification a expiré. Demandez un nouveau code.", defi
    if defi.attempts_count >= defi.max_attempts:
        return False, "Nombre maximal de tentatives atteint pour ce code. Demandez un nouveau code.", defi

    if not verifier_empreinte_otp(str(defi.challenge_id), defi.salt, code_net, defi.code_hash):
        defi.attempts_count += 1
        champs = ["attempts_count"]
        if defi.attempts_count >= defi.max_attempts:
            defi.invalidated_at = maintenant
            champs.append("invalidated_at")
        defi.save(update_fields=champs)
        restant = max(0, defi.max_attempts - defi.attempts_count)
        if restant == 0:
            return False, "Code incorrect. Nombre maximal de tentatives atteint.", defi
        return False, f"Code de vérification incorrect ({restant} tentative(s) restante(s)).", defi

    defi.used_at = maintenant
    defi.save(update_fields=["used_at"])
    return True, "", defi
