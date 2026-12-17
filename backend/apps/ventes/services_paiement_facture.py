"""Services transactionnels de paiement en ligne pour les factures clients (Stripe Payment Element & PayPal Orders v2)."""
from decimal import Decimal
import hashlib
import secrets
from typing import Any
import uuid

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.banque.models import CompteBancaire, TransactionBancaire
from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.models import Entreprise, EvenementWebhookPaiement, JournalAudit
from apps.noyau.passerelles_paiement import (
    EvenementWebhookNormalise,
    PayPalOrdersAdapter,
    SessionPaiementPasserelle,
    StripePaymentElementAdapter,
    valider_devise_en_ligne_supportee,
)
from apps.noyau.secrets_integrations import chiffrer_secret, dechiffrer_secret
from apps.noyau.services_snapshot import (
    _projeter_encaissement_client,
    _projeter_transaction_bancaire,
)
from apps.noyau.validators import convertir_centimes_base_decimal
from .models import (
    ConfigPasserelleFacturesEntreprise,
    DocumentVente,
    EncaissementClient,
    PaiementEnLigneFacture,
)
from .services import construire_projection_document_vente
from .services_stock import inserer_projections_dans_snapshot


def normaliser_devises_config(devises: Any) -> list[str]:
    if not isinstance(devises, (list, tuple)):
        return ["USD"]
    propres: list[str] = []
    for item in devises:
        code = str(item or "").strip().upper()
        if len(code) == 3 and code.isalpha() and code not in propres:
            propres.append(code)
    return propres or ["USD"]


def obtenir_ou_creer_config_passerelles(
    entreprise: Entreprise,
) -> ConfigPasserelleFacturesEntreprise:
    config = ConfigPasserelleFacturesEntreprise.objects.filter(entreprise=entreprise).first()
    if config:
        return config
    try:
        with transaction.atomic():
            return ConfigPasserelleFacturesEntreprise.objects.create(
                entreprise=entreprise,
                supported_currencies=["USD"],
            )
    except IntegrityError:
        return ConfigPasserelleFacturesEntreprise.objects.get(entreprise=entreprise)


def _masquer_hint(val: str) -> str:
    propre = (val or "").strip()
    if not propre:
        return ""
    if len(propre) <= 4:
        return "••••"
    return f"••••{propre[-4:]}"


def construire_adaptateur_stripe_entreprise(
    config: ConfigPasserelleFacturesEntreprise,
) -> StripePaymentElementAdapter:
    return StripePaymentElementAdapter(
        secret_key=dechiffrer_secret(config.stripe_secret_key_encrypted),
        publishable_key=(config.stripe_publishable_key or "").strip(),
        webhook_secret=dechiffrer_secret(config.stripe_webhook_secret_encrypted),
        use_platform_defaults=False,
    )


def construire_adaptateur_paypal_entreprise(
    config: ConfigPasserelleFacturesEntreprise,
) -> PayPalOrdersAdapter:
    return PayPalOrdersAdapter(
        client_id=(config.paypal_client_id or "").strip(),
        client_secret=dechiffrer_secret(config.paypal_client_secret_encrypted),
        webhook_id=(config.paypal_webhook_id or "").strip(),
        env=(config.paypal_env or "sandbox").strip(),
        use_platform_defaults=False,
    )


def _resoudre_compte_bancaire_encaissement(
    entreprise: Entreprise,
    config: ConfigPasserelleFacturesEntreprise | None,
    currency: str,
) -> CompteBancaire | None:
    devise = (currency or entreprise.primary_currency or "USD").strip().upper()
    if config and config.default_bank_account_id:
        compte_def = CompteBancaire.objects.filter(
            entreprise=entreprise,
            id=config.default_bank_account_id,
        ).first()
        if compte_def and compte_def.currency.upper() == devise:
            return compte_def

    compte_devise = (
        CompteBancaire.objects.filter(entreprise=entreprise, currency__iexact=devise)
        .order_by("type", "name")
        .first()
    )
    if compte_devise:
        return compte_devise

    if config and config.default_bank_account_id:
        return CompteBancaire.objects.filter(
            entreprise=entreprise,
            id=config.default_bank_account_id,
        ).first()
    return None


def _resoudre_comptes_gl_encaissement(
    entreprise: Entreprise,
    compte_bancaire: CompteBancaire,
) -> tuple[CompteComptable, CompteComptable]:
    compte_treso = CompteComptable.objects.filter(
        entreprise=entreprise,
        id=compte_bancaire.gl_account_id,
    ).first()
    compte_clients = next(
        (
            compte
            for code in ("1200", "P4-1200")
            if (compte := CompteComptable.objects.filter(entreprise=entreprise, code=code).first())
        ),
        None,
    )
    if compte_treso is None or compte_clients is None:
        raise ValueError(
            "Le compte de trésorerie associé ou le compte clients (1200) n'est pas configuré."
        )
    return compte_treso, compte_clients


