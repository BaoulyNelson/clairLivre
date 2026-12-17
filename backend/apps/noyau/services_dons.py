"""Services métier atomiques et idempotents pour les dons / soutiens à la plateforme ClairLivre."""
from __future__ import annotations

from decimal import Decimal
import hashlib
from typing import Any
import uuid

from django.db import IntegrityError, transaction
from django.utils import timezone

from .models import DonPlateforme, Entreprise, EvenementWebhookPaiement
from .moyens_paiement import (
    calculer_montant_converti_serveur,
    obtenir_moyen_paiement,
)
from .passerelles_paiement import (
    EvenementWebhookNormalise,
    PayPalOrdersAdapter,
    SessionPaiementPasserelle,
    obtenir_passerelle_pour_moyen,
    valider_devise_en_ligne_supportee,
)


def _generer_reference_don() -> str:
    return f"DON-{uuid.uuid4().hex[:12].upper()}"


def serialiser_don_plateforme(don: DonPlateforme) -> dict[str, Any]:
    return {
        "id": str(don.id),
        "transactionReference": don.transaction_reference,
        "donorName": don.donor_name or "",
        "companyName": don.company_name or "",
        "message": don.message or "",
        "amountCents": int(don.amount_cents),
        "currency": don.currency,
        "status": don.status,
        "gatewayCode": don.gateway_code,
        "paymentMethod": don.payment_method or "",
        "paymentSubBrand": don.payment_sub_brand or "",
        "paymentLast4": don.payment_last4 or "",
        "walletType": don.wallet_type or "",
        "exchangeRateApplied": (
            float(don.exchange_rate_applied)
            if don.exchange_rate_applied is not None
            else None
        ),
        "convertedAmountCents": (
            int(don.converted_amount_cents)
            if don.converted_amount_cents is not None
            else None
        ),
        "convertedCurrency": don.converted_currency or don.currency,
        "proofReference": don.proof_reference or "",
        "providerTransactionId": don.provider_transaction_id or "",
        "failureReason": don.failure_reason or "",
        "refundReason": don.refund_reason or "",
        "paidAt": don.paid_at.isoformat() if don.paid_at else None,
        "refundedAt": don.refunded_at.isoformat() if don.refunded_at else None,
        "createdAt": don.created_at.isoformat() if don.created_at else None,
    }


@transaction.atomic
def creer_don_plateforme(
    *,
    amount_cents: int,
    currency: str = "USD",
    payment_method: str,
    donor_name: str = "",
    donor_email: str = "",
    company_name: str = "",
    message: str = "",
    proof_reference: str = "",
    entreprise: Entreprise | None = None,
    utilisateur=None,
    source_ip: str = "",
) -> DonPlateforme:
    """Crée un enregistrement DonPlateforme avec calcul autoritaire de conversion serveur."""
    try:
        montant = int(amount_cents)
    except (TypeError, ValueError) as exc:
        raise ValueError("Montant du don invalide.") from exc
    if montant < 100 or montant > 100_000_000:
        raise ValueError("Le montant du don doit être compris entre 1,00 USD et 1 000 000,00 USD.")

    code_norm = (payment_method or "").strip().lower()
    moyen = obtenir_moyen_paiement(code_norm)
    if not moyen:
        raise ValueError("Moyen de paiement non reconnu.")

    devise = (currency or "USD").strip().upper()
    if moyen.get("flowType") in {"stripe_element", "paypal_checkout"}:
        devise = valider_devise_en_ligne_supportee(devise)

    conv = calculer_montant_converti_serveur(
        amount_cents=montant,
        base_currency=devise,
        method_code=code_norm,
    )
    flow_type = moyen.get("flowType") or "manual_proof"
    preuve = (proof_reference or "").strip()[:120]

    if flow_type == "stripe_element":
        gateway_code = "stripe"
        statut_initial = DonPlateforme.Statut.EN_ATTENTE
    elif flow_type == "paypal_checkout":
        gateway_code = "paypal"
        statut_initial = DonPlateforme.Statut.EN_ATTENTE
    else:
        gateway_code = code_norm
        statut_initial = (
            DonPlateforme.Statut.EN_VERIFICATION
            if preuve
            else DonPlateforme.Statut.EN_ATTENTE
        )

    return DonPlateforme.objects.create(
        entreprise=entreprise,
        utilisateur=utilisateur if (utilisateur and getattr(utilisateur, "is_authenticated", False)) else None,
        donor_name=(donor_name or "").strip()[:160],
        donor_email=(donor_email or "").strip()[:254],
        company_name=(company_name or (entreprise.name if entreprise else "")).strip()[:180],
        message=(message or "").strip()[:300],
        amount_cents=montant,
        currency=devise,
        status=statut_initial,
        gateway_code=gateway_code,
        payment_method=code_norm,
        exchange_rate_applied=conv["exchangeRateApplied"],
        converted_amount_cents=conv["convertedAmountCents"],
        converted_currency=conv["convertedCurrency"],
        proof_reference=preuve,
        transaction_reference=_generer_reference_don(),
        source_ip=(source_ip or "")[:64],
    )


