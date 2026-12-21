"""Services métier des forfaits, devis serveur, essais, expirations et paiements ClairLivre."""
from datetime import timedelta
from decimal import Decimal
import calendar
import hashlib
import re
import secrets
from typing import Any
from django.conf import settings
from django.core.mail import send_mail
from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.utilisateurs.models import MembreEntreprise, Utilisateur
from .models import (
    AbonnementEntreprise,
    AuditPlateforme,
    Entreprise,
    EvenementWebhookPaiement,
    HistoriqueAbonnement,
    JournalAudit,
    ModeleEmailPlateforme,
    PaiementAbonnement,
    PlanAbonnement,
    PlateformeConfig,
    RegistreEmpreinteEssai,
)
from .moyens_paiement import obtenir_moyen_paiement
from .passerelles_paiement import (
    EvenementWebhookNormalise,
    PayPalOrdersAdapter,
    SessionPaiementPasserelle,
    obtenir_passerelle_paiement,
    obtenir_passerelle_pour_moyen,
    valider_devise_en_ligne_supportee,
)


JOURS_ALERTE_PRE_EXPIRATION = 5


def _ajouter_mois_calendaires(dt, mois: int):
    annee = dt.year + (dt.month - 1 + mois) // 12
    mois_cible = (dt.month - 1 + mois) % 12 + 1
    dernier_jour = calendar.monthrange(annee, mois_cible)[1]
    return dt.replace(year=annee, month=mois_cible, day=min(dt.day, dernier_jour))


