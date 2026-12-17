"""Permissions RBAC partagées pour toutes les API ClairLivre et rôles plateforme."""
import uuid
from rest_framework import exceptions, permissions

ROLES_ADMINISTRATION = {"Propriétaire", "Administrateur"}
ROLES_COMPTABILITE = {"Propriétaire", "Administrateur", "Comptable"}
ROLES_COMPTABILITE_ET_EXTERNE = {"Propriétaire", "Administrateur", "Comptable", "Comptable externe"}
ROLES_VENTES = {"Propriétaire", "Administrateur", "Comptable", "Gestionnaire de ventes", "Caissier"}
ROLES_VENTES_SUPERVISION = {"Propriétaire", "Administrateur", "Comptable", "Gestionnaire de ventes"}
ROLES_ACHATS = {"Propriétaire", "Administrateur", "Comptable", "Gestionnaire d'achats"}
ROLES_PAIE_RH = {"Propriétaire", "Administrateur", "Comptable"}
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

DROITS_PAR_ROLE_PLATEFORME: dict[str, set[str]] = {
    "support": {"overview", "companies_read", "tickets", "announcements", "gdpr_read", "exceptional_access"},
    "finance": {"overview", "companies_read", "payments_validate", "subscriptions_manage", "plans_read", "coupons"},
    "technique": {"overview", "companies_read", "health", "feature_flags", "sessions", "audit_read", "email_templates"},
}


def obtenir_role_plateforme_utilisateur(user) -> str:
    if not user or not getattr(user, "is_authenticated", False) or not getattr(user, "is_active", False):
        return ""
    if getattr(user, "is_superuser", False):
        return "superutilisateur"
    role = (getattr(user, "platform_role", "") or "").strip().lower()
    if role in DROITS_PAR_ROLE_PLATEFORME:
        return role
    return ""


def utilisateur_a_droit_plateforme(user, section: str) -> bool:
    if not user or not getattr(user, "is_authenticated", False) or not getattr(user, "is_active", False):
        return False
    if getattr(user, "is_superuser", False):
        return True
    role = (getattr(user, "platform_role", "") or "").strip().lower()
    droits = DROITS_PAR_ROLE_PLATEFORME.get(role)
    if not droits:
        return False
    return section in droits


def obtenir_entreprise_depuis_requete(request):
    """Extrait et valide l'entreprise active demandée via l'en-tête X-Company-Id ou ?entreprise= sans erreur 500 sur ID non-UUID."""
    if not request.user or not request.user.is_authenticated:
        return None

    entreprise_id_brut = (
        request.headers.get("X-Company-Id")
        or request.query_params.get("entreprise")
        or getattr(request.user, "last_active_company_id", None)
    )
    if not entreprise_id_brut:
        return None

    cle = str(entreprise_id_brut).strip()
    if not cle:
        return None

    membre = None
    try:
        uid = uuid.UUID(cle)
        membre = (
            request.user.appartenances.select_related("entreprise")
            .filter(entreprise_id=uid, is_active=True)
            .first()
        )
    except (ValueError, TypeError, AttributeError):
        from .models import EspaceSnapshot

        snap = EspaceSnapshot.objects.filter(id=1).first()
        companies = snap.payload.get("companies") if (snap and isinstance(snap.payload, dict)) else None
        comp_snap = companies.get(cle) if isinstance(companies, dict) else None
        nom_snap = (
            str((comp_snap.get("settings") or {}).get("name") or "").strip()
            if isinstance(comp_snap, dict)
            else ""
        )
        if nom_snap:
            membre = (
                request.user.appartenances.select_related("entreprise")
                .filter(entreprise__name__iexact=nom_snap, is_active=True)
                .first()
            )

    if membre:
        request.membre_entreprise = membre
        return membre.entreprise
    return None


class AbonnementExpireAPIException(exceptions.APIException):
    """Refuse l'accès métier dès l'échéance (J+0) ou en cas de suspension avec un code explicite."""

    status_code = 402
    default_code = "subscription_expired"
    default_detail = {
        "ok": False,
        "code": "subscription_expired",
        "detail": (
            "Votre abonnement est arrivé à échéance. Renouvelez votre forfait pour rétablir "
            "l'accès à votre dossier (toutes vos données sont conservées en sécurité)."
        ),
    }