def obtenir_config_public_passerelles_factures(
    entreprise: Entreprise,
    document_currency: str | None = None,
) -> dict[str, Any]:
    config = ConfigPasserelleFacturesEntreprise.objects.filter(entreprise=entreprise).first()
    if not config:
        return {
            "supportedCurrencies": ["USD"],
            "currencySupported": False,
            "configuredBankAvailable": False,
            "stripe": {
                "enabled": False,
                "publishableKey": "",
                "wallets": ["apple_pay", "google_pay"],
            },
            "paypal": {
                "enabled": False,
                "clientId": "",
                "env": "sandbox",
            },
        }

    devises = normaliser_devises_config(config.supported_currencies)
    devise_doc = (document_currency or "").strip().upper()
    devise_ok = True if not devise_doc else (devise_doc in devises)

    banque = _resoudre_compte_bancaire_encaissement(
        entreprise, config, devise_doc or entreprise.primary_currency
    )
    banque_ok = False
    if banque is not None:
        banque_ok = CompteComptable.objects.filter(
            entreprise=entreprise, id=banque.gl_account_id
        ).exists() and any(
            CompteComptable.objects.filter(entreprise=entreprise, code=code).exists()
            for code in ("1200", "P4-1200")
        )

    stripe_ok = bool(
        config.stripe_enabled
        and (config.stripe_publishable_key or "").strip()
        and dechiffrer_secret(config.stripe_secret_key_encrypted)
        and devise_ok
        and banque_ok
    )
    paypal_ok = bool(
        config.paypal_enabled
        and (config.paypal_client_id or "").strip()
        and dechiffrer_secret(config.paypal_client_secret_encrypted)
        and devise_ok
        and banque_ok
    )

    return {
        "supportedCurrencies": devises,
        "currencySupported": devise_ok,
        "configuredBankAvailable": banque_ok,
        "stripe": {
            "enabled": stripe_ok,
            "publishableKey": config.stripe_publishable_key.strip() if stripe_ok else "",
            "wallets": ["apple_pay", "google_pay"],
        },
        "paypal": {
            "enabled": paypal_ok,
            "clientId": config.paypal_client_id.strip() if paypal_ok else "",
            "env": config.paypal_env or "sandbox",
        },
    }


def serialiser_config_marchand_passerelles(
    config: ConfigPasserelleFacturesEntreprise,
    base_url: str = "",
) -> dict[str, Any]:
    racine = base_url.rstrip("/")
    company_id = str(config.entreprise_id)
    return {
        "stripeEnabled": bool(config.stripe_enabled),
        "stripePublishableKey": config.stripe_publishable_key or "",
        "hasStripeSecret": bool(config.stripe_secret_key_encrypted),
        "stripeSecretHint": config.stripe_secret_hint or "",
        "hasStripeWebhookSecret": bool(config.stripe_webhook_secret_encrypted),
        "stripeWebhookHint": config.stripe_webhook_hint or "",
        "paypalEnabled": bool(config.paypal_enabled),
        "paypalEnv": config.paypal_env or "sandbox",
        "paypalClientId": config.paypal_client_id or "",
        "hasPayPalSecret": bool(config.paypal_client_secret_encrypted),
        "paypalSecretHint": config.paypal_secret_hint or "",
        "paypalWebhookId": config.paypal_webhook_id or "",
        "defaultBankAccountId": str(config.default_bank_account_id) if config.default_bank_account_id else None,
        "supportedCurrencies": normaliser_devises_config(config.supported_currencies),
        "stripeWebhookUrl": f"{racine}/api/v1/ventes/portail/webhook/stripe/{company_id}/",
        "paypalWebhookUrl": f"{racine}/api/v1/ventes/portail/webhook/paypal/{company_id}/",
    }


@transaction.atomic
def enregistrer_config_marchand_passerelles(
    *,
    entreprise: Entreprise,
    donnees: dict[str, Any],
) -> ConfigPasserelleFacturesEntreprise:
    config = obtenir_ou_creer_config_passerelles(entreprise)
    config = ConfigPasserelleFacturesEntreprise.objects.select_for_update().get(pk=config.pk)

    if "stripeEnabled" in donnees:
        config.stripe_enabled = bool(donnees.get("stripeEnabled"))
    if "stripePublishableKey" in donnees:
        config.stripe_publishable_key = str(donnees.get("stripePublishableKey") or "").strip()
    if donnees.get("clearStripeSecret"):
        config.stripe_secret_key_encrypted = ""
        config.stripe_secret_hint = ""
    elif str(donnees.get("stripeSecretKey") or "").strip():
        secret = str(donnees.get("stripeSecretKey") or "").strip()
        config.stripe_secret_key_encrypted = chiffrer_secret(secret)
        config.stripe_secret_hint = _masquer_hint(secret)

    if donnees.get("clearStripeWebhookSecret"):
        config.stripe_webhook_secret_encrypted = ""
        config.stripe_webhook_hint = ""
    elif str(donnees.get("stripeWebhookSecret") or "").strip():
        wh_secret = str(donnees.get("stripeWebhookSecret") or "").strip()
        config.stripe_webhook_secret_encrypted = chiffrer_secret(wh_secret)
        config.stripe_webhook_hint = _masquer_hint(wh_secret)

    if "paypalEnabled" in donnees:
        config.paypal_enabled = bool(donnees.get("paypalEnabled"))
    if "paypalEnv" in donnees:
        env_brut = str(donnees.get("paypalEnv") or "sandbox").strip().lower()
        config.paypal_env = (
            ConfigPasserelleFacturesEntreprise.EnvPayPal.LIVE
            if env_brut == "live"
            else ConfigPasserelleFacturesEntreprise.EnvPayPal.SANDBOX
        )
    if "paypalClientId" in donnees:
        config.paypal_client_id = str(donnees.get("paypalClientId") or "").strip()
    if donnees.get("clearPayPalSecret"):
        config.paypal_client_secret_encrypted = ""
        config.paypal_secret_hint = ""
    elif str(donnees.get("paypalClientSecret") or "").strip():
        pp_secret = str(donnees.get("paypalClientSecret") or "").strip()
        config.paypal_client_secret_encrypted = chiffrer_secret(pp_secret)
        config.paypal_secret_hint = _masquer_hint(pp_secret)
    if "paypalWebhookId" in donnees:
        config.paypal_webhook_id = str(donnees.get("paypalWebhookId") or "").strip()

    if "defaultBankAccountId" in donnees:
        brut_bank = str(donnees.get("defaultBankAccountId") or "").strip()
        if not brut_bank:
            config.default_bank_account_id = None
        else:
            try:
                bank_uuid = uuid.UUID(brut_bank)
            except ValueError as exc:
                raise ValueError("Identifiant de compte bancaire invalide.") from exc
            banque = CompteBancaire.objects.filter(entreprise=entreprise, id=bank_uuid).first()
            if not banque:
                raise ValueError("Le compte bancaire sélectionné n'appartient pas à cette entreprise.")
            config.default_bank_account_id = banque.id

    if "supportedCurrencies" in donnees:
        config.supported_currencies = normaliser_devises_config(donnees.get("supportedCurrencies"))

    if config.stripe_enabled and (
        not config.stripe_publishable_key or not config.stripe_secret_key_encrypted
    ):
        raise ValueError(
            "Renseignez la clé publique et la clé secrète Stripe avant d'activer le paiement par carte."
        )
    if config.paypal_enabled and (
        not config.paypal_client_id or not config.paypal_client_secret_encrypted
    ):
        raise ValueError(
            "Renseignez le Client ID et le Client Secret PayPal avant d'activer PayPal."
        )

    config.save()
    return config