def assurer_forfaits_par_defaut() -> list[PlanAbonnement]:
    """Crée les forfaits initiaux et synchronise leurs réglages globaux sans écraser les tarifs."""
    pro_mensuel = max(0, int(getattr(settings, "CLAIRLIVRE_PRO_MONTHLY_PRICE_CENTS", 0) or 0))
    pro_annuel = max(0, int(getattr(settings, "CLAIRLIVRE_PRO_ANNUAL_PRICE_CENTS", 0) or 0))
    config_plateforme = PlateformeConfig.objects.filter(id=1).only(
        "default_currency", "default_trial_days"
    ).first()
    devise_defaut = (
        config_plateforme.default_currency
        if config_plateforme
        else getattr(settings, "DEFAULT_PLATFORM_CURRENCY", "USD")
    )
    devise_defaut = (devise_defaut or "USD").strip().upper()
    duree_essai_defaut = max(1, int(config_plateforme.default_trial_days if config_plateforme else 30))

    gratuit = PlanAbonnement.objects.filter(code="gratuit_limite").first()
    if not gratuit:
        PlanAbonnement.objects.create(
            code="gratuit_limite",
            name="Gratuit limité",
            tagline="Fonctionnalités réduites pendant l'essai gratuit",
            description="Accès limité aux fonctions comptables essentielles (un seul utilisateur, une seule fois).",
            currency=devise_defaut,
            monthly_price_cents=0,
            annual_price_cents=0,
            allows_monthly=False,
            allows_annual=False,
            trial_eligible=True,
            trial_duration_days=duree_essai_defaut,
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
    else:
        champs_modifies = []
        if not gratuit.trial_eligible or (gratuit.trial_duration_days or 0) != duree_essai_defaut:
            gratuit.trial_eligible = True
            gratuit.trial_duration_days = duree_essai_defaut
            champs_modifies.extend(["trial_eligible", "trial_duration_days"])
        if gratuit.tagline == "Démarrage simplifié sans facturation":
            gratuit.tagline = "Fonctionnalités réduites pendant l'essai gratuit"
            champs_modifies.append("tagline")
        if champs_modifies:
            gratuit.save(update_fields=[*champs_modifies, "updated_at"])

    pro = PlanAbonnement.objects.filter(code="pro").first()
    if not pro:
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
            trial_eligible=False,
            trial_duration_days=0,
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
    else:
        champs_modifies = []
        if pro.trial_eligible or (pro.trial_duration_days or 0) != 0:
            pro.trial_eligible = False
            pro.trial_duration_days = 0
            champs_modifies.extend(["trial_eligible", "trial_duration_days"])
        if champs_modifies:
            pro.save(update_fields=[*champs_modifies, "updated_at"])

    PlanAbonnement.objects.exclude(currency=devise_defaut).update(
        currency=devise_defaut,
        updated_at=timezone.now(),
    )
    return list(PlanAbonnement.objects.all().order_by("display_order", "code"))


def normaliser_email_canonique(email: str | None) -> str:
    brut = (email or "").strip().lower()
    if "@" not in brut:
        return brut
    local, domaine = brut.split("@", 1)
    if domaine in {"gmail.com", "googlemail.com"}:
        local = local.split("+", 1)[0].replace(".", "")
        domaine = "gmail.com"
    return f"{local}@{domaine}"


def normaliser_nif_comparaison(nif: str | None) -> str:
    nettoye = re.sub(r"[^A-Z0-9]", "", (nif or "").strip().upper())
    return nettoye if len(nettoye) >= 5 else ""


def _hasher_empreinte_essai(kind: str, valeur: str) -> str:
    return hashlib.sha256(f"clairlivre:trial:v1:{kind}:{valeur}".encode("utf-8")).hexdigest()


def _construire_empreintes_essai(entreprise: Entreprise | None, utilisateur=None) -> list[tuple[str, str]]:
    empreintes: list[tuple[str, str]] = []
    if entreprise is not None:
        if getattr(entreprise, "id", None):
            empreintes.append(
                (RegistreEmpreinteEssai.TypeEmpreinte.ENTREPRISE, _hasher_empreinte_essai("company", str(entreprise.id)))
            )
        nif_norm = normaliser_nif_comparaison(getattr(entreprise, "nif", ""))
        if nif_norm:
            empreintes.append(
                (RegistreEmpreinteEssai.TypeEmpreinte.NIF, _hasher_empreinte_essai("nif", nif_norm))
            )
    if utilisateur is not None and getattr(utilisateur, "is_authenticated", False):
        if getattr(utilisateur, "id", None):
            empreintes.append(
                (RegistreEmpreinteEssai.TypeEmpreinte.PROPRIETAIRE, _hasher_empreinte_essai("owner_user", str(utilisateur.id)))
            )
        email_canon = normaliser_email_canonique(getattr(utilisateur, "email", ""))
        if email_canon:
            empreintes.append(
                (RegistreEmpreinteEssai.TypeEmpreinte.EMAIL, _hasher_empreinte_essai("email", email_canon))
            )
        phone_e164 = (getattr(utilisateur, "phone_e164", "") or "").strip()
        if phone_e164:
            empreintes.append(
                (RegistreEmpreinteEssai.TypeEmpreinte.TELEPHONE, _hasher_empreinte_essai("phone", phone_e164))
            )
        google_sub = (getattr(utilisateur, "google_sub", "") or "").strip()
        if google_sub:
            empreintes.append(
                (RegistreEmpreinteEssai.TypeEmpreinte.GOOGLE_SUB, _hasher_empreinte_essai("google_sub", google_sub))
            )
    return empreintes


def enregistrer_consommation_essai(
    entreprise: Entreprise,
    utilisateur=None,
    moment=None,
) -> None:
    """Marque définitivement le compte propriétaire et le registre d'empreintes hachées."""
    horodatage = moment or timezone.now()
    proprietaires: dict[str, Any] = {}
    if utilisateur is not None and getattr(utilisateur, "is_authenticated", False) and getattr(utilisateur, "id", None):
        proprietaires[str(utilisateur.id)] = utilisateur
    if getattr(entreprise, "id", None):
        for membre in MembreEntreprise.objects.filter(
            entreprise=entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
        ).select_related("utilisateur"):
            if membre.utilisateur_id and membre.utilisateur is not None:
                proprietaires[str(membre.utilisateur_id)] = membre.utilisateur

    source_company_id = str(entreprise.id) if getattr(entreprise, "id", None) else ""
    utilisateurs_liste = list(proprietaires.values())
    source_user_id = str(utilisateurs_liste[0].id) if utilisateurs_liste else ""

    for prop in utilisateurs_liste:
        if not getattr(prop, "has_used_free_trial", False):
            Utilisateur.objects.filter(pk=prop.pk, has_used_free_trial=False).update(
                has_used_free_trial=True,
                free_trial_used_at=getattr(prop, "free_trial_used_at", None) or horodatage,
            )
            prop.has_used_free_trial = True
            if not getattr(prop, "free_trial_used_at", None):
                prop.free_trial_used_at = horodatage

    empreintes = _construire_empreintes_essai(entreprise, None)
    for prop in utilisateurs_liste:
        empreintes.extend(_construire_empreintes_essai(None, prop))

    vus: set[str] = set()
    for fp_type, fp_hash in empreintes:
        if fp_hash in vus:
            continue
        vus.add(fp_hash)
        RegistreEmpreinteEssai.objects.get_or_create(
            fingerprint_hash=fp_hash,
            defaults={
                "fingerprint_type": fp_type,
                "first_trial_at": horodatage,
                "source_company_id": source_company_id,
                "source_user_id": source_user_id,
            },
        )


def evaluer_eligibilite_essai(
    entreprise: Entreprise,
    abonnement: AbonnementEntreprise | None,
    utilisateur=None,
) -> dict[str, Any]:
    """Vérifie l'unicité de l'essai pour l'entreprise, le NIF et le compte propriétaire."""
    if abonnement is not None and (
        abonnement.trial_start_at is not None
        or abonnement.trial_end_at is not None
        or abonnement.status
        in {
            AbonnementEntreprise.Statut.ESSAI,
            AbonnementEntreprise.Statut.EXPIRE,
            AbonnementEntreprise.Statut.ANNULE,
            AbonnementEntreprise.Statut.SUSPENDU,
        }
        or abonnement.modality == AbonnementEntreprise.Modalite.ESSAI
    ):
        used_at = abonnement.trial_start_at or abonnement.trial_end_at or abonnement.started_at
        return {
            "eligible": False,
            "alreadyUsed": True,
            "reason": "company_used",
            "scope": "company",
            "usedAt": used_at.isoformat() if used_at else None,
            "message": "Cette entreprise a déjà consommé sa période d'essai gratuit unique.",
        }

    if (
        abonnement is not None
        and abonnement.status == AbonnementEntreprise.Statut.ACTIF
        and abonnement.plan_code != "gratuit_limite"
    ):
        return {
            "eligible": False,
            "alreadyUsed": True,
            "reason": "paid_subscription",
            "scope": "company",
            "usedAt": abonnement.started_at.isoformat() if abonnement.started_at else None,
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
        if getattr(utilisateur, "has_used_free_trial", False):
            used_at = getattr(utilisateur, "free_trial_used_at", None)
            return {
                "eligible": False,
                "alreadyUsed": True,
                "reason": "owner_account_used",
                "scope": "account",
                "usedAt": used_at.isoformat() if used_at else None,
                "message": "Votre compte a déjà utilisé sa période d'essai gratuit unique.",
            }

    empreintes = _construire_empreintes_essai(entreprise, utilisateur)
    if empreintes:
        hashes = [h for _, h in empreintes]
        entrees_par_hash = {
            e.fingerprint_hash: e
            for e in RegistreEmpreinteEssai.objects.filter(fingerprint_hash__in=hashes)
        }
        for fp_type, fp_hash in empreintes:
            entree = entrees_par_hash.get(fp_hash)
            if not entree:
                continue
            used_at = entree.first_trial_at
            if fp_type == RegistreEmpreinteEssai.TypeEmpreinte.ENTREPRISE:
                return {
                    "eligible": False,
                    "alreadyUsed": True,
                    "reason": "company_used",
                    "scope": "company",
                    "usedAt": used_at.isoformat() if used_at else None,
                    "message": "Cette entreprise a déjà consommé sa période d'essai gratuit unique.",
                }
            if fp_type == RegistreEmpreinteEssai.TypeEmpreinte.NIF:
                return {
                    "eligible": False,
                    "alreadyUsed": True,
                    "reason": "tax_id_used",
                    "scope": "account",
                    "usedAt": used_at.isoformat() if used_at else None,
                    "message": "Cet identifiant fiscal (NIF) a déjà bénéficié d'un essai gratuit. Souscrivez directement à un forfait payant.",
                }
            return {
                "eligible": False,
                "alreadyUsed": True,
                "reason": "owner_account_used",
                "scope": "account",
                "usedAt": used_at.isoformat() if used_at else None,
                "message": "Votre compte a déjà utilisé sa période d'essai gratuit unique. Il est impossible de relancer un nouvel essai gratuit.",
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


def initialiser_abonnement_gratuit(
    entreprise: Entreprise,
    plan: PlanAbonnement,
    utilisateur=None,
) -> AbonnementEntreprise:
    """Initialise un essai Gratuit limité si l'entreprise et le propriétaire sont éligibles."""
    now = timezone.now()
    eligibilite = evaluer_eligibilite_essai(entreprise, None, utilisateur)
    if eligibilite["eligible"]:
        jours = int(plan.trial_duration_days)
        if jours < 1:
            raise ValueError("La durée d'essai du forfait Gratuit limité doit être d'au moins un jour.")
        statut = AbonnementEntreprise.Statut.ESSAI
        fin_essai = now + timedelta(days=jours)
        debut_essai = now
    else:
        jours = 0
        statut = AbonnementEntreprise.Statut.EXPIRE
        fin_essai = now
        debut_essai = None

    abonnement = AbonnementEntreprise.objects.create(
        entreprise=entreprise,
        plan=plan,
        plan_code=plan.code,
        plan_name_snapshot=plan.name,
        status=statut,
        modality=AbonnementEntreprise.Modalite.GRATUIT,
        billing_cycle=AbonnementEntreprise.Frequence.AUCUN,
        unit_price_cents_snapshot=0,
        currency_snapshot=plan.currency,
        trial_days_snapshot=jours,
        started_at=now,
        trial_start_at=debut_essai,
        trial_end_at=fin_essai,
        current_period_start=now,
        current_period_end=fin_essai,
        next_billing_at=fin_essai,
        auto_renew=False,
    )
    entreprise.membres.filter(role=MembreEntreprise.Role.PROPRIETAIRE).update(
        plan_tier=MembreEntreprise.Formule.GRATUIT_LIMITE
    )
    if statut == AbonnementEntreprise.Statut.ESSAI:
        enregistrer_consommation_essai(entreprise, utilisateur=utilisateur, moment=now)
    return abonnement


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
        cycle = billing_cycle if billing_cycle in {"mensuel", "annuel"} else "mensuel"
        return "pro", "achat", cycle

    if brut_tier == "pro":
        return "pro", "achat", (billing_cycle or "mensuel")

    if brut_tier == "essai_30j":
        return "gratuit_limite", "gratuit", "aucun"

    if not brut_code:
        return "gratuit_limite", "gratuit", "aucun"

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
        jours = int(plan.trial_duration_days)
        if jours < 1:
            raise ValueError("La durée d'essai du forfait Gratuit limité doit être d'au moins un jour.")
        fin_essai = now + timedelta(days=jours)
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
            "trialDays": jours,
            "startDate": now.isoformat(),
            "trialEndDate": fin_essai.isoformat(),
            "endOrRenewalDate": fin_essai.isoformat(),
            "nextBillingDate": fin_essai.isoformat(),
            "requiresPaymentGateway": False,
            "pricingConfigured": True,
        }

    if modality == "gratuit":
        raise ValueError(f"Le forfait payant « {plan.name} » nécessite un essai ou un achat.")

    if modality == "essai" and plan.code == "pro":
        raise ValueError(f"Le forfait « {plan.name} » ne propose pas de période d'essai.")

    if modality == "essai" and not plan.trial_eligible:
        raise ValueError(f"Le forfait « {plan.name} » ne propose pas de période d'essai.")

    if modality == "essai" and plan.trial_duration_days < 1:
        raise ValueError(f"La durée d'essai du forfait « {plan.name} » doit être configurée.")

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
        jours = int(plan.trial_duration_days)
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
    utilisateur=None,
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
            "Choisissez le forfait Gratuit limité ou configurez un tarif."
        )

    est_essai = bool(plan.is_free or devis["modality"] == "essai")
    if est_essai:
        statut = AbonnementEntreprise.Statut.ESSAI
    else:
        statut = AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT

    fin_essai = now + timedelta(days=devis["trialDays"]) if est_essai else None
    abonnement = AbonnementEntreprise.objects.create(
        entreprise=entreprise,
        plan=plan,
        plan_code=plan.code,
        plan_name_snapshot=plan.name,
        status=statut,
        modality="gratuit" if plan.is_free else devis["modality"],
        billing_cycle=devis["billingCycle"],
        unit_price_cents_snapshot=devis["unitPriceCents"],
        currency_snapshot=devis["currency"],
        trial_days_snapshot=devis["trialDays"],
        started_at=now,
        trial_start_at=now if est_essai else None,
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
        action="essai_demarre" if est_essai else "creation",
        new_plan_code=plan.code,
        new_status=statut,
        new_cycle=devis["billingCycle"],
        amount_cents=devis["immediateAmountCents"],
        currency=devis["currency"],
        actor_user_id=actor_user_id,
        actor_name=actor_name,
        reason=(
            f"Démarrage de l'essai gratuit limité {devis['trialDays']} "
            f"jour{'s' if devis['trialDays'] != 1 else ''} ({plan.name})"
            if est_essai
            else f"Souscription {plan.name} ({devis['billingCycle']}) en attente de confirmation de paiement"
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

    if est_essai:
        enregistrer_consommation_essai(entreprise, utilisateur=utilisateur, moment=now)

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
    if abonnement.trial_end_at or abonnement.current_period_end:
        return False
    code = (abonnement.plan_code or "").strip().lower()
    if code == "gratuit_limite" or abonnement.modality == AbonnementEntreprise.Modalite.GRATUIT:
        return True
    if abonnement.status == AbonnementEntreprise.Statut.GRATUIT:
        return True
    plan = getattr(abonnement, "plan", None)
    if plan is not None and bool(getattr(plan, "is_free", False)):
        return True
    return False


def _envoyer_email_echeance_abonnement(
    abonnement: AbonnementEntreprise,
    due_dt,
    est_essai: bool,
    est_expire: bool,
) -> int:
    """Envoie un courriel d'échéance idempotent (une fois par date YYYY-MM-DD) à l'équipe propriétaire."""
    if not due_dt or _est_forfait_gratuit(abonnement):
        return 0
    due_key = due_dt.date().isoformat()
    deja_envoye = HistoriqueAbonnement.objects.filter(
        abonnement=abonnement,
        action="email_echeance_envoye",
        reason__contains=due_key,
    ).exists()
    if deja_envoye:
        return 0

    entreprise = abonnement.entreprise
    membres = entreprise.membres.select_related("utilisateur").filter(
        is_active=True,
        role__in=["Propriétaire", "Administrateur"],
    )
    destinataires = sorted(
        {
            (m.utilisateur.email or "").strip()
            for m in membres
            if getattr(m, "utilisateur", None) and (m.utilisateur.email or "").strip()
        }
    )
    if not destinataires:
        return 0

    nom_plan = abonnement.plan_name_snapshot or abonnement.plan_code or "ClairLivre"
    sujet = (
        f"ClairLivre — Échéance atteinte ({due_key})"
        if est_expire
        else f"ClairLivre — Date d'échéance aujourd'hui ({due_key})"
    )
    ligne = (
        f"L'essai gratuit de « {entreprise.name} » ({nom_plan}) arrive à échéance le {due_key}."
        if est_essai
        else f"L'abonnement « {nom_plan} » de « {entreprise.name} » arrive à échéance le {due_key}."
    )
    app_url = (getattr(settings, "APP_URL", "") or "").strip().rstrip("/")
    lien = f"\nGérer l'abonnement : {app_url}/#/abonnement\n" if app_url else ""
    message = f"Bonjour,\n\n{ligne}\nVos données comptables restent intégralement conservées.\n{lien}"
    expediteur = getattr(settings, "DEFAULT_FROM_EMAIL", "no-reply@clairlivre.local")
    nb = send_mail(sujet, message, expediteur, destinataires, fail_silently=True)
    if nb and nb > 0:
        HistoriqueAbonnement.objects.create(
            entreprise=entreprise,
            abonnement=abonnement,
            action="email_echeance_envoye",
            previous_plan_code=abonnement.plan_code,
            new_plan_code=abonnement.plan_code,
            previous_status=abonnement.status,
            new_status=abonnement.status,
            previous_cycle=abonnement.billing_cycle,
            new_cycle=abonnement.billing_cycle,
            amount_cents=0,
            currency=abonnement.currency_snapshot,
            actor_name="Système ClairLivre",
            reason=f"Courriel d'échéance envoyé pour le {due_key} ({len(destinataires)} destinataire(s))",
        )
    return nb or 0


def envoyer_email_bienvenue_entreprise(
    entreprise: Entreprise,
    destinataire_email: str,
    nom_destinataire: str = "",
) -> int:
    """Envoie un courriel de bienvenue/remerciement à la création d'une entreprise avec rappel d'échéance."""
    email = (destinataire_email or "").strip()
    if not email or "@" not in email:
        return 0
    if HistoriqueAbonnement.objects.filter(
        entreprise=entreprise,
        action="email_bienvenue_envoye",
    ).exists():
        return 0

    abonnement = (
        AbonnementEntreprise.objects.select_related("plan")
        .filter(entreprise=entreprise)
        .first()
    )
    est_gratuit = True if abonnement is None else _est_forfait_gratuit(abonnement)
    est_essai = bool(abonnement and abonnement.status == AbonnementEntreprise.Statut.ESSAI)
    due_dt = None
    if abonnement and not est_gratuit:
        due_dt = (
            abonnement.trial_end_at or abonnement.current_period_end
            if est_essai
            else abonnement.current_period_end or abonnement.trial_end_at
        )
    nom_plan = (
        (abonnement.plan_name_snapshot or abonnement.plan_code)
        if abonnement
        else "Gratuit limité"
    )
    date_echeance = due_dt.date().isoformat() if due_dt else ""
    nom_affiche = (nom_destinataire or email).strip()
    sujet = f"Bienvenue sur ClairLivre — « {entreprise.name} » est prête"
    if est_gratuit or not date_echeance:
        rappel = f"Votre forfait actuel ({nom_plan}) ne comporte aucune date d'échéance."
    elif est_essai:
        rappel = f"Rappel : votre période d'essai ({nom_plan}) arrive à échéance le {date_echeance}."
    else:
        rappel = f"Rappel : la date d'échéance de votre abonnement ({nom_plan}) est fixée au {date_echeance}."

    app_url = (getattr(settings, "APP_URL", "") or "").strip().rstrip("/")
    lien = f"\nAccéder à mon tableau de bord : {app_url}/#/tableau-de-bord\n" if app_url else ""
    message = (
        f"Bonjour {nom_affiche},\n\n"
        f"Merci d'avoir créé « {entreprise.name} » sur ClairLivre. Votre espace comptable ({nom_plan}) est désormais prêt à l'emploi.\n"
        f"{rappel}\n\n"
        f"Vous pouvez consulter ou modifier votre formule à tout moment depuis Forfait & abonnement.\n"
        f"{lien}"
    )
    expediteur = getattr(settings, "DEFAULT_FROM_EMAIL", "no-reply@clairlivre.local")
    nb = send_mail(sujet, message, expediteur, [email], fail_silently=True)
    if nb and nb > 0 and abonnement is not None:
        HistoriqueAbonnement.objects.create(
            entreprise=entreprise,
            abonnement=abonnement,
            action="email_bienvenue_envoye",
            previous_plan_code=abonnement.plan_code,
            new_plan_code=abonnement.plan_code,
            previous_status=abonnement.status,
            new_status=abonnement.status,
            previous_cycle=abonnement.billing_cycle,
            new_cycle=abonnement.billing_cycle,
            amount_cents=0,
            currency=abonnement.currency_snapshot,
            actor_name="Système ClairLivre",
            reason=(
                f"Courriel de bienvenue envoyé à {email} (échéance : {date_echeance})"
                if date_echeance
                else f"Courriel de bienvenue envoyé à {email} (forfait sans échéance)"
            ),
        )
    return nb or 0


def synchroniser_expiration_abonnement(abonnement: AbonnementEntreprise) -> AbonnementEntreprise:
    now = timezone.now()
    if abonnement.status == AbonnementEntreprise.Statut.ESSAI and abonnement.trial_end_at and now >= abonnement.trial_end_at:
        due_dt = abonnement.trial_end_at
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
            reason=(
                f"Période d'essai de {abonnement.trial_days_snapshot} "
                f"jour{'s' if abonnement.trial_days_snapshot != 1 else ''} "
                "expirée à échéance (données conservées)"
            ),
        )
        _envoyer_email_echeance_abonnement(abonnement, due_dt, est_essai=True, est_expire=True)
    elif (
        abonnement.status == AbonnementEntreprise.Statut.ACTIF
        and not _est_forfait_gratuit(abonnement)
        and abonnement.current_period_end
        and now >= abonnement.current_period_end
    ):
        due_dt = abonnement.current_period_end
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
        _envoyer_email_echeance_abonnement(abonnement, due_dt, est_essai=False, est_expire=True)
    elif not _est_forfait_gratuit(abonnement) and abonnement.status in (
        AbonnementEntreprise.Statut.ESSAI,
        AbonnementEntreprise.Statut.ACTIF,
    ):
        due_dt = (
            abonnement.trial_end_at or abonnement.current_period_end
            if abonnement.status == AbonnementEntreprise.Statut.ESSAI
            else abonnement.current_period_end or abonnement.trial_end_at
        )
        if due_dt and now.date() >= due_dt.date():
            _envoyer_email_echeance_abonnement(
                abonnement,
                due_dt,
                est_essai=abonnement.status == AbonnementEntreprise.Statut.ESSAI,
                est_expire=False,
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
    if getattr(entreprise, "is_deleted", False) or getattr(entreprise, "is_suspended", False):
        return True, abonnement
    if abonnement is None:
        return False, None
    abonnement = synchroniser_expiration_abonnement(abonnement)
    if abonnement.status == AbonnementEntreprise.Statut.SUSPENDU:
        return True, abonnement
    if abonnement.status == AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT:
        return True, abonnement
    if _est_forfait_gratuit(abonnement):
        return False, abonnement
    verrouille = abonnement.status in {
        AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT,
        AbonnementEntreprise.Statut.SUSPENDU,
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
        if abonnement.plan_code == "gratuit_limite":
            if abonnement.trial_end_at and abonnement.trial_end_at > now:
                abonnement.status = AbonnementEntreprise.Statut.ESSAI
            else:
                abonnement.status = AbonnementEntreprise.Statut.EXPIRE
        elif _est_forfait_gratuit(abonnement):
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


def assurer_modeles_email_par_defaut() -> list[ModeleEmailPlateforme]:
    """Garantit l'existence des modèles d'e-mails transactionnels configurables."""
    defauts = [
        (
            "bienvenue",
            "Bienvenue sur ClairLivre",
            "Bienvenue sur {{platform_name}} — Dossier {{company_name}}",
            "Bonjour {{owner_name}},\n\nVotre espace {{company_name}} est prêt sur {{platform_name}}.\nForfait initial : {{plan_name}}.\n\nL'équipe {{platform_name}}",
            "{{platform_name}}, {{company_name}}, {{owner_name}}, {{plan_name}}",
        ),
        (
            "rappel_essai",
            "Relance fin d'essai gratuit",
            "Votre essai {{company_name}} expire bientôt — {{platform_name}}",
            "Bonjour {{owner_name}},\n\nLa période d'essai de {{company_name}} ({{plan_name}}) arrive à échéance le {{due_date}}.\nActivez votre abonnement pour éviter toute interruption de service.\n\nL'équipe {{platform_name}}",
            "{{platform_name}}, {{company_name}}, {{owner_name}}, {{plan_name}}, {{due_date}}",
        ),
        (
            "paiement_valide",
            "Confirmation de paiement validé",
            "Paiement validé ({{reference}}) — {{company_name}}",
            "Bonjour {{owner_name}},\n\nVotre paiement {{reference}} de {{amount}} pour {{company_name}} ({{plan_name}} · {{cycle}}) a été validé.\nNouvelle échéance : {{due_date}}.\n\nMerci pour votre confiance,\n{{platform_name}}",
            "{{platform_name}}, {{company_name}}, {{owner_name}}, {{reference}}, {{amount}}, {{plan_name}}, {{cycle}}, {{due_date}}",
        ),
        (
            "paiement_refuse",
            "Notification de paiement refusé",
            "Paiement refusé ({{reference}}) — {{company_name}}",
            "Bonjour {{owner_name}},\n\nVotre justificatif de paiement {{reference}} ({{amount}}) pour {{company_name}} n'a pas pu être validé.\nMotif : {{reason}}\n\nVous pouvez soumettre une nouvelle preuve depuis Paramètres -> Abonnement.\n{{platform_name}}",
            "{{platform_name}}, {{company_name}}, {{owner_name}}, {{reference}}, {{amount}}, {{reason}}",
        ),
        (
            "paiement_rembourse",
            "Confirmation de remboursement",
            "Remboursement effectué ({{reference}}) — {{company_name}}",
            "Bonjour {{owner_name}},\n\nLe paiement {{reference}} ({{amount}}) pour {{company_name}} a été remboursé.\nMotif : {{reason}}\n\nStatut de l'abonnement : {{status}}.\n{{platform_name}}",
            "{{platform_name}}, {{company_name}}, {{owner_name}}, {{reference}}, {{amount}}, {{reason}}, {{status}}",
        ),
        (
            "invitation",
            "Invitation propriétaire / membre",
            "Invitation à rejoindre {{company_name}} sur {{platform_name}}",
            "Bonjour {{recipient_name}},\n\nVous avez été invité(e) en tant que {{role}} sur le dossier {{company_name}}.\nCode d'invitation : {{invite_code}}\n\nL'équipe {{platform_name}}",
            "{{platform_name}}, {{company_name}}, {{recipient_name}}, {{role}}, {{invite_code}}",
        ),
    ]
    for key, name, subject, body_text, variables_help in defauts:
        ModeleEmailPlateforme.objects.get_or_create(
            key=key,
            defaults={
                "name": name,
                "subject": subject,
                "body_text": body_text,
                "variables_help": variables_help,
            },
        )
    return list(ModeleEmailPlateforme.objects.all().order_by("key"))


def notifier_proprietaires_entreprise(
    *,
    entreprise: Entreprise,
    template_key: str,
    variables: dict[str, Any] | None = None,
) -> int:
    """Envoie un e-mail transactionnel aux propriétaires actifs d'une entreprise sans bloquer la transaction."""
    assurer_modeles_email_par_defaut()
    cfg, _ = PlateformeConfig.objects.get_or_create(id=1)
    modele = ModeleEmailPlateforme.objects.filter(key=template_key).first()
    proprios = list(
        entreprise.membres.select_related("utilisateur")
        .filter(role="Propriétaire", is_active=True)
        .order_by("joined_at")
    )
    destinataires = [
        (m.utilisateur.email, m.utilisateur.full_name or m.utilisateur.email)
        for m in proprios
        if m.utilisateur and m.utilisateur.email
    ]
    if not destinataires and entreprise.email:
        destinataires = [(entreprise.email, entreprise.name)]
    if not destinataires or not modele:
        return 0

    expediteur = (
        getattr(cfg, "sender_email", "")
        or getattr(settings, "DEFAULT_FROM_EMAIL", "")
        or "noreply@clairlivre.com"
    )
    ctx_base = {
        "platform_name": cfg.platform_name or "ClairLivre",
        "company_name": entreprise.name,
        **(variables or {}),
    }
    envoyes = 0
    for email_dest, nom_dest in destinataires:
        ctx = {**ctx_base, "owner_name": nom_dest}
        sujet = modele.subject
        corps = modele.body_text
        for k, v in ctx.items():
            sujet = sujet.replace(f"{{{{{k}}}}}", str(v or ""))
            corps = corps.replace(f"{{{{{k}}}}}", str(v or ""))
        try:
            envoyes += int(
                send_mail(
                    subject=sujet,
                    message=corps,
                    from_email=expediteur,
                    recipient_list=[email_dest],
                    fail_silently=True,
                )
                or 0
            )
        except Exception:
            pass
    return envoyes


@transaction.atomic
def appliquer_transition_paiement(
    *,
    paiement: PaiementAbonnement,
    nouveau_statut: str,
    provider_transaction_id: str = "",
    reason: str = "",
    actor_name: str = "Passerelle paiement",
    actor_user_id: str = "",
    actor_email: str = "",
    actor_role: str = "Superutilisateur plateforme",
    ip_address: str = "",
    cancel_subscription: bool = True,
) -> tuple[PaiementAbonnement, bool]:
    """Applique REUSSI / ECHOUE / REMBOURSE de manière idempotente, cohérente et atomique."""
    paiement = (
        PaiementAbonnement.objects.select_for_update()
        .select_related("entreprise", "abonnement")
        .get(id=paiement.id)
    )

    if paiement.status == nouveau_statut:
        return paiement, True
    if paiement.status in {PaiementAbonnement.Statut.ECHOUE, PaiementAbonnement.Statut.REMBOURSE}:
        return paiement, True
    if paiement.status == PaiementAbonnement.Statut.REUSSI and nouveau_statut != PaiementAbonnement.Statut.REMBOURSE:
        return paiement, True
    if nouveau_statut == PaiementAbonnement.Statut.REMBOURSE and paiement.status != PaiementAbonnement.Statut.REUSSI:
        raise ValueError("Seul un paiement déjà validé (REUSSI) peut être remboursé.")

    now = timezone.now()
    abonnement = (
        AbonnementEntreprise.objects.select_for_update()
        .select_related("entreprise", "plan")
        .get(id=paiement.abonnement_id)
    )
    plan_cible = PlanAbonnement.objects.filter(code=paiement.plan_code).first() or abonnement.plan

    if nouveau_statut == PaiementAbonnement.Statut.REUSSI:
        paiement.status = PaiementAbonnement.Statut.REUSSI
        paiement.paid_at = now
        paiement.failure_reason = ""
        if actor_user_id:
            paiement.reviewed_by_id = str(actor_user_id)
            paiement.reviewed_by_name = actor_name
            paiement.reviewed_at = now
        if provider_transaction_id:
            paiement.provider_transaction_id = provider_transaction_id
        paiement.save(
            update_fields=[
                "status",
                "paid_at",
                "failure_reason",
                "provider_transaction_id",
                "reviewed_by_id",
                "reviewed_by_name",
                "reviewed_at",
                "updated_at",
            ]
        )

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
            actor_user_id=str(actor_user_id or ""),
            actor_name=actor_name,
            reason=f"Paiement {paiement.transaction_reference} confirmé ({paiement.billing_cycle})",
        )
        JournalAudit.enregistrer_scelle(
            entreprise=abonnement.entreprise,
            user_id=str(actor_user_id or paiement.initiated_by_id or "system"),
            user_name=actor_name,
            user_role=actor_role if actor_user_id else "Système",
            action=JournalAudit.Action.VALIDATION,
            entity_type="Paiement abonnement",
            entity_id=str(paiement.id),
            entity_label=paiement.transaction_reference,
            after_summary=f"Abonnement {plan_cible.name} activé ({paiement.billing_cycle})",
        )
        if actor_user_id:
            AuditPlateforme.objects.create(
                actor_user_id=str(actor_user_id),
                actor_email=actor_email,
                actor_name=actor_name,
                actor_role=actor_role,
                action="paiement_valide",
                target_type="PaiementAbonnement",
                target_id=str(paiement.id),
                target_label=paiement.transaction_reference,
                company_id=str(abonnement.entreprise_id),
                company_name=abonnement.entreprise.name,
                reason=(reason or "").strip() or f"Validation paiement {paiement.transaction_reference}",
                ip_address=ip_address,
            )
        notifier_proprietaires_entreprise(
            entreprise=abonnement.entreprise,
            template_key="paiement_valide",
            variables={
                "reference": paiement.transaction_reference,
                "amount": f"{paiement.amount_cents / 100:.2f} {paiement.currency}",
                "plan_name": plan_cible.name,
                "cycle": paiement.billing_cycle,
                "due_date": fin_periode.strftime("%d/%m/%Y"),
            },
        )
        return paiement, False

    if nouveau_statut == PaiementAbonnement.Statut.ECHOUE:
        prev_status = abonnement.status
        paiement.status = PaiementAbonnement.Statut.ECHOUE
        paiement.failure_reason = (reason or "").strip()[:300] or "Paiement refusé ou annulé"
        if actor_user_id:
            paiement.reviewed_by_id = str(actor_user_id)
            paiement.reviewed_by_name = actor_name
            paiement.reviewed_at = now
        if provider_transaction_id:
            paiement.provider_transaction_id = provider_transaction_id
        paiement.save(
            update_fields=[
                "status",
                "failure_reason",
                "provider_transaction_id",
                "reviewed_by_id",
                "reviewed_by_name",
                "reviewed_at",
                "updated_at",
            ]
        )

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
            actor_user_id=str(actor_user_id or ""),
            actor_name=actor_name,
            reason=paiement.failure_reason,
        )
        if actor_user_id:
            AuditPlateforme.objects.create(
                actor_user_id=str(actor_user_id),
                actor_email=actor_email,
                actor_name=actor_name,
                actor_role=actor_role,
                action="paiement_refuse",
                target_type="PaiementAbonnement",
                target_id=str(paiement.id),
                target_label=paiement.transaction_reference,
                company_id=str(abonnement.entreprise_id),
                company_name=abonnement.entreprise.name,
                reason=paiement.failure_reason,
                ip_address=ip_address,
            )
            notifier_proprietaires_entreprise(
                entreprise=abonnement.entreprise,
                template_key="paiement_refuse",
                variables={
                    "reference": paiement.transaction_reference,
                    "amount": f"{paiement.amount_cents / 100:.2f} {paiement.currency}",
                    "reason": paiement.failure_reason,
                },
            )
        return paiement, False

    if nouveau_statut == PaiementAbonnement.Statut.REMBOURSE:
        prev_status = abonnement.status
        motif_remb = (reason or "").strip()[:300] or f"Remboursé ({paiement.transaction_reference})"
        paiement.status = PaiementAbonnement.Statut.REMBOURSE
        paiement.failure_reason = motif_remb
        paiement.refund_reason = motif_remb
        paiement.refunded_at = now
        if actor_user_id:
            paiement.refunded_by_id = str(actor_user_id)
            paiement.refunded_by_name = actor_name
        if provider_transaction_id:
            paiement.provider_transaction_id = provider_transaction_id
        paiement.save(
            update_fields=[
                "status",
                "failure_reason",
                "refund_reason",
                "refunded_at",
                "refunded_by_id",
                "refunded_by_name",
                "provider_transaction_id",
                "updated_at",
            ]
        )

        # Règle de cohérence stricte : un paiement remboursé ne doit pas laisser l'abonnement Actif
        # sauf s'il existe un autre paiement REUSSI non remboursé pour l'abonnement et une période future.
        autre_paiement_valide = (
            abonnement.paiements.exclude(id=paiement.id)
            .filter(status=PaiementAbonnement.Statut.REUSSI)
            .exists()
        )
        doit_annuler = bool(cancel_subscription) or not autre_paiement_valide
        if doit_annuler:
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
            action="annulation_remboursement" if doit_annuler else "remboursement",
            previous_plan_code=abonnement.plan_code,
            new_plan_code=abonnement.plan_code,
            previous_status=prev_status,
            new_status=abonnement.status,
            previous_cycle=abonnement.billing_cycle,
            new_cycle=abonnement.billing_cycle,
            amount_cents=paiement.amount_cents,
            currency=paiement.currency,
            actor_user_id=str(actor_user_id or ""),
            actor_name=actor_name,
            reason=motif_remb,
        )
        JournalAudit.enregistrer_scelle(
            entreprise=abonnement.entreprise,
            user_id=str(actor_user_id or paiement.initiated_by_id or "admin"),
            user_name=actor_name,
            user_role=actor_role,
            action=JournalAudit.Action.MODIFICATION,
            entity_type="Paiement abonnement",
            entity_id=str(paiement.id),
            entity_label=paiement.transaction_reference,
            after_summary=(
                f"Paiement remboursé ({motif_remb})"
                + (" · abonnement annulé" if doit_annuler else " · autre paiement actif conservé")
            ),
        )
        if actor_user_id:
            AuditPlateforme.objects.create(
                actor_user_id=str(actor_user_id),
                actor_email=actor_email,
                actor_name=actor_name,
                actor_role=actor_role,
                action="paiement_rembourse",
                target_type="PaiementAbonnement",
                target_id=str(paiement.id),
                target_label=paiement.transaction_reference,
                company_id=str(abonnement.entreprise_id),
                company_name=abonnement.entreprise.name,
                reason=motif_remb,
                ip_address=ip_address,
            )
        notifier_proprietaires_entreprise(
            entreprise=abonnement.entreprise,
            template_key="paiement_rembourse",
            variables={
                "reference": paiement.transaction_reference,
                "amount": f"{paiement.amount_cents / 100:.2f} {paiement.currency}",
                "reason": motif_remb,
                "status": abonnement.status,
            },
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
                "Votre période d'essai gratuite arrive à échéance aujourd'hui. Souscrivez pour conserver vos fonctionnalités Pro."
                if jours == 0
                else f"Votre essai gratuit expire dans {jours} jour{'s' if jours > 1 else ''}. Choisissez une fréquence de facturation pour éviter toute interruption."
            ),
        }
    return {"isWarning": False, "daysRemaining": jours, "message": None}


