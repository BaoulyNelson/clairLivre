import io
import urllib.error
from unittest.mock import patch

from django.test import override_settings
from rest_framework.test import APITestCase, APIClient

from apps.noyau.models import Entreprise
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


@override_settings(GEMINI_API_KEY="runtime-key")
class GeminiRuntimeAssistantTests(APITestCase):
    def setUp(self):
        self.entreprise = Entreprise.objects.create(name="Gemini Runtime", primary_currency="USD")
        self.owner = Utilisateur.objects.create_user(
            email="gemini.runtime@audit.test",
            password="GeminiRuntime!2026",
            full_name="Gemini Runtime",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.owner)
        self.client.credentials(HTTP_X_COMPANY_ID=str(self.entreprise.id))

    @patch("apps.noyau.views_assistant._appeler_gemini_rest", return_value="Réponse Gemini test")
    def test_assistant_uses_runtime_configuration_and_returns_answer(self, mock_call):
        response = self.client.post(
            "/api/v1/assistant/question/",
            {"question": "Quel est l’état comptable ?", "history": []},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data["ok"])
        self.assertEqual(response.data["answer"], "Réponse Gemini test")
        self.assertTrue(mock_call.called)

    @patch("apps.noyau.views_assistant._appeler_gemini_rest", return_value="Repons an kreyòl")
    def test_assistant_uses_current_interface_language(self, mock_call):
        self.owner.preferred_language = "fr"
        self.owner.save(update_fields=["preferred_language"])
        response = self.client.post(
            "/api/v1/assistant/question/",
            {
                "question": "Ou pa pale kreyòl?",
                "history": [],
                "language": "ht",
            },
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["answer"], "Repons an kreyòl")
        self.assertIn("kreyòl ayisyen", mock_call.call_args.kwargs["system_instruction"])

    def test_upstream_unavailable_error_explains_temporary_gemini_failure(self):
        upstream_error = urllib.error.HTTPError(
            "https://generativelanguage.googleapis.com/",
            503,
            "Service Unavailable",
            None,
            io.BytesIO(
                b'{"error":{"status":"UNAVAILABLE","message":"This model is currently experiencing high demand."}}'
            ),
        )
        with (
            patch("apps.noyau.views_assistant._appeler_gemini_rest", side_effect=upstream_error),
            patch("apps.noyau.views_assistant.time.sleep"),
        ):
            response = self.client.post(
                "/api/v1/assistant/question/",
                {"question": "Quels clients me doivent le plus ?", "history": []},
                format="json",
            )

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.data["code"], "GEMINI_TEMPORARILY_UNAVAILABLE")
        self.assertIn("temporairement saturé", response.data["error"])
        self.assertEqual(response["Retry-After"], "60")
