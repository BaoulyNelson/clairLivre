from unittest.mock import patch

from django.test import override_settings
from rest_framework.test import APITestCase

from apps.utilisateurs.models import Utilisateur


@override_settings(GOOGLE_CLIENT_ID="google-client-id")
class GoogleProfilePictureTests(APITestCase):
    @patch("apps.utilisateurs.views.google_id_token.verify_oauth2_token")
    def test_google_photo_is_saved_and_returned_for_login_and_session(self, mock_verify):
        picture_url = "https://lh3.googleusercontent.com/a/google-profile"
        user = Utilisateur.objects.create_user(
            email="google.picture@audit.test",
            password=None,
            full_name="Google Picture",
        )
        mock_verify.return_value = {
            "aud": "google-client-id",
            "email": user.email,
            "email_verified": True,
            "name": user.full_name,
            "picture": picture_url,
            "sub": "google-picture-sub",
        }

        response = self.client.post(
            "/api/v1/auth/google/",
            {"id_token": "verified-google-id-token", "flow": "login"},
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        user.refresh_from_db()
        self.assertEqual(user.google_picture_url, picture_url)
        self.assertEqual(response.data["currentUserGooglePictureUrl"], picture_url)
        self.assertEqual(response.data["utilisateur"]["google_picture_url"], picture_url)

        self.client.force_authenticate(user=user)
        session_response = self.client.get("/api/v1/noyau/espace/")

        self.assertEqual(session_response.status_code, 200)
        self.assertEqual(session_response.data["currentUserGooglePictureUrl"], picture_url)

    @patch("apps.utilisateurs.views.google_id_token.verify_oauth2_token")
    def test_rejects_google_picture_urls_outside_googleusercontent(self, mock_verify):
        user = Utilisateur.objects.create_user(
            email="google.picture.invalid@audit.test",
            password=None,
            full_name="Google Picture Invalid",
        )
        mock_verify.return_value = {
            "aud": "google-client-id",
            "email": user.email,
            "email_verified": True,
            "name": user.full_name,
            "picture": "https://attacker.example/avatar.png",
            "sub": "google-picture-invalid-sub",
        }

        response = self.client.post(
            "/api/v1/auth/google/",
            {"id_token": "verified-google-id-token", "flow": "login"},
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        user.refresh_from_db()
        self.assertEqual(user.google_picture_url, "")
        self.assertEqual(response.data["currentUserGooglePictureUrl"], "")
