"""Adaptateurs unifiés des passerelles de paiement ClairLivre (Stripe Payment Element, PayPal Orders v2, Transfert manuel, Webhook HMAC)."""
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import hashlib
import hmac
import json
import time
from typing import Any, Mapping
from django.conf import settings


@dataclass
class SessionPaiementPasserelle:
    ok: bool
    gateway_code: str
    configured: bool
    checkout_url: str | None = None
    provider_transaction_id: str | None = None
    client_secret: str | None = None
    provider_order_id: str | None = None
    amount_cents: int | None = None
    currency: str | None = None
    publishable_key: str | None = None
    message: str = ""


@dataclass
class EvenementWebhookNormalise:
    provider: str
    event_id: str
    event_type: str
    transaction_reference: str
    provider_transaction_id: str
    target_status: str | None  # "REUSSI" | "ECHOUE" | "REMBOURSE" | None (ignoré sans transition)
    amount_cents: int | None = None
    currency: str = ""
    company_id: str = ""
    reason: str = ""
    payment_sub_brand: str = ""
    payment_last4: str = ""
    wallet_type: str = ""
    target_type: str = ""


def obtenir_devises_en_ligne_supportees() -> list[str]:
    brut = getattr(settings, "ONLINE_PAYMENT_SUPPORTED_CURRENCIES", ["USD"]) or ["USD"]
    propres = [str(c).strip().upper() for c in brut if len(str(c).strip()) == 3]
    return propres or ["USD"]


def obtenir_config_publique_passerelles() -> dict[str, Any]:
    return {
        "supportedCurrencies": obtenir_devises_en_ligne_supportees(),
        "stripe": {
            "enabled": bool(
                getattr(settings, "STRIPE_SECRET_KEY", "")
                and getattr(settings, "STRIPE_PUBLISHABLE_KEY", "")
            ),
            "publishableKey": getattr(settings, "STRIPE_PUBLISHABLE_KEY", "") or "",
            "wallets": ["visa", "mastercard", "amex", "apple_pay", "google_pay"],
        },
        "paypal": {
            "enabled": bool(
                getattr(settings, "PAYPAL_CLIENT_ID", "")
                and getattr(settings, "PAYPAL_CLIENT_SECRET", "")
            ),
            "clientId": getattr(settings, "PAYPAL_CLIENT_ID", "") or "",
            "env": getattr(settings, "PAYPAL_ENV", "sandbox"),
        },
    }


def valider_devise_en_ligne_supportee(
    currency: str, supported_currencies: list[str] | tuple[str, ...] | None = None
) -> str:
    dev = (currency or "").strip().upper()
    if supported_currencies is not None:
        supportees = [str(c).strip().upper() for c in supported_currencies if len(str(c).strip()) == 3] or ["USD"]
    else:
        supportees = obtenir_devises_en_ligne_supportees()
    if dev not in supportees:
        raise ValueError(
            f"La devise « {dev or '?'} » n'est pas supportée pour le paiement en ligne "
            f"(devises autorisées : {', '.join(supportees)})."
        )
    return dev


def _extraire_header_ci(headers: Mapping[str, Any], nom: str) -> str:
    cible = nom.lower()
    for k, v in (headers or {}).items():
        if str(k).lower() == cible:
            return str(v or "").strip()
    return ""


def _nettoyer_last4(val: Any) -> str:
    chiffres = "".join(c for c in str(val or "") if c.isdigit())
    return chiffres[-4:] if len(chiffres) >= 4 else ""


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
        company_id: str = "",
        plan_code: str = "",
        idempotency_key: str | None = None,
        supported_currencies: list[str] | tuple[str, ...] | None = None,
        description: str = "",
        extra_metadata: dict[str, str] | None = None,
    ) -> SessionPaiementPasserelle:
        raise NotImplementedError

    def verifier_signature_webhook(self, raw_body: bytes, signature: str) -> bool:
        raise NotImplementedError

    def analyser_webhook(
        self, raw_body: bytes, headers: Mapping[str, Any]
    ) -> EvenementWebhookNormalise:
        raise NotImplementedError


