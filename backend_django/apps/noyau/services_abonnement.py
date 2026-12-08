"""Services métier des forfaits, devis serveur, essais, expirations et paiements ClairLivre."""
from datetime import timedelta
import calendar
import secrets
from typing import Any
from django.conf import settings
from django.db import transaction
from django.utils import timezone

from .models import (
    AbonnementEntreprise,
    Entreprise,
    HistoriqueAbonnement,
    JournalAudit,
    PaiementAbonnement,
    PlanAbonnement,
)
from .passerelles_paiement import obtenir_passerelle_paiement


JOURS_ALERTE_PRE_EXPIRATION = 5


def _ajouter_mois_calendaires(dt, mois: int):
    annee = dt.year + (dt.month - 1 + mois) // 12
    mois_cible = (dt.month - 1 + mois) % 12 + 1
    dernier_jour = calendar.monthrange(annee, mois_cible)[1]
    return dt.replace(year=annee, month=mois_cible, day=min(dt.day, dernier_jour))


def assurer_forfaits_par_defaut() -> list[PlanAbonnement]:
    """Crée les forfaits initiaux si absents sans jamais écraser les tarifs modifiés en Admin."""
    pro_mensuel = max(0, int(getattr(settings, "CLAIRLIVRE_PRO_MONTHLY_PRICE_CENTS", 0) or 0))
    pro_annuel = max(0, int(getattr(settings, "CLAIRLIVRE_PRO_ANNUAL_PRICE_CENTS", 0) or 0))
    devise_defaut = (getattr(settings, "DEFAULT_PLATFORM_CURRENCY", "USD") or "USD").strip().upper()

    if not PlanAbonnement.objects.filter(code="gratuit_limite").exists():
        PlanAbonnement.objects.create(
            code="gratuit_limite",
            name="Gratuit limité",
            tagline="Démarrage simplifié sans facturation",
            description="Démarrage comptable essentiel en partie double pour un utilisateur unique.",
            currency=devise_defaut,
            monthly_price_cents=0,
            annual_price_cents=0,
            allows_monthly=False,
            allows_annual=False,
            trial_eligible=False,
            trial_duration_days=0,
            is_free=True,
            is_active=True,
            display_order=1,
            features=[
                "Comptabilité en partie double (plan comptable, écritures, grand livre)",
                "Ventes, clients et dépenses fournisseurs de base",
                "Rapports essentiels (bilan et compte de résultat)",
                "1 utilisateur actif sur le dossier",
            ],
            limits={
                "maxUsers": 1,
                "maxCompanies": 1,
                "multiCurrency": False,
                "payroll": False,
                "projects": False,
                "automation": False,
                "externalAccountant": False,
                "bankReconciliation": False,
                "inventoryAdvanced": False,
            },
        )

    if not PlanAbonnement.objects.filter(code="pro").exists():
        PlanAbonnement.objects.create(
            code="pro",
            name="Formule Pro PME",
            tagline="Multi-devises, paie, projets, stocks & collaboration équipe",
            description=(
                "Gestion comptable complète : multi-devises, rapprochement bancaire, "
                "paie, projets, stocks avancés et portail comptable."
            ),
            currency=devise_defaut,
            monthly_price_cents=pro_mensuel,
            annual_price_cents=pro_annuel,
            allows_monthly=True,
            allows_annual=True,
            trial_eligible=True,
            trial_duration_days=30,
            is_free=False,
            is_active=True,
            display_order=2,
            features=[
                "Tout le forfait Gratuit limité",
                "Multi-devises ISO 4217 et réévaluation",
                "Rapprochement bancaire, règles et chèques",
                "Stocks avancés (CMUP/FIFO), bons de commande et réceptions",
                "Paie mensuelle, employés et notes de frais",
                "Temps, projets facturables, budgets et immobilisations",
                "Équipe multi-utilisateurs (9 rôles RBAC) et comptable externe",
            ],
            limits={
                "maxUsers": None,
                "maxCompanies": None,
                "multiCurrency": True,
                "payroll": True,
                "projects": True,
                "automation": True,
                "externalAccountant": True,
                "bankReconciliation": True,
                "inventoryAdvanced": True,
            },
        )

    return list(PlanAbonnement.objects.all().order_by("display_order", "code"))


