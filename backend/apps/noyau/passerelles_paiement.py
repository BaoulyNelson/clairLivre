"""Interface extensible des passerelles de paiement ClairLivre (MonCash, Stripe, Webhook HMAC, etc.)."""
from dataclasses import dataclass
import hashlib
import hmac
from django.conf import settings


@dataclass
class SessionPaiementPasserelle:
    ok: bool
    gateway_code: str
    configured: bool
    checkout_url: str | None = None
    provider_transaction_id: str | None = None
    message: str = ""


class PasserellePaiementBase:
    code: str = "non_configuree"
    est_configuree: bool = False

    def creer_session_paiement(
        self,
        *,
        transaction_reference: str,
        amount_cents: int,
        currency: str,
        plan_name: str,
        billing_cycle: str,
        customer_email: str,
        company_name: str,
    ) -> SessionPaiementPasserelle:
        raise NotImplementedError

    def verifier_signature_webhook(self, raw_body: bytes, signature: str) -> bool:
        raise NotImplementedError


class PasserelleNonConfiguree(PasserellePaiementBase):
    """Passerelle par défaut tant qu'aucun fournisseur externe (Stripe, MonCash, etc.) n'est branché."""

    code = "non_configuree"
    est_configuree = False

    def creer_session_paiement(
        self,
        *,
        transaction_reference: str,
        amount_cents: int,
        currency: str,
        plan_name: str,
        billing_cycle: str,
        customer_email: str,
        company_name: str,
    ) -> SessionPaiementPasserelle:
        return SessionPaiementPasserelle(
            ok=True,
            gateway_code=self.code,
            configured=False,
            checkout_url=None,
            message=(
                f"Transaction {transaction_reference} enregistrée en attente. "
                "Aucune passerelle de paiement externe n'est encore configurée sur ce serveur."
            ),
        )

    def verifier_signature_webhook(self, raw_body: bytes, signature: str) -> bool:
        return False


class PasserelleWebhookHMAC(PasserellePaiementBase):
    """Adaptateur générique vérifiant les webhooks par signature HMAC-SHA256 à temps constant."""

    def __init__(self, code: str, webhook_secret: str, checkout_base_url: str = ""):
        self.code = code or "webhook_hmac"
        self._secret = (webhook_secret or "").strip()
        self._checkout_base_url = (checkout_base_url or "").strip()
        self.est_configuree = bool(self._secret)

    def creer_session_paiement(
        self,
        *,
        transaction_reference: str,
        amount_cents: int,
        currency: str,
        plan_name: str,
        billing_cycle: str,
        customer_email: str,
        company_name: str,
    ) -> SessionPaiementPasserelle:
        checkout_url = (
            f"{self._checkout_base_url.rstrip('/')}?ref={transaction_reference}"
            if self._checkout_base_url
            else None
        )
        return SessionPaiementPasserelle(
            ok=True,
            gateway_code=self.code,
            configured=self.est_configuree,
            checkout_url=checkout_url,
            provider_transaction_id=f"{self.code}_{transaction_reference}",
            message="Session de paiement enregistrée en attente de confirmation webhook signée.",
        )

    def verifier_signature_webhook(self, raw_body: bytes, signature: str) -> bool:
        if not self._secret or not signature:
            return False
        sig_norm = signature.strip()
        if sig_norm.lower().startswith("sha256="):
            sig_norm = sig_norm[7:]
        attendu = hmac.new(self._secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
        return hmac.compare_digest(attendu.lower(), sig_norm.lower())


def obtenir_passerelle_paiement() -> PasserellePaiementBase:
    code = (getattr(settings, "PAYMENT_GATEWAY", "non_configuree") or "non_configuree").strip().lower()
    secret = (getattr(settings, "PAYMENT_WEBHOOK_SECRET", "") or "").strip()
    checkout_base = (getattr(settings, "PAYMENT_CHECKOUT_BASE_URL", "") or "").strip()
    if secret and code != "non_configuree":
        return PasserelleWebhookHMAC(code=code, webhook_secret=secret, checkout_base_url=checkout_base)
    return PasserelleNonConfiguree()
