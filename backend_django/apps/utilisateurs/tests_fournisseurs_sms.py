import io
import json
import urllib.error
from unittest.mock import patch

from django.test import SimpleTestCase

from apps.utilisateurs.fournisseurs_sms import ErreurFournisseurSMS, FournisseurTwilio


class FournisseurTwilioTests(SimpleTestCase):
    def test_journalise_le_code_twilio_sans_numero_ni_secret(self):
        account_sid = "AC_PRIVATE_ACCOUNT"
        auth_token = "PRIVATE_AUTH_TOKEN"
        phone_number = "+50937001234"
        body = json.dumps(
            {
                "code": 20003,
                "message": f"Sensitive diagnostic mentioning {auth_token} and {phone_number}",
            }
        ).encode("utf-8")
        http_error = urllib.error.HTTPError(
            "https://api.twilio.com/private",
            401,
            "Unauthorized",
            None,
            io.BytesIO(body),
        )
        fournisseur = FournisseurTwilio(account_sid, auth_token, "+15005550006")

        with self.assertLogs("clairlivre.sms", level="WARNING") as logs:
            with patch(
                "apps.utilisateurs.fournisseurs_sms.urllib.request.urlopen",
                side_effect=http_error,
            ):
                with self.assertRaises(ErreurFournisseurSMS) as raised:
                    fournisseur.envoyer_sms(phone_number, "Code de vérification")

        journal = "\n".join(logs.output)
        self.assertIn("HTTP 401", journal)
        self.assertIn("20003", journal)
        self.assertNotIn(account_sid, journal)
        self.assertNotIn(auth_token, journal)
        self.assertNotIn(phone_number, journal)
        self.assertNotIn("Sensitive diagnostic", journal)
        self.assertNotIn(auth_token, str(raised.exception))