def resoudre_choix_depuis_legacy(
    *,
    plan_code: str | None = None,
    plan_tier: str | None = None,
    modality: str | None = None,
    billing_cycle: str | None = None,
) -> tuple[str, str, str]:
    brut_tier = (plan_tier or "").strip().lower()
    brut_code = (plan_code or "").strip().lower()

    if brut_code == "gratuit_limite" or (not brut_code and brut_tier == "gratuit_limite"):
        return "gratuit_limite", "gratuit", "aucun"

    if brut_code == "pro":
        mod = modality if modality in {"essai", "achat"} else "essai"
        cycle = billing_cycle if billing_cycle in {"mensuel", "annuel"} else "mensuel"
        return "pro", mod, cycle

    if brut_tier == "pro":
        return "pro", (modality or "achat"), (billing_cycle or "mensuel")

    if brut_tier == "essai_30j" or not brut_code:
        return "pro", (modality or "essai"), (billing_cycle or "mensuel")

    return brut_code, (modality or "achat"), (billing_cycle or "mensuel")


def calculer_devis_souscription(
    *,
    plan: PlanAbonnement,
    modality: str,
    billing_cycle: str,
    maintenant=None,
) -> dict[str, Any]:
    now = maintenant or timezone.now()
    if not plan.is_active:
        raise ValueError(f"Le forfait « {plan.name} » n'est pas disponible actuellement.")

    if plan.is_free:
        return {
            "planCode": plan.code,
            "planName": plan.name,
            "isFree": True,
            "modality": "gratuit",
            "billingCycle": "aucun",
            "currency": plan.currency,
            "unitPriceCents": 0,
            "immediateAmountCents": 0,
            "annualSavingsCents": 0,
            "annualSavingsPercent": None,
            "trialDays": 0,
            "startDate": now.isoformat(),
            "trialEndDate": None,
            "endOrRenewalDate": None,
            "nextBillingDate": None,
            "requiresPaymentGateway": False,
            "pricingConfigured": True,
        }

    if modality == "gratuit":
        raise ValueError(f"Le forfait payant « {plan.name} » nécessite un essai ou un achat.")

    if modality == "essai" and not plan.trial_eligible:
        raise ValueError(f"Le forfait « {plan.name} » ne propose pas de période d'essai.")

    if billing_cycle == "mensuel" and not plan.allows_monthly:
        raise ValueError(f"La facturation mensuelle n'est pas activée pour « {plan.name} ».")
    if billing_cycle == "annuel" and not plan.allows_annual:
        raise ValueError(f"La facturation annuelle n'est pas activée pour « {plan.name} ».")

    cycle_resolu = (
        billing_cycle
        if billing_cycle in {"mensuel", "annuel"}
        else ("mensuel" if plan.allows_monthly else "annuel")
    )
    unit_price_cents = (
        max(0, int(plan.annual_price_cents))
        if cycle_resolu == "annuel"
        else max(0, int(plan.monthly_price_cents))
    )
    pricing_configured = unit_price_cents > 0

    annual_savings_cents = 0
    annual_savings_percent = None
    if (
        plan.allows_monthly
        and plan.allows_annual
        and plan.monthly_price_cents > 0
        and plan.annual_price_cents > 0
        and plan.annual_price_cents < plan.monthly_price_cents * 12
    ):
        cout_12_mois = int(plan.monthly_price_cents) * 12
        annual_savings_cents = cout_12_mois - int(plan.annual_price_cents)
        annual_savings_percent = round((annual_savings_cents / cout_12_mois) * 100)

    if modality == "essai":
        jours = max(1, int(plan.trial_duration_days or 30))
        fin_essai = now + timedelta(days=jours)
        return {
            "planCode": plan.code,
            "planName": plan.name,
            "isFree": False,
            "modality": "essai",
            "billingCycle": cycle_resolu,
            "currency": plan.currency,
            "unitPriceCents": unit_price_cents,
            "immediateAmountCents": 0,
            "annualSavingsCents": annual_savings_cents,
            "annualSavingsPercent": annual_savings_percent,
            "trialDays": jours,
            "startDate": now.isoformat(),
            "trialEndDate": fin_essai.isoformat(),
            "endOrRenewalDate": fin_essai.isoformat(),
            "nextBillingDate": fin_essai.isoformat(),
            "requiresPaymentGateway": False,
            "pricingConfigured": pricing_configured,
        }

    fin_periode = _ajouter_mois_calendaires(now, 12 if cycle_resolu == "annuel" else 1)
    return {
        "planCode": plan.code,
        "planName": plan.name,
        "isFree": False,
        "modality": "achat",
        "billingCycle": cycle_resolu,
        "currency": plan.currency,
        "unitPriceCents": unit_price_cents,
        "immediateAmountCents": unit_price_cents,
        "annualSavingsCents": annual_savings_cents,
        "annualSavingsPercent": annual_savings_percent,
        "trialDays": 0,
        "startDate": now.isoformat(),
        "trialEndDate": None,
        "endOrRenewalDate": fin_periode.isoformat(),
        "nextBillingDate": fin_periode.isoformat(),
        "requiresPaymentGateway": True,
        "pricingConfigured": pricing_configured,
    }


