// ============================================================================
// MOTEUR MÉTIER DES FORFAITS, ESSAIS, FRÉQUENCES & ABONNEMENTS — CLAIRLIVRE
// Aucun tarif fictif ou remise inventée : les prix payants proviennent de la
// configuration administrateur (base / environnement).
// ============================================================================

import { obtenirDictionnaire, traduire } from '../traductions';
import type {
  AbonnementEntreprise,
  AlerteEcheanceAbonnement,
  CodeDevise,
  DevisSouscription,
  DossierEntreprise,
  EligibiliteEssai,
  FrequenceFacturation,
  HistoriqueAbonnement,
  ModaliteSouscription,
  PaiementAbonnement,
  PlanAbonnement,
} from '../types/comptabilite';
import { formaterMontant } from '../utilitaires/monnaie';

export const JOURS_ALERTE_PRE_EXPIRATION = 5;

function lirePrixEnvCentimes(nom: string, defaut = 0): number {
  if (typeof process !== 'undefined' && process.env && process.env[nom]) {
    const val = Number(process.env[nom]);
    if (Number.isFinite(val) && val >= 0) {
      return Math.round(val);
    }
  }
  return defaut;
}

export function construirePlansAbonnementParDefaut(
  nowIso = new Date().toISOString(),
  defaultCurrency: CodeDevise = 'USD'
): PlanAbonnement[] {
  const proMensuel = lirePrixEnvCentimes('CLAIRLIVRE_PRO_MONTHLY_PRICE_CENTS', 0);
  const proAnnuel = lirePrixEnvCentimes('CLAIRLIVRE_PRO_ANNUAL_PRICE_CENTS', 0);
  const envDevise =
    typeof process !== 'undefined' && process.env?.CLAIRLIVRE_SUBSCRIPTION_CURRENCY
      ? process.env.CLAIRLIVRE_SUBSCRIPTION_CURRENCY.trim().toUpperCase()
      : defaultCurrency;

  return [
    {
      code: 'gratuit_limite',
      name: 'Gratuit limité',
      description: 'Démarrage comptable essentiel en partie double pour un utilisateur unique.',
      tagline: 'Essai gratuit 30 jours aux fonctionnalités réduites',
      currency: envDevise,
      monthlyPriceCents: 0,
      annualPriceCents: 0,
      allowsMonthly: false,
      allowsAnnual: false,
      trialEligible: true,
      trialDurationDays: 30,
      isFree: true,
      isActive: true,
      displayOrder: 1,
      features: [
        'Comptabilité en partie double (plan comptable, écritures, grand livre)',
        'Ventes, clients et dépenses fournisseurs de base',
        'Rapports essentiels (bilan et compte de résultat)',
        '1 utilisateur actif sur le dossier',
      ],
      limits: {
        maxUsers: 1,
        maxCompanies: 1,
        multiCurrency: false,
        payroll: false,
        projects: false,
        automation: false,
        externalAccountant: false,
        bankReconciliation: false,
        inventoryAdvanced: false,
      },
      updatedAt: nowIso,
    },
    {
      code: 'pro',
      name: 'Formule Pro PME',
      description:
        'Gestion comptable complète : multi-devises, rapprochement bancaire, paie, projets, stocks avancés et portail comptable.',
      tagline: 'Multi-devises, paie, projets, stocks & collaboration équipe',
      currency: envDevise,
      monthlyPriceCents: proMensuel,
      annualPriceCents: proAnnuel,
      allowsMonthly: true,
      allowsAnnual: true,
      trialEligible: false,
      trialDurationDays: 0,
      isFree: false,
      isActive: true,
      displayOrder: 2,
      features: [
        'Tout le forfait Gratuit limité',
        'Multi-devises ISO (USD, EUR, CAD, HTG, XOF...) et réévaluation',
        'Rapprochement bancaire, règles et chèques',
        'Stocks avancés (CMUP/FIFO), bons de commande et réceptions',
        'Paie mensuelle, employés et notes de frais',
        'Temps, projets facturables, budgets et immobilisations',
        'Équipe multi-utilisateurs (9 rôles RBAC) et comptable externe',
      ],
      limits: {
        maxUsers: null,
        maxCompanies: null,
        multiCurrency: true,
        payroll: true,
        projects: true,
        automation: true,
        externalAccountant: true,
        bankReconciliation: true,
        inventoryAdvanced: true,
      },
      updatedAt: nowIso,
    },
  ];
}

export function normaliserPlanSelonReglesMetier(plan: PlanAbonnement): PlanAbonnement {
  if (plan.code === 'gratuit_limite') {
    return {
      ...plan,
      isFree: true,
      trialEligible: true,
      trialDurationDays: Math.max(1, plan.trialDurationDays || 30),
    };
  }
  if (plan.code === 'pro') {
    return {
      ...plan,
      isFree: false,
      trialEligible: false,
      trialDurationDays: 0,
    };
  }
  return plan;
}

