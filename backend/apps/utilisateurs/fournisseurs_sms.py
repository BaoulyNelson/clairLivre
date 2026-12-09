"""Adaptateurs d'envoi SMS configurables par environnement (compatible PythonAnywhere)."""
from abc import ABC, abstractmethod
import base64
import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from django.conf import settings

logger = logging.getLogger("clairlivre.sms")


class ErreurFournisseurSMS(Exception):
    """Erreur réseau ou fournisseur lors de l'envoi d'un SMS."""


class ErreurFournisseurNonConfigure(ErreurFournisseurSMS):
    """Le fournisseur SMS n'est pas configuré pour cet environnement."""


class FournisseurSMS(ABC):
    @abstractmethod
    def envoyer_sms(self, destinataire_e164: str, message: str) -> None:
        """Envoie un SMS transactionnel vers un numéro E.164 validé."""


class FournisseurTwilio(FournisseurSMS):
    """Client HTTP Twilio (https://api.twilio.com autorisé même sur PythonAnywhere gratuit)."""

    def __init__(self, account_sid: str, auth_token: str, from_number: str) -> None:
        self.account_sid = account_sid
        self.auth_token = auth_token
        self.from_number = from_number

    def envoyer_sms(self, destinataire_e164: str, message: str) -> None:
        url = f"https://api.twilio.com/2010-04-01/Accounts/{self.account_sid}/Messages.json"
        payload = urllib.parse.urlencode(
            {"To": destinataire_e164, "From": self.from_number, "Body": message}
        ).encode("utf-8")
        auth_b64 = base64.b64encode(f"{self.account_sid}:{self.auth_token}".encode("utf-8")).decode("ascii")
        req = urllib.request.Request(
            url,
            data=payload,
            method="POST",
            headers={
                "Authorization": f"Basic {auth_b64}",
                "Content-Type": "application/x-www-form-urlencoded",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                if resp.status < 200 or resp.status >= 300:
                    raise ErreurFournisseurSMS(f"Twilio a répondu avec le statut HTTP {resp.status}.")
        except urllib.error.HTTPError as exc:
            try:
                body = json.loads(exc.read().decode("utf-8"))
                provider_code = body.get("code") if isinstance(body, dict) else None
            except (UnicodeDecodeError, ValueError):
                provider_code = None
            logger.warning("Échec Twilio HTTP %s, code fournisseur %s", exc.code, provider_code or "inconnu")
            code_int = int(provider_code) if str(provider_code or "").isdigit() else None
            messages_par_code = {
                20003: "Authentification Twilio refusée (code 20003). Vérifiez TWILIO_ACCOUNT_SID et TWILIO_AUTH_TOKEN.",
                20005: "Compte Twilio suspendu ou inactif (code 20005).",
                20429: "Trop de requêtes envoyées à Twilio (code 20429). Réessayez dans un instant.",
                21211: "Numéro de téléphone destinataire invalide selon Twilio (code 21211).",
                21408: "L'envoi SMS vers ce pays n'est pas activé sur votre compte Twilio (code 21408 — activez Geo Permissions).",
                21606: "Le numéro expéditeur TWILIO_FROM_NUMBER n'est pas autorisé pour ce compte (code 21606).",
                21608: "Compte Twilio d'essai : ce numéro destinataire doit d'abord être vérifié dans Twilio Verified Caller IDs (code 21608).",
                21612: "Impossible d'envoyer un SMS vers ce pays depuis ce numéro Twilio (code 21612).",
                21614: "Ce numéro ne peut pas recevoir de SMS (code 21614).",
                21659: "Le numéro expéditeur TWILIO_FROM_NUMBER ne correspond pas au pays ou au compte Twilio (code 21659).",
                30034: "Numéro américain non enregistré A2P 10DLC auprès de Twilio (code 30034).",
            }
            if code_int in messages_par_code:
                msg_utilisateur = messages_par_code[code_int]
            elif code_int is not None:
                msg_utilisateur = f"Échec de l'envoi SMS auprès du fournisseur Twilio (code {code_int})."
            else:
                msg_utilisateur = f"Échec de l'envoi SMS auprès du fournisseur Twilio (HTTP {exc.code})."
            raise ErreurFournisseurSMS(msg_utilisateur) from exc
        except urllib.error.URLError as exc:
            logger.warning("Erreur réseau Twilio (%s)", type(exc.reason).__name__)
            raise ErreurFournisseurSMS("Impossible de joindre le service SMS Twilio.") from exc


class FournisseurVonage(FournisseurSMS):
    """Client HTTP Vonage / Nexmo."""

    def __init__(self, api_key: str, api_secret: str, from_name: str) -> None:
        self.api_key = api_key
        self.api_secret = api_secret
        self.from_name = from_name

    def envoyer_sms(self, destinataire_e164: str, message: str) -> None:
        url = "https://rest.nexmo.com/sms/json"
        payload = json.dumps(
            {
                "api_key": self.api_key,
                "api_secret": self.api_secret,
                "to": destinataire_e164.lstrip("+"),
                "from": self.from_name,
                "text": message,
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                body = json.loads(resp.read().decode("utf-8"))
                messages = body.get("messages") or []
                if not messages or str(messages[0].get("status")) != "0":
                    raise ErreurFournisseurSMS("Vonage a refusé l'envoi du SMS.")
        except (urllib.error.URLError, urllib.error.HTTPError, ValueError) as exc:
            raise ErreurFournisseurSMS("Impossible de joindre ou valider la réponse Vonage.") from exc


class FournisseurWebhookHTTP(FournisseurSMS):
    """Adaptateur Webhook HTTPS générique pour passerelle SMS personnalisée."""

    def __init__(self, webhook_url: str, bearer_token: str = "", country_code: str | None = None) -> None:
        self.webhook_url = webhook_url
        self.bearer_token = bearer_token
        self.country_code = country_code

    def envoyer_sms(self, destinataire_e164: str, message: str) -> None:
        if not self.webhook_url.startswith("https://"):
            raise ErreurFournisseurNonConfigure("SMS_WEBHOOK_URL doit utiliser HTTPS.")
        payload_dict: dict[str, str] = {"to": destinataire_e164, "message": message, "app": "ClairLivre"}
        if self.country_code:
            payload_dict["country_code"] = self.country_code
        payload = json.dumps(payload_dict).encode("utf-8")
        headers = {"Content-Type": "application/json"}
        if self.bearer_token:
            headers["Authorization"] = f"Bearer {self.bearer_token}"
        req = urllib.request.Request(self.webhook_url, data=payload, method="POST", headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                if resp.status < 200 or resp.status >= 300:
                    raise ErreurFournisseurSMS(f"Passerelle SMS HTTP {resp.status}.")
        except (urllib.error.URLError, urllib.error.HTTPError) as exc:
            raise ErreurFournisseurSMS("Erreur réseau lors de l'appel à la passerelle SMS.") from exc


class FournisseurConsoleDeveloppement(FournisseurSMS):
    """Adaptateur strictement réservé au développement local (DJANGO_DEBUG=True uniquement)."""

    def envoyer_sms(self, destinataire_e164: str, message: str) -> None:
        if not settings.DEBUG:
            raise ErreurFournisseurNonConfigure(
                "Le mode console SMS est strictement interdit hors mode développement (DJANGO_DEBUG=false)."
            )
        logger.info("[SMS-DEV %s] %s", destinataire_e164, message)


def _resoudre_expediteur_par_pays(country_code: str | None, canal: str) -> str:
    """Lit SMS_SENDER_ROUTING JSON optionnel pour sélectionner l'expéditeur SMS adapté au pays."""
    brut = (getattr(settings, "SMS_SENDER_ROUTING", "") or "").strip()
    cc = (country_code or "").strip().upper()
    if not brut or not cc:
        return ""
    try:
        data = json.loads(brut)
    except ValueError:
        return ""
    if not isinstance(data, dict):
        return ""
    entree = data.get(cc)
    if isinstance(entree, str):
        return entree.strip()
    if isinstance(entree, dict):
        cle = "twilioFrom" if canal == "twilio" else "vonageFrom"
        return str(entree.get(cle) or entree.get("from") or "").strip()
    return ""


def obtenir_fournisseur_sms(country_code: str | None = None) -> FournisseurSMS:
    provider = (getattr(settings, "SMS_PROVIDER", "") or "").strip().lower()

    if provider == "twilio":
        sid = getattr(settings, "TWILIO_ACCOUNT_SID", "")
        token = getattr(settings, "TWILIO_AUTH_TOKEN", "")
        from_num = _resoudre_expediteur_par_pays(country_code, "twilio") or getattr(settings, "TWILIO_FROM_NUMBER", "")
        if not (sid and token and from_num):
            raise ErreurFournisseurNonConfigure(
                "Configuration Twilio incomplète (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER)."
            )
        return FournisseurTwilio(sid, token, from_num)

    if provider == "vonage":
        key = getattr(settings, "VONAGE_API_KEY", "")
        secret = getattr(settings, "VONAGE_API_SECRET", "")
        from_name = _resoudre_expediteur_par_pays(country_code, "vonage") or getattr(settings, "VONAGE_FROM_NAME", "ClairLivre")
        if not (key and secret):
            raise ErreurFournisseurNonConfigure(
                "Configuration Vonage incomplète (VONAGE_API_KEY, VONAGE_API_SECRET)."
            )
        return FournisseurVonage(key, secret, from_name)

    if provider == "webhook":
        url = getattr(settings, "SMS_WEBHOOK_URL", "")
        bearer = getattr(settings, "SMS_WEBHOOK_BEARER_TOKEN", "")
        if not url:
            raise ErreurFournisseurNonConfigure("SMS_WEBHOOK_URL manquant.")
        return FournisseurWebhookHTTP(url, bearer, country_code=country_code)

    if provider == "console" and settings.DEBUG:
        return FournisseurConsoleDeveloppement()

    raise ErreurFournisseurNonConfigure(
        "Aucun fournisseur SMS de production configuré. Configurez SMS_PROVIDER (twilio, vonage ou webhook)."
    )