@transaction.atomic
def preparer_session_passerelle_paiement(
    *,
    entreprise: Entreprise,
    paiement: PaiementAbonnement,
    method_code: str,
    customer_email: str,
    adapter_override=None,
) -> tuple[PaiementAbonnement, SessionPaiementPasserelle]:
    """Crée ou réinitialise une session Stripe Payment Element ou PayPal Orders v2 pour un paiement en attente."""
    paiement = (
        PaiementAbonnement.objects.select_for_update()
        .select_related("entreprise", "abonnement")
        .get(id=paiement.id)
    )
    if paiement.entreprise_id != entreprise.id:
        raise PermissionError("Accès refusé à cette transaction.")
    if paiement.status in {
        PaiementAbonnement.Statut.REUSSI,
        PaiementAbonnement.Statut.ECHOUE,
        PaiementAbonnement.Statut.REMBOURSE,
    }:
        raise ValueError("Cette transaction est déjà finalisée et ne peut plus être modifiée.")

    code_norm = (method_code or "").strip().lower()
    moyen = obtenir_moyen_paiement(code_norm)
    if not moyen or moyen.get("flowType") not in {"stripe_element", "paypal_checkout"}:
        raise ValueError("Moyen de paiement en ligne non reconnu (utilisez carte_en_ligne ou paypal).")

    devise = valider_devise_en_ligne_supportee(paiement.currency)
    passerelle = adapter_override or obtenir_passerelle_pour_moyen(code_norm)
    session_gw = passerelle.creer_session_paiement(
        transaction_reference=paiement.transaction_reference,
        amount_cents=paiement.amount_cents,
        currency=devise,
        plan_name=paiement.plan_name_snapshot,
        billing_cycle=paiement.billing_cycle,
        customer_email=customer_email,
        company_name=entreprise.name,
        company_id=str(entreprise.id),
        plan_code=paiement.plan_code,
        idempotency_key=f"cl_{code_norm}_{paiement.id}",
    )

    if session_gw.configured and session_gw.ok:
        paiement.payment_method = code_norm
        paiement.gateway_code = session_gw.gateway_code
        paiement.provider_transaction_id = (
            session_gw.provider_transaction_id or paiement.provider_transaction_id or ""
        )[:120]
        if session_gw.checkout_url:
            paiement.checkout_url = session_gw.checkout_url
        paiement.exchange_rate_applied = Decimal("1.00")
        paiement.converted_amount_cents = paiement.amount_cents
        paiement.converted_currency = devise
        paiement.save(
            update_fields=[
                "payment_method",
                "gateway_code",
                "provider_transaction_id",
                "checkout_url",
                "exchange_rate_applied",
                "converted_amount_cents",
                "converted_currency",
                "updated_at",
            ]
        )

    return paiement, session_gw