export function obtenirCataloguePlans(plans?: PlanAbonnement[]): PlanAbonnement[] {
  const base = plans && plans.length > 0 ? plans : construirePlansAbonnementParDefaut();
  return [...base]
    .map(normaliserPlanSelonReglesMetier)
    .sort((a, b) => a.displayOrder - b.displayOrder);
}

export function trouverPlanParCode(
  plans: PlanAbonnement[] | undefined,
  codeOuLegacy?: string
): PlanAbonnement | undefined {
  const catalogue = obtenirCataloguePlans(plans);
  const norm = String(codeOuLegacy || '').trim().toLowerCase();
  if (norm === 'essai_30j') {
    return catalogue.find((p) => p.code === 'gratuit_limite') || catalogue[0];
  }
  return catalogue.find((p) => p.code.toLowerCase() === norm);
}

export function ajouterJoursIso(isoDate: string, jours: number): string {
  const d = new Date(isoDate);
  d.setUTCDate(d.getUTCDate() + jours);
  return d.toISOString();
}

export function ajouterMoisIso(isoDate: string, mois: number): string {
  const d = new Date(isoDate);
  d.setUTCMonth(d.getUTCMonth() + mois);
  return d.toISOString();
}

export function resoudreChoixDepuisLegacy(parametres: {
  planCode?: string;
  planTier?: string;
  modality?: ModaliteSouscription;
  billingCycle?: FrequenceFacturation;
}): {
  planCode: string;
  modality: ModaliteSouscription;
  billingCycle: FrequenceFacturation;
} {
  const brutTier = String(parametres.planTier || '').trim().toLowerCase();
  const brutCode = String(parametres.planCode || '').trim().toLowerCase();

  if (brutCode === 'gratuit_limite' || (!brutCode && brutTier === 'gratuit_limite')) {
    return { planCode: 'gratuit_limite', modality: 'gratuit', billingCycle: 'aucun' };
  }

  if (brutCode === 'pro') {
    const cycle: FrequenceFacturation =
      parametres.billingCycle === 'annuel' || parametres.billingCycle === 'mensuel'
        ? parametres.billingCycle
        : 'mensuel';
    return { planCode: 'pro', modality: 'achat', billingCycle: cycle };
  }

  if (brutTier === 'pro') {
    return {
      planCode: 'pro',
      modality: 'achat',
      billingCycle: parametres.billingCycle || 'mensuel',
    };
  }

  if (brutTier === 'essai_30j') {
    return {
      planCode: 'gratuit_limite',
      modality: 'gratuit',
      billingCycle: 'aucun',
    };
  }

  if (!brutCode) {
    return { planCode: 'gratuit_limite', modality: 'gratuit', billingCycle: 'aucun' };
  }

  return {
    planCode: brutCode,
    modality: parametres.modality || 'achat',
    billingCycle: parametres.billingCycle || 'mensuel',
  };
}