class PasserelleNonConfiguree(PasserellePaiementBase):
    """Passerelle par défaut tant qu'aucun fournisseur externe n'est configuré."""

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
        company_id: str = "",
        plan_code: str = "",
        idempotency_key: str | None = None,
        supported_currencies: list[str] | tuple[str, ...] | None = None,
        description: str = "",
        extra_metadata: dict[str, str] | None = None,
    ) -> SessionPaiementPasserelle:
        return SessionPaiementPasserelle(
            ok=True,
            gateway_code=self.code,
            configured=False,
            checkout_url=None,
            amount_cents=amount_cents,
            currency=(currency or "USD").upper(),
            message=(
                f"Transaction {transaction_reference} enregistrée en attente. "
                "Aucune passerelle de paiement externe n'est encore configurée sur ce serveur."
            ),
        )

    def verifier_signature_webhook(self, raw_body: bytes, signature: str) -> bool:
        return False


class TransfertManuelAdapter(PasserellePaiementBase):
    """Adaptateur unifié pour les 7 moyens manuels (MonCash, Natcash, Sogebank, Unibank, Zelle)."""

    def __init__(self, code: str = "transfert_manuel"):
        self.code = (code or "transfert_manuel").strip().lower()
        self.est_configuree = True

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
        company_id: str = "",
        plan_code: str = "",
        idempotency_key: str | None = None,
        supported_currencies: list[str] | tuple[str, ...] | None = None,
        description: str = "",
    ) -> SessionPaiementPasserelle:
        return SessionPaiementPasserelle(
            ok=True,
            gateway_code=self.code,
            configured=True,
            amount_cents=amount_cents,
            currency=(currency or "USD").upper(),
            message="Effectuez le transfert avec la référence puis soumettez votre preuve de paiement.",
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
        company_id: str = "",
        plan_code: str = "",
        idempotency_key: str | None = None,
        supported_currencies: list[str] | tuple[str, ...] | None = None,
        description: str = "",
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
            amount_cents=amount_cents,
            currency=(currency or "USD").upper(),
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


class StripePaymentElementAdapter(PasserellePaiementBase):
    """Adaptateur Stripe PaymentIntent / Payment Element (Visa, Mastercard, Amex, Apple Pay, Google Pay)."""

    code = "stripe"
    TOLERANCE_REJEU_SECONDES = 300

    def __init__(
        self,
        *,
        secret_key: str = "",
        publishable_key: str = "",
        webhook_secret: str = "",
        use_platform_defaults: bool = True,
    ):
        default_secret = getattr(settings, "STRIPE_SECRET_KEY", "") if use_platform_defaults else ""
        default_pub = getattr(settings, "STRIPE_PUBLISHABLE_KEY", "") if use_platform_defaults else ""
        default_wh = getattr(settings, "STRIPE_WEBHOOK_SECRET", "") if use_platform_defaults else ""
        self._secret_key = (secret_key or default_secret or "").strip()
        self._publishable_key = (publishable_key or default_pub or "").strip()
        self._webhook_secret = (webhook_secret or default_wh or "").strip()
        self.est_configuree = bool(self._secret_key)
        self.est_webhook_configure = bool(self._webhook_secret)

    def _creer_payment_intent_api(
        self, payload: dict[str, Any], idempotency_key: str
    ) -> dict[str, Any]:
        try:
            import stripe  # type: ignore
        except ImportError:
            import requests

            form_data: list[tuple[str, str]] = [
                ("amount", str(payload["amount"])),
                ("currency", str(payload["currency"])),
                ("automatic_payment_methods[enabled]", "true"),
                ("description", str(payload.get("description") or "")),
            ]
            if payload.get("receipt_email"):
                form_data.append(("receipt_email", str(payload["receipt_email"])))
            for mk, mv in (payload.get("metadata") or {}).items():
                form_data.append((f"metadata[{mk}]", str(mv)))
            try:
                resp = requests.post(
                    "https://api.stripe.com/v1/payment_intents",
                    auth=(self._secret_key, ""),
                    headers={"Idempotency-Key": idempotency_key},
                    data=form_data,
                    timeout=15,
                )
            except requests.RequestException as exc:
                raise RuntimeError(
                    "Connexion Stripe interrompue. Le paiement reste en attente; vérifiez son statut avant de réessayer."
                ) from exc
            data = resp.json() if resp.content else {}
            if resp.status_code >= 400:
                msg = (data.get("error") or {}).get("message") or "Erreur lors de l'appel Stripe."
                raise RuntimeError(msg)
            return data

        try:
            client = stripe.StripeClient(self._secret_key)
            pi = client.payment_intents.create(
                params=payload,
                options={"idempotency_key": idempotency_key},
            )
            return dict(pi)
        except stripe.StripeError as exc:
            message = getattr(exc, "user_message", None) or str(exc)
            raise RuntimeError(message or "Erreur lors de l'appel Stripe.") from exc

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
        company_id: str = "",
        plan_code: str = "",
        idempotency_key: str | None = None,
        supported_currencies: list[str] | tuple[str, ...] | None = None,
        description: str = "",
        extra_metadata: dict[str, str] | None = None,
    ) -> SessionPaiementPasserelle:
        devise = valider_devise_en_ligne_supportee(currency, supported_currencies=supported_currencies)
        if int(amount_cents) <= 0:
            raise ValueError("Le montant de la transaction doit être strictement positif.")
        if not self.est_configuree:
            return SessionPaiementPasserelle(
                ok=False,
                gateway_code=self.code,
                configured=False,
                amount_cents=int(amount_cents),
                currency=devise,
                message="La passerelle Stripe n'est pas encore configurée sur ce serveur.",
            )

        idem = (idempotency_key or f"cl_stripe_pi_{transaction_reference}").strip()[:200]
        libelle = (
            description.strip()
            or f"ClairLivre {plan_name} ({billing_cycle}) — {company_name} ({transaction_reference})"
        )[:250]
        metadata_payload = {
            **(
                {
                    str(k)[:40]: str(v)[:200]
                    for k, v in extra_metadata.items()
                    if k and v is not None
                }
                if isinstance(extra_metadata, dict)
                else {}
            ),
            "transaction_reference": transaction_reference,
            "company_id": str(company_id or ""),
            "plan_code": str(plan_code or ""),
            "billing_cycle": str(billing_cycle or ""),
            "expected_amount_cents": str(int(amount_cents)),
            "expected_currency": devise,
        }
        payload: dict[str, Any] = {
            "amount": int(amount_cents),
            "currency": devise.lower(),
            "automatic_payment_methods": {"enabled": True},
            "description": libelle,
            "metadata": metadata_payload,
        }
        if customer_email:
            payload["receipt_email"] = customer_email.strip()

        pi = self._creer_payment_intent_api(payload, idem)
        return SessionPaiementPasserelle(
            ok=True,
            gateway_code=self.code,
            configured=True,
            provider_transaction_id=str(pi.get("id") or ""),
            client_secret=str(pi.get("client_secret") or ""),
            amount_cents=int(amount_cents),
            currency=devise,
            publishable_key=self._publishable_key,
            message="Session Stripe Payment Element prête.",
        )

    def verifier_signature_webhook(
        self, raw_body: bytes, signature: str, *, now_ts: int | None = None
    ) -> bool:
        if not self._webhook_secret or not signature:
            return False
        timestamp_str = ""
        signatures_v1: list[str] = []
        for morceau in str(signature).split(","):
            if "=" not in morceau:
                continue
            k, v = morceau.split("=", 1)
            cle = k.strip()
            val = v.strip()
            if cle == "t":
                timestamp_str = val
            elif cle == "v1" and val:
                signatures_v1.append(val)
        if not timestamp_str or not signatures_v1:
            return False
        try:
            ts = int(timestamp_str)
        except ValueError:
            return False

        maintenant = int(now_ts if now_ts is not None else time.time())
        if abs(maintenant - ts) > self.TOLERANCE_REJEU_SECONDES:
            return False

        charge_signee = f"{ts}.".encode("utf-8") + raw_body
        attendu = hmac.new(
            self._webhook_secret.encode("utf-8"),
            charge_signee,
            hashlib.sha256,
        ).hexdigest()
        return any(hmac.compare_digest(attendu.lower(), sig.lower()) for sig in signatures_v1)

    @staticmethod
    def _extraire_details_non_sensibles(obj: dict[str, Any]) -> tuple[str, str, str]:
        """Extrait uniquement marque/last4/wallet (jamais de numéro de carte complet ni CVV)."""
        charge = None
        if obj.get("object") == "charge":
            charge = obj
        elif isinstance(obj.get("latest_charge"), dict):
            charge = obj.get("latest_charge")
        elif isinstance((obj.get("charges") or {}).get("data"), list) and obj["charges"]["data"]:
            charge = obj["charges"]["data"][0]

        if not isinstance(charge, dict):
            return "", "", ""
        details = charge.get("payment_method_details") or {}
        if not isinstance(details, dict):
            return "", "", ""
        card = details.get("card") or {}
        if isinstance(card, dict) and card:
            brand = str(card.get("brand") or "").strip().lower()[:32]
            last4 = _nettoyer_last4(card.get("last4"))
            wallet = ""
            if isinstance(card.get("wallet"), dict):
                wallet = str(card["wallet"].get("type") or "").strip().lower()[:32]
            return brand, last4, wallet
        return str(details.get("type") or "").strip().lower()[:32], "", ""

    def analyser_webhook(
        self, raw_body: bytes, headers: Mapping[str, Any]
    ) -> EvenementWebhookNormalise:
        sig = _extraire_header_ci(headers, "Stripe-Signature")
        if not self.est_webhook_configure or not self.verifier_signature_webhook(raw_body, sig):
            raise PermissionError("Signature webhook Stripe invalide ou secret webhook absent.")

        try:
            event = json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ValueError("Charge utile webhook Stripe JSON invalide.") from exc

        event_id = str(event.get("id") or "").strip()
        event_type = str(event.get("type") or "").strip()
        obj = (event.get("data") or {}).get("object") or {}
        if not event_id or not event_type or not isinstance(obj, dict):
            raise ValueError("Événement webhook Stripe incomplet.")

        metadata = obj.get("metadata") or {}
        if not isinstance(metadata, dict):
            metadata = {}

        tx_ref = str(
            metadata.get("transaction_reference") or metadata.get("transactionReference") or ""
        ).strip()
        company_id = str(
            metadata.get("company_id") or metadata.get("companyId") or ""
        ).strip()

        target_status: str | None = None
        provider_tx_id = str(obj.get("id") or "").strip()
        amount_cents: int | None = None
        currency = str(obj.get("currency") or "").strip().upper()
        reason = ""

        if event_type == "payment_intent.succeeded":
            target_status = "REUSSI"
            raw_amt = obj.get("amount_received") if obj.get("amount_received") is not None else obj.get("amount")
            amount_cents = int(raw_amt) if raw_amt is not None else None
        elif event_type in {"payment_intent.payment_failed", "payment_intent.canceled"}:
            target_status = (
                "EN_ATTENTE"
                if event_type == "payment_intent.payment_failed"
                else "ECHOUE"
            )
            raw_amt = obj.get("amount")
            amount_cents = int(raw_amt) if raw_amt is not None else None
            err = obj.get("last_payment_error") or {}
            reason = str(
                (err.get("message") if isinstance(err, dict) else "")
                or obj.get("cancellation_reason")
                or "Paiement Stripe refusé ou annulé."
            )[:300]
        elif event_type == "charge.refunded":
            target_status = "REMBOURSE"
            provider_tx_id = str(obj.get("payment_intent") or obj.get("id") or "").strip()
            raw_amt = obj.get("amount_refunded") if obj.get("amount_refunded") is not None else obj.get("amount")
            amount_cents = int(raw_amt) if raw_amt is not None else None
            reason = "Remboursement confirmé via Stripe"

        brand, last4, wallet = self._extraire_details_non_sensibles(obj)
        return EvenementWebhookNormalise(
            provider=self.code,
            event_id=event_id,
            event_type=event_type,
            transaction_reference=tx_ref,
            provider_transaction_id=provider_tx_id,
            target_status=target_status,
            amount_cents=amount_cents,
            currency=currency,
            company_id=company_id,
            reason=reason,
            payment_sub_brand=brand,
            payment_last4=last4,
            wallet_type=wallet,
            target_type=str(metadata.get("target_type") or "").strip()[:32],
        )


