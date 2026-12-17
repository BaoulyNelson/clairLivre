from datetime import datetime
from types import SimpleNamespace

from django.test import SimpleTestCase

from .services_audit import calculer_empreinte_audit, verifier_chaine_audit


class VerificationChaineAuditTests(SimpleTestCase):
    def _journal(self, *, index, previous_hash, after_summary="Création"):
        journal = SimpleNamespace(
            id=f"event-{index}",
            chain_index=index,
            previous_hash=previous_hash,
            timestamp=datetime.fromisoformat("2026-12-17T10:00:00+00:00"),
            user_id="user-1",
            action="création",
            entity_type="RegleAutomatisation",
            entity_id=f"entity-{index}",
            entity_label=f"Événement {index}",
            after_summary=after_summary,
            before_values_json={},
            after_values_json={"status": "active"},
            ip_address="127.0.0.1",
            hash="",
        )
        journal.hash = calculer_empreinte_audit(
            chain_index=index,
            previous_hash=previous_hash,
            timestamp=journal.timestamp.isoformat(),
            user_id=journal.user_id,
            action=journal.action,
            entity_type=journal.entity_type,
            entity_id=journal.entity_id,
            entity_label=journal.entity_label,
            after_summary=journal.after_summary,
            before_values=journal.before_values_json,
            after_values=journal.after_values_json,
            ip_address=journal.ip_address,
        )
        return journal

    def test_verifies_a_valid_chain_in_chain_order(self):
        first = self._journal(index=0, previous_hash="GENESIS")
        second = self._journal(index=1, previous_hash=first.hash)

        report = verifier_chaine_audit([second, first])

        self.assertTrue(report["valid"])
        self.assertEqual(report["totalChecked"], 2)
        self.assertEqual(report["headHash"], second.hash)

    def test_detects_a_tampered_audit_payload(self):
        journal = self._journal(index=0, previous_hash="GENESIS")
        journal.after_summary = "Résumé altéré"

        report = verifier_chaine_audit([journal])

        self.assertFalse(report["valid"])
        self.assertEqual(report["brokenAtIndex"], 0)
        self.assertIn("Empreinte SHA-256 invalide", report["reason"])

    def test_detects_a_missing_chain_index(self):
        journal = self._journal(index=1, previous_hash="GENESIS")

        report = verifier_chaine_audit([journal])

        self.assertFalse(report["valid"])
        self.assertEqual(report["brokenAtIndex"], 0)
        self.assertIn("Index d'audit rompu", report["reason"])
