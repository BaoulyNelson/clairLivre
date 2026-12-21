"""Vues d'administration générale de la plateforme (superutilisateur & staff habilité).

Principe d'isolation comptable strict : aucun endpoint ici ne retourne ni n'exporte
de factures, écritures comptables, clients, fournisseurs, transactions bancaires
ou pièces jointes d'une entreprise.
"""
import csv
from datetime import timedelta
import logging
import secrets
from typing import Any
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.db import transaction
from django.db.models import Count, Q
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.utilisateurs.models import (
    InvitationUtilisateur,
    MembreEntreprise,
    SessionActivePlateforme,
    TentativeConnexionEchouee,
    Utilisateur,
)
from apps.utilisateurs.serializers import AdminReinitialiserMotDePasseMembreSerializer
from apps.utilisateurs.services_mot_de_passe import (
    creer_et_envoyer_defi_reinitialisation,
    revoquer_jetons_utilisateur,
    synchroniser_champs_mdp_snapshot,
)
from apps.utilisateurs.services_otp import ErreurLimiteDebit
from apps.utilisateurs.services_telephone import extraire_ip_cliente
from .models import (
    AbonnementEntreprise,
    AccesSupportExceptionnel,
    AnnonceGlobalePlateforme,
    AuditPlateforme,
    CouponPlateforme,
    DemandeRGPDPlateforme,
    Entreprise,
    EspaceSnapshot,
    FeatureFlagPlateforme,
    HistoriqueAbonnement,
    JournalAudit,
    ModeleEmailPlateforme,
    PaiementAbonnement,
    PlanAbonnement,
    PlateformeConfig,
    TicketSupportPlateforme,
)
from .permissions import (
    EstStaffPlateforme,
    EstSuperutilisateurPlateforme,
    obtenir_role_plateforme_utilisateur,
)
from .serializers import (
    PaiementAbonnementSerializer,
    PlanAbonnementSerializer,
    PlateformeConfigSerializer,
)
from .services_abonnement import (
    _ajouter_mois_calendaires,
    assurer_forfaits_par_defaut,
    assurer_modeles_email_par_defaut,
    evaluer_eligibilite_essai,
    initialiser_abonnement_gratuit,
    notifier_proprietaires_entreprise,
)
from .services_plateforme_admin import (
    _collecter_compteurs_usage_sql,
    calculer_kpis_et_analytique,
    collecter_sante_systeme,
    serialiser_entreprise_plateforme_enrichie,
)
from .services_snapshot import construire_superuser_snapshot, valider_avatar_data_url
from .utils_timezone import resoudre_langue_requete

logger = logging.getLogger("clairlivre.auth")

STATUTS_ADMIN_AUTORISES = {
    AbonnementEntreprise.Statut.ESSAI,
    AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT,
    AbonnementEntreprise.Statut.ACTIF,
    AbonnementEntreprise.Statut.SUSPENDU,
    AbonnementEntreprise.Statut.EXPIRE,
    AbonnementEntreprise.Statut.ANNULE,
}


def _enregistrer_audit_plateforme(
    request,
    *,
    action: str,
    target_type: str,
    target_id: str = "",
    target_label: str = "",
    company: Entreprise | None = None,
    company_id: str = "",
    company_name: str = "",
    reason: str = "",
    metadata: dict | None = None,
):
    user = getattr(request, "user", None)
    role_acteur = obtenir_role_plateforme_utilisateur(user) or "Superutilisateur plateforme"
    AuditPlateforme.objects.create(
        actor_user_id=str(getattr(user, "id", "") or "system"),
        actor_email=getattr(user, "email", "") or "",
        actor_name=(getattr(user, "full_name", "") or getattr(user, "email", "") or "Admin plateforme")[:160],
        actor_role=role_acteur,
        action=action[:64],
        target_type=target_type[:64],
        target_id=str(target_id or "")[:64],
        target_label=str(target_label or "")[:200],
        company_id=str(company.id) if company else str(company_id or "")[:64],
        company_name=(company.name if company else company_name)[:180],
        reason=(reason or "").strip(),
        ip_address=extraire_ip_cliente(request)[:64],
        metadata_json=metadata or {},
    )


def _charger_payload_snapshot() -> dict:
    payload = EspaceSnapshot.objects.filter(id=1).values_list("payload", flat=True).first()
    return payload if isinstance(payload, dict) else {}


def _charger_entreprises_snapshot(payload: dict | None = None) -> dict:
    data = payload if isinstance(payload, dict) else _charger_payload_snapshot()
    entreprises = data.get("companies") if isinstance(data, dict) else None
    return entreprises if isinstance(entreprises, dict) else {}


def _collecter_avatars_snapshot(payload: dict | None = None) -> dict[str, str]:
    data = payload if isinstance(payload, dict) else _charger_payload_snapshot()
    avatars: dict[str, str] = {}
    if not isinstance(data, dict):
        return avatars

    def _enregistrer(entree: Any) -> None:
        if not isinstance(entree, dict):
            return
        avatar = entree.get("avatarDataUrl")
        if not isinstance(avatar, str) or not avatar.strip():
            return
        uid = str(entree.get("id") or "").strip()
        email = str(entree.get("email") or "").strip().lower()
        if uid and uid not in avatars:
            avatars[uid] = avatar.strip()
        if email and email not in avatars:
            avatars[email] = avatar.strip()

    for su in data.get("platformSuperusers") or []:
        _enregistrer(su)
    for uu in data.get("unattachedUsers") or []:
        _enregistrer(uu)
    entreprises = data.get("companies")
    if isinstance(entreprises, dict):
        for comp in entreprises.values():
            if isinstance(comp, dict):
                for u in comp.get("users") or []:
                    _enregistrer(u)
    return avatars


def _logo_entreprise_snapshot(entreprise: Entreprise, entreprises_snapshot: dict) -> str:
    dossier = entreprises_snapshot.get(str(entreprise.id))
    settings = dossier.get("settings") if isinstance(dossier, dict) else None
    logo = settings.get("logoDataUrl") if isinstance(settings, dict) else None
    return logo if isinstance(logo, str) else ""


def _serialiser_utilisateur_plateforme(user: Utilisateur, _avatars_snapshot: dict[str, str] | None = None) -> dict:
    appartenances = [m for m in user.appartenances.all() if m.is_active]
    roles_uniques = sorted({m.role for m in appartenances if m.role})
    role_plateforme = getattr(user, "platform_role", "") or ""
    avatar_db = (getattr(user, "avatar_data_url", "") or "").strip()
    avatars_snapshot = _avatars_snapshot or {}
    avatar_snapshot = (
        avatars_snapshot.get(str(user.id))
        or avatars_snapshot.get((user.email or "").strip().lower())
        or ""
    )
    return {
        "id": str(user.id),
        "email": user.email,
        "username": user.username,
        "fullName": user.full_name or user.email,
        "avatarDataUrl": avatar_db or avatar_snapshot,
        "googlePictureUrl": (getattr(user, "google_picture_url", "") or "").strip(),
        "phoneE164": user.phone_e164 or "",
        "phoneVerified": bool(user.phone_verified),
        "isActive": bool(user.is_active),
        "isStaff": bool(user.is_staff),
        "isSuperuser": bool(user.is_superuser),
        "platformRole": role_plateforme,
        "twoFactorEnabled": bool(getattr(user, "two_factor_enabled", False)),
        "twoFactorMethod": getattr(user, "two_factor_method", "email_otp") or "email_otp",
        "require2faSetup": bool(getattr(user, "require_2fa_setup", False)),
        "authProvider": user.auth_provider,
        "hasUsablePassword": bool(user.has_usable_password()),
        "mustChangePassword": bool(getattr(user, "must_change_password", False)),
        "createdAt": user.date_joined.isoformat() if getattr(user, "date_joined", None) else None,
        "lastLogin": user.last_login.isoformat() if user.last_login else None,
        "companiesCount": len(appartenances),
        "rolesSummary": (
            ", ".join(roles_uniques)
            if roles_uniques
            else (
                "Superutilisateur plateforme"
                if user.is_superuser
                else (f"Staff {role_plateforme.capitalize()}" if role_plateforme else "Aucun dossier")
            )
        ),
    }


def _serialiser_audit(a: AuditPlateforme) -> dict:
    return {
        "id": str(a.id),
        "actorUserId": a.actor_user_id,
        "actorEmail": a.actor_email,
        "actorName": a.actor_name,
        "actorRole": a.actor_role,
        "action": a.action,
        "targetType": a.target_type,
        "targetId": a.target_id,
        "targetLabel": a.target_label,
        "companyId": a.company_id,
        "companyName": a.company_name,
        "reason": a.reason,
        "ipAddress": a.ip_address,
        "metadata": a.metadata_json or {},
        "createdAt": a.created_at.isoformat() if a.created_at else None,
    }


def _serialiser_coupon(c: CouponPlateforme) -> dict:
    return {
        "id": str(c.id),
        "code": c.code,
        "description": c.description,
        "discountType": c.discount_type,
        "discountValue": int(c.discount_value),
        "currency": c.currency,
        "applicablePlanCode": c.applicable_plan_code,
        "maxRedemptions": c.max_redemptions,
        "redemptionsCount": int(c.redemptions_count),
        "validFrom": c.valid_from.isoformat() if c.valid_from else None,
        "validUntil": c.valid_until.isoformat() if c.valid_until else None,
        "isActive": bool(c.is_active),
        "createdAt": c.created_at.isoformat() if c.created_at else None,
    }


def _serialiser_feature_flag(f: FeatureFlagPlateforme) -> dict:
    return {
        "id": str(f.id),
        "key": f.key,
        "name": f.name,
        "description": f.description,
        "enabledGlobally": bool(f.enabled_globally),
        "planCodes": list(f.plan_codes or []),
        "companyIds": list(f.company_ids or []),
        "updatedAt": f.updated_at.isoformat() if f.updated_at else None,
    }