@transaction.atomic
def preparer_session_passerelle_don(
    *,
    don: DonPlateforme,
    method_code: str,
    customer_email: str = "",
    adapter_override=None,
) -> tuple[DonPlateforme, SessionPaiementPasserelle]:
    """Initialise une session Stripe PaymentIntent ou PayPal Order v2 pour un don plateforme."""
    don = DonPlateforme.objects.select_for_update().get(pk=don.pk)
    if don.status in {
        DonPlateforme.Statut.REUSSI,
        DonPlateforme.Statut.ECHOUE,
        DonPlateforme.Statut.REMBOURSE,
    }:
        raise ValueError("Ce don est déjà finalisé et ne peut plus être modifié.")

    code_norm = (method_code or "").strip().lower()
    moyen = obtenir_moyen_paiement(code_norm)
    if not moyen or moyen.get("flowType") not in {"stripe_element", "paypal_checkout"}:
        raise ValueError("Moyen de paiement en ligne non reconnu (utilisez carte_en_ligne ou paypal).")

    devise = valider_devise_en_ligne_supportee(don.currency)
    passerelle = adapter_override or obtenir_passerelle_pour_moyen(code_norm)
    email_eff = (customer_email or don.donor_email or "").strip()

    session_gw = passerelle.creer_session_paiement(
        transaction_reference=don.transaction_reference,
        amount_cents=int(don.amount_cents),
        currency=devise,
        plan_name="Soutien ClairLivre",
        billing_cycle="don",
        customer_email=email_eff,
        company_name=don.company_name or don.donor_name or "Donateur ClairLivre",
        company_id=str(don.entreprise_id) if don.entreprise_id else "",
        plan_code="don_plateforme",
        idempotency_key=f"cl_don_{code_norm}_{don.id}",
        description=f"Don de soutien ClairLivre ({don.transaction_reference})",
        extra_metadata={"target_type": "donation"},
    )

    if session_gw.configured and session_gw.ok:
        don.payment_method = code_norm
        don.gateway_code = session_gw.gateway_code
        don.provider_transaction_id = (
            session_gw.provider_transaction_id or don.provider_transaction_id or ""
        )[:120]
        don.exchange_rate_applied = Decimal("1.00")
        don.converted_amount_cents = int(don.amount_cents)
        don.converted_currency = devise
        don.save(
            update_fields=[
                "payment_method",
                "gateway_code",
                "provider_transaction_id",
                "exchange_rate_applied",
                "converted_amount_cents",
                "converted_currency",
                "updated_at",
            ]
        )

    return don, session_gw