def _verifier_document_payable(document: DocumentVente) -> int:
    if document.type not in {
        DocumentVente.TypeDocument.FACTURE,
        DocumentVente.TypeDocument.RECU_VENTE,
    }:
        raise ValueError("Ce document ne permet pas le règlement en ligne.")
    if document.status in {
        DocumentVente.Statut.BROUILLON,
        DocumentVente.Statut.ANNULEE,
        DocumentVente.Statut.CONVERTI,
    }:
        raise ValueError("Ce document n'est pas payable en ligne dans son statut actuel.")
    if document.entreprise.is_deleted or document.entreprise.is_suspended:
        raise PermissionError("L'espace émetteur de cette facture est indisponible.")
    montant_net = max(0, int(document.total_cents) - int(document.withholding_cents))
    return max(0, montant_net - int(document.paid_cents))


def resoudre_donnees_portail_facture_par_token(share_token: str) -> dict[str, Any]:
    try:
        token_uuid = uuid.UUID(str(share_token))
    except (TypeError, ValueError) as exc:
        raise LookupError("Lien de facture invalide.") from exc

    document = (
        DocumentVente.objects.select_related("entreprise", "customer")
        .prefetch_related("lines")
        .filter(share_token=token_uuid)
        .first()
    )
    if not document:
        raise LookupError("Facture introuvable.")

    solde_ouvert = _verifier_document_payable(document)
    entreprise = document.entreprise
    lignes = [
        {
            "id": str(ligne.id),
            "description": ligne.description,
            "quantity": float(ligne.quantity),
            "unitPriceCents": int(ligne.unit_price_cents),
            "discountPercent": float(ligne.discount_percent),
            "subtotalCents": int(ligne.subtotal_cents),
            "taxCents": int(ligne.tax_cents),
            "totalCents": int(ligne.total_cents),
        }
        for ligne in document.lines.all()
    ]
    paiements_recents = [
        {
            "transactionReference": p.transaction_reference,
            "paymentMethod": p.payment_method,
            "gatewayCode": p.gateway_code,
            "amountCents": int(p.amount_cents),
            "currency": p.currency,
            "status": p.status,
            "paymentSubBrand": p.payment_sub_brand or "",
            "paymentLast4": p.payment_last4 or "",
            "walletType": p.wallet_type or "",
            "paidAt": p.paid_at.isoformat() if p.paid_at else None,
        }
        for p in PaiementEnLigneFacture.objects.filter(
            document=document,
            status__in=[
                PaiementEnLigneFacture.Statut.REUSSI,
                PaiementEnLigneFacture.Statut.REMBOURSE,
            ],
        ).order_by("-created_at")[:10]
    ]

    return {
        "issuer": {
            "name": entreprise.name,
            "address": entreprise.address or "",
            "city": entreprise.city or "",
            "country": entreprise.country or "",
            "phone": entreprise.phone or "",
            "email": entreprise.email or "",
            "website": getattr(entreprise, "website", "") or "",
            "logoUrl": entreprise.logo_data_url or "",
        },
        "customer": {
            "name": document.customer.company_name or document.customer.name,
            "city": document.customer.city or "",
        },
        "document": {
            "id": str(document.id),
            "number": document.number,
            "type": document.type,
            "status": document.status,
            "date": document.date.isoformat(),
            "dueDate": document.due_date.isoformat(),
            "currency": document.currency,
            "subtotalCents": int(document.subtotal_cents),
            "discountTotalCents": int(document.discount_total_cents),
            "taxTotalCents": int(document.tax_total_cents),
            "withholdingCents": int(document.withholding_cents),
            "totalCents": int(document.total_cents),
            "paidCents": int(document.paid_cents),
            "openBalanceCents": int(solde_ouvert),
            "notes": document.notes or "",
            "legalMentions": document.legal_mentions or "",
            "templateStyle": document.template_style,
            "shareToken": str(document.share_token),
        },
        "lines": lignes,
        "onlineGateways": obtenir_config_public_passerelles_factures(
            entreprise, document.currency
        ),
        "recentPayments": paiements_recents,
    }


