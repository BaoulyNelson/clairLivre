from rest_framework import permissions
from apps.noyau.permissions import ROLES_COMPTABILITE, ROLES_COMPTABILITE_ET_EXTERNE, EstMembreEntreprise


class PeutEcrireComptabilite(EstMembreEntreprise):
    """Autorise la saisie et l'extourne comptable aux rôles comptables habilités."""

    roles_autorises = ROLES_COMPTABILITE
    roles_lecture = ROLES_COMPTABILITE_ET_EXTERNE | {"Propriétaire", "Administrateur", "Lecture seule"}

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        if request.method in permissions.SAFE_METHODS:
            return True
        return request.membre_entreprise.role in ROLES_COMPTABILITE_ET_EXTERNE
