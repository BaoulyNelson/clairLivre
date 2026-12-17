"""Tests unitaires et d'intégration pour les passerelles en ligne Stripe & PayPal (abonnements SaaS ClairLivre)."""

import hashlib
import hmac
import json
import time
from unittest.mock import patch

import requests
import stripe
from django.test import override_settings
from rest_framework.test import APIClient, APITestCase

from apps.noyau.models import (
    AbonnementEntreprise,
    Entreprise,
    EvenementWebhookPaiement,
    HistoriqueAbonnement,
    JournalAudit,
    PaiementAbonnement,
    PlanAbonnement,
)
from apps.noyau.passerelles_paiement import (
    PayPalOrdersAdapter,
    StripePaymentElementAdapter,
)
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


STRIPE_TEST_SETTINGS = {
    "STRIPE_SECRET_KEY": "sk_test_clairlivre_unit",
    "STRIPE_PUBLISHABLE_KEY": "pk_test_clairlivre_unit",
    "STRIPE_WEBHOOK_SECRET": "whsec_clairlivre_unit",
    "PAYPAL_CLIENT_ID": "paypal_client_unit",
    "PAYPAL_CLIENT_SECRET": "paypal_secret_unit",
    "PAYPAL_WEBHOOK_ID": "WH-UNIT-ID-001",
    "PAYPAL_ENV": "sandbox",
    "ONLINE_PAYMENT_SUPPORTED_CURRENCIES": ["USD"],
}


def _signer_stripe(raw_body: bytes, secret: str, ts: int | None = None) -> str:
    horodatage = int(ts if ts is not None else time.time())
    charge = f"{horodatage}.".encode("utf-8") + raw_body
    sig = hmac.new(secret.encode("utf-8"), charge, hashlib.sha256).hexdigest()
    return f"t={horodatage},v1={sig}"


class _FakeResponse:
    def __init__(self, status_code: int, payload: dict):
        self.status_code = status_code
        self._payload = payload
        self.content = json.dumps(payload).encode("utf-8")

    def json(self):
        return self._payload