@transaction.atomic
def appliquer_transition_don(
    *,
    don: DonPlateforme,
    nouveau_statut: str,
    provider_transaction_id: str = "",
    reason: str = "",
) -> tuple[DonPlateforme, bool]:
    """Applique de façon atomique et idempotente une transition sur DonPlateforme."""
    don = DonPlateforme.objects.select_for_update().get(pk=don.pk)
    if don.status == nouveau_statut:
        return don, True

    if don.status == DonPlateforme.Statut.REUSSI and nouveau_statut != DonPlateforme.Statut.REMBOURSE:
        return don, True
    if don.status == DonPlateforme.Statut.REMBOURSE:
        return don, True

    maintenant = timezone.now()
    if nouveau_statut == DonPlateforme.Statut.REUSSI:
        don.status = DonPlateforme.Statut.REUSSI
        don.failure_reason = ""
        if provider_transaction_id:
            don.provider_transaction_id = provider_transaction_id[:120]
        if not don.paid_at:
            don.paid_at = maintenant
        don.save(
            update_fields=[
                "status",
                "failure_reason",
                "provider_transaction_id",
                "paid_at",
                "updated_at",
            ]
        )
        return don, False

    if nouveau_statut == DonPlateforme.Statut.ECHOUE:
        if don.status == DonPlateforme.Statut.REUSSI:
            return don, True
        don.status = DonPlateforme.Statut.ECHOUE
        don.failure_reason = (reason or "Paiement refusé ou annulé.")[:500]
        if provider_transaction_id:
            don.provider_transaction_id = provider_transaction_id[:120]
        don.save(update_fields=["status", "failure_reason", "provider_transaction_id", "updated_at"])
        return don, False

    if nouveau_statut == DonPlateforme.Statut.REMBOURSE:
        if don.status != DonPlateforme.Statut.REUSSI:
            raise ValueError("Seul un don réussi peut être remboursé.")
        don.status = DonPlateforme.Statut.REMBOURSE
        don.refund_reason = (reason or "Remboursement confirmé.")[:500]
        if not don.refunded_at:
            don.refunded_at = maintenant
        don.save(update_fields=["status", "refund_reason", "refunded_at", "updated_at"])
        return don, False

    raise ValueError(f"Transition de don non supportée : {nouveau_statut}")


@transaction.atomic
def capturer_commande_paypal_don(
    *,
    don: DonPlateforme,
    order_id: str,
    adapter_override: PayPalOrdersAdapter | None = None,
) -> tuple[DonPlateforme, bool]:
    """Capture côté serveur une commande PayPal approuvée pour un don plateforme."""
    don = DonPlateforme.objects.select_for_update().get(pk=don.pk)
    if don.status == DonPlateforme.Statut.REUSSI:
        return don, True
    if don.status in {DonPlateforme.Statut.ECHOUE, DonPlateforme.Statut.REMBOURSE}:
        raise ValueError("Ce don est déjà finalisé et ne peut plus être capturé.")

    order_norm = (order_id or "").strip()
    if not order_norm:
        raise ValueError("Identifiant de commande PayPal requis.")
    if (
        don.provider_transaction_id
        and don.payment_method == "paypal"
        and don.provider_transaction_id != order_norm
    ):
        raise ValueError("La commande PayPal ne correspond pas à ce don.")

    valider_devise_en_ligne_supportee(don.currency)
    passerelle = adapter_override or PayPalOrdersAdapter()
    if not passerelle.est_configuree:
        raise RuntimeError("La passerelle PayPal n'est pas configurée sur ce serveur.")

    capture = passerelle.capturer_commande(order_norm)
    if capture.get("transaction_reference") and capture["transaction_reference"] != don.transaction_reference:
        raise ValueError("Référence de don PayPal incohérente.")
    if capture.get("amount_cents") is None or int(capture["amount_cents"]) != int(don.amount_cents):
        raise ValueError("Montant capturé PayPal incohérent avec le don.")
    if not capture.get("currency") or str(capture["currency"]).upper() != don.currency.upper():
        raise ValueError("Devise capturée PayPal incohérente avec le don.")
    if capture.get("status") != "COMPLETED":
        raise ValueError(f"Capture PayPal non finalisée (statut : {capture.get('status') or 'INCONNU'}).")

    don.payment_method = "paypal"
    don.gateway_code = "paypal"
    don.payment_sub_brand = "paypal"
    don.wallet_type = "paypal"
    don.save(
        update_fields=[
            "payment_method",
            "gateway_code",
            "payment_sub_brand",
            "wallet_type",
            "updated_at",
        ]
    )

    return appliquer_transition_don(
        don=don,
        nouveau_statut=DonPlateforme.Statut.REUSSI,
        provider_transaction_id=str(capture.get("capture_id") or order_norm)[:120],
    )


