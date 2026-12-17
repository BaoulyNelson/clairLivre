from apps.noyau.permissions import ROLES_ACHATS, ROLES_COMPTABILITE, EstMembreEntreprise


class PeutGererAchats(EstMembreEntreprise):
    """Autorise la gestion des achats et fournisseurs aux profils achats et comptables."""

    roles_autorises = ROLES_ACHATS


class PeutSoumettreNoteFrais(EstMembreEntreprise):
    """Autorise les employés à soumettre des notes de frais et les managers/comptables à les valider."""

    roles_autorises = ROLES_ACHATS | ROLES_COMPTABILITE | {"Employé"}
