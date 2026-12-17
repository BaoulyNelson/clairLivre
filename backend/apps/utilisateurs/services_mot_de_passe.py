"""Services de gestion complète des mots de passe : réinitialisation, validation et révocation."""
from datetime import timedelta
import logging
import secrets
import uuid
from django.conf import settings
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.db import transaction
from django.utils import timezone

from apps.noyau.models import EspaceSnapshot
from apps.noyau.utils_timezone import normaliser_langue
from .fournisseurs_sms import obtenir_fournisseur_sms
from .models import DefiReinitialisationMotDePasse, Utilisateur
from .services_otp import (
    enregistrer_evenement_limite,
    generer_code_6_chiffres,
    hacher_otp,
    verifier_empreinte_otp,
    verifier_limite,
)
from .services_telephone import extraire_region_e164, masquer_telephone

logger = logging.getLogger("clairlivre.auth")


def masquer_email(email: str) -> str:
    texte = (email or "").strip()
    if "@" not in texte:
        return "•••"
    local, domaine = texte.split("@", 1)
    if len(local) <= 2:
        local_masque = f"{local[:1]}•••"
    else:
        local_masque = f"{local[:1]}•••{local[-1:]}"
    return f"{local_masque}@{domaine}"


def valider_robustesse_mot_de_passe(password: str, utilisateur: Utilisateur | None = None) -> list[str]:
    try:
        validate_password(password, user=utilisateur)
        return []
    except DjangoValidationError as exc:
        return list(exc.messages)


def _formater_sms_reinitialisation(code_clair: str, ttl_min: int, language: str = "fr") -> str:
    lang = normaliser_langue(language)
    if lang == "en":
        return f"ClairLivre: your password reset code is {code_clair}. Valid for {ttl_min} min."
    if lang == "ht":
        return f"ClairLivre: kòd pou chanje modpas ou se {code_clair}. Valab pou {ttl_min} min."
    if lang == "es":
        return f"ClairLivre: su código para restablecer la contraseña es {code_clair}. Válido por {ttl_min} min."
    return f"ClairLivre : votre code de réinitialisation est {code_clair}. Valable {ttl_min} min."


def envoyer_email_reinitialisation(
    destinataire: str,
    full_name: str,
    code_clair: str,
    ttl_minutes: int,
    language: str = "fr",
) -> None:
    lang = normaliser_langue(language)
    nom = full_name or destinataire
    if lang == "en":
        sujet = "ClairLivre — Your password reset code"
        corps = (
            f"Hello {nom},\n\n"
            f"Your ClairLivre password reset code is: {code_clair}\n"
            f"This code expires in {ttl_minutes} minute(s) and can only be used once.\n\n"
            "If you did not request this reset, please ignore this email and review your account security."
        )
    elif lang == "ht":
        sujet = "ClairLivre — Kòd pou reyinisyalize modpas ou"
        corps = (
            f"Bonjou {nom},\n\n"
            f"Kòd reyinisyalizasyon modpas ClairLivre ou se : {code_clair}\n"
            f"Kòd sa a valab pou {ttl_minutes} minit epi li ka itilize yon sèl fwa.\n\n"
            "Si ou pa t mande sa, inyore mesaj sa a epi verifye sekirite kont ou."
        )
    elif lang == "es":
        sujet = "ClairLivre — Código para restablecer su contraseña"
        corps = (
            f"Hola {nom},\n\n"
            f"Su código de restablecimiento de contraseña de ClairLivre es: {code_clair}\n"
            f"Este código es válido durante {ttl_minutes} minuto(s) y solo se puede usar una vez.\n\n"
            "Si no solicitó este cambio, ignore este mensaje y revise la seguridad de su cuenta."
        )
    else:
        sujet = "ClairLivre — Code de réinitialisation de votre mot de passe"
        corps = (
            f"Bonjour {nom},\n\n"
            f"Votre code de réinitialisation de mot de passe ClairLivre est : {code_clair}\n"
            f"Ce code est valable pendant {ttl_minutes} minute(s) et ne peut être utilisé qu'une seule fois.\n\n"
            "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message et vérifiez la sécurité de votre compte."
        )
    if settings.DEBUG and not getattr(settings, "EMAIL_HOST", ""):
        logger.info("[RESET-EMAIL-DEV %s] Code=%s (valable %s min)", destinataire, code_clair, ttl_minutes)
    send_mail(
        subject=sujet,
        message=corps,
        from_email=getattr(settings, "DEFAULT_FROM_EMAIL", "ClairLivre <noreply@clairlivre.local>"),
        recipient_list=[destinataire],
        fail_silently=False,
    )