class EstMembreEntreprise(permissions.BasePermission):
    """Vérifie que l'utilisateur connecté appartient activement à l'entreprise ciblée et que son abonnement est actif."""

    message = "Accès refusé : vous n'êtes pas membre actif de cette entreprise."

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        entreprise = obtenir_entreprise_depuis_requete(request)
        if entreprise is None:
            return False
        if getattr(entreprise, "is_deleted", False):
            return False
        if not getattr(view, "autoriser_si_abonnement_expire", False):
            autoriser_lecture_expiree = getattr(view, "autoriser_lecture_si_expire", False)
            if not (autoriser_lecture_expiree and request.method in permissions.SAFE_METHODS):
                from .services_abonnement import est_abonnement_entreprise_verrouille

                verrouille, abonnement = est_abonnement_entreprise_verrouille(entreprise)
                if verrouille:
                    echeance = None
                    if abonnement is not None:
                        dt = abonnement.current_period_end or abonnement.trial_end_at
                        echeance = dt.isoformat() if dt else None
                    est_attente = bool(abonnement and abonnement.status == "en_attente_paiement")
                    est_suspendu = bool(
                        getattr(entreprise, "is_suspended", False)
                        or (abonnement and abonnement.status == "suspendu")
                    )
                    code = (
                        "company_suspended"
                        if est_suspendu
                        else ("subscription_pending_payment" if est_attente else "subscription_expired")
                    )
                    detail_msg = (
                        "Ce dossier d'entreprise a été temporairement suspendu par l'administration de la plateforme."
                        if est_suspendu
                        else (
                            "Votre souscription est en attente de paiement. Finalisez le règlement "
                            "pour débloquer votre espace de travail (toutes vos données sont conservées)."
                            if est_attente
                            else "Votre abonnement est arrivé à échéance. Renouvelez votre forfait "
                            "pour rétablir l'accès à votre dossier (toutes vos données sont conservées)."
                        )
                    )
                    raise AbonnementExpireAPIException(
                        detail={
                            "ok": False,
                            "code": code,
                            "status": abonnement.status if abonnement else "expire",
                            "planCode": abonnement.plan_code if abonnement else "",
                            "expiredAt": echeance,
                            "detail": detail_msg,
                        }
                    )
        roles_autorises = getattr(view, "roles_autorises", ROLES_TOUS)
        if request.method in permissions.SAFE_METHODS:
            roles_lecture = getattr(view, "roles_lecture", roles_autorises | {"Lecture seule", "Comptable externe"})
            return request.membre_entreprise.role in roles_lecture
        return request.membre_entreprise.role in roles_autorises

    def has_object_permission(self, request, view, obj):
        entreprise = getattr(request, "membre_entreprise", None)
        if not entreprise:
            return False
        obj_entreprise_id = getattr(obj, "entreprise_id", None) or getattr(obj, "id", None)
        return str(obj_entreprise_id) == str(entreprise.entreprise_id)


class EstSuperutilisateurPlateforme(permissions.BasePermission):
    """Autorise exclusivement les superutilisateurs Django (createsuperuser / is_superuser=True)."""

    message = "Accès réservé au superutilisateur de la plateforme."

    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and getattr(request.user, "is_active", False)
            and getattr(request.user, "is_superuser", False)
        )


class EstStaffPlateforme(permissions.BasePermission):
    """Autorise les superutilisateurs et le staff plateforme (Support, Finance, Technique) selon la section requise."""

    message = "Accès réservé au personnel habilité de la plateforme."

    def has_permission(self, request, view):
        user = getattr(request, "user", None)
        if not user or not user.is_authenticated or not getattr(user, "is_active", False):
            return False
        if getattr(user, "is_superuser", False):
            return True
        section = getattr(view, "section_plateforme_requise", None)
        if request.method in permissions.SAFE_METHODS:
            section_lecture = getattr(view, "section_plateforme_lecture", section or "overview")
            return utilisateur_a_droit_plateforme(user, section_lecture)
        if not section:
            return False
        return utilisateur_a_droit_plateforme(user, section)
