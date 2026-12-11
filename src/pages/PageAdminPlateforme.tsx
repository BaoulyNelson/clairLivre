// ============================================================================
// CONSOLE D'ADMINISTRATION GÉNÉRALE DE LA PLATEFORME (SUPERUTILISATEUR)
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  KeyRound,
  LayoutDashboard,
  Lock,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { ChampMotDePasse } from '../composants/interface/ChampMotDePasse';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  CarteStatistique,
  EntetePage,
  Modale,
  OngletsSegmentes,
} from '../composants/interface/ComposantsCommuns';
import {
  libelleDeviseSelonLangue,
  listerDevises,
  obtenirDecimalesDevise,
} from '../configuration/devises';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { obtenirUrlAdminDjango } from '../services/clientApi';
import { formaterMontantAbonnement } from '../services/serviceAbonnement';
import { utiliserTraduction } from '../traductions';
import type {
  CodeDevise,
  EntrepriseResumePlateforme,
  PlanAbonnement,
  UtilisateurResumePlateforme,
} from '../types/comptabilite';
import { IndicateurRobustesseMotDePasse } from '../composants/interface/IndicateurRobustesseMotDePasse';
import { estimerTailleDataUrlKo, preparerLogoDataUrl } from '../utilitaires/imageProfil';
import { depuisCentimes, formaterDateLongue, versCentimes } from '../utilitaires/monnaie';
import {
  evaluerRobustesseMotDePasse,
  genererMotDePasseSecurise,
} from '../utilitaires/validationMotDePasse';

function formaterDateCourte(iso?: string | null): string {
  if (!iso) return '—';
  return formaterDateLongue(iso);
}

function horodatageChrono(iso?: string | null): number | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : null;
}

function comparerChronologie(
  ordre: 'desc' | 'asc',
  dateA?: string | null,
  dateB?: string | null,
  fallback = 0
): number {
  const ta = horodatageChrono(dateA);
  const tb = horodatageChrono(dateB);
  if (ta !== null && tb !== null && ta !== tb) {
    return ordre === 'desc' ? tb - ta : ta - tb;
  }
  if ((ta !== null) !== (tb !== null)) {
    return tb !== null ? 1 : -1;
  }
  return fallback;
}

