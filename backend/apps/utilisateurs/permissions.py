from rest_framework import permissions
from apps.noyau.permissions import ROLES_ADMINISTRATION, EstMembreEntreprise


class PeutGererEquipe(EstMembreEntreprise):
    """Autorise la gestion des membres et invitations aux propriétaires et administrateurs."""

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        if request.method in permissions.SAFE_METHODS:
            return True
        return request.membre_entreprise.role in ROLES_ADMINISTRATION
