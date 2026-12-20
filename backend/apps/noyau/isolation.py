"""Mixin et classes de base obligatoires garantissant l'isolation multi-tenant."""
from rest_framework import exceptions, viewsets

from .permissions import EstMembreEntreprise, obtenir_entreprise_depuis_requete


class MixinIsolationEntreprise:
    """Filtre systématiquement les requêtes et créations sur le tenant actif (fail-closed).

    À utiliser sur tout ViewSet ou GenericAPIView adossé à un modèle rattaché à
    une entreprise. Par défaut, le filtrage s'applique sur le champ ``entreprise`` ;
    pour une relation indirecte (ex. ``ecriture__entreprise``), définissez
    ``champ_entreprise`` et surchargez ``perform_create()``.
    """

    permission_classes = [EstMembreEntreprise]
    champ_entreprise: str = "entreprise"

    def _verifier_permission_isolation(self) -> None:
        """Empêche un affaiblissement silencieux de permission_classes dans une sous-classe."""
        perms = getattr(self, "permission_classes", ()) or ()
        if not any(
            isinstance(cls, type) and issubclass(cls, EstMembreEntreprise)
            for cls in perms
        ):
            raise exceptions.PermissionDenied(
                "Configuration de vue invalide : une permission héritant de "
                "EstMembreEntreprise est obligatoire."
            )

    def obtenir_entreprise_active(self):
        """Retourne l'entreprise active vérifiée ou lève PermissionDenied (fail-closed)."""
        if getattr(self, "swagger_fake_view", False):
            return None
        request = getattr(self, "request", None)
        if request is None:
            raise exceptions.PermissionDenied(
                "Contexte de requête manquant pour l'isolation multi-tenant."
            )

        membre = getattr(request, "membre_entreprise", None)
        if membre is not None and getattr(membre, "entreprise", None) is not None:
            return membre.entreprise

        entreprise = obtenir_entreprise_depuis_requete(request)
        if entreprise is None:
            raise exceptions.PermissionDenied(
                "Accès refusé : aucune entreprise active autorisée pour cet utilisateur."
            )
        return entreprise

    def get_queryset(self):
        queryset = super().get_queryset()
        if getattr(self, "swagger_fake_view", False):
            return queryset.none()
        self._verifier_permission_isolation()
        entreprise = self.obtenir_entreprise_active()
        return queryset.filter(**{self.champ_entreprise: entreprise})

    def perform_create(self, serializer):
        self._verifier_permission_isolation()
        entreprise = self.obtenir_entreprise_active()
        if "__" in self.champ_entreprise:
            raise exceptions.APIException(
                "Surchargez perform_create() lorsque champ_entreprise référence une relation indirecte."
            )
        serializer.save(**{self.champ_entreprise: entreprise})


class BaseEntrepriseReadOnlyViewSet(MixinIsolationEntreprise, viewsets.ReadOnlyModelViewSet):
    """ViewSet de lecture seule strictement isolé par entreprise active."""


class BaseEntrepriseModelViewSet(MixinIsolationEntreprise, viewsets.ModelViewSet):
    """ViewSet CRUD complet strictement isolé par entreprise active."""
