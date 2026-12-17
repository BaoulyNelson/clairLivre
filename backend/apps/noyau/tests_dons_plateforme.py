"""Tests unitaires et d'intégration pour les dons plateforme (7 moyens manuels, Stripe & PayPal)."""
from __future__ import annotations

import hashlib
import hmac
import json
import time
from unittest.mock import patch

from django.test import override_settings
from rest_framework import status
from rest_framework.test import APITestCase

from apps.noyau.models import DonPlateforme, EvenementWebhookPaiement
from apps.noyau.passerelles_paiement import PayPalOrdersAdapter, StripePaymentElementAdapter


def _signer_stripe(body: bytes, secret: str, ts: int | None = None) -> str:
    horodatage = int(ts if ts is not None else time.time())
    charge = f"{horodatage}.".encode("utf-8") + body
    sig = hmac.new(secret.encode("utf-8"), charge, hashlib.sha256).hexdigest()
    return f"t={horodatage},v1={sig}"


@override_settings(
    STRIPE_SECRET_KEY="sk_test_don_platform",
    STRIPE_PUBLISHABLE_KEY="pk_test_don_platform",
    STRIPE_WEBHOOK_SECRET="whsec_test_don_platform",
    PAYPAL_CLIENT_ID="pp_client_don",
    PAYPAL_CLIENT_SECRET="pp_secret_don",
    PAYPAL_WEBHOOK_ID="WH-DON-TEST",
    PAYPAL_ENV="sandbox",
    ONLINE_PAYMENT_SUPPORTED_CURRENCIES=["USD"],
)
class DonsPlateformePasserellesTests(APITestCase):
    def test_catalogue_passerelles_dons_ne_fuite_pas_les_secrets(self):
        resp = self.client.get("/api/v1/plateforme/dons/passerelles/")
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        corps = resp.json()
        self.assertTrue(corps["ok"])
        self.assertTrue(corps["onlineGateways"]["stripe"]["enabled"])
        self.assertTrue(corps["onlineGateways"]["paypal"]["enabled"])
        dumped = json.dumps(corps)
        self.assertNotIn("sk_test_don_platform", dumped)
        self.assertNotIn("whsec_test_don_platform", dumped)
        self.assertNotIn("pp_secret_don", dumped)

    def test_creer_don_manuel_moncash_calcule_conversion_serveur(self):
        resp = self.client.post(
            "/api/v1/plateforme/dons/",
            {
                "amountCents": 2500,
                "currency": "USD",
                "paymentMethod": "moncash",
                "donorName": "Jean Baptiste",
                "proofReference": "MC-998811",
                "message": "Merci ClairLivre",
            },
            format="json",
        )
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        don_data = resp.json()["donation"]
        self.assertEqual(don_data["status"], DonPlateforme.Statut.EN_VERIFICATION)
        self.assertEqual(don_data["convertedCurrency"], "HTG")
        self.assertEqual(don_data["convertedAmountCents"], 333750)
        self.assertTrue(don_data["transactionReference"].startswith("DON-"))

    def test_preparer_session_stripe_don_et_webhook_idempotent_et_remboursement(self):
        creer = self.client.post(
            "/api/v1/plateforme/dons/",
            {
                "amountCents": 5000,
                "currency": "USD",
                "paymentMethod": "carte_en_ligne",
                "donorName": "Marie Claire",
                "donorEmail": "marie@example.com",
            },
            format="json",
        )
        self.assertEqual(creer.status_code, status.HTTP_201_CREATED)
        tx_ref = creer.json()["donation"]["transactionReference"]

        with patch.object(
            StripePaymentElementAdapter,
            "_creer_payment_intent_api",
            return_value={"id": "pi_don_123", "client_secret": "pi_don_123_secret_abc"},
        ) as mock_pi:
            sess = self.client.post(
                f"/api/v1/plateforme/dons/{tx_ref}/session-en-ligne/",
                {"paymentMethod": "carte_en_ligne", "customerEmail": "marie@example.com"},
                format="json",
            )
        self.assertEqual(sess.status_code, status.HTTP_200_OK)
        self.assertEqual(sess.json()["clientSecret"], "pi_don_123_secret_abc")
        called_meta = mock_pi.call_args[0][0]["metadata"]
        self.assertEqual(called_meta["target_type"], "donation")
        self.assertEqual(called_meta["transaction_reference"], tx_ref)

        # Signature invalide refusée (401)
        bad_payload = json.dumps({"id": "evt_bad", "type": "payment_intent.succeeded", "data": {"object": {}}}).encode()
        bad_resp = self.client.post(
            "/api/v1/plateforme/dons/webhook/stripe/",
            data=bad_payload,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE="t=1,v1=deadbeef",
        )
        self.assertEqual(bad_resp.status_code, status.HTTP_401_UNAUTHORIZED)

        # Écart de montant rejeté (400)
        wrong_amt_payload = json.dumps(
            {
                "id": "evt_don_wrong_amt",
                "type": "payment_intent.succeeded",
                "data": {
                    "object": {
                        "id": "pi_don_123",
                        "amount_received": 1000,
                        "currency": "usd",
                        "metadata": {"transaction_reference": tx_ref, "target_type": "donation"},
                    }
                },
            }
        ).encode()
        wrong_resp = self.client.post(
            "/api/v1/plateforme/dons/webhook/stripe/",
            data=wrong_amt_payload,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=_signer_stripe(wrong_amt_payload, "whsec_test_don_platform"),
        )
        self.assertEqual(wrong_resp.status_code, status.HTTP_400_BAD_REQUEST)

        failed_attempt_payload = json.dumps(
            {
                "id": "evt_don_card_failed_retryable",
                "type": "payment_intent.payment_failed",
                "data": {
                    "object": {
                        "id": "pi_don_123",
                        "amount": 5000,
                        "currency": "usd",
                        "metadata": {
                            "transaction_reference": tx_ref,
                            "target_type": "donation",
                        },
                        "last_payment_error": {
                            "code": "card_declined",
                            "message": "Fonds insuffisants.",
                        },
                    }
                },
            }
        ).encode()
        failed_attempt_resp = self.client.post(
            "/api/v1/plateforme/dons/webhook/stripe/",
            data=failed_attempt_payload,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=_signer_stripe(
                failed_attempt_payload, "whsec_test_don_platform"
            ),
        )
        self.assertEqual(failed_attempt_resp.status_code, status.HTTP_200_OK)
        don = DonPlateforme.objects.get(transaction_reference=tx_ref)
        self.assertEqual(don.status, DonPlateforme.Statut.EN_ATTENTE)
        self.assertEqual(don.failure_reason, "Fonds insuffisants.")

        # Succès webhook + déduplication event_id
        ok_payload = json.dumps(
            {
                "id": "evt_don_ok_1",
                "type": "payment_intent.succeeded",
                "data": {
                    "object": {
                        "id": "pi_don_123",
                        "amount_received": 5000,
                        "currency": "usd",
                        "metadata": {"transaction_reference": tx_ref, "target_type": "donation"},
                        "latest_charge": {
                            "payment_method_details": {
                                "card": {
                                    "brand": "visa",
                                    "last4": "4242",
                                    "wallet": {"type": "apple_pay"},
                                }
                            }
                        },
                    }
                },
            }
        ).encode()
        sig_ok = _signer_stripe(ok_payload, "whsec_test_don_platform")
        r1 = self.client.post(
            "/api/v1/plateforme/dons/webhook/stripe/",
            data=ok_payload,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=sig_ok,
        )
        self.assertEqual(r1.status_code, status.HTTP_200_OK)
        self.assertFalse(r1.json()["duplicate"])
        don = DonPlateforme.objects.get(transaction_reference=tx_ref)
        self.assertEqual(don.status, DonPlateforme.Statut.REUSSI)
        self.assertEqual(don.failure_reason, "")
        self.assertEqual(don.payment_sub_brand, "visa")
        self.assertEqual(don.wallet_type, "apple_pay")

        r2 = self.client.post(
            "/api/v1/plateforme/dons/webhook/stripe/",
            data=ok_payload,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=sig_ok,
        )
        self.assertEqual(r2.status_code, status.HTTP_200_OK)
        self.assertTrue(r2.json()["duplicate"])
        self.assertEqual(
            EvenementWebhookPaiement.objects.filter(provider="stripe", event_id="evt_don_ok_1").count(),
            1,
        )

        # Remboursement REUSSI -> REMBOURSE idempotent
        refund_payload = json.dumps(
            {
                "id": "evt_don_refund_1",
                "type": "charge.refunded",
                "data": {
                    "object": {
                        "id": "ch_1",
                        "payment_intent": "pi_don_123",
                        "amount_refunded": 5000,
                        "currency": "usd",
                        "metadata": {"transaction_reference": tx_ref, "target_type": "donation"},
                    }
                },
            }
        ).encode()
        r_ref = self.client.post(
            "/api/v1/plateforme/dons/webhook/stripe/",
            data=refund_payload,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=_signer_stripe(refund_payload, "whsec_test_don_platform"),
        )
        self.assertEqual(r_ref.status_code, status.HTTP_200_OK)
        don.refresh_from_db()
        self.assertEqual(don.status, DonPlateforme.Statut.REMBOURSE)

    def test_capture_paypal_don_et_rejeu_idempotent(self):
        creer = self.client.post(
            "/api/v1/plateforme/dons/",
            {
                "amountCents": 1500,
                "currency": "USD",
                "paymentMethod": "paypal",
                "donorName": "Paul Pierre",
            },
            format="json",
        )
        self.assertEqual(creer.status_code, status.HTTP_201_CREATED)
        tx_ref = creer.json()["donation"]["transactionReference"]

        with patch.object(
            PayPalOrdersAdapter,
            "creer_session_paiement",
            return_value=PayPalOrdersAdapter().creer_session_paiement.__func__(
                PayPalOrdersAdapter(),
                transaction_reference=tx_ref,
                amount_cents=1500,
                currency="USD",
                plan_name="Don",
                billing_cycle="don",
                customer_email="",
                company_name="Paul Pierre",
            )
            if False
            else None,
        ):
            pass

        with patch.object(PayPalOrdersAdapter, "_obtenir_jeton_oauth", return_value="tok_pp"):
            with patch(
                "requests.post",
            ) as mock_req:
                mock_req.return_value.status_code = 201
                mock_req.return_value.content = b'{"id": "ORD-DON-99", "links": []}'
                mock_req.return_value.json.return_value = {"id": "ORD-DON-99", "links": []}
                s = self.client.post(
                    f"/api/v1/plateforme/dons/{tx_ref}/session-en-ligne/",
                    {"paymentMethod": "paypal"},
                    format="json",
                )
        self.assertEqual(s.status_code, status.HTTP_200_OK)
        self.assertEqual(s.json()["providerOrderId"], "ORD-DON-99")

        with patch.object(
            PayPalOrdersAdapter,
            "capturer_commande",
            return_value={
                "order_id": "ORD-DON-99",
                "capture_id": "CAP-DON-99",
                "status": "COMPLETED",
                "amount_cents": 1500,
                "currency": "USD",
                "company_id": "",
                "transaction_reference": tx_ref,
            },
        ):
            c1 = self.client.post(
                f"/api/v1/plateforme/dons/{tx_ref}/paypal/capturer/",
                {"orderId": "ORD-DON-99"},
                format="json",
            )
            c2 = self.client.post(
                f"/api/v1/plateforme/dons/{tx_ref}/paypal/capturer/",
                {"orderId": "ORD-DON-99"},
                format="json",
            )
        self.assertEqual(c1.status_code, status.HTTP_200_OK)
        self.assertFalse(c1.json()["idempotent"])
        self.assertEqual(c2.status_code, status.HTTP_200_OK)
        self.assertTrue(c2.json()["idempotent"])
        self.assertEqual(
            DonPlateforme.objects.get(transaction_reference=tx_ref).status,
            DonPlateforme.Statut.REUSSI,
        )
