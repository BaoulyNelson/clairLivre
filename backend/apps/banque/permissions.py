from apps.noyau.permissions import ROLES_COMPTABILITE, EstMembreEntreprise


class PeutGererBanque(EstMembreEntreprise):
    """Autorise la gestion bancaire, l'imputation et le rapprochement aux profils comptables."""

    roles_autorises = ROLES_COMPTABILITE