@transaction.atomic
def preparer_session_paiement_facture(
    *,
    share_token: str,
    method_code: str,
    amount_cents: int | None = None,
    customer_email: str = "",
    idempotency_key: str | None = None,
    adapter_override=None,
) -> tuple[PaiementEnLigneFacture, SessionPaiementPasserelle]:
    try:
        token_uuid = uuid.UUID(str(share_token))
    except (TypeError, ValueError) as exc:
        raise LookupError("Lien de facture invalide.") from exc

    document = (
        DocumentVente.objects.select_for_update()
        .select_related("entreprise", "customer")
        .filter(share_token=token_uuid)
        .first()
    )
    if not document:
        raise LookupError("Facture introuvable.")

    entreprise = Entreprise.objects.select_for_update().get(pk=document.entreprise_id)
    solde_ouvert = _verifier_document_payable(document)
    if solde_ouvert <= 0:
        raise ValueError("Cette facture est déjà intégralement soldée.")

    if amount_cents is None or amount_cents == "":
        montant_demande = solde_ouvert
    else:
        try:
            montant_demande = int(amount_cents)
        except (TypeError, ValueError) as exc:
            raise ValueError("Montant demandé invalide.") from exc
    if montant_demande <= 0 or montant_demande > solde_ouvert:
        raise ValueError(
            f"Le montant demandé doit être compris entre 0,01 et le solde ouvert ({solde_ouvert / 100:.2f} {document.currency})."
        )

    code_norm = (method_code or "").strip().lower()
    if code_norm not in {"carte_en_ligne", "paypal"}:
        raise ValueError("Moyen de paiement en ligne non reconnu (utilisez carte_en_ligne ou paypal).")

    config = ConfigPasserelleFacturesEntreprise.objects.filter(entreprise=entreprise).first()
    if not config:
        raise ValueError("Les paiements en ligne ne sont pas activés par l'émetteur de cette facture.")

    devises_supportees = normaliser_devises_config(config.supported_currencies)
    devise = valider_devise_en_ligne_supportee(
        document.currency,
        supported_currencies=devises_supportees,
    )

    compte_bancaire = _resoudre_compte_bancaire_encaissement(entreprise, config, devise)
    if not compte_bancaire:
        raise ValueError(
            f"Aucun compte bancaire compatible ({devise}) n'est configuré pour encaisser cette facture."
        )
    _resoudre_comptes_gl_encaissement(entreprise, compte_bancaire)

    if adapter_override is not None:
        passerelle = adapter_override
    elif code_norm == "carte_en_ligne":
        if not config.stripe_enabled:
            raise ValueError("Le paiement par carte en ligne (Stripe) est désactivé pour cette entreprise.")
        passerelle = construire_adaptateur_stripe_entreprise(config)
    else:
        if not config.paypal_enabled:
            raise ValueError("Le paiement PayPal est désactivé pour cette entreprise.")
        passerelle = construire_adaptateur_paypal_entreprise(config)

    if not passerelle.est_configuree:
        raise ValueError("Les identifiants de cette passerelle sont incomplets.")

    cle_idem = (idempotency_key or "").strip()[:120]
    if cle_idem:
        existant = (
            PaiementEnLigneFacture.objects.select_for_update()
            .filter(
                entreprise=entreprise,
                document=document,
                idempotency_key=cle_idem,
                payment_method=code_norm,
                amount_cents=montant_demande,
                status=PaiementEnLigneFacture.Statut.EN_ATTENTE,
            )
            .first()
        )
        if existant:
            session_reprise = passerelle.creer_session_paiement(
                transaction_reference=existant.transaction_reference,
                amount_cents=existant.amount_cents,
                currency=devise,
                plan_name=f"Facture {document.number}",
                billing_cycle=devise,
                customer_email=(customer_email or document.customer.email or "").strip(),
                company_name=entreprise.name,
                company_id=str(entreprise.id),
                plan_code="invoice",
                idempotency_key=f"cl_inv_{code_norm}_{existant.id}",
                supported_currencies=devises_supportees,
                description=f"Facture {document.number} — {entreprise.name}",
            )
            if session_reprise.provider_transaction_id and not existant.provider_transaction_id:
                existant.provider_transaction_id = session_reprise.provider_transaction_id[:160]
                existant.checkout_url = session_reprise.checkout_url or ""
                existant.save(update_fields=["provider_transaction_id", "checkout_url", "updated_at"])
            return existant, session_reprise

    tx_ref = f"FAC-{secrets.token_hex(4).upper()}-{int(timezone.now().timestamp())}"
    paiement = PaiementEnLigneFacture.objects.create(
        entreprise=entreprise,
        document=document,
        customer=document.customer,
        transaction_reference=tx_ref,
        idempotency_key=cle_idem,
        payment_method=code_norm,
        gateway_code="stripe" if code_norm == "carte_en_ligne" else "paypal",
        amount_cents=montant_demande,
        currency=devise,
        status=PaiementEnLigneFacture.Statut.EN_ATTENTE,
    )

    session_gw = passerelle.creer_session_paiement(
        transaction_reference=tx_ref,
        amount_cents=montant_demande,
        currency=devise,
        plan_name=f"Facture {document.number}",
        billing_cycle=devise,
        customer_email=(customer_email or document.customer.email or "").strip(),
        company_name=entreprise.name,
        company_id=str(entreprise.id),
        plan_code="invoice",
        idempotency_key=f"cl_inv_{code_norm}_{paiement.id}",
        supported_currencies=devises_supportees,
        description=f"Facture {document.number} — {entreprise.name}",
    )

    if session_gw.configured and session_gw.ok:
        paiement.gateway_code = session_gw.gateway_code
        paiement.provider_transaction_id = (session_gw.provider_transaction_id or "")[:160]
        paiement.checkout_url = session_gw.checkout_url or ""
        paiement.save(
            update_fields=["gateway_code", "provider_transaction_id", "checkout_url", "updated_at"]
        )

    return paiement, session_gw


