"""Vues d'administration générale de la plateforme réservées exclusivement aux superutilisateurs Django."""
from datetime import timedelta
import logging
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.utilisateurs.models import MembreEntreprise, Utilisateur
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
    Entreprise,
    EspaceSnapshot,
    HistoriqueAbonnement,
    JournalAudit,
    PaiementAbonnement,
    PlanAbonnement,
    PlateformeConfig,
)
from .permissions import EstSuperutilisateurPlateforme
from .serializers import (
    AbonnementEntrepriseSerializer,
    PaiementAbonnementSerializer,
    PlanAbonnementSerializer,
    PlateformeConfigSerializer,
)
from .services_abonnement import assurer_forfaits_par_defaut, synchroniser_expiration_abonnement
from .services_snapshot import construire_superuser_snapshot, valider_avatar_data_url
from .utils_timezone import resoudre_langue_requete

logger = logging.getLogger("clairlivre.auth")

STATUTS_ADMIN_AUTORISES = {
    AbonnementEntreprise.Statut.GRATUIT,
    AbonnementEntreprise.Statut.ESSAI,
    AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT,
    AbonnementEntreprise.Statut.ACTIF,
    AbonnementEntreprise.Statut.EXPIRE,
    AbonnementEntreprise.Statut.ANNULE,
}


def _charger_entreprises_snapshot() -> dict:
    payload = EspaceSnapshot.objects.filter(id=1).values_list("payload", flat=True).first()
    entreprises = payload.get("companies") if isinstance(payload, dict) else None
    return entreprises if isinstance(entreprises, dict) else {}


def _logo_entreprise_snapshot(entreprise: Entreprise, entreprises_snapshot: dict) -> str:
    dossier = entreprises_snapshot.get(str(entreprise.id))
    settings = dossier.get("settings") if isinstance(dossier, dict) else None
    logo = settings.get("logoDataUrl") if isinstance(settings, dict) else None
    return logo if isinstance(logo, str) else ""


def _serialiser_entreprise_plateforme(
    entreprise: Entreprise,
    membres_actifs_count: int,
    logo_data_url: str = "",
) -> dict:
    abonnement = getattr(entreprise, "abonnement", None)
    if abonnement is not None:
        abonnement = synchroniser_expiration_abonnement(abonnement)
        sub_data = AbonnementEntrepriseSerializer(abonnement).data
    else:
        sub_data = None
    owner_membership = (
        entreprise.membres.select_related("utilisateur")
        .filter(role=MembreEntreprise.Role.PROPRIETAIRE, is_active=True)
        .order_by("joined_at", "id")
        .first()
    )
    owner = owner_membership.utilisateur if owner_membership else None
    paiements_list = list(entreprise.paiements_abonnement.all())
    pending_payments_count = sum(
        1
        for p in paiements_list
        if p.status
        in {
            PaiementAbonnement.Statut.EN_ATTENTE,
            PaiementAbonnement.Statut.EN_VERIFICATION,
        }
    )
    return {
        "id": str(entreprise.id),
        "name": entreprise.name,
        "logoDataUrl": entreprise.logo_data_url or logo_data_url or "",
        "sector": entreprise.sector,
        "countryCode": entreprise.country_code,
        "country": entreprise.country,
        "city": entreprise.city,
        "primaryCurrency": entreprise.primary_currency,
        "timezone": entreprise.timezone,
        "language": entreprise.language,
        "countryPackCode": entreprise.country_pack_code,
        "accountingStandard": entreprise.accounting_standard,
        "nif": entreprise.nif,
        "createdAt": entreprise.created_at.isoformat() if entreprise.created_at else None,
        "membersCount": int(membres_actifs_count),
        "ownerId": str(owner.id) if owner else None,
        "ownerName": owner.full_name or owner.email if owner else None,
        "ownerEmail": owner.email if owner else None,
        "pendingPaymentsCount": int(pending_payments_count),
        "payments": PaiementAbonnementSerializer(paiements_list[:10], many=True).data,
        "subscription": sub_data,
    }