class PasserellesPaiementTests(APITestCase):
    def setUp(self):
        self.entreprise = Entreprise.objects.create(
            name="Société Passerelle SARL",
            primary_currency="USD",
        )
        self.autre_entreprise = Entreprise.objects.create(
            name="Autre Tenant SA",
            primary_currency="USD",
        )
        self.plan_pro = PlanAbonnement.objects.create(
            code="pro-test",
            name="Pro Test",
            currency="USD",
            monthly_price_cents=4900,
            annual_price_cents=49000,
            allows_monthly=True,
            allows_annual=True,
            trial_eligible=True,
            trial_duration_days=30,
        )
        self.plan_htg = PlanAbonnement.objects.create(
            code="pro-htg",
            name="Pro HTG",
            currency="HTG",
            monthly_price_cents=650000,
            annual_price_cents=6500000,
            allows_monthly=True,
            allows_annual=True,
        )
        self.abonnement = AbonnementEntreprise.objects.create(
            entreprise=self.entreprise,
            plan=self.plan_pro,
            plan_code=self.plan_pro.code,
            plan_name_snapshot=self.plan_pro.name,
            status=AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT,
            modality=AbonnementEntreprise.Modalite.ACHAT,
            billing_cycle=AbonnementEntreprise.Frequence.MENSUEL,
            unit_price_cents_snapshot=4900,
            currency_snapshot="USD",
        )
        self.paiement = PaiementAbonnement.objects.create(
            entreprise=self.entreprise,
            abonnement=self.abonnement,
            plan_code=self.plan_pro.code,
            plan_name_snapshot=self.plan_pro.name,
            billing_cycle=AbonnementEntreprise.Frequence.MENSUEL,
            amount_cents=4900,
            currency="USD",
            status=PaiementAbonnement.Statut.EN_ATTENTE,
            transaction_reference="PAY-GW-TEST-001",
            target_action=PaiementAbonnement.CibleAction.INITIAL,
        )

        self.owner = Utilisateur.objects.create_user(
            email="owner.gw@clairlivre.test",
            password="OwnerPassword!2026",
            full_name="Proprio Passerelle",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        self.employee = Utilisateur.objects.create_user(
            email="employe.gw@clairlivre.test",
            password="EmployeePassword!2026",
            full_name="Employé Passerelle",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.employee,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.EMPLOYE,
            is_active=True,
        )
        self.admin = Utilisateur.objects.create_superuser(
            email="superadmin.gw@clairlivre.test",
            password="AdminPassword!2026",
            full_name="Super Admin Finance",
        )

    def _client_auth(self, user) -> APIClient:
        client = APIClient()
        client.force_authenticate(user=user)
        client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))
        return client

    @override_settings(**STRIPE_TEST_SETTINGS)
    def test_stripe_adapter_creation_session_et_devise(self):
        adapter = StripePaymentElementAdapter()
        captured_payloads = []

        def fake_create(payload, idem):
            captured_payloads.append((payload, idem))
            return {
                "id": "pi_test_session_123",
                "client_secret": "pi_test_session_123_secret_abc",
            }

        with patch.object(adapter, "_creer_payment_intent_api", side_effect=fake_create):
            session = adapter.creer_session_paiement(
                transaction_reference=self.paiement.transaction_reference,
                amount_cents=4900,
                currency="USD",
                plan_name=self.plan_pro.name,
                billing_cycle="mensuel",
                customer_email=self.owner.email,
                company_name=self.entreprise.name,
                company_id=str(self.entreprise.id),
                plan_code=self.plan_pro.code,
            )

        self.assertTrue(session.ok)
        self.assertTrue(session.configured)
        self.assertEqual(session.gateway_code, "stripe")
        self.assertEqual(session.provider_transaction_id, "pi_test_session_123")
        self.assertEqual(session.client_secret, "pi_test_session_123_secret_abc")
        self.assertEqual(session.currency, "USD")
        self.assertEqual(session.amount_cents, 4900)
        payload, _ = captured_payloads[0]
        self.assertEqual(payload["metadata"]["company_id"], str(self.entreprise.id))
        self.assertEqual(payload["metadata"]["transaction_reference"], self.paiement.transaction_reference)

        with self.assertRaises(ValueError):
            adapter.creer_session_paiement(
                transaction_reference="PAY-HTG-BLOCKED",
                amount_cents=650000,
                currency="HTG",
                plan_name=self.plan_htg.name,
                billing_cycle="mensuel",
                customer_email=self.owner.email,
                company_name=self.entreprise.name,
                company_id=str(self.entreprise.id),
            )

    @override_settings(**STRIPE_TEST_SETTINGS)
    def test_preparer_session_passerelle_stripe_api_et_rbac(self):
        client_emp = self._client_auth(self.employee)
        resp_emp = client_emp.post(
            "/api/v1/abonnements/paiements/session-en-ligne/",
            {
                "transactionReference": self.paiement.transaction_reference,
                "paymentMethod": "carte_en_ligne",
            },
            format="json",
        )
        self.assertEqual(resp_emp.status_code, 403)

        client_owner = self._client_auth(self.owner)
        with patch.object(
            StripePaymentElementAdapter,
            "_creer_payment_intent_api",
            return_value={
                "id": "pi_api_999",
                "client_secret": "pi_api_999_secret_xyz",
            },
        ) as creer_intent:
            resp_ok = client_owner.post(
                "/api/v1/abonnements/paiements/session-en-ligne/",
                {
                    "transactionReference": self.paiement.transaction_reference,
                    "paymentMethod": "carte_en_ligne",
                },
                format="json",
            )
            resp_retry = client_owner.post(
                "/api/v1/abonnements/paiements/session-en-ligne/",
                {
                    "transactionReference": self.paiement.transaction_reference,
                    "paymentMethod": "carte_en_ligne",
                },
                format="json",
            )
        self.assertEqual(resp_ok.status_code, 200)
        self.assertEqual(resp_retry.status_code, 200)
        self.assertEqual(creer_intent.call_args_list[0].args[1], creer_intent.call_args_list[1].args[1])
        self.assertTrue(resp_ok.data["ok"])
        self.assertEqual(resp_ok.data["gateway"], "stripe")
        self.assertEqual(resp_ok.data["clientSecret"], "pi_api_999_secret_xyz")
        self.paiement.refresh_from_db()
        self.assertEqual(self.paiement.payment_method, "carte_en_ligne")
        self.assertEqual(self.paiement.gateway_code, "stripe")
        self.assertEqual(self.paiement.provider_transaction_id, "pi_api_999")

    @override_settings(**STRIPE_TEST_SETTINGS)
    def test_stripe_indisponible_ne_finalise_pas_le_paiement_et_retourne_502(self):
        adapter = StripePaymentElementAdapter(
            secret_key="sk_test_clairlivre_unit",
            use_platform_defaults=False,
        )
        with patch("stripe.StripeClient") as creer_client:
            creer_client.return_value.payment_intents.create.side_effect = (
                stripe.APIConnectionError("Connexion interrompue.")
            )
            with self.assertRaisesRegex(RuntimeError, "Connexion interrompue"):
                adapter._creer_payment_intent_api(
                    {"amount": 4900, "currency": "usd"},
                    "idempotency-stable-key",
                )

        client_owner = self._client_auth(self.owner)
        with patch.object(
            StripePaymentElementAdapter,
            "_creer_payment_intent_api",
            side_effect=RuntimeError("Connexion Stripe interrompue."),
        ):
            response = client_owner.post(
                "/api/v1/abonnements/paiements/session-en-ligne/",
                {
                    "transactionReference": self.paiement.transaction_reference,
                    "paymentMethod": "carte_en_ligne",
                },
                format="json",
            )

        self.assertEqual(response.status_code, 502)
        self.paiement.refresh_from_db()
        self.abonnement.refresh_from_db()
        self.assertEqual(self.paiement.status, PaiementAbonnement.Statut.EN_ATTENTE)
        self.assertEqual(
            self.abonnement.status,
            AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT,
        )

    @override_settings(**STRIPE_TEST_SETTINGS)
    def test_paypal_session_et_capture_serveur(self):
        client_owner = self._client_auth(self.owner)

        def fake_paypal_post(url, **kwargs):
            if url.endswith("/v1/oauth2/token"):
                return _FakeResponse(200, {"access_token": "tok_paypal_unit"})
            if url.endswith("/v2/checkout/orders"):
                return _FakeResponse(
                    201,
                    {
                        "id": "ORDER-PAYPAL-101",
                        "status": "CREATED",
                        "links": [{"rel": "approve", "href": "https://paypal.test/approve/101"}],
                    },
                )
            if url.endswith("/v2/checkout/orders/ORDER-PAYPAL-101/capture"):
                return _FakeResponse(
                    201,
                    {
                        "id": "ORDER-PAYPAL-101",
                        "status": "COMPLETED",
                        "purchase_units": [
                            {
                                "custom_id": f"{self.entreprise.id}|{self.paiement.transaction_reference}",
                                "invoice_id": self.paiement.transaction_reference,
                                "payments": {
                                    "captures": [
                                        {
                                            "id": "CAP-PAYPAL-101",
                                            "status": "COMPLETED",
                                            "custom_id": f"{self.entreprise.id}|{self.paiement.transaction_reference}",
                                            "amount": {"value": "49.00", "currency_code": "USD"},
                                        }
                                    ]
                                },
                            }
                        ],
                    },
                )
            raise AssertionError(f"Unexpected URL: {url}")

        with patch("requests.post", side_effect=fake_paypal_post):
            resp_init = client_owner.post(
                "/api/v1/abonnements/paiements/session-en-ligne/",
                {
                    "transactionReference": self.paiement.transaction_reference,
                    "paymentMethod": "paypal",
                },
                format="json",
            )
            self.assertEqual(resp_init.status_code, 200)
            self.assertEqual(resp_init.data["gateway"], "paypal")
            self.assertEqual(resp_init.data["providerOrderId"], "ORDER-PAYPAL-101")

            resp_cap = client_owner.post(
                "/api/v1/abonnements/paiements/paypal/capturer/",
                {
                    "transactionReference": self.paiement.transaction_reference,
                    "orderId": "ORDER-PAYPAL-101",
                },
                format="json",
            )
        self.assertEqual(resp_cap.status_code, 200)
        self.assertTrue(resp_cap.data["ok"])
        self.paiement.refresh_from_db()
        self.abonnement.refresh_from_db()
        self.assertEqual(self.paiement.status, PaiementAbonnement.Statut.REUSSI)
        self.assertEqual(self.paiement.provider_transaction_id, "CAP-PAYPAL-101")
        self.assertEqual(self.abonnement.status, AbonnementEntreprise.Statut.ACTIF)

    @override_settings(**STRIPE_TEST_SETTINGS)
    def test_interruption_capture_paypal_laisse_le_paiement_en_attente(self):
        client_owner = self._client_auth(self.owner)
        self.paiement.payment_method = "paypal"
        self.paiement.gateway_code = "paypal"
        self.paiement.provider_transaction_id = "ORDER-PAYPAL-RETRY"
        self.paiement.save(
            update_fields=[
                "payment_method",
                "gateway_code",
                "provider_transaction_id",
            ]
        )

        def fake_paypal_post(url, **kwargs):
            if url.endswith("/v1/oauth2/token"):
                return _FakeResponse(200, {"access_token": "tok_paypal_unit"})
            raise requests.ConnectionError("Connexion interrompue pendant la capture.")

        with patch("requests.post", side_effect=fake_paypal_post), patch(
            "requests.get",
            side_effect=requests.ConnectionError("Impossible de vérifier le statut."),
        ):
            response = client_owner.post(
                "/api/v1/abonnements/paiements/paypal/capturer/",
                {
                    "transactionReference": self.paiement.transaction_reference,
                    "orderId": "ORDER-PAYPAL-RETRY",
                },
                format="json",
            )

        self.assertEqual(response.status_code, 503)
        self.paiement.refresh_from_db()
        self.abonnement.refresh_from_db()
        self.assertEqual(self.paiement.status, PaiementAbonnement.Statut.EN_ATTENTE)
        self.assertEqual(
            self.abonnement.status,
            AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT,
        )

    @override_settings(**STRIPE_TEST_SETTINGS)
    def test_capture_paypal_apres_reponse_perdue_verifie_la_commande_chez_le_prestataire(self):
        client_owner = self._client_auth(self.owner)
        self.paiement.payment_method = "paypal"
        self.paiement.gateway_code = "paypal"
        self.paiement.provider_transaction_id = "ORDER-PAYPAL-RECOVER"
        self.paiement.save(
            update_fields=[
                "payment_method",
                "gateway_code",
                "provider_transaction_id",
            ]
        )
        custom_id = f"{self.entreprise.id}|{self.paiement.transaction_reference}"

        def fake_paypal_post(url, **kwargs):
            if url.endswith("/v1/oauth2/token"):
                return _FakeResponse(200, {"access_token": "tok_paypal_unit"})
            raise requests.ConnectionError("Réponse de capture perdue.")

        def fake_paypal_get(url, **kwargs):
            self.assertTrue(url.endswith("/v2/checkout/orders/ORDER-PAYPAL-RECOVER"))
            return _FakeResponse(
                200,
                {
                    "id": "ORDER-PAYPAL-RECOVER",
                    "status": "COMPLETED",
                    "purchase_units": [
                        {
                            "custom_id": custom_id,
                            "invoice_id": self.paiement.transaction_reference,
                            "payments": {
                                "captures": [
                                    {
                                        "id": "CAP-PAYPAL-RECOVER",
                                        "status": "COMPLETED",
                                        "custom_id": custom_id,
                                        "amount": {
                                            "value": "49.00",
                                            "currency_code": "USD",
                                        },
                                    }
                                ]
                            },
                        }
                    ],
                },
            )

        with patch("requests.post", side_effect=fake_paypal_post), patch(
            "requests.get", side_effect=fake_paypal_get
        ):
            response = client_owner.post(
                "/api/v1/abonnements/paiements/paypal/capturer/",
                {
                    "transactionReference": self.paiement.transaction_reference,
                    "orderId": "ORDER-PAYPAL-RECOVER",
                },
                format="json",
            )

        self.assertEqual(response.status_code, 200)
        self.paiement.refresh_from_db()
        self.abonnement.refresh_from_db()
        self.assertEqual(self.paiement.status, PaiementAbonnement.Statut.REUSSI)
        self.assertEqual(
            self.paiement.provider_transaction_id,
            "CAP-PAYPAL-RECOVER",
        )
        self.assertEqual(self.abonnement.status, AbonnementEntreprise.Statut.ACTIF)

    @override_settings(**STRIPE_TEST_SETTINGS)
    def test_webhook_stripe_signature_et_rejeu_refuses(self):
        payload = {
            "id": "evt_sig_bad_001",
            "type": "payment_intent.succeeded",
            "data": {
                "object": {
                    "id": "pi_sig_001",
                    "object": "payment_intent",
                    "amount": 4900,
                    "amount_received": 4900,
                    "currency": "usd",
                    "metadata": {
                        "transaction_reference": self.paiement.transaction_reference,
                        "company_id": str(self.entreprise.id),
                    },
                }
            },
        }
        raw = json.dumps(payload).encode("utf-8")
        client = APIClient()

        # Sans signature
        r1 = client.post("/api/v1/abonnements/paiements/webhook/stripe/", raw, content_type="application/json")
        self.assertEqual(r1.status_code, 401)

        # Signature falsifiée
        r2 = client.post(
            "/api/v1/abonnements/paiements/webhook/stripe/",
            raw,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=f"t={int(time.time())},v1={'0' * 64}",
        )
        self.assertEqual(r2.status_code, 401)

        # Horodatage expiré (> 300s)
        vieux_ts = int(time.time()) - 900
        sig_expiree = _signer_stripe(raw, STRIPE_TEST_SETTINGS["STRIPE_WEBHOOK_SECRET"], ts=vieux_ts)
        r3 = client.post(
            "/api/v1/abonnements/paiements/webhook/stripe/",
            raw,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=sig_expiree,
        )
        self.assertEqual(r3.status_code, 401)

    @override_settings(**STRIPE_TEST_SETTINGS)
    def test_webhook_stripe_deduplication_event_id_et_details_non_sensibles(self):
        payload = {
            "id": "evt_dedup_stripe_001",
            "type": "payment_intent.succeeded",
            "data": {
                "object": {
                    "id": "pi_dedup_001",
                    "object": "payment_intent",
                    "amount": 4900,
                    "amount_received": 4900,
                    "currency": "usd",
                    "metadata": {
                        "transaction_reference": self.paiement.transaction_reference,
                        "company_id": str(self.entreprise.id),
                    },
                    "latest_charge": {
                        "object": "charge",
                        "payment_method_details": {
                            "type": "card",
                            "card": {
                                "brand": "visa",
                                "last4": "4242",
                                "wallet": {"type": "apple_pay"},
                            },
                        },
                    },
                }
            },
        }
        raw = json.dumps(payload).encode("utf-8")
        sig = _signer_stripe(raw, STRIPE_TEST_SETTINGS["STRIPE_WEBHOOK_SECRET"])
        client = APIClient()

        r1 = client.post(
            "/api/v1/abonnements/paiements/webhook/stripe/",
            raw,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=sig,
        )
        self.assertEqual(r1.status_code, 200)
        self.assertFalse(r1.data["duplicate"])
        self.assertFalse(r1.data["idempotent"])

        # Rejeu exact du même event_id
        r2 = client.post(
            "/api/v1/abonnements/paiements/webhook/stripe/",
            raw,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=sig,
        )
        self.assertEqual(r2.status_code, 200)
        self.assertTrue(r2.data["duplicate"])
        self.assertTrue(r2.data["idempotent"])

        self.assertEqual(
            EvenementWebhookPaiement.objects.filter(
                provider="stripe", event_id="evt_dedup_stripe_001"
            ).count(),
            1,
        )
        self.assertEqual(
            HistoriqueAbonnement.objects.filter(
                abonnement=self.abonnement, action="paiement_reussi"
            ).count(),
            1,
        )
        self.assertEqual(
            JournalAudit.objects.filter(
                entreprise=self.entreprise, entity_label=self.paiement.transaction_reference
            ).count(),
            1,
        )
        self.paiement.refresh_from_db()
        self.abonnement.refresh_from_db()
        self.assertEqual(self.paiement.status, PaiementAbonnement.Statut.REUSSI)
        self.assertEqual(self.paiement.payment_sub_brand, "visa")
        self.assertEqual(self.paiement.payment_last4, "4242")
        self.assertEqual(self.paiement.wallet_type, "apple_pay")
        self.assertEqual(self.abonnement.status, AbonnementEntreprise.Statut.ACTIF)

    @override_settings(**STRIPE_TEST_SETTINGS)
    def test_refus_stripe_et_echec_3ds_restent_reessayables_jusqua_confirmation(self):
        client = APIClient()
        metadata = {
            "transaction_reference": self.paiement.transaction_reference,
            "company_id": str(self.entreprise.id),
        }

        for event_id, error_code, message in (
            ("evt_card_declined_retryable", "card_declined", "Fonds insuffisants."),
            ("evt_3ds_failed_retryable", "authentication_required", "Authentification 3-D Secure échouée."),
        ):
            payload = {
                "id": event_id,
                "type": "payment_intent.payment_failed",
                "data": {
                    "object": {
                        "id": "pi_retryable_001",
                        "object": "payment_intent",
                        "amount": 4900,
                        "currency": "usd",
                        "metadata": metadata,
                        "last_payment_error": {
                            "code": error_code,
                            "message": message,
                        },
                    }
                },
            }
            raw = json.dumps(payload).encode("utf-8")
            response = client.post(
                "/api/v1/abonnements/paiements/webhook/stripe/",
                raw,
                content_type="application/json",
                HTTP_STRIPE_SIGNATURE=_signer_stripe(
                    raw, STRIPE_TEST_SETTINGS["STRIPE_WEBHOOK_SECRET"]
                ),
            )
            self.assertEqual(response.status_code, 200)
            self.assertFalse(response.data["ignored"])
            self.paiement.refresh_from_db()
            self.abonnement.refresh_from_db()
            self.assertEqual(self.paiement.status, PaiementAbonnement.Statut.EN_ATTENTE)
            self.assertEqual(self.paiement.failure_reason, message)
            self.assertEqual(
                self.abonnement.status,
                AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT,
            )
            self.assertFalse(
                HistoriqueAbonnement.objects.filter(
                    abonnement=self.abonnement,
                    action="paiement_echoue",
                ).exists()
            )

        payload_success = {
            "id": "evt_retry_eventually_succeeded",
            "type": "payment_intent.succeeded",
            "data": {
                "object": {
                    "id": "pi_retryable_001",
                    "object": "payment_intent",
                    "amount": 4900,
                    "amount_received": 4900,
                    "currency": "usd",
                    "metadata": metadata,
                }
            },
        }
        raw_success = json.dumps(payload_success).encode("utf-8")
        response_success = client.post(
            "/api/v1/abonnements/paiements/webhook/stripe/",
            raw_success,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=_signer_stripe(
                raw_success, STRIPE_TEST_SETTINGS["STRIPE_WEBHOOK_SECRET"]
            ),
        )

        self.assertEqual(response_success.status_code, 200)
        self.paiement.refresh_from_db()
        self.abonnement.refresh_from_db()
        self.assertEqual(self.paiement.status, PaiementAbonnement.Statut.REUSSI)
        self.assertEqual(self.paiement.failure_reason, "")
        self.assertEqual(self.abonnement.status, AbonnementEntreprise.Statut.ACTIF)
        self.assertEqual(
            HistoriqueAbonnement.objects.filter(
                abonnement=self.abonnement,
                action="paiement_reussi",
            ).count(),
            1,
        )

    @override_settings(**STRIPE_TEST_SETTINGS)
    def test_webhook_stripe_refus_ecart_montant_devise_ou_company_id(self):
        client = APIClient()
        scenarios = [
            (
                "evt_bad_amt",
                4500,
                "usd",
                str(self.entreprise.id),
            ),
            (
                "evt_bad_curr",
                4900,
                "eur",
                str(self.entreprise.id),
            ),
            (
                "evt_bad_company",
                4900,
                "usd",
                str(self.autre_entreprise.id),
            ),
            (
                "evt_missing_company",
                4900,
                "usd",
                "",
            ),
        ]
        for evt_id, amount_cents, currency, company_id in scenarios:
            payload = {
                "id": evt_id,
                "type": "payment_intent.succeeded",
                "data": {
                    "object": {
                        "id": f"pi_{evt_id}",
                        "object": "payment_intent",
                        "amount": amount_cents,
                        "amount_received": amount_cents,
                        "currency": currency,
                        "metadata": {
                            "transaction_reference": self.paiement.transaction_reference,
                            "company_id": company_id,
                        },
                    }
                },
            }
            raw = json.dumps(payload).encode("utf-8")
            sig = _signer_stripe(raw, STRIPE_TEST_SETTINGS["STRIPE_WEBHOOK_SECRET"])
            resp = client.post(
                "/api/v1/abonnements/paiements/webhook/stripe/",
                raw,
                content_type="application/json",
                HTTP_STRIPE_SIGNATURE=sig,
            )
            self.assertEqual(resp.status_code, 400, f"Échec scénario {evt_id}")

        self.paiement.refresh_from_db()
        self.abonnement.refresh_from_db()
        self.assertEqual(self.paiement.status, PaiementAbonnement.Statut.EN_ATTENTE)
        self.assertEqual(
            self.abonnement.status, AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT
        )
        self.assertEqual(EvenementWebhookPaiement.objects.count(), 0)

    @override_settings(**STRIPE_TEST_SETTINGS)
    def test_webhook_paypal_verification_dedup_et_refus_mismatch(self):
        client = APIClient()
        evt_ok = {
            "id": "WH-PAYPAL-EVT-001",
            "event_type": "PAYMENT.CAPTURE.COMPLETED",
            "resource": {
                "id": "CAP-WH-001",
                "custom_id": f"{self.entreprise.id}|{self.paiement.transaction_reference}",
                "invoice_id": self.paiement.transaction_reference,
                "amount": {"value": "49.00", "currency_code": "USD"},
            },
        }
        headers_pp = {
            "HTTP_PAYPAL_AUTH_ALGO": "SHA256withRSA",
            "HTTP_PAYPAL_CERT_URL": "https://api.sandbox.paypal.com/cert.pem",
            "HTTP_PAYPAL_TRANSMISSION_ID": "tx-pp-001",
            "HTTP_PAYPAL_TRANSMISSION_SIG": "sig-pp-001",
            "HTTP_PAYPAL_TRANSMISSION_TIME": "2026-12-16T10:00:00Z",
        }
        raw_ok = json.dumps(evt_ok).encode("utf-8")

        # Sans headers PayPal -> 401
        r_no_hdr = client.post(
            "/api/v1/abonnements/paiements/webhook/paypal/",
            raw_ok,
            content_type="application/json",
        )
        self.assertEqual(r_no_hdr.status_code, 401)

        # Avec verification_status = FAILURE -> 401
        with patch.object(
            PayPalOrdersAdapter, "verifier_signature_webhook_headers", return_value=False
        ):
            r_bad_sig = client.post(
                "/api/v1/abonnements/paiements/webhook/paypal/",
                raw_ok,
                content_type="application/json",
                **headers_pp,
            )
            self.assertEqual(r_bad_sig.status_code, 401)

        # Avec company_id incohérent -> 400
        evt_bad_co = {
            "id": "WH-PAYPAL-BAD-CO",
            "event_type": "PAYMENT.CAPTURE.COMPLETED",
            "resource": {
                "id": "CAP-WH-BAD-CO",
                "custom_id": f"{self.autre_entreprise.id}|{self.paiement.transaction_reference}",
                "amount": {"value": "49.00", "currency_code": "USD"},
            },
        }
        with patch.object(
            PayPalOrdersAdapter, "verifier_signature_webhook_headers", return_value=True
        ):
            r_bad_co = client.post(
                "/api/v1/abonnements/paiements/webhook/paypal/",
                json.dumps(evt_bad_co).encode("utf-8"),
                content_type="application/json",
                **headers_pp,
            )
            self.assertEqual(r_bad_co.status_code, 400)

            # Événement valide puis doublon sur event_id
            r_ok_1 = client.post(
                "/api/v1/abonnements/paiements/webhook/paypal/",
                raw_ok,
                content_type="application/json",
                **headers_pp,
            )
            self.assertEqual(r_ok_1.status_code, 200)
            self.assertFalse(r_ok_1.data["duplicate"])

            r_ok_2 = client.post(
                "/api/v1/abonnements/paiements/webhook/paypal/",
                raw_ok,
                content_type="application/json",
                **headers_pp,
            )
            self.assertEqual(r_ok_2.status_code, 200)
            self.assertTrue(r_ok_2.data["duplicate"])
            self.assertTrue(r_ok_2.data["idempotent"])

        self.assertEqual(
            EvenementWebhookPaiement.objects.filter(
                provider="paypal", event_id="WH-PAYPAL-EVT-001"
            ).count(),
            1,
        )
        self.paiement.refresh_from_db()
        self.abonnement.refresh_from_db()
        self.assertEqual(self.paiement.status, PaiementAbonnement.Statut.REUSSI)
        self.assertEqual(self.abonnement.status, AbonnementEntreprise.Statut.ACTIF)

    @override_settings(**STRIPE_TEST_SETTINGS)
    def test_reussi_vers_rembourse_idempotent_apres_remboursement_admin(self):
        client = APIClient()
        # 1) Paiement validé par webhook Stripe
        evt_paid = {
            "id": "evt_paid_then_admin_refund",
            "type": "payment_intent.succeeded",
            "data": {
                "object": {
                    "id": "pi_refund_flow_001",
                    "object": "payment_intent",
                    "amount": 4900,
                    "amount_received": 4900,
                    "currency": "usd",
                    "metadata": {
                        "transaction_reference": self.paiement.transaction_reference,
                        "company_id": str(self.entreprise.id),
                    },
                }
            },
        }
        raw_paid = json.dumps(evt_paid).encode("utf-8")
        r_paid = client.post(
            "/api/v1/abonnements/paiements/webhook/stripe/",
            raw_paid,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=_signer_stripe(
                raw_paid, STRIPE_TEST_SETTINGS["STRIPE_WEBHOOK_SECRET"]
            ),
        )
        self.assertEqual(r_paid.status_code, 200)
        self.paiement.refresh_from_db()
        self.assertEqual(self.paiement.status, PaiementAbonnement.Statut.REUSSI)

        # 2) Action admin manuelle REUSSI -> REMBOURSE
        admin_client = APIClient()
        admin_client.force_authenticate(user=self.admin)
        r_admin_refund = admin_client.post(
            "/api/v1/abonnements/paiements/valider-admin/",
            {
                "transactionReference": self.paiement.transaction_reference,
                "outcome": "REMBOURSE",
                "reason": "Remboursement manuel validé par le support finance",
            },
            format="json",
        )
        self.assertEqual(r_admin_refund.status_code, 200)
        self.assertFalse(r_admin_refund.data["idempotent"])
        self.paiement.refresh_from_db()
        self.abonnement.refresh_from_db()
        self.assertEqual(self.paiement.status, PaiementAbonnement.Statut.REMBOURSE)
        self.assertEqual(self.abonnement.status, AbonnementEntreprise.Statut.ANNULE)
        nb_hist_remb_avant = HistoriqueAbonnement.objects.filter(
            abonnement=self.abonnement,
            action__in=["remboursement", "annulation_remboursement"],
        ).count()
        self.assertEqual(nb_hist_remb_avant, 1)

        # 3) Webhook Stripe charge.refunded qui arrive ensuite -> doit rester strictement idempotent
        evt_refund = {
            "id": "evt_charge_refunded_late",
            "type": "charge.refunded",
            "data": {
                "object": {
                    "id": "ch_refund_flow_001",
                    "object": "charge",
                    "payment_intent": "pi_refund_flow_001",
                    "amount": 4900,
                    "amount_refunded": 4900,
                    "currency": "usd",
                    "metadata": {
                        "transaction_reference": self.paiement.transaction_reference,
                        "company_id": str(self.entreprise.id),
                    },
                }
            },
        }
        raw_refund = json.dumps(evt_refund).encode("utf-8")
        r_wh_refund = client.post(
            "/api/v1/abonnements/paiements/webhook/stripe/",
            raw_refund,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=_signer_stripe(
                raw_refund, STRIPE_TEST_SETTINGS["STRIPE_WEBHOOK_SECRET"]
            ),
        )
        self.assertEqual(r_wh_refund.status_code, 200)
        self.assertTrue(r_wh_refund.data["idempotent"])
        self.assertFalse(r_wh_refund.data["duplicate"])

        self.paiement.refresh_from_db()
        self.abonnement.refresh_from_db()
        self.assertEqual(self.paiement.status, PaiementAbonnement.Statut.REMBOURSE)
        self.assertEqual(
            self.paiement.refund_reason,
            "Remboursement manuel validé par le support finance",
        )
        self.assertEqual(self.paiement.refunded_by_name, "Super Admin Finance")
        self.assertEqual(self.abonnement.status, AbonnementEntreprise.Statut.ANNULE)
        self.assertEqual(
            HistoriqueAbonnement.objects.filter(
                abonnement=self.abonnement,
                action__in=["remboursement", "annulation_remboursement"],
            ).count(),
            1,
        )

    def test_soumettre_preuve_manuelle_rejete_methodes_en_ligne_et_garde_manuelles(self):
        client_owner = self._client_auth(self.owner)
        for code_en_ligne in ("carte_en_ligne", "paypal"):
            resp = client_owner.post(
                "/api/v1/abonnements/paiements/soumettre-preuve/",
                {
                    "transactionReference": self.paiement.transaction_reference,
                    "paymentMethod": code_en_ligne,
                    "proofReference": "FAKE-12345",
                },
                format="json",
            )
            self.assertEqual(resp.status_code, 400)

        resp_moncash = client_owner.post(
            "/api/v1/abonnements/paiements/soumettre-preuve/",
            {
                "transactionReference": self.paiement.transaction_reference,
                "paymentMethod": "moncash",
                "proofReference": "MC-99887766",
            },
            format="json",
        )
        self.assertEqual(resp_moncash.status_code, 200)
        self.paiement.refresh_from_db()
        self.assertEqual(self.paiement.payment_method, "moncash")
        self.assertEqual(self.paiement.status, PaiementAbonnement.Statut.EN_VERIFICATION)
