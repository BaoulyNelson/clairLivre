"""Permissions RBAC du module ventes et gestion du catalogue / codes-barres."""
from rest_framework import permissions

from apps.noyau.permissions import ROLES_TOUS, ROLES_VENTES, EstMembreEntreprise

ROLES_GESTION_PRODUITS = {
    "Propriétaire",
    "Administrateur",
    "Comptable",
    "Gestionnaire de ventes",
}

ROLES_LECTURE_PRODUITS = ROLES_TOUS


class PeutGererVentes(EstMembreEntreprise):
    """Autorise la création et la facturation ventes aux profils commerciaux, caissiers et comptables."""

    roles_autorises = ROLES_VENTES


class PeutGererProduits(EstMembreEntreprise):
    """Autorise la lecture/recherche produits à tous les membres actifs (dont Caissier/Employé),
    mais réserve la création, modification, génération et import de codes-barres aux rôles habilités."""

    message = "Accès refusé : votre rôle ne permet pas de modifier les produits ni de générer des codes-barres."

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        role = getattr(getattr(request, "membre_entreprise", None), "role", None)
        if request.method in permissions.SAFE_METHODS:
            return role in ROLES_LECTURE_PRODUITS
        return role in ROLES_GESTION_PRODUITS