export function calculerDevisSouscription(parametres: {
  plan: PlanAbonnement;
  modality: ModaliteSouscription;
  billingCycle: FrequenceFacturation;
  nowIso?: string;
}): { ok: true; devis: DevisSouscription } | { ok: false; error: string } {
  const { plan, modality, billingCycle } = parametres;
  const nowIso = parametres.nowIso || new Date().toISOString();

  if (!plan.isActive) {
    return { ok: false, error: traduire('serviceAbonnement.planIndisponible', { nom: plan.name }) };
  }

  if (plan.isFree) {
    const trialDays = Math.max(1, plan.trialDurationDays || 30);
    const trialEndDate = ajouterJoursIso(nowIso, trialDays);
    return {
      ok: true,
      devis: {
        planCode: plan.code,
        planName: plan.name,
        isFree: true,
        modality: 'gratuit',
        billingCycle: 'aucun',
        currency: plan.currency,
        unitPriceCents: 0,
        immediateAmountCents: 0,
        annualSavingsCents: 0,
        annualSavingsPercent: null,
        trialDays,
        startDate: nowIso,
        trialEndDate,
        endOrRenewalDate: trialEndDate,
        nextBillingDate: trialEndDate,
        requiresPaymentGateway: false,
        pricingConfigured: true,
      },
    };
  }

  if (modality === 'gratuit') {
    return { ok: false, error: traduire('serviceAbonnement.planPayantReq', { nom: plan.name }) };
  }

  if (modality === 'essai' && !plan.trialEligible) {
    return { ok: false, error: traduire('serviceAbonnement.planSansEssai', { nom: plan.name }) };
  }

  const cycleResolu: FrequenceFacturation =
    billingCycle === 'annuel' && plan.allowsAnnual
      ? 'annuel'
      : billingCycle === 'mensuel' && plan.allowsMonthly
        ? 'mensuel'
        : plan.allowsMonthly
          ? 'mensuel'
          : plan.allowsAnnual
            ? 'annuel'
            : 'aucun';

  if (cycleResolu === 'aucun') {
    return { ok: false, error: traduire('serviceAbonnement.aucuneFrequence', { nom: plan.name }) };
  }
  if (billingCycle === 'mensuel' && !plan.allowsMonthly) {
    return { ok: false, error: traduire('serviceAbonnement.mensuelleDesactivee', { nom: plan.name }) };
  }
  if (billingCycle === 'annuel' && !plan.allowsAnnual) {
    return { ok: false, error: traduire('serviceAbonnement.annuelleDesactivee', { nom: plan.name }) };
  }

  const unitPriceCents =
    cycleResolu === 'annuel' ? Math.max(0, plan.annualPriceCents) : Math.max(0, plan.monthlyPriceCents);
  const pricingConfigured = unitPriceCents > 0;

  // Calcul réel et transparent des économies annuelles : uniquement si les deux tarifs sont > 0 et annual < monthly * 12
  let annualSavingsCents = 0;
  let annualSavingsPercent: number | null = null;
  if (
    plan.allowsMonthly &&
    plan.allowsAnnual &&
    plan.monthlyPriceCents > 0 &&
    plan.annualPriceCents > 0 &&
    plan.annualPriceCents < plan.monthlyPriceCents * 12
  ) {
    const cout12Mois = plan.monthlyPriceCents * 12;
    annualSavingsCents = cout12Mois - plan.annualPriceCents;
    annualSavingsPercent = Math.round((annualSavingsCents / cout12Mois) * 100);
  }

  if (modality === 'essai') {
    const trialDays = Math.max(1, plan.trialDurationDays || 30);
    const trialEndDate = ajouterJoursIso(nowIso, trialDays);
    return {
      ok: true,
      devis: {
        planCode: plan.code,
        planName: plan.name,
        isFree: false,
        modality: 'essai',
        billingCycle: cycleResolu,
        currency: plan.currency,
        unitPriceCents,
        immediateAmountCents: 0,
        annualSavingsCents,
        annualSavingsPercent,
        trialDays,
        startDate: nowIso,
        trialEndDate,
        endOrRenewalDate: trialEndDate,
        nextBillingDate: trialEndDate,
        requiresPaymentGateway: false,
        pricingConfigured,
      },
    };
  }

  // Modalité 'achat' (souscription payante immédiate)
  const periodEnd = cycleResolu === 'annuel' ? ajouterMoisIso(nowIso, 12) : ajouterMoisIso(nowIso, 1);
  return {
    ok: true,
    devis: {
      planCode: plan.code,
      planName: plan.name,
      isFree: false,
      modality: 'achat',
      billingCycle: cycleResolu,
      currency: plan.currency,
      unitPriceCents,
      immediateAmountCents: unitPriceCents,
      annualSavingsCents,
      annualSavingsPercent,
      trialDays: 0,
      startDate: nowIso,
      trialEndDate: null,
      endOrRenewalDate: periodEnd,
      nextBillingDate: periodEnd,
      requiresPaymentGateway: true,
      pricingConfigured,
    },
  };
}

