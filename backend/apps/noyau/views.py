"""Vues API et ViewSet de base multi-entreprises pour le noyau ClairLivre."""
from copy import deepcopy
import datetime
import decimal
import json
import uuid
import logging
import ipaddress
import socket
from urllib.parse import urlparse
from django.forms.models import model_to_dict
from django.conf import settings
from django.core.mail import send_mail
from django.core.validators import URLValidator
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import DatabaseError, transaction
from django.utils import timezone
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.utilisateurs.services_invitations import (
    collecter_invitations_en_attente_utilisateur,
    synchroniser_invitations_snapshot_vers_db,
)
from apps.utilisateurs.services_otp import (
    ErreurLimiteDebit,
    enregistrer_evenement_limite,
    verifier_limite,
)
from apps.utilisateurs.services_telephone import extraire_ip_cliente
from .compat_schema import message_erreur_schema_mysql
from .packs_pays import resoudre_geo_depuis_requete
from .services_snapshot import (
    assurer_entreprises_utilisateur_dans_snapshot,
    calculer_octets_snapshot,
    construire_invitations_snapshot_depuis_sql,
    construire_superuser_snapshot,
    construire_utilisateur_snapshot,
    construire_workspace_minimal_superuser,
    enregistrer_entreprise_dans_snapshot,
    synchroniser_langue_utilisateur_depuis_snapshot,
)
from .services_abonnement import est_abonnement_entreprise_verrouille
from .validations_dates import valider_dates_snapshot
from .views_notifications import (
    calculer_alertes_paiements_en_attente,
    charger_cles_notifications_lues,
)
from .models import (
    CentreCout,
    DeclarationTaxe,
    DemandeContact,
    Entrepot,
    Entreprise,
    EspaceSnapshot,
    Etablissement,
    IntegrationExterne,
    JournalAudit,
    PeriodeFiscale,
    PieceJointe,
    PlateformeConfig,
    RegleAutomatisation,
    TauxChange,
    TauxTaxe,
)
from .permissions import (
    ROLES_ADMINISTRATION,
    ROLES_COMPTABILITE,
    ROLES_COMPTABILITE_ET_EXTERNE,
    ROLES_TOUS,
    EstMembreEntreprise,
)
from .serializers import (
    CentreCoutSerializer,
    DeclarationTaxeSerializer,
    DemandeContactSerializer,
    EntrepotSerializer,
    EntrepriseSerializer,
    EtablissementSerializer,
    IntegrationExterneSerializer,
    JournalAuditSerializer,
    PeriodeFiscaleSerializer,
    PieceJointeSerializer,
    PlateformeConfigSerializer,
    RegleAutomatisationSerializer,
    TauxChangeSerializer,
    TauxTaxeSerializer,
)
from .secrets_integrations import chiffrer_secret, dechiffrer_secret


def _resoudre_acces_entreprise_snapshot(user, cid: str, comp_val: dict | None, appartenances: list):
    """Resolve tenant access only from an active SQL membership."""
    for m in appartenances:
        if str(m.entreprise_id) == cid:
            return True, m.role, m.entreprise

    return False, None, None


def _construire_roles_snapshot_serveur(user, companies: dict, anciennes_entreprises: dict) -> dict[str, str]:
    """Resolve roles exclusively from active SQL memberships."""
    appartenances = user.appartenances.filter(is_active=True).values_list("entreprise_id", "role")
    roles = {str(entreprise_id): role for entreprise_id, role in appartenances}
    return {str(cid): roles[str(cid)] for cid in companies if str(cid) in roles}


_CLES_INTERDITES_COMPTABLE_EXTERNE = (
    "invitations",
    "salesDocuments",
    "customerPayments",
    "customers",
    "products",
    "purchaseDocuments",
    "purchaseOrders",
    "goodsReceipts",
    "vendorPayments",
    "vendors",
    "employees",
    "payrollRuns",
    "leaveRequests",
    "expenseClaims",
    "projects",
    "timeEntries",
    "settings",
    "integrations",
    "workflowRules",
    "recurringTemplates",
)

_CHAMPS_PROFIL_PERSO_AUTORISES = {
    "name",
    "jobTitle",
    "bio",
    "avatarDataUrl",
    "preferredLanguage",
    "twoFactorEnabled",
    "phone",
    "phoneE164",
    "username",
}

_CLES_FINANCIERES_SNAPSHOT_VERROUILLEES = {
    "accounts",
    "journalEntries",
    "salesDocuments",
    "purchaseDocuments",
    "customerPayments",
    "vendorPayments",
    "bankAccounts",
    "bankTransactions",
    "bankRules",
    "bankReconciliations",
    "checks",
    "inventoryMovements",
    "taxDeclarations",
    "taxRates",
    "payRuns",
    "leaveRequests",
    "projects",
}


def _mutation_utilisateurs_non_admin_detectee(user, anciens_users: list, nouveaux_users: list) -> bool:
    """Vérifie si une liste d'utilisateurs a été modifiée au-delà du propre profil de l'utilisateur."""
    if not isinstance(anciens_users, list) or not isinstance(nouveaux_users, list):
        return anciens_users != nouveaux_users
    if len(anciens_users) != len(nouveaux_users):
        return True
    uid_str = str(getattr(user, "id", ""))
    email_u = (getattr(user, "email", "") or "").strip().lower()
    anciens_par_id = {str(u.get("id") or ""): u for u in anciens_users if isinstance(u, dict)}
    for u_new in nouveaux_users:
        if not isinstance(u_new, dict):
            return True
        uid_new = str(u_new.get("id") or "")
        u_old = anciens_par_id.get(uid_new)
        if u_old is None:
            return True
        if u_new == u_old:
            continue
        est_soi = uid_new == uid_str or (
            email_u and str(u_old.get("email") or "").strip().lower() == email_u
        )
        if not est_soi:
            return True
        cles_diff = {
            k for k in (set(u_old.keys()) | set(u_new.keys())) if u_old.get(k) != u_new.get(k)
        }
        if not cles_diff.issubset(_CHAMPS_PROFIL_PERSO_AUTORISES):
            return True
    return False