@transaction.atomic
def traiter_webhook_don(
    *,
    evenement: EvenementWebhookNormalise,
    raw_body: bytes = b"",
) -> dict[str, Any]:
    """Traite de manière idempotente et atomique un webhook Stripe/PayPal destiné à un don."""
    payload_sha256 = hashlib.sha256(raw_body or b"").hexdigest()

    deja = (
        EvenementWebhookPaiement.objects.select_for_update()
        .filter(provider=evenement.provider, event_id=evenement.event_id)
        .first()
    )
    if deja:
        don_existant = (
            DonPlateforme.objects.filter(transaction_reference=deja.transaction_reference).first()
            if deja.transaction_reference
            else None
        )
        return {
            "duplicate": True,
            "ignored": deja.status == EvenementWebhookPaiement.StatutTraitement.IGNORE,
            "idempotent": True,
            "donation": don_existant,
        }

    if evenement.target_status is None:
        try:
            with transaction.atomic():
                EvenementWebhookPaiement.objects.create(
                    provider=evenement.provider,
                    event_id=evenement.event_id,
                    event_type=evenement.event_type,
                    target_type="donation",
                    transaction_reference=evenement.transaction_reference[:80],
                    payload_sha256=payload_sha256,
                    status=EvenementWebhookPaiement.StatutTraitement.IGNORE,
                )
        except IntegrityError:
            return {"duplicate": True, "ignored": True, "idempotent": True, "donation": None}
        return {"duplicate": False, "ignored": True, "idempotent": True, "donation": None}

    don = None
    if evenement.transaction_reference:
        don = (
            DonPlateforme.objects.select_for_update()
            .filter(transaction_reference=evenement.transaction_reference)
            .first()
        )
    if not don and evenement.provider_transaction_id:
        don = (
            DonPlateforme.objects.select_for_update()
            .filter(provider_transaction_id=evenement.provider_transaction_id)
            .first()
        )
    if not don:
        raise LookupError("Don introuvable.")

    if don.entreprise_id and evenement.company_id and str(evenement.company_id).strip() != str(don.entreprise_id):
        raise ValueError("Identifiant d'entreprise (company_id) webhook incohérent avec le don.")
    if evenement.amount_cents is None or int(evenement.amount_cents) != int(don.amount_cents):
        raise ValueError("Montant webhook incohérent avec le don.")
    devise_evt = valider_devise_en_ligne_supportee(evenement.currency)
    if devise_evt != don.currency.upper():
        raise ValueError("Devise webhook incohérente avec le don.")

    champs_maj: list[str] = []
    if not don.payment_method:
        don.payment_method = "carte_en_ligne" if evenement.provider == "stripe" else evenement.provider
        champs_maj.append("payment_method")
    if don.gateway_code in {"", "non_configuree"}:
        don.gateway_code = evenement.provider
        champs_maj.append("gateway_code")
    if evenement.payment_sub_brand and not don.payment_sub_brand:
        don.payment_sub_brand = evenement.payment_sub_brand[:32]
        champs_maj.append("payment_sub_brand")
    if evenement.payment_last4 and not don.payment_last4:
        don.payment_last4 = evenement.payment_last4[:8]
        champs_maj.append("payment_last4")
    if evenement.wallet_type and not don.wallet_type:
        don.wallet_type = evenement.wallet_type[:32]
        champs_maj.append("wallet_type")
    if champs_maj:
        don.save(update_fields=[*champs_maj, "updated_at"])

    if evenement.target_status == DonPlateforme.Statut.EN_ATTENTE:
        idempotent = don.status != DonPlateforme.Statut.EN_ATTENTE
        if not idempotent:
            don.failure_reason = evenement.reason[:300]
            if evenement.provider_transaction_id:
                don.provider_transaction_id = evenement.provider_transaction_id[:120]
            don.save(
                update_fields=[
                    "failure_reason",
                    "provider_transaction_id",
                    "updated_at",
                ]
            )
        don_maj = don
    else:
        don_maj, idempotent = appliquer_transition_don(
            don=don,
            nouveau_statut=evenement.target_status,
            provider_transaction_id=evenement.provider_transaction_id[:120],
            reason=evenement.reason[:300],
        )

    try:
        with transaction.atomic():
            EvenementWebhookPaiement.objects.create(
                provider=evenement.provider,
                event_id=evenement.event_id,
                event_type=evenement.event_type,
                target_type="donation",
                transaction_reference=don_maj.transaction_reference,
                entreprise=don_maj.entreprise,
                payload_sha256=payload_sha256,
                status=EvenementWebhookPaiement.StatutTraitement.TRAITE,
            )
    except IntegrityError:
        return {"duplicate": True, "ignored": False, "idempotent": True, "donation": don_maj}

    return {"duplicate": False, "ignored": False, "idempotent": idempotent, "donation": don_maj}