export function creerAbonnementInitial(parametres: {
  companyId: string;
  plan: PlanAbonnement;
  devis: DevisSouscription;
  actorUserId?: string;
  actorName: string;
  nowIso?: string;
}): {
  subscription: AbonnementEntreprise;
  historyEntry: HistoriqueAbonnement;
} {
  const nowIso = parametres.nowIso || new Date().toISOString();
  const subId = `sub_${parametres.companyId}`;
  const { plan, devis } = parametres;

  const estEssaiGratuitLimite = plan.isFree;
  const estEssai = estEssaiGratuitLimite || devis.modality === 'essai';
  const status: AbonnementEntreprise['status'] = estEssai
    ? 'essai'
    : 'en_attente_paiement';
  const echeanceEssai = estEssai ? devis.trialEndDate || devis.endOrRenewalDate : null;

  const subscription: AbonnementEntreprise = {
    id: subId,
    companyId: parametres.companyId,
    planCode: plan.code,
    planNameSnapshot: plan.name,
    status,
    modality: estEssaiGratuitLimite ? 'gratuit' : devis.modality,
    billingCycle: devis.billingCycle,
    unitPriceCentsSnapshot: devis.unitPriceCents,
    currencySnapshot: devis.currency,
    trialDaysSnapshot: devis.trialDays,
    startedAt: nowIso,
    trialStartAt: estEssai ? nowIso : null,
    trialEndAt: echeanceEssai,
    hasUsedTrial: estEssai,
    trialUsedAt: estEssai ? nowIso : null,
    currentPeriodStart: devis.modality === 'achat' ? null : nowIso,
    currentPeriodEnd: echeanceEssai,
    nextBillingAt: estEssai ? devis.nextBillingDate || echeanceEssai : null,
    autoRenew: !plan.isFree,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    expirationNotifiedAt: null,
    updatedAt: nowIso,
  };

  const historyEntry: HistoriqueAbonnement = {
    id: `subh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    companyId: parametres.companyId,
    subscriptionId: subId,
    action: estEssai ? 'essai_demarre' : 'creation',
    newPlanCode: plan.code,
    newStatus: status,
    newCycle: devis.billingCycle,
    amountCents: devis.immediateAmountCents,
    currency: devis.currency,
    actorUserId: parametres.actorUserId,
    actorName: parametres.actorName,
    reason:
      estEssaiGratuitLimite
        ? traduire('serviceAbonnement.raisonEssai', { jours: devis.trialDays, nom: plan.name })
        : status === 'essai'
          ? traduire('serviceAbonnement.raisonEssai', { jours: devis.trialDays, nom: plan.name })
          : traduire('serviceAbonnement.raisonAchat', { nom: plan.name, cycle: devis.billingCycle }),
    createdAt: nowIso,
  };

  return { subscription, historyEntry };
}

export function construireAbonnementLegacyDepuisDossier(
  company: DossierEntreprise,
  plans?: PlanAbonnement[],
  nowIso = new Date().toISOString()
): AbonnementEntreprise {
  const proprietaire =
    company.users.find((u) => u.role === 'Propriétaire') || company.users[0];
  const tier = proprietaire?.planTier;
  const compId = company.settings.id;

  // Préserver les dossiers de démonstration historiques sans blocage brutal
  const estDemoHistorique = compId === 'comp_caraibe' || compId === 'comp_kreyol_btp';

  if ((tier === 'gratuit_limite' || tier === 'essai_30j') && !estDemoHistorique) {
    const planGratuit = trouverPlanParCode(plans, 'gratuit_limite')!;
    const jours = Math.max(1, planGratuit.trialDurationDays || 30);
    const finEssai = ajouterJoursIso(nowIso, jours);
    return {
      id: `sub_${compId}`,
      companyId: compId,
      planCode: planGratuit.code,
      planNameSnapshot: planGratuit.name,
      status: 'essai',
      modality: 'gratuit',
      billingCycle: 'aucun',
      unitPriceCentsSnapshot: 0,
      currencySnapshot: planGratuit.currency,
      trialDaysSnapshot: jours,
      startedAt: nowIso,
      trialStartAt: nowIso,
      trialEndAt: finEssai,
      hasUsedTrial: true,
      trialUsedAt: nowIso,
      currentPeriodStart: nowIso,
      currentPeriodEnd: finEssai,
      nextBillingAt: finEssai,
      autoRenew: false,
      cancelAtPeriodEnd: false,
      cancelledAt: null,
      expirationNotifiedAt: null,
      updatedAt: nowIso,
    };
  }

  const planPro = trouverPlanParCode(plans, 'pro')!;

  // Compte existant 'pro' / démo historique : actif sans perte d'accès
  const finPeriode = ajouterMoisIso(nowIso, 1);
  return {
    id: `sub_${compId}`,
    companyId: compId,
    planCode: planPro.code,
    planNameSnapshot: planPro.name,
    status: 'actif',
    modality: 'achat',
    billingCycle: 'mensuel',
    unitPriceCentsSnapshot: planPro.monthlyPriceCents,
    currencySnapshot: planPro.currency,
    trialDaysSnapshot: 0,
    startedAt: nowIso,
    trialStartAt: null,
    trialEndAt: null,
    currentPeriodStart: nowIso,
    currentPeriodEnd: finPeriode,
    nextBillingAt: finPeriode,
    autoRenew: true,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    expirationNotifiedAt: null,
    updatedAt: nowIso,
  };
}

export function evaluerExpirationAbonnement(parametres: {
  subscription: AbonnementEntreprise;
  nowIso?: string;
}): {
  changed: boolean;
  subscription: AbonnementEntreprise;
  historyEntry?: HistoriqueAbonnement;
} {
  const { subscription } = parametres;
  const nowIso = parametres.nowIso || new Date().toISOString();
  const nowMs = Date.parse(nowIso);

  if (subscription.status === 'essai' && subscription.trialEndAt) {
    const finEssaiMs = Date.parse(subscription.trialEndAt);
    if (!Number.isNaN(finEssaiMs) && nowMs >= finEssaiMs) {
      const maj: AbonnementEntreprise = {
        ...subscription,
        status: 'expire',
        hasUsedTrial: true,
        trialUsedAt: subscription.trialUsedAt || subscription.trialStartAt || nowIso,
        autoRenew: false,
        expirationNotifiedAt: subscription.expirationNotifiedAt || nowIso,
        updatedAt: nowIso,
      };
      return {
        changed: true,
        subscription: maj,
        historyEntry: {
          id: `subh_${Date.now().toString(36)}_exp`,
          companyId: subscription.companyId,
          subscriptionId: subscription.id,
          action: 'essai_expire',
          previousPlanCode: subscription.planCode,
          newPlanCode: subscription.planCode,
          previousStatus: 'essai',
          newStatus: 'expire',
          previousCycle: subscription.billingCycle,
          newCycle: subscription.billingCycle,
          amountCents: 0,
          currency: subscription.currencySnapshot,
          actorName: obtenirDictionnaire().serviceAbonnement.systemeActeur,
          reason: traduire('serviceAbonnement.essaiExpireRaison', {
            jours: subscription.trialDaysSnapshot,
          }),
          createdAt: nowIso,
        },
      };
    }
  }

  const estGratuit =
    subscription.planCode === 'gratuit_limite' ||
    subscription.modality === 'gratuit' ||
    subscription.status === 'gratuit';

  if (
    subscription.status === 'actif' &&
    !estGratuit &&
    subscription.currentPeriodEnd
  ) {
    const finPeriodeMs = Date.parse(subscription.currentPeriodEnd);
    if (!Number.isNaN(finPeriodeMs) && nowMs >= finPeriodeMs) {
      const maj: AbonnementEntreprise = {
        ...subscription,
        status: 'expire',
        autoRenew: false,
        expirationNotifiedAt: subscription.expirationNotifiedAt || nowIso,
        updatedAt: nowIso,
      };
      return {
        changed: true,
        subscription: maj,
        historyEntry: {
          id: `subh_${Date.now().toString(36)}_end`,
          companyId: subscription.companyId,
          subscriptionId: subscription.id,
          action: 'essai_expire',
          previousPlanCode: subscription.planCode,
          newPlanCode: subscription.planCode,
          previousStatus: 'actif',
          newStatus: 'expire',
          previousCycle: subscription.billingCycle,
          newCycle: subscription.billingCycle,
          amountCents: 0,
          currency: subscription.currencySnapshot,
          actorName: obtenirDictionnaire().serviceAbonnement.systemeActeur,
          reason: obtenirDictionnaire().serviceAbonnement.finPeriodeRaison,
          createdAt: nowIso,
        },
      };
    }
  }

  return { changed: false, subscription };
}

/**
 * Détermine en temps réel (blocage immédiat à J+0) si l'abonnement d'une entreprise
 * verrouille l'accès à l'interface métier (toutes les données restent préservées).
 */
export function estAbonnementVerrouille(
  subscription?: AbonnementEntreprise | null,
  nowIso: string = new Date().toISOString()
): boolean {
  if (!subscription) return false;
  if (
    subscription.status === 'en_attente_paiement' ||
    subscription.status === 'expire' ||
    subscription.status === 'annule'
  ) {
    return true;
  }
  const nowMs = Date.parse(nowIso);
  if (Number.isNaN(nowMs)) return false;

  const echeanceEssai = subscription.trialEndAt || subscription.currentPeriodEnd;
  if (subscription.status === 'essai' && echeanceEssai) {
    const finEssaiMs = Date.parse(echeanceEssai);
    if (!Number.isNaN(finEssaiMs) && nowMs >= finEssaiMs) {
      return true;
    }
  }
  if (subscription.status === 'gratuit' && echeanceEssai) {
    const finGratuitMs = Date.parse(echeanceEssai);
    if (!Number.isNaN(finGratuitMs) && nowMs >= finGratuitMs) {
      return true;
    }
  }
  if (subscription.status === 'actif' && subscription.currentPeriodEnd) {
    const finPeriodeMs = Date.parse(subscription.currentPeriodEnd);
    if (!Number.isNaN(finPeriodeMs) && nowMs >= finPeriodeMs) {
      return true;
    }
  }
  return false;
}

export function obtenirDateEcheanceAbonnement(
  subscription?: AbonnementEntreprise | null
): string | null {
  if (!subscription) return null;
  if (subscription.modality === 'essai' || subscription.trialEndAt) {
    return subscription.currentPeriodEnd || subscription.trialEndAt || null;
  }
  return subscription.currentPeriodEnd || subscription.cancelledAt || null;
}

export const FENETRE_COMPTE_A_REBOURS_MS = 24 * 60 * 60 * 1000;

function estAbonnementSansEcheance(subscription?: AbonnementEntreprise | null): boolean {
  if (!subscription) return true;
  // Un forfait Gratuit limité avec une date d'échéance (30 jours) DOIT déclencher
  // les alertes, le courriel Jour-J et le compte à rebours 24h.
  if (subscription.trialEndAt || subscription.currentPeriodEnd) return false;
  return (
    subscription.planCode === 'gratuit_limite' ||
    subscription.modality === 'gratuit' ||
    subscription.status === 'gratuit'
  );
}

export function obtenirDateEcheanceEffective(
  subscription?: AbonnementEntreprise | null
): string | null {
  if (!subscription || estAbonnementSansEcheance(subscription)) return null;
  if (subscription.status === 'essai') {
    return subscription.trialEndAt || subscription.currentPeriodEnd || null;
  }
  return subscription.currentPeriodEnd || subscription.trialEndAt || null;
}

export function formaterCompteAReboursMs(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms / 1000));
  const heures = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const secondes = clamped % 60;
  return [heures, minutes, secondes].map((n) => String(n).padStart(2, '0')).join(':');
}

/**
 * Détermine si le courriel du Jour-J doit être envoyé pour ce dossier (indépendamment du forfait).
 * Idempotent par date d'échéance (clé YYYY-MM-DD).
 */
export function doitEnvoyerEmailJourJ(
  subscription?: AbonnementEntreprise | null,
  nowIso = new Date().toISOString()
): { shouldSend: boolean; dueDateIso: string | null; dueDateKey: string | null } {
  if (!subscription || estAbonnementSansEcheance(subscription)) {
    return { shouldSend: false, dueDateIso: null, dueDateKey: null };
  }
  if (subscription.status === 'en_attente_paiement') {
    return { shouldSend: false, dueDateIso: null, dueDateKey: null };
  }
  const dueDateIso = obtenirDateEcheanceEffective(subscription);
  if (!dueDateIso) {
    return { shouldSend: false, dueDateIso: null, dueDateKey: null };
  }
  const dueMs = Date.parse(dueDateIso);
  const nowMs = Date.parse(nowIso);
  if (Number.isNaN(dueMs) || Number.isNaN(nowMs)) {
    return { shouldSend: false, dueDateIso, dueDateKey: null };
  }
  const dueDateKey = dueDateIso.slice(0, 10);
  const todayKey = nowIso.slice(0, 10);
  const estJourJOuDepasse = todayKey >= dueDateKey || nowMs >= dueMs;
  if (!estJourJOuDepasse) {
    return { shouldSend: false, dueDateIso, dueDateKey };
  }
  if (subscription.expirationEmailSentForDate === dueDateKey) {
    return { shouldSend: false, dueDateIso, dueDateKey };
  }
  return { shouldSend: true, dueDateIso, dueDateKey };
}

export function obtenirAlertePreExpiration(
  subscription?: AbonnementEntreprise,
  nowIso = new Date().toISOString()
): AlerteEcheanceAbonnement {
  if (!subscription || estAbonnementSansEcheance(subscription)) {
    return {
      isWarning: false,
      daysRemaining: null,
      message: null,
      dueDate: null,
      isDueToday: false,
      isUnder24Hours: false,
      isExpired: false,
      msRemaining: null,
    };
  }
  const dueDate = obtenirDateEcheanceEffective(subscription);
  if (subscription.status === 'expire' || subscription.status === 'annule') {
    return {
      isWarning: true,
      daysRemaining: 0,
      message: obtenirDictionnaire().serviceAbonnement.gateExpire,
      dueDate,
      isDueToday: true,
      isUnder24Hours: false,
      isExpired: true,
      msRemaining: 0,
    };
  }
  if (subscription.status !== 'essai' && subscription.status !== 'actif') {
    return {
      isWarning: false,
      daysRemaining: null,
      message: null,
      dueDate,
      isDueToday: false,
      isUnder24Hours: false,
      isExpired: false,
      msRemaining: null,
    };
  }
  if (!dueDate) {
    return {
      isWarning: false,
      daysRemaining: null,
      message: null,
      dueDate: null,
      isDueToday: false,
      isUnder24Hours: false,
      isExpired: false,
      msRemaining: null,
    };
  }
  const diffMs = Date.parse(dueDate) - Date.parse(nowIso);
  if (Number.isNaN(diffMs)) {
    return {
      isWarning: false,
      daysRemaining: null,
      message: null,
      dueDate,
      isDueToday: false,
      isUnder24Hours: false,
      isExpired: false,
      msRemaining: null,
    };
  }
  if (diffMs <= 0) {
    return {
      isWarning: true,
      daysRemaining: 0,
      message: obtenirDictionnaire().serviceAbonnement.gateExpire,
      dueDate,
      isDueToday: true,
      isUnder24Hours: false,
      isExpired: true,
      msRemaining: 0,
    };
  }
  const jours = Math.max(0, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
  const isDueToday = dueDate.slice(0, 10) === nowIso.slice(0, 10) || diffMs <= FENETRE_COMPTE_A_REBOURS_MS;
  const isUnder24Hours = diffMs > 0 && diffMs <= FENETRE_COMPTE_A_REBOURS_MS;
  const planNom = subscription.planNameSnapshot || subscription.planCode;
  if (jours <= JOURS_ALERTE_PRE_EXPIRATION || isUnder24Hours) {
    const estEssai = subscription.status === 'essai';
    const message = estEssai
      ? jours === 0
        ? obtenirDictionnaire().serviceAbonnement.alerteAujourdHui
        : traduire(
            jours > 1
              ? 'serviceAbonnement.alerteJoursPluriel'
              : 'serviceAbonnement.alerteJoursSingulier',
            { jours }
          )
      : isDueToday
        ? `Votre forfait « ${planNom} » arrive à échéance aujourd'hui (${dueDate.slice(0, 10)}).`
        : `Votre forfait « ${planNom} » arrive à échéance dans ${jours} jour(s) (${dueDate.slice(0, 10)}).`;
    return {
      isWarning: true,
      daysRemaining: isDueToday ? Math.min(jours, 1) : jours,
      message,
      dueDate,
      isDueToday,
      isUnder24Hours,
      isExpired: false,
      msRemaining: diffMs,
    };
  }
  return {
    isWarning: false,
    daysRemaining: jours,
    message: null,
    dueDate,
    isDueToday: false,
    isUnder24Hours: false,
    isExpired: false,
    msRemaining: diffMs,
  };
}

