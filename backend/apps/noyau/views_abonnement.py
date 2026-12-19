"""Vues REST dédiées aux forfaits, devis serveur, abonnements, renouvellements et paiements."""
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.utilisateurs.models import MembreEntreprise
from .models import (
    AbonnementEntreprise,
    Entreprise,
    HistoriqueAbonnement,
    JournalAudit,
    PaiementAbonnement,
    PlanAbonnement,
)
from .moyens_paiement import (
    MOYENS_PAIEMENT,
    calculer_montant_converti_serveur,
    obtenir_catalogue_moyens_paiement,
    obtenir_moyen_paiement,
)
from apps.utilisateurs.services_telephone import extraire_ip_cliente
from .passerelles_paiement import (
    PayPalOrdersAdapter,
    StripePaymentElementAdapter,
    obtenir_config_publique_passerelles,
    obtenir_passerelle_paiement,
)
from .permissions import (
    EstStaffPlateforme,
    EstSuperutilisateurPlateforme,
    obtenir_role_plateforme_utilisateur,
)
from .serializers import (
    AbonnementEntrepriseSerializer,
    AbonnementEntrepriseReduitSerializer,
    HistoriqueAbonnementSerializer,
    PaiementAbonnementSerializer,
    PlanAbonnementSerializer,
)
from .permissions import EstMembreEntreprise
from .services_abonnement import (
    annuler_changement_en_attente,
    appliquer_transition_paiement,
    assurer_forfaits_par_defaut,
    calculer_devis_souscription,
    capturer_commande_paypal_abonnement,
    creer_paiement_abonnement_serveur,
    obtenir_alerte_pre_expiration,
    preparer_session_passerelle_paiement,
    resoudre_choix_depuis_legacy,
    synchroniser_expiration_abonnement,
    traiter_evenement_webhook_normalise,
    verifier_absence_falsification_montant,
)


def _resoudre_entreprise_et_membre(request, company_id: str | None = None):
    cid = (
        company_id
        or request.headers.get("X-Company-Id")
        or request.query_params.get("entreprise")
        or ""
    ).strip()
    qs = MembreEntreprise.objects.select_related("entreprise").filter(
        utilisateur=request.user, is_active=True
    )
    if cid:
        membre = qs.filter(entreprise_id=cid).first()
    else:
        membre = (
            qs.filter(entreprise=request.user.last_active_company).first()
            if request.user.last_active_company_id
            else qs.first()
        )
    if not membre:
        return None, None
    return membre.entreprise, membre


def _verifier_ou_initialiser_abonnement(entreprise: Entreprise) -> AbonnementEntreprise:
    plans = assurer_forfaits_par_defaut()
    sub = getattr(entreprise, "abonnement", None)
    if sub is None:
        sub = AbonnementEntreprise.objects.filter(entreprise=entreprise).select_related("plan").first()
    if sub is None:
        plan_pro = next((p for p in plans if p.code == "pro"), plans[0])
        sub = AbonnementEntreprise.objects.create(
            entreprise=entreprise,
            plan=plan_pro,
            plan_code=plan_pro.code,
            plan_name_snapshot=plan_pro.name,
            status=AbonnementEntreprise.Statut.ESSAI,
            modality=AbonnementEntreprise.Modalite.ESSAI,
            billing_cycle=AbonnementEntreprise.Frequence.MENSUEL,
            unit_price_cents_snapshot=plan_pro.monthly_price_cents,
            currency_snapshot=plan_pro.currency,
            trial_days_snapshot=plan_pro.trial_duration_days,
            trial_start_at=timezone.now(),
            trial_end_at=timezone.now() + timezone.timedelta(days=plan_pro.trial_duration_days or 30),
            current_period_start=timezone.now(),
            current_period_end=timezone.now() + timezone.timedelta(days=plan_pro.trial_duration_days or 30),
            next_billing_at=timezone.now() + timezone.timedelta(days=plan_pro.trial_duration_days or 30),
            auto_renew=True,
        )
    return synchroniser_expiration_abonnement(sub)


class PlansCatalogueView(APIView):
    """GET public des forfaits actifs (?all=1 réservé aux comptes authentifiés)."""

    permission_classes = [permissions.AllowAny]

    def get(self, request):
        plans = assurer_forfaits_par_defaut()
        inclure_inactifs = request.query_params.get("all") == "1" and bool(
            request.user and request.user.is_authenticated
        )
        if not inclure_inactifs:
            plans = [p for p in plans if p.is_active]
        return Response({"ok": True, "plans": PlanAbonnementSerializer(plans, many=True).data})


