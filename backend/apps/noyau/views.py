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
from rest_framework.exceptions import PermissionDenied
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
    construire_settings_snapshot_depuis_sql,
    construire_superuser_snapshot,
    construire_utilisateur_snapshot,
    construire_workspace_minimal_superuser,
    enregistrer_entreprise_dans_snapshot,
    synchroniser_entreprise_snapshot_depuis_sql,
    synchroniser_langue_utilisateur_depuis_snapshot,
    valider_avatar_data_url,
)
from .services_abonnement import (
    assurer_forfaits_par_defaut,
    calculer_devis_souscription,
    creer_abonnement_initial_entreprise,
    est_abonnement_entreprise_verrouille,
    evaluer_eligibilite_essai,
    resoudre_choix_depuis_legacy,
    verifier_absence_falsification_montant,
)
from .services_audit import verifier_chaine_audit
from .validations_dates import valider_dates_snapshot
from .views_notifications import (
    calculer_alertes_paiements_en_attente,
    charger_cles_notifications_lues,
)
from .models import (
    AbonnementEntreprise,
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
    PlanAbonnement,
    RegleAutomatisation,
    TauxChange,
    TauxTaxe,
)
from .isolation import MixinIsolationEntreprise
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


class BaseEntrepriseViewSet(MixinIsolationEntreprise, viewsets.ModelViewSet):
    """Isole systématiquement les requêtes et créations sur l'entreprise active."""

    permission_classes = [EstMembreEntreprise]

    def perform_create(self, serializer):
        self._verifier_permission_isolation()
        entreprise = self.obtenir_entreprise_active()
        instance = serializer.save(entreprise=entreprise)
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
        with transaction.atomic():
            serializer.save()
            if "default_currency" in serializer.validated_data:
                PlanAbonnement.objects.exclude(currency=cfg.default_currency).update(
                    currency=cfg.default_currency,
                    updated_at=timezone.now(),
                )
            if "default_trial_days" in serializer.validated_data:
                plan_gratuit = PlanAbonnement.objects.filter(code="gratuit_limite").first()
                if plan_gratuit and plan_gratuit.trial_duration_days != cfg.default_trial_days:
                    plan_gratuit.trial_duration_days = cfg.default_trial_days
                    plan_gratuit.save(update_fields=["trial_duration_days", "updated_at"])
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
        a_acces_plateforme = bool(
            request.user.is_superuser or (getattr(request.user, "platform_role", "") or "")
        )
        if a_acces_plateforme and not entreprises_autorisees:
            next_route = "admin-plateforme"
        elif not entreprises_autorisees:
            next_route = "creer-entreprise"
        elif pending_payment_alerts:
            next_route = "abonnement"
        else:
            next_route = "tableau-de-bord"

        return Response(
            {
                "authenticated": True,
                "currentUserId": str(request.user.id),
                "currentUserName": request.user.full_name or request.user.email,
                "currentUserEmail": request.user.email or "",
                "currentUserAvatarDataUrl": (getattr(request.user, "avatar_data_url", "") or "").strip(),
                "currentUserGooglePictureUrl": (getattr(request.user, "google_picture_url", "") or "").strip(),
                "currentUserRole": role_courant,
                "isSuperuser": bool(request.user.is_superuser),
                "isStaff": bool(request.user.is_staff),
                "attachedCompaniesCount": len(entreprises_autorisees),
                "nextRoute": next_route,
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
        for cid, comp_val in companies_demandees.items():
            membre_courant = entreprises_autorisees.get(cid)
            if not membre_courant or not isinstance(comp_val, dict):
                continue
            if not (request.user.is_superuser or membre_courant.role in {"Propriétaire", "Administrateur"}):
                continue
            settings_comp = comp_val.get("settings")
            if isinstance(settings_comp, dict):
                ent_sql = membre_courant.entreprise
                update_fields_ent: list[str] = []
                if "logoDataUrl" in settings_comp:
                    ok_logo, logo_valide, _ = valider_avatar_data_url(settings_comp.get("logoDataUrl") or "")
                    if ok_logo and logo_valide != (ent_sql.logo_data_url or ""):
                        ent_sql.logo_data_url = logo_valide
                        update_fields_ent.append("logo_data_url")
                champs_texte = {
                    "name": ("name", 180),
                    "sector": ("sector", 80),
                    "countryCode": ("country_code", 8),
                    "country": ("country", 120),
                    "city": ("city", 120),
                    "address": ("address", 255),
                    "phone": ("phone", 60),
                    "email": ("email", 254),
                    "nif": ("nif", 80),
                    "registreCommerce": ("registre_commerce", 80),
                    "primaryCurrency": ("primary_currency", 3),
                    "locale": ("locale", 20),
                    "language": ("language", 8),
                    "timezone": ("timezone", 64),
                    "dateFormat": ("date_format", 20),
                    "countryPackCode": ("country_pack_code", 32),
                    "accountingStandard": ("accounting_standard", 32),
                    "taxIdLabel": ("tax_id_label", 40),
                    "indirectTaxLabel": ("indirect_tax_label", 40),
                    "taxAuthorityName": ("tax_authority_name", 80),
                    "fiscalYearLabel": ("fiscal_year_label", 80),
                    "costingMethod": ("costing_method", 16),
                    "invoicePrefix": ("invoice_prefix", 20),
                    "quotePrefix": ("quote_prefix", 20),
                    "billPrefix": ("bill_prefix", 20),
                    "brandColor": ("brand_color", 20),
                }
                for cle_camel, (champ_sql, max_len) in champs_texte.items():
                    if cle_camel in settings_comp and isinstance(settings_comp.get(cle_camel), str):
                        val_txt = settings_comp[cle_camel].strip()[:max_len]
                        if cle_camel == "name" and not val_txt:
                            continue
                        if getattr(ent_sql, champ_sql, None) != val_txt:
                            setattr(ent_sql, champ_sql, val_txt)
                            update_fields_ent.append(champ_sql)
                for cle_camel, champ_sql in (
                    ("defaultInvoiceTerms", "default_invoice_terms"),
                    ("defaultLegalMentions", "default_legal_mentions"),
                ):
                    if cle_camel in settings_comp and isinstance(settings_comp.get(cle_camel), str):
                        val_long = settings_comp[cle_camel]
                        if getattr(ent_sql, champ_sql, None) != val_long:
                            setattr(ent_sql, champ_sql, val_long)
                            update_fields_ent.append(champ_sql)
                if isinstance(settings_comp.get("secondaryCurrencies"), list):
                    sec = [str(x).strip().upper()[:3] for x in settings_comp["secondaryCurrencies"] if str(x).strip()]
                    if sec != list(ent_sql.secondary_currencies or []):
                        ent_sql.secondary_currencies = sec
                        update_fields_ent.append("secondary_currencies")
                if "fiscalYearStartMonth" in settings_comp:
                    try:
                        m_start = int(settings_comp["fiscalYearStartMonth"])
                        if 1 <= m_start <= 12 and m_start != ent_sql.fiscal_year_start_month:
                            ent_sql.fiscal_year_start_month = m_start
                            update_fields_ent.append("fiscal_year_start_month")
                    except (TypeError, ValueError):
                        pass
                if "expenseApprovalThresholdCents" in settings_comp:
                    try:
                        seuil = max(0, int(settings_comp["expenseApprovalThresholdCents"]))
                        if seuil != ent_sql.expense_approval_threshold_cents:
                            ent_sql.expense_approval_threshold_cents = seuil
                            update_fields_ent.append("expense_approval_threshold_cents")
                    except (TypeError, ValueError):
                        pass
                if isinstance(settings_comp.get("onboardingCompleted"), bool):
                    if settings_comp["onboardingCompleted"] != ent_sql.onboarding_completed:
                        ent_sql.onboarding_completed = settings_comp["onboardingCompleted"]
                        update_fields_ent.append("onboarding_completed")
                if isinstance(settings_comp.get("onboardingSteps"), dict):
                    if settings_comp["onboardingSteps"] != (ent_sql.onboarding_steps or {}):
                        ent_sql.onboarding_steps = settings_comp["onboardingSteps"]
                        update_fields_ent.append("onboarding_steps")
                if update_fields_ent:
                    ent_sql.save(update_fields=list(dict.fromkeys(update_fields_ent)))
        payload_portee = {**payload_stocke, "companies": companies_demandees}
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


class PreferencesOperationnellesView(APIView):
    """Persiste la configuration des modes de paiement POS et les préférences d'alertes de l'entreprise active."""

    permission_classes = [EstMembreEntreprise]
    roles_autorises = ROLES_ADMINISTRATION

    @transaction.atomic
    def post(self, request):
        membre = request.membre_entreprise
        if membre.role not in ROLES_ADMINISTRATION and not getattr(request.user, "is_superuser", False):
            return Response(
                {"ok": False, "detail": "Accès réservé à l'administration de l'entreprise."},
                status=status.HTTP_403_FORBIDDEN,
            )
        entreprise = Entreprise.objects.select_for_update().get(pk=membre.entreprise_id)
        body = request.data if isinstance(request.data, dict) else {}
        changements: list[str] = []

        if "posPaymentMethodsConfig" in body:
            raw_list = body.get("posPaymentMethodsConfig")
            if not isinstance(raw_list, list):
                return Response({"ok": False, "detail": "Configuration des modes de paiement invalide."}, status=status.HTTP_400_BAD_REQUEST)
            clean_list = []
            for item in raw_list[:20]:
                if not isinstance(item, dict):
                    continue
                method = str(item.get("method") or "").strip().lower()[:32]
                if not method:
                    continue
                is_enabled = True if method == "especes" else bool(item.get("isEnabled", True))
                fee_raw = item.get("feePercent", 0)
                try:
                    fee_pct = max(0.0, min(50.0, float(fee_raw or 0)))
                except (TypeError, ValueError):
                    fee_pct = 0.0
                clean_list.append(
                    {
                        "method": method,
                        "label": str(item.get("label") or method)[:80],
                        "isEnabled": is_enabled,
                        "requiresReference": bool(item.get("requiresReference", False)),
                        "feePercent": round(fee_pct, 2),
                    }
                )
            entreprise.pos_payment_methods_config = clean_list
            changements.append("modes de paiement POS")

        if "notificationPreferences" in body:
            raw_prefs = body.get("notificationPreferences")
            if not isinstance(raw_prefs, dict):
                return Response({"ok": False, "detail": "Préférences d'alertes invalides."}, status=status.HTTP_400_BAD_REQUEST)
            entreprise.notification_preferences = {
                "stockAlerts": bool(raw_prefs.get("stockAlerts", True)),
                "cashDiscrepancyAlerts": bool(raw_prefs.get("cashDiscrepancyAlerts", True)),
                "purchasingAlerts": bool(raw_prefs.get("purchasingAlerts", True)),
                "overdueAlerts": bool(raw_prefs.get("overdueAlerts", True)),
                "bankAlerts": bool(raw_prefs.get("bankAlerts", True)),
                "hrTaxAlerts": bool(raw_prefs.get("hrTaxAlerts", True)),
            }
            changements.append("préférences d'alertes")

        if changements:
            entreprise.save(update_fields=["pos_payment_methods_config", "notification_preferences"])
            snap, payload, comp_snap = charger_snapshot_verrouille(entreprise.id)
            if snap is not None and isinstance(comp_snap, dict):
                settings_snap = dict(comp_snap.get("settings") or {})
                settings_snap["posPaymentMethodsConfig"] = entreprise.pos_payment_methods_config
                settings_snap["notificationPreferences"] = entreprise.notification_preferences
                comp_snap["settings"] = settings_snap
                sauvegarder_company_snapshot(snap, payload, entreprise.id, comp_snap)
            JournalAudit.enregistrer_scelle(
                entreprise=entreprise,
                user_id=str(request.user.id),
                user_name=request.user.full_name or request.user.email,
                user_role=membre.role,
                action=JournalAudit.Action.MODIFICATION,
                entity_type="Préférences opérationnelles",
                entity_id=str(entreprise.id),
                entity_label=entreprise.name,
                after_summary=", ".join(changements),
            )

        return Response(
            {
                "ok": True,
                "posPaymentMethodsConfig": entreprise.pos_payment_methods_config,
                "notificationPreferences": entreprise.notification_preferences,
            }
        )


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

    _ENTREPRISE_CAMEL_MAP = {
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
        "costingMethod": "costing_method",
        "expenseApprovalThresholdCents": "expense_approval_threshold_cents",
        "invoicePrefix": "invoice_prefix",
        "quotePrefix": "quote_prefix",
        "billPrefix": "bill_prefix",
        "defaultInvoiceTerms": "default_invoice_terms",
        "defaultLegalMentions": "default_legal_mentions",
        "brandColor": "brand_color",
        "logoDataUrl": "logo_data_url",
        "onboardingCompleted": "onboarding_completed",
        "onboardingSteps": "onboarding_steps",
    }

    def _normaliser_payload_entreprise(self, raw_data):
        data = dict(raw_data) if isinstance(raw_data, dict) else raw_data
        if isinstance(data, dict):
            for camel, snake in self._ENTREPRISE_CAMEL_MAP.items():
                if camel in data and snake not in data:
                    data[snake] = data.pop(camel)
            if "logo_data_url" in data:
                ok_logo, logo_valide, err_logo = valider_avatar_data_url(data.get("logo_data_url"))
                if not ok_logo:
                    raise DjangoValidationError({"logo_data_url": err_logo})
                data["logo_data_url"] = logo_valide
        return data

    def create(self, request, *args, **kwargs):
        from apps.utilisateurs.models import MembreEntreprise

        data = self._normaliser_payload_entreprise(request.data)
        choix_forfait_fourni = any(
            str(data.get(field) or "").strip()
            for field in ("plan_code", "planCode", "plan_tier", "planTier")
        )
        if not choix_forfait_fourni:
            return Response(
                {
                    "detail": "Veuillez choisir un forfait avant de créer l’entreprise.",
                    "code": "plan_required",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        plan_code, modality, billing_cycle = resoudre_choix_depuis_legacy(
            plan_code=data.get("plan_code") or data.get("planCode"),
            plan_tier=data.get("plan_tier") or data.get("planTier"),
            modality=data.get("modality"),
            billing_cycle=data.get("billing_cycle") or data.get("billingCycle"),
        )
        plan = next(
            (
                item
                for item in assurer_forfaits_par_defaut()
                if item.code.lower() == plan_code.lower() and item.is_active
            ),
            None,
        )
        if plan is None:
            return Response(
                {"detail": "Le forfait sélectionné est introuvable ou inactif."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            devis = calculer_devis_souscription(
                plan=plan,
                modality=modality,
                billing_cycle=billing_cycle,
            )
            verifier_absence_falsification_montant(
                request.data, devis["immediateAmountCents"]
            )
            if devis["modality"] == "achat" and not devis["pricingConfigured"]:
                raise ValueError(
                    "Le tarif commercial de l'achat immédiat n'est pas encore configuré par l'administrateur."
                )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        plan_tier = (
            MembreEntreprise.Formule.GRATUIT_LIMITE
            if plan.is_free
            else (
                MembreEntreprise.Formule.ESSAI_30J
                if devis["modality"] == "essai"
                else MembreEntreprise.Formule.PRO
            )
        )
        serializer = self.get_serializer(data=data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                entreprise = serializer.save()
                if (
                    not request.user.is_superuser
                    and (plan.is_free or devis["modality"] == "essai")
                ):
                    eligibilite = evaluer_eligibilite_essai(
                        entreprise, None, request.user
                    )
                    if not eligibilite["eligible"]:
                        raise PermissionDenied(eligibilite["message"])

                MembreEntreprise.objects.get_or_create(
                    utilisateur=request.user,
                    entreprise=entreprise,
                    defaults={
                        "role": MembreEntreprise.Role.PROPRIETAIRE,
                        "plan_tier": plan_tier,
                        "is_active": True,
                    },
                )
                idempotency_key = (
                    data.get("idempotency_key")
                    or data.get("idempotencyKey")
                    or request.headers.get("X-Idempotency-Key")
                    or ""
                ).strip() or None
                abonnement, paiement, _ = creer_abonnement_initial_entreprise(
                    entreprise=entreprise,
                    plan=plan,
                    modality=devis["modality"],
                    billing_cycle=devis["billingCycle"],
                    actor_user_id=str(request.user.id),
                    actor_name=getattr(request.user, "full_name", "")
                    or getattr(request.user, "username", ""),
                    customer_email=getattr(request.user, "email", "") or "",
                    idempotency_key=idempotency_key,
                    utilisateur=request.user,
                )
                request.user.last_active_company = entreprise
                request.user.save(update_fields=["last_active_company"])
                workspace = enregistrer_entreprise_dans_snapshot(
                    entreprise,
                    request.user,
                    role=MembreEntreprise.Role.PROPRIETAIRE,
                    plan_tier=plan_tier,
                    abonnement=abonnement,
                    paiement=paiement,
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
        try:
            from .services_abonnement import envoyer_email_bienvenue_entreprise

            envoyer_email_bienvenue_entreprise(
                entreprise,
                getattr(request.user, "email", "") or "",
                getattr(request.user, "full_name", "") or getattr(request.user, "username", "") or "",
            )
        except Exception:
            logging.getLogger("clairlivre.noyau").warning(
                "Échec non bloquant de l'envoi du courriel de bienvenue pour l'entreprise %s",
                entreprise.id,
                exc_info=True,
            )
        nb_dossiers = request.user.appartenances.filter(is_active=True).count()
        headers = self.get_success_headers(serializer.data)
        next_route = (
            "abonnement"
            if abonnement.status
            == AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT
            else "tableau-de-bord"
        )
        return Response(
            {
                **serializer.data,
                "ok": True,
                "companyId": str(entreprise.id),
                "attachedCompaniesCount": nb_dossiers,
                "nextRoute": next_route,
                "workspace": workspace,
            },
            status=status.HTTP_201_CREATED,
            headers=headers,
        )

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        try:
            data = self._normaliser_payload_entreprise(request.data)
        except DjangoValidationError as exc:
            return Response(
                getattr(exc, "message_dict", {"detail": str(exc)}),
                status=status.HTTP_400_BAD_REQUEST,
            )
        serializer = self.get_serializer(instance, data=data, partial=partial)
        serializer.is_valid(raise_exception=True)
        self.perform_update(serializer)
        return Response(serializer.data)

    def perform_update(self, serializer):
        ancien_seuil = serializer.instance.expense_approval_threshold_cents
        entreprise = serializer.save()
        with transaction.atomic():
            snap = EspaceSnapshot.objects.select_for_update().filter(id=1).first()
            if snap and isinstance(snap.payload, dict):
                companies = snap.payload.get("companies")
                cid = str(entreprise.id)
                if isinstance(companies, dict) and isinstance(companies.get(cid), dict):
                    payload_maj = deepcopy(snap.payload)
                    comp = payload_maj["companies"][cid]
                    comp["settings"] = construire_settings_snapshot_depuis_sql(
                        entreprise,
                        comp.get("settings") if isinstance(comp.get("settings"), dict) else None,
                    )
                    snap.payload = payload_maj
                    snap.save(update_fields=["payload", "updated_at"])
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


class _MixinNormalisationEtSyncNoyau:
    """Normalise les clés camelCase et synchronise le snapshot depuis MySQL après mutation."""

    camel_map: dict[str, str] = {}
    snapshot_key: str = ""

    def _normaliser(self, brut):
        data = dict(brut) if isinstance(brut, dict) else {}
        for camel, snake in self.camel_map.items():
            if camel in data and snake not in data:
                data[snake] = data.pop(camel)
        return data

    def create(self, request, *args, **kwargs):
        data = self._normaliser(request.data)
        serializer = self.get_serializer(data=data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
            instance = serializer.save(entreprise=entreprise)
            self._journaliser_piece("création", instance)
            synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(self.get_serializer(instance).data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        data = self._normaliser(request.data)
        serializer = self.get_serializer(instance, data=data, partial=partial)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
            avant = self._valeurs_json_sures(model_to_dict(instance))
            instance = serializer.save()
            self._journaliser_piece("modification", instance, before_values=avant)
            synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(self.get_serializer(instance).data)

    @transaction.atomic
    def perform_destroy(self, instance):
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        suppr = {self.snapshot_key: {id_suppr}} if self.snapshot_key else None
        synchroniser_entreprise_snapshot_depuis_sql(entreprise, supprimer_cles=suppr)


class EtablissementViewSet(_MixinNormalisationEtSyncNoyau, BaseEntrepriseViewSet):
    queryset = Etablissement.objects.all()
    serializer_class = EtablissementSerializer
    roles_autorises = ROLES_ADMINISTRATION
    camel_map = {"isDefault": "is_default", "isActive": "is_active"}
    snapshot_key = "locations"


class EntrepotViewSet(_MixinNormalisationEtSyncNoyau, BaseEntrepriseViewSet):
    queryset = Entrepot.objects.all()
    serializer_class = EntrepotSerializer
    roles_autorises = ROLES_ADMINISTRATION
    camel_map = {"locationId": "location", "isDefault": "is_default", "isActive": "is_active"}
    snapshot_key = "warehouses"


class CentreCoutViewSet(_MixinNormalisationEtSyncNoyau, BaseEntrepriseViewSet):
    queryset = CentreCout.objects.all()
    serializer_class = CentreCoutSerializer
    roles_autorises = ROLES_COMPTABILITE
    camel_map = {"isActive": "is_active"}
    snapshot_key = "costCenters"


class TauxChangeViewSet(_MixinNormalisationEtSyncNoyau, BaseEntrepriseViewSet):
    queryset = TauxChange.objects.all()
    serializer_class = TauxChangeSerializer
    roles_autorises = ROLES_COMPTABILITE
    camel_map = {"rateToBase": "rate_to_base"}
    snapshot_key = "exchangeRates"

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def enregistrer(self, request):
        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        data = self._normaliser(request.data)
        devise = str(data.get("currency") or "").strip().upper()
        try:
            taux_val = decimal.Decimal(str(data.get("rate_to_base") or "0").replace(",", "."))
        except (decimal.InvalidOperation, TypeError, ValueError):
            return Response({"detail": "Taux de change invalide."}, status=status.HTTP_400_BAD_REQUEST)
        if not devise or len(devise) != 3 or not devise.isalpha():
            return Response({"detail": "Code devise ISO 4217 invalide."}, status=status.HTTP_400_BAD_REQUEST)
        if not taux_val.is_finite() or taux_val <= 0:
            return Response({"detail": "Le taux de change doit être strictement positif."}, status=status.HTTP_400_BAD_REQUEST)

        obj = TauxChange.objects.filter(entreprise=entreprise, currency__iexact=devise).first()
        if obj is not None:
            avant = self._valeurs_json_sures(model_to_dict(obj))
            obj.rate_to_base = taux_val.quantize(decimal.Decimal("0.000001"))
            obj.save(update_fields=["rate_to_base", "updated_at"])
            self._journaliser_piece("modification", obj, before_values=avant)
        else:
            obj = TauxChange.objects.create(
                entreprise=entreprise,
                currency=devise,
                rate_to_base=taux_val.quantize(decimal.Decimal("0.000001")),
            )
            self._journaliser_piece("création", obj)
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(TauxChangeSerializer(obj).data)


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

    @staticmethod
    def _verifier_periode_sans_doublon(declaration):
        doublon = DeclarationTaxe.objects.filter(
            entreprise=declaration.entreprise_id,
            start_date=declaration.start_date,
            end_date=declaration.end_date,
        ).exclude(pk=declaration.pk).exists()
        if doublon:
            return Response(
                {"detail": "Plusieurs déclarations existent pour cette période; réconciliez-les avant de poursuivre."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return None

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def preparer(self, request):
        from apps.achats.models import DocumentAchat
        from apps.ventes.models import DocumentVente
        from apps.ventes.services_stock import charger_snapshot_verrouille, parse_date_iso
        from .validators import convertir_centimes_base_decimal

        entreprise = Entreprise.objects.select_for_update().get(pk=request.membre_entreprise.entreprise_id)
        data = request.data if isinstance(request.data, dict) else {}
        start_raw = data.get("startDate") or data.get("start_date")
        end_raw = data.get("endDate") or data.get("end_date")
        if not start_raw or not end_raw:
            return Response(
                {"detail": "Les dates de début et de fin de période sont obligatoires."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        start_dt = parse_date_iso(start_raw)
        end_dt = parse_date_iso(end_raw)
        if end_dt < start_dt:
            return Response(
                {"detail": "La date de fin doit être postérieure ou égale à la date de début."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        due_raw = data.get("dueDate") or data.get("due_date")
        if due_raw:
            due_dt = parse_date_iso(due_raw)
        else:
            if end_dt.month == 12:
                due_dt = datetime.date(end_dt.year + 1, 1, 15)
            else:
                due_dt = datetime.date(end_dt.year, end_dt.month + 1, 15)

        period_label = str(
            data.get("periodLabel") or data.get("period_label") or f"{start_dt.isoformat()} → {end_dt.isoformat()}"
        ).strip()[:80]
        declarations_periode = list(
            DeclarationTaxe.objects.select_for_update()
            .filter(entreprise=entreprise, start_date=start_dt, end_date=end_dt)
            .order_by("created_at", "id")
        )
        if len(declarations_periode) > 1:
            return Response(
                {"detail": "Plusieurs déclarations préparées existent pour cette période; réconciliez-les avant de poursuivre."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if any(decl.status != DeclarationTaxe.Statut.PREPAREE for decl in declarations_periode):
            return Response(
                {"detail": "Une déclaration existe déjà pour cette période et ne peut pas être remplacée."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        taxable_sales = 0
        tca_collected = 0
        withholding_paid = 0
        sql_sales_nums: set[str] = set()
        for doc in DocumentVente.objects.filter(
            entreprise=entreprise,
            date__gte=start_dt,
            date__lte=end_dt,
        ):
            sql_sales_nums.add(doc.number)
            if doc.type not in ("facture", "recu_vente", "note_credit"):
                continue
            if doc.status in ("brouillon", "annulée"):
                continue
            signe = -1 if doc.type == "note_credit" else 1
            taux = decimal.Decimal(str(doc.exchange_rate or "1"))
            taxable_sales += signe * convertir_centimes_base_decimal(int(doc.subtotal_cents or 0), taux)
            tca_collected += signe * convertir_centimes_base_decimal(int(doc.tax_total_cents or 0), taux)
            withholding_paid += signe * convertir_centimes_base_decimal(int(doc.withholding_cents or 0), taux)

        taxable_purchases = 0
        tca_deductible = 0
        withholding_collected = 0
        sql_purchase_nums: set[str] = set()
        for doc in DocumentAchat.objects.filter(
            entreprise=entreprise,
            date__gte=start_dt,
            date__lte=end_dt,
        ):
            sql_purchase_nums.add(doc.number)
            if doc.type == "bon_commande" or doc.status in ("annulée", "brouillon"):
                continue
            signe = -1 if doc.type == "avoir_fournisseur" else 1
            taux = decimal.Decimal(str(doc.exchange_rate or "1"))
            taxable_purchases += signe * convertir_centimes_base_decimal(int(doc.subtotal_cents or 0), taux)
            tca_deductible += signe * convertir_centimes_base_decimal(int(doc.tax_total_cents or 0), taux)
            withholding_collected += signe * convertir_centimes_base_decimal(int(doc.withholding_cents or 0), taux)

        # Inclure d'éventuelles pièces historiques non migrées du snapshot
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        start_s, end_s = start_dt.isoformat(), end_dt.isoformat()
        for d in comp_snap.get("salesDocuments") or []:
            if not isinstance(d, dict) or d.get("number") in sql_sales_nums:
                continue
            dt_s = str(d.get("date") or "")[:10]
            if not (start_s <= dt_s <= end_s):
                continue
            if d.get("type") not in ("facture", "recu_vente", "note_credit") or d.get("status") in ("brouillon", "annulée"):
                continue
            signe = -1 if d.get("type") == "note_credit" else 1
            taux = decimal.Decimal(str(d.get("exchangeRate") or 1))
            taxable_sales += signe * convertir_centimes_base_decimal(int(d.get("subtotalCents") or 0), taux)
            tca_collected += signe * convertir_centimes_base_decimal(int(d.get("taxTotalCents") or 0), taux)
            withholding_paid += signe * convertir_centimes_base_decimal(int(d.get("withholdingCents") or 0), taux)
        for d in comp_snap.get("purchaseDocuments") or []:
            if not isinstance(d, dict) or d.get("number") in sql_purchase_nums:
                continue
            dt_s = str(d.get("date") or "")[:10]
            if not (start_s <= dt_s <= end_s):
                continue
            if d.get("type") == "bon_commande" or d.get("status") in ("annulée", "brouillon"):
                continue
            signe = -1 if d.get("type") == "avoir_fournisseur" else 1
            taux = decimal.Decimal(str(d.get("exchangeRate") or 1))
            taxable_purchases += signe * convertir_centimes_base_decimal(int(d.get("subtotalCents") or 0), taux)
            tca_deductible += signe * convertir_centimes_base_decimal(int(d.get("taxTotalCents") or 0), taux)
            withholding_collected += signe * convertir_centimes_base_decimal(int(d.get("withholdingCents") or 0), taux)

        net_tca = tca_collected - tca_deductible + withholding_collected - withholding_paid
        net_payable = max(0, net_tca)

        valeurs_apres = {
            "periodLabel": period_label,
            "startDate": start_dt.isoformat(),
            "endDate": end_dt.isoformat(),
            "dueDate": due_dt.isoformat(),
            "taxableSalesCents": taxable_sales,
            "tcaCollectedCents": tca_collected,
            "taxablePurchasesCents": taxable_purchases,
            "tcaDeductibleCents": tca_deductible,
            "withholdingCents": withholding_collected,
            "advancePaymentsCents": withholding_paid,
            "netPayableCents": net_payable,
            "status": DeclarationTaxe.Statut.PREPAREE,
        }
        decl_existante = declarations_periode[0] if declarations_periode else None
        if decl_existante is None:
            decl = DeclarationTaxe.objects.create(
                entreprise=entreprise,
                period_label=period_label,
                start_date=start_dt,
                end_date=end_dt,
                due_date=due_dt,
                taxable_sales_cents=taxable_sales,
                tca_collected_cents=tca_collected,
                taxable_purchases_cents=taxable_purchases,
                tca_deductible_cents=tca_deductible,
                withholding_cents=withholding_collected,
                acomptes_verses_cents=withholding_paid,
                net_payable_cents=net_payable,
                status=DeclarationTaxe.Statut.PREPAREE,
            )
            action_audit = JournalAudit.Action.CREATION
            valeurs_avant = {}
            statut_reponse = status.HTTP_201_CREATED
            resume_audit = f"Net à payer : {net_payable} cts"
        else:
            decl = decl_existante
            valeurs_avant = {
                "periodLabel": decl.period_label,
                "startDate": decl.start_date.isoformat(),
                "endDate": decl.end_date.isoformat(),
                "dueDate": decl.due_date.isoformat(),
                "taxableSalesCents": decl.taxable_sales_cents,
                "tcaCollectedCents": decl.tca_collected_cents,
                "taxablePurchasesCents": decl.taxable_purchases_cents,
                "tcaDeductibleCents": decl.tca_deductible_cents,
                "withholdingCents": decl.withholding_cents,
                "advancePaymentsCents": decl.acomptes_verses_cents,
                "netPayableCents": decl.net_payable_cents,
                "status": decl.status,
            }
            for champ, valeur in (
                ("period_label", period_label),
                ("start_date", start_dt),
                ("end_date", end_dt),
                ("due_date", due_dt),
                ("taxable_sales_cents", taxable_sales),
                ("tca_collected_cents", tca_collected),
                ("taxable_purchases_cents", taxable_purchases),
                ("tca_deductible_cents", tca_deductible),
                ("withholding_cents", withholding_collected),
                ("acomptes_verses_cents", withholding_paid),
                ("net_payable_cents", net_payable),
            ):
                setattr(decl, champ, valeur)
            decl.save()
            action_audit = JournalAudit.Action.MODIFICATION
            statut_reponse = status.HTTP_200_OK
            resume_audit = f"Déclaration préparée actualisée : net à payer {net_payable} cts"

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=action_audit,
            entity_type="Déclaration fiscale",
            entity_id=str(decl.id),
            entity_label=decl.period_label,
            before_values_json=valeurs_avant,
            after_values_json=valeurs_apres,
            after_summary=resume_audit,
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(DeclarationTaxeSerializer(decl).data, status=statut_reponse)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def declarer(self, request, pk=None):
        decl = DeclarationTaxe.objects.select_for_update().get(pk=self.get_object().pk)
        entreprise = Entreprise.objects.select_for_update().get(pk=decl.entreprise_id)
        erreur_doublon = self._verifier_periode_sans_doublon(decl)
        if erreur_doublon:
            return erreur_doublon
        if decl.status == DeclarationTaxe.Statut.PAYEE:
            return Response({"detail": "Cette déclaration est déjà payée."}, status=status.HTTP_400_BAD_REQUEST)
        decl.status = DeclarationTaxe.Statut.DECLAREE
        decl.filed_at = decl.filed_at or timezone.now()
        decl.save(update_fields=["status", "filed_at"])
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Déclaration fiscale",
            entity_id=str(decl.id),
            entity_label=decl.period_label,
            after_summary="Déclarée",
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(DeclarationTaxeSerializer(decl).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def payer(self, request, pk=None):
        from apps.banque.models import CompteBancaire, TransactionBancaire
        from apps.comptabilite.models import EcritureComptable
        from apps.ventes.services_stock import (
            charger_snapshot_verrouille,
            parse_date_iso,
            parse_uuid,
            resoudre_compte_sql,
        )

        decl = DeclarationTaxe.objects.select_for_update().get(pk=self.get_object().pk)
        entreprise = Entreprise.objects.select_for_update().get(pk=decl.entreprise_id)
        erreur_doublon = self._verifier_periode_sans_doublon(decl)
        if erreur_doublon:
            return erreur_doublon
        if decl.status == DeclarationTaxe.Statut.PAYEE:
            return Response({"detail": "Cette déclaration fiscale a déjà été payée."}, status=status.HTTP_400_BAD_REQUEST)
        if int(decl.net_payable_cents or 0) <= 0:
            return Response(
                {"detail": "Aucun montant positif à régler; déclarez cette période sans créer un paiement."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        acomptes_verses = int(decl.acomptes_verses_cents or 0)
        montant_net_calcule = max(
            0,
            int(decl.tca_collected_cents or 0)
            + int(decl.withholding_cents or 0)
            - int(decl.tca_deductible_cents or 0)
            - acomptes_verses,
        )
        if montant_net_calcule != int(decl.net_payable_cents or 0):
            return Response(
                {"detail": "Le montant net de la déclaration ne correspond plus à ses composantes; actualisez-la avant paiement."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        data = request.data if isinstance(request.data, dict) else {}
        bank_id = parse_uuid(data.get("bankAccountId") or data.get("bank_account_id"))
        banque = CompteBancaire.objects.filter(entreprise=entreprise, id=bank_id).first() if bank_id else None
        if banque is None:
            return Response({"detail": "Compte bancaire introuvable."}, status=status.HTTP_400_BAD_REQUEST)

        dt_op = parse_date_iso(data.get("date"))
        _, _, comp_snap = charger_snapshot_verrouille(entreprise.id)
        compte_tca_col = resoudre_compte_sql(entreprise, ("2410",), comp_snap=comp_snap)
        compte_tca_ded = resoudre_compte_sql(entreprise, ("1410",), comp_snap=comp_snap)
        compte_retenue = resoudre_compte_sql(entreprise, ("2420",), comp_snap=comp_snap)
        compte_retenue_subie = resoudre_compte_sql(entreprise, ("1420",), comp_snap=comp_snap)
        compte_banque_gl = resoudre_compte_sql(entreprise, banque.gl_account_id, comp_snap=comp_snap) or resoudre_compte_sql(
            entreprise, ("1110", "1120", "1130"), comp_snap=comp_snap
        )
        if not compte_tca_col or not compte_tca_ded or not compte_retenue or not compte_banque_gl:
            return Response(
                {"detail": "Les comptes fiscaux (2410, 1410, 2420) et le compte de trésorerie sont requis."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if acomptes_verses > 0 and not compte_retenue_subie:
            return Response(
                {"detail": "Le compte 1420 des retenues à la source subies est requis pour imputer les acomptes."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        devise_base = (entreprise.primary_currency or "USD").upper()
        libelle_taxe = entreprise.indirect_tax_label or "Taxe"
        autorite_fiscale = entreprise.tax_authority_name or "Administration fiscale"

        lignes_data = []
        if decl.tca_collected_cents > 0:
            lignes_data.append(
                {
                    "account": compte_tca_col,
                    "account_code": compte_tca_col.code,
                    "account_name": compte_tca_col.name,
                    "description": f"Solde {libelle_taxe} collectée — {decl.period_label}"[:255],
                    "debit_cents": int(decl.tca_collected_cents),
                    "credit_cents": 0,
                    "currency": devise_base,
                }
            )
        if decl.withholding_cents > 0:
            lignes_data.append(
                {
                    "account": compte_retenue,
                    "account_code": compte_retenue.code,
                    "account_name": compte_retenue.name,
                    "description": f"Retenues reversées — {decl.period_label}"[:255],
                    "debit_cents": int(decl.withholding_cents),
                    "credit_cents": 0,
                    "currency": devise_base,
                }
            )
        if acomptes_verses > 0:
            lignes_data.append(
                {
                    "account": compte_retenue_subie,
                    "account_code": compte_retenue_subie.code,
                    "account_name": compte_retenue_subie.name,
                    "description": f"Imputation des retenues subies — {decl.period_label}"[:255],
                    "debit_cents": 0,
                    "credit_cents": acomptes_verses,
                    "currency": devise_base,
                }
            )
        sortie_tresorerie = montant_net_calcule
        if sortie_tresorerie > 0:
            if decl.tca_deductible_cents > 0:
                lignes_data.append(
                    {
                        "account": compte_tca_ded,
                        "account_code": compte_tca_ded.code,
                        "account_name": compte_tca_ded.name,
                        "description": f"Imputation {libelle_taxe} déductible — {decl.period_label}"[:255],
                        "debit_cents": 0,
                        "credit_cents": int(decl.tca_deductible_cents),
                        "currency": devise_base,
                    }
                )
            lignes_data.append(
                {
                    "account": compte_banque_gl,
                    "account_code": compte_banque_gl.code,
                    "account_name": compte_banque_gl.name,
                    "description": f"Paiement {autorite_fiscale} — {decl.period_label}"[:255],
                    "debit_cents": 0,
                    "credit_cents": sortie_tresorerie,
                    "currency": devise_base,
                }
            )
        else:
            credit_ded_impute = int(decl.tca_collected_cents) + int(decl.withholding_cents)
            if credit_ded_impute > 0:
                lignes_data.append(
                    {
                        "account": compte_tca_ded,
                        "account_code": compte_tca_ded.code,
                        "account_name": compte_tca_ded.name,
                        "description": f"Imputation {libelle_taxe} déductible (report crédit) — {decl.period_label}"[:255],
                        "debit_cents": 0,
                        "credit_cents": credit_ded_impute,
                        "currency": devise_base,
                    }
                )

        ecriture = None
        if len(lignes_data) >= 2:
            prefixe_ref = "".join(ch for ch in autorite_fiscale if ch.isalnum())[:8].upper() or "TAX"
            motif = f"OD-TAX-{dt_op.year}-"
            existants = set(
                EcritureComptable.objects.filter(entreprise=entreprise, entry_number__startswith=motif).values_list(
                    "entry_number", flat=True
                )
            )
            seq = len(existants) + 1
            while f"{motif}{seq:04d}" in existants:
                seq += 1
            created_by = request.user.full_name or request.user.email
            try:
                ecriture = EcritureComptable.comptabiliser_avec_lignes(
                    entreprise=entreprise,
                    entry_number=f"{motif}{seq:04d}",
                    date=dt_op,
                    journal=EcritureComptable.Journal.OD,
                    reference=f"{prefixe_ref}-{decl.period_label}"[:120],
                    memo=f"Règlement déclaration fiscale {decl.period_label} ({autorite_fiscale})",
                    source_type="declaration_taxe",
                    source_id=str(decl.id),
                    created_by=created_by,
                    lignes_data=lignes_data,
                )
            except (ValueError, DjangoValidationError) as exc:
                msg = "; ".join(exc.messages) if isinstance(exc, DjangoValidationError) else str(exc)
                return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        if sortie_tresorerie > 0:
            montant_banque = sortie_tresorerie
            if banque.currency and banque.currency.upper() != devise_base:
                tc = TauxChange.objects.filter(entreprise=entreprise, currency__iexact=banque.currency).first()
                if tc and tc.rate_to_base and tc.rate_to_base > 0:
                    montant_banque = int(
                        (decimal.Decimal(sortie_tresorerie) / decimal.Decimal(str(tc.rate_to_base))).quantize(
                            decimal.Decimal("1")
                        )
                    )
            TransactionBancaire.objects.create(
                entreprise=entreprise,
                bank_account=banque,
                date=dt_op,
                description=f"Règlement {libelle_taxe} — {decl.period_label}"[:255],
                payee_name=autorite_fiscale[:180],
                amount_cents=-montant_banque,
                currency=banque.currency or devise_base,
                status=TransactionBancaire.Statut.CATEGORISEE,
                category_account_id=compte_tca_col.id,
                journal_entry_id=ecriture.id if ecriture else None,
                reference=f"TAX-{decl.period_label}"[:120],
            )

        maintenant = timezone.now()
        decl.status = DeclarationTaxe.Statut.PAYEE
        decl.filed_at = decl.filed_at or maintenant
        decl.paid_at = maintenant
        decl.journal_entry_id = ecriture.id if ecriture else None
        decl.save(update_fields=["status", "filed_at", "paid_at", "journal_entry_id"])

        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=request.membre_entreprise.role,
            action=JournalAudit.Action.VALIDATION,
            entity_type="Déclaration fiscale",
            entity_id=str(decl.id),
            entity_label=decl.period_label,
            after_summary="Déclarée et payée",
            ip_address=extraire_ip_cliente(request),
            user_agent=str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        )
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(DeclarationTaxeSerializer(decl).data)

    @transaction.atomic
    def perform_destroy(self, instance):
        if instance.journal_entry_id:
            from rest_framework.exceptions import ValidationError
            raise ValidationError("Une déclaration fiscale comptabilisée ne peut pas être supprimée.")
        entreprise = Entreprise.objects.select_for_update().get(pk=instance.entreprise_id)
        id_suppr = str(instance.id)
        super().perform_destroy(instance)
        synchroniser_entreprise_snapshot_depuis_sql(entreprise, supprimer_cles={"taxDeclarations": {id_suppr}})


class JournalAuditViewSet(MixinIsolationEntreprise, viewsets.ReadOnlyModelViewSet):
    queryset = JournalAudit.objects.all()
    serializer_class = JournalAuditSerializer
    permission_classes = [EstMembreEntreprise]
    roles_autorises = ROLES_COMPTABILITE_ET_EXTERNE

    @action(detail=False, methods=["get"], url_path="verifier-integrite")
    def verifier_integrite(self, request):
        return Response(verifier_chaine_audit(self.get_queryset()))


class PieceJointeViewSet(_MixinNormalisationEtSyncNoyau, BaseEntrepriseViewSet):
    queryset = PieceJointe.objects.all()
    serializer_class = PieceJointeSerializer
    camel_map = {
        "fileName": "file_name",
        "fileType": "file_type",
        "sizeBytes": "size_bytes",
        "fiscalYear": "fiscal_year",
        "uploadedBy": "uploaded_by",
        "linkedType": "linked_type",
        "linkedId": "linked_id",
        "linkedLabel": "linked_label",
        "extractedVendor": "extracted_vendor",
        "extractedDate": "extracted_date",
        "extractedAmountCents": "extracted_amount_cents",
        "extractedTaxCents": "extracted_tax_cents",
    }
    snapshot_key = "attachments"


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


class RegleAutomatisationViewSet(_MixinNormalisationEtSyncNoyau, BaseEntrepriseViewSet):
    queryset = RegleAutomatisation.objects.all()
    serializer_class = RegleAutomatisationSerializer
    roles_autorises = ROLES_ADMINISTRATION
    camel_map = {
        "thresholdValue": "threshold_value",
        "actionLabel": "action_label",
        "notifyEmail": "notify_email",
        "isActive": "is_active",
        "lastTriggeredCount": "last_triggered_count",
    }
    snapshot_key = "workflowRules"

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def basculer(self, request, pk=None):
        regle = RegleAutomatisation.objects.select_for_update().get(pk=self.get_object().pk)
        entreprise = Entreprise.objects.select_for_update().get(pk=regle.entreprise_id)
        regle.is_active = not regle.is_active
        regle.save(update_fields=["is_active"])
        self._journaliser_piece("modification", regle)
        synchroniser_entreprise_snapshot_depuis_sql(entreprise)
        return Response(RegleAutomatisationSerializer(regle).data)