@transaction.atomic
def finaliser_paiement_facture_reussi(
    *,
    paiement: PaiementEnLigneFacture,
    provider_transaction_id: str = "",
    payment_sub_brand: str = "",
    payment_last4: str = "",
    wallet_type: str = "",
    actor_name: str = "Portail client en ligne",
) -> tuple[PaiementEnLigneFacture, bool]:
    paiement = (
        PaiementEnLigneFacture.objects.select_for_update()
        .select_related("entreprise", "document", "customer")
        .get(pk=paiement.pk)
    )
    if paiement.status == PaiementEnLigneFacture.Statut.REUSSI:
        return paiement, True
    if paiement.status in {
        PaiementEnLigneFacture.Statut.ECHOUE,
        PaiementEnLigneFacture.Statut.REMBOURSE,
    }:
        raise ValueError("Cette transaction est déjà finalisée et ne peut plus être validée.")

    entreprise = Entreprise.objects.select_for_update().get(pk=paiement.entreprise_id)
    document = DocumentVente.objects.select_for_update().get(pk=paiement.document_id)
    client = document.customer

    solde_ouvert = max(
        0,
        int(document.total_cents) - int(document.withholding_cents) - int(document.paid_cents),
    )
    if solde_ouvert < int(paiement.amount_cents):
        paiement.status = PaiementEnLigneFacture.Statut.ECHOUE
        paiement.failure_reason = (
            f"Solde ouvert insuffisant ({solde_ouvert} cts) pour imputer {paiement.amount_cents} cts."
        )
        paiement.save(update_fields=["status", "failure_reason", "updated_at"])
        raise ValueError(paiement.failure_reason)

    config = ConfigPasserelleFacturesEntreprise.objects.filter(entreprise=entreprise).first()
    compte_bancaire = _resoudre_compte_bancaire_encaissement(entreprise, config, paiement.currency)
    if compte_bancaire is None:
        raise ValueError("Aucun compte bancaire compatible configuré pour imputer cet encaissement.")
    compte_bancaire = CompteBancaire.objects.select_for_update().get(pk=compte_bancaire.pk)
    compte_treso, compte_clients = _resoudre_comptes_gl_encaissement(entreprise, compte_bancaire)

    taux_doc = Decimal(str(document.exchange_rate or "1"))
    restant_avant_base = convertir_centimes_base_decimal(solde_ouvert, taux_doc)
    restant_apres_base = convertir_centimes_base_decimal(solde_ouvert - paiement.amount_cents, taux_doc)
    montant_base = restant_avant_base - restant_apres_base

    date_enc = timezone.localdate()
    numero_enc = f"ENC-{date_enc.year}-{uuid.uuid4().hex[:6].upper()}"
    methode_enc = (
        EncaissementClient.ModePaiement.CARTE
        if paiement.payment_method == "carte_en_ligne"
        else EncaissementClient.ModePaiement.MOBILE_MONEY
    )

    allocations = [
        {
            "documentId": str(document.id),
            "documentNumber": document.number,
            "amountCents": int(paiement.amount_cents),
        }
    ]
    encaissement = EncaissementClient.objects.create(
        entreprise=entreprise,
        number=numero_enc,
        customer=client,
        date=date_enc,
        bank_account_id=compte_bancaire.id,
        method=methode_enc,
        currency=paiement.currency,
        exchange_rate=taux_doc,
        amount_cents=paiement.amount_cents,
        is_deposit=False,
        allocations=allocations,
        reference=paiement.transaction_reference,
        notes=f"Paiement en ligne {paiement.gateway_code.upper()} ({paiement.transaction_reference})",
    )

    lignes_ecriture = [
        {
            "account": compte_treso,
            "account_code": compte_treso.code,
            "account_name": compte_treso.name,
            "description": f"Encaissement en ligne {document.number} — {client.name}",
            "debit_cents": montant_base,
            "credit_cents": 0,
            "currency": paiement.currency,
            "foreign_amount_cents": paiement.amount_cents,
            "exchange_rate": taux_doc,
            "contact_id": str(client.id),
            "contact_name": client.name,
        },
        {
            "account": compte_clients,
            "account_code": compte_clients.code,
            "account_name": compte_clients.name,
            "description": f"Règlement en ligne {document.number} — {client.name}",
            "debit_cents": 0,
            "credit_cents": montant_base,
            "currency": document.currency,
            "foreign_amount_cents": paiement.amount_cents,
            "exchange_rate": taux_doc,
            "contact_id": str(client.id),
            "contact_name": client.name,
        },
    ]

    ecriture = EcritureComptable.comptabiliser_avec_lignes(
        entreprise=entreprise,
        entry_number=f"BQ-{numero_enc}",
        date=date_enc,
        journal="BQ",
        reference=paiement.transaction_reference,
        memo=f"Encaissement en ligne {document.number} ({paiement.gateway_code.upper()}) — {client.name}",
        source_type="encaissement",
        source_id=str(encaissement.id),
        created_by=actor_name[:120],
        lignes_data=lignes_ecriture,
    )

    encaissement.journal_entry_id = ecriture.id
    encaissement.save(update_fields=["journal_entry_id"])

    document.paid_cents += int(paiement.amount_cents)
    montant_net = max(0, int(document.total_cents) - int(document.withholding_cents))
    if document.paid_cents >= montant_net:
        document.status = DocumentVente.Statut.PAYEE
    elif document.paid_cents > 0:
        document.status = DocumentVente.Statut.PARTIELLEMENT_PAYEE
    document.save(update_fields=["paid_cents", "status"])

    tx_bq = TransactionBancaire.objects.create(
        entreprise=entreprise,
        bank_account=compte_bancaire,
        date=date_enc,
        description=f"Encaissement en ligne {document.number} ({paiement.gateway_code.upper()}) — {client.name}",
        payee_name=client.name,
        amount_cents=paiement.amount_cents,
        currency=paiement.currency,
        status=TransactionBancaire.Statut.CATEGORISEE,
        matched_doc_id=document.id,
        matched_doc_type="facture",
        category_account_id=compte_clients.id,
        journal_entry_id=ecriture.id,
        reference=paiement.transaction_reference,
    )

    paiement.status = PaiementEnLigneFacture.Statut.REUSSI
    paiement.failure_reason = ""
    paiement.encaissement_id = encaissement.id
    paiement.paid_at = timezone.now()
    if provider_transaction_id:
        paiement.provider_transaction_id = provider_transaction_id[:160]
    if payment_sub_brand:
        paiement.payment_sub_brand = payment_sub_brand[:32]
    if payment_last4:
        paiement.payment_last4 = payment_last4[:8]
    if wallet_type:
        paiement.wallet_type = wallet_type[:32]
    paiement.save(
        update_fields=[
            "status",
            "failure_reason",
            "encaissement_id",
            "paid_at",
            "provider_transaction_id",
            "payment_sub_brand",
            "payment_last4",
            "wallet_type",
            "updated_at",
        ]
    )

    JournalAudit.enregistrer_scelle(
        entreprise=entreprise,
        user_id="portal_gateway",
        user_name=actor_name[:120],
        user_role="Portail client",
        action=JournalAudit.Action.CREATION,
        entity_type="Encaissement client",
        entity_id=str(encaissement.id),
        entity_label=f"{encaissement.number} · {document.number}",
        after_summary=f"Paiement en ligne {paiement.gateway_code} ({paiement.amount_cents} {paiement.currency}) comptabilisé par {ecriture.entry_number}",
    )

    inserer_projections_dans_snapshot(
        entreprise.id,
        ecriture=ecriture,
        encaissement_dict=_projeter_encaissement_client(encaissement),
        bank_tx_dict=_projeter_transaction_bancaire(tx_bq),
        sales_doc_dict=construire_projection_document_vente(document),
    )
    return paiement, False