export type CleFonctionnalitePlan =
  | 'multiCurrency'
  | 'payroll'
  | 'projects'
  | 'automation'
  | 'externalAccountant'
  | 'bankReconciliation'
  | 'inventoryAdvanced';

export function verifierAccesFonctionnalite(
  company: DossierEntreprise,
  plans: PlanAbonnement[] | undefined,
  featureKey: CleFonctionnalitePlan
): { allowed: boolean; reason?: string } {
  const sub = company.subscription;
  if (!sub) {
    return { allowed: true };
  }
  if (sub.status === 'expire' || sub.status === 'annule') {
    return {
      allowed: false,
      reason: obtenirDictionnaire().serviceAbonnement.gateExpire,
    };
  }
  if (sub.status === 'en_attente_paiement') {
    return {
      allowed: false,
      reason: obtenirDictionnaire().serviceAbonnement.gateAttentePaiement,
    };
  }
  const plan = trouverPlanParCode(plans, sub.planCode);
  if (!plan) {
    return { allowed: true };
  }
  const autorise = Boolean(plan.limits[featureKey]);
  if (!autorise) {
    return {
      allowed: false,
      reason: traduire('serviceAbonnement.gatePlanInsuffisant', { nom: plan.name }),
    };
  }
  return { allowed: true };
}

