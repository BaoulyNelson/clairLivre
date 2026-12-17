"""Vues et utilitaires serveur pour les notifications (état lu/non lu + alertes paiements filtrées par rôle)."""
import re
import uuid
from django.db import DatabaseError
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import NotificationLue, PaiementAbonnement
from .permissions import ROLES_ADMINISTRATION, obtenir_entreprise_depuis_requete

REGEX_CLE_NOTIFICATION = re.compile(r"^[a-z0-9:_-]{2,120}$")
MAX_CLES_PAR_REQUETE = 50
MAX_CLES_PAR_UTILISATEUR = 200


def normaliser_cles_notifications(cles_brutes) -> list[str]:
    """Valide, normalise en minuscules et déduplique les clés de notification."""
    if not isinstance(cles_brutes, list):
        return []
    resultat: list[str] = []
    vues: set[str] = set()
    for brut in cles_brutes:
        if not isinstance(brut, str):
            continue
        cle = brut.strip().lower()
        if not REGEX_CLE_NOTIFICATION.match(cle):
            continue
        if cle in vues:
            continue
        vues.add(cle)
        resultat.append(cle)
        if len(resultat) >= MAX_CLES_PAR_REQUETE:
            break
    return resultat


def charger_cles_notifications_lues(utilisateur) -> list[str]:
    """Retourne les clés de notifications marquées comme lues pour l'utilisateur authentifié."""
    if not utilisateur or not getattr(utilisateur, "is_authenticated", False):
        return []
    try:
        return list(
            NotificationLue.objects.filter(utilisateur=utilisateur)
            .order_by("-read_at")
            .values_list("notification_key", flat=True)[:MAX_CLES_PAR_UTILISATEUR]
        )
    except DatabaseError:
        return []


def calculer_alertes_paiements_en_attente(
    utilisateur,
    *,
    entreprise_id=None,
    role_courant: str | None = None,
) -> dict:
    """Calcule les compteurs de paiements d'abonnement en attente selon le rôle strict de l'appelant."""
    alertes = {
        "companyPendingCount": 0,
        "companyVerificationCount": 0,
        "platformPendingCount": 0,
        "platformVerificationCount": 0,
    }
    if not utilisateur or not getattr(utilisateur, "is_authenticated", False):
        return alertes

    try:
        if entreprise_id and role_courant in ROLES_ADMINISTRATION:
            uid = entreprise_id if isinstance(entreprise_id, uuid.UUID) else uuid.UUID(str(entreprise_id))
            alertes["companyPendingCount"] = PaiementAbonnement.objects.filter(
                entreprise_id=uid,
                status=PaiementAbonnement.Statut.EN_ATTENTE,
            ).count()
            alertes["companyVerificationCount"] = PaiementAbonnement.objects.filter(
                entreprise_id=uid,
                status=PaiementAbonnement.Statut.EN_VERIFICATION,
            ).count()
    except (ValueError, TypeError, DatabaseError):
        pass

    if getattr(utilisateur, "is_superuser", False):
        try:
            alertes["platformPendingCount"] = PaiementAbonnement.objects.filter(
                status=PaiementAbonnement.Statut.EN_ATTENTE,
            ).count()
            alertes["platformVerificationCount"] = PaiementAbonnement.objects.filter(
                status=PaiementAbonnement.Statut.EN_VERIFICATION,
            ).count()
        except DatabaseError:
            pass

    return alertes


def _purger_anciennes_cles_utilisateur(utilisateur) -> None:
    """Conserve au plus MAX_CLES_PAR_UTILISATEUR clés récentes par utilisateur."""
    ids_a_garder = list(
        NotificationLue.objects.filter(utilisateur=utilisateur)
        .order_by("-read_at")
        .values_list("id", flat=True)[:MAX_CLES_PAR_UTILISATEUR]
    )
    if len(ids_a_garder) >= MAX_CLES_PAR_UTILISATEUR:
        NotificationLue.objects.filter(utilisateur=utilisateur).exclude(id__in=ids_a_garder).delete()


class NotificationsEtatView(APIView):
    """GET /api/v1/noyau/notifications/ — État des notifications lues et alertes paiements selon le rôle."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        entreprise = obtenir_entreprise_depuis_requete(request)
        role_courant = None
        if entreprise is not None:
            membre = (
                request.user.appartenances.filter(entreprise=entreprise, is_active=True)
                .only("role")
                .first()
            )
            role_courant = membre.role if membre else None

        return Response(
            {
                "ok": True,
                "readNotificationKeys": charger_cles_notifications_lues(request.user),
                "pendingPaymentAlerts": calculer_alertes_paiements_en_attente(
                    request.user,
                    entreprise_id=entreprise.id if entreprise else None,
                    role_courant=role_courant,
                ),
            }
        )


class NotificationsMarquerLuesView(APIView):
    """POST /api/v1/noyau/notifications/lues/ — Marque une ou plusieurs alertes comme lues ou non lues."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        corps = request.data if isinstance(request.data, dict) else {}
        action = str(corps.get("action") or "lire").strip().lower()
        if action not in ("lire", "non_lu"):
            return Response(
                {"ok": False, "error": "Action invalide (attendu : lire ou non_lu)."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        cles_brutes = corps.get("keys")
        if cles_brutes is None and isinstance(corps.get("key"), str):
            cles_brutes = [corps.get("key")]
        cles = normaliser_cles_notifications(cles_brutes)
        if not cles:
            return Response(
                {"ok": False, "error": "Aucune clé de notification valide fournie."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            if action == "non_lu":
                NotificationLue.objects.filter(
                    utilisateur=request.user,
                    notification_key__in=cles,
                ).delete()
            else:
                maintenant = timezone.now()
                existantes = set(
                    NotificationLue.objects.filter(
                        utilisateur=request.user,
                        notification_key__in=cles,
                    ).values_list("notification_key", flat=True)
                )
                a_creer = [
                    NotificationLue(
                        utilisateur=request.user,
                        notification_key=cle,
                        read_at=maintenant,
                    )
                    for cle in cles
                    if cle not in existantes
                ]
                if a_creer:
                    NotificationLue.objects.bulk_create(a_creer, ignore_conflicts=True)
                if existantes:
                    NotificationLue.objects.filter(
                        utilisateur=request.user,
                        notification_key__in=existantes,
                    ).update(read_at=maintenant)
                _purger_anciennes_cles_utilisateur(request.user)
        except DatabaseError:
            return Response(
                {
                    "ok": False,
                    "error": "Table des notifications non migrée. Exécutez python manage.py migrate.",
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        return Response(
            {
                "ok": True,
                "readNotificationKeys": charger_cles_notifications_lues(request.user),
            }
        )