@transaction.atomic
def appliquer_statut_paiement_facture(
    *,
    paiement: PaiementEnLigneFacture,
    nouveau_statut: str,
    provider_transaction_id: str = "",
    reason: str = "",
    payment_sub_brand: str = "",
    payment_last4: str = "",
    wallet_type: str = "",
    actor_name: str = "Webhook passerelle",
) -> tuple[PaiementEnLigneFacture, bool]:
    paiement = (
        PaiementEnLigneFacture.objects.select_for_update()
        .select_related("entreprise", "document", "customer")
        .get(pk=paiement.pk)
    )
    cible = (nouveau_statut or "").strip().upper()
    if cible == PaiementEnLigneFacture.Statut.REUSSI:
        return finaliser_paiement_facture_reussi(
            paiement=paiement,
            provider_transaction_id=provider_transaction_id,
            payment_sub_brand=payment_sub_brand,
            payment_last4=payment_last4,
            wallet_type=wallet_type,
            actor_name=actor_name,
        )

    if cible == PaiementEnLigneFacture.Statut.ECHOUE:
        if paiement.status == PaiementEnLigneFacture.Statut.ECHOUE:
            return paiement, True
        if paiement.status in {
            PaiementEnLigneFacture.Statut.REUSSI,
            PaiementEnLigneFacture.Statut.REMBOURSE,
        }:
            return paiement, True
        paiement.status = PaiementEnLigneFacture.Statut.ECHOUE
        paiement.failure_reason = (reason or "Paiement refusé par la passerelle.")[:300]
        if provider_transaction_id:
            paiement.provider_transaction_id = provider_transaction_id[:160]
        paiement.save(update_fields=["status", "failure_reason", "provider_transaction_id", "updated_at"])
        return paiement, False

    if cible == PaiementEnLigneFacture.Statut.REMBOURSE:
        if paiement.status == PaiementEnLigneFacture.Statut.REMBOURSE:
            return paiement, True
        if paiement.status != PaiementEnLigneFacture.Statut.REUSSI:
            raise ValueError("Seul un paiement facture réussi peut être remboursé.")

        entreprise = Entreprise.objects.select_for_update().get(pk=paiement.entreprise_id)
        document = DocumentVente.objects.select_for_update().get(pk=paiement.document_id)
        client = document.customer

        document.paid_cents = max(0, int(document.paid_cents) - int(paiement.amount_cents))
        montant_net = max(0, int(document.total_cents) - int(document.withholding_cents))
        if document.paid_cents >= montant_net and montant_net > 0:
            document.status = DocumentVente.Statut.PAYEE
        elif document.paid_cents > 0:
            document.status = DocumentVente.Statut.PARTIELLEMENT_PAYEE
        else:
            document.status = DocumentVente.Statut.ENVOYEE
        document.save(update_fields=["paid_cents", "status"])

        ecriture_extourne = None
        if not paiement.refund_journal_entry_id:
            enc = (
                EncaissementClient.objects.filter(
                    entreprise=entreprise, id=paiement.encaissement_id
                ).first()
                if paiement.encaissement_id
                else None
            )
            config = ConfigPasserelleFacturesEntreprise.objects.filter(entreprise=entreprise).first()
            compte_bancaire = (
                CompteBancaire.objects.filter(entreprise=entreprise, id=enc.bank_account_id).first()
                if enc
                else _resoudre_compte_bancaire_encaissement(entreprise, config, paiement.currency)
            )
            if compte_bancaire:
                compte_treso, compte_clients = _resoudre_comptes_gl_encaissement(
                    entreprise, compte_bancaire
                )
                taux_doc = Decimal(str(document.exchange_rate or "1"))
                montant_base = convertir_centimes_base_decimal(paiement.amount_cents, taux_doc)
                date_remb = timezone.localdate()
                ref_extourne = f"RMB-{paiement.transaction_reference}"
                ecriture_extourne = EcritureComptable.comptabiliser_avec_lignes(
                    entreprise=entreprise,
                    entry_number=f"BQ-{ref_extourne}"[:40],
                    date=date_remb,
                    journal="BQ",
                    reference=paiement.transaction_reference,
                    memo=f"Remboursement en ligne {document.number} ({paiement.gateway_code.upper()}) — {client.name}",
                    source_type="remboursement_en_ligne",
                    source_id=str(paiement.id),
                    created_by=actor_name[:120],
                    lignes_data=[
                        {
                            "account": compte_clients,
                            "account_code": compte_clients.code,
                            "account_name": compte_clients.name,
                            "description": f"Extourne règlement {document.number} — {client.name}",
                            "debit_cents": montant_base,
                            "credit_cents": 0,
                            "currency": document.currency,
                            "foreign_amount_cents": paiement.amount_cents,
                            "exchange_rate": taux_doc,
                            "contact_id": str(client.id),
                            "contact_name": client.name,
                        },
                        {
                            "account": compte_treso,
                            "account_code": compte_treso.code,
                            "account_name": compte_treso.name,
                            "description": f"Remboursement passerelle {document.number} — {client.name}",
                            "debit_cents": 0,
                            "credit_cents": montant_base,
                            "currency": paiement.currency,
                            "foreign_amount_cents": paiement.amount_cents,
                            "exchange_rate": taux_doc,
                            "contact_id": str(client.id),
                            "contact_name": client.name,
                        },
                    ],
                )
                paiement.refund_journal_entry_id = ecriture_extourne.id

        paiement.status = PaiementEnLigneFacture.Statut.REMBOURSE
        paiement.refund_reason = (reason or "Remboursement confirmé par la passerelle.")[:300]
        paiement.refunded_at = timezone.now()
        paiement.save(
            update_fields=[
                "status",
                "refund_reason",
                "refunded_at",
                "refund_journal_entry_id",
                "updated_at",
            ]
        )

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id="portal_gateway",
            user_name=actor_name[:120],
            user_role="Passerelle paiement",
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Paiement en ligne facture",
            entity_id=str(paiement.id),
            entity_label=f"{paiement.transaction_reference} · {document.number}",
            after_summary=f"Remboursement facture ({paiement.refund_reason})",
        )

        inserer_projections_dans_snapshot(
            entreprise.id,
            ecriture=ecriture_extourne,
            sales_doc_dict=construire_projection_document_vente(document),
        )
        return paiement, False

    raise ValueError("Statut de transaction facture non supporté.")