def creer_et_envoyer_defi_reinitialisation(
    *,
    utilisateur: Utilisateur,
    channel: str,
    request_ip: str,
    language: str = "fr",
) -> DefiReinitialisationMotDePasse:
    ttl = int(getattr(settings, "PASSWORD_RESET_TTL_SECONDS", 900))
    max_attempts = int(getattr(settings, "OTP_MAX_ATTEMPTS", 5))
    cooldown = int(getattr(settings, "OTP_RESEND_COOLDOWN_SECONDS", 60))

    verifier_limite("pwd_reset_ip", request_ip, 12, fenetre_secondes=900)
    verifier_limite("pwd_reset_user", str(utilisateur.id), 6, fenetre_secondes=900)

    canal_final = (channel or "email").strip().lower()
    if canal_final == "sms" and utilisateur.phone_verified and utilisateur.phone_e164:
        dest_masquee = masquer_telephone(utilisateur.phone_e164)
        canal_modele = DefiReinitialisationMotDePasse.Canal.SMS
        country_code = extraire_region_e164(utilisateur.phone_e164)
        fournisseur_sms = obtenir_fournisseur_sms(country_code=country_code)
    else:
        canal_modele = DefiReinitialisationMotDePasse.Canal.EMAIL
        dest_masquee = masquer_email(utilisateur.email)
        fournisseur_sms = None

    code_clair = generer_code_6_chiffres()
    challenge_uuid = uuid.uuid4()
    salt = secrets.token_hex(16)
    code_hash = hacher_otp(f"pwdreset:{challenge_uuid}", salt, code_clair)
    maintenant = timezone.now()

    with transaction.atomic():
        DefiReinitialisationMotDePasse.objects.filter(
            utilisateur=utilisateur,
            used_at__isnull=True,
            invalidated_at__isnull=True,
        ).update(invalidated_at=maintenant)

        defi = DefiReinitialisationMotDePasse.objects.create(
            utilisateur=utilisateur,
            challenge_id=challenge_uuid,
            channel=canal_modele,
            destination_masked=dest_masquee,
            code_hash=code_hash,
            salt=salt,
            expires_at=maintenant + timedelta(seconds=ttl),
            max_attempts=max_attempts,
            resend_available_at=maintenant + timedelta(seconds=cooldown),
            request_ip=request_ip,
        )

    ttl_min = max(1, ttl // 60)
    try:
        if fournisseur_sms is not None and utilisateur.phone_e164:
            fournisseur_sms.envoyer_sms(
                utilisateur.phone_e164,
                _formater_sms_reinitialisation(code_clair, ttl_min, language=language),
            )
        else:
            envoyer_email_reinitialisation(
                utilisateur.email,
                utilisateur.full_name,
                code_clair,
                ttl_min,
                language=language,
            )
    except Exception:
        defi.invalidated_at = timezone.now()
        defi.save(update_fields=["invalidated_at"])
        raise

    enregistrer_evenement_limite("pwd_reset_ip", request_ip)
    enregistrer_evenement_limite("pwd_reset_user", str(utilisateur.id))
    return defi


@transaction.atomic
def valider_defi_reinitialisation(
    *,
    challenge_id: str,
    code: str,
) -> tuple[bool, str, DefiReinitialisationMotDePasse | None]:
    code_net = "".join(ch for ch in (code or "") if ch.isdigit())
    if len(code_net) != 6:
        return False, "Saisissez le code de réinitialisation à 6 chiffres.", None

    try:
        challenge_uuid = uuid.UUID(str(challenge_id))
    except (ValueError, TypeError):
        return False, "Code de réinitialisation invalide ou expiré.", None

    defi = (
        DefiReinitialisationMotDePasse.objects.select_for_update()
        .select_related("utilisateur")
        .filter(challenge_id=challenge_uuid)
        .first()
    )
    if not defi:
        return False, "Code de réinitialisation invalide ou expiré.", None

    maintenant = timezone.now()
    if defi.invalidated_at is not None:
        return False, "Ce code a été remplacé ou révoqué. Demandez un nouveau code.", defi
    if defi.used_at is not None:
        return False, "Ce code de réinitialisation a déjà été utilisé.", defi
    if maintenant > defi.expires_at:
        return False, "Ce code de réinitialisation a expiré. Demandez un nouveau code.", defi
    if defi.attempts_count >= defi.max_attempts:
        return False, "Nombre maximal de tentatives atteint pour ce code. Demandez un nouveau code.", defi

    if not verifier_empreinte_otp(f"pwdreset:{defi.challenge_id}", defi.salt, code_net, defi.code_hash):
        defi.attempts_count += 1
        champs = ["attempts_count"]
        if defi.attempts_count >= defi.max_attempts:
            defi.invalidated_at = maintenant
            champs.append("invalidated_at")
        defi.save(update_fields=champs)
        restant = max(0, defi.max_attempts - defi.attempts_count)
        if restant == 0:
            return False, "Code incorrect. Nombre maximal de tentatives atteint.", defi
        return False, f"Code de réinitialisation incorrect ({restant} tentative(s) restante(s)).", defi

    defi.used_at = maintenant
    defi.save(update_fields=["used_at"])
    return True, "", defi


def revoquer_jetons_utilisateur(utilisateur: Utilisateur) -> None:
    try:
        from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken

        tokens = OutstandingToken.objects.filter(user=utilisateur)
        for token in tokens:
            BlacklistedToken.objects.get_or_create(token=token)
    except Exception:
        pass


def synchroniser_champs_mdp_snapshot(utilisateur: Utilisateur) -> dict | None:
    snap = EspaceSnapshot.objects.filter(id=1).first()
    if not snap or not isinstance(snap.payload, dict):
        return None
    payload = dict(snap.payload)
    email_norm = (utilisateur.email or "").strip().lower()
    uid = str(utilisateur.id)
    has_pwd = utilisateur.has_usable_password()
    pwd_updated_iso = (
        utilisateur.password_updated_at.isoformat() if utilisateur.password_updated_at else None
    )
    must_change = bool(utilisateur.must_change_password)
    modifie = False

    def _maj_entree(u: dict) -> dict:
        nonlocal modifie
        if u.get("id") == uid or (email_norm and str(u.get("email") or "").strip().lower() == email_norm):
            modifie = True
            return {
                **u,
                "hasUsablePassword": has_pwd,
                "mustChangePassword": must_change,
                **({"passwordUpdatedAt": pwd_updated_iso} if pwd_updated_iso else {}),
            }
        return u

    companies = dict(payload.get("companies") or {})
    for cid, comp in list(companies.items()):
        if not isinstance(comp, dict):
            continue
        users = comp.get("users")
        if isinstance(users, list):
            companies[cid] = {**comp, "users": [_maj_entree(u) for u in users]}

    if isinstance(payload.get("platformSuperusers"), list):
        payload["platformSuperusers"] = [_maj_entree(su) for su in payload["platformSuperusers"]]

    if modifie:
        payload["companies"] = companies
        snap.payload = payload
        snap.save(update_fields=["payload", "updated_at"])
    return payload if modifie else None
