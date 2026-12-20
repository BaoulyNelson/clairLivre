"""Tests de l'OTP e-mail préalable à la création d'un compte d'entreprise."""
import hashlib
import re
from unittest.mock import patch

from django.core import mail
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.utilisateurs.models import DefiOtpInscriptionEmail, Utilisateur


@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    DEFAULT_FROM_EMAIL="noreply@clairlivre.test",
    REQUIRE_EMAIL_VERIFICATION=True,
    OTP_HMAC_SECRET="test-signup-otp-secret",
    AUTH_RATE_LIMIT_IP_15M=100,
    SIGNUP_EMAIL_OTP_RATE_LIMIT_EMAIL_15M=100,
)
class OtpInscriptionEmailTests(APITestCase):
    envoyer_url = "/api/v1/auth/email/envoyer-otp-inscription/"
    verifier_url = "/api/v1/auth/email/verifier-otp-inscription/"
    inscription_url = "/api/v1/auth/inscription/"

    def setUp(self):
        mail.outbox.clear()

    def demander_code(self, email="nouveau@example.test"):
        response = self.client.post(
            self.envoyer_url,
            {"email": email, "fullName": "Nouveau Compte", "language": "fr"},
            format="json",
        )
        return response

    def extraire_code(self):
        match = re.search(r"\b\d{6}\b", mail.outbox[0].body)
        self.assertIsNotNone(match)
        return match.group(0)

    def test_envoi_et_verification_creent_une_preuve_hachee(self):
        response = self.demander_code()

        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data["emailSent"])
        self.assertTrue(response.data["providerConfigured"])
        self.assertEqual(mail.outbox[0].to, ["nouveau@example.test"])

        defi = DefiOtpInscriptionEmail.objects.get(challenge_id=response.data["challengeId"])
        code = self.extraire_code()
        self.assertNotEqual(defi.code_hash, code)
        self.assertEqual(defi.email, "nouveau@example.test")

        wrong_code = "000000" if code != "000000" else "000001"
        mauvais = self.client.post(
            self.verifier_url,
            {
                "challengeId": response.data["challengeId"],
                "email": "nouveau@example.test",
                "code": wrong_code,
            },
            format="json",
        )
        self.assertEqual(mauvais.status_code, 400)
        defi.refresh_from_db()
        self.assertEqual(defi.attempts_count, 1)

        valide = self.client.post(
            self.verifier_url,
            {
                "challengeId": response.data["challengeId"],
                "email": "nouveau@example.test",
                "code": code,
            },
            format="json",
        )
        self.assertEqual(valide.status_code, 200, valide.data)
        preuve = valide.data["emailVerificationProof"]
        defi.refresh_from_db()
        self.assertEqual(defi.proof_hash, hashlib.sha256(preuve.encode("utf-8")).hexdigest())
        self.assertIsNotNone(defi.verified_at)

        reutilise = self.client.post(
            self.verifier_url,
            {
                "challengeId": response.data["challengeId"],
                "email": "nouveau@example.test",
                "code": code,
            },
            format="json",
        )
        self.assertEqual(reutilise.status_code, 400)

    def test_renvoi_respecte_le_delai_et_reutilise_le_defi_actif(self):
        premier = self.demander_code()
        second = self.demander_code()

        self.assertEqual(premier.status_code, 200, premier.data)
        self.assertEqual(second.status_code, 429, second.data)
        self.assertEqual(second.data["challengeId"], premier.data["challengeId"])
        self.assertEqual(len(mail.outbox), 1)

    def test_inscription_refuse_une_adresse_non_verifiee_sans_creer_de_compte(self):
        response = self.client.post(
            self.inscription_url,
            {
                "full_name": "Compte Sans Vérification",
                "email": "sans-preuve@example.test",
                "password": "SecurePassword!2026",
                "company_name": "Société Sans Preuve",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(response.data["code"], "EMAIL_VERIFICATION_REQUIRED")
        self.assertFalse(Utilisateur.objects.filter(email="sans-preuve@example.test").exists())

    def test_preuve_otp_permet_inscription_et_est_consomme_une_fois(self):
        envoi = self.demander_code("inscription@example.test")
        self.assertEqual(envoi.status_code, 200, envoi.data)
        code = self.extraire_code()
        verification = self.client.post(
            self.verifier_url,
            {
                "challengeId": envoi.data["challengeId"],
                "email": "inscription@example.test",
                "code": code,
            },
            format="json",
        )
        self.assertEqual(verification.status_code, 200, verification.data)

        inscription = self.client.post(
            self.inscription_url,
            {
                "full_name": "Nouveau Propriétaire",
                "email": "inscription@example.test",
                "email_verification_proof": verification.data["emailVerificationProof"],
                "email_verification_challenge_id": envoi.data["challengeId"],
                "password": "SecurePassword!2026",
                "company_name": "Entreprise Vérifiée",
                "country": "Haïti",
                "company_country_code": "HT",
                "country_pack_code": "HT",
                "city": "Port-au-Prince",
                "primary_currency": "HTG",
                "plan_tier": "gratuit_limite",
                "plan_code": "gratuit_limite",
                "modality": "gratuit",
                "billing_cycle": "aucun",
                "idempotency_key": "signup-email-otp-test",
            },
            format="json",
        )

        self.assertEqual(inscription.status_code, 201, inscription.data)
        utilisateur = Utilisateur.objects.get(email="inscription@example.test")
        self.assertTrue(utilisateur.email_verified)
        defi = DefiOtpInscriptionEmail.objects.get(challenge_id=envoi.data["challengeId"])
        self.assertIsNotNone(defi.proof_used_at)
        self.assertEqual(len(mail.outbox), 1)

    @patch(
        "apps.utilisateurs.services_inscription_email.send_mail",
        side_effect=OSError("SMTP unavailable"),
    )
    def test_echec_smtp_invalide_le_code_et_retourne_une_erreur(self, mock_send_mail):
        response = self.demander_code("smtp-error@example.test")

        self.assertEqual(response.status_code, 502)
        self.assertIn("Impossible d'envoyer", response.data["error"])
        mock_send_mail.assert_called_once()
        defi = DefiOtpInscriptionEmail.objects.get(email="smtp-error@example.test")
        self.assertIsNotNone(defi.invalidated_at)
