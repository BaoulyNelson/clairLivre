"""Calcul et vérification de la chaîne d'audit persistée en base."""

import hashlib
import json
from collections.abc import Iterable
from typing import Any


def calculer_empreinte_audit(
    *,
    chain_index: int,
    previous_hash: str,
    timestamp: str,
    user_id: str,
    action: str,
    entity_type: str,
    entity_id: str,
    entity_label: str,
    after_summary: str,
    before_values: Any,
    after_values: Any,
    ip_address: str,
) -> str:
    charge = json.dumps(
        {
            "chain_index": chain_index,
            "previous_hash": previous_hash,
            "timestamp": timestamp,
            "user_id": user_id,
            "action": action,
            "entity_type": entity_type,
            "entity_id": entity_id,
            "entity_label": entity_label,
            "after_summary": after_summary,
            "before_values": before_values,
            "after_values": after_values,
            "ip_address": ip_address,
        },
        sort_keys=True,
        ensure_ascii=False,
    )
    return hashlib.sha256(charge.encode("utf-8")).hexdigest()


def verifier_chaine_audit(journaux: Iterable[Any]) -> dict[str, Any]:
    ordonnes = sorted(journaux, key=lambda journal: (journal.chain_index, str(journal.id)))
    empreinte_precedente = "GENESIS"

    for index_attendu, journal in enumerate(ordonnes):
        if journal.chain_index != index_attendu:
            return {
                "valid": False,
                "totalChecked": index_attendu + 1,
                "brokenAtIndex": index_attendu,
                "brokenItemId": str(journal.id),
                "brokenItemLabel": journal.entity_label,
                "reason": f"Index d'audit rompu : attendu {index_attendu}, trouvé {journal.chain_index}.",
                "headHash": empreinte_precedente,
            }
        if journal.previous_hash != empreinte_precedente:
            return {
                "valid": False,
                "totalChecked": index_attendu + 1,
                "brokenAtIndex": index_attendu,
                "brokenItemId": str(journal.id),
                "brokenItemLabel": journal.entity_label,
                "reason": f"Chaînage d'audit précédent rompu sur {journal.entity_label}.",
                "headHash": empreinte_precedente,
            }

        empreinte_attendue = calculer_empreinte_audit(
            chain_index=index_attendu,
            previous_hash=empreinte_precedente,
            timestamp=journal.timestamp.isoformat(),
            user_id=journal.user_id,
            action=journal.action,
            entity_type=journal.entity_type,
            entity_id=journal.entity_id,
            entity_label=journal.entity_label,
            after_summary=journal.after_summary,
            before_values=journal.before_values_json,
            after_values=journal.after_values_json,
            ip_address=str(journal.ip_address or ""),
        )
        if journal.hash != empreinte_attendue:
            return {
                "valid": False,
                "totalChecked": index_attendu + 1,
                "brokenAtIndex": index_attendu,
                "brokenItemId": str(journal.id),
                "brokenItemLabel": journal.entity_label,
                "reason": f"Empreinte SHA-256 invalide dans la piste d'audit ({journal.entity_label}).",
                "headHash": empreinte_precedente,
            }
        empreinte_precedente = journal.hash

    return {
        "valid": True,
        "totalChecked": len(ordonnes),
        "headHash": empreinte_precedente,
    }
