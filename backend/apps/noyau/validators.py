"""Validateurs partagés d'isolation multi-entreprises et d'intégrité métier."""
import uuid
from decimal import Decimal, ROUND_HALF_UP
from rest_framework import serializers


def obtenir_entreprise_contexte(serializer: serializers.BaseSerializer):
    """Récupère l'entreprise active depuis le contexte DRF du serializer."""
    entreprise = serializer.context.get("entreprise")
    if entreprise is not None:
        return entreprise
    request = serializer.context.get("request")
    membre = getattr(request, "membre_entreprise", None) if request is not None else None
    if membre is not None and getattr(membre, "entreprise", None) is not None:
        return membre.entreprise
    raise serializers.ValidationError("Contexte d'entreprise active manquant.")


def obtenir_membre_contexte(serializer: serializers.BaseSerializer):
    """Récupère le MembreEntreprise actif depuis la requête DRF, si présent."""
    request = serializer.context.get("request")
    return getattr(request, "membre_entreprise", None) if request is not None else None


def valider_appartenance_entreprise(obj, entreprise, nom_champ: str, libelle: str | None = None):
    """Vérifie qu'un objet ForeignKey appartient strictement à l'entreprise active."""
    if obj is None:
        return None
    obj_entreprise_id = getattr(obj, "entreprise_id", None)
    if str(obj_entreprise_id) != str(entreprise.id):
        raise serializers.ValidationError(
            {nom_champ: f"{libelle or nom_champ} n'appartient pas à l'entreprise active."}
        )
    return obj


def valider_uuid_appartenance(
    model_cls,
    uuid_val,
    entreprise,
    nom_champ: str,
    libelle: str | None = None,
    champ_entreprise: str = "entreprise",
):
    """Vérifie qu'un UUID référence un enregistrement de l'entreprise active."""
    if uuid_val in (None, ""):
        return None
    try:
        uid = uuid.UUID(str(uuid_val))
    except (ValueError, TypeError) as exc:
        raise serializers.ValidationError({nom_champ: f"Identifiant UUID invalide pour {libelle or nom_champ}."}) from exc

    filtres = {"id": uid, champ_entreprise: entreprise}
    objet = model_cls.objects.filter(**filtres).first()
    if objet is None:
        raise serializers.ValidationError(
            {nom_champ: f"{libelle or nom_champ} introuvable dans l'entreprise active."}
        )
    return objet


def valider_char_uuid_si_present(model_cls, val: str | None, entreprise, nom_champ: str, libelle: str | None = None):
    """Pour les CharField pouvant contenir soit un code métier soit un UUID : valide l'UUID dans le tenant si UUID."""
    brut = (val or "").strip()
    if not brut:
        return None
    try:
        uid = uuid.UUID(brut)
    except (ValueError, TypeError):
        return None
    objet = model_cls.objects.filter(id=uid, entreprise=entreprise).first()
    if objet is None:
        raise serializers.ValidationError(
            {nom_champ: f"{libelle or nom_champ} introuvable dans l'entreprise active."}
        )
    return objet


def convertir_centimes_base_decimal(centimes: int, taux_change) -> int:
    """Convertit un montant entier en devise étrangère vers la devise de base sans float."""
    taux = Decimal(str(taux_change or "1"))
    if taux <= 0:
        raise serializers.ValidationError({"exchange_rate": "Le taux de change doit être strictement positif."})
    return int((Decimal(centimes) * taux).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
