import json

from django.core.files.uploadedfile import SimpleUploadedFile
from django.forms.models import model_to_dict
from django.http import QueryDict
from django.test import SimpleTestCase

from apps.noyau.models import PieceJointe
from apps.noyau.views import BaseEntrepriseViewSet, PieceJointeViewSet


class NormalisationTeleversementPieceJointeTests(SimpleTestCase):
    def test_normalise_les_valeurs_multipart_sans_perdre_le_fichier(self):
        fichier = SimpleUploadedFile("recu.pdf", b"%PDF-1.4 test")
        payload = QueryDict("", mutable=True)
        payload["fileName"] = "recu.pdf"
        payload["fileType"] = "application/pdf"
        payload["sizeBytes"] = "13"
        payload["fiscalYear"] = "2026-2027"
        payload["uploadedBy"] = "Bénito Nelson"
        payload["file"] = fichier

        normalise = PieceJointeViewSet()._normaliser(payload)

        self.assertEqual(normalise["file_name"], "recu.pdf")
        self.assertEqual(normalise["file_type"], "application/pdf")
        self.assertEqual(normalise["size_bytes"], "13")
        self.assertEqual(normalise["fiscal_year"], "2026-2027")
        self.assertEqual(normalise["uploaded_by"], "Bénito Nelson")
        self.assertIs(normalise["file"], fichier)

    def test_journalisation_convertit_le_champ_fichier_en_chemin_json(self):
        piece = PieceJointe(file="pieces_jointes/recu.pdf")

        valeurs = BaseEntrepriseViewSet._valeurs_json_sures(model_to_dict(piece))

        self.assertEqual(valeurs["file"], "pieces_jointes/recu.pdf")
        json.dumps(valeurs)
