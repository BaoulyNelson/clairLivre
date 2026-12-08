from apps.noyau.permissions import ROLES_PAIE_RH, ROLES_VENTES, EstMembreEntreprise


class PeutGererPaieRH(EstMembreEntreprise):
    """Réserve les dossiers employés et la paie aux administrateurs et comptables."""

    roles_autorises = ROLES_PAIE_RH


class PeutGererTempsEtProjets(EstMembreEntreprise):
    """Autorise les employés à saisir leurs heures/congés et les managers à piloter/facturer les projets."""

    roles_autorises = ROLES_PAIE_RH | ROLES_VENTES | {"Employé"}