def verifier_absence_falsification_montant(donnees: dict, montant_serveur_centimes: int) -> None:
    """Rejette toute tentative client d'imposer ou de falsifier un montant, prix unitaire ou remise."""
    for cle in (
        "amount",
        "amountCents",
        "amount_cents",
        "expectedAmountCents",
        "expected_amount_cents",
        "immediateAmountCents",
        "immediate_amount_cents",
        "priceCents",
        "price_cents",
        "totalCents",
        "total_cents",
        "unitPriceCents",
        "unit_price_cents",
    ):
        val = donnees.get(cle)
        if val is not None and val != "":
            try:
                num = float(val)
            except (TypeError, ValueError) as exc:
                raise ValueError("Montant client invalide.") from exc
            en_centimes = round(num * 100) if cle == "amount" else round(num)
            if en_centimes != montant_serveur_centimes:
                raise ValueError(
                    "Le montant transmis ne correspond pas au tarif calculé par le serveur."
                )


def creer_abonnement_initial_entreprise(
    *,
    entreprise: Entreprise,
    plan: PlanAbonnement,
    modality: str,
    billing_cycle: str,
    actor_user_id: str,
    actor_name: str,
    customer_email: str,
    idempotency_key: str | None = None,
) -> tuple[AbonnementEntreprise, PaiementAbonnement | None, dict[str, Any]]:
    now = timezone.now()
    devis = calculer_devis_souscription(
        plan=plan,
        modality=modality,
        billing_cycle=billing_cycle,
        maintenant=now,
    )
    if devis["modality"] == "achat" and not devis["pricingConfigured"]:
        raise ValueError(
            "Le tarif de ce forfait n'est pas encore configuré par l'administrateur. "
            "Configurez un prix ou choisissez l'essai gratuit 30 jours."
        )

    if plan.is_free:
        statut = AbonnementEntreprise.Statut.GRATUIT
    elif devis["modality"] == "essai":
        statut = AbonnementEntreprise.Statut.ESSAI
    else:
        statut = AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT

    fin_essai = now + timedelta(days=devis["trialDays"]) if devis["modality"] == "essai" else None
    abonnement = AbonnementEntreprise.objects.create(
        entreprise=entreprise,
        plan=plan,
        plan_code=plan.code,
        plan_name_snapshot=plan.name,
        status=statut,
        modality=devis["modality"],
        billing_cycle=devis["billingCycle"],
        unit_price_cents_snapshot=devis["unitPriceCents"],
        currency_snapshot=devis["currency"],
        trial_days_snapshot=devis["trialDays"],
        started_at=now,
        trial_start_at=now if devis["modality"] == "essai" else None,
        trial_end_at=fin_essai,
        current_period_start=None if devis["modality"] == "achat" else now,
        current_period_end=fin_essai,
        next_billing_at=fin_essai,
        auto_renew=not plan.is_free,
        cancel_at_period_end=False,
        pending_upgrade_plan_code=plan.code if devis["modality"] == "achat" else "",
        pending_upgrade_cycle=devis["billingCycle"] if devis["modality"] == "achat" else "",
    )

    HistoriqueAbonnement.objects.create(
        entreprise=entreprise,
        abonnement=abonnement,
        action="essai_demarre" if devis["modality"] == "essai" else "creation",
        new_plan_code=plan.code,
        new_status=statut,
        new_cycle=devis["billingCycle"],
        amount_cents=devis["immediateAmountCents"],
        currency=devis["currency"],
        actor_user_id=actor_user_id,
        actor_name=actor_name,
        reason=(
            f"Création sur le forfait {plan.name}"
            if statut == AbonnementEntreprise.Statut.GRATUIT
            else (
                f"Démarrage de l'essai gratuit {devis['trialDays']} jours ({plan.name})"
                if statut == AbonnementEntreprise.Statut.ESSAI
                else f"Souscription {plan.name} ({devis['billingCycle']}) en attente de confirmation de paiement"
            )
        ),
    )

    paiement = None
    if devis["modality"] == "achat":
        paiement = creer_paiement_abonnement_serveur(
            entreprise=entreprise,
            abonnement=abonnement,
            plan=plan,
            billing_cycle=devis["billingCycle"],
            amount_cents=devis["immediateAmountCents"],
            actor_user_id=actor_user_id,
            actor_name=actor_name,
            customer_email=customer_email,
            target_action=PaiementAbonnement.CibleAction.INITIAL,
            idempotency_key=idempotency_key,
        )

    return abonnement, paiement, devis