def _serialiser_utilisateur_plateforme(user: Utilisateur) -> dict:
    appartenances = [m for m in user.appartenances.all() if m.is_active]
    roles_uniques = sorted({m.role for m in appartenances if m.role})
    return {
        "id": str(user.id),
        "email": user.email,
        "username": user.username,
        "fullName": user.full_name or user.email,
        "phoneE164": user.phone_e164 or "",
        "phoneVerified": bool(user.phone_verified),
        "isActive": bool(user.is_active),
        "isStaff": bool(user.is_staff),
        "isSuperuser": bool(user.is_superuser),
        "authProvider": user.auth_provider,
        "hasUsablePassword": bool(user.has_usable_password()),
        "mustChangePassword": bool(getattr(user, "must_change_password", False)),
        "createdAt": user.date_joined.isoformat() if getattr(user, "date_joined", None) else None,
        "lastLogin": user.last_login.isoformat() if user.last_login else None,
        "companiesCount": len(appartenances),
        "rolesSummary": ", ".join(roles_uniques) if roles_uniques else ("Superutilisateur plateforme" if user.is_superuser else "Aucun dossier"),
    }


class PlateformeAdminApercuView(APIView):
    """Console globale du superutilisateur : métadonnées entreprises, abonnements, forfaits et utilisateurs.
    Ne retourne jamais de données comptables journalières d'entreprises tierces."""

    permission_classes = [EstSuperutilisateurPlateforme]

    def get(self, _request):
        cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
        plans = assurer_forfaits_par_defaut()

        entreprises = (
            Entreprise.objects.select_related("abonnement")
            .prefetch_related("paiements_abonnement")
            .annotate(membres_actifs_count=Count("membres", filter=Q(membres__is_active=True)))
            .order_by("-created_at", "name")
        )
        entreprises_snapshot = _charger_entreprises_snapshot()
        entreprises_data = [
            _serialiser_entreprise_plateforme(
                e,
                getattr(e, "membres_actifs_count", 0),
                _logo_entreprise_snapshot(e, entreprises_snapshot),
            )
            for e in entreprises
        ]

        utilisateurs = (
            Utilisateur.objects.prefetch_related("appartenances")
            .order_by("-date_joined", "email")
        )
        utilisateurs_data = [_serialiser_utilisateur_plateforme(u) for u in utilisateurs]

        trials_count = 0
        active_paid_count = 0
        pending_payments_count = 0
        free_count = 0
        expired_count = 0
        for e in entreprises_data:
            sub = e.get("subscription") or {}
            st = sub.get("status")
            nb_en_attente = int(e.get("pendingPaymentsCount") or 0)
            if nb_en_attente > 0:
                pending_payments_count += nb_en_attente
            elif st == AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT:
                pending_payments_count += 1
            if st == AbonnementEntreprise.Statut.ESSAI:
                trials_count += 1
            elif st == AbonnementEntreprise.Statut.ACTIF:
                active_paid_count += 1
            elif st == AbonnementEntreprise.Statut.GRATUIT:
                free_count += 1
            elif st in (AbonnementEntreprise.Statut.EXPIRE, AbonnementEntreprise.Statut.ANNULE):
                expired_count += 1

        return Response(
            {
                "ok": True,
                "kpis": {
                    "totalCompanies": len(entreprises_data),
                    "activeUsers": sum(1 for u in utilisateurs_data if u["isActive"]),
                    "totalUsers": len(utilisateurs_data),
                    "trialsCount": trials_count,
                    "activePaidCount": active_paid_count,
                    "pendingPaymentsCount": pending_payments_count,
                    "freeCount": free_count,
                    "expiredCount": expired_count,
                },
                "platform": PlateformeConfigSerializer(cfg).data,
                "plans": PlanAbonnementSerializer(plans, many=True).data,
                "companies": entreprises_data,
                "users": utilisateurs_data,
            }
        )