@transaction.atomic
def capturer_commande_paypal_abonnement(
    *,
    entreprise: Entreprise,
    paiement: PaiementAbonnement,
    order_id: str,
    actor_name: str = "PayPal Checkout",
    adapter_override: PayPalOrdersAdapter | None = None,
) -> tuple[PaiementAbonnement, bool]:
    """Capture côté serveur une commande PayPal approuvée puis valide la transaction de façon atomique."""
    paiement = (
        PaiementAbonnement.objects.select_for_update()
        .select_related("entreprise", "abonnement")
        .get(id=paiement.id)
    )
    if paiement.entreprise_id != entreprise.id:
        raise PermissionError("Accès refusé à cette transaction.")
    if paiement.status == PaiementAbonnement.Statut.REUSSI:
        return paiement, True
    if paiement.status in {PaiementAbonnement.Statut.ECHOUE, PaiementAbonnement.Statut.REMBOURSE}:
        raise ValueError("Cette transaction est déjà finalisée et ne peut plus être capturée.")

    order_norm = (order_id or "").strip()
    if not order_norm:
        raise ValueError("Identifiant de commande PayPal requis.")
    if (
        paiement.provider_transaction_id
        and paiement.payment_method == "paypal"
        and paiement.provider_transaction_id != order_norm
    ):
        raise ValueError("La commande PayPal ne correspond pas à la session initialisée pour cette transaction.")

    valider_devise_en_ligne_supportee(paiement.currency)
    passerelle = adapter_override or PayPalOrdersAdapter()
    if not passerelle.est_configuree:
        raise RuntimeError("La passerelle PayPal n'est pas configurée sur ce serveur.")

    capture = passerelle.capturer_commande(order_norm)
    if capture.get("company_id") and str(capture["company_id"]) != str(entreprise.id):
        raise ValueError("Identifiant d'entreprise PayPal incohérent avec la transaction.")
    if capture.get("transaction_reference") and capture["transaction_reference"] != paiement.transaction_reference:
        raise ValueError("Référence de transaction PayPal incohérente.")
    if capture.get("amount_cents") is None or int(capture["amount_cents"]) != int(paiement.amount_cents):
        raise ValueError("Montant capturé PayPal incohérent avec la transaction.")
    if not capture.get("currency") or str(capture["currency"]).upper() != paiement.currency.upper():
        raise ValueError("Devise capturée PayPal incohérente avec la transaction.")

    paiement.payment_method = "paypal"
    paiement.gateway_code = "paypal"
    paiement.payment_sub_brand = "paypal"
    paiement.wallet_type = "paypal"
    paiement.exchange_rate_applied = Decimal("1.00")
    paiement.converted_amount_cents = paiement.amount_cents
    paiement.converted_currency = paiement.currency
    paiement.save(
        update_fields=[
            "payment_method",
            "gateway_code",
            "payment_sub_brand",
            "wallet_type",
            "exchange_rate_applied",
            "converted_amount_cents",
            "converted_currency",
            "updated_at",
        ]
    )

    if capture.get("status") != "COMPLETED":
        raise ValueError(f"Capture PayPal non finalisée (statut : {capture.get('status') or 'INCONNU'}).")

    return appliquer_transition_paiement(
        paiement=paiement,
        nouveau_statut=PaiementAbonnement.Statut.REUSSI,
        provider_transaction_id=str(capture.get("capture_id") or order_norm)[:120],
        actor_name=actor_name,
    )