class PayPalOrdersAdapter(PasserellePaiementBase):
    """Adaptateur PayPal Orders v2 + vérification cryptographique de webhook."""

    code = "paypal"

    def __init__(
        self,
        *,
        client_id: str = "",
        client_secret: str = "",
        webhook_id: str = "",
        env: str = "",
        use_platform_defaults: bool = True,
    ):
        default_cid = getattr(settings, "PAYPAL_CLIENT_ID", "") if use_platform_defaults else ""
        default_csec = getattr(settings, "PAYPAL_CLIENT_SECRET", "") if use_platform_defaults else ""
        default_wh = getattr(settings, "PAYPAL_WEBHOOK_ID", "") if use_platform_defaults else ""
        default_env = getattr(settings, "PAYPAL_ENV", "sandbox") if use_platform_defaults else "sandbox"
        self._client_id = (client_id or default_cid or "").strip()
        self._client_secret = (client_secret or default_csec or "").strip()
        self._webhook_id = (webhook_id or default_wh or "").strip()
        env_resolu = (env or default_env or "sandbox").strip().lower()
        self._env = "live" if env_resolu == "live" else "sandbox"
        self._base_url = (
            "https://api-m.paypal.com"
            if self._env == "live"
            else "https://api-m.sandbox.paypal.com"
        )
        self.est_configuree = bool(self._client_id and self._client_secret)
        self.est_webhook_configure = bool(self.est_configuree and self._webhook_id)

    def _obtenir_jeton_oauth(self) -> str:
        import requests

        try:
            resp = requests.post(
                f"{self._base_url}/v1/oauth2/token",
                auth=(self._client_id, self._client_secret),
                data={"grant_type": "client_credentials"},
                headers={"Accept": "application/json"},
                timeout=15,
            )
        except requests.RequestException as exc:
            raise RuntimeError(
                "Connexion PayPal interrompue. Le paiement reste en attente; vérifiez son statut avant de réessayer."
            ) from exc
        data = resp.json() if resp.content else {}
        if resp.status_code >= 400 or not data.get("access_token"):
            raise RuntimeError(data.get("error_description") or "Authentification PayPal OAuth refusée.")
        return str(data["access_token"])

    @staticmethod
    def _decouper_custom_id(custom_id: str, invoice_id: str = "") -> tuple[str, str]:
        brut = (custom_id or "").strip()
        if "|" in brut:
            comp, ref = brut.split("|", 1)
            return comp.strip(), (ref.strip() or invoice_id.strip())
        return "", (invoice_id.strip() or brut)

    @staticmethod
    def _valeur_vers_centimes(val: Any) -> int | None:
        if val is None or val == "":
            return None
        try:
            d = Decimal(str(val).strip())
            return int((d * Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        except (InvalidOperation, ValueError):
            return None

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
        company_id: str = "",
        plan_code: str = "",
        idempotency_key: str | None = None,
        supported_currencies: list[str] | tuple[str, ...] | None = None,
        description: str = "",
        extra_metadata: dict[str, str] | None = None,
    ) -> SessionPaiementPasserelle:
        devise = valider_devise_en_ligne_supportee(currency, supported_currencies=supported_currencies)
        if int(amount_cents) <= 0:
            raise ValueError("Le montant de la transaction doit être strictement positif.")
        if not self.est_configuree:
            return SessionPaiementPasserelle(
                ok=False,
                gateway_code=self.code,
                configured=False,
                amount_cents=int(amount_cents),
                currency=devise,
                message="La passerelle PayPal n'est pas encore configurée sur ce serveur.",
            )

        import requests

        token = self._obtenir_jeton_oauth()
        montant_str = f"{(Decimal(int(amount_cents)) / Decimal('100')):.2f}"
        idem = (idempotency_key or f"cl_pp_{transaction_reference}").strip()[:108]
        custom_id = f"{company_id}|{transaction_reference}" if company_id else transaction_reference
        libelle = (
            description.strip()
            or f"ClairLivre {plan_name} ({billing_cycle}) — {company_name}"
        )[:127]

        body = {
            "intent": "CAPTURE",
            "purchase_units": [
                {
                    "reference_id": transaction_reference[:120],
                    "custom_id": custom_id[:127],
                    "invoice_id": transaction_reference[:127],
                    "description": libelle,
                    "amount": {
                        "currency_code": devise,
                        "value": montant_str,
                    },
                }
            ],
        }
        try:
            resp = requests.post(
                f"{self._base_url}/v2/checkout/orders",
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                    "PayPal-Request-Id": idem,
                },
                json=body,
                timeout=15,
            )
        except requests.RequestException as exc:
            raise RuntimeError(
                "Connexion PayPal interrompue. Le paiement reste en attente; vérifiez son statut avant de réessayer."
            ) from exc
        data = resp.json() if resp.content else {}
        if resp.status_code >= 400 or not data.get("id"):
            raise RuntimeError(data.get("message") or "Impossible de créer la commande PayPal.")

        order_id = str(data["id"])
        approve_url = None
        for lien in data.get("links") or []:
            if isinstance(lien, dict) and lien.get("rel") in {"approve", "payer-action"}:
                approve_url = str(lien.get("href") or "")
                break

        return SessionPaiementPasserelle(
            ok=True,
            gateway_code=self.code,
            configured=True,
            checkout_url=approve_url,
            provider_transaction_id=order_id,
            provider_order_id=order_id,
            amount_cents=int(amount_cents),
            currency=devise,
            message="Commande PayPal v2 initialisée.",
        )

    def capturer_commande(self, order_id: str) -> dict[str, Any]:
        if not self.est_configuree:
            raise RuntimeError("Passerelle PayPal non configurée.")
        import requests

        token = self._obtenir_jeton_oauth()
        try:
            resp = requests.post(
                f"{self._base_url}/v2/checkout/orders/{order_id}/capture",
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
                json={},
                timeout=15,
            )
        except requests.RequestException as exc:
            data = self._obtenir_commande(order_id, token)
            if str(data.get("status") or "").upper() != "COMPLETED":
                raise RuntimeError(
                    "Connexion PayPal interrompue pendant la confirmation. Le statut reste à vérifier; ne relancez pas un nouveau paiement."
                ) from exc
        else:
            data = resp.json() if resp.content else {}
            if resp.status_code >= 400:
                if resp.status_code != 422:
                    raise RuntimeError(
                        data.get("message") or "Échec de capture de la commande PayPal."
                    )
                data = self._obtenir_commande(order_id, token)
                if str(data.get("status") or "").upper() != "COMPLETED":
                    raise RuntimeError(
                        data.get("message")
                        or "La capture PayPal n'est pas confirmée; réessayez avec la même commande."
                    )

        pu = (data.get("purchase_units") or [{}])[0] or {}
        captures = ((pu.get("payments") or {}).get("captures")) or []
        capture = captures[0] if captures else {}
        amount_obj = capture.get("amount") or pu.get("amount") or {}
        company_id, tx_ref = self._decouper_custom_id(
            str(capture.get("custom_id") or pu.get("custom_id") or ""),
            str(capture.get("invoice_id") or pu.get("invoice_id") or ""),
        )
        return {
            "order_id": str(data.get("id") or order_id),
            "capture_id": str(capture.get("id") or order_id),
            "status": str(capture.get("status") or data.get("status") or "").upper(),
            "amount_cents": self._valeur_vers_centimes(amount_obj.get("value")),
            "currency": str(amount_obj.get("currency_code") or "").upper(),
            "company_id": company_id,
            "transaction_reference": tx_ref,
        }

    def _obtenir_commande(self, order_id: str, token: str) -> dict[str, Any]:
        import requests

        try:
            resp = requests.get(
                f"{self._base_url}/v2/checkout/orders/{order_id}",
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
                timeout=15,
            )
        except requests.RequestException as exc:
            raise RuntimeError(
                "Impossible de vérifier le statut de la commande PayPal pour le moment."
            ) from exc
        data = resp.json() if resp.content else {}
        if resp.status_code >= 400:
            raise RuntimeError(
                data.get("message") or "Impossible de vérifier le statut de la commande PayPal."
            )
        return data

    def verifier_signature_webhook_headers(
        self, raw_body: bytes, headers: Mapping[str, Any]
    ) -> bool:
        if not self.est_webhook_configure:
            return False
        auth_algo = _extraire_header_ci(headers, "PAYPAL-AUTH-ALGO")
        cert_url = _extraire_header_ci(headers, "PAYPAL-CERT-URL")
        tx_id = _extraire_header_ci(headers, "PAYPAL-TRANSMISSION-ID")
        tx_sig = _extraire_header_ci(headers, "PAYPAL-TRANSMISSION-SIG")
        tx_time = _extraire_header_ci(headers, "PAYPAL-TRANSMISSION-TIME")
        if not all([auth_algo, cert_url, tx_id, tx_sig, tx_time]):
            return False

        try:
            webhook_event = json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return False

        import requests

        token = self._obtenir_jeton_oauth()
        try:
            resp = requests.post(
                f"{self._base_url}/v1/notifications/verify-webhook-signature",
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
                json={
                    "auth_algo": auth_algo,
                    "cert_url": cert_url,
                    "transmission_id": tx_id,
                    "transmission_sig": tx_sig,
                    "transmission_time": tx_time,
                    "webhook_id": self._webhook_id,
                    "webhook_event": webhook_event,
                },
                timeout=15,
            )
        except requests.RequestException as exc:
            raise RuntimeError("Impossible de vérifier le webhook PayPal pour le moment.") from exc
        if resp.status_code >= 400:
            return False
        data = resp.json() if resp.content else {}
        return str(data.get("verification_status") or "").upper() == "SUCCESS"

    def verifier_signature_webhook(self, raw_body: bytes, signature: str) -> bool:
        return False

    def analyser_webhook(
        self, raw_body: bytes, headers: Mapping[str, Any]
    ) -> EvenementWebhookNormalise:
        if not self.verifier_signature_webhook_headers(raw_body, headers):
            raise PermissionError("Signature webhook PayPal invalide ou webhook ID non configuré.")

        try:
            event = json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ValueError("Charge utile webhook PayPal JSON invalide.") from exc

        event_id = str(event.get("id") or "").strip()
        event_type = str(event.get("event_type") or "").strip()
        resource = event.get("resource") or {}
        if not event_id or not event_type or not isinstance(resource, dict):
            raise ValueError("Événement webhook PayPal incomplet.")

        company_id, tx_ref = self._decouper_custom_id(
            str(resource.get("custom_id") or ""),
            str(resource.get("invoice_id") or ""),
        )
        related_order_id = str(
            ((resource.get("supplementary_data") or {}).get("related_ids") or {}).get("order_id")
            or ""
        ).strip()
        provider_tx_id = str(resource.get("id") or related_order_id or "").strip()

        amount_obj = resource.get("amount") or {}
        if not isinstance(amount_obj, dict):
            amount_obj = {}
        amount_cents = self._valeur_vers_centimes(amount_obj.get("value"))
        currency = str(amount_obj.get("currency_code") or "").strip().upper()

        target_status: str | None = None
        reason = ""
        if event_type == "PAYMENT.CAPTURE.COMPLETED":
            target_status = "REUSSI"
        elif event_type in {"PAYMENT.CAPTURE.DENIED", "PAYMENT.CAPTURE.DECLINED"}:
            target_status = "ECHOUE"
            reason = f"Paiement PayPal refusé ({event_type})"
        elif event_type in {"PAYMENT.CAPTURE.REFUNDED", "PAYMENT.CAPTURE.REVERSED"}:
            target_status = "REMBOURSE"
            reason = f"Remboursement / annulation PayPal ({event_type})"

        return EvenementWebhookNormalise(
            provider=self.code,
            event_id=event_id,
            event_type=event_type,
            transaction_reference=tx_ref,
            provider_transaction_id=provider_tx_id,
            target_status=target_status,
            amount_cents=amount_cents,
            currency=currency,
            company_id=company_id,
            reason=reason,
            payment_sub_brand="paypal",
            payment_last4="",
            wallet_type="paypal",
        )


