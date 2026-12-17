"""Tests unitaires et d'intégration pour les paiements en ligne des factures clients (Stripe Payment Element & PayPal Orders v2)."""

import hashlib
import hmac
import json
import time
from datetime import date
from unittest.mock import patch

from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient, APITestCase

from apps.banque.models import CompteBancaire, TransactionBancaire
from apps.comptabilite.models import CompteComptable, EcritureComptable
from apps.noyau.models import Entreprise, EspaceSnapshot, EvenementWebhookPaiement, PeriodeFiscale
from apps.noyau.passerelles_paiement import PayPalOrdersAdapter, StripePaymentElementAdapter
from apps.utilisateurs.models import MembreEntreprise, Utilisateur
from apps.ventes.models import (
    Client,
    ConfigPasserelleFacturesEntreprise,
    DocumentVente,
    EncaissementClient,
    LigneDocumentVente,
    PaiementEnLigneFacture,
)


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


class PaiementsFacturesEnLigneTests(APITestCase):
    def setUp(self):
        self.entreprise = Entreprise.objects.create(
            name="Atelier Soleil SARL",
            primary_currency="USD",
            country_pack_code="HT_PCGH",
        )
        self.autre_entreprise = Entreprise.objects.create(
            name="Tenant Concurrent SA",
            primary_currency="USD",
            country_pack_code="HT_PCGH",
        )
        annee = timezone.localdate().year
        PeriodeFiscale.objects.create(
            entreprise=self.entreprise,
            name=f"Exercice {annee}",
            start_date=date(annee, 1, 1),
            end_date=date(annee, 12, 31),
        )

        self.owner = Utilisateur.objects.create_user(
            email="owner.inv@clairlivre.test",
            password="OwnerPassword!2026",
            full_name="Proprio Factures",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )

        self.caissier = Utilisateur.objects.create_user(
            email="cashier.inv@clairlivre.test",
            password="CashierPassword!2026",
            full_name="Caissier Test",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.caissier,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.CAISSIER,
            is_active=True,
        )

        self.compte_banque_gl = CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="1010",
            name="Banque USD",
            type="banque",
            nature=CompteComptable.Nature.ACTIF,
        )
        self.compte_clients_gl = CompteComptable.objects.create(
            entreprise=self.entreprise,
            code="1200",
            name="Clients à recevoir",
            type="clients",
            nature=CompteComptable.Nature.ACTIF,
        )
        self.compte_bancaire = CompteBancaire.objects.create(
            entreprise=self.entreprise,
            name="Compte Principal USD",
            bank_name="Unibank",
            account_number_masked="••••4821",
            type=CompteBancaire.TypeCompte.COURANT,
            currency="USD",
            gl_account_id=self.compte_banque_gl.id,
        )

        autre_gl = CompteComptable.objects.create(
            entreprise=self.autre_entreprise,
            code="1010",
            name="Banque Autre",
            type="banque",
            nature=CompteComptable.Nature.ACTIF,
        )
        self.autre_banque = CompteBancaire.objects.create(
            entreprise=self.autre_entreprise,
            name="Banque Concurrente",
            bank_name="Sogebank",
            account_number_masked="••••9999",
            type=CompteBancaire.TypeCompte.COURANT,
            currency="USD",
            gl_account_id=autre_gl.id,
        )

        self.customer = Client.objects.create(
            entreprise=self.entreprise,
            code="CLI-001",
            name="Client International SA",
            email="client@acme.test",
            currency="USD",
        )

        self.facture = DocumentVente.objects.create(
            entreprise=self.entreprise,
            type=DocumentVente.TypeDocument.FACTURE,
            number="FAC-2026-0001",
            customer=self.customer,
            currency="USD",
            subtotal_cents=25000,
            total_cents=25000,
            paid_cents=0,
            status=DocumentVente.Statut.ENVOYEE,
        )
        LigneDocumentVente.objects.create(
            document=self.facture,
            description="Prestation comptable annuelle",
            quantity=1,
            unit_price_cents=25000,
            subtotal_cents=25000,
            total_cents=25000,
        )

        self.facture_brouillon = DocumentVente.objects.create(
            entreprise=self.entreprise,
            type=DocumentVente.TypeDocument.FACTURE,
            number="FAC-2026-0002",
            customer=self.customer,
            currency="USD",
            subtotal_cents=10000,
            total_cents=10000,
            paid_cents=0,
            status=DocumentVente.Statut.BROUILLON,
        )

        self.facture_htg = DocumentVente.objects.create(
            entreprise=self.entreprise,
            type=DocumentVente.TypeDocument.FACTURE,
            number="FAC-2026-0003",
            customer=self.customer,
            currency="HTG",
            subtotal_cents=150000,
            total_cents=150000,
            paid_cents=0,
            status=DocumentVente.Statut.ENVOYEE,
        )

    def _configurer_passerelles_marchand(self):
        client_auth = APIClient()
        client_auth.force_authenticate(user=self.owner)
        client_auth.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))
        resp = client_auth.put(
            "/api/v1/ventes/passerelles-factures/",
            {
                "stripeEnabled": True,
                "stripePublishableKey": "pk_test_merchant_123",
                "stripeSecretKey": "sk_test_merchant_secret_9999",
                "stripeWebhookSecret": "whsec_merchant_secret_7777",
                "paypalEnabled": True,
                "paypalEnv": "sandbox",
                "paypalClientId": "pp_merchant_client_123",
                "paypalClientSecret": "pp_merchant_secret_8888",
                "paypalWebhookId": "WH-MERCHANT-001",
                "defaultBankAccountId": str(self.compte_bancaire.id),
                "supportedCurrencies": ["USD"],
            },
            format="json",
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        return resp

    def test_config_passerelles_rbac_et_isolation_secrets(self):
        client_cashier = APIClient()
        client_cashier.force_authenticate(user=self.caissier)
        client_cashier.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))
        self.assertEqual(
            client_cashier.get("/api/v1/ventes/passerelles-factures/").status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # Un compte bancaire d'une autre entreprise est refusé
        client_owner = APIClient()
        client_owner.force_authenticate(user=self.owner)
        client_owner.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))
        resp_bad_bank = client_owner.put(
            "/api/v1/ventes/passerelles-factures/",
            {"defaultBankAccountId": str(self.autre_banque.id)},
            format="json",
        )
        self.assertEqual(resp_bad_bank.status_code, status.HTTP_400_BAD_REQUEST)

        resp = self._configurer_passerelles_marchand()
        cfg = resp.data["config"]
        self.assertTrue(cfg["hasStripeSecret"])
        self.assertTrue(cfg["hasStripeWebhookSecret"])
        self.assertTrue(cfg["hasPayPalSecret"])
        self.assertEqual(cfg["stripeSecretHint"], "••••9999")
        self.assertNotIn("sk_test_merchant_secret_9999", json.dumps(resp.data))
        self.assertNotIn("pp_merchant_secret_8888", json.dumps(resp.data))

    def test_portail_public_consultation_et_rejet_brouillon(self):
        self._configurer_passerelles_marchand()
        anon = APIClient()

        resp = anon.get(f"/api/v1/ventes/portail/{self.facture.share_token}/")
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data["document"]["number"], "FAC-2026-0001")
        self.assertEqual(resp.data["document"]["openBalanceCents"], 25000)
        self.assertTrue(resp.data["onlineGateways"]["stripe"]["enabled"])
        self.assertTrue(resp.data["onlineGateways"]["paypal"]["enabled"])
        self.assertNotIn("sk_test_merchant_secret_9999", json.dumps(resp.data))

        resp_draft = anon.get(f"/api/v1/ventes/portail/{self.facture_brouillon.share_token}/")
        self.assertEqual(resp_draft.status_code, status.HTTP_400_BAD_REQUEST)

    def test_session_en_ligne_stripe_et_controle_montant_devise(self):
        self._configurer_passerelles_marchand()
        anon = APIClient()

        # Rejet si devise HTG non supportée
        resp_htg = anon.post(
            f"/api/v1/ventes/portail/{self.facture_htg.share_token}/session-en-ligne/",
            {"paymentMethod": "carte_en_ligne"},
            format="json",
        )
        self.assertEqual(resp_htg.status_code, status.HTTP_400_BAD_REQUEST)

        # Rejet si montant supérieur au solde ouvert
        resp_over = anon.post(
            f"/api/v1/ventes/portail/{self.facture.share_token}/session-en-ligne/",
            {"paymentMethod": "carte_en_ligne", "amountCents": 30000},
            format="json",
        )
        self.assertEqual(resp_over.status_code, status.HTTP_400_BAD_REQUEST)

        with patch(
            "apps.noyau.passerelles_paiement.StripePaymentElementAdapter._creer_payment_intent_api"
        ) as mock_pi:
            mock_pi.return_value = {
                "id": "pi_inv_merchant_001",
                "client_secret": "pi_inv_merchant_001_secret_abc",
            }
            resp_ok = anon.post(
                f"/api/v1/ventes/portail/{self.facture.share_token}/session-en-ligne/",
                {
                    "paymentMethod": "carte_en_ligne",
                    "amountCents": 10000,
                    "customerEmail": "client@acme.test",
                },
                format="json",
            )

        self.assertEqual(resp_ok.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_ok.data["session"]["gatewayCode"], "stripe")
        self.assertEqual(resp_ok.data["session"]["clientSecret"], "pi_inv_merchant_001_secret_abc")
        self.assertEqual(resp_ok.data["session"]["publishableKey"], "pk_test_merchant_123")
        tx_ref = resp_ok.data["payment"]["transactionReference"]
        paiement = PaiementEnLigneFacture.objects.get(transaction_reference=tx_ref)
        self.assertEqual(paiement.amount_cents, 10000)
        self.assertEqual(paiement.status, PaiementEnLigneFacture.Statut.EN_ATTENTE)

    def test_webhook_stripe_signature_idempotence_et_comptabilisation_atomique(self):
        self._configurer_passerelles_marchand()
        anon = APIClient()

        with patch(
            "apps.noyau.passerelles_paiement.StripePaymentElementAdapter._creer_payment_intent_api"
        ) as mock_pi:
            mock_pi.return_value = {
                "id": "pi_inv_wh_001",
                "client_secret": "pi_inv_wh_001_secret_xyz",
            }
            resp_init = anon.post(
                f"/api/v1/ventes/portail/{self.facture.share_token}/session-en-ligne/",
                {"paymentMethod": "carte_en_ligne", "amountCents": 25000},
                format="json",
            )
        tx_ref = resp_init.data["payment"]["transactionReference"]
        EspaceSnapshot.objects.create(
            id=1,
            payload={"companies": {str(self.entreprise.id): {}}},
        )

        webhook_url = f"/api/v1/ventes/portail/webhook/stripe/{self.entreprise.id}/"
        evt_payload = {
            "id": "evt_inv_stripe_001",
            "type": "payment_intent.succeeded",
            "data": {
                "object": {
                    "id": "pi_inv_wh_001",
                    "object": "payment_intent",
                    "amount": 25000,
                    "amount_received": 25000,
                    "currency": "usd",
                    "metadata": {
                        "transaction_reference": tx_ref,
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
        raw = json.dumps(evt_payload).encode("utf-8")

        # Signature invalide -> 401
        bad_sig = anon.post(
            webhook_url,
            data=raw,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE="t=1700000000,v1=deadbeef",
        )
        self.assertEqual(bad_sig.status_code, status.HTTP_401_UNAUTHORIZED)

        failed_attempt_payload = {
            "id": "evt_inv_card_failed_retryable",
            "type": "payment_intent.payment_failed",
            "data": {
                "object": {
                    "id": "pi_inv_wh_001",
                    "object": "payment_intent",
                    "amount": 25000,
                    "currency": "usd",
                    "metadata": {
                        "transaction_reference": tx_ref,
                        "company_id": str(self.entreprise.id),
                    },
                    "last_payment_error": {
                        "code": "card_declined",
                        "message": "Fonds insuffisants.",
                    },
                }
            },
        }
        raw_failed_attempt = json.dumps(failed_attempt_payload).encode("utf-8")
        sig_failed_attempt = _signer_stripe(
            raw_failed_attempt, "whsec_merchant_secret_7777"
        )
        resp_failed_attempt = anon.post(
            webhook_url,
            data=raw_failed_attempt,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=sig_failed_attempt,
        )
        self.assertEqual(resp_failed_attempt.status_code, status.HTTP_200_OK)
        paiement_retryable = PaiementEnLigneFacture.objects.get(
            transaction_reference=tx_ref
        )
        self.assertEqual(
            paiement_retryable.status,
            PaiementEnLigneFacture.Statut.EN_ATTENTE,
        )
        self.assertEqual(paiement_retryable.failure_reason, "Fonds insuffisants.")
        self.facture.refresh_from_db()
        self.assertEqual(self.facture.paid_cents, 0)

        # Signature valide -> 200 + règlement complet + écriture équilibrée
        sig = _signer_stripe(raw, "whsec_merchant_secret_7777")
        resp_wh = anon.post(
            webhook_url,
            data=raw,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=sig,
        )
        self.assertEqual(resp_wh.status_code, status.HTTP_200_OK)
        self.assertFalse(resp_wh.data["duplicate"])

        self.facture.refresh_from_db()
        self.assertEqual(self.facture.paid_cents, 25000)
        self.assertEqual(self.facture.status, DocumentVente.Statut.PAYEE)

        paiement = PaiementEnLigneFacture.objects.get(transaction_reference=tx_ref)
        self.assertEqual(paiement.status, PaiementEnLigneFacture.Statut.REUSSI)
        self.assertEqual(paiement.failure_reason, "")
        self.assertEqual(paiement.payment_sub_brand, "visa")
        self.assertEqual(paiement.payment_last4, "4242")
        self.assertEqual(paiement.wallet_type, "apple_pay")
        self.assertIsNotNone(paiement.encaissement_id)

        enc = EncaissementClient.objects.get(id=paiement.encaissement_id)
        self.assertEqual(enc.amount_cents, 25000)
        self.assertIsNotNone(enc.journal_entry_id)
        ecriture = EcritureComptable.objects.get(id=enc.journal_entry_id)
        self.assertEqual(ecriture.journal, "BQ")
        self.assertTrue(TransactionBancaire.objects.filter(journal_entry_id=ecriture.id).exists())
        self.assertTrue(
            EvenementWebhookPaiement.objects.filter(
                provider="stripe", event_id="evt_inv_stripe_001", target_type="customer_invoice"
            ).exists()
        )
        self.assertTrue(EspaceSnapshot.objects.filter(id=1).exists())

        # Rejeu du même event_id -> duplicate=True sans double encaissement
        resp_dup = anon.post(
            webhook_url,
            data=raw,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=sig,
        )
        self.assertEqual(resp_dup.status_code, status.HTTP_200_OK)
        self.assertTrue(resp_dup.data["duplicate"])
        self.assertEqual(EncaissementClient.objects.filter(entreprise=self.entreprise).count(), 1)

        # Remboursement via webhook + idempotence
        refund_payload = {
            "id": "evt_inv_stripe_refund_001",
            "type": "charge.refunded",
            "data": {
                "object": {
                    "id": "ch_inv_001",
                    "object": "charge",
                    "payment_intent": "pi_inv_wh_001",
                    "amount": 25000,
                    "amount_refunded": 25000,
                    "currency": "usd",
                    "metadata": {
                        "transaction_reference": tx_ref,
                        "company_id": str(self.entreprise.id),
                    },
                }
            },
        }
        raw_refund = json.dumps(refund_payload).encode("utf-8")
        sig_refund = _signer_stripe(raw_refund, "whsec_merchant_secret_7777")
        resp_ref = anon.post(
            webhook_url,
            data=raw_refund,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=sig_refund,
        )
        self.assertEqual(resp_ref.status_code, status.HTTP_200_OK)
        self.facture.refresh_from_db()
        self.assertEqual(self.facture.paid_cents, 0)
        self.assertEqual(self.facture.status, DocumentVente.Statut.ENVOYEE)
        paiement.refresh_from_db()
        self.assertEqual(paiement.status, PaiementEnLigneFacture.Statut.REMBOURSE)
        self.assertIsNotNone(paiement.refund_journal_entry_id)

    def test_webhook_refuse_ecart_montant_ou_company_id(self):
        self._configurer_passerelles_marchand()
        anon = APIClient()
        paiement = PaiementEnLigneFacture.objects.create(
            entreprise=self.entreprise,
            document=self.facture,
            customer=self.customer,
            transaction_reference="FAC-BAD-CHECK-01",
            payment_method="carte_en_ligne",
            gateway_code="stripe",
            provider_transaction_id="pi_bad_check_01",
            amount_cents=25000,
            currency="USD",
        )
        webhook_url = f"/api/v1/ventes/portail/webhook/stripe/{self.entreprise.id}/"

        # Écart de montant
        bad_amt = json.dumps(
            {
                "id": "evt_bad_amt_01",
                "type": "payment_intent.succeeded",
                "data": {
                    "object": {
                        "id": "pi_bad_check_01",
                        "amount_received": 1000,
                        "currency": "usd",
                        "metadata": {
                            "transaction_reference": paiement.transaction_reference,
                            "company_id": str(self.entreprise.id),
                        },
                    }
                },
            }
        ).encode("utf-8")
        resp_amt = anon.post(
            webhook_url,
            data=bad_amt,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=_signer_stripe(bad_amt, "whsec_merchant_secret_7777"),
        )
        self.assertEqual(resp_amt.status_code, status.HTTP_400_BAD_REQUEST)

        # Écart de company_id
        bad_comp = json.dumps(
            {
                "id": "evt_bad_comp_01",
                "type": "payment_intent.succeeded",
                "data": {
                    "object": {
                        "id": "pi_bad_check_01",
                        "amount_received": 25000,
                        "currency": "usd",
                        "metadata": {
                            "transaction_reference": paiement.transaction_reference,
                            "company_id": str(self.autre_entreprise.id),
                        },
                    }
                },
            }
        ).encode("utf-8")
        resp_comp = anon.post(
            webhook_url,
            data=bad_comp,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=_signer_stripe(bad_comp, "whsec_merchant_secret_7777"),
        )
        self.assertEqual(resp_comp.status_code, status.HTTP_400_BAD_REQUEST)

    def test_paypal_creation_et_capture_partielle_facture(self):
        self._configurer_passerelles_marchand()
        anon = APIClient()

        def _fake_pp_post(url, *args, **kwargs):
            if url.endswith("/v1/oauth2/token"):
                return _FakeResponse(200, {"access_token": "tok_merchant_pp"})
            if url.endswith("/v2/checkout/orders"):
                return _FakeResponse(
                    201,
                    {
                        "id": "ORDER-INV-777",
                        "links": [{"rel": "approve", "href": "https://paypal.test/checkout/777"}],
                    },
                )
            if "/capture" in url:
                body = kwargs.get("json") or {}
                _ = body
                tx_ref = PaiementEnLigneFacture.objects.get(
                    provider_transaction_id="ORDER-INV-777"
                ).transaction_reference
                return _FakeResponse(
                    201,
                    {
                        "id": "ORDER-INV-777",
                        "status": "COMPLETED",
                        "purchase_units": [
                            {
                                "payments": {
                                    "captures": [
                                        {
                                            "id": "CAP-INV-999",
                                            "status": "COMPLETED",
                                            "custom_id": f"{self.entreprise.id}|{tx_ref}",
                                            "invoice_id": tx_ref,
                                            "amount": {"currency_code": "USD", "value": "100.00"},
                                        }
                                    ]
                                }
                            }
                        ],
                    },
                )
            return _FakeResponse(404, {})

        with patch("requests.post", side_effect=_fake_pp_post):
            resp_sess = anon.post(
                f"/api/v1/ventes/portail/{self.facture.share_token}/session-en-ligne/",
                {"paymentMethod": "paypal", "amountCents": 10000},
                format="json",
            )
            self.assertEqual(resp_sess.status_code, status.HTTP_200_OK)
            self.assertEqual(resp_sess.data["session"]["providerOrderId"], "ORDER-INV-777")
            tx_ref = resp_sess.data["payment"]["transactionReference"]

            resp_cap = anon.post(
                f"/api/v1/ventes/portail/{self.facture.share_token}/paypal/capturer/",
                {"orderId": "ORDER-INV-777", "transactionReference": tx_ref},
                format="json",
            )
            self.assertEqual(resp_cap.status_code, status.HTTP_200_OK)

        self.facture.refresh_from_db()
        self.assertEqual(self.facture.paid_cents, 10000)
        self.assertEqual(self.facture.status, DocumentVente.Statut.PARTIELLEMENT_PAYEE)
        self.assertEqual(resp_cap.data["portal"]["document"]["openBalanceCents"], 15000)

    def test_pos_paiement_en_ligne_config_session_stripe_et_capture_paypal(self):
        self._configurer_passerelles_marchand()
        self.client.force_authenticate(user=self.owner)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))
        cfg_resp = self.client.get("/api/v1/ventes/pos/paiement-en-ligne/config/?currency=USD")
        self.assertEqual(cfg_resp.status_code, status.HTTP_200_OK)
        self.assertTrue(cfg_resp.data["onlineGateways"]["stripe"]["enabled"])
        self.assertTrue(cfg_resp.data["onlineGateways"]["paypal"]["enabled"])
        self.assertNotIn("sk_test_merchant_secret_1234", json.dumps(cfg_resp.data))

        with patch.object(
            StripePaymentElementAdapter,
            "_creer_payment_intent_api",
            return_value={"id": "pi_pos_001", "client_secret": "pi_pos_001_secret_xyz"},
        ) as mock_pi:
            sess_st = self.client.post(
                "/api/v1/ventes/pos/paiement-en-ligne/session/",
                {
                    "posTxId": "POS_TX_ONLINE_001",
                    "paymentMethod": "carte_en_ligne",
                    "amountCents": 4500,
                    "currency": "USD",
                },
                format="json",
            )
        self.assertEqual(sess_st.status_code, status.HTTP_200_OK)
        self.assertEqual(sess_st.data["session"]["clientSecret"], "pi_pos_001_secret_xyz")
        self.assertEqual(mock_pi.call_args[0][0]["metadata"]["target_type"], "pos")
        self.assertEqual(mock_pi.call_args[0][0]["metadata"]["company_id"], str(self.entreprise.id))

        with patch.object(
            PayPalOrdersAdapter,
            "capturer_commande",
            return_value={
                "order_id": "ORD-POS-555",
                "capture_id": "CAP-POS-555",
                "status": "COMPLETED",
                "amount_cents": 4500,
                "currency": "USD",
                "company_id": str(self.entreprise.id),
                "transaction_reference": "POS_TX_ONLINE_001",
            },
        ):
            cap_pp = self.client.post(
                "/api/v1/ventes/pos/paiement-en-ligne/paypal/capturer/",
                {
                    "orderId": "ORD-POS-555",
                    "posTxId": "POS_TX_ONLINE_001",
                    "amountCents": 4500,
                    "currency": "USD",
                },
                format="json",
            )
        self.assertEqual(cap_pp.status_code, status.HTTP_200_OK)
        self.assertEqual(cap_pp.data["captureId"], "CAP-POS-555")