def _verifier_rbac_snapshot_put(
    user,
    nouvelles_entreprises: dict,
    anciennes_entreprises: dict,
    roles_par_entreprise: dict[str, str],
) -> str | None:
    """Bloque côté serveur toute mutation hors rôle (notamment Comptable externe et Lecture seule)."""
    for cid, comp_new in nouvelles_entreprises.items():
        if not isinstance(comp_new, dict):
            continue
        comp_old = anciennes_entreprises.get(cid)
        if not isinstance(comp_old, dict):
            continue
        anciennes_periodes = {
            str(p.get("id")): p
            for p in (comp_old.get("fiscalPeriods") or [])
            if isinstance(p, dict) and p.get("id")
        }
        for periode in comp_new.get("fiscalPeriods") or []:
            if not isinstance(periode, dict) or not periode.get("id"):
                continue
            ancienne_periode = anciennes_periodes.get(str(periode["id"]))
            if (
                ancienne_periode
                and ancienne_periode.get("isLocked") is True
                and periode.get("isLocked") is False
            ):
                return "Accès refusé : utilisez l'action dédiée pour déverrouiller une période fiscale."
        role = roles_par_entreprise.get(str(cid))
        if not role:
            if comp_new != comp_old:
                return "Accès refusé : vous n'êtes pas membre actif de cette entreprise."
            continue
        if role in ROLES_ADMINISTRATION:
            continue
        if (
            comp_new.get("fiscalPeriods") != comp_old.get("fiscalPeriods")
            and role not in ROLES_COMPTABILITE_ET_EXTERNE
        ):
            return "Accès refusé : seuls les rôles comptables peuvent gérer les périodes fiscales."
        if _mutation_utilisateurs_non_admin_detectee(
            user, comp_old.get("users") or [], comp_new.get("users") or []
        ):
            return "Accès refusé : seuls les propriétaires et administrateurs peuvent gérer les utilisateurs."
        if (comp_new.get("invitations") or []) != (comp_old.get("invitations") or []):
            return "Accès refusé : seuls les propriétaires et administrateurs peuvent gérer les invitations."
        if role == "Lecture seule":
            for cle in set(comp_old.keys()) | set(comp_new.keys()):
                if cle in {"users", "subscription", "payments", "subscriptionHistory"}:
                    continue
                if comp_new.get(cle) != comp_old.get(cle):
                    return "Accès refusé : le rôle Lecture seule ne permet aucune modification."
        if role == "Comptable externe":
            for cle in _CLES_INTERDITES_COMPTABLE_EXTERNE:
                if comp_new.get(cle) != comp_old.get(cle):
                    return (
                        "Accès refusé : le rôle Comptable externe est limité à la révision comptable "
                        "(aucun accès en écriture aux utilisateurs, paramètres ou à la facturation)."
                    )
    return None


class GeoDefaultsView(APIView):
    """Détecte dynamiquement les valeurs régionales initiales (pays, devise, fuseau, langue, pack pays)."""

    permission_classes = [permissions.AllowAny]

    def get(self, request):
        return Response({"ok": True, **resoudre_geo_depuis_requete(request)})


logger_contact = logging.getLogger("clairlivre.contact")