def _serialiser_ticket(t: TicketSupportPlateforme) -> dict:
    return {
        "id": str(t.id),
        "reference": t.reference,
        "companyId": str(t.entreprise_id) if t.entreprise_id else None,
        "companyName": t.company_name or (t.entreprise.name if t.entreprise else ""),
        "requesterEmail": t.requester_email,
        "subject": t.subject,
        "description": t.description,
        "category": t.category,
        "priority": t.priority,
        "status": t.status,
        "assignedToUserId": t.assigned_to_user_id,
        "assignedToName": t.assigned_to_name,
        "resolutionNote": t.resolution_note,
        "createdAt": t.created_at.isoformat() if t.created_at else None,
        "updatedAt": t.updated_at.isoformat() if t.updated_at else None,
    }


def _serialiser_annonce(a: AnnonceGlobalePlateforme) -> dict:
    return {
        "id": str(a.id),
        "title": a.title,
        "message": a.message,
        "severity": a.severity,
        "isActive": bool(a.is_active),
        "showBanner": bool(a.show_banner),
        "sendEmailToOwners": bool(a.send_email_to_owners),
        "emailsSentCount": int(a.emails_sent_count),
        "startsAt": a.starts_at.isoformat() if a.starts_at else None,
        "endsAt": a.ends_at.isoformat() if a.ends_at else None,
        "createdByName": a.created_by_name,
        "createdAt": a.created_at.isoformat() if a.created_at else None,
    }


def _serialiser_rgpd(d: DemandeRGPDPlateforme) -> dict:
    return {
        "id": str(d.id),
        "companyId": str(d.entreprise_id) if d.entreprise_id else None,
        "companyName": d.company_name or (d.entreprise.name if d.entreprise else ""),
        "requestType": d.request_type,
        "requesterEmail": d.requester_email,
        "status": d.status,
        "reason": d.reason,
        "processedByName": d.processed_by_name,
        "processedAt": d.processed_at.isoformat() if d.processed_at else None,
        "traceSummary": d.trace_summary,
        "createdAt": d.created_at.isoformat() if d.created_at else None,
    }


def _serialiser_modele_email(m: ModeleEmailPlateforme) -> dict:
    return {
        "id": str(m.id),
        "key": m.key,
        "name": m.name,
        "subject": m.subject,
        "bodyText": m.body_text,
        "variablesHelp": m.variables_help,
        "updatedAt": m.updated_at.isoformat() if m.updated_at else None,
    }


def _serialiser_acces_support(a: AccesSupportExceptionnel) -> dict:
    maintenant = timezone.now()
    actif = bool(a.is_active and a.revoked_at is None and a.expires_at and a.expires_at > maintenant)
    return {
        "id": str(a.id),
        "companyId": str(a.entreprise_id),
        "companyName": a.entreprise.name if a.entreprise else "",
        "grantedById": a.granted_by_id,
        "grantedByName": a.granted_by_name,
        "targetStaffId": a.target_staff_id,
        "targetStaffName": a.target_staff_name,
        "reason": a.reason,
        "isActive": actif,
        "expiresAt": a.expires_at.isoformat() if a.expires_at else None,
        "revokedAt": a.revoked_at.isoformat() if a.revoked_at else None,
        "createdAt": a.created_at.isoformat() if a.created_at else None,
    }


class PlateformeAdminApercuView(APIView):
    """Console globale du superutilisateur / staff plateforme (isolation comptable stricte)."""

    permission_classes = [EstStaffPlateforme]
    section_plateforme_lecture = "overview"

    def get(self, request):
        cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
        plans = assurer_forfaits_par_defaut()
        modeles_email = assurer_modeles_email_par_defaut()
        period = (request.query_params.get("period") or "week").strip().lower()
        if period not in {"day", "week", "month"}:
            period = "week"

        entreprises = (
            Entreprise.objects.select_related("abonnement", "abonnement__plan")
            .prefetch_related("paiements_abonnement", "historiques_abonnement", "membres__utilisateur")
            .annotate(membres_actifs_count=Count("membres", filter=Q(membres__is_active=True)))
            .order_by("-created_at", "name")
        )
        payload_snapshot = _charger_payload_snapshot()
        entreprises_snapshot = _charger_entreprises_snapshot(payload_snapshot)
        avatars_snapshot = _collecter_avatars_snapshot(payload_snapshot)
        counts_by_company = _collecter_compteurs_usage_sql()
        entreprises_data = [
            serialiser_entreprise_plateforme_enrichie(
                e,
                getattr(e, "membres_actifs_count", 0),
                _logo_entreprise_snapshot(e, entreprises_snapshot),
                entreprises_snapshot,
                counts_by_company,
            )
            for e in entreprises
        ]

        utilisateurs = (
            Utilisateur.objects.prefetch_related("appartenances")
            .order_by("-date_joined", "email")
        )
        utilisateurs_data = [_serialiser_utilisateur_plateforme(u, avatars_snapshot) for u in utilisateurs]

        kpis, analytics = calculer_kpis_et_analytique(
            entreprises_data=entreprises_data,
            utilisateurs_data=utilisateurs_data,
            period=period,
        )

        paiements_attente = [
            p
            for e in entreprises_data
            for p in (e.get("payments") or [])
            if p.get("status") in {"EN_ATTENTE", "EN_VERIFICATION"}
        ]
        paiements_attente.sort(key=lambda x: str(x.get("createdAt") or ""), reverse=True)

        audit_logs = [_serialiser_audit(a) for a in AuditPlateforme.objects.all()[:100]]
        coupons = [_serialiser_coupon(c) for c in CouponPlateforme.objects.all()]
        feature_flags = [_serialiser_feature_flag(f) for f in FeatureFlagPlateforme.objects.all()]
        tickets = [_serialiser_ticket(t) for t in TicketSupportPlateforme.objects.select_related("entreprise").all()[:60]]
        announcements = [_serialiser_annonce(a) for a in AnnonceGlobalePlateforme.objects.all()[:30]]
        gdpr_requests = [_serialiser_rgpd(d) for d in DemandeRGPDPlateforme.objects.select_related("entreprise").all()[:40]]
        exceptional_accesses = [
            _serialiser_acces_support(a)
            for a in AccesSupportExceptionnel.objects.select_related("entreprise").all()[:40]
        ]

        sessions_actives = [
            {
                "id": str(s.id),
                "userId": str(s.utilisateur_id),
                "userEmail": s.utilisateur.email,
                "userName": s.utilisateur.full_name or s.utilisateur.email,
                "ipAddress": s.ip_address,
                "userAgent": s.user_agent,
                "isActive": bool(s.is_active and s.revoked_at is None),
                "lastSeenAt": s.last_seen_at.isoformat() if s.last_seen_at else None,
                "createdAt": s.created_at.isoformat() if s.created_at else None,
            }
            for s in SessionActivePlateforme.objects.select_related("utilisateur").filter(is_active=True)[:50]
        ]
        connexions_echouees = [
            {
                "id": str(t.id),
                "email": t.email,
                "ipAddress": t.ip_address,
                "userAgent": t.user_agent,
                "reason": t.reason,
                "createdAt": t.created_at.isoformat() if t.created_at else None,
            }
            for t in TentativeConnexionEchouee.objects.all()[:50]
        ]

        return Response(
            {
                "ok": True,
                "currentActorRole": obtenir_role_plateforme_utilisateur(request.user),
                "kpis": kpis,
                "analytics": analytics,
                "platform": PlateformeConfigSerializer(cfg).data,
                "plans": PlanAbonnementSerializer(plans, many=True).data,
                "companies": entreprises_data,
                "users": utilisateurs_data,
                "paymentQueue": paiements_attente,
                "auditLogs": audit_logs,
                "coupons": coupons,
                "featureFlags": feature_flags,
                "tickets": tickets,
                "announcements": announcements,
                "gdprRequests": gdpr_requests,
                "emailTemplates": [_serialiser_modele_email(m) for m in modeles_email],
                "exceptionalAccesses": exceptional_accesses,
                "security": {
                    "activeSessions": sessions_actives,
                    "failedLogins": connexions_echouees,
                    "requirePlatform2fa": bool(getattr(cfg, "require_platform_2fa", True)),
                },
                "health": collecter_sante_systeme(),
            }
        )