function EditeurPlanPlateforme({
  plan,
  platformDefaultCurrency,
  onSave,
}: {
  plan: PlanAbonnement;
  platformDefaultCurrency: CodeDevise;
  onSave: (code: string, partiel: Partial<PlanAbonnement>) => Promise<{ ok: boolean; error?: string }>;
}) {
  const { langue, dict, t } = utiliserTraduction();
  const ap = dict.adminPlateformePage;
  const [currency, setCurrency] = useState<CodeDevise>(plan.currency);
  const decimales = obtenirDecimalesDevise(currency);
  const stepInput = decimales === 0 ? '1' : decimales === 3 ? '0.001' : '0.01';
  const [monthlyUnits, setMonthlyUnits] = useState(
    String(depuisCentimes(plan.monthlyPriceCents || 0, plan.currency))
  );
  const [annualUnits, setAnnualUnits] = useState(
    String(depuisCentimes(plan.annualPriceCents || 0, plan.currency))
  );
  const [utiliserConversion, setUtiliserConversion] = useState(false);
  const [tauxChange, setTauxChange] = useState('1');
  const [trialDays, setTrialDays] = useState(String(plan.trialDurationDays || 0));
  const [allowsMonthly, setAllowsMonthly] = useState(plan.allowsMonthly);
  const [allowsAnnual, setAllowsAnnual] = useState(plan.allowsAnnual);
  const [trialEligible, setTrialEligible] = useState(plan.trialEligible);
  const [isActive, setIsActive] = useState(plan.isActive);
  const [enCours, setEnCours] = useState(false);

  useEffect(() => {
    setCurrency(plan.currency);
    setMonthlyUnits(String(depuisCentimes(plan.monthlyPriceCents || 0, plan.currency)));
    setAnnualUnits(String(depuisCentimes(plan.annualPriceCents || 0, plan.currency)));
    setTrialDays(String(plan.trialDurationDays || 0));
    setAllowsMonthly(plan.allowsMonthly);
    setAllowsAnnual(plan.allowsAnnual);
    setTrialEligible(plan.trialEligible);
    setIsActive(plan.isActive);
    setUtiliserConversion(false);
    setTauxChange('1');
  }, [plan]);

  const appliquerConversionMontants = (deviseCible: CodeDevise) => {
    const rate = parseFloat(tauxChange);
    if (!Number.isFinite(rate) || rate <= 0) return;
    const dec = obtenirDecimalesDevise(deviseCible);
    const m = Math.max(0, parseFloat(monthlyUnits) || 0) * rate;
    const a = Math.max(0, parseFloat(annualUnits) || 0) * rate;
    setMonthlyUnits(m.toFixed(dec));
    setAnnualUnits(a.toFixed(dec));
  };

  const changerDevisePlan = (nouvelleDevise: CodeDevise) => {
    if (utiliserConversion && nouvelleDevise !== currency) {
      appliquerConversionMontants(nouvelleDevise);
    }
    setCurrency(nouvelleDevise);
  };

  const soumettre = async (e: React.FormEvent) => {
    e.preventDefault();
    setEnCours(true);
    await onSave(plan.code, {
      currency,
      monthlyPriceCents: versCentimes(Math.max(0, parseFloat(monthlyUnits) || 0), currency),
      annualPriceCents: versCentimes(Math.max(0, parseFloat(annualUnits) || 0), currency),
      trialDurationDays: Math.max(0, parseInt(trialDays, 10) || 0),
      allowsMonthly,
      allowsAnnual,
      trialEligible,
      isActive,
    });
    setEnCours(false);
  };

  return (
    <Carte
      title={plan.name}
      subtitle={`${plan.code} · ${plan.tagline}`}
      action={
        <div className="flex items-center gap-2">
          <BadgeStatut status={plan.isActive ? 'actif' : 'annule'} />
          <span className="text-xs font-mono tabular-nums text-slate-500">{currency}</span>
        </div>
      }
    >
      <form onSubmit={soumettre} className="space-y-4 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {ap.deviseForfaitLabel}
            </label>
            <div className="flex items-center gap-2">
              <select
                value={currency}
                onChange={(e) => changerDevisePlan(e.target.value as CodeDevise)}
                className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {listerDevises().map((d) => (
                  <option key={d.code} value={d.code}>
                    {libelleDeviseSelonLangue(d.code, langue)}
                  </option>
                ))}
              </select>
              {currency !== platformDefaultCurrency && (
                <BoutonSecondaire onClick={() => changerDevisePlan(platformDefaultCurrency)}>
                  {t(ap.alignerDevisePlateforme, { dev: platformDefaultCurrency })}
                </BoutonSecondaire>
              )}
            </div>
          </div>

          {!plan.isFree && (
            <div className="space-y-1.5">
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300 font-semibold">
                <input
                  type="checkbox"
                  checked={utiliserConversion}
                  onChange={(e) => setUtiliserConversion(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>{ap.convertirMontantsOption}</span>
              </label>
              {utiliserConversion && (
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0.0001"
                    step="any"
                    value={tauxChange}
                    onChange={(e) => setTauxChange(e.target.value)}
                    aria-label={t(ap.tauxConversionManuel, { src: plan.currency, dst: currency })}
                    placeholder={t(ap.tauxConversionManuel, { src: plan.currency, dst: currency })}
                    className="w-32 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
                  />
                  <BoutonSecondaire onClick={() => appliquerConversionMontants(currency)}>
                    {ap.appliquerConversionBtn}
                  </BoutonSecondaire>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t(ap.tarifMensuel, { dev: currency })}
            </label>
            <input
              type="number"
              min={0}
              step={stepInput}
              disabled={plan.isFree}
              value={monthlyUnits}
              onChange={(e) => setMonthlyUnits(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums disabled:opacity-50"
            />
            <span className="mt-1 block text-[11px] text-slate-400 font-mono tabular-nums">
              {formaterMontantAbonnement(
                versCentimes(Math.max(0, parseFloat(monthlyUnits) || 0), currency),
                currency
              )}
            </span>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t(ap.tarifAnnuel, { dev: currency })}
            </label>
            <input
              type="number"
              min={0}
              step={stepInput}
              disabled={plan.isFree}
              value={annualUnits}
              onChange={(e) => setAnnualUnits(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums disabled:opacity-50"
            />
            <span className="mt-1 block text-[11px] text-slate-400 font-mono tabular-nums">
              {formaterMontantAbonnement(
                versCentimes(Math.max(0, parseFloat(annualUnits) || 0), currency),
                currency
              )}
            </span>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {ap.dureeEssaiJours}
            </label>
            <input
              type="number"
              min={0}
              max={365}
              value={trialDays}
              onChange={(e) => setTrialDays(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={allowsMonthly}
              onChange={(e) => setAllowsMonthly(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>{ap.facturationMensuelle}</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={allowsAnnual}
              onChange={(e) => setAllowsAnnual(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>{ap.facturationAnnuelle}</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={trialEligible}
              onChange={(e) => setTrialEligible(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>{ap.essaiGratuitEligible}</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>{ap.forfaitVisibleCatalogue}</span>
          </label>
        </div>

        <div className="flex justify-end">
          <BoutonPrincipal type="submit" disabled={enCours}>
            {enCours ? ap.enregistrement : ap.enregistrerForfait}
          </BoutonPrincipal>
        </div>
      </form>
    </Carte>
  );
}

export function PageAdminPlateforme() {
  const {
    isSuperuser,
    currentUserId,
    attachedCompaniesCount,
    platformAdminOverview,
    platformAdminLoading,
    obtenirConfigPlateforme,
    chargerApercuPlateformeAdmin,
    majAbonnementEntreprisePlateforme,
    validerPaiementAdminAction,
    majUtilisateurPlateforme,
    reinitialiserMotDePasseUtilisateurPlateforme,
    mettreAJourTarifPlanAction,
    mettreAJourConfigPlateforme,
    reinitialiserConfigPlateforme,
    definirModaleNouvelleEntrepriseOuverte,
    definirRoute,
    afficherNotification,
  } = utiliserMagasinApplication();

  const { langue, dict, t } = utiliserTraduction();
  const ap = dict.adminPlateformePage;
  const up = dict.utilisateursPage;
  const cm = dict.couleursMarque;
  const sc = dict.secteursCourt as Record<string, string>;
  const couleursMarque = [
    { hex: '#059669', nom: cm.emeraude, pastille: 'bg-emerald-600' },
    { hex: '#2563EB', nom: cm.cobalt, pastille: 'bg-blue-600' },
    { hex: '#0F172A', nom: cm.ardoise, pastille: 'bg-slate-900' },
    { hex: '#4F46E5', nom: cm.indigo, pastille: 'bg-indigo-600' },
    { hex: '#D97706', nom: cm.ambre, pastille: 'bg-amber-600' },
    { hex: '#E11D48', nom: cm.carmin, pastille: 'bg-rose-600' },
  ];
  const plateforme = platformAdminOverview?.platform || obtenirConfigPlateforme();

  const [onglet, setOnglet] = useState<'entreprises' | 'forfaits' | 'utilisateurs' | 'plateforme'>('entreprises');
  const [rechercheEntreprise, setRechercheEntreprise] = useState('');
  const [filtreStatutSub, setFiltreStatutSub] = useState<string>('tous');
  const [triEntreprises, setTriEntreprises] = useState<'desc' | 'asc'>('desc');
  const [rechercheUtilisateur, setRechercheUtilisateur] = useState('');
  const [filtreTypeUtilisateur, setFiltreTypeUtilisateur] = useState<'tous' | 'superusers' | 'staff' | 'actifs' | 'inactifs'>('tous');
  const [triUtilisateurs, setTriUtilisateurs] = useState<'desc' | 'asc'>('desc');

  // Modale gestion abonnement entreprise
  const [entrepriseEditee, setEntrepriseEditee] = useState<EntrepriseResumePlateforme | null>(null);
  const [planCodeModal, setPlanCodeModal] = useState('pro');
  const [statutModal, setStatutModal] = useState('essai');
  const [extensionJoursModal, setExtensionJoursModal] = useState('');
  const [raisonModal, setRaisonModal] = useState('');
  const [savingEntreprise, setSavingEntreprise] = useState(false);
  const [paiementActionRef, setPaiementActionRef] = useState<string | null>(null);
  const [confirmPaiementAdmin, setConfirmPaiementAdmin] = useState<{
    ref: string;
    outcome: 'ECHOUE' | 'REMBOURSE';
  } | null>(null);
  const [motifPaiementAdmin, setMotifPaiementAdmin] = useState('');
  const [annulerSubSurRemboursement, setAnnulerSubSurRemboursement] = useState(true);

  // Formulaire identité plateforme
  const inputLogoRef = useRef<HTMLInputElement | null>(null);
  const [platformName, setPlatformName] = useState(plateforme.platformName);
  const [tagline, setTagline] = useState(plateforme.tagline);
  const [description, setDescription] = useState(plateforme.description);
  const [accentColor, setAccentColor] = useState(plateforme.accentColor);
  const [supportEmail, setSupportEmail] = useState(plateforme.supportEmail);
  const [supportPhone, setSupportPhone] = useState(plateforme.supportPhone);
  const [cityCountry, setCityCountry] = useState(plateforme.cityCountry);
  const [defaultCurrency, setDefaultCurrency] = useState<CodeDevise>(plateforme.defaultCurrency);
  const [copyrightText, setCopyrightText] = useState(plateforme.copyrightText);
  const [legalNotice, setLegalNotice] = useState(plateforme.legalNotice);
  const [maintenanceNotice, setMaintenanceNotice] = useState(plateforme.maintenanceNotice || '');
  const [allowPublicSignup, setAllowPublicSignup] = useState(plateforme.allowPublicSignup);
  const [traitementLogo, setTraitementLogo] = useState(false);
  const [userMutationId, setUserMutationId] = useState<string | null>(null);

  // Modale réinitialisation mot de passe utilisateur global
  const [utilisateurModaleMdp, setUtilisateurModaleMdp] = useState<UtilisateurResumePlateforme | null>(null);
  const [modeReinitMdp, setModeReinitMdp] = useState<'temp_password' | 'send_reset'>('temp_password');
  const [mdpTempUser, setMdpTempUser] = useState('');
  const [exigerChangementUser, setExigerChangementUser] = useState(true);
  const [revoquerSessionsUser, setRevoquerSessionsUser] = useState(true);
  const [canalReinitUser, setCanalReinitUser] = useState<'auto' | 'email' | 'sms'>('auto');
  const [reinitMdpEnCours, setReinitMdpEnCours] = useState(false);
  const [erreurReinitUser, setErreurReinitUser] = useState<string | null>(null);
  const [confirmationMdpTempUser, setConfirmationMdpTempUser] = useState<{
    name: string;
    email: string;
    password: string;
  } | null>(null);
  const [mdpCopie, setMdpCopie] = useState(false);

  useEffect(() => {
    if (isSuperuser && !platformAdminOverview && !platformAdminLoading) {
      void chargerApercuPlateformeAdmin();
    }
  }, [isSuperuser, platformAdminOverview, platformAdminLoading, chargerApercuPlateformeAdmin]);

  useEffect(() => {
    setPlatformName(plateforme.platformName);
    setTagline(plateforme.tagline);
    setDescription(plateforme.description);
    setAccentColor(plateforme.accentColor);
    setSupportEmail(plateforme.supportEmail);
    setSupportPhone(plateforme.supportPhone);
    setCityCountry(plateforme.cityCountry);
    setDefaultCurrency(plateforme.defaultCurrency);
    setCopyrightText(plateforme.copyrightText);
    setLegalNotice(plateforme.legalNotice);
    setMaintenanceNotice(plateforme.maintenanceNotice || '');
    setAllowPublicSignup(plateforme.allowPublicSignup);
  }, [plateforme]);

  const entreprisesFiltrees = useMemo(() => {
    const liste = platformAdminOverview?.companies || [];
    const q = rechercheEntreprise.trim().toLowerCase();
    return liste
      .filter((comp) => {
        const statut = comp.subscription?.status || 'gratuit';
        if (filtreStatutSub !== 'tous') {
          if (filtreStatutSub === 'en_attente_paiement') {
            const aAttente = statut === 'en_attente_paiement' || (comp.pendingPaymentsCount ?? 0) > 0;
            if (!aAttente) return false;
          } else if (statut !== filtreStatutSub) {
            return false;
          }
        }
        if (!q) return true;
        return (
          comp.name.toLowerCase().includes(q) ||
          comp.city.toLowerCase().includes(q) ||
          comp.country.toLowerCase().includes(q) ||
          comp.nif.toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        comparerChronologie(
          triEntreprises,
          a.createdAt || a.subscription?.startedAt,
          b.createdAt || b.subscription?.startedAt,
          a.name.localeCompare(b.name)
        )
      );
  }, [platformAdminOverview?.companies, rechercheEntreprise, filtreStatutSub, triEntreprises]);

  const entrepriseEditeeFraiche = useMemo(() => {
    if (!entrepriseEditee) return null;
    return (
      platformAdminOverview?.companies.find((c) => c.id === entrepriseEditee.id) || entrepriseEditee
    );
  }, [entrepriseEditee, platformAdminOverview?.companies]);

  const executerActionPaiementAdmin = async (
    ref: string,
    outcome: 'REUSSI' | 'ECHOUE' | 'REMBOURSE'
  ) => {
    setPaiementActionRef(ref);
    try {
      const res = await validerPaiementAdminAction({
        transactionReference: ref,
        outcome,
        reason:
          outcome === 'ECHOUE'
            ? motifPaiementAdmin.trim() || ap.motifRefusDefault
            : outcome === 'REMBOURSE'
              ? motifPaiementAdmin.trim() || ap.btnAnnulerRembourser
              : undefined,
        cancelSubscription: outcome === 'REMBOURSE' ? annulerSubSurRemboursement : undefined,
      });
      if (res.ok) {
        setConfirmPaiementAdmin(null);
        setMotifPaiementAdmin('');
      }
    } finally {
      setPaiementActionRef(null);
    }
  };

  const utilisateursFiltres = useMemo(() => {
    const liste = platformAdminOverview?.users || [];
    const q = rechercheUtilisateur.trim().toLowerCase();
    return liste
      .filter((u) => {
        if (filtreTypeUtilisateur === 'superusers' && !u.isSuperuser) return false;
        if (filtreTypeUtilisateur === 'staff' && !u.isStaff) return false;
        if (filtreTypeUtilisateur === 'actifs' && !u.isActive) return false;
        if (filtreTypeUtilisateur === 'inactifs' && u.isActive) return false;
        if (!q) return true;
        return (
          u.fullName.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          (u.username || '').toLowerCase().includes(q) ||
          (u.phoneE164 || '').toLowerCase().includes(q) ||
          u.rolesSummary.toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        comparerChronologie(
          triUtilisateurs,
          a.createdAt || a.lastLogin,
          b.createdAt || b.lastLogin,
          a.email.localeCompare(b.email)
        )
      );
  }, [platformAdminOverview?.users, rechercheUtilisateur, filtreTypeUtilisateur, triUtilisateurs]);

  if (!isSuperuser) {
    return (
      <div className="max-w-xl mx-auto py-12">
        <Carte title={ap.accesReserveTitre}>
          <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <p>
                {ap.accesReserveDesc1}{' '}
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                  createsuperuser
                </code>
                {ap.accesReserveDesc2}
              </p>
            </div>
            <div className="flex justify-end">
              <BoutonSecondaire onClick={() => definirRoute('tableau-de-bord')}>
                {ap.retourTableauDeBord}
              </BoutonSecondaire>
            </div>
          </div>
        </Carte>
      </div>
    );
  }

  const ouvrirModaleEntreprise = (comp: EntrepriseResumePlateforme) => {
    setEntrepriseEditee(comp);
    setPlanCodeModal(comp.subscription?.planCode || 'pro');
    setStatutModal(comp.subscription?.status || 'essai');
    setExtensionJoursModal('');
    setRaisonModal('');
  };

  const sauvegarderAbonnementEntreprise = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!entrepriseEditee) return;
    setSavingEntreprise(true);
    const payload: {
      planCode?: string;
      status?: string;
      extendTrialDays?: number;
      reason?: string;
    } = {
      planCode: planCodeModal,
      status: statutModal,
      reason: raisonModal.trim() || undefined,
    };
    const jours = parseInt(extensionJoursModal, 10);
    if (!Number.isNaN(jours) && jours > 0) {
      payload.extendTrialDays = jours;
    }
    const res = await majAbonnementEntreprisePlateforme(entrepriseEditee.id, payload);
    setSavingEntreprise(false);
    if (res.ok) {
      setEntrepriseEditee(null);
    }
  };

  const basculerEtatUtilisateur = async (
    u: UtilisateurResumePlateforme,
    champ: 'isActive' | 'isStaff'
  ) => {
    setUserMutationId(u.id);
    await majUtilisateurPlateforme(u.id, {
      [champ]: champ === 'isActive' ? !u.isActive : !u.isStaff,
    });
    setUserMutationId(null);
  };

  const ouvrirModaleMdpUtilisateur = (u: UtilisateurResumePlateforme) => {
    setUtilisateurModaleMdp(u);
    setModeReinitMdp('temp_password');
    setMdpTempUser('');
    setExigerChangementUser(true);
    setRevoquerSessionsUser(true);
    setCanalReinitUser('auto');
    setErreurReinitUser(null);
    setConfirmationMdpTempUser(null);
    setMdpCopie(false);
  };

  const fermerModaleMdpUtilisateur = () => {
    setUtilisateurModaleMdp(null);
    setMdpTempUser('');
    setErreurReinitUser(null);
    setConfirmationMdpTempUser(null);
    setMdpCopie(false);
  };

  const televerserLogo = async (fichier: File) => {
    setTraitementLogo(true);
    try {
      const logoDataUrl = await preparerLogoDataUrl(fichier);
      mettreAJourConfigPlateforme({ logoDataUrl });
    } catch (err) {
      afficherNotification({
        title: ap.errLogoRefuseTitre,
        description: err instanceof Error ? err.message : ap.errTraitementLogo,
        variant: 'erreur',
      });
    } finally {
      setTraitementLogo(false);
      if (inputLogoRef.current) inputLogoRef.current.value = '';
    }
  };

  const sauvegarderPlateforme = (e: React.FormEvent) => {
    e.preventDefault();
    if (!platformName.trim()) {
      afficherNotification({
        title: ap.errNomRequisTitre,
        variant: 'erreur',
      });
      return;
    }
    mettreAJourConfigPlateforme({
      platformName: platformName.trim(),
      tagline: tagline.trim() || dict.parametresPage.sloganDefaut,
      description: description.trim(),
      accentColor,
      supportEmail: supportEmail.trim() || 'contact@clairlivre.com',
      supportPhone: supportPhone.trim(),
      cityCountry: cityCountry.trim(),
      defaultCurrency,
      copyrightText: copyrightText.trim() || t(dict.parametresPage.copyrightDefaut, { nom: platformName.trim() }),
      legalNotice: legalNotice.trim(),
      maintenanceNotice: maintenanceNotice.trim() || undefined,
      allowPublicSignup,
    });
  };

  const kpis = platformAdminOverview?.kpis;
  const plans = platformAdminOverview?.plans || [];

  return (
    <div className="space-y-6">
      <EntetePage
        title={ap.titre}
        subtitle={ap.sousTitre}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {attachedCompaniesCount > 0 ? (
              <BoutonPrincipal onClick={() => definirRoute('tableau-de-bord')}>
                <LayoutDashboard className="w-3.5 h-3.5" />
                {ap.monEspaceComptable}
              </BoutonPrincipal>
            ) : (
              <BoutonPrincipal onClick={() => definirModaleNouvelleEntrepriseOuverte(true)}>
                <Plus className="w-3.5 h-3.5" />
                {ap.creerMonEntreprise}
              </BoutonPrincipal>
            )}
            <BoutonSecondaire
              onClick={() => void chargerApercuPlateformeAdmin()}
              disabled={platformAdminLoading}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${platformAdminLoading ? 'animate-spin' : ''}`} />
              {ap.actualiser}
            </BoutonSecondaire>
          </div>
        }
      />

      {platformAdminLoading && !platformAdminOverview ? (
        <Carte>
          <div className="py-12 text-center text-sm text-slate-500">
            {ap.chargementSupervision}
          </div>
        </Carte>
      ) : !platformAdminOverview ? (
        <Carte title={ap.donneesIndisponiblesTitre}>
          <div className="flex items-center justify-between gap-4 text-sm text-slate-600 dark:text-slate-300">
            <span>{ap.donneesIndisponiblesDesc}</span>
            <BoutonPrincipal onClick={() => void chargerApercuPlateformeAdmin()}>
              {ap.reessayer}
            </BoutonPrincipal>
          </div>
        </Carte>
      ) : (
        <>
          {/* KPIs transversaux */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <CarteStatistique
              label={ap.kpiEntreprises}
              value={String(kpis?.totalCompanies ?? 0)}
              meta={t(ap.kpiEntreprisesMeta, { free: kpis?.freeCount ?? 0, expired: kpis?.expiredCount ?? 0 })}
            />
            <CarteStatistique
              label={ap.kpiEssais}
              value={String(kpis?.trialsCount ?? 0)}
              tone={(kpis?.trialsCount ?? 0) > 0 ? 'warning' : 'neutral'}
              meta={ap.kpiEssaisMeta}
            />
            <CarteStatistique
              label={ap.kpiPayants}
              value={String(kpis?.activePaidCount ?? 0)}
              tone="positive"
              meta={t(ap.kpiPayantsMeta, { count: kpis?.pendingPaymentsCount ?? 0 })}
            />
            <CarteStatistique
              label={ap.kpiUtilisateurs}
              value={`${kpis?.activeUsers ?? 0} / ${kpis?.totalUsers ?? 0}`}
              meta={ap.kpiUtilisateursMeta}
            />
          </div>

          <OngletsSegmentes
            activeTab={onglet}
            onChange={(id) =>
              setOnglet(id as 'entreprises' | 'forfaits' | 'utilisateurs' | 'plateforme')
            }
            tabs={[
              {
                id: 'entreprises',
                label: ap.tabEntreprises,
                count: platformAdminOverview.companies.length,
              },
              {
                id: 'forfaits',
                label: ap.tabForfaits,
                count: plans.length,
              },
              {
                id: 'utilisateurs',
                label: ap.tabUtilisateurs,
                count: platformAdminOverview.users.length,
              },
              {
                id: 'plateforme',
                label: ap.tabPlateforme,
              },
            ]}
          />

          {/* ONGLET 1 : ENTREPRISES & ABONNEMENTS */}
          {onglet === 'entreprises' && (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300">
                <Lock className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{ap.isolationNote}</span>
              </div>

              <Carte>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={rechercheEntreprise}
                      onChange={(e) => setRechercheEntreprise(e.target.value)}
                      placeholder={ap.rechercherEntreprisePlaceholder}
                      className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="tri-chrono-entreprises"
                        className="text-xs text-slate-500 whitespace-nowrap"
                      >
                        {ap.triChronoLabel}
                      </label>
                      <select
                        id="tri-chrono-entreprises"
                        value={triEntreprises}
                        onChange={(e) => setTriEntreprises(e.target.value as 'desc' | 'asc')}
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 whitespace-nowrap"
                      >
                        <option value="desc">{ap.triDecroissant}</option>
                        <option value="asc">{ap.triCroissant}</option>
                      </select>
                    </div>
                    <div className="flex items-center gap-2">
                      <label htmlFor="filtre-statut-sub" className="text-xs text-slate-500 whitespace-nowrap">
                        {ap.statutFiltreLabel}
                      </label>
                      <select
                        id="filtre-statut-sub"
                        value={filtreStatutSub}
                        onChange={(e) => setFiltreStatutSub(e.target.value)}
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 whitespace-nowrap"
                      >
                        <option value="tous">{ap.statutTous}</option>
                        <option value="essai">{ap.statutEssai}</option>
                        <option value="actif">{ap.statutActifPayant}</option>
                        <option value="gratuit">{ap.statutGratuit}</option>
                        <option value="en_attente_paiement">{ap.statutAttentePaiement}</option>
                        <option value="expire">{ap.statutExpire}</option>
                        <option value="annule">{ap.statutAnnule}</option>
                      </select>
                    </div>
                  </div>
                </div>

                {entreprisesFiltrees.length === 0 ? (
                  <div className="py-10 text-center text-sm text-slate-500">
                    {ap.aucuneEntreprise}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 pr-4">{ap.colEntreprise}</th>
                          <th className="py-2.5 px-3">{ap.colProprietaire}</th>
                          <th className="py-2.5 px-3 text-right">{ap.colMembres}</th>
                          <th className="py-2.5 px-3">{ap.colForfait}</th>
                          <th className="py-2.5 px-3">{ap.colStatut}</th>
                          <th className="py-2.5 px-3">{ap.colEcheanceFinEssai}</th>
                          <th className="py-2.5 pl-3 text-right">{ap.colAction}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {entreprisesFiltrees.map((comp) => {
                          const sub = comp.subscription;
                          const echeance = sub?.trialEndAt || sub?.currentPeriodEnd;
                          return (
                            <tr
                              key={comp.id}
                              className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors"
                            >
                              <td className="py-3 pr-4">
                                <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                                  <span className="w-7 h-7 rounded-md bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 overflow-hidden">
                                    {comp.logoDataUrl ? (
                                      <img
                                        src={comp.logoDataUrl}
                                        alt=""
                                        loading="lazy"
                                        className="w-full h-full object-contain"
                                      />
                                    ) : (
                                      <Building2 className="w-3.5 h-3.5 text-slate-400" />
                                    )}
                                  </span>
                                  <span>{comp.name}</span>
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-500">
                                  {sc[comp.sector] || comp.sector} · {comp.city || '—'} ·{' '}
                                  {comp.country || '—'} · {comp.primaryCurrency}
                                  {comp.nif ? t(ap.idFiscalInline, { nif: comp.nif }) : ''}
                                </div>
                                {(comp.createdAt || comp.subscription?.startedAt) && (
                                  <div className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums">
                                    {t(ap.creeLePrefix, {
                                      date: formaterDateCourte(comp.createdAt || comp.subscription?.startedAt),
                                    })}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-3">
                                {comp.ownerName ? (
                                  <div>
                                    <div className="font-medium text-slate-800 dark:text-slate-200">
                                      {comp.ownerName}
                                    </div>
                                    {comp.ownerEmail && (
                                      <div className="mt-0.5 text-[11px] text-slate-500">
                                        {comp.ownerEmail}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {comp.membersCount}
                              </td>
                              <td className="py-3 px-3">
                                <span className="font-medium text-slate-800 dark:text-slate-200">
                                  {sub?.planNameSnapshot || '—'}
                                </span>
                                {sub?.billingCycle && sub.billingCycle !== 'aucun' && (
                                  <span className="block text-[11px] text-slate-400">
                                    {t(ap.cyclePrefix, { cycle: sub.billingCycle })}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 px-3">
                                <div className="flex flex-col items-start gap-1">
                                  <BadgeStatut status={sub?.status || 'gratuit'} />
                                  {(comp.pendingPaymentsCount ?? 0) > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => ouvrirModaleEntreprise(comp)}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-[10px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 whitespace-nowrap cursor-pointer"
                                    >
                                      {t(
                                        (comp.pendingPaymentsCount ?? 0) > 1
                                          ? ap.badgePaiementsAttente
                                          : ap.badgePaiementAttente,
                                        { count: comp.pendingPaymentsCount ?? 0 }
                                      )}
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                {formaterDateCourte(echeance)}
                              </td>
                              <td className="py-3 pl-3 text-right">
                                <BoutonSecondaire onClick={() => ouvrirModaleEntreprise(comp)}>
                                  <CreditCard className="w-3.5 h-3.5" />
                                  {ap.gererBtn}
                                </BoutonSecondaire>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Carte>
            </div>
          )}

          {/* ONGLET 2 : FORFAITS & TARIFS */}
          {onglet === 'forfaits' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-4 py-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {ap.noteDeviseForfaits}
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                {plans.map((plan) => (
                  <EditeurPlanPlateforme
                    key={plan.code}
                    plan={plan}
                    platformDefaultCurrency={plateforme.defaultCurrency}
                    onSave={mettreAJourTarifPlanAction}
                  />
                ))}
              </div>
            </div>
          )}

          {/* ONGLET 3 : UTILISATEURS GLOBAUX */}
          {onglet === 'utilisateurs' && (
            <Carte>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={rechercheUtilisateur}
                    onChange={(e) => setRechercheUtilisateur(e.target.value)}
                    placeholder={ap.rechercherUserPlaceholder}
                    className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="tri-chrono-utilisateurs"
                      className="text-xs text-slate-500 whitespace-nowrap"
                    >
                      {ap.triChronoLabel}
                    </label>
                    <select
                      id="tri-chrono-utilisateurs"
                      value={triUtilisateurs}
                      onChange={(e) => setTriUtilisateurs(e.target.value as 'desc' | 'asc')}
                      className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 whitespace-nowrap"
                    >
                      <option value="desc">{ap.triDecroissant}</option>
                      <option value="asc">{ap.triCroissant}</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <label htmlFor="filtre-type-usr" className="text-xs text-slate-500 whitespace-nowrap">
                      {ap.filtreLabel}
                    </label>
                    <select
                      id="filtre-type-usr"
                      value={filtreTypeUtilisateur}
                      onChange={(e) =>
                        setFiltreTypeUtilisateur(
                          e.target.value as 'tous' | 'superusers' | 'staff' | 'actifs' | 'inactifs'
                        )
                      }
                      className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 whitespace-nowrap"
                    >
                      <option value="tous">{ap.filtreTousComptes}</option>
                      <option value="superusers">{ap.filtreSuperusers}</option>
                      <option value="staff">{ap.filtreStaff}</option>
                      <option value="actifs">{ap.filtreActifs}</option>
                      <option value="inactifs">{ap.filtreInactifs}</option>
                    </select>
                  </div>
                </div>
              </div>

              {utilisateursFiltres.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  {ap.aucunUser}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 pr-4">{ap.colUtilisateur}</th>
                        <th className="py-2.5 px-3">{ap.colTelephone}</th>
                        <th className="py-2.5 px-3">{ap.colDossiersRoles}</th>
                        <th className="py-2.5 px-3">{ap.colPrivileges}</th>
                        <th className="py-2.5 px-3">{ap.colStatut}</th>
                        <th className="py-2.5 pl-3 text-right whitespace-nowrap">{ap.colActions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {utilisateursFiltres.map((u) => {
                        const estSoi = u.id === currentUserId;
                        const busy = userMutationId === u.id;
                        return (
                          <tr
                            key={u.id}
                            className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors"
                          >
                            <td className="py-3 pr-4">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {u.fullName}
                                {estSoi && (
                                  <span className="ml-2 text-[11px] font-normal text-emerald-600 dark:text-emerald-400">
                                    {ap.vousBadge}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-500">
                                {u.email}
                                {u.username ? ` · @${u.username}` : ''}
                              </div>
                              {u.createdAt && (
                                <div className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums">
                                  {t(ap.inscritLePrefix, { date: formaterDateCourte(u.createdAt) })}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {u.phoneE164 ? (
                                <span>
                                  {u.phoneE164}
                                  <span className="block text-[10px] font-sans text-slate-400">
                                    {u.phoneVerified ? ap.verifieSms : ap.nonVerifie}
                                  </span>
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {t(ap.dossiersCount, { count: u.companiesCount })}
                              </div>
                              <div className="text-[11px] text-slate-500">{u.rolesSummary}</div>
                            </td>
                            <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                              {u.isSuperuser
                                ? ap.privSuperuser
                                : u.isStaff
                                  ? ap.privStaff
                                  : ap.privStandard}
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex flex-col items-start gap-1">
                                <BadgeStatut status={u.isActive ? 'actif' : 'annule'} />
                                {u.mustChangePassword && (
                                  <span className="text-[10px] font-medium text-amber-700 dark:text-amber-400">
                                    {ap.mdpTempRequisBadge}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 pl-3 text-right whitespace-nowrap">
                              <div className="inline-flex flex-nowrap items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={estSoi || busy}
                                  onClick={() => ouvrirModaleMdpUtilisateur(u)}
                                  title={estSoi ? ap.reinitialiserMdpSoiTooltip : ap.reinitialiserMdpBtn}
                                  aria-label={ap.reinitialiserMdpBtn}
                                  className="inline-flex items-center justify-center w-8 h-8 shrink-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700 dark:hover:border-amber-800 dark:hover:bg-amber-950/40 dark:hover:text-amber-300 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-auto"
                                >
                                  <KeyRound className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={estSoi || busy}
                                  onClick={() => void basculerEtatUtilisateur(u, 'isActive')}
                                  title={u.isActive ? ap.desactiver : ap.activer}
                                  aria-label={u.isActive ? ap.desactiver : ap.activer}
                                  className={`inline-flex items-center justify-center w-8 h-8 shrink-0 rounded-lg border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                    u.isActive
                                      ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:hover:border-red-900 dark:hover:bg-red-950/40 dark:hover:text-red-300'
                                      : 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/60'
                                  }`}
                                >
                                  {u.isActive ? (
                                    <UserX className="w-4 h-4" />
                                  ) : (
                                    <UserCheck className="w-4 h-4" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={estSoi || busy}
                                  onClick={() => void basculerEtatUtilisateur(u, 'isStaff')}
                                  title={u.isStaff ? ap.retirerStaff : ap.donnerStaff}
                                  aria-label={u.isStaff ? ap.retirerStaff : ap.donnerStaff}
                                  className={`inline-flex items-center justify-center w-8 h-8 shrink-0 rounded-lg border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                    u.isStaff
                                      ? 'border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-700 dark:hover:border-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200'
                                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:border-emerald-800 dark:hover:bg-emerald-950/40 dark:hover:text-emerald-300'
                                  }`}
                                >
                                  {u.isStaff ? (
                                    <ShieldOff className="w-4 h-4" />
                                  ) : (
                                    <ShieldCheck className="w-4 h-4" />
                                  )}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Carte>
          )}

          {/* ONGLET 4 : IDENTITÉ, LOGO & DJANGO ADMIN */}
          {onglet === 'plateforme' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-4 space-y-6">
                <Carte
                  title={ap.logoPlateformeTitre}
                  subtitle={ap.logoPlateformeSousTitre}
                >
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-4 rounded-lg border border-slate-200 bg-white flex flex-col items-center justify-center min-h-[104px]">
                        {plateforme.logoDataUrl ? (
                          <img
                            src={plateforme.logoDataUrl}
                            alt={plateforme.platformName}
                            referrerPolicy="no-referrer"
                            className="max-h-14 max-w-full object-contain"
                          />
                        ) : (
                          <span className="text-xs font-display font-bold text-slate-900">
                            {platformName || 'ClairLivre'}
                          </span>
                        )}
                        <span className="mt-2 text-[10px] text-slate-400">{ap.fondClair}</span>
                      </div>
                      <div className="p-4 rounded-lg border border-slate-800 bg-slate-950 flex flex-col items-center justify-center min-h-[104px]">
                        {plateforme.logoDataUrl ? (
                          <img
                            src={plateforme.logoDataUrl}
                            alt={plateforme.platformName}
                            referrerPolicy="no-referrer"
                            className="max-h-14 max-w-full object-contain"
                          />
                        ) : (
                          <span className="text-xs font-display font-bold text-slate-100">
                            {platformName || 'ClairLivre'}
                          </span>
                        )}
                        <span className="mt-2 text-[10px] text-slate-500">{ap.fondSombre}</span>
                      </div>
                    </div>

                    <input
                      ref={inputLogoRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void televerserLogo(f);
                      }}
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      <BoutonPrincipal
                        onClick={() => inputLogoRef.current?.click()}
                        disabled={traitementLogo}
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {traitementLogo
                          ? ap.traitement
                          : plateforme.logoDataUrl
                            ? ap.remplacerLogo
                            : ap.importerLogo}
                      </BoutonPrincipal>
                      {plateforme.logoDataUrl && (
                        <BoutonSecondaire
                          onClick={() => mettreAJourConfigPlateforme({ logoDataUrl: undefined })}
                        >
                          <Trash2 className="w-3.5 h-3.5" /> {ap.supprimer}
                        </BoutonSecondaire>
                      )}
                    </div>

                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      PNG, SVG, JPG / WebP
                      {plateforme.logoDataUrl
                        ? ` · ${estimerTailleDataUrlKo(plateforme.logoDataUrl)} KB`
                        : ''}
                    </p>

                    <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                        <Palette className="w-3.5 h-3.5 text-emerald-600" />
                        <span>{ap.couleurAccent}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {couleursMarque.map((c) => {
                          const active = accentColor === c.hex;
                          return (
                            <button
                              key={c.hex}
                              type="button"
                              onClick={() => setAccentColor(c.hex)}
                              className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                                active
                                  ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40 text-slate-900 dark:text-slate-100'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                              }`}
                            >
                              <span
                                className={`w-3.5 h-3.5 rounded-sm shrink-0 ${c.pastille} flex items-center justify-center`}
                              >
                                {active && <Check className="w-2.5 h-2.5 text-white" />}
                              </span>
                              <span className="truncate">{c.nom}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </Carte>

                <Carte
                  title={ap.djangoAdminTitre}
                  subtitle={ap.djangoAdminSousTitre}
                >
                  <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    <p>
                      {ap.djangoAdminDesc1}{' '}
                      <code className="font-mono bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded">
                        createsuperuser
                      </code>{' '}
                      {ap.djangoAdminDesc2}{' '}
                      <code className="font-mono bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded">
                        /clairLivre/
                      </code>
                      .
                    </p>
                    <a
                      href={obtenirUrlAdminDjango()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      {ap.ouvrirAdminBtn}
                    </a>
                  </div>
                </Carte>
              </div>

              <Carte
                className="lg:col-span-8"
                title={ap.configGeneraleTitre}
                subtitle={ap.configGeneraleSousTitre}
              >
                <form onSubmit={sauvegarderPlateforme} className="space-y-4 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="adm-cfg-nom" className="block font-semibold mb-1">
                        {ap.nomPlateformeReq}
                      </label>
                      <input
                        id="adm-cfg-nom"
                        required
                        value={platformName}
                        onChange={(e) => setPlatformName(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label htmlFor="adm-cfg-slogan" className="block font-semibold mb-1">
                        {ap.sloganLabel}
                      </label>
                      <input
                        id="adm-cfg-slogan"
                        value={tagline}
                        onChange={(e) => setTagline(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="adm-cfg-desc" className="block font-semibold mb-1">
                      {ap.descriptionPublique}
                    </label>
                    <textarea
                      id="adm-cfg-desc"
                      rows={2}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label htmlFor="adm-cfg-email" className="block font-semibold mb-1">
                        {ap.courrielSupport}
                      </label>
                      <input
                        id="adm-cfg-email"
                        type="email"
                        value={supportEmail}
                        onChange={(e) => setSupportEmail(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label htmlFor="adm-cfg-tel" className="block font-semibold mb-1">
                        {ap.telephone}
                      </label>
                      <input
                        id="adm-cfg-tel"
                        value={supportPhone}
                        onChange={(e) => setSupportPhone(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label htmlFor="adm-cfg-ville" className="block font-semibold mb-1">
                        {ap.villePays}
                      </label>
                      <input
                        id="adm-cfg-ville"
                        value={cityCountry}
                        onChange={(e) => setCityCountry(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label htmlFor="adm-cfg-devise" className="block font-semibold mb-1">
                        {ap.deviseDefaut}
                      </label>
                      <select
                        id="adm-cfg-devise"
                        value={defaultCurrency}
                        onChange={(e) => setDefaultCurrency(e.target.value as CodeDevise)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        {listerDevises().map((d) => (
                          <option key={d.code} value={d.code}>
                            {libelleDeviseSelonLangue(d.code, langue)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="adm-cfg-copy" className="block font-semibold mb-1">
                        {ap.copyright}
                      </label>
                      <input
                        id="adm-cfg-copy"
                        value={copyrightText}
                        onChange={(e) => setCopyrightText(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label htmlFor="adm-cfg-legal" className="block font-semibold mb-1">
                        {ap.mentionConformite}
                      </label>
                      <input
                        id="adm-cfg-legal"
                        value={legalNotice}
                        onChange={(e) => setLegalNotice(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="adm-cfg-annonce" className="block font-semibold mb-1">
                      {ap.banniereInfo}
                    </label>
                    <input
                      id="adm-cfg-annonce"
                      value={maintenanceNotice}
                      onChange={(e) => setMaintenanceNotice(e.target.value)}
                      placeholder={ap.bannierePlaceholder}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>

                  <label className="flex items-center gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowPublicSignup}
                      onChange={(e) => setAllowPublicSignup(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>
                      <strong className="text-slate-800 dark:text-slate-200">
                        {ap.autoriserSignupTitre}
                      </strong>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                        {ap.autoriserSignupDesc}
                      </span>
                    </span>
                  </label>

                  <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                    <BoutonSecondaire onClick={reinitialiserConfigPlateforme}>
                      <RotateCcw className="w-3.5 h-3.5" /> {ap.retablirDefaut}
                    </BoutonSecondaire>
                    <BoutonPrincipal type="submit">
                      <Settings className="w-3.5 h-3.5" /> {ap.enregistrerPlateforme}
                    </BoutonPrincipal>
                  </div>
                </form>
              </Carte>
            </div>
          )}
        </>
      )}

      {/* Modale de gestion manuelle de l'abonnement d'une entreprise */}
      <Modale
        open={Boolean(entrepriseEditeeFraiche)}
        onClose={() => {
          setEntrepriseEditee(null);
          setConfirmPaiementAdmin(null);
          setMotifPaiementAdmin('');
        }}
        title={
          entrepriseEditeeFraiche
            ? t(ap.modaleSubTitreNom, { nom: entrepriseEditeeFraiche.name })
            : ap.modaleSubTitre
        }
        subtitle={ap.modaleSubSousTitre}
        maxWidthClass="max-w-2xl"
      >
        {entrepriseEditeeFraiche && (
          <div className="space-y-5 text-xs">
          <form onSubmit={sauvegarderAbonnementEntreprise} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">{ap.forfaitLabel}</label>
                <select
                  value={planCodeModal}
                  onChange={(e) => setPlanCodeModal(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {plans.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name} ({p.code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{ap.statutLabel}</label>
                <select
                  value={statutModal}
                  onChange={(e) => setStatutModal(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="essai">{ap.statutEssai}</option>
                  <option value="actif">{ap.statutActifPayant}</option>
                  <option value="gratuit">{ap.statutGratuit}</option>
                  <option value="en_attente_paiement">{ap.statutAttentePaiement}</option>
                  <option value="expire">{ap.statutExpire}</option>
                  <option value="annule">{ap.statutAnnule}</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">
                {ap.prolongerEssaiLabel}
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={extensionJoursModal}
                  onChange={(e) => setExtensionJoursModal(e.target.value)}
                  placeholder="Ex : 14"
                  className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
                />
                <BoutonSecondaire
                  onClick={() => {
                    setStatutModal('essai');
                    setExtensionJoursModal('14');
                  }}
                >
                  +14 j
                </BoutonSecondaire>
                <BoutonSecondaire
                  onClick={() => {
                    setStatutModal('essai');
                    setExtensionJoursModal('30');
                  }}
                >
                  +30 j
                </BoutonSecondaire>
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">{ap.motifAdminLabel}</label>
              <input
                type="text"
                value={raisonModal}
                onChange={(e) => setRaisonModal(e.target.value)}
                placeholder={ap.motifAdminPlaceholder}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire
                onClick={() => {
                  setEntrepriseEditee(null);
                  setConfirmPaiementAdmin(null);
                  setMotifPaiementAdmin('');
                }}
              >
                {ap.annuler}
              </BoutonSecondaire>
              <BoutonPrincipal type="submit" disabled={savingEntreprise}>
                {savingEntreprise ? ap.enregistrement : ap.appliquer}
              </BoutonPrincipal>
            </div>
          </form>

          {/* Paiements d'abonnement récents (validation / refus / Annulé — remboursé) */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <h4 className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <CreditCard className="w-3.5 h-3.5 text-slate-500" />
              <span>{ap.sectionPaiementsTitre}</span>
              {(entrepriseEditeeFraiche.pendingPaymentsCount ?? 0) > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-mono tabular-nums">
                  {entrepriseEditeeFraiche.pendingPaymentsCount}
                </span>
              )}
            </h4>

            {!entrepriseEditeeFraiche.payments || entrepriseEditeeFraiche.payments.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {ap.sectionPaiementsVide}
              </p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {entrepriseEditeeFraiche.payments.map((pay) => {
                  const estAttente =
                    pay.status === 'EN_ATTENTE' || pay.status === 'EN_VERIFICATION';
                  const estReussi = pay.status === 'REUSSI';
                  const occupe = paiementActionRef === pay.transactionReference;
                  const enConfirm = confirmPaiementAdmin?.ref === pay.transactionReference;
                  return (
                    <div
                      key={pay.id || pay.transactionReference}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {pay.transactionReference}
                            </span>
                            <BadgeStatut status={pay.status} />
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {pay.planNameSnapshot || pay.planName || pay.planCode} ·{' '}
                            {pay.billingCycle} ·{' '}
                            {formaterDateCourte(pay.paidAt || pay.createdAt)}
                            {pay.paymentMethod ? ` · ${pay.paymentMethod}` : ''}
                          </div>
                          {pay.proofReference && (
                            <div className="text-[11px] text-sky-700 dark:text-sky-300 font-mono">
                              {ap.preuveRefLabel} {pay.proofReference}
                            </div>
                          )}
                          {pay.failureReason && (
                            <div className="text-[11px] text-slate-600 dark:text-slate-400">
                              {pay.failureReason}
                            </div>
                          )}
                        </div>
                        <div className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 shrink-0">
                          {formaterMontantAbonnement(pay.amountCents, pay.currency)}
                        </div>
                      </div>

                      {(estAttente || estReussi) && !enConfirm && (
                        <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                          {estAttente && (
                            <>
                              <button
                                type="button"
                                disabled={occupe}
                                onClick={() =>
                                  void executerActionPaiementAdmin(
                                    pay.transactionReference,
                                    'REUSSI'
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <Check className="w-3 h-3" /> {ap.btnValiderPaiement}
                              </button>
                              <button
                                type="button"
                                disabled={occupe}
                                onClick={() => {
                                  setConfirmPaiementAdmin({
                                    ref: pay.transactionReference,
                                    outcome: 'ECHOUE',
                                  });
                                  setMotifPaiementAdmin('');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40 dark:hover:text-red-300 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <X className="w-3 h-3" /> {ap.btnRefuserPaiement}
                              </button>
                            </>
                          )}
                          {estReussi && (
                            <button
                              type="button"
                              disabled={occupe}
                              onClick={() => {
                                setConfirmPaiementAdmin({
                                  ref: pay.transactionReference,
                                  outcome: 'REMBOURSE',
                                });
                                setMotifPaiementAdmin('');
                                setAnnulerSubSurRemboursement(true);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-purple-200 dark:border-purple-800 bg-white dark:bg-slate-900 text-purple-700 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-950/40 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" /> {ap.btnAnnulerRembourser}
                            </button>
                          )}
                        </div>
                      )}

                      {enConfirm && confirmPaiementAdmin && (
                        <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-2">
                          <input
                            type="text"
                            value={motifPaiementAdmin}
                            onChange={(e) => setMotifPaiementAdmin(e.target.value)}
                            placeholder={ap.motifRemboursementPlaceholder}
                            maxLength={300}
                            className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                          />
                          {confirmPaiementAdmin.outcome === 'REMBOURSE' && (
                            <label className="flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={annulerSubSurRemboursement}
                                onChange={(e) =>
                                  setAnnulerSubSurRemboursement(e.target.checked)
                                }
                                className="rounded border-slate-300 text-purple-600 focus:ring-purple-500"
                              />
                              <span>{ap.annulerAussiAbonnement}</span>
                            </label>
                          )}
                          <div className="flex items-center justify-end gap-1.5">
                            <BoutonSecondaire
                              disabled={occupe}
                              onClick={() => {
                                setConfirmPaiementAdmin(null);
                                setMotifPaiementAdmin('');
                              }}
                            >
                              {ap.annuler}
                            </BoutonSecondaire>
                            <button
                              type="button"
                              disabled={occupe}
                              onClick={() =>
                                void executerActionPaiementAdmin(
                                  pay.transactionReference,
                                  confirmPaiementAdmin.outcome
                                )
                              }
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                                confirmPaiementAdmin.outcome === 'REMBOURSE'
                                  ? 'bg-purple-600 hover:bg-purple-700'
                                  : 'bg-rose-600 hover:bg-rose-700'
                              }`}
                            >
                              {confirmPaiementAdmin.outcome === 'REMBOURSE'
                                ? ap.confirmRemboursementBtn
                                : ap.confirmRefusPaiement}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          </div>
        )}
      </Modale>

      {/* Modale de réinitialisation du mot de passe d'un utilisateur global */}
      <Modale
        open={Boolean(utilisateurModaleMdp)}
        onClose={fermerModaleMdpUtilisateur}
        title={
          utilisateurModaleMdp
            ? t(up.modaleMdpTitreNom, { nom: utilisateurModaleMdp.fullName })
            : up.modaleMdpTitre
        }
        subtitle={
          utilisateurModaleMdp
            ? `${utilisateurModaleMdp.email} · ${utilisateurModaleMdp.rolesSummary}`
            : undefined
        }
        maxWidthClass="max-w-lg"
      >
        {utilisateurModaleMdp && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/70">
              <button
                type="button"
                onClick={() => {
                  setModeReinitMdp('temp_password');
                  setErreurReinitUser(null);
                  setConfirmationMdpTempUser(null);
                }}
                className={`py-1.5 px-2 rounded-md font-semibold transition-colors cursor-pointer ${
                  modeReinitMdp === 'temp_password'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {up.ongletMdpTemp}
              </button>
              <button
                type="button"
                onClick={() => {
                  setModeReinitMdp('send_reset');
                  setErreurReinitUser(null);
                  setConfirmationMdpTempUser(null);
                }}
                className={`py-1.5 px-2 rounded-md font-semibold transition-colors cursor-pointer ${
                  modeReinitMdp === 'send_reset'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {up.ongletEnvoyerOtp}
              </button>
            </div>

            {modeReinitMdp === 'temp_password' ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setErreurReinitUser(null);
                  const evalMdp = evaluerRobustesseMotDePasse(mdpTempUser, {
                    email: utilisateurModaleMdp.email,
                    fullName: utilisateurModaleMdp.fullName,
                    username: utilisateurModaleMdp.username,
                  });
                  if (!evalMdp.valide) {
                    setErreurReinitUser(evalMdp.erreurs[0] || up.errMdpTempCriteres);
                    return;
                  }
                  setReinitMdpEnCours(true);
                  try {
                    const mdpSoumis = mdpTempUser;
                    const res = await reinitialiserMotDePasseUtilisateurPlateforme(
                      utilisateurModaleMdp.id,
                      {
                        mode: 'temp_password',
                        temporaryPassword: mdpSoumis,
                        mustChangePassword: exigerChangementUser,
                        revokeSessions: revoquerSessionsUser,
                      }
                    );
                    if (!res.ok) {
                      setErreurReinitUser(res.error || up.errReinitMdp);
                      return;
                    }
                    setConfirmationMdpTempUser({
                      name: utilisateurModaleMdp.fullName,
                      email: utilisateurModaleMdp.email,
                      password: mdpSoumis,
                    });
                    setMdpTempUser('');
                  } finally {
                    setReinitMdpEnCours(false);
                  }
                }}
                className="space-y-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="plateforme-user-mdp-temp" className="font-semibold">
                      {up.nouveauMdpTempLabel}
                    </label>
                    <button
                      type="button"
                      onClick={() => setMdpTempUser(genererMotDePasseSecurise())}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" /> {up.genererBtn}
                    </button>
                  </div>
                  <ChampMotDePasse
                    id="plateforme-user-mdp-temp"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={mdpTempUser}
                    onChange={(e) => setMdpTempUser(e.target.value)}
                    placeholder={up.saisirOuGenererMdp}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <IndicateurRobustesseMotDePasse
                  password={mdpTempUser}
                  email={utilisateurModaleMdp.email}
                  fullName={utilisateurModaleMdp.fullName}
                  username={utilisateurModaleMdp.username}
                />

                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={exigerChangementUser}
                      onChange={(e) => setExigerChangementUser(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>{up.exigerChangementConnexion}</span>
                  </label>
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={revoquerSessionsUser}
                      onChange={(e) => setRevoquerSessionsUser(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>{up.revoquerSessionsActives}</span>
                  </label>
                </div>

                {erreurReinitUser && (
                  <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300">
                    {erreurReinitUser}
                  </div>
                )}

                {confirmationMdpTempUser && (
                  <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-2">
                    <div className="font-semibold text-emerald-900 dark:text-emerald-100">
                      {t(up.mdpTempEnregistrePour, { nom: confirmationMdpTempUser.name })}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      {up.communiquezMdpSecurise}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100 break-all">
                        {confirmationMdpTempUser.password}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(confirmationMdpTempUser.password);
                          setMdpCopie(true);
                          setTimeout(() => setMdpCopie(false), 2000);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-[11px] font-semibold shrink-0 cursor-pointer"
                      >
                        {mdpCopie ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {mdpCopie ? up.copie : up.copier}
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <BoutonSecondaire type="button" onClick={fermerModaleMdpUtilisateur}>
                    {up.fermer}
                  </BoutonSecondaire>
                  <BoutonPrincipal type="submit" disabled={reinitMdpEnCours}>
                    <KeyRound className="w-3.5 h-3.5" />
                    {reinitMdpEnCours ? up.application : up.appliquerMdp}
                  </BoutonPrincipal>
                </div>
              </form>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setErreurReinitUser(null);
                  setReinitMdpEnCours(true);
                  try {
                    const res = await reinitialiserMotDePasseUtilisateurPlateforme(
                      utilisateurModaleMdp.id,
                      {
                        mode: 'send_reset',
                        channel: canalReinitUser,
                      }
                    );
                    if (!res.ok) {
                      setErreurReinitUser(res.error || up.errEnvoiReset);
                      return;
                    }
                    fermerModaleMdpUtilisateur();
                  } finally {
                    setReinitMdpEnCours(false);
                  }
                }}
                className="space-y-4"
              >
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  {up.infoOtpReset}
                </p>

                <div className="space-y-2">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">{up.canalEnvoi}</div>
                  <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="canal-reinit-plateforme"
                      value="auto"
                      checked={canalReinitUser === 'auto'}
                      onChange={() => setCanalReinitUser('auto')}
                      className="text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>{up.canalAuto}</span>
                  </label>
                  <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="canal-reinit-plateforme"
                      value="email"
                      checked={canalReinitUser === 'email'}
                      onChange={() => setCanalReinitUser('email')}
                      className="text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>{t(up.canalEmail, { email: utilisateurModaleMdp.email })}</span>
                  </label>
                  <label
                    className={`flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 ${
                      utilisateurModaleMdp.phoneVerified ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'
                    }`}
                  >
                    <input
                      type="radio"
                      name="canal-reinit-plateforme"
                      value="sms"
                      disabled={!utilisateurModaleMdp.phoneVerified}
                      checked={canalReinitUser === 'sms'}
                      onChange={() => setCanalReinitUser('sms')}
                      className="text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>
                      {t(up.canalSms, {
                        tel: utilisateurModaleMdp.phoneVerified
                          ? utilisateurModaleMdp.phoneE164 || ''
                          : up.aucunNumeroVerifie,
                      })}
                    </span>
                  </label>
                </div>

                {erreurReinitUser && (
                  <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300">
                    {erreurReinitUser}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <BoutonSecondaire type="button" onClick={fermerModaleMdpUtilisateur}>
                    {up.annuler}
                  </BoutonSecondaire>
                  <BoutonPrincipal type="submit" disabled={reinitMdpEnCours}>
                    <Send className="w-3.5 h-3.5" />
                    {reinitMdpEnCours ? up.envoi : up.envoyerCodeReset}
                  </BoutonPrincipal>
                </div>
              </form>
            )}
          </div>
        )}
      </Modale>
    </div>
  );
}
