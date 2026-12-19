from urllib.parse import parse_qs, urlparse
from unittest.mock import patch

from django.contrib.sessions.models import Session
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.noyau.models import PlateformeConfig
from apps.utilisateurs.models import Utilisateur


@override_settings(
    GOOGLE_CLIENT_ID="google-client-id",
    GOOGLE_CLIENT_SECRET="google-client-secret",
    GOOGLE_OAUTH_REDIRECT_URI="https://www.clairlivre.test/api/v1/auth/google/callback/",
    PUBLIC_APP_URL="https://www.clairlivre.test",
    JWT_COOKIE_SECURE=False,
    JWT_COOKIE_SAMESITE="Lax",
)
class GoogleOAuthRedirectTests(APITestCase):
    def test_login_google_redirige_vers_google_avec_state_signe(self):
        response = self.client.get("/api/v1/auth/google/login/", {"flow": "login"})

        self.assertEqual(response.status_code, 302)
        location = response["Location"]
        self.assertTrue(location.startswith("https://accounts.google.com/o/oauth2/v2/auth?"))
        query = parse_qs(urlparse(location).query)
        self.assertEqual(query["client_id"], ["google-client-id"])
        self.assertEqual(
            query["redirect_uri"],
            ["https://www.clairlivre.test/api/v1/auth/google/callback/"],
        )
        self.assertEqual(query["prompt"], ["select_account"])
        self.assertEqual(query["scope"], ["openid email profile"])
        self.assertTrue(query["state"][0])

    @patch("apps.utilisateurs.views.google_id_token.verify_oauth2_token")
    @patch("apps.utilisateurs.views.http_requests.post")
    def test_callback_google_echange_code_ouvre_session_et_redirige(
        self,
        mock_post,
        mock_verify,
    ):
        PlateformeConfig.objects.create(id=1, allow_public_signup=True)
        login_response = self.client.get("/api/v1/auth/google/login/", {"flow": "login"})
        state = parse_qs(urlparse(login_response["Location"]).query)["state"][0]

        mock_post.return_value.status_code = 200
        mock_post.return_value.json.return_value = {"id_token": "google-id-token"}
        mock_verify.return_value = {
            "aud": "google-client-id",
            "email_verified": True,
            "sub": "google-sub-123",
            "email": "google.user@example.test",
            "name": "Google User",
        }

        response = self.client.get(
            "/api/v1/auth/google/callback/",
            {"code": "authorization-code", "state": state},
        )

        self.assertEqual(response.status_code, 302)
        self.assertEqual(response["Location"], "https://www.clairlivre.test/#/creer-entreprise")
        self.assertIn("cl_access", response.cookies)
        self.assertTrue(
            Utilisateur.objects.filter(email="google.user@example.test").exists()
        )
        token_data = mock_post.call_args.kwargs["data"]
        self.assertEqual(token_data["code"], "authorization-code")
        self.assertEqual(token_data["client_secret"], "google-client-secret")
        self.assertEqual(
            token_data["redirect_uri"],
            "https://www.clairlivre.test/api/v1/auth/google/callback/",
        )

    @patch("apps.utilisateurs.views.google_id_token.verify_oauth2_token")
    @patch("apps.utilisateurs.views.http_requests.post")
    def test_callback_google_recupere_un_cookie_de_session_absent_de_la_base(
        self,
        mock_post,
        mock_verify,
    ):
        PlateformeConfig.objects.create(id=1, allow_public_signup=True)
        login_response = self.client.get("/api/v1/auth/google/login/", {"flow": "login"})
        state = parse_qs(urlparse(login_response["Location"]).query)["state"][0]

        mock_post.return_value.status_code = 200
        mock_post.return_value.json.return_value = {"id_token": "google-id-token"}
        mock_verify.return_value = {
            "aud": "google-client-id",
            "email_verified": True,
            "sub": "google-sub-stale-session",
            "email": "google.stale.session@example.test",
            "name": "Google User",
        }
        self.client.cookies["sessionid"] = "session-key-deleted-with-database"

        response = self.client.get(
            "/api/v1/auth/google/callback/",
            {"code": "authorization-code", "state": state},
        )

        self.assertEqual(response.status_code, 302)
        self.assertEqual(
            response["Location"],
            "https://www.clairlivre.test/#/creer-entreprise",
        )
        self.assertNotEqual(
            response.cookies["sessionid"].value,
            "session-key-deleted-with-database",
        )
        self.assertTrue(
            Session.objects.filter(
                session_key=response.cookies["sessionid"].value
            ).exists()
        )

    @patch("apps.utilisateurs.views.http_requests.post")
    def test_callback_google_journalise_le_motif_sans_le_code_oauth(self, mock_post):
        login_response = self.client.get("/api/v1/auth/google/login/", {"flow": "login"})
        state = parse_qs(urlparse(login_response["Location"]).query)["state"][0]
        mock_post.return_value.status_code = 400
        mock_post.return_value.json.return_value = {"error": "invalid_grant"}

        with self.assertLogs("clairlivre.auth", level="WARNING") as logs:
            response = self.client.get(
                "/api/v1/auth/google/callback/",
                {"code": "authorization-code-secret", "state": state},
            )

        self.assertEqual(response.status_code, 302)
        self.assertIn("invalid_grant", logs.output[0])
        self.assertNotIn("authorization-code-secret", logs.output[0])