def obtenir_passerelle_paiement() -> PasserellePaiementBase:
    code = (getattr(settings, "PAYMENT_GATEWAY", "non_configuree") or "non_configuree").strip().lower()
    secret = (getattr(settings, "PAYMENT_WEBHOOK_SECRET", "") or "").strip()
    checkout_base = (getattr(settings, "PAYMENT_CHECKOUT_BASE_URL", "") or "").strip()
    if code == "stripe" and getattr(settings, "STRIPE_SECRET_KEY", ""):
        return StripePaymentElementAdapter()
    if code == "paypal" and getattr(settings, "PAYPAL_CLIENT_ID", "") and getattr(settings, "PAYPAL_CLIENT_SECRET", ""):
        return PayPalOrdersAdapter()
    if secret and code != "non_configuree":
        return PasserelleWebhookHMAC(code=code, webhook_secret=secret, checkout_base_url=checkout_base)
    return PasserelleNonConfiguree()


def obtenir_passerelle_pour_moyen(method_code: str) -> PasserellePaiementBase:
    code = (method_code or "").strip().lower()
    if code in {"carte_en_ligne", "stripe"}:
        return StripePaymentElementAdapter()
    if code == "paypal":
        return PayPalOrdersAdapter()
    return TransfertManuelAdapter(code=code or "transfert_manuel")