class PlateformeAdminEntrepriseAbonnementView(APIView):
    """Permet au superutilisateur d'ajuster le forfait, le statut ou la durée d'essai d'une entreprise."""

    permission_classes = [EstSuperutilisateurPlateforme]

    @transaction.atomic
    def patch(self, request, company_id):
        entreprise = Entreprise.objects.filter(id=company_id).first()
        if not entreprise:
            return Response({"detail": "Entreprise introuvable."}, status=status.HTTP_404_NOT_FOUND)

        body = request.data if isinstance(request.data, dict) else {}
        plans = assurer_forfaits_par_defaut()
        abonnement = AbonnementEntreprise.objects.filter(entreprise=entreprise).select_related("plan").first()

        if abonnement is None:
            plan_defaut = next((p for p in plans if p.code == "pro"), plans[0])
            abonnement = AbonnementEntreprise.objects.create(
                entreprise=entreprise,
                plan=plan_defaut,
                plan_code=plan_defaut.code,
                plan_name_snapshot=plan_defaut.name,
                status=AbonnementEntreprise.Statut.ESSAI,
                modality=AbonnementEntreprise.Modalite.ESSAI,
                billing_cycle=AbonnementEntreprise.Frequence.MENSUEL,
                unit_price_cents_snapshot=plan_defaut.monthly_price_cents,
                currency_snapshot=plan_defaut.currency,
                trial_days_snapshot=plan_defaut.trial_duration_days,
                trial_start_at=timezone.now(),
                trial_end_at=timezone.now() + timedelta(days=plan_defaut.trial_duration_days or 30),
                current_period_start=timezone.now(),
                current_period_end=timezone.now() + timedelta(days=plan_defaut.trial_duration_days or 30),
            )

        ancien_plan = abonnement.plan_code
        ancien_statut = abonnement.status
        ancien_cycle = abonnement.billing_cycle

        plan_code = (body.get("planCode") or body.get("plan_code") or "").strip()
        if plan_code:
            plan_cible = next((p for p in plans if p.code.lower() == plan_code.lower()), None)
            if not plan_cible:
                return Response({"detail": "Forfait introuvable."}, status=status.HTTP_400_BAD_REQUEST)
            abonnement.plan = plan_cible
            abonnement.plan_code = plan_cible.code
            abonnement.plan_name_snapshot = plan_cible.name
            abonnement.currency_snapshot = plan_cible.currency
            if plan_cible.is_free:
                abonnement.unit_price_cents_snapshot = 0
                abonnement.billing_cycle = AbonnementEntreprise.Frequence.AUCUN
                abonnement.modality = AbonnementEntreprise.Modalite.GRATUIT
            else:
                abonnement.unit_price_cents_snapshot = (
                    plan_cible.annual_price_cents
                    if abonnement.billing_cycle == AbonnementEntreprise.Frequence.ANNUEL
                    else plan_cible.monthly_price_cents
                )

        nouveau_statut = (body.get("status") or "").strip()
        if nouveau_statut:
            if nouveau_statut not in STATUTS_ADMIN_AUTORISES:
                return Response({"detail": "Statut d'abonnement invalide."}, status=status.HTTP_400_BAD_REQUEST)
            abonnement.status = nouveau_statut
            maintenant = timezone.now()
            if nouveau_statut == AbonnementEntreprise.Statut.GRATUIT:
                abonnement.modality = AbonnementEntreprise.Modalite.GRATUIT
                abonnement.billing_cycle = AbonnementEntreprise.Frequence.AUCUN
            elif nouveau_statut == AbonnementEntreprise.Statut.ESSAI:
                abonnement.modality = AbonnementEntreprise.Modalite.ESSAI
                if not abonnement.trial_start_at:
                    abonnement.trial_start_at = maintenant
                if not abonnement.trial_end_at or abonnement.trial_end_at < maintenant:
                    abonnement.trial_end_at = maintenant + timedelta(days=abonnement.trial_days_snapshot or 30)
                    abonnement.current_period_end = abonnement.trial_end_at
            elif nouveau_statut == AbonnementEntreprise.Statut.ACTIF:
                abonnement.modality = AbonnementEntreprise.Modalite.ACHAT
                if abonnement.billing_cycle == AbonnementEntreprise.Frequence.AUCUN:
                    abonnement.billing_cycle = AbonnementEntreprise.Frequence.MENSUEL
                duree = 365 if abonnement.billing_cycle == AbonnementEntreprise.Frequence.ANNUEL else 30
                abonnement.current_period_start = maintenant
                if not abonnement.current_period_end or abonnement.current_period_end < maintenant:
                    abonnement.current_period_end = maintenant + timedelta(days=duree)
                abonnement.next_billing_at = abonnement.current_period_end
                abonnement.cancelled_at = None
            elif nouveau_statut == AbonnementEntreprise.Statut.ANNULE:
                abonnement.cancelled_at = maintenant
                abonnement.auto_renew = False

        jours_extension_brut = body.get("extendTrialDays")
        if jours_extension_brut is not None and str(jours_extension_brut).strip() != "":
            try:
                jours_extension = int(jours_extension_brut)
            except (TypeError, ValueError):
                return Response({"detail": "extendTrialDays doit être un entier positif."}, status=status.HTTP_400_BAD_REQUEST)
            if jours_extension <= 0 or jours_extension > 365:
                return Response({"detail": "La prolongation doit être comprise entre 1 et 365 jours."}, status=status.HTTP_400_BAD_REQUEST)
            maintenant = timezone.now()
            base = abonnement.trial_end_at if abonnement.trial_end_at and abonnement.trial_end_at > maintenant else maintenant
            nouvelle_fin = base + timedelta(days=jours_extension)
            abonnement.status = AbonnementEntreprise.Statut.ESSAI
            abonnement.modality = AbonnementEntreprise.Modalite.ESSAI
            if not abonnement.trial_start_at:
                abonnement.trial_start_at = maintenant
            abonnement.trial_end_at = nouvelle_fin
            abonnement.current_period_end = nouvelle_fin
            abonnement.next_billing_at = nouvelle_fin

        abonnement.save()

        raison = (body.get("reason") or "").strip() or "Ajustement manuel par le superutilisateur plateforme"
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
            user_role="Superutilisateur plateforme",
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Abonnement plateforme",
            entity_id=str(abonnement.id),
            entity_label=entreprise.name,
            after_summary=f"{abonnement.plan_code} · {abonnement.status} ({raison})",
        )

        membres_actifs = MembreEntreprise.objects.filter(entreprise=entreprise, is_active=True).count()
        entreprises_snapshot = _charger_entreprises_snapshot()
        return Response(
            {
                "ok": True,
                "company": _serialiser_entreprise_plateforme(
                    entreprise,
                    membres_actifs,
                    _logo_entreprise_snapshot(entreprise, entreprises_snapshot),
                ),
            }
        )