class DemandeContactView(APIView):
    """Enregistre les demandes de présentation guidée en base et notifie par e-mail si configuré."""

    def get_permissions(self):
        if self.request.method == "POST":
            return [permissions.AllowAny()]
        return [permissions.IsAuthenticated()]

    def get(self, request):
        if not (request.user and request.user.is_authenticated and request.user.is_superuser):
            return Response(
                {"detail": "Accès réservé au super-administrateur de la plateforme."},
                status=status.HTTP_403_FORBIDDEN,
            )
        demandes = DemandeContact.objects.all()[:200]
        return Response({"ok": True, "results": DemandeContactSerializer(demandes, many=True).data})

    def post(self, request):
        ip = extraire_ip_cliente(request)
        limite_max = int(getattr(settings, "CONTACT_RATE_LIMIT_IP_15M", 10) or 10)
        try:
            verifier_limite("contact_ip", ip, limite_max, fenetre_secondes=900)
        except ErreurLimiteDebit as exc:
            return Response(
                {
                    "ok": False,
                    "error": str(exc),
                    "detail": str(exc),
                    "retryAfterSeconds": exc.retry_after_seconds,
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        serializer = DemandeContactSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        enregistrer_evenement_limite("contact_ip", ip)

        ip_valide = ip if ip and ip != "unknown" else None
        demande = serializer.save(source_ip=ip_valide)

        email_envoye = False
        cfg = PlateformeConfig.objects.filter(id=1).first()
        destinataire = (
            getattr(settings, "CONTACT_NOTIFICATION_EMAIL", "")
            or (cfg.support_email if cfg else "")
            or ""
        ).strip()
        email_backend = (getattr(settings, "EMAIL_BACKEND", "") or "").strip()
        email_host = (getattr(settings, "EMAIL_HOST", "") or "").strip()
        envoi_possible = bool(
            destinataire
            and not destinataire.endswith(".example")
            and (
                email_host
                or email_backend == "django.core.mail.backends.console.EmailBackend"
                or email_backend == "django.core.mail.backends.locmem.EmailBackend"
            )
        )
        if envoi_possible:
            nom_plateforme = (cfg.platform_name if cfg and cfg.platform_name else "ClairLivre").strip()
            sujet = f"[{nom_plateforme}] Nouvelle demande de présentation — {demande.name}"
            corps = (
                f"Nouvelle demande de présentation guidée enregistrée (#{demande.id}).\n\n"
                f"Nom : {demande.name}\n"
                f"Courriel : {demande.email}\n"
                f"Secteur : {demande.sector}\n"
                f"Langue : {demande.language}\n"
                f"Date (UTC) : {demande.created_at.isoformat()}\n\n"
                f"Message :\n{demande.message or '(Aucun message complémentaire)'}\n"
            )
            try:
                nb = send_mail(
                    subject=sujet,
                    message=corps,
                    from_email=getattr(settings, "DEFAULT_FROM_EMAIL", "noreply@clairlivre.local"),
                    recipient_list=[destinataire],
                    fail_silently=False,
                )
                if nb > 0:
                    email_envoye = True
                    demande.email_notified = True
                    demande.save(update_fields=["email_notified"])
            except Exception as exc:
                logger_contact.warning("Notification e-mail contact échouée (#%s): %s", demande.id, exc)

        return Response(
            {
                "ok": True,
                "id": demande.id,
                "createdAt": demande.created_at.isoformat(),
                "emailNotified": email_envoye,
                "message": "Votre demande de présentation guidée a bien été enregistrée.",
            },
            status=status.HTTP_201_CREATED,
        )


class BaseEntrepriseViewSet(viewsets.ModelViewSet):
    """Isole systématiquement les requêtes et créations sur l'entreprise active."""

    permission_classes = [EstMembreEntreprise]

    def get_queryset(self):
        return super().get_queryset().filter(entreprise=self.request.membre_entreprise.entreprise)

    def perform_create(self, serializer):
        instance = serializer.save(entreprise=self.request.membre_entreprise.entreprise)
        self._journaliser_piece("création", instance)

    def perform_update(self, serializer):
        avant = self._valeurs_json_sures(model_to_dict(self.get_object()))
        instance = serializer.save()
        self._journaliser_piece("modification", instance, before_values=avant)

    def perform_destroy(self, instance):
        avant = self._valeurs_json_sures(model_to_dict(instance))
        instance.delete()
        self._journaliser_piece("suppression", instance, before_values=avant)

    @staticmethod
    def _valeurs_json_sures(valeurs):
        def convert(value):
            if isinstance(value, (uuid.UUID, datetime.date, datetime.datetime, decimal.Decimal)):
                return str(value)
            if isinstance(value, (list, tuple, set)):
                return [convert(item) for item in value]
            if isinstance(value, dict):
                return {str(key): convert(item) for key, item in value.items()}
            return value
        return convert(valeurs)

    def _journaliser_piece(self, action_audit, instance, before_values=None):
        request = getattr(self, "request", None)
        if not request:
            return
        try:
            apres = self._valeurs_json_sures(model_to_dict(instance))
        except Exception:
            apres = {}
        entreprise = getattr(request, "membre_entreprise", None)
        if not entreprise:
            return
        ip = extraire_ip_cliente(request)
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise.entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=entreprise.role,
            action=action_audit,
            entity_type=instance.__class__.__name__,
            entity_id=str(getattr(instance, "id", "") or ""),
            entity_label=str(
                getattr(instance, "name", "")
                or getattr(instance, "number", "")
                or getattr(instance, "code", "")
                or instance.__class__.__name__
            ),
            before_summary="Avant modification/suppression",
            after_summary="Après modification/suppression",
            before_values_json=before_values or {},
            after_values_json=apres if action_audit != "suppression" else {},
            ip_address=ip,
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )


class PlateformeConfigView(APIView):
    """Lecture publique de la vitrine/logo/paramètres plateforme; écriture réservée au super-administrateur."""

    def get_permissions(self):
        if self.request.method in permissions.SAFE_METHODS:
            return [permissions.AllowAny()]
        return [permissions.IsAuthenticated()]

    def get(self, _request):
        cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
        return Response(PlateformeConfigSerializer(cfg).data)

    @staticmethod
    def _refuser_si_non_superadmin(request):
        if not (request.user and request.user.is_authenticated and request.user.is_superuser):
            return Response(
                {
                    "detail": (
                        "Accès refusé : seuls les super-administrateurs de la plateforme "
                        "peuvent modifier la configuration globale."
                    )
                },
                status=status.HTTP_403_FORBIDDEN,
            )
        return None

    def _mettre_a_jour(self, request, *, partial: bool):
        refus = self._refuser_si_non_superadmin(request)
        if refus is not None:
            return refus
        cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
        serializer = PlateformeConfigSerializer(cfg, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        donnees = serializer.data
        snap = EspaceSnapshot.objects.filter(id=1).first()
        if snap and isinstance(snap.payload, dict) and snap.payload:
            payload_maj = dict(snap.payload)
            payload_maj["platform"] = donnees
            snap.payload = payload_maj
            snap.save(update_fields=["payload", "updated_at"])
        return Response(donnees)

    def patch(self, request):
        return self._mettre_a_jour(request, partial=True)

    def put(self, request):
        return self._mettre_a_jour(request, partial=False)

    def post(self, request):
        return self._mettre_a_jour(request, partial=True)


class EspaceSnapshotView(APIView):
    """Reads and updates the shared snapshot through the caller's active tenant memberships."""

    def get_permissions(self):
        if self.request.method in permissions.SAFE_METHODS:
            return [permissions.AllowAny()]
        return [permissions.IsAuthenticated()]

    def get(self, request):
        cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
        plateforme_data = PlateformeConfigSerializer(cfg).data
        google_client_id = (getattr(settings, "GOOGLE_CLIENT_ID", "") or "").strip() or None
        if not request.user or not request.user.is_authenticated:
            refresh_cookie_name = getattr(settings, "JWT_AUTH_REFRESH_COOKIE", "cl_refresh")
            has_refresh_cookie = bool((request.COOKIES.get(refresh_cookie_name) or "").strip())
            return Response(
                {
                    "authenticated": False,
                    "hasRefreshCookie": has_refresh_cookie,
                    "sessionRevoked": bool(getattr(request, "_cl_jwt_cookie_revoked", False)),
                    "googleClientId": google_client_id,
                    "platform": plateforme_data,
                    "workspace": None,
                },
                status=status.HTTP_401_UNAUTHORIZED,
            )
        snap, _ = EspaceSnapshot.objects.get_or_create(id=1)
        appartenances = list(
            request.user.appartenances.select_related("entreprise")
            .filter(is_active=True)
            .order_by("entreprise__name", "entreprise_id")
        )
        entreprises_autorisees = {str(m.entreprise_id): m for m in appartenances}

        requested_company_id = (
            request.headers.get("X-Company-Id")
            or request.query_params.get("entreprise")
            or request.query_params.get("company")
            or ""
        ).strip()

        if requested_company_id and requested_company_id not in entreprises_autorisees:
            return Response(
                {"detail": "Entreprise introuvable."},
                status=status.HTTP_404_NOT_FOUND,
            )

        payload_assure = assurer_entreprises_utilisateur_dans_snapshot(request.user, appartenances)
        source = payload_assure if isinstance(payload_assure, dict) else {}
        companies_source = source.get("companies") if isinstance(source.get("companies"), dict) else {}
        companies_autorisees = {
            cid: companies_source[cid]
            for cid in entreprises_autorisees
            if isinstance(companies_source.get(cid), dict)
        }
        payload_retour = deepcopy(source) if companies_autorisees else None
        if payload_retour is not None:
            # Synchroniser en direct l'échéance à J+0 dans le snapshot retourné
            for cid, membre_obj in entreprises_autorisees.items():
                comp_ret = companies_autorisees.get(cid)
                if not isinstance(comp_ret, dict):
                    continue
                _, abo_sql = est_abonnement_entreprise_verrouille(membre_obj.entreprise)
                if abo_sql is not None:
                    sub_snap = dict(comp_ret.get("subscription") or {}) if isinstance(comp_ret.get("subscription"), dict) else {}
                    sub_snap.update(
                        {
                            "id": str(abo_sql.id),
                            "companyId": cid,
                            "planCode": abo_sql.plan_code,
                            "planNameSnapshot": abo_sql.plan_name_snapshot,
                            "status": abo_sql.status,
                            "modality": abo_sql.modality,
                            "billingCycle": abo_sql.billing_cycle,
                            "unitPriceCentsSnapshot": int(abo_sql.unit_price_cents_snapshot or 0),
                            "currencySnapshot": abo_sql.currency_snapshot,
                            "trialDaysSnapshot": int(abo_sql.trial_days_snapshot or 0),
                            "startedAt": abo_sql.started_at.isoformat() if abo_sql.started_at else sub_snap.get("startedAt"),
                            "trialStartAt": abo_sql.trial_start_at.isoformat() if abo_sql.trial_start_at else None,
                            "trialEndAt": abo_sql.trial_end_at.isoformat() if abo_sql.trial_end_at else None,
                            "currentPeriodStart": abo_sql.current_period_start.isoformat() if abo_sql.current_period_start else None,
                            "currentPeriodEnd": abo_sql.current_period_end.isoformat() if abo_sql.current_period_end else None,
                            "nextBillingAt": abo_sql.next_billing_at.isoformat() if abo_sql.next_billing_at else None,
                            "autoRenew": bool(abo_sql.auto_renew),
                            "cancelAtPeriodEnd": bool(abo_sql.cancel_at_period_end),
                            "cancelledAt": abo_sql.cancelled_at.isoformat() if abo_sql.cancelled_at else None,
                            "updatedAt": abo_sql.updated_at.isoformat() if abo_sql.updated_at else sub_snap.get("updatedAt"),
                        }
                    )
                    comp_ret["subscription"] = sub_snap
            payload_retour["companies"] = companies_autorisees
            if request.user.is_superuser:
                payload_retour["platformSuperusers"] = [construire_superuser_snapshot(request.user)]
        elif request.user.is_superuser:
            payload_retour = construire_workspace_minimal_superuser(
                request.user,
                source=source,
                plateforme_data=plateforme_data,
            )

        role_courant = "Superutilisateur plateforme" if request.user.is_superuser else "Employé"

        company_ids = set(entreprises_autorisees)
        if requested_company_id:
            active_company_id = requested_company_id
        elif str(request.user.last_active_company_id or "") in company_ids:
            active_company_id = str(request.user.last_active_company_id)
        elif str(source.get("activeCompanyId") or "") in company_ids:
            active_company_id = str(source["activeCompanyId"])
        else:
            active_company_id = next(iter(entreprises_autorisees), "")

        membre_actif = entreprises_autorisees.get(active_company_id)
        if membre_actif:
            role_courant = membre_actif.role
            if request.user.last_active_company_id != membre_actif.entreprise_id:
                request.user.last_active_company = membre_actif.entreprise
                request.user.save(update_fields=["last_active_company"])
        if payload_retour is not None:
            payload_retour["activeCompanyId"] = active_company_id or None

        pending_invitations = collecter_invitations_en_attente_utilisateur(request.user.email)
        read_notification_keys = charger_cles_notifications_lues(request.user)
        pending_payment_alerts = calculer_alertes_paiements_en_attente(
            request.user,
            entreprise_id=membre_actif.entreprise_id if membre_actif else None,
            role_courant=role_courant,
        )
        return Response(
            {
                "authenticated": True,
                "currentUserId": str(request.user.id),
                "currentUserName": request.user.full_name or request.user.email,
                "currentUserRole": role_courant,
                "isSuperuser": bool(request.user.is_superuser),
                "isStaff": bool(request.user.is_staff),
                "attachedCompaniesCount": len(entreprises_autorisees),
                "mustChangePassword": bool(getattr(request.user, "must_change_password", False)),
                "passwordUpdatedAt": (
                    request.user.password_updated_at.isoformat()
                    if getattr(request.user, "password_updated_at", None)
                    else None
                ),
                "pendingInvitations": pending_invitations,
                "readNotificationKeys": read_notification_keys,
                "pendingPaymentAlerts": pending_payment_alerts,
                "googleClientId": google_client_id,
                "platform": plateforme_data,
                "workspace": payload_retour,
                "usedBytes": calculer_octets_snapshot(payload_retour),
                "updatedAt": snap.updated_at.isoformat(),
            }
        )

    def put(self, request):
        payload_brut = request.data.get("workspace") if isinstance(request.data, dict) else None
        if not isinstance(payload_brut, dict) or not isinstance(payload_brut.get("companies"), dict):
            return Response(
                {"detail": "Objet workspace invalide."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        payload = deepcopy(payload_brut)
        companies_demandees = payload["companies"]
        if not companies_demandees:
            return Response(
                {"detail": "Aucune entreprise à mettre à jour."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        appartenances = list(
            request.user.appartenances.select_related("entreprise").filter(is_active=True)
        )
        entreprises_autorisees = {str(m.entreprise_id): m for m in appartenances}
        if not set(map(str, companies_demandees)).issubset(entreprises_autorisees):
            return Response(
                {"detail": "Entreprise introuvable."},
                status=status.HTTP_404_NOT_FOUND,
            )

        assurer_entreprises_utilisateur_dans_snapshot(request.user, appartenances)
        snap, _ = EspaceSnapshot.objects.get_or_create(id=1)
        ancien_payload = deepcopy(snap.payload) if isinstance(snap.payload, dict) else {}
        anciennes_entreprises = (
            ancien_payload.get("companies")
            if isinstance(ancien_payload.get("companies"), dict)
            else {}
        )

        # Sécurité : les tarifs catalogue, la config globale plateforme (hors super-admin) et la facturation
        # ne sont jamais modifiables par un non super-administrateur via snapshot PUT
        if "plans" in ancien_payload:
            payload["plans"] = ancien_payload["plans"]
        else:
            payload.pop("plans", None)

        if "platform" in ancien_payload:
            payload["platform"] = ancien_payload["platform"]
        else:
            cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
            payload["platform"] = PlateformeConfigSerializer(cfg).data

        for cid, comp_val in list(companies_demandees.items()):
            if not isinstance(comp_val, dict):
                return Response(
                    {"detail": "Données d'entreprise invalides."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            membre_courant = entreprises_autorisees.get(cid)
            if membre_courant:
                users_sql = [
                    construire_utilisateur_snapshot(
                        membre.utilisateur,
                        role=membre.role,
                        plan_tier=membre.plan_tier or "essai_30j",
                        langue_defaut=membre.entreprise.language or "fr",
                    )
                    for membre in membre_courant.entreprise.membres.select_related("utilisateur")
                    .filter(is_active=True)
                    .order_by("joined_at", "id")
                    if getattr(membre.utilisateur, "is_active", True)
                ]
                comp_val["users"] = users_sql
                comp_val["invitations"] = construire_invitations_snapshot_depuis_sql(
                    membre_courant.entreprise
                )
            ancien_comp = anciennes_entreprises.get(cid)
            if membre_courant and isinstance(ancien_comp, dict):
                ancien_comp["users"] = deepcopy(comp_val["users"])
            if isinstance(ancien_comp, dict):
                champs_tentes = [
                    cle
                    for cle in _CLES_FINANCIERES_SNAPSHOT_VERROUILLEES
                    if cle in comp_val
                    and comp_val.get(cle) != ancien_comp.get(cle)
                ]
                if champs_tentes:
                    membre = entreprises_autorisees.get(cid)
                    JournalAudit.enregistrer_scelle(
                        entreprise=membre.entreprise if membre else Entreprise.objects.filter(id=cid).first(),
                        user_id=str(request.user.id),
                        user_name=request.user.full_name or request.user.email,
                        user_role=membre.role if membre else "Anonyme",
                        action=JournalAudit.Action.MODIFICATION,
                        entity_type="Snapshot financier",
                        entity_id=cid,
                        entity_label="Tentative de contournement snapshot",
                        before_summary="Valeurs SQL/snapshot précédentes",
                        after_summary=f"Champs financiers injectés refusés: {', '.join(sorted(champs_tentes))}",
                        before_values_json={"fields": sorted(champs_tentes)},
                        after_values_json={},
                        ip_address=extraire_ip_cliente(request),
                        user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
                    )
                    return Response(
                        {
                            "ok": False,
                            "detail": "Les données financières ne peuvent pas être modifiées via le snapshot.",
                            "fields": sorted(champs_tentes),
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                for cle_fin in _CLES_FINANCIERES_SNAPSHOT_VERROUILLEES:
                    if cle_fin not in comp_val and cle_fin in ancien_comp:
                        comp_val[cle_fin] = deepcopy(ancien_comp[cle_fin])
            for cle_prot in ("subscription", "payments", "subscriptionHistory"):
                if isinstance(ancien_comp, dict) and cle_prot in ancien_comp:
                    comp_val[cle_prot] = ancien_comp[cle_prot]
                else:
                    comp_val.pop(cle_prot, None)

            # Verrouillage complet à J+0 : aucune écriture métier sur une entreprise dont l'abonnement est expiré/annulé
            if membre_courant and isinstance(ancien_comp, dict) and comp_val != ancien_comp:
                verrouille, abo_verr = est_abonnement_entreprise_verrouille(membre_courant.entreprise)
                if verrouille:
                    dt_ech = (abo_verr.current_period_end or abo_verr.trial_end_at) if abo_verr else None
                    est_attente = bool(abo_verr and abo_verr.status == "en_attente_paiement")
                    return Response(
                        {
                            "ok": False,
                            "code": "subscription_pending_payment" if est_attente else "subscription_expired",
                            "status": abo_verr.status if abo_verr else "expire",
                            "expiredAt": dt_ech.isoformat() if dt_ech else None,
                            "detail": (
                                "Votre paiement initial est en attente de finalisation. Réglez ou confirmez "
                                "votre abonnement pour modifier ce dossier."
                                if est_attente
                                else "Votre abonnement est arrivé à échéance. Renouvelez votre forfait "
                                "pour modifier ce dossier (toutes vos données sont conservées)."
                            ),
                        },
                        status=status.HTTP_402_PAYMENT_REQUIRED,
                    )

        roles_par_entreprise = _construire_roles_snapshot_serveur(
            request.user,
            companies_demandees,
            anciennes_entreprises,
        )
        err_rbac = _verifier_rbac_snapshot_put(
            request.user,
            companies_demandees,
            anciennes_entreprises,
            roles_par_entreprise,
        )
        if err_rbac:
            return Response({"ok": False, "detail": err_rbac, "error": err_rbac}, status=status.HTTP_403_FORBIDDEN)
        valider_dates_snapshot(
            payload,
            ancien_payload,
            roles_par_entreprise,
            company_ids=companies_demandees,
        )

        payload_stocke = deepcopy(ancien_payload)
        payload_stocke.update({key: value for key, value in payload.items() if key != "companies"})
        entreprises_stockees = deepcopy(anciennes_entreprises)
        entreprises_stockees.update(companies_demandees)
        payload_stocke["companies"] = entreprises_stockees
        active_company_id = str(payload.get("activeCompanyId") or "")
        if active_company_id not in entreprises_autorisees:
            active_company_id = str(request.user.last_active_company_id or "")
        if active_company_id in entreprises_autorisees:
            payload_stocke["activeCompanyId"] = active_company_id

        snap.schema_version = int(payload_stocke.get("schemaVersion") or payload_stocke.get("version") or 3)
        snap.payload = payload_stocke
        snap.save(update_fields=["schema_version", "payload", "updated_at"])
        payload_portee = {**payload_stocke, "companies": companies_demandees}
        synchroniser_invitations_snapshot_vers_db(payload_portee)
        synchroniser_langue_utilisateur_depuis_snapshot(request.user, payload_portee)
        return Response(
            {
                "ok": True,
                "usedBytes": calculer_octets_snapshot(payload_portee),
                "updatedAt": snap.updated_at.isoformat(),
            }
        )


class EntrepriseActiveView(APIView):
    """Persiste côté serveur l'entreprise active sélectionnée par l'utilisateur multi-entreprises."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        company_id = str(
            (request.data.get("companyId") if isinstance(request.data, dict) else None)
            or (request.data.get("entreprise_id") if isinstance(request.data, dict) else None)
            or request.headers.get("X-Company-Id")
            or ""
        ).strip()
        if not company_id:
            return Response(
                {"detail": "Identifiant d'entreprise manquant."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        membre = (
            request.user.appartenances.select_related("entreprise")
            .filter(is_active=True, entreprise_id=company_id)
            .first()
        )
        if not membre:
            return Response(
                {"detail": "Entreprise introuvable."},
                status=status.HTTP_404_NOT_FOUND,
            )

        if request.user.last_active_company_id != membre.entreprise_id:
            request.user.last_active_company = membre.entreprise
            request.user.save(update_fields=["last_active_company"])

        return Response(
            {
                "ok": True,
                "companyId": company_id,
                "currentUserRole": membre.role,
                "attachedCompaniesCount": request.user.appartenances.filter(is_active=True).count(),
            }
        )



class ReinitialiserEspaceView(APIView):
    """Réinitialise l'instantané consolidé de l'espace de travail en base MySQL."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        if not request.user.is_superuser:
            return Response(
                {
                    "detail": (
                        "Accès refusé : seul un super-administrateur de la plateforme "
                        "peut réinitialiser l'espace global."
                    )
                },
                status=status.HTTP_403_FORBIDDEN,
            )
        snap, _ = EspaceSnapshot.objects.get_or_create(id=1)
        snap.payload = {}
        snap.save(update_fields=["payload", "updated_at"])
        return Response({"ok": True, "workspace": None, "updatedAt": snap.updated_at.isoformat()})


class EntrepriseViewSet(viewsets.ModelViewSet):
    serializer_class = EntrepriseSerializer
    permission_classes = [EstMembreEntreprise]
    autoriser_lecture_si_expire = True
    roles_autorises = ROLES_ADMINISTRATION
    roles_lecture = ROLES_TOUS

    def get_permissions(self):
        if self.action == "create":
            return [permissions.IsAuthenticated()]
        return super().get_permissions()

    def get_queryset(self):
        return Entreprise.objects.filter(membres__utilisateur=self.request.user, membres__is_active=True).distinct()

    def create(self, request, *args, **kwargs):
        from apps.utilisateurs.models import MembreEntreprise

        camel_map = {
            "primaryCurrency": "primary_currency",
            "secondaryCurrencies": "secondary_currencies",
            "countryCode": "country_code",
            "dateFormat": "date_format",
            "countryPackCode": "country_pack_code",
            "accountingStandard": "accounting_standard",
            "taxIdLabel": "tax_id_label",
            "indirectTaxLabel": "indirect_tax_label",
            "taxAuthorityName": "tax_authority_name",
            "fiscalYearStartMonth": "fiscal_year_start_month",
            "fiscalYearLabel": "fiscal_year_label",
            "registreCommerce": "registre_commerce",
            "expenseApprovalThresholdCents": "expense_approval_threshold_cents",
            "logoDataUrl": "logo_data_url",
        }
        data = dict(request.data) if isinstance(request.data, dict) else request.data
        if isinstance(data, dict):
            for camel, snake in camel_map.items():
                if camel in data and snake not in data:
                    data[snake] = data.pop(camel)

        serializer = self.get_serializer(data=data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                entreprise = serializer.save()
                MembreEntreprise.objects.get_or_create(
                    utilisateur=request.user,
                    entreprise=entreprise,
                    defaults={"role": MembreEntreprise.Role.PROPRIETAIRE, "is_active": True},
                )
                request.user.last_active_company = entreprise
                request.user.save(update_fields=["last_active_company"])
                workspace = enregistrer_entreprise_dans_snapshot(
                    entreprise,
                    request.user,
                    role=MembreEntreprise.Role.PROPRIETAIRE,
                    set_active=True,
                )
        except DatabaseError as exc:
            msg_schema = message_erreur_schema_mysql(exc, debug=bool(settings.DEBUG))
            if msg_schema:
                logging.getLogger("clairlivre.noyau").exception(
                    "Erreur de schéma MySQL lors de la création d'entreprise."
                )
                return Response(
                    {"ok": False, "error": msg_schema, "detail": msg_schema},
                    status=status.HTTP_500_INTERNAL_SERVER_ERROR,
                )
            raise
        nb_dossiers = request.user.appartenances.filter(is_active=True).count()
        headers = self.get_success_headers(serializer.data)
        return Response(
            {
                **serializer.data,
                "ok": True,
                "companyId": str(entreprise.id),
                "attachedCompaniesCount": nb_dossiers,
                "workspace": workspace,
            },
            status=status.HTTP_201_CREATED,
            headers=headers,
        )

    def perform_update(self, serializer):
        ancien_seuil = serializer.instance.expense_approval_threshold_cents
        entreprise = serializer.save()
        if entreprise.expense_approval_threshold_cents != ancien_seuil:
            JournalAudit.enregistrer_scelle(
                entreprise=entreprise,
                user_id=str(self.request.user.id),
                user_name=self.request.user.full_name or self.request.user.email,
                user_role=self.request.membre_entreprise.role,
                action=JournalAudit.Action.MODIFICATION,
                entity_type="Paramètres entreprise",
                entity_id=str(entreprise.id),
                entity_label=entreprise.name,
                before_summary=f"Seuil approbation : {ancien_seuil}",
                after_summary=f"Seuil approbation : {entreprise.expense_approval_threshold_cents}",
            )


class EtablissementViewSet(BaseEntrepriseViewSet):
    queryset = Etablissement.objects.all()
    serializer_class = EtablissementSerializer
    roles_autorises = ROLES_ADMINISTRATION


class EntrepotViewSet(BaseEntrepriseViewSet):
    queryset = Entrepot.objects.all()
    serializer_class = EntrepotSerializer
    roles_autorises = ROLES_ADMINISTRATION


class CentreCoutViewSet(BaseEntrepriseViewSet):
    queryset = CentreCout.objects.all()
    serializer_class = CentreCoutSerializer
    roles_autorises = ROLES_COMPTABILITE


class TauxChangeViewSet(BaseEntrepriseViewSet):
    queryset = TauxChange.objects.all()
    serializer_class = TauxChangeSerializer
    roles_autorises = ROLES_COMPTABILITE


class PeriodeFiscaleViewSet(BaseEntrepriseViewSet):
    queryset = PeriodeFiscale.objects.all()
    serializer_class = PeriodeFiscaleSerializer
    roles_autorises = ROLES_COMPTABILITE_ET_EXTERNE

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def verrouiller(self, request, pk=None):
        periode = PeriodeFiscale.objects.select_for_update().get(pk=self.get_object().pk)
        periode.is_locked = not periode.is_locked
        periode.locked_at = timezone.now() if periode.is_locked else None
        periode.locked_by = request.user.full_name or request.user.email if periode.is_locked else ""
        periode.save(update_fields=["is_locked", "locked_at", "locked_by"])
        JournalAudit.enregistrer_scelle(
            entreprise=periode.entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VERROUILLAGE,
            entity_type="Période fiscale",
            entity_id=str(periode.id),
            entity_label=periode.name,
            after_summary="Verrouillée" if periode.is_locked else "Déverrouillée",
        )
        snapshot, _ = EspaceSnapshot.objects.get_or_create(id=1)
        payload = deepcopy(snapshot.payload) if isinstance(snapshot.payload, dict) else {}
        companies = payload.get("companies")
        if not isinstance(companies, dict):
            companies = {}
            payload["companies"] = companies
        company = companies.get(str(periode.entreprise_id))
        if isinstance(company, dict):
            periods = company.get("fiscalPeriods")
            if not isinstance(periods, list):
                periods = []
                company["fiscalPeriods"] = periods
            period_data = {
                "id": str(periode.id),
                "name": periode.name,
                "startDate": periode.start_date.isoformat(),
                "endDate": periode.end_date.isoformat(),
                "isLocked": periode.is_locked,
                "lockedAt": periode.locked_at.isoformat() if periode.locked_at else None,
                "lockedBy": periode.locked_by,
            }
            for index, existing in enumerate(periods):
                if isinstance(existing, dict) and str(existing.get("id")) == str(periode.id):
                    periods[index] = {**existing, **period_data}
                    break
            else:
                periods.append(period_data)
            snapshot.payload = payload
            snapshot.save(update_fields=["payload", "updated_at"])
        return Response(PeriodeFiscaleSerializer(periode).data)


class TauxTaxeViewSet(BaseEntrepriseViewSet):
    queryset = TauxTaxe.objects.all()
    serializer_class = TauxTaxeSerializer
    roles_autorises = ROLES_COMPTABILITE

    @staticmethod
    def _resoudre_compte_taxe(company: dict, raw_id: str, raw_code: str, fallback_code: str) -> tuple[str, str]:
        accounts = company.get("accounts") if isinstance(company, dict) else []
        if not isinstance(accounts, list):
            accounts = []
        code_resolu = (raw_code or "").strip()[:20]
        id_resolu = (raw_id or "").strip()[:80]
        if id_resolu:
            match = next(
                (a for a in accounts if isinstance(a, dict) and str(a.get("id") or "") == id_resolu),
                None,
            )
            if match and not code_resolu:
                code_resolu = str(match.get("code") or "").strip()[:20]
            elif not code_resolu and id_resolu.startswith("acc_") and len(id_resolu) > 4:
                code_resolu = id_resolu[4:24]
        if code_resolu and not id_resolu:
            match = next(
                (a for a in accounts if isinstance(a, dict) and str(a.get("code") or "").strip() == code_resolu),
                None,
            )
            id_resolu = str(match.get("id")) if match else f"acc_{code_resolu}"
        if not code_resolu:
            code_resolu = fallback_code
        if not id_resolu:
            id_resolu = f"acc_{code_resolu}"
        return id_resolu, code_resolu

    @action(detail=False, methods=["post"], url_path="enregistrer")
    @transaction.atomic
    def enregistrer(self, request):
        membre = getattr(request, "membre_entreprise", None)
        if not membre:
            return Response(
                {"ok": False, "detail": "Entreprise active introuvable."},
                status=status.HTTP_403_FORBIDDEN,
            )
        entreprise = membre.entreprise
        data = request.data if isinstance(request.data, dict) else {}

        raw_id = str(data.get("id") or "").strip()[:80]
        code = str(data.get("code") or "").strip().upper()[:32]
        name = str(data.get("name") or "").strip()[:120]
        if not code or not name:
            return Response(
                {"ok": False, "detail": "Le code et le nom de la taxe sont obligatoires."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        raw_rate = data.get("ratePercent", data.get("rate_percent", 0))
        try:
            rate_percent = decimal.Decimal(str(raw_rate).replace(",", "."))
        except (decimal.InvalidOperation, TypeError, ValueError):
            return Response(
                {"ok": False, "detail": "Le taux (%) indiqué est invalide."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not rate_percent.is_finite() or rate_percent < 0 or rate_percent > 100:
            return Response(
                {"ok": False, "detail": "Le taux (%) doit être compris entre 0 et 100."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        rate_percent = rate_percent.quantize(decimal.Decimal("0.001"))

        is_withholding = bool(data.get("isWithholding", data.get("is_withholding", False)))
        is_compound = bool(data.get("isCompound", data.get("is_compound", False)))
        is_active = bool(data.get("isActive", data.get("is_active", True)))

        scope = str(data.get("scope") or TauxTaxe.Portee.LES_DEUX).strip()
        if scope not in TauxTaxe.Portee.values:
            return Response(
                {"ok": False, "detail": "La portée du taux de taxe est invalide."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        default_cat = TauxTaxe.Categorie.RETENUE if is_withholding else TauxTaxe.Categorie.TCA
        category = str(data.get("category") or default_cat).strip()
        if category not in TauxTaxe.Categorie.values:
            return Response(
                {"ok": False, "detail": "La catégorie de taxe est invalide."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        snapshot, _ = EspaceSnapshot.objects.select_for_update().get_or_create(
            id=1,
            defaults={"payload": {"version": 3, "schemaVersion": 3, "companies": {}}},
        )
        payload = deepcopy(snapshot.payload) if isinstance(snapshot.payload, dict) else {}
        companies = payload.get("companies")
        if not isinstance(companies, dict):
            companies = {}
            payload["companies"] = companies
        cid = str(entreprise.id)
        company = companies.get(cid)
        if not isinstance(company, dict):
            company = {"settings": {"id": cid, "name": entreprise.name}, "taxRates": [], "auditLogs": []}
            companies[cid] = company
        tax_rates = company.get("taxRates")
        if not isinstance(tax_rates, list):
            tax_rates = []
            company["taxRates"] = tax_rates

        snap_idx = None
        snap_existing = None
        if raw_id:
            for idx, item in enumerate(tax_rates):
                if isinstance(item, dict) and str(item.get("id") or "") == raw_id:
                    snap_idx = idx
                    snap_existing = item
                    break

        taux_sql = None
        if raw_id:
            try:
                uid = uuid.UUID(raw_id)
                taux_sql = TauxTaxe.objects.filter(entreprise=entreprise, id=uid).first()
            except (ValueError, TypeError, AttributeError):
                taux_sql = None
        if taux_sql is None and isinstance(snap_existing, dict):
            ancien_code = str(snap_existing.get("code") or "").strip()
            if ancien_code:
                taux_sql = TauxTaxe.objects.filter(entreprise=entreprise, code__iexact=ancien_code).first()

        est_creation = snap_existing is None and taux_sql is None

        existing_snap_id = str(snap_existing.get("id")) if isinstance(snap_existing, dict) else ""
        conflit_snapshot = any(
            isinstance(item, dict)
            and str(item.get("code") or "").strip().upper() == code
            and (est_creation or str(item.get("id") or "") != existing_snap_id)
            for item in tax_rates
        )
        conflit_sql_qs = TauxTaxe.objects.filter(entreprise=entreprise, code__iexact=code)
        if taux_sql is not None:
            conflit_sql_qs = conflit_sql_qs.exclude(id=taux_sql.id)
        if conflit_snapshot or conflit_sql_qs.exists():
            return Response(
                {"ok": False, "detail": f"Un taux de taxe avec le code « {code} » existe déjà."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        fallback_col = "2420" if is_withholding else "2410"
        fallback_ded = "1420" if is_withholding else "1410"
        raw_col_id = str(
            data.get("collectedAccountId")
            or (snap_existing.get("collectedAccountId") if isinstance(snap_existing, dict) else "")
            or ""
        )
        raw_ded_id = str(
            data.get("deductibleAccountId")
            or (snap_existing.get("deductibleAccountId") if isinstance(snap_existing, dict) else "")
            or ""
        )
        raw_col_code = str(data.get("collectedAccountCode") or data.get("collected_account_code") or "")
        raw_ded_code = str(data.get("deductibleAccountCode") or data.get("deductible_account_code") or "")
        collected_account_id, collected_account_code = self._resoudre_compte_taxe(
            company, raw_col_id, raw_col_code, fallback_col
        )
        deductible_account_id, deductible_account_code = self._resoudre_compte_taxe(
            company, raw_ded_id, raw_ded_code, fallback_ded
        )

        avant_valeurs = self._valeurs_json_sures(model_to_dict(taux_sql)) if taux_sql is not None else (
            deepcopy(snap_existing) if isinstance(snap_existing, dict) else {}
        )

        if taux_sql is not None:
            taux_sql.code = code
            taux_sql.name = name
            taux_sql.rate_percent = rate_percent
            taux_sql.scope = scope
            taux_sql.category = category
            taux_sql.is_compound = is_compound
            taux_sql.is_withholding = is_withholding
            taux_sql.collected_account_code = collected_account_code
            taux_sql.deductible_account_code = deductible_account_code
            taux_sql.is_active = is_active
            taux_sql.save()
        else:
            taux_sql = TauxTaxe.objects.create(
                entreprise=entreprise,
                code=code,
                name=name,
                rate_percent=rate_percent,
                scope=scope,
                category=category,
                is_compound=is_compound,
                is_withholding=is_withholding,
                collected_account_code=collected_account_code,
                deductible_account_code=deductible_account_code,
                is_active=is_active,
            )

        rate_clean = (
            int(rate_percent)
            if rate_percent == rate_percent.to_integral_value()
            else float(rate_percent)
        )
        snap_id_final = existing_snap_id if existing_snap_id else str(taux_sql.id)
        tax_rate_obj = {
            "id": snap_id_final,
            "code": taux_sql.code,
            "name": taux_sql.name,
            "ratePercent": rate_clean,
            "scope": taux_sql.scope,
            "category": taux_sql.category,
            "isCompound": taux_sql.is_compound,
            "isWithholding": taux_sql.is_withholding,
            "collectedAccountId": collected_account_id,
            "deductibleAccountId": deductible_account_id,
            "isActive": taux_sql.is_active,
        }
        if snap_idx is not None:
            tax_rates[snap_idx] = tax_rate_obj
        else:
            tax_rates.append(tax_rate_obj)

        now_iso = timezone.now().isoformat()
        action_audit = JournalAudit.Action.CREATION if est_creation else JournalAudit.Action.MODIFICATION
        statut_label = "actif" if taux_sql.is_active else "inactif"
        resume_apres = f"{rate_clean} % · {taux_sql.scope} · {statut_label}"

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=membre.role,
            action=action_audit,
            entity_type="Taux de taxe",
            entity_id=str(taux_sql.id),
            entity_label=f"{taux_sql.code} — {taux_sql.name}",
            before_summary="Avant configuration taxe" if not est_creation else "",
            after_summary=resume_apres,
            before_values_json=avant_valeurs,
            after_values_json=self._valeurs_json_sures(model_to_dict(taux_sql)),
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )

        audit_snap_entry = {
            "id": f"aud_{uuid.uuid4().hex[:10]}",
            "timestamp": now_iso,
            "userId": str(request.user.id),
            "userName": request.user.full_name or request.user.email,
            "userRole": membre.role,
            "action": action_audit,
            "entityType": "Taux de taxe",
            "entityId": snap_id_final,
            "entityLabel": f"{taux_sql.code} — {taux_sql.name}",
            "afterSummary": resume_apres,
        }
        audit_logs = company.get("auditLogs")
        if not isinstance(audit_logs, list):
            audit_logs = []
        audit_logs.insert(0, audit_snap_entry)
        company["auditLogs"] = audit_logs
        companies[cid] = company
        payload["companies"] = companies
        snapshot.payload = payload
        snapshot.save(update_fields=["payload", "updated_at"])

        return Response(
            {
                "ok": True,
                "created": est_creation,
                "taxRate": tax_rate_obj,
                "auditLog": audit_snap_entry,
            },
            status=status.HTTP_201_CREATED if est_creation else status.HTTP_200_OK,
        )


class DeclarationTaxeViewSet(BaseEntrepriseViewSet):
    queryset = DeclarationTaxe.objects.all()
    serializer_class = DeclarationTaxeSerializer
    roles_autorises = ROLES_COMPTABILITE_ET_EXTERNE


class JournalAuditViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = JournalAudit.objects.all()
    serializer_class = JournalAuditSerializer
    permission_classes = [EstMembreEntreprise]
    roles_autorises = ROLES_COMPTABILITE_ET_EXTERNE

    def get_queryset(self):
        return super().get_queryset().filter(entreprise=self.request.membre_entreprise.entreprise)


class PieceJointeViewSet(BaseEntrepriseViewSet):
    queryset = PieceJointe.objects.all()
    serializer_class = PieceJointeSerializer


class IntegrationExterneViewSet(BaseEntrepriseViewSet):
    queryset = IntegrationExterne.objects.all()
    serializer_class = IntegrationExterneSerializer
    roles_autorises = ROLES_ADMINISTRATION

    def _refuser_autre_entreprise(self, request, entreprise_id):
        membre = getattr(request, "membre_entreprise", None)
        if not membre or not entreprise_id:
            return Response({"detail": "Entreprise introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if str(membre.entreprise_id) != str(entreprise_id):
            return Response({"detail": "Accès refusé à cette entreprise."}, status=status.HTTP_403_FORBIDDEN)
        if membre.role not in ROLES_ADMINISTRATION:
            return Response(
                {"detail": "Seuls les propriétaires et administrateurs peuvent gérer une intégration."},
                status=status.HTTP_403_FORBIDDEN,
            )
        return None

    def _valider_url_externe(self, endpoint_url):
        try:
            URLValidator(schemes=["http", "https"])(endpoint_url)
        except DjangoValidationError:
            return "L’adresse de l’intégration doit être une URL HTTP ou HTTPS valide."
        parsed = urlparse(endpoint_url)
        if parsed.username or parsed.password:
            return "Les identifiants ne sont pas autorisés dans l’adresse de l’intégration."
        try:
            adresses = {item[4][0] for item in socket.getaddrinfo(parsed.hostname, parsed.port or None)}
        except (socket.gaierror, OSError):
            return "Impossible de résoudre le nom d’hôte de l’intégration."
        for adresse in adresses:
            try:
                ip = ipaddress.ip_address(adresse)
            except ValueError:
                continue
            if not ip.is_global:
                return "Résolution DNS bloquée : cible vers une adresse privée ou non routable."
        return None

    @action(detail=False, methods=["post"], url_path="configurer")
    def configurer(self, request):
        entreprise_id = str(
            request.data.get("companyId")
            or request.headers.get("X-Company-Id")
            or ""
        ).strip()
        refus = self._refuser_autre_entreprise(request, entreprise_id)
        if refus:
            return refus

        integration_id = str(request.data.get("integrationId") or "").strip()
        integration = IntegrationExterne.objects.filter(
            entreprise=request.membre_entreprise.entreprise,
            id=integration_id,
        ).first()
        if not integration:
            return Response({"detail": "Intégration introuvable."}, status=status.HTTP_404_NOT_FOUND)

        mode = str(request.data.get("mode") or integration.mode or "simulation").strip()
        if mode not in {"simulation", "api", "webhook"}:
            mode = "simulation"
        endpoint_url = str(request.data.get("endpointUrl") or "").strip()
        if mode in {"api", "webhook"}:
            endpoint_url = endpoint_url.strip()
            erreur_url = self._valider_url_externe(endpoint_url)
            if erreur_url:
                return Response(
                    {"detail": erreur_url},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        clear_secret = bool(request.data.get("clearSecret"))
        api_key = str(request.data.get("apiKey") or "").strip()
        if clear_secret:
            integration.encrypted_api_key = ""
            integration.api_key_hint = ""
        elif api_key:
            integration.encrypted_api_key = chiffrer_secret(api_key)
            integration.api_key_hint = f"••••{api_key[-4:]}"

        integration.mode = mode
        integration.endpoint_url = "" if mode == "simulation" else endpoint_url
        integration.sync_frequency = str(request.data.get("syncFrequency") or integration.sync_frequency).strip()
        integration.sandbox_mode = bool(request.data.get("sandboxMode", integration.sandbox_mode))
        integration.status = (
            "déconnectée" if mode == "simulation" else "connectée"
        )
        maintenant = timezone.now()
        integration.sync_logs = [
            {
                "date": maintenant.isoformat(),
                "message": (
                    "Configuration enregistrée en mode simulation locale."
                    if mode == "simulation"
                    else f"Configuration {mode.upper()} enregistrée."
                ),
                "status": "info",
            },
            *(
                log
                for log in (integration.sync_logs if isinstance(integration.sync_logs, list) else [])
                if isinstance(log, dict)
            )
        ][:25]
        integration.save()
        return Response(
            {"ok": True, "integration": IntegrationExterneSerializer(integration).data},
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["post"], url_path="tester")
    def tester(self, request):
        entreprise_id = str(
            request.data.get("companyId")
            or request.headers.get("X-Company-Id")
            or ""
        ).strip()
        refus = self._refuser_autre_entreprise(request, entreprise_id)
        if refus:
            return refus

        integration_id = str(request.data.get("integrationId") or "").strip()
        integration = IntegrationExterne.objects.filter(
            entreprise=request.membre_entreprise.entreprise,
            id=integration_id,
        ).first()
        if not integration:
            return Response({"detail": "Intégration introuvable."}, status=status.HTTP_404_NOT_FOUND)

        maintenant = timezone.now()
        if integration.mode == "simulation":
            message = "Test simulé localement : aucun flux externe réel n’a été contacté."
            integration.last_sync_at = maintenant
            integration.last_test_at = maintenant
            integration.last_test_status = "simule"
            integration.last_test_message = message
            integration.sync_logs = [
                {"date": maintenant.isoformat(), "message": message, "status": "succès"},
                *(integration.sync_logs if isinstance(integration.sync_logs, list) else [])
            ][:25]
            integration.save()
            return Response(
                {
                    "ok": True,
                    "simulated": True,
                    "message": message,
                    "integration": IntegrationExterneSerializer(integration).data,
                }
            )

        if not integration.endpoint_url:
            return Response(
                {"detail": "Aucune adresse d’intégration n’est configurée."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        erreur_url = self._valider_url_externe(integration.endpoint_url)
        if erreur_url:
            return Response({"detail": erreur_url}, status=status.HTTP_400_BAD_REQUEST)
        try:
            import requests

            headers = {"User-Agent": "ClairLivre-Integration-Check/1.0"}
            secret = dechiffrer_secret(integration.encrypted_api_key)
            if secret:
                headers["Authorization"] = f"Bearer {secret}"
            reponse = requests.get(
                integration.endpoint_url,
                headers=headers,
                timeout=4.5,
                allow_redirects=False,
            )
            test_ok = reponse.status_code in {200, 201, 202, 204, 401, 405}
            message = (
                f"Endpoint joignable (HTTP {reponse.status_code})."
                if test_ok
                else f"Réponse distante HTTP {reponse.status_code}."
            )
        except requests.RequestException:
            test_ok = False
            message = "Échec de connexion réseau : l’intégration est indisponible ou l’adresse est inaccessible."

        integration.last_test_at = maintenant
        integration.last_test_status = "ok" if test_ok else "erreur"
        integration.last_test_message = message
        integration.status = "connectée" if test_ok else integration.status
        integration.last_sync_at = maintenant if test_ok else integration.last_sync_at
        integration.sync_logs = [
            {"date": maintenant.isoformat(), "message": message, "status": "succès" if test_ok else "erreur"},
            *(integration.sync_logs if isinstance(integration.sync_logs, list) else [])
        ][:25]
        integration.save()
        response_status = status.HTTP_200_OK if test_ok else status.HTTP_502_BAD_GATEWAY
        return Response(
            {
                "ok": test_ok,
                "simulated": False,
                "message": message,
                "integration": IntegrationExterneSerializer(integration).data,
                **({} if test_ok else {"error": message}),
            },
            status=response_status,
        )


class RegleAutomatisationViewSet(BaseEntrepriseViewSet):
    queryset = RegleAutomatisation.objects.all()
    serializer_class = RegleAutomatisationSerializer
    roles_autorises = ROLES_ADMINISTRATION