export function verifierLimiteUtilisateurs(
  company: DossierEntreprise,
  plans: PlanAbonnement[] | undefined
): { allowed: boolean; currentActiveUsers: number; maxUsers: number | null; reason?: string } {
  const actifs = (company.users || []).filter((u) => u.isActive).length;
  const sub = company.subscription;
  if (!sub) {
    return { allowed: true, currentActiveUsers: actifs, maxUsers: null };
  }
  const plan = trouverPlanParCode(plans, sub.planCode);
  const maxUsers = plan?.limits.maxUsers ?? null;

  if (sub.status === 'expire' || sub.status === 'annule') {
    return {
      allowed: false,
      currentActiveUsers: actifs,
      maxUsers,
      reason: obtenirDictionnaire().serviceAbonnement.gateUsersExpire,
    };
  }
  if (maxUsers !== null && actifs >= maxUsers) {
    return {
      allowed: false,
      currentActiveUsers: actifs,
      maxUsers,
      reason: traduire('serviceAbonnement.gateUsersLimite', {
        nom: plan?.name || sub.planNameSnapshot,
        max: maxUsers,
      }),
    };
  }
  return { allowed: true, currentActiveUsers: actifs, maxUsers };
}

export function formaterMontantAbonnement(centimes: number, devise: CodeDevise): string {
  return formaterMontant(centimes || 0, devise);
}