def creer_paiement_abonnement_serveur(
    *,
    entreprise: Entreprise,
    abonnement: AbonnementEntreprise,
    plan: PlanAbonnement,
    billing_cycle: str,
    amount_cents: int,
    actor_user_id: str,
    actor_name: str,
    customer_email: str,
    target_action: str,
    idempotency_key: str | None = None,
) -> PaiementAbonnement:
    cle_idem = (idempotency_key or "").strip() or None
    if cle_idem:
        existant = PaiementAbonnement.objects.filter(
            entreprise=entreprise, idempotency_key=cle_idem
        ).first()
        if existant:
            return existant

    ref = f"PAY-{secrets.token_hex(4).upper()}-{int(timezone.now().timestamp())}"
    passerelle = obtenir_passerelle_paiement()
    session_gw = passerelle.creer_session_paiement(
        transaction_reference=ref,
        amount_cents=amount_cents,
        currency=plan.currency,
        plan_name=plan.name,
        billing_cycle=billing_cycle,
        customer_email=customer_email,
        company_name=entreprise.name,
    )

    return PaiementAbonnement.objects.create(
        entreprise=entreprise,
        abonnement=abonnement,
        initiated_by_id=actor_user_id,
        initiated_by_name=actor_name,
        plan_code=plan.code,
        plan_name_snapshot=plan.name,
        billing_cycle=billing_cycle,
        amount_cents=amount_cents,
        currency=plan.currency,
        status=PaiementAbonnement.Statut.EN_ATTENTE,
        gateway_code=session_gw.gateway_code,
        transaction_reference=ref,
        provider_transaction_id=session_gw.provider_transaction_id or "",
        checkout_url=session_gw.checkout_url or "",
        idempotency_key=cle_idem,
        target_action=target_action,
    )


def _est_forfait_gratuit(abonnement: AbonnementEntreprise) -> bool:
    code = (abonnement.plan_code or "").strip().lower()
    if code == "gratuit_limite" or abonnement.modality == AbonnementEntreprise.Modalite.GRATUIT:
        return True
    if abonnement.status == AbonnementEntreprise.Statut.GRATUIT:
        return True
    plan = getattr(abonnement, "plan", None)
    if plan is not None and bool(getattr(plan, "is_free", False)):
        return True
    return False