@transaction.atomic
def capturer_paypal_facture_publique(
    *,
    share_token: str,
    order_id: str,
    transaction_reference: str = "",
    actor_name: str = "PayPal Portail Facture",
    adapter_override: PayPalOrdersAdapter | None = None,
) -> tuple[PaiementEnLigneFacture, bool]:
    try:
        token_uuid = uuid.UUID(str(share_token))
    except (TypeError, ValueError) as exc:
        raise LookupError("Lien de facture invalide.") from exc

    document = (
        DocumentVente.objects.select_for_update()
        .select_related("entreprise", "customer")
        .filter(share_token=token_uuid)
        .first()
    )
    if not document:
        raise LookupError("Facture introuvable.")

    order_norm = (order_id or "").strip()
    if not order_norm:
        raise ValueError("Identifiant de commande PayPal requis.")

    qs = PaiementEnLigneFacture.objects.select_for_update().filter(
        entreprise_id=document.entreprise_id,
        document=document,
    )
    if transaction_reference:
        paiement = qs.filter(transaction_reference=transaction_reference.strip()).first()
    else:
        paiement = qs.filter(provider_transaction_id=order_norm).first()
    if not paiement:
        raise LookupError("Session de paiement PayPal introuvable pour cette facture.")

    if paiement.status == PaiementEnLigneFacture.Statut.REUSSI:
        return paiement, True
    if paiement.status in {
        PaiementEnLigneFacture.Statut.ECHOUE,
        PaiementEnLigneFacture.Statut.REMBOURSE,
    }:
        raise ValueError("Cette transaction est déjà finalisée et ne peut plus être capturée.")
    if (
        paiement.provider_transaction_id
        and paiement.payment_method == "paypal"
        and paiement.provider_transaction_id != order_norm
    ):
        raise ValueError("La commande PayPal ne correspond pas à la session initialisée.")

    config = ConfigPasserelleFacturesEntreprise.objects.filter(
        entreprise_id=document.entreprise_id
    ).first()
    if not config or not config.paypal_enabled:
        raise ValueError("PayPal n'est pas activé pour cette entreprise.")

    devises_supportees = normaliser_devises_config(config.supported_currencies)
    valider_devise_en_ligne_supportee(paiement.currency, supported_currencies=devises_supportees)
    passerelle = adapter_override or construire_adaptateur_paypal_entreprise(config)
    if not passerelle.est_configuree:
        raise RuntimeError("Identifiants PayPal incomplets pour cette entreprise.")

    capture = passerelle.capturer_commande(order_norm)
    if capture.get("company_id") and str(capture["company_id"]) != str(document.entreprise_id):
        raise ValueError("Identifiant d'entreprise PayPal incohérent avec la facture.")
    if capture.get("transaction_reference") and capture["transaction_reference"] != paiement.transaction_reference:
        raise ValueError("Référence de transaction PayPal incohérente.")
    if capture.get("amount_cents") is None or int(capture["amount_cents"]) != int(paiement.amount_cents):
        raise ValueError("Montant capturé PayPal incohérent avec la transaction.")
    if not capture.get("currency") or str(capture["currency"]).upper() != paiement.currency.upper():
        raise ValueError("Devise capturée PayPal incohérente avec la transaction.")

    if capture.get("status") != "COMPLETED":
        raise ValueError(f"Capture PayPal non finalisée (statut : {capture.get('status') or 'INCONNU'}).")

    return appliquer_statut_paiement_facture(
        paiement=paiement,
        nouveau_statut=PaiementEnLigneFacture.Statut.REUSSI,
        provider_transaction_id=str(capture.get("capture_id") or order_norm)[:160],
        payment_sub_brand="paypal",
        wallet_type="paypal",
        actor_name=actor_name,
    )