const DOMAINES_GMAIL = new Set(['gmail.com', 'googlemail.com']);

/**
 * Normalise une adresse courriel pour limiter le contournement d'essai via alias (+tag) ou points Gmail.
 */
export function normaliserEmailCanonique(email?: string | null): string {
  const net = String(email || '').trim().toLowerCase();
  const atIdx = net.lastIndexOf('@');
  if (atIdx <= 0 || atIdx === net.length - 1) return net;
  let local = net.slice(0, atIdx);
  let domaine = net.slice(atIdx + 1);
  if (domaine === 'googlemail.com') domaine = 'gmail.com';
  const plusIdx = local.indexOf('+');
  if (plusIdx > 0) {
    local = local.slice(0, plusIdx);
  }
  if (DOMAINES_GMAIL.has(domaine)) {
    local = local.replace(/\./g, '');
  }
  return `${local}@${domaine}`;
}

/**
 * Normalise un NIF/identifiant fiscal réel (ignore les valeurs factices type "À compléter" ou zéros).
 */
export function normaliserNifComparaison(nif?: string | null): string {
  const brut = String(nif || '').trim();
  if (!brut) return '';
  const sansAccents = brut
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (
    sansAccents === 'a completer' ||
    sansAccents === 'n/a' ||
    sansAccents === 'na' ||
    sansAccents === 'non renseigne' ||
    sansAccents === 'aucun'
  ) {
    return '';
  }
  const alnum = sansAccents.replace(/[^a-z0-9]/g, '');
  if (alnum.length < 5 || /^0+$/.test(alnum) || /^9+$/.test(alnum)) {
    return '';
  }
  return alnum;
}