def synchroniser_expiration_abonnement(abonnement: AbonnementEntreprise) -> AbonnementEntreprise:
    now = timezone.now()
    if abonnement.status == AbonnementEntreprise.Statut.ESSAI and abonnement.trial_end_at and now >= abonnement.trial_end_at:
        abonnement.status = AbonnementEntreprise.Statut.EXPIRE
        abonnement.auto_renew = False
        abonnement.expiration_notified_at = abonnement.expiration_notified_at or now
        abonnement.save(update_fields=["status", "auto_renew", "expiration_notified_at", "updated_at"])
        HistoriqueAbonnement.objects.create(
            entreprise=abonnement.entreprise,
            abonnement=abonnement,
            action="essai_expire",
            previous_plan_code=abonnement.plan_code,
            new_plan_code=abonnement.plan_code,
            previous_status=AbonnementEntreprise.Statut.ESSAI,
            new_status=AbonnementEntreprise.Statut.EXPIRE,
            previous_cycle=abonnement.billing_cycle,
            new_cycle=abonnement.billing_cycle,
            amount_cents=0,
            currency=abonnement.currency_snapshot,
            actor_name="Système ClairLivre",
            reason=f"Période d'essai de {abonnement.trial_days_snapshot} jours expirée à échéance (données conservées)",
        )
    elif (
        abonnement.status == AbonnementEntreprise.Statut.ACTIF
        and not _est_forfait_gratuit(abonnement)
        and abonnement.current_period_end
        and now >= abonnement.current_period_end
    ):
        raison = (
            "Fin de période suite à l'annulation du renouvellement automatique"
            if abonnement.cancel_at_period_end
            else "Échéance de la période d'abonnement atteinte (renouvellement requis, données conservées)"
        )
        abonnement.status = AbonnementEntreprise.Statut.EXPIRE
        abonnement.auto_renew = False
        abonnement.expiration_notified_at = abonnement.expiration_notified_at or now
        abonnement.save(update_fields=["status", "auto_renew", "expiration_notified_at", "updated_at"])
        HistoriqueAbonnement.objects.create(
            entreprise=abonnement.entreprise,
            abonnement=abonnement,
            action="abonnement_expire",
            previous_plan_code=abonnement.plan_code,
            new_plan_code=abonnement.plan_code,
            previous_status=AbonnementEntreprise.Statut.ACTIF,
            new_status=AbonnementEntreprise.Statut.EXPIRE,
            previous_cycle=abonnement.billing_cycle,
            new_cycle=abonnement.billing_cycle,
            amount_cents=0,
            currency=abonnement.currency_snapshot,
            actor_name="Système ClairLivre",
            reason=raison,
        )
    return abonnement


def est_abonnement_entreprise_verrouille(entreprise: Entreprise | None) -> tuple[bool, AbonnementEntreprise | None]:
    """Synchronise l'échéance à J+0 et indique si l'accès métier de l'entreprise est verrouillé."""
    if entreprise is None:
        return False, None
    abonnement = (
        AbonnementEntreprise.objects.select_related("plan", "entreprise")
        .filter(entreprise=entreprise)
        .first()
    )
    if abonnement is None:
        return False, None
    abonnement = synchroniser_expiration_abonnement(abonnement)
    if abonnement.status == AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT:
        return True, abonnement
    if _est_forfait_gratuit(abonnement):
        return False, abonnement
    verrouille = abonnement.status in {
        AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT,
        AbonnementEntreprise.Statut.EXPIRE,
        AbonnementEntreprise.Statut.ANNULE,
    }
    return verrouille, abonnement



def _restaurer_statut_apres_annulation_attente(abonnement: AbonnementEntreprise, now) -> None:
    """Restaure le statut cohérent de l'abonnement quand plus aucun paiement n'est en attente."""
    autres_en_attente = abonnement.paiements.filter(
        status__in=[
            PaiementAbonnement.Statut.EN_ATTENTE,
            PaiementAbonnement.Statut.EN_VERIFICATION,
        ]
    ).exists()
    if autres_en_attente:
        return
    abonnement.pending_upgrade_plan_code = ""
    abonnement.pending_upgrade_cycle = ""
    if abonnement.status == AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT:
        if _est_forfait_gratuit(abonnement):
            abonnement.status = AbonnementEntreprise.Statut.GRATUIT
        elif abonnement.trial_end_at and abonnement.trial_end_at > now:
            abonnement.status = AbonnementEntreprise.Statut.ESSAI
        elif (
            abonnement.modality == AbonnementEntreprise.Modalite.ACHAT
            and abonnement.current_period_end
            and abonnement.current_period_end > now
            and abonnement.paiements.filter(status=PaiementAbonnement.Statut.REUSSI).exists()
        ):
            abonnement.status = AbonnementEntreprise.Statut.ACTIF
        elif abonnement.trial_end_at or abonnement.current_period_end:
            abonnement.status = AbonnementEntreprise.Statut.EXPIRE
    abonnement.save(
        update_fields=[
            "pending_upgrade_plan_code",
            "pending_upgrade_cycle",
            "status",
            "updated_at",
        ]
    )


