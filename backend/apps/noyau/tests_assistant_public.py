from unittest.mock import patch

from rest_framework.test import APITestCase

from apps.utilisateurs.services_otp import ErreurLimiteDebit


class AssistantPlateformePubliqueTests(APITestCase):
    @patch("apps.noyau.views_assistant.assurer_entreprises_utilisateur_dans_snapshot")
    @patch("apps.noyau.views_assistant._appeler_gemini_rest", return_value="Réponse publique")
    @patch("apps.noyau.views_assistant.obtenir_modele_gemini_runtime", return_value="gemini-test")
    @patch("apps.noyau.views_assistant.obtenir_clef_gemini_runtime", return_value="test-key")
    @patch("apps.noyau.views_assistant.enregistrer_evenement_limite")
    @patch("apps.noyau.views_assistant.verifier_limite")
    def test_visiteur_anonyme_recoit_une_reponse_sans_contexte_entreprise(
        self,
        _verifier_limite,
        _enregistrer_evenement,
        _cle_gemini,
        _modele_gemini,
        appeler_gemini,
        assurer_snapshot,
    ):
        response = self.client.post(
            "/api/v1/assistant/plateforme/",
            {
                "question": "Comment créer mon espace ?",
                "history": [],
                "language": "fr",
                "companyId": "entreprise-privee",
            },
            format="json",
            HTTP_X_COMPANY_ID="entreprise-privee",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, {"ok": True, "answer": "Réponse publique"})
        self.assertEqual(appeler_gemini.call_args.kwargs["question"], "Comment créer mon espace ?")
        self.assertNotIn("entreprise-privee", appeler_gemini.call_args.kwargs["system_instruction"])
        assurer_snapshot.assert_not_called()

    @patch("apps.noyau.views_assistant._appeler_gemini_rest")
    def test_question_vide_ou_trop_longue_est_refusee(self, appeler_gemini):
        response_vide = self.client.post(
            "/api/v1/assistant/plateforme/",
            {"question": "   "},
            format="json",
        )
        response_trop_longue = self.client.post(
            "/api/v1/assistant/plateforme/",
            {"question": "x" * 1201},
            format="json",
        )

        self.assertEqual(response_vide.status_code, 400)
        self.assertEqual(response_trop_longue.status_code, 400)
        appeler_gemini.assert_not_called()

    @patch(
        "apps.noyau.views_assistant.verifier_limite",
        side_effect=ErreurLimiteDebit("Trop de tentatives.", retry_after_seconds=120),
    )
    @patch("apps.noyau.views_assistant._appeler_gemini_rest")
    def test_limitation_debit_retourne_retry_after(self, appeler_gemini, _verifier_limite):
        response = self.client.post(
            "/api/v1/assistant/plateforme/",
            {"question": "Comment fonctionne ClairLivre ?"},
            format="json",
        )

        self.assertEqual(response.status_code, 429)
        self.assertEqual(response["Retry-After"], "120")
        appeler_gemini.assert_not_called()