class PlateformeAdminEntrepriseAbonnementView(APIView):
    """Ajustement administratif d'abonnement : motif OBLIGATOIRE, prolongation réservée à l'essai, suspension & suppression."""

    permission_classes = [EstStaffPlateforme]
    section_plateforme_requise = "subscriptions_manage"

    @transaction.atomic
    def patch(self, request, company_id):
        entreprise = Entreprise.objects.filter(id=company_id).first()
        if not entreprise:
            return Response({"detail": "Entreprise introuvable."}, status=status.HTTP_404_NOT_FOUND)

        body = request.data if isinstance(request.data, dict) else {}
        raison = str(body.get("reason") or "").strip()
        if not raison:
            return Response(
                {"detail": "Un motif administratif est obligatoire pour appliquer une modification."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        action_entreprise = str(body.get("action") or "").strip().lower()
        cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
        maintenant = timezone.now()

        if action_entreprise == "suspend":
            entreprise.is_suspended = True
            entreprise.suspended_at = maintenant
            entreprise.suspension_reason = raison[:500]
            entreprise.save(update_fields=["is_suspended", "suspended_at", "suspension_reason"])
            sub = getattr(entreprise, "abonnement", None)
            if sub:
                prev_st = sub.status
                sub.status = AbonnementEntreprise.Statut.SUSPENDU
                sub.save(update_fields=["status", "updated_at"])
                HistoriqueAbonnement.objects.create(
                    entreprise=entreprise,
                    abonnement=sub,
                    action="suspension_admin",
                    previous_plan_code=sub.plan_code,
                    new_plan_code=sub.plan_code,
                    previous_status=prev_st,
                    new_status=AbonnementEntreprise.Statut.SUSPENDU,
                    previous_cycle=sub.billing_cycle,
                    new_cycle=sub.billing_cycle,
                    amount_cents=0,
                    currency=sub.currency_snapshot,
                    actor_user_id=str(request.user.id),
                    actor_name=request.user.full_name or request.user.email,
                    reason=raison,
                )
            _enregistrer_audit_plateforme(
                request,
                action="entreprise_suspendue",
                target_type="Entreprise",
                target_id=str(entreprise.id),
                target_label=entreprise.name,
                company=entreprise,
                reason=raison,
            )
            return self._reponse_entreprise(entreprise)

        if action_entreprise == "reactivate":
            entreprise.is_suspended = False
            entreprise.suspended_at = None
            entreprise.suspension_reason = ""
            entreprise.save(update_fields=["is_suspended", "suspended_at", "suspension_reason"])
            sub = getattr(entreprise, "abonnement", None)
            if sub and sub.status == AbonnementEntreprise.Statut.SUSPENDU:
                has_paid = sub.paiements.filter(status=PaiementAbonnement.Statut.REUSSI).exists()
                prev_st = sub.status
                if sub.plan_code == "gratuit_limite":
                    sub.status = (
                        AbonnementEntreprise.Statut.ESSAI
                        if sub.trial_end_at and sub.trial_end_at > maintenant
                        else AbonnementEntreprise.Statut.EXPIRE
                    )
                elif has_paid and sub.current_period_end and sub.current_period_end > maintenant:
                    sub.status = AbonnementEntreprise.Statut.ACTIF
                elif sub.trial_end_at and sub.trial_end_at > maintenant:
                    sub.status = AbonnementEntreprise.Statut.ESSAI
                else:
                    sub.status = AbonnementEntreprise.Statut.EXPIRE
                sub.save(update_fields=["status", "updated_at"])
                HistoriqueAbonnement.objects.create(
                    entreprise=entreprise,
                    abonnement=sub,
                    action="reactivation_admin",
                    previous_plan_code=sub.plan_code,
                    new_plan_code=sub.plan_code,
                    previous_status=prev_st,
                    new_status=sub.status,
                    previous_cycle=sub.billing_cycle,
                    new_cycle=sub.billing_cycle,
                    amount_cents=0,
                    currency=sub.currency_snapshot,
                    actor_user_id=str(request.user.id),
                    actor_name=request.user.full_name or request.user.email,
                    reason=raison,
                )
            _enregistrer_audit_plateforme(
                request,
                action="entreprise_reactivee",
                target_type="Entreprise",
                target_id=str(entreprise.id),
                target_label=entreprise.name,
                company=entreprise,
                reason=raison,
            )
            return self._reponse_entreprise(entreprise)

        if action_entreprise == "soft_delete":
            confirmation = str(body.get("confirmCompanyName") or "").strip()
            if confirmation != entreprise.name:
                return Response(
                    {"detail": "Confirmation invalide : veuillez saisir exactement le nom de l'entreprise."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            retention = int(getattr(cfg, "data_retention_days", 30) or 30)
            entreprise.is_deleted = True
            entreprise.deleted_at = maintenant
            entreprise.deletion_scheduled_purge_at = maintenant + timedelta(days=retention)
            entreprise.deletion_reason = raison[:500]
            entreprise.deleted_by_id = str(request.user.id)
            entreprise.save(
                update_fields=[
                    "is_deleted",
                    "deleted_at",
                    "deletion_scheduled_purge_at",
                    "deletion_reason",
                    "deleted_by_id",
                ]
            )
            _enregistrer_audit_plateforme(
                request,
                action="entreprise_suppression_logique",
                target_type="Entreprise",
                target_id=str(entreprise.id),
                target_label=entreprise.name,
                company=entreprise,
                reason=raison,
                metadata={"retentionDays": retention},
            )
            return self._reponse_entreprise(entreprise)

        if action_entreprise == "restore":
            entreprise.is_deleted = False
            entreprise.deleted_at = None
            entreprise.deletion_scheduled_purge_at = None
            entreprise.deletion_reason = ""
            entreprise.deleted_by_id = ""
            entreprise.save(
                update_fields=[
                    "is_deleted",
                    "deleted_at",
                    "deletion_scheduled_purge_at",
                    "deletion_reason",
                    "deleted_by_id",
                ]
            )
            _enregistrer_audit_plateforme(
                request,
                action="entreprise_restauree",
                target_type="Entreprise",
                target_id=str(entreprise.id),
                target_label=entreprise.name,
                company=entreprise,
                reason=raison,
            )
            return self._reponse_entreprise(entreprise)

        plans = assurer_forfaits_par_defaut()
        abonnement = AbonnementEntreprise.objects.filter(entreprise=entreprise).select_related("plan").first()
        plan_demande = (body.get("planCode") or body.get("plan_code") or "").strip().lower()
        statut_demande = str(body.get("status") or "").strip()
        demande_extension = (
            body.get("extendTrialDays") is not None
            and str(body.get("extendTrialDays")).strip() != ""
        )
        if plan_demande == "pro" and (
            statut_demande == AbonnementEntreprise.Statut.ESSAI or demande_extension
        ):
            return Response(
                {"detail": "Le forfait Pro PME ne propose pas de période d'essai."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if abonnement is None:
            if demande_extension:
                return Response(
                    {"detail": "Aucun essai actif à prolonger."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if plan_demande == "pro" and not statut_demande:
                return Response(
                    {
                        "detail": (
                            "Le forfait Pro PME ne propose pas d'essai. "
                            "Précisez le statut de souscription à appliquer."
                        )
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if statut_demande == AbonnementEntreprise.Statut.ESSAI:
                proprietaire = entreprise.membres.select_related("utilisateur").filter(
                    role=MembreEntreprise.Role.PROPRIETAIRE,
                    is_active=True,
                ).first()
                eligibilite = evaluer_eligibilite_essai(
                    entreprise,
                    None,
                    proprietaire.utilisateur if proprietaire else None,
                )
                if not eligibilite["eligible"]:
                    return Response(
                        {"detail": eligibilite["message"]},
                        status=status.HTTP_403_FORBIDDEN,
                    )
        if abonnement is None:
            plan_defaut = next((p for p in plans if p.code == "gratuit_limite"), None)
            if plan_defaut is None:
                return Response(
                    {"detail": "Le forfait Gratuit limité est absent du catalogue."},
                    status=status.HTTP_500_INTERNAL_SERVER_ERROR,
                )
            proprietaire = entreprise.membres.select_related("utilisateur").filter(
                role=MembreEntreprise.Role.PROPRIETAIRE,
                is_active=True,
            ).first()
            abonnement = initialiser_abonnement_gratuit(
                entreprise,
                plan_defaut,
                proprietaire.utilisateur if proprietaire else None,
            )

        ancien_plan = abonnement.plan_code
        ancien_statut = abonnement.status
        ancien_cycle = abonnement.billing_cycle

        jours_extension_brut = body.get("extendTrialDays")
        if jours_extension_brut is not None and str(jours_extension_brut).strip() != "":
            if (
                abonnement.status != AbonnementEntreprise.Statut.ESSAI
                or not abonnement.trial_end_at
                or abonnement.trial_end_at <= maintenant
            ):
                return Response(
                    {"detail": "La prolongation exige un essai Gratuit limité encore actif."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if abonnement.plan_code != "gratuit_limite":
                return Response(
                    {"detail": "Seul le forfait Gratuit limité peut bénéficier d'une période d'essai."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            try:
                jours_extension = int(jours_extension_brut)
            except (TypeError, ValueError):
                return Response({"detail": "extendTrialDays doit être un entier positif."}, status=status.HTTP_400_BAD_REQUEST)
            if jours_extension <= 0 or jours_extension > 365:
                return Response({"detail": "La prolongation doit être comprise entre 1 et 365 jours."}, status=status.HTTP_400_BAD_REQUEST)
            base = abonnement.trial_end_at
            nouvelle_fin = base + timedelta(days=jours_extension)
            abonnement.trial_days_snapshot = max(0, abonnement.trial_days_snapshot) + jours_extension
            abonnement.status = AbonnementEntreprise.Statut.ESSAI
            abonnement.modality = AbonnementEntreprise.Modalite.ESSAI
            if not abonnement.trial_start_at:
                abonnement.trial_start_at = maintenant
            abonnement.trial_end_at = nouvelle_fin
            abonnement.current_period_end = nouvelle_fin
            abonnement.next_billing_at = nouvelle_fin

        plan_code = (body.get("planCode") or body.get("plan_code") or "").strip()
        if plan_code:
            plan_cible = next((p for p in plans if p.code.lower() == plan_code.lower()), None)
            if not plan_cible:
                return Response({"detail": "Forfait introuvable."}, status=status.HTTP_400_BAD_REQUEST)
            if (
                plan_cible.code != "gratuit_limite"
                and abonnement.status == AbonnementEntreprise.Statut.ESSAI
                and not body.get("status")
            ):
                return Response(
                    {
                        "detail": (
                            "Le forfait Pro PME ne propose pas d'essai. "
                            "Précisez le statut de souscription à appliquer."
                        )
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            abonnement.plan = plan_cible
            abonnement.plan_code = plan_cible.code
            abonnement.plan_name_snapshot = plan_cible.name
            abonnement.currency_snapshot = plan_cible.currency
            if plan_cible.is_free:
                abonnement.unit_price_cents_snapshot = 0
                abonnement.billing_cycle = AbonnementEntreprise.Frequence.AUCUN
                abonnement.modality = AbonnementEntreprise.Modalite.GRATUIT
            else:
                cycle_param = (body.get("billingCycle") or body.get("billing_cycle") or "").strip().lower()
                if cycle_param in {"mensuel", "annuel"}:
                    abonnement.billing_cycle = cycle_param
                elif abonnement.billing_cycle == AbonnementEntreprise.Frequence.AUCUN:
                    abonnement.billing_cycle = AbonnementEntreprise.Frequence.MENSUEL
                abonnement.unit_price_cents_snapshot = (
                    plan_cible.annual_price_cents
                    if abonnement.billing_cycle == AbonnementEntreprise.Frequence.ANNUEL
                    else plan_cible.monthly_price_cents
                )

        nouveau_statut = (body.get("status") or "").strip()
        if nouveau_statut:
            statut_gratuit_historique_inaltere = (
                nouveau_statut == AbonnementEntreprise.Statut.GRATUIT
                and abonnement.status == AbonnementEntreprise.Statut.GRATUIT
            )
            if nouveau_statut not in STATUTS_ADMIN_AUTORISES and not statut_gratuit_historique_inaltere:
                return Response({"detail": "Statut d'abonnement invalide."}, status=status.HTTP_400_BAD_REQUEST)
            if (
                nouveau_statut == AbonnementEntreprise.Statut.ESSAI
                and abonnement.plan_code != "gratuit_limite"
            ):
                return Response(
                    {"detail": "Seul le forfait Gratuit limité peut bénéficier d'une période d'essai."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if nouveau_statut == AbonnementEntreprise.Statut.ESSAI:
                proprietaire = entreprise.membres.select_related("utilisateur").filter(
                    role=MembreEntreprise.Role.PROPRIETAIRE,
                    is_active=True,
                ).first()
                eligibilite = evaluer_eligibilite_essai(
                    entreprise,
                    abonnement,
                    proprietaire.utilisateur if proprietaire else None,
                )
                essai_deja_actif = bool(
                    abonnement.status == AbonnementEntreprise.Statut.ESSAI
                    and abonnement.trial_end_at
                    and abonnement.trial_end_at > maintenant
                )
                if not eligibilite["eligible"] and not essai_deja_actif:
                    return Response(
                        {"detail": eligibilite["message"]},
                        status=status.HTTP_403_FORBIDDEN,
                    )

            if nouveau_statut == AbonnementEntreprise.Statut.ACTIF and abonnement.plan_code != "gratuit_limite":
                a_paiement_reussi = abonnement.paiements.filter(status=PaiementAbonnement.Statut.REUSSI).exists()
                commercial_reason = str(body.get("commercialJustification") or "").strip()
                if not a_paiement_reussi and not commercial_reason and (
                    "commercial" not in raison.lower() and "hors plateforme" not in raison.lower()
                ):
                    return Response(
                        {
                            "detail": (
                                "Passage en Actif payant sans paiement validé : sélectionnez une justification "
                                "(geste commercial ou paiement reçu hors plateforme)."
                            )
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                if commercial_reason:
                    raison = f"[{commercial_reason}] {raison}"

            abonnement.status = nouveau_statut
            if nouveau_statut == AbonnementEntreprise.Statut.GRATUIT:
                abonnement.modality = AbonnementEntreprise.Modalite.GRATUIT
                abonnement.billing_cycle = AbonnementEntreprise.Frequence.AUCUN
                abonnement.auto_renew = False
                entreprise.is_suspended = False
                entreprise.save(update_fields=["is_suspended"])
            elif nouveau_statut == AbonnementEntreprise.Statut.ESSAI:
                abonnement.modality = AbonnementEntreprise.Modalite.ESSAI
                if not abonnement.trial_start_at:
                    abonnement.trial_start_at = maintenant
                if not abonnement.trial_end_at or abonnement.trial_end_at < maintenant:
                    duree_essai = abonnement.trial_days_snapshot or abonnement.plan.trial_duration_days
                    if duree_essai < 1:
                        return Response(
                            {"detail": "La durée d'essai du forfait Gratuit limité doit être configurée."},
                            status=status.HTTP_400_BAD_REQUEST,
                        )
                    abonnement.trial_days_snapshot = duree_essai
                    abonnement.trial_end_at = maintenant + timedelta(days=duree_essai)
                    abonnement.current_period_end = abonnement.trial_end_at
                entreprise.is_suspended = False
                entreprise.save(update_fields=["is_suspended"])
            elif nouveau_statut == AbonnementEntreprise.Statut.ACTIF:
                abonnement.modality = AbonnementEntreprise.Modalite.ACHAT
                if abonnement.billing_cycle == AbonnementEntreprise.Frequence.AUCUN:
                    abonnement.billing_cycle = AbonnementEntreprise.Frequence.MENSUEL
                mois = 12 if abonnement.billing_cycle == AbonnementEntreprise.Frequence.ANNUEL else 1
                abonnement.current_period_start = maintenant
                if not abonnement.current_period_end or abonnement.current_period_end < maintenant or ancien_cycle != abonnement.billing_cycle:
                    abonnement.current_period_end = _ajouter_mois_calendaires(maintenant, mois)
                abonnement.next_billing_at = abonnement.current_period_end
                abonnement.cancelled_at = None
                abonnement.auto_renew = True
                entreprise.is_suspended = False
                entreprise.save(update_fields=["is_suspended"])
            elif nouveau_statut == AbonnementEntreprise.Statut.SUSPENDU:
                entreprise.is_suspended = True
                entreprise.suspended_at = maintenant
                entreprise.suspension_reason = raison[:500]
                entreprise.save(update_fields=["is_suspended", "suspended_at", "suspension_reason"])
            elif nouveau_statut == AbonnementEntreprise.Statut.ANNULE:
                abonnement.cancelled_at = maintenant
                abonnement.auto_renew = False

        abonnement.save()

        HistoriqueAbonnement.objects.create(
            entreprise=entreprise,
            abonnement=abonnement,
            action="admin_plateforme",
            previous_plan_code=ancien_plan,
            new_plan_code=abonnement.plan_code,
            previous_status=ancien_statut,
            new_status=abonnement.status,
            previous_cycle=ancien_cycle,
            new_cycle=abonnement.billing_cycle,
            amount_cents=abonnement.unit_price_cents_snapshot,
            currency=abonnement.currency_snapshot,
            actor_user_id=str(request.user.id),
            actor_name=request.user.full_name or request.user.email,
            reason=raison,
        )
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=request.user.full_name or request.user.email,
            user_role=obtenir_role_plateforme_utilisateur(request.user) or "Superutilisateur plateforme",
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Abonnement plateforme",
            entity_id=str(abonnement.id),
            entity_label=entreprise.name,
            after_summary=f"{abonnement.plan_code} · {abonnement.status} ({raison})",
        )
        _enregistrer_audit_plateforme(
            request,
            action="abonnement_modifie",
            target_type="AbonnementEntreprise",
            target_id=str(abonnement.id),
            target_label=f"{entreprise.name} ({abonnement.plan_code})",
            company=entreprise,
            reason=raison,
            metadata={
                "previousPlan": ancien_plan,
                "newPlan": abonnement.plan_code,
                "previousStatus": ancien_statut,
                "newStatus": abonnement.status,
                "previousCycle": ancien_cycle,
                "newCycle": abonnement.billing_cycle,
            },
        )

        return self._reponse_entreprise(entreprise)

    def _reponse_entreprise(self, entreprise: Entreprise):
        membres_actifs = MembreEntreprise.objects.filter(entreprise=entreprise, is_active=True).count()
        entreprises_snapshot = _charger_entreprises_snapshot()
        counts = _collecter_compteurs_usage_sql()
        return Response(
            {
                "ok": True,
                "company": serialiser_entreprise_plateforme_enrichie(
                    entreprise,
                    membres_actifs,
                    _logo_entreprise_snapshot(entreprise, entreprises_snapshot),
                    entreprises_snapshot,
                    counts,
                ),
            }
        )


class PlateformeAdminEntrepriseProprietaireView(APIView):
    """Actions sur la propriété d'une entreprise : inviter un propriétaire (entreprise orpheline) ou transférer la propriété."""

    permission_classes = [EstSuperutilisateurPlateforme]

    @transaction.atomic
    def post(self, request, company_id):
        entreprise = Entreprise.objects.filter(id=company_id).first()
        if not entreprise:
            return Response({"detail": "Entreprise introuvable."}, status=status.HTTP_404_NOT_FOUND)

        body = request.data if isinstance(request.data, dict) else {}
        action = str(body.get("action") or "").strip().lower()
        email = str(body.get("email") or "").strip().lower()
        recipient_name = str(body.get("name") or email or "").strip()[:160]
        raison = str(body.get("reason") or "").strip()

        if not raison:
            return Response({"detail": "Un motif administratif est obligatoire."}, status=status.HTTP_400_BAD_REQUEST)
        if action not in {"invite", "transfer"}:
            return Response({"detail": "Action invalide (invite ou transfer)."}, status=status.HTTP_400_BAD_REQUEST)

        if action == "invite":
            if not email or "@" not in email:
                return Response({"detail": "Adresse e-mail valide requise pour l'invitation."}, status=status.HTTP_400_BAD_REQUEST)
            code = InvitationUtilisateur.generer_code()
            inv = InvitationUtilisateur.objects.create(
                entreprise=entreprise,
                code=code,
                email=email,
                recipient_name=recipient_name or email,
                role=MembreEntreprise.Role.PROPRIETAIRE,
                invited_by_name=request.user.full_name or request.user.email,
                expires_at=timezone.now() + timedelta(days=14),
            )
            utilisateur_existant = Utilisateur.objects.filter(email__iexact=email, is_active=True).first()
            if utilisateur_existant:
                membre, created = MembreEntreprise.objects.get_or_create(
                    utilisateur=utilisateur_existant,
                    entreprise=entreprise,
                    defaults={
                        "role": MembreEntreprise.Role.PROPRIETAIRE,
                        "is_active": True,
                    },
                )
                if not created:
                    membre.role = MembreEntreprise.Role.PROPRIETAIRE
                    membre.is_active = True
                    membre.save(update_fields=["role", "is_active"])
                inv.status = InvitationUtilisateur.Statut.ACCEPTEE
                inv.accepted_at = timezone.now()
                inv.save(update_fields=["status", "accepted_at"])

            cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
            try:
                send_mail(
                    subject=f"Invitation Propriétaire — {entreprise.name} ({cfg.platform_name})",
                    message=(
                        f"Bonjour {inv.recipient_name},\n\n"
                        f"Vous avez été désigné(e) comme Propriétaire du dossier {entreprise.name}.\n"
                        f"Code d'invitation : {inv.code}\nMotif : {raison}\n"
                    ),
                    from_email=getattr(cfg, "sender_email", "noreply@clairlivre.com"),
                    recipient_list=[email],
                    fail_silently=True,
                )
            except Exception:
                pass

            _enregistrer_audit_plateforme(
                request,
                action="proprietaire_invite",
                target_type="Entreprise",
                target_id=str(entreprise.id),
                target_label=f"{entreprise.name} -> {email}",
                company=entreprise,
                reason=raison,
                metadata={"inviteCode": inv.code},
            )
            membres_actifs = MembreEntreprise.objects.filter(entreprise=entreprise, is_active=True).count()
            entreprises_snapshot = _charger_entreprises_snapshot()
            counts = _collecter_compteurs_usage_sql()
            return Response(
                {
                    "ok": True,
                    "inviteCode": inv.code,
                    "company": serialiser_entreprise_plateforme_enrichie(
                        entreprise,
                        membres_actifs,
                        _logo_entreprise_snapshot(entreprise, entreprises_snapshot),
                        entreprises_snapshot,
                        counts,
                    ),
                }
            )

        # Transfert de propriété vers un utilisateur existant (par userId ou email)
        target_user_id = str(body.get("targetUserId") or "").strip()
        cible = None
        if target_user_id:
            cible = Utilisateur.objects.filter(id=target_user_id, is_active=True).first()
        elif email:
            cible = Utilisateur.objects.filter(email__iexact=email, is_active=True).first()
        if not cible:
            return Response({"detail": "Utilisateur cible introuvable ou inactif."}, status=status.HTTP_404_NOT_FOUND)

        MembreEntreprise.objects.filter(
            entreprise=entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        ).exclude(utilisateur=cible).update(role=MembreEntreprise.Role.ADMINISTRATEUR)

        membre_cible, _ = MembreEntreprise.objects.get_or_create(
            utilisateur=cible,
            entreprise=entreprise,
            defaults={"role": MembreEntreprise.Role.PROPRIETAIRE, "is_active": True},
        )
        membre_cible.role = MembreEntreprise.Role.PROPRIETAIRE
        membre_cible.is_active = True
        membre_cible.save(update_fields=["role", "is_active"])

        _enregistrer_audit_plateforme(
            request,
            action="propriete_transferee",
            target_type="Entreprise",
            target_id=str(entreprise.id),
            target_label=f"{entreprise.name} -> {cible.email}",
            company=entreprise,
            reason=raison,
        )
        membres_actifs = MembreEntreprise.objects.filter(entreprise=entreprise, is_active=True).count()
        entreprises_snapshot = _charger_entreprises_snapshot()
        counts = _collecter_compteurs_usage_sql()
        return Response(
            {
                "ok": True,
                "company": serialiser_entreprise_plateforme_enrichie(
                    entreprise,
                    membres_actifs,
                    _logo_entreprise_snapshot(entreprise, entreprises_snapshot),
                    entreprises_snapshot,
                    counts,
                ),
            }
        )


class PlateformeAdminEntrepriseRelancerView(APIView):
    """Envoi d'une relance e-mail ciblée au propriétaire (fin d'essai ou impayé SaaS)."""

    permission_classes = [EstStaffPlateforme]
    section_plateforme_requise = "overview"

    def post(self, request, company_id):
        entreprise = Entreprise.objects.filter(id=company_id).first()
        if not entreprise:
            return Response({"detail": "Entreprise introuvable."}, status=status.HTTP_404_NOT_FOUND)
        sub = getattr(entreprise, "abonnement", None)
        due_date = ""
        if sub:
            dt = sub.trial_end_at or sub.current_period_end
            due_date = dt.strftime("%d/%m/%Y") if dt else ""
        sent = notifier_proprietaires_entreprise(
            entreprise=entreprise,
            template_key="rappel_essai",
            variables={
                "plan_name": sub.plan_name_snapshot if sub else "Formule Pro PME",
                "due_date": due_date or "prochainement",
            },
        )
        _enregistrer_audit_plateforme(
            request,
            action="relance_email_envoyee",
            target_type="Entreprise",
            target_id=str(entreprise.id),
            target_label=entreprise.name,
            company=entreprise,
            reason=str((request.data or {}).get("reason") or "Relance échéance essai / paiement"),
            metadata={"emailsSent": sent},
        )
        return Response({"ok": True, "emailsSent": sent})


class PlateformeAdminEntreprisesGroupeesView(APIView):
    """Actions groupées sur plusieurs entreprises : relance e-mail ou changement de statut avec motif."""

    permission_classes = [EstSuperutilisateurPlateforme]

    @transaction.atomic
    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        company_ids = body.get("companyIds") or []
        action = str(body.get("action") or "").strip().lower()
        raison = str(body.get("reason") or "").strip()

        if not isinstance(company_ids, list) or not company_ids:
            return Response({"detail": "Sélectionnez au moins une entreprise."}, status=status.HTTP_400_BAD_REQUEST)
        if not raison:
            return Response({"detail": "Un motif administratif est obligatoire pour une action groupée."}, status=status.HTTP_400_BAD_REQUEST)

        entreprises = list(Entreprise.objects.select_related("abonnement").filter(id__in=company_ids))
        if not entreprises:
            return Response({"detail": "Aucune entreprise trouvée."}, status=status.HTTP_404_NOT_FOUND)

        if action == "send_reminder":
            total_sent = 0
            for ent in entreprises:
                sub = getattr(ent, "abonnement", None)
                dt = (sub.trial_end_at or sub.current_period_end) if sub else None
                total_sent += notifier_proprietaires_entreprise(
                    entreprise=ent,
                    template_key="rappel_essai",
                    variables={
                        "plan_name": sub.plan_name_snapshot if sub else "ClairLivre",
                        "due_date": dt.strftime("%d/%m/%Y") if dt else "prochainement",
                    },
                )
            _enregistrer_audit_plateforme(
                request,
                action="action_groupee_relance",
                target_type="Entreprises",
                target_label=f"{len(entreprises)} entreprise(s)",
                reason=raison,
                metadata={"companyIds": [str(e.id) for e in entreprises], "emailsSent": total_sent},
            )
            return Response({"ok": True, "processedCount": len(entreprises), "emailsSent": total_sent})

        if action == "change_status":
            target_status = str(body.get("status") or "").strip()
            if target_status not in STATUTS_ADMIN_AUTORISES:
                return Response({"detail": "Statut cible invalide."}, status=status.HTTP_400_BAD_REQUEST)
            for ent in entreprises:
                sub = getattr(ent, "abonnement", None)
                if not sub:
                    continue
                prev = sub.status
                sub.status = target_status
                sub.save(update_fields=["status", "updated_at"])
                if target_status == AbonnementEntreprise.Statut.SUSPENDU:
                    ent.is_suspended = True
                    ent.suspended_at = timezone.now()
                    ent.suspension_reason = raison[:500]
                    ent.save(update_fields=["is_suspended", "suspended_at", "suspension_reason"])
                HistoriqueAbonnement.objects.create(
                    entreprise=ent,
                    abonnement=sub,
                    action="action_groupee_statut",
                    previous_plan_code=sub.plan_code,
                    new_plan_code=sub.plan_code,
                    previous_status=prev,
                    new_status=target_status,
                    previous_cycle=sub.billing_cycle,
                    new_cycle=sub.billing_cycle,
                    amount_cents=0,
                    currency=sub.currency_snapshot,
                    actor_user_id=str(request.user.id),
                    actor_name=request.user.full_name or request.user.email,
                    reason=raison,
                )
            _enregistrer_audit_plateforme(
                request,
                action="action_groupee_statut",
                target_type="Entreprises",
                target_label=f"{len(entreprises)} entreprise(s) -> {target_status}",
                reason=raison,
                metadata={"companyIds": [str(e.id) for e in entreprises], "status": target_status},
            )
            return Response({"ok": True, "processedCount": len(entreprises)})

        return Response({"detail": "Action groupée inconnue."}, status=status.HTTP_400_BAD_REQUEST)


class PlateformeAdminEntreprisesExportCsvView(APIView):
    """Export CSV des métadonnées SaaS des entreprises (strictement sans données comptables)."""

    permission_classes = [EstStaffPlateforme]
    section_plateforme_lecture = "companies_read"

    def get(self, request):
        entreprises = (
            Entreprise.objects.select_related("abonnement")
            .prefetch_related("paiements_abonnement", "membres__utilisateur")
            .annotate(membres_actifs_count=Count("membres", filter=Q(membres__is_active=True)))
            .order_by("-created_at", "name")
        )
        entreprises_snapshot = _charger_entreprises_snapshot()
        counts_by_company = _collecter_compteurs_usage_sql()

        response = HttpResponse(content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = 'attachment; filename="clairlivre_entreprises_metadonnees.csv"'
        response.write("\ufeff")
        writer = csv.writer(response)
        writer.writerow(
            [
                "ID",
                "Nom entreprise",
                "Secteur",
                "Pays",
                "Ville",
                "Devise",
                "Proprietaire",
                "Email proprietaire",
                "Membres actifs",
                "Forfait",
                "Cycle",
                "Statut abonnement",
                "Echeance / Fin essai",
                "Onboarding (x/3)",
                "Anomalies",
                "Creation",
                "Derniere activite",
            ]
        )
        for e in entreprises:
            item = serialiser_entreprise_plateforme_enrichie(
                e,
                getattr(e, "membres_actifs_count", 0),
                "",
                entreprises_snapshot,
                counts_by_company,
            )
            sub = item.get("subscription") or {}
            ob = item.get("onboardingCounters") or {}
            anoms = ", ".join(a.get("label", "") for a in (item.get("anomalies") or []))
            writer.writerow(
                [
                    item["id"],
                    item["name"],
                    item["sector"],
                    item["country"] or item["countryCode"],
                    item["city"],
                    item["primaryCurrency"],
                    item["ownerName"] or "",
                    item["ownerEmail"] or "",
                    item["membersCount"],
                    sub.get("planNameSnapshot") or sub.get("planCode") or "",
                    sub.get("billingCycle") or "",
                    sub.get("status") or "",
                    sub.get("currentPeriodEnd") or sub.get("trialEndAt") or "",
                    f"{ob.get('completedCount', 0)}/{ob.get('totalSteps', 3)}",
                    anoms,
                    item["createdAt"] or "",
                    item["lastActivityAt"] or "",
                ]
            )
        _enregistrer_audit_plateforme(
            request,
            action="export_csv_metadonnees",
            target_type="Plateforme",
            target_label="Export CSV métadonnées entreprises",
            reason="Export administrateur (métadonnées uniquement)",
        )
        return response


class PlateformeAdminUtilisateurView(APIView):
    """Activation/désactivation compte utilisateur et attribution rôle staff plateforme."""

    permission_classes = [EstSuperutilisateurPlateforme]

    @transaction.atomic
    def patch(self, request, user_id):
        cible = Utilisateur.objects.prefetch_related("appartenances").filter(id=user_id).first()
        if not cible:
            return Response({"detail": "Utilisateur introuvable."}, status=status.HTTP_404_NOT_FOUND)

        body = request.data if isinstance(request.data, dict) else {}
        champs_maj: list[str] = []

        if "isActive" in body or "is_active" in body:
            val_active = bool(body.get("isActive") if "isActive" in body else body.get("is_active"))
            if str(cible.id) == str(request.user.id) and not val_active:
                return Response(
                    {"detail": "Vous ne pouvez pas désactiver votre propre compte superutilisateur."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            cible.is_active = val_active
            champs_maj.append("is_active")

        if "isStaff" in body or "is_staff" in body:
            val_staff = bool(body.get("isStaff") if "isStaff" in body else body.get("is_staff"))
            if str(cible.id) == str(request.user.id) and not val_staff:
                return Response(
                    {"detail": "Vous ne pouvez pas retirer votre propre accès d'administration Django."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            cible.is_staff = val_staff
            champs_maj.append("is_staff")

        if "platformRole" in body or "platform_role" in body:
            role_val = str(body.get("platformRole") if "platformRole" in body else body.get("platform_role") or "").strip().lower()
            if role_val not in {"", "support", "finance", "technique"}:
                return Response({"detail": "Rôle plateforme invalide (support, finance, technique)."}, status=status.HTTP_400_BAD_REQUEST)
            cible.platform_role = role_val
            champs_maj.append("platform_role")
            if role_val:
                cible.require_2fa_setup = True
                champs_maj.append("require_2fa_setup")

        if "twoFactorEnabled" in body:
            val_2fa = bool(body.get("twoFactorEnabled"))
            cible.two_factor_enabled = val_2fa
            if val_2fa and not cible.two_factor_enrolled_at:
                cible.two_factor_enrolled_at = timezone.now()
                champs_maj.append("two_factor_enrolled_at")
            champs_maj.append("two_factor_enabled")

        if champs_maj:
            cible.save(update_fields=list(dict.fromkeys(champs_maj)))
            _enregistrer_audit_plateforme(
                request,
                action="utilisateur_plateforme_modifie",
                target_type="Utilisateur",
                target_id=str(cible.id),
                target_label=cible.email,
                reason=str(body.get("reason") or "Ajustement compte / rôle plateforme"),
                metadata={"fields": champs_maj},
            )

        return Response(
            {
                "ok": True,
                "user": _serialiser_utilisateur_plateforme(cible, _collecter_avatars_snapshot()),
            }
        )


class PlateformeAdminUtilisateurReinitialiserMdpView(APIView):
    """Réinitialisation de mot de passe d'un utilisateur global par superutilisateur."""

    permission_classes = [EstSuperutilisateurPlateforme]

    def post(self, request, user_id):
        acteur: Utilisateur = request.user
        cible = (
            Utilisateur.objects.prefetch_related("appartenances__entreprise")
            .filter(id=user_id)
            .first()
        )
        if not cible:
            return Response({"ok": False, "detail": "Utilisateur introuvable."}, status=status.HTTP_404_NOT_FOUND)

        if str(cible.id) == str(acteur.id):
            return Response(
                {
                    "ok": False,
                    "detail": "Pour modifier votre propre mot de passe superutilisateur, utilisez la page « Mon profil ».",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        serializer = AdminReinitialiserMotDePasseMembreSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        mode = data["mode"]
        appartenances_actives = [m for m in cible.appartenances.all() if m.is_active and m.entreprise_id]
        entreprise_ref = appartenances_actives[0].entreprise if appartenances_actives else None

        if mode == "send_reset":
            try:
                defi = creer_et_envoyer_defi_reinitialisation(
                    utilisateur=cible,
                    channel=data.get("channel") or "auto",
                    request_ip=extraire_ip_cliente(request),
                    language=resoudre_langue_requete(request, utilisateur=cible, entreprise=entreprise_ref),
                )
            except ErreurLimiteDebit as exc:
                return Response(
                    {"ok": False, "detail": str(exc), "retry_after_seconds": exc.retry_after_seconds},
                    status=status.HTTP_429_TOO_MANY_REQUESTS,
                )
            except Exception:
                return Response(
                    {"ok": False, "detail": "Impossible d'envoyer le code de réinitialisation à cet utilisateur."},
                    status=status.HTTP_502_BAD_GATEWAY,
                )

            resume_audit = f"Code de réinitialisation envoyé par le superutilisateur plateforme ({defi.channel})"
            for appart in appartenances_actives:
                JournalAudit.enregistrer_scelle(
                    entreprise=appart.entreprise,
                    user_id=str(acteur.id),
                    user_name=acteur.full_name or acteur.email,
                    user_role="Superutilisateur plateforme",
                    action=JournalAudit.Action.MODIFICATION,
                    entity_type="Sécurité utilisateur",
                    entity_id=str(cible.id),
                    entity_label=cible.full_name or cible.email,
                    after_summary=resume_audit,
                )
            _enregistrer_audit_plateforme(
                request,
                action="reinitialisation_mdp_otp",
                target_type="Utilisateur",
                target_id=str(cible.id),
                target_label=cible.email,
                reason=resume_audit,
            )
            return Response(
                {
                    "ok": True,
                    "mode": "send_reset",
                    "channel": defi.channel,
                    "resolvedUserId": str(cible.id),
                    "user": _serialiser_utilisateur_plateforme(cible, _collecter_avatars_snapshot()),
                    "message": f"Un code de réinitialisation a été envoyé à {cible.full_name or cible.email}.",
                }
            )

        temp_password = data["temporary_password"]
        must_change = bool(data.get("must_change_password", True))
        revoke_sessions = bool(data.get("revoke_sessions", True))
        try:
            validate_password(temp_password, user=cible)
        except DjangoValidationError as exc:
            return Response({"ok": False, "detail": " ".join(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)

        maintenant = timezone.now()
        with transaction.atomic():
            cible.set_password(temp_password)
            cible.password_updated_at = maintenant
            cible.must_change_password = must_change
            cible.credential_version = int(getattr(cible, "credential_version", 0) or 0) + 1
            cible.save(
                update_fields=["password", "password_updated_at", "must_change_password", "credential_version"]
            )
            if revoke_sessions:
                revoquer_jetons_utilisateur(cible)
                SessionActivePlateforme.objects.filter(utilisateur=cible, is_active=True).update(
                    is_active=False,
                    revoked_at=maintenant,
                    revoked_by_name=acteur.full_name or acteur.email,
                )
            synchroniser_champs_mdp_snapshot(cible)
            resume_audit = (
                "Mot de passe temporaire défini par le superutilisateur plateforme"
                f"{' (renouvellement imposé)' if must_change else ''}"
            )
            for appart in appartenances_actives:
                JournalAudit.enregistrer_scelle(
                    entreprise=appart.entreprise,
                    user_id=str(acteur.id),
                    user_name=acteur.full_name or acteur.email,
                    user_role="Superutilisateur plateforme",
                    action=JournalAudit.Action.MODIFICATION,
                    entity_type="Sécurité utilisateur",
                    entity_id=str(cible.id),
                    entity_label=cible.full_name or cible.email,
                    after_summary=resume_audit,
                )
            _enregistrer_audit_plateforme(
                request,
                action="reinitialisation_mdp_temporaire",
                target_type="Utilisateur",
                target_id=str(cible.id),
                target_label=cible.email,
                reason=resume_audit,
            )
        return Response(
            {
                "ok": True,
                "mode": "temp_password",
                "resolvedUserId": str(cible.id),
                "mustChangePassword": must_change,
                "passwordUpdatedAt": maintenant.isoformat(),
                "user": _serialiser_utilisateur_plateforme(cible, _collecter_avatars_snapshot()),
                "message": f"Mot de passe temporaire enregistré pour {cible.full_name or cible.email}.",
            }
        )


class PlateformeAdminUtilisateurDeconnecterView(APIView):
    """Déconnexion forcée de toutes les sessions actives d'un utilisateur."""

    permission_classes = [EstStaffPlateforme]
    section_plateforme_requise = "sessions"

    def post(self, request, user_id):
        cible = Utilisateur.objects.filter(id=user_id).first()
        if not cible:
            return Response({"detail": "Utilisateur introuvable."}, status=status.HTTP_404_NOT_FOUND)
        maintenant = timezone.now()
        cible.credential_version = int(getattr(cible, "credential_version", 0) or 0) + 1
        cible.save(update_fields=["credential_version"])
        revoquer_jetons_utilisateur(cible)
        count = SessionActivePlateforme.objects.filter(utilisateur=cible, is_active=True).update(
            is_active=False,
            revoked_at=maintenant,
            revoked_by_name=request.user.full_name or request.user.email,
        )
        _enregistrer_audit_plateforme(
            request,
            action="deconnexion_forcee_utilisateur",
            target_type="Utilisateur",
            target_id=str(cible.id),
            target_label=cible.email,
            reason=str((request.data or {}).get("reason") or "Déconnexion forcée par l'administration plateforme"),
            metadata={"revokedSessions": count},
        )
        return Response({"ok": True, "revokedSessions": count})


class PlateformeAdminAuditView(APIView):
    """Consultation en lecture seule et filtrée du journal d'audit des actions plateforme."""

    permission_classes = [EstStaffPlateforme]
    section_plateforme_lecture = "audit_read"

    def get(self, request):
        qs = AuditPlateforme.objects.all()
        actor = (request.query_params.get("actor") or "").strip()
        action = (request.query_params.get("action") or "").strip()
        company_id = (request.query_params.get("companyId") or "").strip()
        date_from = (request.query_params.get("dateFrom") or "").strip()
        date_to = (request.query_params.get("dateTo") or "").strip()
        if actor:
            qs = qs.filter(Q(actor_name__icontains=actor) | Q(actor_email__icontains=actor))
        if action:
            qs = qs.filter(action=action)
        if company_id:
            qs = qs.filter(company_id=company_id)
        if date_from:
            qs = qs.filter(created_at__date__gte=date_from)
        if date_to:
            qs = qs.filter(created_at__date__lte=date_to)
        return Response({"ok": True, "logs": [_serialiser_audit(a) for a in qs[:200]]})


class PlateformeAdminCouponsView(APIView):
    """Liste et création de coupons / codes promo."""

    permission_classes = [EstStaffPlateforme]
    section_plateforme_lecture = "overview"
    section_plateforme_requise = "coupons"

    def get(self, _request):
        return Response({"ok": True, "coupons": [_serialiser_coupon(c) for c in CouponPlateforme.objects.all()]})

    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        code = str(body.get("code") or "").strip().upper()
        if not code:
            return Response({"detail": "Code promo obligatoire."}, status=status.HTTP_400_BAD_REQUEST)
        if CouponPlateforme.objects.filter(code__iexact=code).exists():
            return Response({"detail": "Ce code promo existe déjà."}, status=status.HTTP_400_BAD_REQUEST)
        coupon = CouponPlateforme.objects.create(
            code=code[:40],
            description=str(body.get("description") or "").strip()[:255],
            discount_type="fixed_cents" if body.get("discountType") == "fixed_cents" else "percent",
            discount_value=max(1, int(body.get("discountValue") or 10)),
            currency=str(body.get("currency") or "USD").strip().upper()[:3],
            applicable_plan_code=str(body.get("applicablePlanCode") or "").strip(),
            max_redemptions=int(body["maxRedemptions"]) if body.get("maxRedemptions") else None,
            is_active=body.get("isActive", True) is not False,
        )
        _enregistrer_audit_plateforme(
            request,
            action="coupon_cree",
            target_type="CouponPlateforme",
            target_id=str(coupon.id),
            target_label=coupon.code,
            reason=str(body.get("reason") or "Création coupon promotionnel"),
        )
        return Response({"ok": True, "coupon": _serialiser_coupon(coupon)}, status=status.HTTP_201_CREATED)


class PlateformeAdminCouponDetailView(APIView):
    permission_classes = [EstStaffPlateforme]
    section_plateforme_requise = "coupons"

    def patch(self, request, coupon_id):
        c = CouponPlateforme.objects.filter(id=coupon_id).first()
        if not c:
            return Response({"detail": "Coupon introuvable."}, status=status.HTTP_404_NOT_FOUND)
        body = request.data if isinstance(request.data, dict) else {}
        if "isActive" in body:
            c.is_active = bool(body["isActive"])
        if "description" in body:
            c.description = str(body["description"] or "")[:255]
        c.save()
        return Response({"ok": True, "coupon": _serialiser_coupon(c)})

    def delete(self, request, coupon_id):
        c = CouponPlateforme.objects.filter(id=coupon_id).first()
        if not c:
            return Response({"detail": "Coupon introuvable."}, status=status.HTTP_404_NOT_FOUND)
        code = c.code
        c.delete()
        _enregistrer_audit_plateforme(
            request,
            action="coupon_supprime",
            target_type="CouponPlateforme",
            target_label=code,
            reason="Suppression code promo",
        )
        return Response({"ok": True})


class PlateformeAdminFeatureFlagsView(APIView):
    permission_classes = [EstStaffPlateforme]
    section_plateforme_lecture = "overview"
    section_plateforme_requise = "feature_flags"

    def get(self, _request):
        return Response({"ok": True, "featureFlags": [_serialiser_feature_flag(f) for f in FeatureFlagPlateforme.objects.all()]})

    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        key = str(body.get("key") or "").strip().lower()
        name = str(body.get("name") or "").strip()
        if not key or not name:
            return Response({"detail": "Clé et nom requis."}, status=status.HTTP_400_BAD_REQUEST)
        flag, created = FeatureFlagPlateforme.objects.update_or_create(
            key=key[:64],
            defaults={
                "name": name[:120],
                "description": str(body.get("description") or "").strip(),
                "enabled_globally": bool(body.get("enabledGlobally")),
                "plan_codes": list(body.get("planCodes") or []),
                "company_ids": list(body.get("companyIds") or []),
            },
        )
        _enregistrer_audit_plateforme(
            request,
            action="feature_flag_maj" if not created else "feature_flag_cree",
            target_type="FeatureFlagPlateforme",
            target_id=str(flag.id),
            target_label=flag.key,
            reason=f"Global={flag.enabled_globally}",
        )
        return Response({"ok": True, "featureFlag": _serialiser_feature_flag(flag)})


class PlateformeAdminTicketsView(APIView):
    permission_classes = [EstStaffPlateforme]
    section_plateforme_lecture = "overview"
    section_plateforme_requise = "tickets"

    def get(self, _request):
        tickets = TicketSupportPlateforme.objects.select_related("entreprise").all()[:100]
        return Response({"ok": True, "tickets": [_serialiser_ticket(t) for t in tickets]})

    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        subject = str(body.get("subject") or "").strip()
        requester_email = str(body.get("requesterEmail") or "").strip().lower()
        if not subject or not requester_email:
            return Response({"detail": "Objet et courriel du demandeur requis."}, status=status.HTTP_400_BAD_REQUEST)
        company = None
        if body.get("companyId"):
            company = Entreprise.objects.filter(id=body.get("companyId")).first()
        ref = f"SUP-{secrets.token_hex(3).upper()}"
        ticket = TicketSupportPlateforme.objects.create(
            reference=ref,
            entreprise=company,
            company_name=(company.name if company else str(body.get("companyName") or ""))[:180],
            requester_email=requester_email,
            subject=subject[:200],
            description=str(body.get("description") or "").strip(),
            category=str(body.get("category") or "general")[:40],
            priority=str(body.get("priority") or "normale") if str(body.get("priority") or "normale") in {"basse", "normale", "haute", "urgente"} else "normale",
        )
        _enregistrer_audit_plateforme(
            request,
            action="ticket_cree",
            target_type="TicketSupport",
            target_id=str(ticket.id),
            target_label=ticket.reference,
            company=company,
            reason=ticket.subject,
        )
        return Response({"ok": True, "ticket": _serialiser_ticket(ticket)}, status=status.HTTP_201_CREATED)

    def patch(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        ticket = TicketSupportPlateforme.objects.filter(id=body.get("id")).first()
        if not ticket:
            return Response({"detail": "Ticket introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if body.get("status") in {"ouvert", "en_cours", "en_attente", "resolu", "ferme"}:
            ticket.status = body["status"]
        if body.get("priority") in {"basse", "normale", "haute", "urgente"}:
            ticket.priority = body["priority"]
        if "resolutionNote" in body:
            ticket.resolution_note = str(body["resolutionNote"] or "")
        if "assignedToName" in body:
            ticket.assigned_to_name = str(body["assignedToName"] or "")[:160]
        ticket.save()
        _enregistrer_audit_plateforme(
            request,
            action="ticket_maj",
            target_type="TicketSupport",
            target_id=str(ticket.id),
            target_label=ticket.reference,
            company=ticket.entreprise,
            reason=f"Statut -> {ticket.status}",
        )
        return Response({"ok": True, "ticket": _serialiser_ticket(ticket)})


class PlateformeAdminAnnoncesView(APIView):
    permission_classes = [EstStaffPlateforme]
    section_plateforme_lecture = "overview"
    section_plateforme_requise = "announcements"

    def get(self, _request):
        return Response({"ok": True, "announcements": [_serialiser_annonce(a) for a in AnnonceGlobalePlateforme.objects.all()[:50]]})

    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        title = str(body.get("title") or "").strip()
        message = str(body.get("message") or "").strip()
        if not title or not message:
            return Response({"detail": "Titre et message requis."}, status=status.HTTP_400_BAD_REQUEST)
        severity = str(body.get("severity") or "info")
        if severity not in {"info", "warning", "maintenance"}:
            severity = "info"
        send_bulk = bool(body.get("sendEmailToOwners"))
        emails_sent = 0
        if send_bulk:
            cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
            owners = (
                MembreEntreprise.objects.select_related("utilisateur")
                .filter(role=MembreEntreprise.Role.PROPRIETAIRE, is_active=True)
                .values_list("utilisateur__email", flat=True)
                .distinct()
            )
            destinataires = [e for e in owners if e]
            if destinataires:
                try:
                    emails_sent = int(
                        send_mail(
                            subject=f"[{cfg.platform_name}] {title}",
                            message=message,
                            from_email=getattr(cfg, "sender_email", "noreply@clairlivre.com"),
                            recipient_list=list(destinataires),
                            fail_silently=True,
                        )
                        or 0
                    )
                except Exception:
                    emails_sent = 0

        annonce = AnnonceGlobalePlateforme.objects.create(
            title=title[:160],
            message=message,
            severity=severity,
            is_active=body.get("isActive", True) is not False,
            show_banner=body.get("showBanner", True) is not False,
            send_email_to_owners=send_bulk,
            emails_sent_count=emails_sent,
            created_by_name=request.user.full_name or request.user.email,
        )
        _enregistrer_audit_plateforme(
            request,
            action="annonce_globale_publiee",
            target_type="AnnonceGlobale",
            target_id=str(annonce.id),
            target_label=annonce.title,
            reason=f"Sévérité={severity}, e-mails={emails_sent}",
        )
        return Response({"ok": True, "announcement": _serialiser_annonce(annonce)}, status=status.HTTP_201_CREATED)

    def patch(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        annonce = AnnonceGlobalePlateforme.objects.filter(id=body.get("id")).first()
        if not annonce:
            return Response({"detail": "Annonce introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if "isActive" in body:
            annonce.is_active = bool(body["isActive"])
        if "showBanner" in body:
            annonce.show_banner = bool(body["showBanner"])
        annonce.save()
        return Response({"ok": True, "announcement": _serialiser_annonce(annonce)})


class AnnoncesActivesPubliquesView(APIView):
    """Lecture publique des bannières d'annonces globales actives (maintenance / information)."""

    permission_classes = [permissions.AllowAny]

    def get(self, _request):
        cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
        annonces = AnnonceGlobalePlateforme.objects.filter(is_active=True, show_banner=True)[:5]
        return Response(
            {
                "ok": True,
                "maintenanceMode": bool(getattr(cfg, "maintenance_mode", False)),
                "maintenanceNotice": cfg.maintenance_notice or "",
                "announcements": [_serialiser_annonce(a) for a in annonces],
            }
        )


class PlateformeAdminRgpdView(APIView):
    permission_classes = [EstStaffPlateforme]
    section_plateforme_lecture = "gdpr_read"

    def get(self, _request):
        qs = DemandeRGPDPlateforme.objects.select_related("entreprise").all()[:60]
        return Response({"ok": True, "requests": [_serialiser_rgpd(d) for d in qs]})

    def post(self, request):
        if not getattr(request.user, "is_superuser", False):
            return Response({"detail": "Action réservée au superutilisateur."}, status=status.HTTP_403_FORBIDDEN)
        body = request.data if isinstance(request.data, dict) else {}
        entreprise = Entreprise.objects.filter(id=body.get("companyId")).first()
        if not entreprise:
            return Response({"detail": "Entreprise introuvable."}, status=status.HTTP_404_NOT_FOUND)
        req_type = "suppression" if body.get("requestType") == "suppression" else "export"
        raison = str(body.get("reason") or "").strip()
        if not raison:
            return Response({"detail": "Un motif est requis pour enregistrer une demande RGPD."}, status=status.HTTP_400_BAD_REQUEST)
        demande = DemandeRGPDPlateforme.objects.create(
            entreprise=entreprise,
            company_name=entreprise.name,
            request_type=req_type,
            requester_email=str(body.get("requesterEmail") or entreprise.email or request.user.email).strip(),
            status=DemandeRGPDPlateforme.Statut.TERMINEE if body.get("processNow") else DemandeRGPDPlateforme.Statut.EN_ATTENTE,
            reason=raison,
            processed_by_name=request.user.full_name or request.user.email if body.get("processNow") else "",
            processed_at=timezone.now() if body.get("processNow") else None,
            trace_summary=(
                f"Export métadonnées SaaS généré sans contenu comptable ({entreprise.name})"
                if req_type == "export" and body.get("processNow")
                else f"Demande RGPD ({req_type}) enregistrée"
            ),
        )
        _enregistrer_audit_plateforme(
            request,
            action=f"rgpd_{req_type}",
            target_type="DemandeRGPD",
            target_id=str(demande.id),
            target_label=entreprise.name,
            company=entreprise,
            reason=raison,
        )
        return Response({"ok": True, "request": _serialiser_rgpd(demande)}, status=status.HTTP_201_CREATED)


class PlateformeAdminModelesEmailsView(APIView):
    permission_classes = [EstStaffPlateforme]
    section_plateforme_lecture = "overview"
    section_plateforme_requise = "email_templates"

    def get(self, _request):
        modeles = assurer_modeles_email_par_defaut()
        return Response({"ok": True, "templates": [_serialiser_modele_email(m) for m in modeles]})

    def patch(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        key = str(body.get("key") or "").strip()
        modele = ModeleEmailPlateforme.objects.filter(key=key).first()
        if not modele:
            return Response({"detail": "Modèle e-mail introuvable."}, status=status.HTTP_404_NOT_FOUND)
        if "subject" in body:
            modele.subject = str(body["subject"] or "")[:200]
        if "bodyText" in body:
            modele.body_text = str(body["bodyText"] or "")
        modele.save()
        _enregistrer_audit_plateforme(
            request,
            action="modele_email_modifie",
            target_type="ModeleEmail",
            target_id=str(modele.id),
            target_label=modele.key,
            reason=f"Mise à jour modèle {modele.name}",
        )
        return Response({"ok": True, "template": _serialiser_modele_email(modele)})


class PlateformeAdminAccesSupportView(APIView):
    """Accès exceptionnel temporaire et tracé aux métadonnées d'une entreprise (désactivé par défaut)."""

    permission_classes = [EstSuperutilisateurPlateforme]

    def get(self, _request):
        qs = AccesSupportExceptionnel.objects.select_related("entreprise").all()[:50]
        return Response({"ok": True, "accesses": [_serialiser_acces_support(a) for a in qs]})

    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        action = str(body.get("action") or "grant").strip().lower()
        if action == "revoke":
            acc = AccesSupportExceptionnel.objects.select_related("entreprise").filter(id=body.get("id")).first()
            if not acc:
                return Response({"detail": "Autorisation introuvable."}, status=status.HTTP_404_NOT_FOUND)
            acc.is_active = False
            acc.revoked_at = timezone.now()
            acc.save(update_fields=["is_active", "revoked_at"])
            _enregistrer_audit_plateforme(
                request,
                action="acces_support_revoque",
                target_type="AccesSupportExceptionnel",
                target_id=str(acc.id),
                target_label=acc.target_staff_name,
                company=acc.entreprise,
                reason=str(body.get("reason") or "Révocation manuelle"),
            )
            return Response({"ok": True, "access": _serialiser_acces_support(acc)})

        entreprise = Entreprise.objects.filter(id=body.get("companyId")).first()
        staff = Utilisateur.objects.filter(id=body.get("staffUserId")).first()
        reason = str(body.get("reason") or "").strip()
        duration_hours = max(1, min(72, int(body.get("durationHours") or 4)))
        if not entreprise or not staff or not reason:
            return Response(
                {"detail": "Entreprise, collaborateur staff, durée et motif sont obligatoires."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        acc = AccesSupportExceptionnel.objects.create(
            entreprise=entreprise,
            granted_by_id=str(request.user.id),
            granted_by_name=request.user.full_name or request.user.email,
            target_staff_id=str(staff.id),
            target_staff_name=staff.full_name or staff.email,
            reason=reason,
            is_active=True,
            expires_at=timezone.now() + timedelta(hours=duration_hours),
        )
        _enregistrer_audit_plateforme(
            request,
            action="acces_support_accorde",
            target_type="AccesSupportExceptionnel",
            target_id=str(acc.id),
            target_label=f"{staff.email} ({duration_hours}h)",
            company=entreprise,
            reason=reason,
        )
        return Response({"ok": True, "access": _serialiser_acces_support(acc)}, status=status.HTTP_201_CREATED)


class PlateformeAdminMonProfilView(APIView):
    """Permet au superutilisateur plateforme de mettre à jour son propre profil et sa photo."""

    permission_classes = [EstSuperutilisateurPlateforme]

    def patch(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        utilisateur = request.user
        champs_maj: list[str] = []

        if "name" in body or "fullName" in body:
            nom = body.get("name") if "name" in body else body.get("fullName")
            nom_propre = str(nom or "").strip()
            if not nom_propre:
                return Response(
                    {"detail": "Le nom complet ne peut pas être vide."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            utilisateur.full_name = nom_propre[:160]
            champs_maj.append("full_name")

        if "avatarDataUrl" in body:
            ok_avatar, avatar_valide, err_avatar = valider_avatar_data_url(body.get("avatarDataUrl"))
            if not ok_avatar:
                return Response({"detail": err_avatar}, status=status.HTTP_400_BAD_REQUEST)
            utilisateur.avatar_data_url = avatar_valide
            champs_maj.append("avatar_data_url")

        if "jobTitle" in body:
            jt_brut = body.get("jobTitle")
            utilisateur.job_title = "" if jt_brut is None else str(jt_brut).strip()[:120]
            champs_maj.append("job_title")

        if "bio" in body:
            bio_brut = body.get("bio")
            utilisateur.bio = "" if bio_brut is None else str(bio_brut).strip()[:2000]
            champs_maj.append("bio")

        with transaction.atomic():
            if champs_maj:
                utilisateur.save(update_fields=champs_maj)
                snap = EspaceSnapshot.objects.select_for_update().filter(id=1).first()
                if snap and isinstance(snap.payload, dict):
                    uid_str = str(utilisateur.id)
                    email_norm = (utilisateur.email or "").strip().lower()
                    modifie = False
                    payload = dict(snap.payload)

                    def _appliquer_champs(entree: dict) -> None:
                        if "full_name" in champs_maj:
                            entree["name"] = utilisateur.full_name
                        if "avatar_data_url" in champs_maj:
                            if utilisateur.avatar_data_url:
                                entree["avatarDataUrl"] = utilisateur.avatar_data_url
                            else:
                                entree.pop("avatarDataUrl", None)
                        if "job_title" in champs_maj:
                            if utilisateur.job_title:
                                entree["jobTitle"] = utilisateur.job_title
                            else:
                                entree.pop("jobTitle", None)
                        if "bio" in champs_maj:
                            if utilisateur.bio:
                                entree["bio"] = utilisateur.bio
                            else:
                                entree.pop("bio", None)

                    su_snap = construire_superuser_snapshot(utilisateur)
                    platform_superusers = list(payload.get("platformSuperusers") or [])
                    su_trouve = False
                    for idx_su, su in enumerate(platform_superusers):
                        if not isinstance(su, dict):
                            continue
                        if str(su.get("id") or "") == uid_str or (
                            email_norm and str(su.get("email") or "").strip().lower() == email_norm
                        ):
                            maj_su = dict(su)
                            _appliquer_champs(maj_su)
                            platform_superusers[idx_su] = maj_su
                            su_trouve = True
                            modifie = True
                    if not su_trouve:
                        platform_superusers.append(su_snap)
                        modifie = True
                    payload["platformSuperusers"] = platform_superusers

                    unattached = list(payload.get("unattachedUsers") or [])
                    for idx_uu, uu in enumerate(unattached):
                        if not isinstance(uu, dict):
                            continue
                        if str(uu.get("id") or "") == uid_str or (
                            email_norm and str(uu.get("email") or "").strip().lower() == email_norm
                        ):
                            maj_uu = dict(uu)
                            _appliquer_champs(maj_uu)
                            unattached[idx_uu] = maj_uu
                            modifie = True
                    if unattached:
                        payload["unattachedUsers"] = unattached

                    companies = payload.get("companies")
                    if isinstance(companies, dict):
                        for comp in companies.values():
                            if not isinstance(comp, dict) or not isinstance(comp.get("users"), list):
                                continue
                            for u in comp["users"]:
                                if not isinstance(u, dict):
                                    continue
                                if str(u.get("id") or "") == uid_str or (
                                    email_norm and str(u.get("email") or "").strip().lower() == email_norm
                                ):
                                    _appliquer_champs(u)
                                    modifie = True
                    if modifie:
                        snap.payload = payload
                        snap.save(update_fields=["payload", "updated_at"])

        return Response(
            {
                "ok": True,
                "superuser": construire_superuser_snapshot(utilisateur),
            }
        )