@transaction.atomic
def annuler_changement_en_attente(
    *,
    abonnement: AbonnementEntreprise,
    actor_user_id: str = "",
    actor_name: str = "Propriétaire",
    actor_role: str = "Propriétaire",
    transaction_reference: str = "",
    reason: str = "",
) -> tuple[AbonnementEntreprise, list[PaiementAbonnement]]:
    """Annule une demande de changement de forfait/fréquence (et ses paiements en attente) côté propriétaire."""
    now = timezone.now()
    abonnement = AbonnementEntreprise.objects.select_for_update().select_related("entreprise", "plan").get(id=abonnement.id)
    prev_status = abonnement.status
    prev_pending_plan = abonnement.pending_upgrade_plan_code
    prev_pending_cycle = abonnement.pending_upgrade_cycle

    qs = abonnement.paiements.select_for_update().filter(
        status__in=[
            PaiementAbonnement.Statut.EN_ATTENTE,
            PaiementAbonnement.Statut.EN_VERIFICATION,
        ]
    )
    if transaction_reference:
        qs_cible = qs.filter(transaction_reference=transaction_reference)
        if not qs_cible.exists():
            try:
                import uuid as _uuid

                _uuid.UUID(transaction_reference)
                qs_cible = qs.filter(id=transaction_reference)
            except (ValueError, TypeError):
                qs_cible = qs.none()
        paiements_cibles = list(qs_cible)
        if not paiements_cibles and not prev_pending_plan:
            raise ValueError("Aucun paiement en attente correspondant à annuler.")
    else:
        paiements_cibles = list(qs)
        if not paiements_cibles and not prev_pending_plan and abonnement.status != AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT:
            raise ValueError("Aucune demande de changement en attente à annuler.")

    motif = (reason or "").strip()[:300] or "Demande de changement de forfait/fréquence annulée par le propriétaire"
    for p in paiements_cibles:
        p.status = PaiementAbonnement.Statut.ECHOUE
        p.failure_reason = motif
        p.save(update_fields=["status", "failure_reason", "updated_at"])

    _restaurer_statut_apres_annulation_attente(abonnement, now)

    refs_txt = ", ".join(p.transaction_reference for p in paiements_cibles)
    resume = f"Annulation demande ({prev_pending_plan or abonnement.plan_code} · {prev_pending_cycle or abonnement.billing_cycle})"
    if refs_txt:
        resume = f"{resume} — {refs_txt}"

    HistoriqueAbonnement.objects.create(
        entreprise=abonnement.entreprise,
        abonnement=abonnement,
        action="changement_annule",
        previous_plan_code=prev_pending_plan or abonnement.plan_code,
        new_plan_code=abonnement.plan_code,
        previous_status=prev_status,
        new_status=abonnement.status,
        previous_cycle=prev_pending_cycle or abonnement.billing_cycle,
        new_cycle=abonnement.billing_cycle,
        amount_cents=sum(p.amount_cents for p in paiements_cibles),
        currency=paiements_cibles[0].currency if paiements_cibles else abonnement.currency_snapshot,
        actor_user_id=actor_user_id,
        actor_name=actor_name,
        reason=f"{motif}{f' ({refs_txt})' if refs_txt else ''}",
    )
    JournalAudit.enregistrer_scelle(
        entreprise=abonnement.entreprise,
        user_id=actor_user_id or "owner",
        user_name=actor_name,
        user_role=actor_role,
        action=JournalAudit.Action.MODIFICATION,
        entity_type="Abonnement",
        entity_id=str(abonnement.id),
        entity_label=refs_txt or abonnement.plan_code,
        after_summary=resume,
    )
    return abonnement, paiements_cibles