@transaction.atomic
def traiter_webhook_paiement_facture(
    *,
    company_id: str,
    evenement: EvenementWebhookNormalise,
    raw_body: bytes = b"",
) -> dict[str, Any]:
    payload_sha256 = hashlib.sha256(raw_body or b"").hexdigest()

    deja = (
        EvenementWebhookPaiement.objects.select_for_update()
        .filter(provider=evenement.provider, event_id=evenement.event_id)
        .first()
    )
    if deja:
        paiement_existant = (
            PaiementEnLigneFacture.objects.select_related("entreprise", "document")
            .filter(transaction_reference=deja.transaction_reference)
            .first()
            if deja.transaction_reference
            else None
        )
        return {
            "duplicate": True,
            "ignored": deja.status == EvenementWebhookPaiement.StatutTraitement.IGNORE,
            "idempotent": True,
            "payment": paiement_existant,
        }

    if evenement.target_status is None:
        try:
            with transaction.atomic():
                EvenementWebhookPaiement.objects.create(
                    provider=evenement.provider,
                    event_id=evenement.event_id,
                    event_type=evenement.event_type,
                    target_type="customer_invoice",
                    transaction_reference=evenement.transaction_reference[:80],
                    entreprise_id=company_id,
                    payload_sha256=payload_sha256,
                    status=EvenementWebhookPaiement.StatutTraitement.IGNORE,
                )
        except IntegrityError:
            return {"duplicate": True, "ignored": True, "idempotent": True, "payment": None}
        return {"duplicate": False, "ignored": True, "idempotent": True, "payment": None}

    qs = PaiementEnLigneFacture.objects.select_for_update().select_related(
        "entreprise", "document", "customer"
    )
    paiement = None
    if evenement.transaction_reference:
        paiement = qs.filter(
            entreprise_id=company_id,
            transaction_reference=evenement.transaction_reference,
        ).first()
    if not paiement and evenement.provider_transaction_id:
        paiement = qs.filter(
            entreprise_id=company_id,
            provider_transaction_id=evenement.provider_transaction_id,
        ).first()
    if not paiement:
        raise LookupError("Transaction facture introuvable pour cette entreprise.")

    if (
        not evenement.company_id
        or str(evenement.company_id).strip() != str(company_id).strip()
        or str(evenement.company_id).strip() != str(paiement.entreprise_id)
    ):
        raise ValueError("Identifiant d'entreprise (company_id) webhook incohérent avec la transaction.")

    if evenement.amount_cents is None or int(evenement.amount_cents) != int(paiement.amount_cents):
        raise ValueError("Montant webhook incohérent avec la transaction facture.")

    config = ConfigPasserelleFacturesEntreprise.objects.filter(
        entreprise_id=paiement.entreprise_id
    ).first()
    devises_supportees = normaliser_devises_config(config.supported_currencies if config else None)
    devise_evt = valider_devise_en_ligne_supportee(
        evenement.currency,
        supported_currencies=devises_supportees,
    )
    if devise_evt != paiement.currency.upper():
        raise ValueError("Devise webhook incohérente avec la transaction facture.")

    if evenement.target_status == PaiementEnLigneFacture.Statut.EN_ATTENTE:
        idempotent = paiement.status != PaiementEnLigneFacture.Statut.EN_ATTENTE
        if not idempotent:
            paiement.failure_reason = evenement.reason[:300]
            if evenement.provider_transaction_id:
                paiement.provider_transaction_id = evenement.provider_transaction_id[:160]
            paiement.save(
                update_fields=[
                    "failure_reason",
                    "provider_transaction_id",
                    "updated_at",
                ]
            )
        paiement_maj = paiement
    else:
        paiement_maj, idempotent = appliquer_statut_paiement_facture(
            paiement=paiement,
            nouveau_statut=evenement.target_status,
            provider_transaction_id=evenement.provider_transaction_id[:160],
            reason=evenement.reason[:300],
            payment_sub_brand=evenement.payment_sub_brand,
            payment_last4=evenement.payment_last4,
            wallet_type=evenement.wallet_type,
            actor_name=f"Webhook {evenement.provider.capitalize()}",
        )

    try:
        with transaction.atomic():
            EvenementWebhookPaiement.objects.create(
                provider=evenement.provider,
                event_id=evenement.event_id,
                event_type=evenement.event_type,
                target_type="customer_invoice",
                transaction_reference=paiement_maj.transaction_reference,
                entreprise=paiement_maj.entreprise,
                payload_sha256=payload_sha256,
                status=EvenementWebhookPaiement.StatutTraitement.TRAITE,
            )
    except IntegrityError:
        return {
            "duplicate": True,
            "ignored": False,
            "idempotent": True,
            "payment": paiement_maj,
        }

    return {
        "duplicate": False,
        "ignored": False,
        "idempotent": idempotent,
        "payment": paiement_maj,
    }
