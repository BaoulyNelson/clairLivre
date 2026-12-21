// ============================================================================
// PAGE ABONNEMENT, FORFAITS, ESSAI & PAIEMENTS — CLAIRLIVRE
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  CheckCircle2,
  CreditCard,
  Download,
  Heart,
  Image as ImageIcon,
  Lock,
  Receipt,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { SelecteurForfaitSouscription } from '../composants/abonnement/SelecteurForfaitSouscription';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  CarteStatistique,
  EntetePage,
} from '../composants/interface/ComposantsCommuns';
import {
  ApercuCartePaiement,
  ApercuRecuPaiementModal,
  BadgesReseauxPaiement,
  BandeauMethodesAcceptees,
  BoutonCopier,
  CarteCoordonneesMoyen,
  GrilleMoyensPaiement,
  LogoMoyenPaiement,
  RepertoireCoordonneesComplet,
} from '../composants/paiement/ElementsPaiement';
import { CheckoutPasserelleEnLigne } from '../composants/paiement/CheckoutPasserelleEnLigne';
import { ModaleDonPlateforme } from '../composants/paiement/ModaleDonPlateforme';
import {
  libelleDeviseSelonLangue,
  listerDevises,
  obtenirDecimalesDevise,
} from '../configuration/devises';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import {
  calculerConversionPaiement,
  formaterMontantDeviseSimple,
  obtenirMoyensPaiementLocalises,
  trouverMoyenPaiement,
  type CodeMoyenPaiement,
  type DonneesRecuPaiement,
} from '../services/moyensPaiement';
import {
  evaluerEssaiDejaUtiliseLocal,
  formaterMontantAbonnement,
  obtenirAlertePreExpiration,
  obtenirCataloguePlans,
  obtenirDateEcheanceEffective,
  trouverPlanParCode,
} from '../services/serviceAbonnement';
import { utiliserTraduction, type DictionnaireTraduction } from '../traductions';
import type {
  CodeDevise,
  DevisSouscription,
  FrequenceFacturation,
  ModaliteSouscription,
  PaiementAbonnement,
} from '../types/comptabilite';
import {
  depuisCentimes,
  formaterDateLongue,
  versCentimes,
} from '../utilitaires/monnaie';

function formaterDateTimeFr(iso?: string | null): string {
  if (!iso) return '—';
  return formaterDateLongue(iso);
}

function formaterDateEcheance(iso?: string | null): string {
  if (!iso) return '—';
  return formaterDateLongue(iso, { timeZone: 'UTC' });
}

const FENETRE_RENOUVELLEMENT_MS = 7 * 24 * 60 * 60 * 1000;

async function compresserImagePreuve(fichier: File): Promise<string> {
  if (!fichier.type.startsWith('image/')) {
    throw new Error('Veuillez sélectionner une image valide (JPG, PNG, WebP).');
  }
  if (fichier.size > 10 * 1024 * 1024) {
    throw new Error('La capture ne doit pas dépasser 10 Mo.');
  }
  const urlObjet = URL.createObjectURL(fichier);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Impossible de charger l'image sélectionnée."));
      i.src = urlObjet;
    });
    const maxLargeur = 960;
    const w = img.naturalWidth || img.width || 640;
    const h = img.naturalHeight || img.height || 640;
    const ratio = Math.min(maxLargeur / w, 1);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * ratio));
    canvas.height = Math.max(1, Math.round(h * ratio));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Contexte graphique indisponible.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(urlObjet);
  }
}

function libelleModalite(
  ab: DictionnaireTraduction['abonnementPage'],
  mod?: ModaliteSouscription
): string {
  if (mod === 'essai') return ab.modEssai;
  if (mod === 'achat') return ab.modAchat;
  return ab.modGratuit;
}

function libelleCycle(
  ab: DictionnaireTraduction['abonnementPage'],
  cycle?: FrequenceFacturation
): string {
  if (cycle === 'annuel') return ab.cycleAnnuel;
  if (cycle === 'mensuel') return ab.cycleMensuel;
  return ab.cycleAucune;
}

function libelleStatutPaiementRecu(
  rc: DictionnaireTraduction['paiementsEtDons']['recu'],
  status: PaiementAbonnement['status']
): string {
  switch (status) {
    case 'REUSSI':
      return rc.statutReussi;
    case 'EN_VERIFICATION':
      return rc.statutVerification;
    case 'ECHOUE':
      return rc.statutEchoue;
    case 'REMBOURSE':
      return rc.statutRembourse;
    default:
      return rc.statutEnAttente;
  }
}

function libelleForfaitLocalise(
  defaults: DictionnaireTraduction['abonnementSelecteur']['plansDefaults'],
  code?: string | null,
  nom?: string | null
): string {
  const codeNorm = (code || '').trim().toLowerCase();
  const nomNet = (nom || '').trim();
  if (codeNorm === 'gratuit_limite' && (!nomNet || nomNet === 'Gratuit limité')) {
    return defaults.gratuitName;
  }
  if (codeNorm === 'pro' && (!nomNet || nomNet === 'Pro' || nomNet === 'Forfait Pro')) {
    return defaults.proName;
  }
  return nomNet || (codeNorm === 'gratuit_limite' ? defaults.gratuitName : defaults.proName);
}