class PlateformeAdminUtilisateurView(APIView):
    """Permet au superutilisateur d'activer/désactiver un compte ou d'ajuster son accès staff."""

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

        if champs_maj:
            cible.save(update_fields=champs_maj)

        return Response({"ok": True, "user": _serialiser_utilisateur_plateforme(cible)})


class PlateformeAdminUtilisateurReinitialiserMdpView(APIView):
    """Permet exclusivement à un superutilisateur Django de réinitialiser le mot de passe
    d'un compte utilisateur global (mot de passe temporaire ou envoi de code OTP)."""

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
            logger.info(
                "Superuser %s sent password reset OTP (%s) to user %s",
                acteur.id,
                defi.channel,
                cible.id,
            )
            return Response(
                {
                    "ok": True,
                    "mode": "send_reset",
                    "channel": defi.channel,
                    "resolvedUserId": str(cible.id),
                    "user": _serialiser_utilisateur_plateforme(cible),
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
        logger.info(
            "Superuser %s reset password for user %s (must_change=%s, revoke_sessions=%s)",
            acteur.id,
            cible.id,
            must_change,
            revoke_sessions,
        )
        return Response(
            {
                "ok": True,
                "mode": "temp_password",
                "resolvedUserId": str(cible.id),
                "mustChangePassword": must_change,
                "passwordUpdatedAt": maintenant.isoformat(),
                "user": _serialiser_utilisateur_plateforme(cible),
                "message": f"Mot de passe temporaire enregistré pour {cible.full_name or cible.email}.",
            }
        )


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
                # Synchronise également d'éventuelles occurrences dans EspaceSnapshot
                snap = EspaceSnapshot.objects.select_for_update().filter(id=1).first()
                if snap and isinstance(snap.payload, dict):
                    uid_str = str(utilisateur.id)
                    email_norm = (utilisateur.email or "").strip().lower()
                    modifie = False
                    payload = dict(snap.payload)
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
                                    if "full_name" in champs_maj:
                                        u["name"] = utilisateur.full_name
                                    if "avatar_data_url" in champs_maj:
                                        if utilisateur.avatar_data_url:
                                            u["avatarDataUrl"] = utilisateur.avatar_data_url
                                        else:
                                            u.pop("avatarDataUrl", None)
                                    if "job_title" in champs_maj:
                                        if utilisateur.job_title:
                                            u["jobTitle"] = utilisateur.job_title
                                        else:
                                            u.pop("jobTitle", None)
                                    if "bio" in champs_maj:
                                        if utilisateur.bio:
                                            u["bio"] = utilisateur.bio
                                        else:
                                            u.pop("bio", None)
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