class PlanAdminDetailView(APIView):
    """PATCH strictement réservé aux superadministrateurs de la plateforme (is_superuser=True)."""

    permission_classes = [permissions.IsAuthenticated, EstSuperutilisateurPlateforme]

    def patch(self, request, code: str):
        if not getattr(request.user, "is_superuser", False):
            return Response(
                {"detail": "Seul un administrateur de la plateforme peut modifier les tarifs commerciaux."},
                status=status.HTTP_403_FORBIDDEN,
            )
        assurer_forfaits_par_defaut()
        plan = PlanAbonnement.objects.filter(code__iexact=code).first()
        if not plan:
            return Response({"detail": "Forfait introuvable."}, status=status.HTTP_404_NOT_FOUND)

        serializer = PlanAbonnementSerializer(plan, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        plans = assurer_forfaits_par_defaut()
        return Response(
            {
                "ok": True,
                "plan": PlanAbonnementSerializer(plan).data,
                "plans": PlanAbonnementSerializer(plans, many=True).data,
            }
        )


class DevisSouscriptionView(APIView):
    """Calcul autoritaire côté serveur du devis de souscription avant confirmation."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        plans = assurer_forfaits_par_defaut()
        body = request.data if isinstance(request.data, dict) else {}
        plan_code, modality, billing_cycle = resoudre_choix_depuis_legacy(
            plan_code=body.get("planCode") or body.get("plan_code"),
            plan_tier=body.get("planTier") or body.get("plan_tier"),
            modality=body.get("modality"),
            billing_cycle=body.get("billingCycle") or body.get("billing_cycle"),
        )
        plan = next((p for p in plans if p.code.lower() == plan_code.lower()), None)
        if not plan:
            return Response({"detail": "Forfait introuvable."}, status=status.HTTP_404_NOT_FOUND)
        try:
            devis = calculer_devis_souscription(
                plan=plan, modality=modality, billing_cycle=billing_cycle
            )
            verifier_absence_falsification_montant(body, devis["immediateAmountCents"])
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"ok": True, "quote": devis})


class MonAbonnementView(APIView):
    """Lecture complète de l'abonnement actif, alerte pré-expiration, paiements et historique."""

    permission_classes = [EstMembreEntreprise]

    def get(self, request):
        entreprise, membre = _resoudre_entreprise_et_membre(request)
        if not entreprise or not membre:
            return Response(
                {"detail": "Accès refusé à l'abonnement de cette entreprise."},
                status=status.HTTP_403_FORBIDDEN,
            )
        sub = _verifier_ou_initialiser_abonnement(entreprise)
        plans = assurer_forfaits_par_defaut()
        plan_actuel = sub.plan
        actifs_count = entreprise.membres.filter(is_active=True).count()
        max_users = (plan_actuel.limits or {}).get("maxUsers")
        passerelle = obtenir_passerelle_paiement()
        dev_sim = bool(
            getattr(settings, "DEBUG", False)
            and getattr(settings, "ALLOW_DEV_PAYMENT_SIMULATION", False)
        )

        peut_gerer_facturation = bool(
            getattr(request.user, "is_superuser", False)
            or membre.role in {
                MembreEntreprise.Role.PROPRIETAIRE,
                MembreEntreprise.Role.ADMINISTRATEUR,
            }
        )

        payload = {
            "ok": True,
            "canManage": membre.role == MembreEntreprise.Role.PROPRIETAIRE,
            "canManagePricing": bool(
                getattr(request.user, "is_superuser", False)
                and getattr(request.user, "is_active", False)
            ),
            "subscription": (
                AbonnementEntrepriseSerializer(sub).data
                if peut_gerer_facturation
                else AbonnementEntrepriseReduitSerializer(sub).data
            ),
            "plan": PlanAbonnementSerializer(plan_actuel).data,
        }

        if peut_gerer_facturation:
            payload.update(
                {
                    "plans": PlanAbonnementSerializer([p for p in plans if p.is_active], many=True).data,
                    "trialAlert": obtenir_alerte_pre_expiration(sub),
                    "trialEligibility": _evaluer_eligibilite_essai(entreprise, sub, request.user),
                    "userLimit": {
                        "allowed": max_users is None or actifs_count < max_users,
                        "currentActiveUsers": actifs_count,
                        "maxUsers": max_users,
                    },
                    "payments": PaiementAbonnementSerializer(
                        entreprise.paiements_abonnement.all()[:30], many=True
                    ).data,
                    "history": HistoriqueAbonnementSerializer(
                        entreprise.historiques_abonnement.all()[:40], many=True
                    ).data,
                    "paymentMethods": obtenir_catalogue_moyens_paiement(inclure_en_ligne=True),
                    "gateway": {
                        "code": passerelle.code,
                        "configured": passerelle.est_configuree,
                        "devSimulationAllowed": dev_sim,
                    },
                    "onlineGateways": obtenir_config_publique_passerelles(),
                }
            )

        return Response(payload)


def _evaluer_eligibilite_essai(entreprise: Entreprise, sub: AbonnementEntreprise, utilisateur=None) -> dict:
    """Verrouillage strict de l'essai gratuit unique par entreprise, historique, paiement et propriétaire."""
    if (
        sub.trial_start_at is not None
        or sub.trial_end_at is not None
        or sub.status in {
            AbonnementEntreprise.Statut.ESSAI,
            AbonnementEntreprise.Statut.EXPIRE,
            AbonnementEntreprise.Statut.ANNULE,
            AbonnementEntreprise.Statut.SUSPENDU,
        }
        or sub.modality == AbonnementEntreprise.Modalite.ESSAI
    ):
        used_at = sub.trial_start_at or sub.trial_end_at or sub.started_at
        return {
            "eligible": False,
            "alreadyUsed": True,
            "reason": "company_used",
            "scope": "company",
            "usedAt": used_at.isoformat() if used_at else None,
            "message": "Cette entreprise a déjà consommé sa période d'essai gratuit unique.",
        }

    if sub.status == AbonnementEntreprise.Statut.ACTIF and sub.plan_code != "gratuit_limite":
        return {
            "eligible": False,
            "alreadyUsed": True,
            "reason": "paid_subscription",
            "scope": "company",
            "usedAt": sub.started_at.isoformat() if sub.started_at else None,
            "message": "Cette entreprise dispose déjà d'un abonnement payant et ne peut pas relancer d'essai gratuit.",
        }

    entree_essai = entreprise.historiques_abonnement.filter(
        action__in=["essai_demarre", "essai_expire", "essai_prolonge"]
    ).first()
    if entree_essai:
        return {
            "eligible": False,
            "alreadyUsed": True,
            "reason": "history_used",
            "scope": "company",
            "usedAt": entree_essai.created_at.isoformat(),
            "message": "L'historique confirme qu'un essai gratuit a déjà été consommé sur ce dossier.",
        }

    paiement_ok = entreprise.paiements_abonnement.filter(status="REUSSI").first()
    if paiement_ok:
        used_at = paiement_ok.paid_at or paiement_ok.created_at
        return {
            "eligible": False,
            "alreadyUsed": True,
            "reason": "paid_subscription",
            "scope": "company",
            "usedAt": used_at.isoformat() if used_at else None,
            "message": "Ce dossier dispose déjà d'un paiement validé et n'est plus éligible à l'essai gratuit.",
        }

    if utilisateur is not None and getattr(utilisateur, "is_authenticated", False):
        autres_ids = (
            MembreEntreprise.objects.filter(
                utilisateur=utilisateur,
                role=MembreEntreprise.Role.PROPRIETAIRE,
            )
            .exclude(entreprise=entreprise)
            .values_list("entreprise_id", flat=True)
        )
        autre_essai = (
            AbonnementEntreprise.objects.filter(entreprise_id__in=autres_ids)
            .exclude(trial_start_at__isnull=True, trial_end_at__isnull=True)
            .first()
        )
        if not autre_essai:
            autre_essai = AbonnementEntreprise.objects.filter(
                entreprise_id__in=autres_ids,
                status__in=[
                    AbonnementEntreprise.Statut.ESSAI,
                    AbonnementEntreprise.Statut.EXPIRE,
                    AbonnementEntreprise.Statut.ANNULE,
                    AbonnementEntreprise.Statut.SUSPENDU,
                ],
            ).first()
        if autre_essai:
            used_at = autre_essai.trial_start_at or autre_essai.trial_end_at or autre_essai.started_at
            return {
                "eligible": False,
                "alreadyUsed": True,
                "reason": "owner_account_used",
                "scope": "account",
                "usedAt": used_at.isoformat() if used_at else None,
                "message": "Votre compte a déjà utilisé sa période d'essai gratuit unique sur un autre dossier.",
            }

    return {
        "eligible": True,
        "alreadyUsed": False,
        "reason": "eligible",
        "scope": None,
        "usedAt": None,
        "message": None,
    }


class ChangerAbonnementView(APIView):
    """Changement de forfait ou de fréquence (mensuel/annuel) avec devis et paiement serveur."""

    permission_classes = [permissions.IsAuthenticated]

    @transaction.atomic
    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        entreprise, membre = _resoudre_entreprise_et_membre(request, body.get("companyId"))
        if not entreprise or not membre:
            return Response({"detail": "Accès refusé à cette entreprise."}, status=status.HTTP_403_FORBIDDEN)
        if membre.role != MembreEntreprise.Role.PROPRIETAIRE:
            return Response(
                {"detail": "Seul le propriétaire de l'entreprise peut modifier l'abonnement."},
                status=status.HTTP_403_FORBIDDEN,
            )

        sub = _verifier_ou_initialiser_abonnement(entreprise)
        plans = assurer_forfaits_par_defaut()
        plan_code = (body.get("planCode") or body.get("plan_code") or "").strip().lower()
        plan_cible = next((p for p in plans if p.code.lower() == plan_code and p.is_active), None)
        if not plan_cible:
            return Response({"detail": "Forfait cible introuvable ou inactif."}, status=status.HTTP_404_NOT_FOUND)

        if plan_cible.is_free:
            elig_essai = _evaluer_eligibilite_essai(entreprise, sub, request.user)
            if not elig_essai["eligible"]:
                return Response(
                    {
                        "ok": False,
                        "code": "trial_already_used",
                        "trialEligibility": elig_essai,
                        "detail": elig_essai["message"]
                        or "Cette entreprise a déjà utilisé son essai Gratuit limité de 30 jours.",
                    },
                    status=status.HTTP_403_FORBIDDEN,
                )
            modality = "gratuit"
            billing_cycle = "aucun"
        else:
            demande_essai = body.get("modality") == "essai" and bool(plan_cible.trial_eligible)
            if demande_essai:
                elig_essai = _evaluer_eligibilite_essai(entreprise, sub, request.user)
                if not elig_essai["eligible"]:
                    return Response(
                        {
                            "ok": False,
                            "code": "trial_already_used",
                            "trialEligibility": elig_essai,
                            "detail": elig_essai["message"]
                            or "Cette entreprise a déjà utilisé sa période d'essai gratuit unique.",
                        },
                        status=status.HTTP_403_FORBIDDEN,
                    )
            modality = "essai" if demande_essai else "achat"
            billing_cycle = "annuel" if (body.get("billingCycle") or body.get("billing_cycle")) == "annuel" else "mensuel"

        try:
            devis = calculer_devis_souscription(plan=plan_cible, modality=modality, billing_cycle=billing_cycle)
            verifier_absence_falsification_montant(body, devis["immediateAmountCents"])
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        method_code = ""
        if modality == "achat":
            method_code = str(body.get("paymentMethod") or body.get("payment_method") or "").strip().lower()
            if not method_code:
                return Response(
                    {"detail": "Choisissez un moyen de paiement avant de valider la souscription."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            try:
                calculer_montant_converti_serveur(
                    amount_cents=devis["immediateAmountCents"],
                    base_currency=devis["currency"],
                    method_code=method_code,
                )
            except ValueError as exc:
                return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        now = timezone.now()
        if plan_cible.is_free:
            prev_plan, prev_status, prev_cycle = sub.plan_code, sub.status, sub.billing_cycle
            duree_jours = max(1, int(devis["trialDays"] or 30))
            fin_essai = now + timezone.timedelta(days=duree_jours)
            sub.plan = plan_cible
            sub.plan_code = plan_cible.code
            sub.plan_name_snapshot = plan_cible.name
            sub.status = AbonnementEntreprise.Statut.ESSAI
            sub.modality = AbonnementEntreprise.Modalite.GRATUIT
            sub.billing_cycle = AbonnementEntreprise.Frequence.AUCUN
            sub.unit_price_cents_snapshot = 0
            sub.currency_snapshot = plan_cible.currency
            sub.trial_days_snapshot = duree_jours
            sub.trial_start_at = now
            sub.trial_end_at = fin_essai
            sub.current_period_start = now
            sub.current_period_end = fin_essai
            sub.next_billing_at = fin_essai
            sub.auto_renew = False
            sub.cancel_at_period_end = False
            sub.cancelled_at = None
            sub.pending_upgrade_plan_code = ""
            sub.pending_upgrade_cycle = ""
            sub.save()
            entreprise.membres.filter(role=MembreEntreprise.Role.PROPRIETAIRE).update(plan_tier="gratuit_limite")
            HistoriqueAbonnement.objects.create(
                entreprise=entreprise,
                abonnement=sub,
                action="essai_demarre",
                previous_plan_code=prev_plan,
                new_plan_code=plan_cible.code,
                previous_status=prev_status,
                new_status=sub.status,
                previous_cycle=prev_cycle,
                new_cycle="aucun",
                amount_cents=0,
                currency=plan_cible.currency,
                actor_user_id=str(request.user.id),
                actor_name=request.user.full_name or request.user.email,
                reason=f"Essai Gratuit limité de {duree_jours} jours activé (non renouvelable, données conservées)",
            )
            return Response(
                {"ok": True, "requiresPayment": False, "subscription": AbonnementEntrepriseSerializer(sub).data}
            )

        if sub.status == AbonnementEntreprise.Statut.ACTIF and sub.plan_code == plan_cible.code and sub.billing_cycle != billing_cycle:
            prev_cycle = sub.billing_cycle
            sub.billing_cycle = billing_cycle
            sub.unit_price_cents_snapshot = devis["unitPriceCents"]
            sub.currency_snapshot = devis["currency"]
            sub.save(update_fields=["billing_cycle", "unit_price_cents_snapshot", "currency_snapshot", "updated_at"])
            HistoriqueAbonnement.objects.create(
                entreprise=entreprise,
                abonnement=sub,
                action="changement_cycle",
                previous_plan_code=sub.plan_code,
                new_plan_code=plan_cible.code,
                previous_status=sub.status,
                new_status=sub.status,
                previous_cycle=prev_cycle,
                new_cycle=billing_cycle,
                amount_cents=devis["unitPriceCents"],
                currency=devis["currency"],
                actor_user_id=str(request.user.id),
                actor_name=request.user.full_name or request.user.email,
                reason=f"Fréquence modifiée ({prev_cycle} -> {billing_cycle}) pour le prochain renouvellement",
            )
            return Response(
                {"ok": True, "requiresPayment": False, "subscription": AbonnementEntrepriseSerializer(sub).data}
            )

        if not devis["pricingConfigured"]:
            return Response(
                {
                    "detail": "Le tarif de ce forfait n'est pas encore configuré par l'administrateur."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        idem_key = (
            body.get("idempotencyKey")
            or body.get("idempotency_key")
            or request.headers.get("X-Idempotency-Key")
            or ""
        ).strip() or None

        paiement = creer_paiement_abonnement_serveur(
            entreprise=entreprise,
            abonnement=sub,
            plan=plan_cible,
            billing_cycle=billing_cycle,
            amount_cents=devis["immediateAmountCents"],
            actor_user_id=str(request.user.id),
            actor_name=request.user.full_name or request.user.email,
            customer_email=request.user.email,
            target_action=(
                PaiementAbonnement.CibleAction.UPGRADE
                if sub.status in {AbonnementEntreprise.Statut.GRATUIT, AbonnementEntreprise.Statut.ESSAI, AbonnementEntreprise.Statut.EXPIRE}
                else PaiementAbonnement.CibleAction.RENEWAL
            ),
            idempotency_key=idem_key,
        )
        if modality == "achat" and method_code:
            try:
                conversion = calculer_montant_converti_serveur(
                    amount_cents=paiement.amount_cents,
                    base_currency=paiement.currency,
                    method_code=method_code,
                )
                paiement.payment_method = conversion["method"]["code"]
                paiement.gateway_code = conversion["method"]["code"]
                paiement.exchange_rate_applied = conversion["exchangeRateApplied"]
                paiement.converted_amount_cents = conversion["convertedAmountCents"]
                paiement.converted_currency = conversion["convertedCurrency"]
                paiement.save(
                    update_fields=[
                        "payment_method",
                        "gateway_code",
                        "exchange_rate_applied",
                        "converted_amount_cents",
                        "converted_currency",
                        "updated_at",
                    ]
                )
            except ValueError as exc:
                return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        sub.pending_upgrade_plan_code = plan_cible.code
        sub.pending_upgrade_cycle = billing_cycle
        if sub.status not in {AbonnementEntreprise.Statut.ESSAI, AbonnementEntreprise.Statut.ACTIF}:
            sub.status = AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT
        sub.save(update_fields=["pending_upgrade_plan_code", "pending_upgrade_cycle", "status", "updated_at"])

        HistoriqueAbonnement.objects.create(
            entreprise=entreprise,
            abonnement=sub,
            action="paiement_initie",
            previous_plan_code=sub.plan_code,
            new_plan_code=plan_cible.code,
            previous_status=sub.status,
            new_status=sub.status,
            previous_cycle=sub.billing_cycle,
            new_cycle=billing_cycle,
            amount_cents=devis["immediateAmountCents"],
            currency=devis["currency"],
            actor_user_id=str(request.user.id),
            actor_name=request.user.full_name or request.user.email,
            reason=f"Paiement {paiement.transaction_reference} initié pour {plan_cible.name} ({billing_cycle})",
        )
        return Response(
            {
                "ok": True,
                "requiresPayment": True,
                "subscription": AbonnementEntrepriseSerializer(sub).data,
                "payment": PaiementAbonnementSerializer(paiement).data,
                "quote": devis,
            }
        )


class AnnulerChangementEnAttenteView(APIView):
    """Permet au propriétaire d'annuler une demande de changement de forfait/fréquence en attente."""

    permission_classes = [permissions.IsAuthenticated]

    @transaction.atomic
    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        entreprise, membre = _resoudre_entreprise_et_membre(request, body.get("companyId"))
        if not entreprise or not membre or membre.role != MembreEntreprise.Role.PROPRIETAIRE:
            return Response(
                {"detail": "Seul le propriétaire de l'entreprise peut annuler un changement en attente."},
                status=status.HTTP_403_FORBIDDEN,
            )
        sub = _verifier_ou_initialiser_abonnement(entreprise)
        ref = str(body.get("transactionReference") or body.get("paymentId") or "").strip()[:120]
        reason = str(body.get("reason") or "").strip()[:300]
        try:
            sub_maj, annules = annuler_changement_en_attente(
                abonnement=sub,
                actor_user_id=str(request.user.id),
                actor_name=request.user.full_name or request.user.email,
                actor_role=membre.role,
                transaction_reference=ref,
                reason=reason,
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        return Response(
            {
                "ok": True,
                "cancelledCount": len(annules),
                "cancelledPayments": PaiementAbonnementSerializer(annules, many=True).data,
                "subscription": AbonnementEntrepriseSerializer(sub_maj).data,
            }
        )


class AnnulerRenouvellementView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        entreprise, membre = _resoudre_entreprise_et_membre(request, body.get("companyId"))
        if not entreprise or not membre or membre.role != MembreEntreprise.Role.PROPRIETAIRE:
            return Response(
                {"detail": "Seul le propriétaire peut gérer le renouvellement."},
                status=status.HTTP_403_FORBIDDEN,
            )
        sub = _verifier_ou_initialiser_abonnement(entreprise)
        reactiver = body.get("cancel") is False
        now = timezone.now()
        sub.auto_renew = reactiver
        sub.cancel_at_period_end = not reactiver
        sub.cancelled_at = None if reactiver else now
        sub.save(update_fields=["auto_renew", "cancel_at_period_end", "cancelled_at", "updated_at"])

        HistoriqueAbonnement.objects.create(
            entreprise=entreprise,
            abonnement=sub,
            action="reactivation" if reactiver else "annulation_renouvellement",
            previous_plan_code=sub.plan_code,
            new_plan_code=sub.plan_code,
            previous_status=sub.status,
            new_status=sub.status,
            previous_cycle=sub.billing_cycle,
            new_cycle=sub.billing_cycle,
            amount_cents=0,
            currency=sub.currency_snapshot,
            actor_user_id=str(request.user.id),
            actor_name=request.user.full_name or request.user.email,
            reason=(
                "Renouvellement automatique réactivé"
                if reactiver
                else "Renouvellement automatique annulé (accès maintenu jusqu'à fin de période)"
            ),
        )
        return Response({"ok": True, "subscription": AbonnementEntrepriseSerializer(sub).data})


class InitierPaiementAbonnementView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        entreprise, membre = _resoudre_entreprise_et_membre(request, body.get("companyId"))
        if not entreprise or not membre or membre.role != MembreEntreprise.Role.PROPRIETAIRE:
            return Response(
                {"detail": "Seul le propriétaire peut initier un paiement."},
                status=status.HTTP_403_FORBIDDEN,
            )
        sub = _verifier_ou_initialiser_abonnement(entreprise)
        plans = assurer_forfaits_par_defaut()
        plan_code = (body.get("planCode") or sub.pending_upgrade_plan_code or sub.plan_code or "pro").strip().lower()
        plan = next((p for p in plans if p.code.lower() == plan_code), None)
        if not plan or plan.is_free:
            return Response({"detail": "Aucun paiement requis pour ce forfait."}, status=status.HTTP_400_BAD_REQUEST)

        billing_cycle = "annuel" if (body.get("billingCycle") or sub.pending_upgrade_cycle or sub.billing_cycle) == "annuel" else "mensuel"
        method_code = str(body.get("paymentMethod") or body.get("payment_method") or "").strip().lower()
        if not method_code:
            return Response(
                {"detail": "Choisissez un moyen de paiement avant d'initier le règlement."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            devis = calculer_devis_souscription(plan=plan, modality="achat", billing_cycle=billing_cycle)
            if not devis["pricingConfigured"]:
                raise ValueError("Le tarif commercial n'est pas encore configuré par l'administrateur.")
            verifier_absence_falsification_montant(body, devis["immediateAmountCents"])
            calculer_montant_converti_serveur(
                amount_cents=devis["immediateAmountCents"],
                base_currency=devis["currency"],
                method_code=method_code,
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        idem_key = (
            body.get("idempotencyKey")
            or body.get("idempotency_key")
            or request.headers.get("X-Idempotency-Key")
            or ""
        ).strip() or None
        paiement = creer_paiement_abonnement_serveur(
            entreprise=entreprise,
            abonnement=sub,
            plan=plan,
            billing_cycle=billing_cycle,
            amount_cents=devis["immediateAmountCents"],
            actor_user_id=str(request.user.id),
            actor_name=request.user.full_name or request.user.email,
            customer_email=request.user.email,
            target_action=PaiementAbonnement.CibleAction.RENEWAL,
            idempotency_key=idem_key,
        )
        try:
            conversion = calculer_montant_converti_serveur(
                amount_cents=paiement.amount_cents,
                base_currency=paiement.currency,
                method_code=method_code,
            )
            paiement.payment_method = conversion["method"]["code"]
            paiement.gateway_code = conversion["method"]["code"]
            paiement.exchange_rate_applied = conversion["exchangeRateApplied"]
            paiement.converted_amount_cents = conversion["convertedAmountCents"]
            paiement.converted_currency = conversion["convertedCurrency"]
            paiement.save(
                update_fields=[
                    "payment_method",
                    "gateway_code",
                    "exchange_rate_applied",
                    "converted_amount_cents",
                    "converted_currency",
                    "updated_at",
                ]
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(
            {
                "ok": True,
                "payment": PaiementAbonnementSerializer(paiement).data,
                "subscription": AbonnementEntrepriseSerializer(sub).data,
            },
            status=status.HTTP_201_CREATED,
        )


class WebhookPaiementAbonnementView(APIView):
    """Réception des confirmations signées par la passerelle de paiement (HMAC-SHA256)."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        passerelle = obtenir_passerelle_paiement()
        sig = request.headers.get("X-ClairLivre-Signature", "")
        if not passerelle.est_configuree or not passerelle.verifier_signature_webhook(request.body, sig):
            return Response(
                {"detail": "Signature webhook invalide ou passerelle non configurée."},
                status=status.HTTP_401_UNAUTHORIZED,
            )
        body = request.data if isinstance(request.data, dict) else {}
        ref = (body.get("transactionReference") or body.get("transaction_reference") or "").strip()
        statut_cible = (body.get("status") or "").strip().upper()
        if not ref or statut_cible not in {"REUSSI", "ECHOUE", "REMBOURSE"}:
            return Response({"detail": "Événement webhook invalide."}, status=status.HTTP_400_BAD_REQUEST)

        paiement = PaiementAbonnement.objects.filter(transaction_reference=ref).first()
        if not paiement:
            return Response({"detail": "Transaction introuvable."}, status=status.HTTP_404_NOT_FOUND)

        if body.get("amountCents") is not None and int(body["amountCents"]) != paiement.amount_cents:
            return Response(
                {"detail": "Montant webhook incohérent avec la transaction."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if body.get("currency") and str(body["currency"]).upper() != paiement.currency:
            return Response(
                {"detail": "Devise webhook incohérente."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            paiement_maj, idempotent = appliquer_transition_paiement(
                paiement=paiement,
                nouveau_statut=statut_cible,
                provider_transaction_id=str(body.get("providerTransactionId") or "")[:120],
                reason=str(body.get("reason") or "")[:300],
                actor_name=f"Webhook {passerelle.code}",
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(
            {
                "ok": True,
                "idempotent": idempotent,
                "payment": PaiementAbonnementSerializer(paiement_maj).data,
                "subscription": AbonnementEntrepriseSerializer(paiement_maj.abonnement).data,
            }
        )


class SoumettrePreuvePaiementView(APIView):
    """Soumission du moyen de paiement choisi et de la référence de transfert pour une transaction en attente."""

    permission_classes = [permissions.IsAuthenticated]

    @transaction.atomic
    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        entreprise, membre = _resoudre_entreprise_et_membre(request, body.get("companyId"))
        if not entreprise or not membre or (
            membre.role != MembreEntreprise.Role.PROPRIETAIRE
            and not getattr(request.user, "is_superuser", False)
        ):
            return Response(
                {"detail": "Seul le propriétaire de l'entreprise peut soumettre une preuve de paiement."},
                status=status.HTTP_403_FORBIDDEN,
            )

        ref = str(body.get("transactionReference") or body.get("paymentId") or "").strip()
        if not ref:
            return Response(
                {"detail": "Référence de transaction ClairLivre requise."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        paiement = (
            entreprise.paiements_abonnement.select_for_update()
            .filter(transaction_reference=ref)
            .first()
        )
        if not paiement:
            try:
                import uuid as _uuid

                _uuid.UUID(ref)
                paiement = (
                    entreprise.paiements_abonnement.select_for_update()
                    .filter(id=ref)
                    .first()
                )
            except (ValueError, TypeError):
                paiement = None

        if not paiement:
            return Response({"detail": "Paiement introuvable."}, status=status.HTTP_404_NOT_FOUND)

        if paiement.status in {
            PaiementAbonnement.Statut.REUSSI,
            PaiementAbonnement.Statut.ECHOUE,
            PaiementAbonnement.Statut.REMBOURSE,
        }:
            return Response(
                {"detail": "Cette transaction est déjà finalisée et ne peut plus être modifiée."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        method_code = str(body.get("paymentMethod") or body.get("payment_method") or "").strip().lower()
        moyen_verif = obtenir_moyen_paiement(method_code)
        if moyen_verif and moyen_verif.get("flowType") != "manual_proof":
            return Response(
                {
                    "detail": (
                        "Ce moyen de paiement s'effectue directement en ligne "
                        "(utilisez le formulaire sécurisé Stripe ou PayPal)."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            conversion = calculer_montant_converti_serveur(
                amount_cents=paiement.amount_cents,
                base_currency=paiement.currency,
                method_code=method_code,
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        proof_ref_brut = str(
            body.get("proofReference")
            or body.get("proof_reference")
            or body.get("providerTransactionId")
            or ""
        )
        proof_ref = " ".join(ch for ch in proof_ref_brut.splitlines()).strip()
        if len(proof_ref) < 3 or len(proof_ref) > 120:
            return Response(
                {"detail": "Veuillez saisir une référence de transfert valide (entre 3 et 120 caractères)."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        proof_note = str(body.get("proofNote") or body.get("proof_note") or "").strip()[:500]
        proof_img = str(body.get("proofImageDataUrl") or body.get("proof_image_data_url") or "").strip()
        if proof_img:
            prefixes_ok = ("data:image/png;base64,", "data:image/jpeg;base64,", "data:image/jpg;base64,", "data:image/webp;base64,")
            if not proof_img.startswith(prefixes_ok) or len(proof_img) > 2_800_000:
                return Response(
                    {"detail": "L'image de justificatif doit être au format PNG, JPEG ou WebP (max 2 Mo)."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        moyen = conversion["method"]
        now = timezone.now()

        paiement.payment_method = moyen["code"]
        paiement.gateway_code = moyen["code"]
        paiement.exchange_rate_applied = conversion["exchangeRateApplied"]
        paiement.converted_amount_cents = conversion["convertedAmountCents"]
        paiement.converted_currency = conversion["convertedCurrency"]
        paiement.proof_reference = proof_ref
        paiement.provider_transaction_id = proof_ref
        paiement.proof_note = proof_note
        if proof_img:
            paiement.proof_image_data_url = proof_img
        paiement.proof_submitted_at = now
        paiement.status = PaiementAbonnement.Statut.EN_VERIFICATION
        paiement.save(
            update_fields=[
                "payment_method",
                "gateway_code",
                "exchange_rate_applied",
                "converted_amount_cents",
                "converted_currency",
                "proof_reference",
                "provider_transaction_id",
                "proof_note",
                "proof_image_data_url",
                "proof_submitted_at",
                "status",
                "updated_at",
            ]
        )

        montant_conv_txt = f"{conversion['convertedAmountCents'] / 100:.2f} {conversion['convertedCurrency']}"
        actor_name = request.user.full_name or request.user.email
        HistoriqueAbonnement.objects.create(
            entreprise=entreprise,
            abonnement=paiement.abonnement,
            action="preuve_paiement_soumise",
            previous_plan_code=paiement.abonnement.plan_code,
            new_plan_code=paiement.plan_code,
            previous_status=paiement.abonnement.status,
            new_status=paiement.abonnement.status,
            previous_cycle=paiement.abonnement.billing_cycle,
            new_cycle=paiement.billing_cycle,
            amount_cents=paiement.amount_cents,
            currency=paiement.currency,
            actor_user_id=str(request.user.id),
            actor_name=actor_name,
            reason=(
                f"Preuve soumise via {moyen['name']} ({moyen['rateDisplay']} · {montant_conv_txt}) "
                f"— réf. transfert : {proof_ref}"
            ),
        )
        JournalAudit.enregistrer_scelle(
            entreprise=entreprise,
            user_id=str(request.user.id),
            user_name=actor_name,
            user_role=membre.role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Paiement abonnement",
            entity_id=str(paiement.id),
            entity_label=paiement.transaction_reference,
            after_summary=f"Preuve {moyen['name']} soumise ({proof_ref} · {montant_conv_txt})",
        )

        return Response(
            {
                "ok": True,
                "payment": PaiementAbonnementSerializer(paiement).data,
                "subscription": AbonnementEntrepriseSerializer(paiement.abonnement).data,
            }
        )


class ValiderPaiementAdminView(APIView):
    """Validation, refus ou remboursement d'un paiement — superutilisateur ou rôle Finance."""

    permission_classes = [permissions.IsAuthenticated, EstStaffPlateforme]
    section_plateforme_requise = "payments_validate"

    @transaction.atomic
    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        ref = str(body.get("transactionReference") or body.get("paymentId") or "").strip()
        outcome = str(body.get("outcome") or "").strip().upper()
        if not ref or outcome not in {"REUSSI", "ECHOUE", "REMBOURSE"}:
            return Response(
                {
                    "detail": (
                        "Paramètres requis : transactionReference et outcome "
                        "(REUSSI, ECHOUE ou REMBOURSE)."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        raison = str(body.get("reason") or "").strip()[:300]
        if outcome in {"ECHOUE", "REMBOURSE"} and not raison:
            return Response(
                {"detail": "Un motif administratif est obligatoire pour refuser ou rembourser un paiement."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        paiement = PaiementAbonnement.objects.filter(transaction_reference=ref).first()
        if not paiement:
            try:
                import uuid as _uuid

                _uuid.UUID(ref)
                paiement = PaiementAbonnement.objects.filter(id=ref).first()
            except (ValueError, TypeError):
                paiement = None
        if not paiement:
            return Response({"detail": "Paiement introuvable."}, status=status.HTTP_404_NOT_FOUND)

        cancel_sub = body.get("cancelSubscription")
        if cancel_sub is None:
            cancel_sub = True
        else:
            cancel_sub = bool(cancel_sub)

        role_acteur = obtenir_role_plateforme_utilisateur(request.user) or "Superutilisateur plateforme"
        try:
            paiement_maj, idempotent = appliquer_transition_paiement(
                paiement=paiement,
                nouveau_statut=outcome,
                provider_transaction_id=str(
                    body.get("providerTransactionId") or paiement.proof_reference or ""
                )[:120],
                reason=raison,
                actor_name=request.user.full_name or request.user.email,
                actor_user_id=str(request.user.id),
                actor_email=request.user.email,
                actor_role=role_acteur,
                ip_address=extraire_ip_cliente(request),
                cancel_subscription=cancel_sub,
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        return Response(
            {
                "ok": True,
                "idempotent": idempotent,
                "payment": PaiementAbonnementSerializer(paiement_maj).data,
                "subscription": AbonnementEntrepriseSerializer(paiement_maj.abonnement).data,
            }
        )


class ConfirmerPaiementDevView(APIView):
    """Callback de test STRICTEMENT désactivé lorsque DEBUG=False ou ALLOW_DEV_PAYMENT_SIMULATION=False."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        if not getattr(settings, "DEBUG", False) or not getattr(settings, "ALLOW_DEV_PAYMENT_SIMULATION", False):
            return Response(
                {"detail": "La simulation de paiement est strictement désactivée en production."},
                status=status.HTTP_403_FORBIDDEN,
            )
        body = request.data if isinstance(request.data, dict) else {}
        entreprise, membre = _resoudre_entreprise_et_membre(request, body.get("companyId"))
        if not entreprise or not membre or membre.role != MembreEntreprise.Role.PROPRIETAIRE:
            return Response({"detail": "Action réservée au propriétaire."}, status=status.HTTP_403_FORBIDDEN)

        ref = (body.get("transactionReference") or body.get("paymentId") or "").strip()
        paiement = entreprise.paiements_abonnement.filter(transaction_reference=ref).first()
        if not paiement and ref:
            try:
                import uuid as _uuid

                _uuid.UUID(ref)
                paiement = entreprise.paiements_abonnement.filter(id=ref).first()
            except (ValueError, TypeError):
                paiement = None
        if not paiement:
            return Response({"detail": "Paiement introuvable."}, status=status.HTTP_404_NOT_FOUND)

        method_code = str(body.get("paymentMethod") or body.get("payment_method") or "").strip().lower()
        if not method_code:
            return Response(
                {"detail": "Choisissez un moyen de paiement avant de simuler le règlement."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        proof_ref = str(body.get("proofReference") or body.get("proof_reference") or "").strip()[:120]
        proof_note = str(body.get("proofNote") or body.get("proof_note") or "").strip()[:500]
        if method_code:
            try:
                conversion = calculer_montant_converti_serveur(
                    amount_cents=paiement.amount_cents,
                    base_currency=paiement.currency,
                    method_code=method_code,
                )
                paiement.payment_method = conversion["method"]["code"]
                paiement.gateway_code = conversion["method"]["code"]
                paiement.exchange_rate_applied = conversion["exchangeRateApplied"]
                paiement.converted_amount_cents = conversion["convertedAmountCents"]
                paiement.converted_currency = conversion["convertedCurrency"]
            except ValueError as exc:
                return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        if proof_ref:
            paiement.proof_reference = proof_ref
        if proof_note:
            paiement.proof_note = proof_note
        if method_code or proof_ref or proof_note:
            paiement.proof_submitted_at = paiement.proof_submitted_at or timezone.now()
            paiement.save(
                update_fields=[
                    "payment_method",
                    "gateway_code",
                    "exchange_rate_applied",
                    "converted_amount_cents",
                    "converted_currency",
                    "proof_reference",
                    "proof_note",
                    "proof_submitted_at",
                    "updated_at",
                ]
            )

        outcome = "ECHOUE" if body.get("outcome") == "ECHOUE" else "REUSSI"
        provider_tx = proof_ref or paiement.proof_reference or f"dev_cb_{paiement.transaction_reference}"
        paiement_maj, idempotent = appliquer_transition_paiement(
            paiement=paiement,
            nouveau_statut=outcome,
            provider_transaction_id=provider_tx,
            reason=str(body.get("reason") or "Paiement refusé (test développement)") if outcome == "ECHOUE" else "",
            actor_name=f"{request.user.full_name or request.user.email} (Callback dev)",
        )
        return Response(
            {
                "ok": True,
                "idempotent": idempotent,
                "payment": PaiementAbonnementSerializer(paiement_maj).data,
                "subscription": AbonnementEntrepriseSerializer(paiement_maj.abonnement).data,
            }
        )


def _trouver_paiement_entreprise_par_ref(entreprise: Entreprise, ref: str):
    paiement = entreprise.paiements_abonnement.filter(transaction_reference=ref).first()
    if not paiement and ref:
        try:
            import uuid as _uuid

            _uuid.UUID(ref)
            paiement = entreprise.paiements_abonnement.filter(id=ref).first()
        except (ValueError, TypeError):
            paiement = None
    return paiement


class PreparerSessionPasserelleView(APIView):
    """Initialise une session Stripe PaymentIntent ou PayPal Order v2 pour un paiement d'abonnement en attente."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        entreprise, membre = _resoudre_entreprise_et_membre(request, body.get("companyId"))
        if not entreprise or not membre or membre.role != MembreEntreprise.Role.PROPRIETAIRE:
            return Response(
                {"detail": "Seul le propriétaire de l'entreprise peut lancer un paiement en ligne."},
                status=status.HTTP_403_FORBIDDEN,
            )

        ref = str(body.get("transactionReference") or body.get("paymentId") or "").strip()
        method_code = str(body.get("paymentMethod") or body.get("payment_method") or "").strip().lower()
        if not ref or not method_code:
            return Response(
                {"detail": "transactionReference et paymentMethod sont requis."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        paiement = _trouver_paiement_entreprise_par_ref(entreprise, ref)
        if not paiement:
            return Response({"detail": "Paiement introuvable."}, status=status.HTTP_404_NOT_FOUND)

        try:
            paiement_maj, session_gw = preparer_session_passerelle_paiement(
                entreprise=entreprise,
                paiement=paiement,
                method_code=method_code,
                customer_email=request.user.email or "",
            )
        except PermissionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_403_FORBIDDEN)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

        if not session_gw.configured:
            return Response(
                {
                    "ok": False,
                    "configured": False,
                    "gateway": session_gw.gateway_code,
                    "detail": session_gw.message,
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        return Response(
            {
                "ok": True,
                "configured": True,
                "gateway": session_gw.gateway_code,
                "clientSecret": session_gw.client_secret,
                "publishableKey": session_gw.publishable_key,
                "providerOrderId": session_gw.provider_order_id,
                "checkoutUrl": session_gw.checkout_url,
                "amountCents": session_gw.amount_cents,
                "currency": session_gw.currency,
                "payment": PaiementAbonnementSerializer(paiement_maj).data,
            }
        )


class CapturerPayPalAbonnementView(APIView):
    """Capture côté serveur une commande PayPal approuvée et active l'abonnement de façon atomique."""

    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        entreprise, membre = _resoudre_entreprise_et_membre(request, body.get("companyId"))
        if not entreprise or not membre or membre.role != MembreEntreprise.Role.PROPRIETAIRE:
            return Response(
                {"detail": "Seul le propriétaire de l'entreprise peut finaliser ce paiement."},
                status=status.HTTP_403_FORBIDDEN,
            )

        ref = str(body.get("transactionReference") or body.get("paymentId") or "").strip()
        order_id = str(body.get("orderId") or body.get("providerOrderId") or "").strip()
        if not ref or not order_id:
            return Response(
                {"detail": "transactionReference et orderId sont requis."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        paiement = _trouver_paiement_entreprise_par_ref(entreprise, ref)
        if not paiement:
            return Response({"detail": "Paiement introuvable."}, status=status.HTTP_404_NOT_FOUND)

        try:
            paiement_maj, idempotent = capturer_commande_paypal_abonnement(
                entreprise=entreprise,
                paiement=paiement,
                order_id=order_id,
                actor_name=f"{request.user.full_name or request.user.email} (PayPal)",
            )
        except PermissionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_403_FORBIDDEN)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)

        return Response(
            {
                "ok": True,
                "idempotent": idempotent,
                "payment": PaiementAbonnementSerializer(paiement_maj).data,
                "subscription": AbonnementEntrepriseSerializer(paiement_maj.abonnement).data,
            }
        )


class WebhookStripeAbonnementView(APIView):
    """Réception sécurisée des webhooks Stripe (signature HMAC Stripe-Signature + idempotence)."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        adaptateur = StripePaymentElementAdapter()
        try:
            evenement = adaptateur.analyser_webhook(request.body, request.headers)
        except PermissionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_401_UNAUTHORIZED)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)

        try:
            res = traiter_evenement_webhook_normalise(
                evenement=evenement,
                raw_body=request.body,
            )
        except LookupError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        paiement_maj = res.get("payment")
        return Response(
            {
                "ok": True,
                "duplicate": bool(res.get("duplicate")),
                "ignored": bool(res.get("ignored")),
                "idempotent": bool(res.get("idempotent")),
                "payment": PaiementAbonnementSerializer(paiement_maj).data if paiement_maj else None,
                "subscription": (
                    AbonnementEntrepriseSerializer(paiement_maj.abonnement).data
                    if paiement_maj
                    else None
                ),
            }
        )


class WebhookPayPalAbonnementView(APIView):
    """Réception sécurisée des webhooks PayPal Orders v2 (vérification cryptographique + idempotence)."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        adaptateur = PayPalOrdersAdapter()
        try:
            evenement = adaptateur.analyser_webhook(request.body, request.headers)
        except PermissionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_401_UNAUTHORIZED)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)

        try:
            res = traiter_evenement_webhook_normalise(
                evenement=evenement,
                raw_body=request.body,
            )
        except LookupError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        paiement_maj = res.get("payment")
        return Response(
            {
                "ok": True,
                "duplicate": bool(res.get("duplicate")),
                "ignored": bool(res.get("ignored")),
                "idempotent": bool(res.get("idempotent")),
                "payment": PaiementAbonnementSerializer(paiement_maj).data if paiement_maj else None,
                "subscription": (
                    AbonnementEntrepriseSerializer(paiement_maj.abonnement).data
                    if paiement_maj
                    else None
                ),
            }
        )