@transaction.atomic
def traiter_evenement_webhook_normalise(
    *,
    evenement: EvenementWebhookNormalise,
    raw_body: bytes = b"",
) -> dict[str, Any]:
    """Traite de manière idempotente et atomique un événement webhook Stripe/PayPal vérifié."""
    if evenement.target_type == "donation" or (
        evenement.transaction_reference or ""
    ).startswith("DON-"):
        from .services_dons import traiter_webhook_don

        return traiter_webhook_don(evenement=evenement, raw_body=raw_body)

    payload_sha256 = hashlib.sha256(raw_body or b"").hexdigest()

    deja = (
        EvenementWebhookPaiement.objects.select_for_update()
        .filter(provider=evenement.provider, event_id=evenement.event_id)
        .first()
    )
    if deja:
        paiement_existant = (
            PaiementAbonnement.objects.select_related("entreprise", "abonnement")
            .filter(transaction_reference=deja.transaction_reference)
            .first()
            if deja.transaction_reference
            else None
        )
        return {
            "duplicate": True,
            "ignored": deja.status == EvenementWebhookPaiement.StatutTraitement.IGNORE,
            "idempotent": True,
            "payment": paiement_existant,
        }

    if evenement.target_status is None:
        try:
            with transaction.atomic():
                EvenementWebhookPaiement.objects.create(
                    provider=evenement.provider,
                    event_id=evenement.event_id,
                    event_type=evenement.event_type,
                    transaction_reference=evenement.transaction_reference[:80],
                    payload_sha256=payload_sha256,
                    status=EvenementWebhookPaiement.StatutTraitement.IGNORE,
                )
        except IntegrityError:
            return {"duplicate": True, "ignored": True, "idempotent": True, "payment": None}
        return {"duplicate": False, "ignored": True, "idempotent": True, "payment": None}

    paiement = None
    if evenement.transaction_reference:
        paiement = (
            PaiementAbonnement.objects.select_for_update()
            .select_related("entreprise", "abonnement")
            .filter(transaction_reference=evenement.transaction_reference)
            .first()
        )
    if not paiement and evenement.provider_transaction_id:
        paiement = (
            PaiementAbonnement.objects.select_for_update()
            .select_related("entreprise", "abonnement")
            .filter(provider_transaction_id=evenement.provider_transaction_id)
            .first()
        )
    if not paiement:
        raise LookupError("Transaction introuvable.")

    # Vérifications strictes obligatoires : company_id + amount_cents + currency supportée
    if not evenement.company_id or str(evenement.company_id).strip() != str(paiement.entreprise_id):
        raise ValueError("Identifiant d'entreprise (company_id) webhook incohérent avec la transaction.")

    if evenement.amount_cents is None or int(evenement.amount_cents) != int(paiement.amount_cents):
        raise ValueError("Montant webhook incohérent avec la transaction.")

    devise_evt = valider_devise_en_ligne_supportee(evenement.currency)
    if devise_evt != paiement.currency.upper():
        raise ValueError("Devise webhook incohérente avec la transaction.")

    champs_maj: list[str] = []
    if not paiement.payment_method:
        paiement.payment_method = "carte_en_ligne" if evenement.provider == "stripe" else evenement.provider
        champs_maj.append("payment_method")
    if paiement.gateway_code in {"", "non_configuree"}:
        paiement.gateway_code = evenement.provider
        champs_maj.append("gateway_code")
    if paiement.converted_amount_cents is None:
        paiement.exchange_rate_applied = Decimal("1.00")
        paiement.converted_amount_cents = paiement.amount_cents
        paiement.converted_currency = paiement.currency
        champs_maj.extend(["exchange_rate_applied", "converted_amount_cents", "converted_currency"])
    if evenement.payment_sub_brand and not paiement.payment_sub_brand:
        paiement.payment_sub_brand = evenement.payment_sub_brand[:32]
        champs_maj.append("payment_sub_brand")
    if evenement.payment_last4 and not paiement.payment_last4:
        paiement.payment_last4 = evenement.payment_last4[:8]
        champs_maj.append("payment_last4")
    if evenement.wallet_type and not paiement.wallet_type:
        paiement.wallet_type = evenement.wallet_type[:32]
        champs_maj.append("wallet_type")
    if champs_maj:
        paiement.save(update_fields=[*champs_maj, "updated_at"])

    if evenement.target_status == PaiementAbonnement.Statut.EN_ATTENTE:
        idempotent = paiement.status != PaiementAbonnement.Statut.EN_ATTENTE
        if not idempotent:
            paiement.failure_reason = evenement.reason[:300]
            if evenement.provider_transaction_id:
                paiement.provider_transaction_id = evenement.provider_transaction_id[:120]
            paiement.save(
                update_fields=[
                    "failure_reason",
                    "provider_transaction_id",
                    "updated_at",
                ]
            )
        paiement_maj = paiement
    else:
        paiement_maj, idempotent = appliquer_transition_paiement(
            paiement=paiement,
            nouveau_statut=evenement.target_status,
            provider_transaction_id=evenement.provider_transaction_id[:120],
            reason=evenement.reason[:300],
            actor_name=f"Webhook {evenement.provider.capitalize()}",
        )

    try:
        with transaction.atomic():
            EvenementWebhookPaiement.objects.create(
                provider=evenement.provider,
                event_id=evenement.event_id,
                event_type=evenement.event_type,
                transaction_reference=paiement_maj.transaction_reference,
                entreprise=paiement_maj.entreprise,
                payload_sha256=payload_sha256,
                status=EvenementWebhookPaiement.StatutTraitement.TRAITE,
            )
    except IntegrityError:
        return {
            "duplicate": True,
            "ignored": False,
            "idempotent": True,
            "payment": paiement_maj,
        }

    return {
        "duplicate": False,
        "ignored": False,
        "idempotent": idempotent,
        "payment": paiement_maj,
    }
