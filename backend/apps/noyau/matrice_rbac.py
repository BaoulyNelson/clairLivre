"""Matrice RBAC canonique rôle × action (module pur sans dépendance Django/DRF)."""

ROLES_ADMINISTRATION = {"Propriétaire", "Administrateur"}
ROLES_COMPTABILITE = {"Propriétaire", "Administrateur", "Comptable"}
ROLES_COMPTABILITE_ET_EXTERNE = {"Propriétaire", "Administrateur", "Comptable", "Comptable externe"}
ROLES_VENTES = {"Propriétaire", "Administrateur", "Comptable", "Gestionnaire de ventes", "Caissier"}
ROLES_ACHATS = {"Propriétaire", "Administrateur", "Comptable", "Gestionnaire d'achats"}
ROLES_PAIE_RH = {"Propriétaire", "Administrateur", "Comptable"}
ROLES_LECTURE_SEULE = {"Lecture seule", "Comptable externe"}
ROLES_TOUS = {
    "Propriétaire",
    "Administrateur",
    "Comptable",
    "Gestionnaire de ventes",
    "Gestionnaire d'achats",
    "Caissier",
    "Employé",
    "Lecture seule",
    "Comptable externe",
}
ROLES_ECRITURE_TOUS = ROLES_TOUS - {"Lecture seule", "Comptable externe", "Employé"}


def calculer_permissions_role(role: str, is_superuser: bool = False) -> dict[str, bool]:
    """Retourne la matrice canonique rôle × action utilisée côté serveur et par l'UI."""
    role_eff = "Propriétaire" if is_superuser else (role or "Lecture seule")

    est_admin = role_eff in ROLES_ADMINISTRATION
    est_compta = role_eff in ROLES_COMPTABILITE
    est_compta_ou_ext = role_eff in ROLES_COMPTABILITE_ET_EXTERNE

    return {
        "peutGererParametres": est_admin,
        "peutGererUtilisateurs": est_admin,
        "peutReinitialiserEspace": is_superuser or est_admin,
        "peutGererAbonnement": est_admin,
        "peutGererAutomatisation": est_admin,
        "peutEcrireVentes": role_eff in ROLES_VENTES,
        "peutEcrireAchats": role_eff in ROLES_ACHATS,
        "peutApprouverAchats": est_compta,
        "peutEcrireComptabilite": est_compta,
        "peutRegulariserComptabilite": est_compta_ou_ext,
        "peutVerrouillerPeriodes": est_compta_ou_ext,
        "peutEcrireBanque": role_eff in (ROLES_COMPTABILITE | {"Caissier"}),
        "peutEcrireTaxes": est_compta,
        "peutEcrireDevises": est_compta,
        "peutEcrirePaie": role_eff in ROLES_PAIE_RH,
        "peutSoumettreNotesFraisOuTemps": role_eff not in {"Lecture seule", "Comptable externe"},
        "peutGererDocuments": role_eff not in {"Lecture seule", "Comptable externe"},
        "peutPlanifierRapports": role_eff
        in (ROLES_COMPTABILITE_ET_EXTERNE | {"Gestionnaire de ventes", "Gestionnaire d'achats"}),
        "peutInviterCabinet": est_admin or role_eff == "Comptable",
        "estLectureSeule": role_eff == "Lecture seule",
    }