@transaction.atomic
def appliquer_transition_paiement(
    *,
    paiement: PaiementAbonnement,
    nouveau_statut: str,
    provider_transaction_id: str = "",
    reason: str = "",
    actor_name: str = "Passerelle paiement",
    cancel_subscription: bool = True,
) -> tuple[PaiementAbonnement, bool]:
    """Applique REUSSI / ECHOUE / REMBOURSE de manière idempotente et atomique."""
    paiement = PaiementAbonnement.objects.select_for_update().select_related("entreprise", "abonnement").get(id=paiement.id)

    if paiement.status == nouveau_statut:
        return paiement, True
    if paiement.status in {PaiementAbonnement.Statut.ECHOUE, PaiementAbonnement.Statut.REMBOURSE}:
        return paiement, True
    if paiement.status == PaiementAbonnement.Statut.REUSSI and nouveau_statut != PaiementAbonnement.Statut.REMBOURSE:
        return paiement, True
    if nouveau_statut == PaiementAbonnement.Statut.REMBOURSE and paiement.status != PaiementAbonnement.Statut.REUSSI:
        raise ValueError("Seul un paiement déjà validé (REUSSI) peut être marqué « Annulé — remboursé ».")

    now = timezone.now()
    abonnement = AbonnementEntreprise.objects.select_for_update().select_related("entreprise", "plan").get(id=paiement.abonnement_id)
    plan_cible = PlanAbonnement.objects.filter(code=paiement.plan_code).first() or abonnement.plan

    if nouveau_statut == PaiementAbonnement.Statut.REUSSI:
        paiement.status = PaiementAbonnement.Statut.REUSSI
        paiement.paid_at = now
        if provider_transaction_id:
            paiement.provider_transaction_id = provider_transaction_id
        paiement.save(update_fields=["status", "paid_at", "provider_transaction_id", "updated_at"])

        prev_plan = abonnement.plan_code
        prev_status = abonnement.status
        prev_cycle = abonnement.billing_cycle

        base_debut = (
            abonnement.current_period_end
            if prev_status == AbonnementEntreprise.Statut.ACTIF
            and abonnement.current_period_end
            and abonnement.current_period_end > now
            else now
        )
        mois = 12 if paiement.billing_cycle == AbonnementEntreprise.Frequence.ANNUEL else 1
        fin_periode = _ajouter_mois_calendaires(base_debut, mois)

        abonnement.plan = plan_cible
        abonnement.plan_code = plan_cible.code
        abonnement.plan_name_snapshot = paiement.plan_name_snapshot
        abonnement.status = AbonnementEntreprise.Statut.ACTIF
        abonnement.modality = AbonnementEntreprise.Modalite.ACHAT
        abonnement.billing_cycle = paiement.billing_cycle
        abonnement.unit_price_cents_snapshot = paiement.amount_cents
        abonnement.currency_snapshot = paiement.currency
        abonnement.current_period_start = now
        abonnement.current_period_end = fin_periode
        abonnement.next_billing_at = fin_periode
        abonnement.auto_renew = True
        abonnement.cancel_at_period_end = False
        abonnement.cancelled_at = None
        abonnement.pending_upgrade_plan_code = ""
        abonnement.pending_upgrade_cycle = ""
        abonnement.save()

        # Synchroniser plan_tier legacy sur les membres propriétaires
        abonnement.entreprise.membres.filter(role="Propriétaire").update(plan_tier=plan_cible.code)

        HistoriqueAbonnement.objects.create(
            entreprise=abonnement.entreprise,
            abonnement=abonnement,
            action="paiement_reussi",
            previous_plan_code=prev_plan,
            new_plan_code=plan_cible.code,
            previous_status=prev_status,
            new_status=AbonnementEntreprise.Statut.ACTIF,
            previous_cycle=prev_cycle,
            new_cycle=paiement.billing_cycle,
            amount_cents=paiement.amount_cents,
            currency=paiement.currency,
            actor_name=actor_name,
            reason=f"Paiement {paiement.transaction_reference} confirmé ({paiement.billing_cycle})",
        )
        JournalAudit.enregistrer_scelle(
            entreprise=abonnement.entreprise,
            user_id=paiement.initiated_by_id or "system",
            user_name=actor_name,
            user_role="Système",
            action=JournalAudit.Action.VALIDATION,
            entity_type="Paiement abonnement",
            entity_id=str(paiement.id),
            entity_label=paiement.transaction_reference,
            after_summary=f"Abonnement {plan_cible.name} activé ({paiement.billing_cycle})",
        )
        return paiement, False

    if nouveau_statut == PaiementAbonnement.Statut.ECHOUE:
        prev_status = abonnement.status
        paiement.status = PaiementAbonnement.Statut.ECHOUE
        paiement.failure_reason = (reason or "").strip()[:300] or "Paiement refusé ou annulé"
        if provider_transaction_id:
            paiement.provider_transaction_id = provider_transaction_id
        paiement.save(update_fields=["status", "failure_reason", "provider_transaction_id", "updated_at"])

        _restaurer_statut_apres_annulation_attente(abonnement, now)

        HistoriqueAbonnement.objects.create(
            entreprise=abonnement.entreprise,
            abonnement=abonnement,
            action="paiement_echoue",
            previous_plan_code=abonnement.plan_code,
            new_plan_code=abonnement.plan_code,
            previous_status=prev_status,
            new_status=abonnement.status,
            previous_cycle=abonnement.billing_cycle,
            new_cycle=abonnement.billing_cycle,
            amount_cents=paiement.amount_cents,
            currency=paiement.currency,
            actor_name=actor_name,
            reason=paiement.failure_reason,
        )
        return paiement, False

    if nouveau_statut == PaiementAbonnement.Statut.REMBOURSE:
        prev_status = abonnement.status
        motif_remb = (reason or "").strip()[:300] or f"Annulé — remboursé ({paiement.transaction_reference})"
        paiement.status = PaiementAbonnement.Statut.REMBOURSE
        paiement.failure_reason = motif_remb
        if provider_transaction_id:
            paiement.provider_transaction_id = provider_transaction_id
        paiement.save(update_fields=["status", "failure_reason", "provider_transaction_id", "updated_at"])

        if cancel_subscription:
            abonnement.status = AbonnementEntreprise.Statut.ANNULE
            abonnement.auto_renew = False
            abonnement.cancel_at_period_end = False
            abonnement.cancelled_at = now
            abonnement.pending_upgrade_plan_code = ""
            abonnement.pending_upgrade_cycle = ""
            abonnement.save(
                update_fields=[
                    "status",
                    "auto_renew",
                    "cancel_at_period_end",
                    "cancelled_at",
                    "pending_upgrade_plan_code",
                    "pending_upgrade_cycle",
                    "updated_at",
                ]
            )

        HistoriqueAbonnement.objects.create(
            entreprise=abonnement.entreprise,
            abonnement=abonnement,
            action="annulation_remboursement" if cancel_subscription else "remboursement",
            previous_plan_code=abonnement.plan_code,
            new_plan_code=abonnement.plan_code,
            previous_status=prev_status,
            new_status=abonnement.status,
            previous_cycle=abonnement.billing_cycle,
            new_cycle=abonnement.billing_cycle,
            amount_cents=paiement.amount_cents,
            currency=paiement.currency,
            actor_name=actor_name,
            reason=motif_remb,
        )
        JournalAudit.enregistrer_scelle(
            entreprise=abonnement.entreprise,
            user_id=paiement.initiated_by_id or "admin",
            user_name=actor_name,
            user_role="Admin plateforme",
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Paiement abonnement",
            entity_id=str(paiement.id),
            entity_label=paiement.transaction_reference,
            after_summary=(
                f"Paiement annulé — remboursé ({motif_remb})"
                + (" · abonnement annulé" if cancel_subscription else " · statut abonnement conservé")
            ),
        )
        return paiement, False

    raise ValueError("Statut de transaction non supporté.")


def obtenir_alerte_pre_expiration(abonnement: AbonnementEntreprise | None) -> dict[str, Any]:
    if not abonnement or abonnement.status != AbonnementEntreprise.Statut.ESSAI or not abonnement.trial_end_at:
        return {"isWarning": False, "daysRemaining": None, "message": None}
    diff = abonnement.trial_end_at - timezone.now()
    jours = max(0, (diff.days + (1 if diff.seconds > 0 else 0)))
    if jours <= JOURS_ALERTE_PRE_EXPIRATION:
        return {
            "isWarning": True,
            "daysRemaining": jours,
            "message": (
                "Votre essai gratuit de 30 jours arrive à échéance aujourd'hui. Souscrivez pour conserver vos fonctionnalités Pro."
                if jours == 0
                else f"Votre essai gratuit expire dans {jours} jour{'s' if jours > 1 else ''}. Choisissez une fréquence de facturation pour éviter toute interruption."
            ),
        }
    return {"isWarning": False, "daysRemaining": jours, "message": None}