const ACTIONS_HISTORIQUE_ESSAI = new Set(['essai_demarre', 'essai_expire', 'essai_prolonge']);

/**
 * Évalue localement (et de façon défensive) si un dossier a déjà consommé son essai gratuit unique.
 */
export function evaluerEssaiDejaUtiliseLocal(parametres: {
  subscription?: AbonnementEntreprise | null;
  history?: HistoriqueAbonnement[] | null;
  payments?: PaiementAbonnement[] | null;
  serverEligibility?: EligibiliteEssai | null;
}): EligibiliteEssai {
  const { subscription, history, payments, serverEligibility } = parametres;

  // Une décision serveur de verrouillage est toujours prioritaire
  if (serverEligibility && !serverEligibility.eligible) {
    return serverEligibility;
  }

  if (subscription) {
    if (
      subscription.hasUsedTrial ||
      subscription.trialUsedAt ||
      subscription.trialStartAt ||
      subscription.trialEndAt ||
      subscription.modality === 'essai' ||
      subscription.status === 'essai' ||
      subscription.status === 'expire' ||
      subscription.status === 'annule' ||
      subscription.status === 'suspendu'
    ) {
      const usedAt =
        subscription.trialUsedAt ||
        subscription.trialStartAt ||
        subscription.trialEndAt ||
        subscription.startedAt ||
        null;
      return {
        eligible: false,
        alreadyUsed: true,
        reason: 'company_used',
        scope: 'company',
        usedAt,
        message: "La période d'essai gratuit unique a déjà été utilisée sur ce dossier.",
      };
    }
    if (subscription.status === 'actif' && subscription.planCode !== 'gratuit_limite') {
      return {
        eligible: false,
        alreadyUsed: true,
        reason: 'paid_subscription',
        scope: 'company',
        usedAt: subscription.startedAt || null,
        message: "Ce dossier bénéficie déjà d'un abonnement payant et ne peut pas relancer d'essai gratuit.",
      };
    }
  }

  const entreeEssai = (history || []).find(
    (h) =>
      ACTIONS_HISTORIQUE_ESSAI.has(String(h.action || '')) ||
      h.newStatus === 'essai' ||
      h.previousStatus === 'essai'
  );
  if (entreeEssai) {
    return {
      eligible: false,
      alreadyUsed: true,
      reason: 'history_used',
      scope: 'company',
      usedAt: entreeEssai.createdAt || null,
      message: "L'historique de ce dossier confirme qu'une période d'essai gratuit a déjà été consommée.",
    };
  }

  const paiementReussi = (payments || []).find((p) => p.status === 'REUSSI');
  if (paiementReussi) {
    return {
      eligible: false,
      alreadyUsed: true,
      reason: 'paid_subscription',
      scope: 'company',
      usedAt: paiementReussi.paidAt || paiementReussi.createdAt || null,
      message: "Ce dossier dispose déjà d'un paiement validé et n'est plus éligible à l'essai gratuit.",
    };
  }

  return (
    serverEligibility || {
      eligible: true,
      alreadyUsed: false,
      reason: 'eligible',
      scope: null,
      usedAt: null,
      message: null,
    }
  );
}