export function PageAbonnement() {
  const {
    workspace,
    subscriptionSummary,
    currentUserRole,
    currentUserName,
    isSuperuser,
    obtenirEntrepriseActive,
    obtenirConfigPlateforme,
    rafraichirMonAbonnement,
    changerForfaitOuFrequence,
    preparerSessionPasserelleAction,
    basculerRenouvellementAuto,
    initierPaiementAbonnementAction,
    soumettrePreuvePaiementAction,
    annulerChangementAbonnementAction,
    validerPaiementAdminAction,
    confirmerPaiementDevAction,
    mettreAJourTarifPlanAction,
    afficherNotification,
  } = utiliserMagasinApplication();

  const { langue, dict, t } = utiliserTraduction();
  const ab = dict.abonnementPage;
  const pd = dict.paiementsEtDons;
  const pda = pd.abonnement;
  const entreprise = obtenirEntrepriseActive();
  const plateforme = obtenirConfigPlateforme();
  const activeCompanyId = entreprise.settings.id;
  const fallbackDevise = entreprise.settings.primaryCurrency || 'USD';
  const blocPaiementRef = useRef<HTMLDivElement | null>(null);
  const cleIdempotencePaiementRef = useRef<{ scope: string; key: string } | null>(null);

  const obtenirCleIdempotencePaiement = (scope: string) => {
    if (cleIdempotencePaiementRef.current?.scope !== scope) {
      const key =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `chg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      cleIdempotencePaiementRef.current = { scope, key };
    }
    return cleIdempotencePaiementRef.current.key;
  };

  const effacerCleIdempotencePaiement = (scope: string) => {
    if (cleIdempotencePaiementRef.current?.scope === scope) {
      cleIdempotencePaiementRef.current = null;
    }
  };

  useEffect(() => {
    void rafraichirMonAbonnement();
  }, [activeCompanyId, rafraichirMonAbonnement]);

  const plansCatalogue = useMemo(
    () =>
      obtenirCataloguePlans(
        subscriptionSummary?.plans?.length ? subscriptionSummary.plans : workspace.plans
      ),
    [subscriptionSummary?.plans, workspace.plans]
  );

  const abonnement = subscriptionSummary?.subscription || entreprise.subscription;
  const paiements = subscriptionSummary?.payments || entreprise.payments || [];
  const historique = subscriptionSummary?.history || entreprise.subscriptionHistory || [];
  const gateway = subscriptionSummary?.gateway || {
    code: 'non_configuree',
    configured: false,
    devSimulationAllowed: false,
  };
  const alerteEssai =
    subscriptionSummary?.trialAlert || obtenirAlertePreExpiration(abonnement);
  const limiteUtilisateurs = subscriptionSummary?.userLimit || {
    allowed: true,
    currentActiveUsers: entreprise.users.filter((u) => u.isActive).length,
    maxUsers: trouverPlanParCode(plansCatalogue, abonnement?.planCode)?.limits.maxUsers ?? null,
  };

  const estProprietaire =
    currentUserRole === 'Propriétaire' || Boolean(subscriptionSummary?.canManage);
  // Seul un superadmin / administrateur global de la plateforme peut modifier la grille tarifaire
  const estAdminPlateforme = Boolean(isSuperuser || subscriptionSummary?.canManagePricing);

  const planActuel = trouverPlanParCode(plansCatalogue, abonnement?.planCode);
  const planPro = trouverPlanParCode(plansCatalogue, 'pro');

  const [selectedPlanCode, setSelectedPlanCode] = useState<string>(
    abonnement?.pendingUpgradePlanCode || abonnement?.planCode || 'pro'
  );
  const [selectedModality, setSelectedModality] = useState<ModaliteSouscription>('achat');
  const [selectedCycle, setSelectedCycle] = useState<FrequenceFacturation>(
    abonnement?.pendingUpgradeCycle ||
      (abonnement?.billingCycle && abonnement.billingCycle !== 'aucun'
        ? abonnement.billingCycle
        : 'mensuel')
  );
  const [devisSelection, setDevisSelection] = useState<DevisSouscription | null>(null);
  const [actionEnCours, setActionEnCours] = useState(false);
  const [confirmAnnulChangement, setConfirmAnnulChangement] = useState(false);
  const [annulChangementEnCours, setAnnulChangementEnCours] = useState(false);

  const gererAnnulerChangementEnAttente = async (transactionReference?: string) => {
    setAnnulChangementEnCours(true);
    try {
      const res = await annulerChangementAbonnementAction({ transactionReference });
      if (res.ok) {
        setConfirmAnnulChangement(false);
      }
    } finally {
      setAnnulChangementEnCours(false);
    }
  };

  const gererNouvelleTentativePaiement = async () => {
    if (!dernierPaiementRefuse || !selectedMethodCode || actionEnCours) return;
    const planCode =
      abonnement?.pendingUpgradePlanCode ||
      dernierPaiementRefuse.planCode ||
      abonnement?.planCode ||
      'pro';
    const billingCycle =
      abonnement?.pendingUpgradeCycle ||
      (dernierPaiementRefuse.billingCycle &&
      dernierPaiementRefuse.billingCycle !== 'aucun'
        ? dernierPaiementRefuse.billingCycle
        : abonnement?.billingCycle && abonnement.billingCycle !== 'aucun'
          ? abonnement.billingCycle
          : 'mensuel');
    const scopeIdempotence = JSON.stringify([
      activeCompanyId,
      planCode,
      billingCycle,
      selectedMethodCode,
      'retry',
    ]);
    const idempotencyKey = obtenirCleIdempotencePaiement(scopeIdempotence);

    setActionEnCours(true);
    try {
      const res = await initierPaiementAbonnementAction({
        planCode,
        billingCycle,
        paymentMethod: selectedMethodCode,
        idempotencyKey,
      });
      if (res.ok) {
        effacerCleIdempotencePaiement(scopeIdempotence);
      }
    } finally {
      setActionEnCours(false);
    }
  };

  const dureeEssaiJours = useMemo(() => {
    if (abonnement?.trialStartAt && abonnement?.trialEndAt) {
      const debut = Date.parse(abonnement.trialStartAt);
      const fin = Date.parse(abonnement.trialEndAt);
      if (!Number.isNaN(debut) && !Number.isNaN(fin) && fin > debut) {
        return Math.max(1, Math.round((fin - debut) / 86_400_000));
      }
    }
    return Math.max(0, abonnement?.trialDaysSnapshot || 0);
  }, [abonnement?.trialStartAt, abonnement?.trialEndAt, abonnement?.trialDaysSnapshot]);
  const dureeEssaiTexte = `${dureeEssaiJours} ${
    dureeEssaiJours === 1
      ? dict.abonnementSelecteur.jourSingulier
      : dict.abonnementSelecteur.joursPluriel
  }`;

  const nomForfaitEnAttente = useMemo(() => {
    const code = abonnement?.pendingUpgradePlanCode;
    if (!code) return '';
    const planCible = trouverPlanParCode(plansCatalogue, code);
    return libelleForfaitLocalise(
      dict.abonnementSelecteur.plansDefaults,
      code,
      planCible?.name || code
    );
  }, [abonnement?.pendingUpgradePlanCode, plansCatalogue, dict.abonnementSelecteur.plansDefaults]);

  const paiementsRecents = useMemo(
    () =>
      [...paiements].sort((a, b) => {
        const dateA = Date.parse(a.createdAt);
        const dateB = Date.parse(b.createdAt);
        return (Number.isNaN(dateB) ? 0 : dateB) - (Number.isNaN(dateA) ? 0 : dateA);
      }),
    [paiements]
  );
  // Paiement en attente : sélection parmi les 7 moyens + preuve
  const paiementEnAttente = useMemo(
    () => paiementsRecents.find((p) => p.status === 'EN_ATTENTE' || p.status === 'EN_VERIFICATION'),
    [paiementsRecents]
  );
  const dernierPaiementRefuse = useMemo(
    () => {
      if (paiementEnAttente || paiementsRecents[0]?.status !== 'ECHOUE') return undefined;
      const dernier = paiementsRecents[0];
      const planPaiement = dernier.planCode || abonnement?.planCode;
      const cyclePaiement =
        dernier.billingCycle === 'aucun' ? abonnement?.billingCycle : dernier.billingCycle;
      const echeanceAbonnement = obtenirDateEcheanceEffective(abonnement);
      const echeanceMs = echeanceAbonnement ? Date.parse(echeanceAbonnement) : Number.NaN;
      const abonnementDejaPayePourCetteTentative = Boolean(
        abonnement?.status === 'actif' &&
          !abonnement.pendingUpgradePlanCode &&
          planPaiement === abonnement.planCode &&
          cyclePaiement === abonnement.billingCycle &&
          !Number.isNaN(echeanceMs) &&
          echeanceMs - Date.now() > FENETRE_RENOUVELLEMENT_MS
      );
      return abonnementDejaPayePourCetteTentative ? undefined : dernier;
    },
    [abonnement, paiementEnAttente, paiementsRecents]
  );

  const [selectedMethodCode, setSelectedMethodCode] = useState<CodeMoyenPaiement | ''>('');
  const [proofReference, setProofReference] = useState<string>('');
  const [proofNote, setProofNote] = useState<string>('');
  const [proofImageDataUrl, setProofImageDataUrl] = useState<string>('');
  const [proofImageErr, setProofImageErr] = useState<string | null>(null);
  const [preuveEnCours, setPreuveEnCours] = useState<boolean>(false);
  const [afficherToutesCoordonnees, setAfficherToutesCoordonnees] = useState<boolean>(false);
  const [modifierForfaitOuvert, setModifierForfaitOuvert] = useState<boolean>(false);
  const [recuActif, setRecuActif] = useState<DonneesRecuPaiement | null>(null);
  const [modaleDonOuverte, setModaleDonOuverte] = useState<boolean>(false);

  const blocPaiementVisible = Boolean(
    paiementEnAttente ||
      abonnement?.status === 'en_attente_paiement' ||
      abonnement?.pendingUpgradePlanCode
  );

  const scrollerVersBlocPaiement = () => {
    blocPaiementRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  useEffect(() => {
    if (paiementEnAttente?.id) {
      setModifierForfaitOuvert(false);
    }
  }, [paiementEnAttente?.id]);

  useEffect(() => {
    if (!paiementEnAttente) return;
    const existant = trouverMoyenPaiement(
      paiementEnAttente.paymentMethod || paiementEnAttente.gatewayCode || paiementEnAttente.provider
    );
    if (existant) {
      setSelectedMethodCode(existant.code);
    }
    if (paiementEnAttente.proofReference) {
      setProofReference(paiementEnAttente.proofReference);
    }
    if (paiementEnAttente.proofNote) {
      setProofNote(paiementEnAttente.proofNote);
    }
  }, [paiementEnAttente?.id, paiementEnAttente?.paymentMethod, paiementEnAttente?.proofReference, paiementEnAttente?.proofNote]);

  const moyenSelectionne = useMemo(() => {
    const liste = obtenirMoyensPaiementLocalises(langue, { inclureEnLigne: true });
    return liste.find((m) => m.code === selectedMethodCode) || liste[0];
  }, [selectedMethodCode, langue]);

  const estMoyenEnLigne =
    moyenSelectionne.flowType === 'stripe_element' ||
    moyenSelectionne.flowType === 'paypal_checkout';

  const conversionAttente = useMemo(() => {
    if (!paiementEnAttente) return null;
    return calculerConversionPaiement(
      paiementEnAttente.amountCents,
      paiementEnAttente.currency,
      moyenSelectionne
    );
  }, [paiementEnAttente, moyenSelectionne]);

  const ciblePaiementSansTransaction = useMemo(() => {
    const planCode =
      abonnement?.pendingUpgradePlanCode ||
      dernierPaiementRefuse?.planCode ||
      abonnement?.planCode ||
      'pro';
    const billingCycle: FrequenceFacturation =
      abonnement?.pendingUpgradeCycle ||
      (dernierPaiementRefuse?.billingCycle && dernierPaiementRefuse.billingCycle !== 'aucun'
        ? dernierPaiementRefuse.billingCycle
        : abonnement?.billingCycle && abonnement.billingCycle !== 'aucun'
          ? abonnement.billingCycle
          : 'mensuel');
    const planCible = trouverPlanParCode(plansCatalogue, planCode);
    const amountCents =
      dernierPaiementRefuse?.amountCents ??
      (billingCycle === 'annuel' ? planCible?.annualPriceCents : planCible?.monthlyPriceCents) ??
      0;
    const currency =
      dernierPaiementRefuse?.currency || planCible?.currency || fallbackDevise;
    return { planCode, billingCycle, amountCents, currency };
  }, [
    abonnement?.pendingUpgradePlanCode,
    abonnement?.pendingUpgradeCycle,
    abonnement?.planCode,
    abonnement?.billingCycle,
    dernierPaiementRefuse,
    plansCatalogue,
    fallbackDevise,
  ]);

  // Formulaire de configuration des tarifs (lecture seule pour tout non-superadmin)
  const deviseInitiale = planPro?.currency || fallbackDevise;
  const [tarifMensuelUnite, setTarifMensuelUnite] = useState<string>(
    planPro ? String(depuisCentimes(planPro.monthlyPriceCents || 0, deviseInitiale)) : '0'
  );
  const [tarifAnnuelUnite, setTarifAnnuelUnite] = useState<string>(
    planPro ? String(depuisCentimes(planPro.annualPriceCents || 0, deviseInitiale)) : '0'
  );
  const [tarifDevise, setTarifDevise] = useState<CodeDevise>(deviseInitiale);
  const [tarifEnCours, setTarifEnCours] = useState(false);

  useEffect(() => {
    if (planPro) {
      const dev = planPro.currency || fallbackDevise;
      setTarifMensuelUnite(String(depuisCentimes(planPro.monthlyPriceCents || 0, dev)));
      setTarifAnnuelUnite(String(depuisCentimes(planPro.annualPriceCents || 0, dev)));
      setTarifDevise(dev);
    }
  }, [
    planPro?.monthlyPriceCents,
    planPro?.annualPriceCents,
    planPro?.currency,
    fallbackDevise,
  ]);

  const accesProOuvert = useMemo(() => {
    if (!abonnement) return true;
    if (abonnement.status === 'expire' || abonnement.status === 'annule') return false;
    if (abonnement.status === 'en_attente_paiement' && !abonnement.pendingUpgradePlanCode) return false;
    return !planActuel?.isFree;
  }, [abonnement, planActuel]);

  const modulesAcces = useMemo(
    () => [
      { nom: ab.modMultiDevises, actif: accesProOuvert && Boolean(planActuel?.limits.multiCurrency) },
      { nom: ab.modRapprochement, actif: accesProOuvert && Boolean(planActuel?.limits.bankReconciliation) },
      { nom: ab.modPaie, actif: accesProOuvert && Boolean(planActuel?.limits.payroll) },
      { nom: ab.modProjets, actif: accesProOuvert && Boolean(planActuel?.limits.projects) },
      { nom: ab.modStocks, actif: accesProOuvert && Boolean(planActuel?.limits.inventoryAdvanced) },
      { nom: ab.modAutomatisation, actif: accesProOuvert && Boolean(planActuel?.limits.automation) },
      { nom: ab.modPortailComptable, actif: accesProOuvert && Boolean(planActuel?.limits.externalAccountant) },
    ],
    [accesProOuvert, planActuel, ab]
  );

  const construireDonneesRecu = (
    p: PaiementAbonnement,
    moyenForcage?: CodeMoyenPaiement
  ): DonneesRecuPaiement => {
    const moyen =
      trouverMoyenPaiement(
        moyenForcage || p.paymentMethod || p.gatewayCode || p.provider,
        langue
      ) || moyenSelectionne;
    const conv = calculerConversionPaiement(p.amountCents, p.currency, moyen);
    const convertedCents =
      typeof p.convertedAmountCents === 'number' && p.convertedAmountCents > 0
        ? p.convertedAmountCents
        : conv.convertedAmountCents;
    const convertedCurr = p.convertedCurrency || conv.convertedCurrency;
    const nomPlateforme = plateforme.platformName || 'ClairLivre';
    const nomPlan = libelleForfaitLocalise(
      dict.abonnementSelecteur.plansDefaults,
      p.planCode,
      p.planNameSnapshot || p.planName
    );
    return {
      type: 'abonnement',
      platformName: nomPlateforme,
      transactionReference: p.transactionReference,
      proofReference: p.proofReference || p.providerTransactionId || undefined,
      statusLabel: libelleStatutPaiementRecu(pd.recu, p.status),
      dateIso: p.paidAt || p.proofSubmittedAt || p.createdAt,
      payerName:
        p.initiatedByName ||
        currentUserName ||
        t('paiementsEtDons.recu.clientDefaut', { platform: nomPlateforme }),
      companyName: entreprise.settings.name,
      planLabel: `${nomPlan} (${libelleCycle(ab, p.billingCycle)})`,
      baseAmountCents: p.amountCents,
      baseCurrency: p.currency,
      moyen,
      convertedAmountCents: convertedCents,
      convertedCurrency: convertedCurr,
      rateDisplay: moyen.rateDisplay,
      note: p.proofNote || undefined,
    };
  };

  const eligibiliteEssaiDossier = useMemo(
    () =>
      evaluerEssaiDejaUtiliseLocal({
        subscription: abonnement,
        history: historique,
        payments: paiements,
        serverEligibility: subscriptionSummary?.trialEligibility,
      }),
    [abonnement, historique, paiements, subscriptionSummary?.trialEligibility]
  );

  const etatActionForfait = useMemo(() => {
    const estGratuit = selectedPlanCode === 'gratuit_limite';
    const estActif = abonnement?.status === 'actif';
    const memeForfait = Boolean(estActif && !estGratuit && abonnement?.planCode === selectedPlanCode);
    const memeCycle = Boolean(memeForfait && abonnement?.billingCycle === selectedCycle);
    const changementCycleUniquement = Boolean(memeForfait && !memeCycle);

    const echeanceIso = estActif && abonnement ? obtenirDateEcheanceEffective(abonnement) : null;
    const echeanceMs = echeanceIso ? Date.parse(echeanceIso) : Number.NaN;
    const resteMs = Number.isNaN(echeanceMs) ? Number.NaN : echeanceMs - Date.now();
    const dansFenetreRenouvellement =
      Number.isNaN(resteMs) ? false : resteMs <= FENETRE_RENOUVELLEMENT_MS;
    const dejaActifPaye = Boolean(memeCycle && !dansFenetreRenouvellement);
    const renouvellementDisponible = Boolean(memeCycle && dansFenetreRenouvellement);
    const dateOuvertureRenouvellement = !Number.isNaN(echeanceMs)
      ? new Date(echeanceMs - FENETRE_RENOUVELLEMENT_MS).toLocaleDateString(
          langue === 'en' ? 'en-US' : langue === 'es' ? 'es-ES' : 'fr-FR',
          { timeZone: 'UTC' }
        )
      : '';

    return {
      dejaActifPaye,
      renouvellementDisponible,
      changementCycleUniquement,
      dateOuvertureRenouvellement,
      echeanceFormatee: echeanceIso ? formaterDateEcheance(echeanceIso) : '',
    };
  }, [abonnement, langue, selectedCycle, selectedPlanCode]);

  const gererChangementForfait = async () => {
    if (etatActionForfait.dejaActifPaye) {
      afficherNotification({
        title: 'Forfait déjà actif',
        description: etatActionForfait.echeanceFormatee
          ? `Ce forfait est déjà payé jusqu'au ${etatActionForfait.echeanceFormatee}. Le renouvellement sera ouvert 7 jours avant l'échéance.`
          : 'Ce forfait est déjà actif et payé pour la période en cours.',
        variant: 'info',
      });
      return;
    }
    const estGratuit = selectedPlanCode === 'gratuit_limite';
    const mod: ModaliteSouscription = estGratuit ? 'gratuit' : 'achat';
    const cycle: FrequenceFacturation = estGratuit
      ? 'aucun'
      : selectedCycle === 'annuel'
        ? 'annuel'
        : 'mensuel';

    if (!estGratuit && mod === 'achat' && devisSelection && !devisSelection.pricingConfigured) {
      afficherNotification({
        title: ab.errTarifNonConfigTitre,
        description: ab.errTarifNonConfigDesc,
        variant: 'erreur',
      });
      return;
    }

    const scopeIdempotence = JSON.stringify([
      activeCompanyId,
      selectedPlanCode,
      mod,
      cycle,
      mod === 'achat' ? selectedMethodCode : '',
    ]);
    const idempotencyKey = obtenirCleIdempotencePaiement(scopeIdempotence);

    setActionEnCours(true);
    try {
      const res = await changerForfaitOuFrequence({
        planCode: selectedPlanCode,
        modality: mod,
        billingCycle: cycle,
        idempotencyKey,
        ...(mod === 'achat' ? { paymentMethod: selectedMethodCode || undefined } : {}),
      });
      if (res.ok) {
        effacerCleIdempotencePaiement(scopeIdempotence);
      }
      if (res.ok && res.requiresPayment) {
        if (
          res.payment?.transactionReference &&
          (selectedMethodCode === 'carte_en_ligne' ||
            selectedMethodCode === 'paypal')
        ) {
          await preparerSessionPasserelleAction({
            transactionReference: res.payment?.transactionReference || '',
            paymentMethod: selectedMethodCode,
          });
        }
        setModifierForfaitOuvert(false);
        window.setTimeout(() => {
          blocPaiementRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 120);
      }
    } finally {
      setActionEnCours(false);
    }
  };

  const gererSoumissionPreuve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMethodCode) return;
    if (!paiementEnAttente) return;
    const refNet = proofReference.trim();
    if (refNet.length < 3) {
      afficherNotification({
        title: pda.refRequiseTitre,
        description: pda.refRequiseDesc,
        variant: 'erreur',
      });
      return;
    }
    setPreuveEnCours(true);
    try {
      const res = await soumettrePreuvePaiementAction({
        transactionReference: paiementEnAttente.transactionReference,
        paymentMethod: selectedMethodCode,
        proofReference: refNet,
        proofNote: proofNote.trim() || undefined,
        proofImageDataUrl: proofImageDataUrl || undefined,
      });
      if (res.ok && res.payment) {
        setProofImageDataUrl('');
        setRecuActif(construireDonneesRecu(res.payment, selectedMethodCode));
      }
    } finally {
      setPreuveEnCours(false);
    }
  };

  const gererConfirmationDev = async (outcome: 'REUSSI' | 'ECHOUE') => {
    if (!selectedMethodCode) return;
    if (!paiementEnAttente) return;
    setPreuveEnCours(true);
    try {
      const res = await confirmerPaiementDevAction({
        transactionReference: paiementEnAttente.transactionReference,
        outcome,
        reason: outcome === 'ECHOUE' ? ab.refusSimuleDev : undefined,
        paymentMethod: selectedMethodCode,
        proofReference: proofReference.trim() || undefined,
        proofNote: proofNote.trim() || undefined,
      });
      if (res.ok && outcome === 'REUSSI' && res.payment) {
        setRecuActif(construireDonneesRecu(res.payment, selectedMethodCode));
      }
    } finally {
      setPreuveEnCours(false);
    }
  };

  const gererEnregistrementTarifs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!estAdminPlateforme) {
      afficherNotification({
        title: pda.actionNonAutoriseeTitre,
        description: pda.actionNonAutoriseeDesc,
        variant: 'erreur',
      });
      return;
    }
    const mensuel = versCentimes(Math.max(0, Number(tarifMensuelUnite) || 0), tarifDevise);
    const annuel = versCentimes(Math.max(0, Number(tarifAnnuelUnite) || 0), tarifDevise);
    setTarifEnCours(true);
    try {
      await mettreAJourTarifPlanAction('pro', {
        monthlyPriceCents: mensuel,
        annualPriceCents: annuel,
        currency: tarifDevise,
      });
    } finally {
      setTarifEnCours(false);
    }
  };

  const apercuEconomieAnnuelle = useMemo(() => {
    const m = versCentimes(Math.max(0, Number(tarifMensuelUnite) || 0), tarifDevise);
    const a = versCentimes(Math.max(0, Number(tarifAnnuelUnite) || 0), tarifDevise);
    if (m > 0 && a > 0 && a < m * 12) {
      const diff = m * 12 - a;
      return {
        cents: diff,
        percent: Math.round((diff / (m * 12)) * 100),
      };
    }
    return null;
  }, [tarifMensuelUnite, tarifAnnuelUnite, tarifDevise]);

  return (
    <div className="space-y-6">
      <EntetePage
        title={ab.titre}
        subtitle={t('abonnementPage.sousTitre', { nom: entreprise.settings.name })}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <BoutonSecondaire onClick={() => setModaleDonOuverte(true)}>
              <Heart className="w-3.5 h-3.5 text-rose-600" /> {pd.faireUnDon}
            </BoutonSecondaire>
            <BoutonSecondaire onClick={() => void rafraichirMonAbonnement()}>
              <RefreshCw className="w-3.5 h-3.5" /> {ab.actualiserEtatServeur}
            </BoutonSecondaire>
          </div>
        }
      />

      {/* Bannières d'état critiques */}
      {abonnement?.status === 'expire' && (
        <div className="p-4 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/35 text-xs text-red-900 dark:text-red-200 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-bold text-sm">{ab.banExpireTitre}</div>
            <p>
              <strong>{ab.banExpireDesc1}</strong> {ab.banExpireDesc2}
            </p>
          </div>
        </div>
      )}

      {alerteEssai.isWarning && alerteEssai.message && (
        <div className="p-4 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 text-xs text-amber-900 dark:text-amber-100 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold text-sm">{ab.banEssaiTitre}</div>
            <p className="mt-0.5">{alerteEssai.message}</p>
          </div>
        </div>
      )}

      {(abonnement?.status === 'en_attente_paiement' || abonnement?.pendingUpgradePlanCode) && (
        <div className="p-4 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 text-xs text-amber-900 dark:text-amber-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <CreditCard className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-sm">{ab.banPaiementAttenteTitre}</div>
              <p className="mt-0.5">
                {abonnement.pendingUpgradePlanCode
                  ? t('abonnementPage.banUpgradeAttente', {
                      plan: nomForfaitEnAttente,
                      cycle: libelleCycle(ab, abonnement.pendingUpgradeCycle),
                    })
                  : ab.banSouscriptionAttente}
              </p>
            </div>
          </div>
          {estProprietaire && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {confirmAnnulChangement ? (
                <>
                  <button
                    type="button"
                    disabled={annulChangementEnCours}
                    onClick={() =>
                      void gererAnnulerChangementEnAttente(paiementEnAttente?.transactionReference)
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <X className="w-3.5 h-3.5" />
                    {annulChangementEnCours
                      ? ab.annulerDemandeEnCours
                      : ab.annulerDemandeConfirmBtn}
                  </button>
                  <BoutonSecondaire
                    disabled={annulChangementEnCours}
                    onClick={() => setConfirmAnnulChangement(false)}
                  >
                    {ab.annulerDemandeConserverBtn}
                  </BoutonSecondaire>
                </>
              ) : (
                <BoutonSecondaire
                  disabled={annulChangementEnCours}
                  onClick={() => setConfirmAnnulChangement(true)}
                >
                  <X className="w-3.5 h-3.5" /> {ab.annulerDemandeBtn}
                </BoutonSecondaire>
              )}
            </div>
          )}
        </div>
      )}

      {dernierPaiementRefuse && (
        <div className="p-4 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/35 text-xs text-rose-900 dark:text-rose-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-sm">{ab.banPaiementRefuseTitre}</div>
              <p className="mt-0.5">
                {t('abonnementPage.banPaiementRefuseDesc', {
                  ref: dernierPaiementRefuse.transactionReference,
                  montant: formaterMontantAbonnement(
                    dernierPaiementRefuse.amountCents,
                    dernierPaiementRefuse.currency
                  ),
                  motif: dernierPaiementRefuse.failureReason
                    ? ` (${dernierPaiementRefuse.failureReason})`
                    : '',
                })}
              </p>
            </div>
          </div>
          {estProprietaire && (
            <BoutonPrincipal
              disabled={!selectedMethodCode || actionEnCours}
              onClick={() => void gererNouvelleTentativePaiement()}
            >
              <RefreshCw className="w-3.5 h-3.5" /> {ab.reessayerPaiement}
            </BoutonPrincipal>
          )}
        </div>
      )}

      {/* KPI Résumé */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <CarteStatistique
          label={ab.kpiForfaitActif}
          value={libelleForfaitLocalise(
            dict.abonnementSelecteur.plansDefaults,
            abonnement?.planCode || planActuel?.code,
            abonnement?.planNameSnapshot || planActuel?.name
          )}
          meta={
            abonnement?.modality === 'essai' && dureeEssaiJours > 0
              ? t('abonnementPage.modEssaiJours', { duree: dureeEssaiTexte })
              : libelleModalite(ab, abonnement?.modality)
          }
          tone={abonnement?.status === 'expire' ? 'danger' : 'positive'}
        />
        <CarteStatistique
          label={ab.kpiFreqTarif}
          value={
            planActuel?.isFree
              ? `0 ${planActuel.currency}`
              : abonnement && abonnement.unitPriceCentsSnapshot > 0
                ? formaterMontantAbonnement(
                    abonnement.unitPriceCentsSnapshot,
                    abonnement.currencySnapshot
                  )
                : ab.tarifAConfigurer
          }
          meta={t('abonnementPage.cycleMeta', {
            cycle: libelleCycle(ab, abonnement?.billingCycle),
          })}
        />
        <CarteStatistique
          label={
            abonnement?.status === 'essai' ? ab.kpiFinEssai : ab.kpiProchaineEcheance
          }
          value={
            abonnement?.status === 'essai'
              ? formaterDateEcheance(abonnement.trialEndAt)
              : formaterDateEcheance(
                  abonnement?.currentPeriodEnd || abonnement?.nextBillingAt
                )
          }
          meta={t('abonnementPage.demarreLe', {
            date: formaterDateTimeFr(abonnement?.startedAt),
          })}
          tone={alerteEssai.isWarning ? 'warning' : 'neutral'}
        />
        <CarteStatistique
          label={ab.kpiUtilisateursActifs}
          value={
            limiteUtilisateurs.maxUsers !== null
              ? `${limiteUtilisateurs.currentActiveUsers} / ${limiteUtilisateurs.maxUsers}`
              : `${limiteUtilisateurs.currentActiveUsers} / ${ab.illimite}`
          }
          meta={
            limiteUtilisateurs.allowed ? ab.quotaDisponible : ab.limiteAtteinte
          }
          tone={limiteUtilisateurs.allowed ? 'neutral' : 'warning'}
        />
      </div>

      {/* Paiement en attente / Finalisation avec mise en page 2 colonnes façon checkout sécurisé */}
      {blocPaiementVisible && (
        <div ref={blocPaiementRef} className="space-y-4">
          {/* En-tête de section + bande des moyens de paiement acceptés */}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                {ab.cartePaiementTitre}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                {pda.cartePaiementSousTitre}
              </p>
            </div>
            <BandeauMethodesAcceptees
              size="xs"
              align="end"
              className="shrink-0 lg:max-w-[380px]"
            />
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
            {/* Barre supérieure du checkout sécurisé */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 min-w-0">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {t('paiementsEtDons.paiementSecuriseEnTete', {
                    platform: plateforme.platformName || 'ClairLivre',
                  })}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="hidden md:inline font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {typeof window !== 'undefined'
                    ? `${window.location.host}/abonnement/payer`
                    : 'checkout/payer'}
                </span>
                {paiementEnAttente && (
                  <BoutonSecondaire
                    onClick={() => setRecuActif(construireDonneesRecu(paiementEnAttente))}
                  >
                    <Download className="w-3.5 h-3.5" /> {pd.recuCourt}
                  </BoutonSecondaire>
                )}
                <BoutonSecondaire onClick={() => void rafraichirMonAbonnement()}>
                  <RefreshCw className="w-3.5 h-3.5" /> {ab.verifierStatut}
                </BoutonSecondaire>
                {estProprietaire && paiementEnAttente && (
                  confirmAnnulChangement ? (
                    <button
                      type="button"
                      disabled={annulChangementEnCours}
                      onClick={() =>
                        void gererAnnulerChangementEnAttente(paiementEnAttente.transactionReference)
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      {annulChangementEnCours
                        ? ab.annulerDemandeEnCours
                        : ab.annulerDemandeConfirmBtn}
                    </button>
                  ) : (
                    <BoutonSecondaire
                      disabled={annulChangementEnCours}
                      onClick={() => setConfirmAnnulChangement(true)}
                    >
                      <X className="w-3.5 h-3.5" /> {ab.annulerDemandeBtn}
                    </BoutonSecondaire>
                  )
                )}
              </div>
            </div>

            <div className="text-xs">
              {paiementEnAttente && conversionAttente ? (
                <>
                  <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
                    {/* Colonne gauche : Récapitulatif + Carte / Coordonnées */}
                    <div className="lg:col-span-5 p-4 sm:p-6 lg:p-8 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30 flex flex-col justify-between gap-5 min-w-0">
                      <div className="space-y-5">
                        <div className="space-y-3.5">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-1 min-w-0">
                              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                {ab.referenceTransaction}
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">
                                  {paiementEnAttente.transactionReference}
                                </span>
                                <BoutonCopier valeur={paiementEnAttente.transactionReference} compact />
                              </div>
                            </div>
                            <BadgeStatut status={paiementEnAttente.status} />
                          </div>

                          <dl className="space-y-2.5 pt-3.5 border-t border-slate-200 dark:border-slate-800 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <dt className="text-slate-500 dark:text-slate-400">
                                {ab.forfaitViseLabel}
                              </dt>
                              <dd className="font-semibold text-slate-900 dark:text-slate-100 text-right">
                                {libelleForfaitLocalise(
                                  dict.abonnementSelecteur.plansDefaults,
                                  paiementEnAttente.planCode,
                                  paiementEnAttente.planNameSnapshot || paiementEnAttente.planName
                                )}{' '}
                                ({libelleCycle(ab, paiementEnAttente.billingCycle)})
                              </dd>
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <dt className="text-slate-500 dark:text-slate-400">
                                {pda.moyenSelectionne}
                              </dt>
                              <dd className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                                <LogoMoyenPaiement moyen={moyenSelectionne} taille="xs" />
                                <span className="truncate">{moyenSelectionne.name}</span>
                              </dd>
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <dt className="text-slate-500 dark:text-slate-400">
                                {pd.tauxChangeApplique}
                              </dt>
                              <dd className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-200">
                                {conversionAttente.convertedCurrency.toUpperCase() ===
                                paiementEnAttente.currency.toUpperCase()
                                  ? ab.memeDeviseLabel
                                  : moyenSelectionne.rateDisplay}
                              </dd>
                            </div>

                            <div className="flex items-baseline justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                              <dt className="font-bold text-sm text-slate-900 dark:text-slate-100">
                                {pd.montantAEnvoyer}
                              </dt>
                              <dd className="text-right">
                                <div className="font-mono tabular-nums font-bold text-lg text-emerald-700 dark:text-emerald-400">
                                  {formaterMontantDeviseSimple(
                                    conversionAttente.convertedAmountCents,
                                    conversionAttente.convertedCurrency,
                                    langue
                                  )}
                                </div>
                                {conversionAttente.convertedCurrency.toUpperCase() !==
                                  paiementEnAttente.currency.toUpperCase() && (
                                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                    {pd.baseLabel} :{' '}
                                    {formaterMontantAbonnement(
                                      paiementEnAttente.amountCents,
                                      paiementEnAttente.currency
                                    )}
                                  </div>
                                )}
                              </dd>
                            </div>
                          </dl>
                        </div>

                        {paiementEnAttente.status === 'EN_VERIFICATION' && (
                          <div className="p-3.5 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/35 text-sky-900 dark:text-sky-100 space-y-2.5">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <CheckCircle2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                              <div className="min-w-0">
                                <div className="font-bold">{pda.preuveTransmiseTitre}</div>
                                <div className="text-[11px] mt-0.5 text-sky-800 dark:text-sky-200">
                                  {pda.moyenCol} :{' '}
                                  <strong>
                                    {trouverMoyenPaiement(paiementEnAttente.paymentMethod, langue)
                                      ?.name ||
                                      paiementEnAttente.provider ||
                                      moyenSelectionne.name}
                                  </strong>{' '}
                                  · {pd.refCourte}{' '}
                                  <code className="px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-900 font-mono font-bold">
                                    {paiementEnAttente.proofReference ||
                                      paiementEnAttente.providerTransactionId}
                                  </code>
                                  {paiementEnAttente.proofSubmittedAt && (
                                    <span>
                                      {' '}
                                      ·{' '}
                                      {t('paiementsEtDons.abonnement.envoyeeLe', {
                                        date: formaterDateTimeFr(paiementEnAttente.proofSubmittedAt),
                                      })}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                            <BoutonSecondaire
                              onClick={() => setRecuActif(construireDonneesRecu(paiementEnAttente))}
                            >
                              <Receipt className="w-3.5 h-3.5" /> {pd.voirRecu}
                            </BoutonSecondaire>
                          </div>
                        )}

                        {selectedMethodCode &&
                          (estMoyenEnLigne ? (
                            <ApercuCartePaiement
                              holderName={currentUserName || entreprise.settings.name}
                              mode={selectedMethodCode === 'paypal' ? 'paypal' : 'card'}
                            />
                          ) : (
                            <CarteCoordonneesMoyen
                              moyen={moyenSelectionne}
                              referenceMemo={paiementEnAttente.transactionReference}
                              convertedAmountCents={conversionAttente.convertedAmountCents}
                              convertedCurrency={conversionAttente.convertedCurrency}
                            />
                          ))}
                      </div>

                      <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 flex items-start gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <span>{pda.securitePciNote}</span>
                      </div>
                    </div>

                    {/* Colonne droite : 1. Informations client · 2. Mode de paiement · Action */}
                    <div className="lg:col-span-7 p-4 sm:p-6 lg:p-8 space-y-5 min-w-0">
                      <div className="space-y-2.5">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {pd.infosClientTitre}
                        </h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              {pd.nomCompletLabel}
                            </span>
                            <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/70 text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                              {currentUserName || entreprise.settings.name}
                            </div>
                          </div>
                          <div className="space-y-1">
                            <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              {pd.courrielLabel}
                            </span>
                            <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/70 text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                              {entreprise.settings.email || '—'}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            {pd.modePaiementTitre}
                          </h3>
                          <button
                            type="button"
                            onClick={() => setAfficherToutesCoordonnees((v) => !v)}
                            className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                          >
                            {afficherToutesCoordonnees
                              ? pd.masquerRepertoire
                              : pd.afficherToutesCoordonnees}
                          </button>
                        </div>

                        <GrilleMoyensPaiement
                          selectedCode={selectedMethodCode}
                          onSelect={setSelectedMethodCode}
                          baseAmountCents={paiementEnAttente.amountCents}
                          baseCurrency={paiementEnAttente.currency}
                          compact
                          inclureEnLigne
                        />

                        {afficherToutesCoordonnees && (
                          <RepertoireCoordonneesComplet
                            selectedCode={selectedMethodCode}
                            onSelectMethod={setSelectedMethodCode}
                          />
                        )}
                      </div>

                      {!selectedMethodCode ? (
                        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 text-xs font-semibold text-amber-800 dark:text-amber-200">
                          {ab.choisirMoyenAvantConfirmer}
                        </div>
                      ) : estMoyenEnLigne ? (
                        <div className="space-y-2.5">
                          <h3 className="font-bold text-slate-900 dark:text-slate-100">
                            {t('paiementsEtDons.abonnement.etape2EnLigneTitre', {
                              method: moyenSelectionne.name,
                            })}
                          </h3>
                          {estProprietaire ? (
                            <CheckoutPasserelleEnLigne
                              paiement={paiementEnAttente}
                              moyen={moyenSelectionne}
                              onlineGateways={subscriptionSummary?.onlineGateways}
                              requireServerConfirmation
                              verifyServerPayment={async () => {
                                const latest = await rafraichirMonAbonnement();
                                const paiementConfirme = latest?.payments.find(
                                  (p) =>
                                    p.transactionReference ===
                                    paiementEnAttente.transactionReference
                                );
                                if (paiementConfirme?.status === 'REUSSI') {
                                  setRecuActif(
                                    construireDonneesRecu(
                                      paiementConfirme,
                                      selectedMethodCode
                                    )
                                  );
                                  return true;
                                }
                                return false;
                              }}
                              onRefreshStatus={async () => {
                                await rafraichirMonAbonnement();
                              }}
                              onPaymentSettled={async (settled) => {
                                await rafraichirMonAbonnement();
                                if (settled && settled.status === 'REUSSI') {
                                  setRecuActif(construireDonneesRecu(settled, selectedMethodCode));
                                }
                              }}
                            />
                          ) : (
                            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 p-4 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
                              <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                              <span>{pda.securitePciNote}</span>
                            </div>
                          )}
                        </div>
                      ) : (
                        estProprietaire && (
                          <form
                            onSubmit={gererSoumissionPreuve}
                            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-4"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                              <h3 className="font-bold text-slate-900 dark:text-slate-100">
                                {pda.etape3Titre}
                              </h3>
                              <span className="font-mono tabular-nums text-sm font-bold text-emerald-700 dark:text-emerald-400">
                                {formaterMontantDeviseSimple(
                                  conversionAttente.convertedAmountCents,
                                  conversionAttente.convertedCurrency,
                                  langue
                                )}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                              {moyenSelectionne.instructions}
                            </p>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div>
                                <label
                                  htmlFor="preuve-reference"
                                  className="block font-semibold mb-1 text-slate-800 dark:text-slate-200"
                                >
                                  {pda.refLabel}
                                </label>
                                <input
                                  id="preuve-reference"
                                  type="text"
                                  required
                                  minLength={3}
                                  maxLength={120}
                                  value={proofReference}
                                  onChange={(e) => setProofReference(e.target.value)}
                                  placeholder={
                                    moyenSelectionne.code === 'moncash'
                                      ? 'MC-98234102'
                                      : moyenSelectionne.code === 'natcash_agent'
                                        ? 'NC-774512'
                                        : moyenSelectionne.code === 'zelle_usd'
                                          ? 'ZELLE-AB123456'
                                          : pda.refPlaceholderBord
                                  }
                                  className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                                />
                              </div>
                              <div>
                                <label
                                  htmlFor="preuve-note"
                                  className="block font-semibold mb-1 text-slate-800 dark:text-slate-200"
                                >
                                  {pda.noteLabel}
                                </label>
                                <input
                                  id="preuve-note"
                                  type="text"
                                  maxLength={500}
                                  value={proofNote}
                                  onChange={(e) => setProofNote(e.target.value)}
                                  placeholder={pda.notePlaceholder}
                                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                                />
                              </div>
                            </div>

                            <div>
                              <label
                                htmlFor="preuve-image"
                                className="block font-semibold mb-1 text-slate-800 dark:text-slate-200"
                              >
                                Capture du reçu ou bordereau (optionnel, JPG/PNG)
                              </label>
                              <div className="flex flex-wrap items-center gap-3">
                                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                                  <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>
                                    {proofImageDataUrl ? 'Changer la capture' : 'Joindre une image'}
                                  </span>
                                  <input
                                    id="preuve-image"
                                    type="file"
                                    accept="image/*"
                                    className="sr-only"
                                    onChange={async (e) => {
                                      const file = e.target.files?.[0];
                                      e.target.value = '';
                                      if (!file) return;
                                      setProofImageErr(null);
                                      try {
                                        const dataUrl = await compresserImagePreuve(file);
                                        setProofImageDataUrl(dataUrl);
                                      } catch (err) {
                                        setProofImageErr(
                                          err instanceof Error
                                            ? err.message
                                            : 'Erreur de lecture image.'
                                        );
                                      }
                                    }}
                                  />
                                </label>
                                {proofImageDataUrl && (
                                  <div className="flex items-center gap-2">
                                    <img
                                      src={proofImageDataUrl}
                                      alt="Preuve de paiement"
                                      className="w-12 h-12 rounded-md object-cover border border-slate-200 dark:border-slate-700"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => setProofImageDataUrl('')}
                                      className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                                    >
                                      Retirer
                                    </button>
                                  </div>
                                )}
                              </div>
                              {proofImageErr && (
                                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                                  {proofImageErr}
                                </p>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                              <BoutonSecondaire
                                onClick={() =>
                                  setRecuActif(
                                    construireDonneesRecu(
                                      {
                                        ...paiementEnAttente,
                                        paymentMethod: selectedMethodCode,
                                        proofReference:
                                          proofReference.trim() || paiementEnAttente.proofReference,
                                        proofNote: proofNote.trim() || paiementEnAttente.proofNote,
                                        convertedAmountCents: conversionAttente.convertedAmountCents,
                                        convertedCurrency: conversionAttente.convertedCurrency,
                                      },
                                      selectedMethodCode
                                    )
                                  )
                                }
                              >
                                <Download className="w-3.5 h-3.5" /> {pd.apercuRecu}
                              </BoutonSecondaire>
                              <BoutonPrincipal
                                type="submit"
                                disabled={preuveEnCours || !selectedMethodCode}
                              >
                                <Send className="w-3.5 h-3.5" />{' '}
                                {preuveEnCours
                                  ? pda.envoiEnCours
                                  : paiementEnAttente.status === 'EN_VERIFICATION'
                                    ? pda.majReference
                                    : pda.soumettreConfirmation}
                              </BoutonPrincipal>
                            </div>
                          </form>
                        )
                      )}
                    </div>
                  </div>

                  {/* Validation superadmin plateforme (approbation manuelle des preuves en production) */}
                  {estAdminPlateforme && (
                    <div className="mx-5 sm:mx-6 mb-5 p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/25 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                        {pda.superadminNote}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <BoutonPrincipal
                          disabled={preuveEnCours || !selectedMethodCode}
                          onClick={() =>
                            void validerPaiementAdminAction({
                              transactionReference: paiementEnAttente.transactionReference,
                              outcome: 'REUSSI',
                            })
                          }
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> {pda.validerActiverPro}
                        </BoutonPrincipal>
                        <BoutonSecondaire
                          disabled={preuveEnCours}
                          onClick={() =>
                            void validerPaiementAdminAction({
                              transactionReference: paiementEnAttente.transactionReference,
                              outcome: 'ECHOUE',
                              reason: pda.raisonRefusAdmin,
                            })
                          }
                        >
                          <X className="w-3.5 h-3.5" /> {pda.refuser}
                        </BoutonSecondaire>
                      </div>
                    </div>
                  )}

                  {/* Simulation dev / test (strictement désactivée en production côté serveur) */}
                  {estProprietaire && gateway.devSimulationAllowed && (
                    <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {ab.envDevActif}{' '}
                        {t('paiementsEtDons.abonnement.devSimDetail', {
                          method: moyenSelectionne.name,
                        })}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <BoutonPrincipal
                          disabled={preuveEnCours || !selectedMethodCode}
                          onClick={() => void gererConfirmationDev('REUSSI')}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> {ab.simulerPaiementReussi}
                        </BoutonPrincipal>
                        <BoutonSecondaire
                          disabled={preuveEnCours || !selectedMethodCode}
                          onClick={() => void gererConfirmationDev('ECHOUE')}
                        >
                          <X className="w-3.5 h-3.5" /> {ab.simulerPaiementEchec}
                        </BoutonSecondaire>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                estProprietaire && (
                  <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
                    {/* Colonne gauche : Aperçu forfait & sécurité */}
                    <div className="lg:col-span-5 p-4 sm:p-6 lg:p-8 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30 flex flex-col justify-between gap-5 min-w-0">
                      <div className="space-y-4">
                        <div className="space-y-2">
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {ab.forfaitViseLabel}
                          </div>
                          <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                            {libelleForfaitLocalise(
                              dict.abonnementSelecteur.plansDefaults,
                              ciblePaiementSansTransaction.planCode
                            )}{' '}
                            ({libelleCycle(ab, ciblePaiementSansTransaction.billingCycle)})
                          </div>
                          <div className="font-mono tabular-nums font-bold text-xl text-emerald-700 dark:text-emerald-400">
                            {formaterMontantAbonnement(
                              ciblePaiementSansTransaction.amountCents,
                              ciblePaiementSansTransaction.currency
                            )}
                          </div>
                        </div>

                        <ApercuCartePaiement
                          holderName={currentUserName || entreprise.settings.name}
                          mode={selectedMethodCode === 'paypal' ? 'paypal' : 'card'}
                        />
                      </div>

                      <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 flex items-start gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <span>{pda.securitePciNote}</span>
                      </div>
                    </div>

                    {/* Colonne droite : Informations client + Choix méthode + CTA */}
                    <div className="lg:col-span-7 p-4 sm:p-6 lg:p-8 space-y-5 min-w-0">
                      <div className="space-y-2.5">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {pd.infosClientTitre}
                        </h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              {pd.nomCompletLabel}
                            </span>
                            <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/70 text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                              {currentUserName || entreprise.settings.name}
                            </div>
                          </div>
                          <div className="space-y-1">
                            <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              {pd.courrielLabel}
                            </span>
                            <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/70 text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                              {entreprise.settings.email || '—'}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            {pd.modePaiementTitre}
                          </h3>
                          <button
                            type="button"
                            onClick={() => setAfficherToutesCoordonnees((v) => !v)}
                            className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                          >
                            {afficherToutesCoordonnees
                              ? pd.masquerRepertoire
                              : pd.afficherToutesCoordonnees}
                          </button>
                        </div>
                        <GrilleMoyensPaiement
                          selectedCode={selectedMethodCode}
                          onSelect={setSelectedMethodCode}
                          baseAmountCents={ciblePaiementSansTransaction.amountCents}
                          baseCurrency={ciblePaiementSansTransaction.currency}
                          inclureEnLigne
                        />
                      </div>

                      {selectedMethodCode && !estMoyenEnLigne && (() => {
                        const convCible = calculerConversionPaiement(
                          ciblePaiementSansTransaction.amountCents,
                          ciblePaiementSansTransaction.currency,
                          moyenSelectionne
                        );
                        return (
                          <CarteCoordonneesMoyen
                            moyen={moyenSelectionne}
                            convertedAmountCents={convCible.convertedAmountCents}
                            convertedCurrency={convCible.convertedCurrency}
                          />
                        );
                      })()}

                      {afficherToutesCoordonnees && (
                        <RepertoireCoordonneesComplet
                          selectedCode={selectedMethodCode}
                          onSelectMethod={setSelectedMethodCode}
                        />
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-md">
                          {dernierPaiementRefuse
                            ? ab.aucuneTentativeActiveRefuse
                            : ab.aucuneTentativeActive}
                        </p>
                        <BoutonPrincipal
                          disabled={!selectedMethodCode}
                          onClick={() =>
                            void initierPaiementAbonnementAction({
                              planCode: ciblePaiementSansTransaction.planCode,
                              billingCycle: ciblePaiementSansTransaction.billingCycle,
                              paymentMethod: selectedMethodCode,
                            })
                          }
                        >
                          <CreditCard className="w-3.5 h-3.5" />{' '}
                          {dernierPaiementRefuse ? ab.reessayerPaiement : ab.initierPaiement}
                        </BoutonPrincipal>
                      </div>
                    </div>
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* Détails de l'abonnement & droits inclus */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Carte
          className="lg:col-span-5"
          title={ab.detailsAbonnementTitre}
          action={abonnement && <BadgeStatut status={abonnement.status} />}
        >
          <div className="space-y-3 text-xs">
            <dl className="space-y-2">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">{ab.entrepriseLabel}</dt>
                <dd className="font-semibold text-slate-900 dark:text-slate-100">
                  {entreprise.settings.name}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">{ab.codeForfaitLabel}</dt>
                <dd className="font-mono text-slate-900 dark:text-slate-100">
                  {abonnement?.planCode || 'pro'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">{ab.modaliteLabel}</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100">
                  {libelleModalite(ab, abonnement?.modality)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">{ab.frequenceLabel}</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100">
                  {libelleCycle(ab, abonnement?.billingCycle)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">
                  {ab.renouvellementAutoLabel}
                </dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100">
                  {planActuel?.isFree
                    ? ab.nonApplicableGratuit
                    : abonnement?.cancelAtPeriodEnd
                      ? ab.annuleFinPeriode
                      : abonnement?.autoRenew
                        ? ab.actif
                        : ab.desactive}
                </dd>
              </div>
            </dl>

            {estProprietaire &&
              abonnement &&
              !planActuel?.isFree &&
              abonnement.status === 'actif' && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                  <BoutonSecondaire
                    onClick={() =>
                      void basculerRenouvellementAuto(!abonnement.cancelAtPeriodEnd)
                    }
                  >
                    {abonnement.cancelAtPeriodEnd
                      ? ab.reactiverRenouvellement
                      : ab.annulerRenouvellement}
                  </BoutonSecondaire>
                </div>
              )}
          </div>
        </Carte>

        <Carte
          className="lg:col-span-7"
          title={ab.perimetreTitre}
          subtitle={ab.perimetreSousTitre}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            {modulesAcces.map((m) => (
              <div
                key={m.nom}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800"
              >
                <span className="text-slate-700 dark:text-slate-200">{m.nom}</span>
                {m.actif ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold shrink-0">
                    <Check className="w-3.5 h-3.5" /> {ab.inclus}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 font-medium shrink-0">
                    <Lock className="w-3.5 h-3.5" /> {ab.verrouille}
                  </span>
                )}
              </div>
            ))}
          </div>
        </Carte>
      </div>

      {/* Changer de forfait ou fréquence */}
      {estProprietaire && (
        <Carte
          title={ab.changerForfaitTitre}
          subtitle={ab.changerForfaitSousTitre}
          action={
            blocPaiementVisible && modifierForfaitOuvert ? (
              <BoutonSecondaire onClick={() => setModifierForfaitOuvert(false)}>
                {ab.masquerSelecteur}
              </BoutonSecondaire>
            ) : undefined
          }
        >
          {blocPaiementVisible && !modifierForfaitOuvert ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-bold text-slate-900 dark:text-slate-100">
                  <span>{ab.paiementEnCoursBlocTitre}</span>
                  {paiementEnAttente?.transactionReference && (
                    <code className="px-2 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 font-mono text-[11px]">
                      {paiementEnAttente.transactionReference}
                    </code>
                  )}
                </div>
                <p className="text-slate-600 dark:text-slate-300">{ab.paiementEnCoursBlocDesc}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <BoutonPrincipal onClick={scrollerVersBlocPaiement}>
                  <ArrowUp className="w-3.5 h-3.5" /> {ab.finaliserPaiementCiDessus}
                </BoutonPrincipal>
                <BoutonSecondaire onClick={() => setModifierForfaitOuvert(true)}>
                  {ab.modifierForfaitBouton}
                </BoutonSecondaire>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <SelecteurForfaitSouscription
                mode="gestion"
                plans={plansCatalogue}
                currentSubscription={abonnement}
                currentHistory={historique}
                currentPayments={paiements}
                trialEligibility={eligibiliteEssaiDossier}
                dejaActifPaye={etatActionForfait.dejaActifPaye}
                selectedPlanCode={selectedPlanCode}
                selectedModality={selectedModality}
                selectedCycle={selectedCycle}
                onChangePlan={setSelectedPlanCode}
                onChangeModality={setSelectedModality}
                onChangeCycle={setSelectedCycle}
                onQuoteChange={setDevisSelection}
              />

              {selectedPlanCode !== 'gratuit_limite' &&
                selectedModality === 'achat' &&
                !etatActionForfait.dejaActifPaye &&
                !etatActionForfait.changementCycleUniquement && (
                !blocPaiementVisible ? (
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      {ab.choisirMoyenAvantContinuer}
                    </div>
                    <GrilleMoyensPaiement
                      selectedCode={selectedMethodCode}
                      onSelect={setSelectedMethodCode}
                      baseAmountCents={devisSelection?.immediateAmountCents || 0}
                      baseCurrency={devisSelection?.currency || planActuel?.currency || 'USD'}
                      inclureEnLigne
                    />
                  </div>
                ) : selectedMethodCode ? (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <LogoMoyenPaiement moyen={moyenSelectionne} taille="xs" />
                      <div className="min-w-0">
                        <span className="text-slate-500 dark:text-slate-400">
                          {ab.moyenPaiementSyncLabel}{' '}
                        </span>
                        <strong className="text-slate-900 dark:text-slate-100">
                          {moyenSelectionne.name}
                        </strong>
                        {devisSelection && devisSelection.immediateAmountCents > 0 && (() => {
                          const conv = calculerConversionPaiement(
                            devisSelection.immediateAmountCents,
                            devisSelection.currency,
                            moyenSelectionne
                          );
                          return conv.convertedCurrency.toUpperCase() !==
                            devisSelection.currency.toUpperCase() ? (
                            <span className="ml-2 font-mono text-emerald-700 dark:text-emerald-400 font-semibold">
                              (→{' '}
                              {formaterMontantDeviseSimple(
                                conv.convertedAmountCents,
                                conv.convertedCurrency,
                                langue
                              )}
                              )
                            </span>
                          ) : null;
                        })()}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={scrollerVersBlocPaiement}
                      className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
                    >
                      <ArrowUp className="w-3.5 h-3.5" /> {ab.changerMoyenCiDessus}
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-100">
                    <span className="font-medium">{ab.selectionnerMoyenCiDessus}</span>
                    <BoutonSecondaire onClick={scrollerVersBlocPaiement}>
                      <ArrowUp className="w-3.5 h-3.5" /> {ab.choisirCiDessus}
                    </BoutonSecondaire>
                  </div>
                )
              )}

              {etatActionForfait.dejaActifPaye && (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 px-3.5 py-2.5 flex items-center gap-2 text-xs text-emerald-900 dark:text-emerald-100">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    Votre forfait est déjà actif et réglé
                    {etatActionForfait.echeanceFormatee
                      ? ` jusqu’au ${etatActionForfait.echeanceFormatee}`
                      : ''}
                    . Le renouvellement sera disponible 7 jours avant l’échéance
                    {etatActionForfait.dateOuvertureRenouvellement
                      ? ` (à partir du ${etatActionForfait.dateOuvertureRenouvellement})`
                      : ''}
                    .
                  </span>
                </div>
              )}

              <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  {ab.noteConservationDonnees}
                </span>
                <BoutonPrincipal
                  disabled={
                    actionEnCours ||
                    etatActionForfait.dejaActifPaye ||
                    (selectedPlanCode === 'gratuit_limite' && !eligibiliteEssaiDossier.eligible) ||
                    (selectedPlanCode !== 'gratuit_limite' &&
                      !etatActionForfait.changementCycleUniquement &&
                      (Boolean(devisSelection && !devisSelection.pricingConfigured) ||
                        !selectedMethodCode))
                  }
                  onClick={() => void gererChangementForfait()}
                >
                  {actionEnCours
                    ? ab.traitementEnCours
                    : etatActionForfait.dejaActifPaye
                      ? 'Forfait déjà actif'
                      : etatActionForfait.changementCycleUniquement
                        ? 'Changer la fréquence'
                        : etatActionForfait.renouvellementDisponible
                          ? 'Renouveler mon forfait'
                          : selectedPlanCode === 'gratuit_limite'
                            ? ab.passerGratuitLimite
                            : ab.validerPasserPaiement}
                </BoutonPrincipal>
              </div>
            </div>
          )}
        </Carte>
      )}

      {/* Configuration des tarifs commerciaux — strictement modifiable par le superadmin plateforme */}
      {(estProprietaire || estAdminPlateforme) && (
        <Carte
          title={ab.configTarifsTitre}
          subtitle={
            estAdminPlateforme
              ? ab.configTarifsSousTitre
              : pda.tarifsLectureSeuleSousTitre
          }
          action={
            estAdminPlateforme ? (
              <Settings className="w-4 h-4 text-emerald-600" />
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                <Lock className="w-3 h-3" /> {pda.tarifsLectureSeuleBadge}
              </span>
            )
          }
        >
          <form onSubmit={gererEnregistrementTarifs} className="space-y-4 text-xs">
            {!estAdminPlateforme && (
              <div className="px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 text-[11px] text-slate-600 dark:text-slate-300 flex items-start gap-2">
                <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                <span>{pda.tarifsVerrouillesNote}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label htmlFor="tarif-mensuel" className="block font-semibold mb-1">
                  {t('abonnementPage.tarifMensuelLabel', { dev: tarifDevise })}
                </label>
                <input
                  id="tarif-mensuel"
                  type="number"
                  min={0}
                  disabled={!estAdminPlateforme}
                  readOnly={!estAdminPlateforme}
                  step={
                    obtenirDecimalesDevise(tarifDevise) === 0
                      ? '1'
                      : obtenirDecimalesDevise(tarifDevise) === 3
                        ? '0.001'
                        : '0.01'
                  }
                  value={tarifMensuelUnite}
                  onChange={(e) => {
                    if (estAdminPlateforme) setTarifMensuelUnite(e.target.value);
                  }}
                  className={`w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 ${
                    estAdminPlateforme
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100'
                      : 'bg-slate-100 dark:bg-slate-900/70 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                  }`}
                />
              </div>
              <div>
                <label htmlFor="tarif-annuel" className="block font-semibold mb-1">
                  {t('abonnementPage.tarifAnnuelLabel', { dev: tarifDevise })}
                </label>
                <input
                  id="tarif-annuel"
                  type="number"
                  min={0}
                  disabled={!estAdminPlateforme}
                  readOnly={!estAdminPlateforme}
                  step={
                    obtenirDecimalesDevise(tarifDevise) === 0
                      ? '1'
                      : obtenirDecimalesDevise(tarifDevise) === 3
                        ? '0.001'
                        : '0.01'
                  }
                  value={tarifAnnuelUnite}
                  onChange={(e) => {
                    if (estAdminPlateforme) setTarifAnnuelUnite(e.target.value);
                  }}
                  className={`w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 ${
                    estAdminPlateforme
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100'
                      : 'bg-slate-100 dark:bg-slate-900/70 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                  }`}
                />
              </div>
              <div>
                <label htmlFor="tarif-devise" className="block font-semibold mb-1">
                  {ab.deviseFacturationLabel}
                </label>
                <select
                  id="tarif-devise"
                  disabled={!estAdminPlateforme}
                  value={tarifDevise}
                  onChange={(e) => {
                    if (estAdminPlateforme) setTarifDevise(e.target.value as CodeDevise);
                  }}
                  className={`w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 ${
                    estAdminPlateforme
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100'
                      : 'bg-slate-100 dark:bg-slate-900/70 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                  }`}
                >
                  {listerDevises().map((d) => (
                    <option key={d.code} value={d.code}>
                      {libelleDeviseSelonLangue(d.code, langue)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {apercuEconomieAnnuelle ? (
                  <span>
                    {ab.economieAnnuelleCalculee}{' '}
                    <strong className="font-mono text-emerald-700 dark:text-emerald-400">
                      {formaterMontantAbonnement(apercuEconomieAnnuelle.cents, tarifDevise)} (-
                      {apercuEconomieAnnuelle.percent} %)
                    </strong>
                  </span>
                ) : (
                  <span>{ab.aucuneRemiseAnnuelle}</span>
                )}
              </div>
              {estAdminPlateforme && (
                <BoutonPrincipal type="submit" disabled={tarifEnCours}>
                  {tarifEnCours ? ab.enregistrement : ab.enregistrerTarifs}
                </BoutonPrincipal>
              )}
            </div>
          </form>
        </Carte>
      )}

      {/* Historique des paiements & journal des événements */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Carte
          className="lg:col-span-6"
          title={ab.historiquePaiementsTitre}
          subtitle={t('abonnementPage.historiquePaiementsSousTitre', {
            count: paiements.length,
          })}
        >
          {paiements.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
              {ab.aucunPaiementEnregistre}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-3 font-medium">{ab.colReference}</th>
                    <th className="py-2 pr-3 font-medium">{pda.moyenCol}</th>
                    <th className="py-2 pr-3 font-medium text-right">{ab.colMontant}</th>
                    <th className="py-2 pr-2 font-medium">{ab.colStatut}</th>
                    <th className="py-2 font-medium text-right">{pd.recuCourt}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {paiements.map((p) => {
                    const moyenLigne = trouverMoyenPaiement(
                      p.paymentMethod || p.gatewayCode || p.provider,
                      langue
                    );
                    return (
                      <tr key={p.id}>
                        <td className="py-2.5 pr-3 font-mono text-slate-900 dark:text-slate-100">
                          <div className="font-semibold">{p.transactionReference}</div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            {formaterDateTimeFr(p.createdAt)} · {libelleCycle(ab, p.billingCycle)}
                          </div>
                          {(p.proofReference || p.providerTransactionId) && (
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {pd.refCourte} : {p.proofReference || p.providerTransactionId}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 pr-3">
                          {moyenLigne ? (
                            <div className="flex items-center gap-2">
                              <LogoMoyenPaiement moyen={moyenLigne} taille="xs" />
                              <div>
                                <div className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                  {moyenLigne.name}
                                </div>
                                {moyenLigne.flowType !== 'manual_proof' ? (
                                  <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                    {(p.cardBrand || p.cardLast4 || p.walletType) ? (
                                      <span className="text-[10px] font-mono text-slate-600 dark:text-slate-300">
                                        {[
                                          p.cardBrand ? p.cardBrand.toUpperCase() : '',
                                          p.cardLast4 ? `•••• ${p.cardLast4}` : '',
                                          p.walletType === 'apple_pay'
                                            ? 'Apple Pay'
                                            : p.walletType === 'google_pay'
                                              ? 'Google Pay'
                                              : '',
                                        ]
                                          .filter(Boolean)
                                          .join(' · ')}
                                      </span>
                                    ) : (
                                      moyenLigne.acceptedBrands && (
                                        <BadgesReseauxPaiement
                                          brands={moyenLigne.acceptedBrands}
                                          size="xs"
                                        />
                                      )
                                    )}
                                  </div>
                                ) : (
                                  <div className="text-[10px] font-mono text-slate-500">
                                    {moyenLigne.rateDisplay}
                                  </div>
                                )}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-500 dark:text-slate-400 text-[11px]">
                              {p.provider && p.provider !== 'non_configuree'
                                ? p.provider
                                : pd.aChoisir}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {formaterMontantAbonnement(p.amountCents, p.currency)}
                          </div>
                          {typeof p.convertedAmountCents === 'number' &&
                            p.convertedAmountCents > 0 &&
                            p.convertedCurrency &&
                            p.convertedCurrency !== p.currency && (
                              <div className="text-[10px] text-emerald-700 dark:text-emerald-400">
                                {formaterMontantDeviseSimple(
                                  p.convertedAmountCents,
                                  p.convertedCurrency,
                                  langue
                                )}
                              </div>
                            )}
                        </td>
                        <td className="py-2.5 pr-2">
                          <BadgeStatut status={p.status} />
                          {(p.status === 'ECHOUE' || p.status === 'REMBOURSE') &&
                            (p.refundReason || p.failureReason) && (
                              <div className="mt-1 text-[10px] text-red-700 dark:text-red-400 max-w-[180px]">
                                {p.refundReason || p.failureReason}
                              </div>
                            )}
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setRecuActif(construireDonneesRecu(p))}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title={pd.voirOuTelechargerRecu}
                          >
                            <Download className="w-3 h-3" /> {pd.recuCourt}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Carte>

        <Carte
          className="lg:col-span-6"
          title={ab.journalEvenementsTitre}
          subtitle={t('abonnementPage.journalEvenementsSousTitre', {
            count: historique.length,
          })}
        >
          {historique.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
              {ab.aucunEvenement}
            </p>
          ) : (
            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1 text-xs">
              {historique.map((ev) => (
                <div
                  key={ev.id}
                  className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {ev.reason || ev.action}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                      {formaterDateTimeFr(ev.createdAt)}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-2">
                    <span>{t('abonnementPage.parActeur', { nom: ev.actorName })}</span>
                    {ev.newPlanCode && (
                      <span>{t('abonnementPage.evtForfait', { code: ev.newPlanCode })}</span>
                    )}
                    {ev.newStatus && (
                      <span>
                        {t('abonnementPage.evtStatut', {
                          statut:
                            (dict.statuts as Record<string, string>)[ev.newStatus] ||
                            ev.newStatus,
                        })}
                      </span>
                    )}
                    {ev.amountCents > 0 && (
                      <span className="font-mono tabular-nums">
                        · {formaterMontantAbonnement(ev.amountCents, ev.currency)}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Carte>
      </div>

      {/* Modale d'aperçu & téléchargement de reçu */}
      <ApercuRecuPaiementModal
        donnees={recuActif}
        onClose={() => setRecuActif(null)}
      />

      {/* Modale de don avec logos dédiés et coordonnées copiables */}
      <ModaleDonPlateforme
        open={modaleDonOuverte}
        onClose={() => setModaleDonOuverte(false)}
        platformName={plateforme.platformName || 'ClairLivre'}
        defaultDonorName={currentUserName || ''}
        companyName={entreprise.settings.name}
      />
    </div>
  );
}
