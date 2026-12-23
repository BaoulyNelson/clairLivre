// ============================================================================
// CONSOLE D'ADMINISTRATION GÉNÉRALE DE LA PLATEFORME (SUPERUTILISATEUR & STAFF)
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Building2,
  Check,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Flag,
  Heart,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Mail,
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
  Tag,
  Ticket,
  Trash2,
  Upload,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { GraphiquesPlateforme } from '../composants/adminPlateforme/GraphiquesPlateforme';
import { ModaleGererAbonnement } from '../composants/adminPlateforme/ModaleGererAbonnement';
import { ChampMotDePasse } from '../composants/interface/ChampMotDePasse';
import {
  AvatarUtilisateur,
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  CarteStatistique,
  EntetePage,
  Modale,
} from '../composants/interface/ComposantsCommuns';
import { IndicateurRobustesseMotDePasse } from '../composants/interface/IndicateurRobustesseMotDePasse';
import {
  libelleDeviseSelonLangue,
  listerDevises,
  obtenirDecimalesDevise,
} from '../configuration/devises';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { clientApi, obtenirUrlAdminDjango } from '../services/clientApi';
import { formaterMontantAbonnement } from '../services/serviceAbonnement';
import { utiliserTraduction } from '../traductions';
import type {
  CodeDevise,
  ConfigurationPasserellesEnLigne,
  EntreeAuditPlateforme,
  EntrepriseResumePlateforme,
  LimitesForfait,
  PlanAbonnement,
  UtilisateurResumePlateforme,
} from '../types/comptabilite';
import { estimerTailleDataUrlKo, preparerLogoDataUrl } from '../utilitaires/imageProfil';
import { depuisCentimes, formaterDateLongue, versCentimes } from '../utilitaires/monnaie';
import {
  normaliserSectionAdminPlateforme,
  peutAccederSectionAdminPlateforme,
  type SectionAdminPlateforme,
} from '../utilitaires/permissionsRoutes';
import {
  evaluerRobustesseMotDePasse,
  genererMotDePasseSecurise,
} from '../utilitaires/validationMotDePasse';

type OngletConsole = SectionAdminPlateforme;
const AUCUN_MODELE_EMAIL: NonNullable<
  NonNullable<
    ReturnType<typeof utiliserMagasinApplication.getState>['platformAdminOverview']
  >['emailTemplates']
> = [];

function formaterDateCourte(iso?: string | null): string {
  if (!iso) return '—';
  return formaterDateLongue(iso);
}

function formaterDateEcheance(iso?: string | null): string {
  if (!iso) return '—';
  return formaterDateLongue(iso, { timeZone: 'UTC' });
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

function formaterOctets(bytes?: number | null): string {
  const b = Number(bytes || 0);
  if (b < 1024) return `${b} o`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} Ko`;
  return `${(b / (1024 * 1024)).toFixed(2)} Mo`;
}

function LogoEntreprisePlateforme({
  name,
  logoDataUrl,
}: {
  name: string;
  logoDataUrl?: string;
}) {
  const [erreurImage, setErreurImage] = useState(false);

  useEffect(() => {
    setErreurImage(false);
  }, [logoDataUrl]);

  const logoPropre = (logoDataUrl || '').trim();
  if (logoPropre && !erreurImage) {
    return (
      <img
        src={logoPropre}
        alt={`Logo ${name}`}
        referrerPolicy="no-referrer"
        onError={() => setErreurImage(true)}
        className="w-7 h-7 rounded-md object-contain bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-0.5 shrink-0"
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className="w-7 h-7 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0"
    >
      <Building2 className="w-3.5 h-3.5 text-emerald-600" />
    </div>
  );
}

function EditeurPlanPlateforme({
  plan,
  platformDefaultCurrency,
  platformDefaultTrialDays,
  canEdit,
  onSave,
}: {
  plan: PlanAbonnement;
  platformDefaultCurrency: CodeDevise;
  platformDefaultTrialDays: number;
  canEdit: boolean;
  onSave: (code: string, partiel: Partial<PlanAbonnement>) => Promise<{ ok: boolean; error?: string }>;
}) {
  const { langue, dict, t } = utiliserTraduction();
  const ap = dict.adminPlateformePage;
  const estForfaitEssai = plan.code === 'gratuit_limite';
  const joursEssaiConfigure = estForfaitEssai
    ? Math.max(1, platformDefaultTrialDays || 1)
    : Math.max(1, plan.trialDurationDays || 1);
  const joursEssaiChamp = estForfaitEssai ? joursEssaiConfigure : 0;
  const dureeEssai = `${joursEssaiConfigure} ${
    joursEssaiConfigure === 1
      ? dict.abonnementSelecteur.jourSingulier
      : dict.abonnementSelecteur.joursPluriel
  }`;
  const taglineAffiche =
    estForfaitEssai &&
    (plan.tagline === 'Démarrage simplifié sans facturation' ||
      plan.tagline === "Fonctionnalités réduites pendant l'essai gratuit" ||
      /^Essai gratuit \d+ jours aux fonctionnalités réduites$/.test(plan.tagline))
      ? t('abonnementSelecteur.plansDefaults.gratuitTagline', undefined, { duree: dureeEssai })
      : plan.tagline;
  const currency: CodeDevise = platformDefaultCurrency;
  const deviseDifferente = plan.currency !== platformDefaultCurrency;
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
  const [trialDays, setTrialDays] = useState(String(joursEssaiChamp));
  const [allowsMonthly, setAllowsMonthly] = useState(plan.allowsMonthly);
  const [allowsAnnual, setAllowsAnnual] = useState(plan.allowsAnnual);
  const [isActive, setIsActive] = useState(plan.isActive);
  const [maxUsers, setMaxUsers] = useState(
    plan.limits.maxUsers === null || plan.limits.maxUsers === undefined
      ? ''
      : String(plan.limits.maxUsers)
  );
  const [maxInvoicesPerMonth, setMaxInvoicesPerMonth] = useState(
    plan.limits.maxInvoicesPerMonth === null || plan.limits.maxInvoicesPerMonth === undefined
      ? ''
      : String(plan.limits.maxInvoicesPerMonth)
  );
  const [maxStorageMb, setMaxStorageMb] = useState(
    plan.limits.maxStorageMb === null || plan.limits.maxStorageMb === undefined
      ? ''
      : String(plan.limits.maxStorageMb)
  );
  const [limitsState, setLimitsState] = useState<LimitesForfait>(plan.limits);
  const [enCours, setEnCours] = useState(false);

  useEffect(() => {
    setMonthlyUnits(String(depuisCentimes(plan.monthlyPriceCents || 0, plan.currency)));
    setAnnualUnits(String(depuisCentimes(plan.annualPriceCents || 0, plan.currency)));
    setAllowsMonthly(plan.allowsMonthly);
    setAllowsAnnual(plan.allowsAnnual);
    setIsActive(plan.isActive);
    setMaxUsers(
      plan.limits.maxUsers === null || plan.limits.maxUsers === undefined
        ? ''
        : String(plan.limits.maxUsers)
    );
    setMaxInvoicesPerMonth(
      plan.limits.maxInvoicesPerMonth === null || plan.limits.maxInvoicesPerMonth === undefined
        ? ''
        : String(plan.limits.maxInvoicesPerMonth)
    );
    setMaxStorageMb(
      plan.limits.maxStorageMb === null || plan.limits.maxStorageMb === undefined
        ? ''
        : String(plan.limits.maxStorageMb)
    );
    setLimitsState(plan.limits);
    setUtiliserConversion(false);
    setTauxChange('1');
  }, [plan]);

  useEffect(() => {
    setTrialDays(String(joursEssaiChamp));
  }, [joursEssaiChamp]);

  const appliquerConversionMontants = (deviseCible: CodeDevise) => {
    const rate = parseFloat(tauxChange);
    if (!Number.isFinite(rate) || rate <= 0) return;
    const dec = obtenirDecimalesDevise(deviseCible);
    const m = Math.max(0, parseFloat(monthlyUnits) || 0) * rate;
    const a = Math.max(0, parseFloat(annualUnits) || 0) * rate;
    setMonthlyUnits(m.toFixed(dec));
    setAnnualUnits(a.toFixed(dec));
  };

  const soumettre = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setEnCours(true);
    const parsedUsers = maxUsers.trim() === '' ? null : Math.max(1, parseInt(maxUsers, 10) || 1);
    const parsedInvoices =
      maxInvoicesPerMonth.trim() === ''
        ? null
        : Math.max(1, parseInt(maxInvoicesPerMonth, 10) || 1);
    const parsedStorage =
      maxStorageMb.trim() === '' ? null : Math.max(10, parseInt(maxStorageMb, 10) || 100);

    await onSave(plan.code, {
      currency,
      monthlyPriceCents: versCentimes(Math.max(0, parseFloat(monthlyUnits) || 0), currency),
      annualPriceCents: versCentimes(Math.max(0, parseFloat(annualUnits) || 0), currency),
      trialDurationDays: estForfaitEssai
        ? Math.max(1, parseInt(trialDays, 10) || 1)
        : 0,
      allowsMonthly,
      allowsAnnual,
      trialEligible: estForfaitEssai,
      isActive,
      limits: {
        ...limitsState,
        maxUsers: parsedUsers,
        maxInvoicesPerMonth: parsedInvoices,
        maxStorageMb: parsedStorage,
      },
    });
    setEnCours(false);
  };

  return (
    <Carte
      title={plan.name}
      subtitle={`${plan.code} · ${taglineAffiche}`}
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
            <input
              type="text"
              readOnly
              value={libelleDeviseSelonLangue(currency, langue)}
              aria-readonly="true"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 font-medium cursor-not-allowed"
            />
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Synchronisée avec la devise par défaut de « Config & Santé ».
            </p>
          </div>

          {!plan.isFree && canEdit && deviseDifferente && (
            <div className="space-y-1.5">
              <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                Montants enregistrés actuellement en <span className="font-mono">{plan.currency}</span> — enregistrez pour aligner sur <span className="font-mono">{currency}</span>.
              </p>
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
              disabled={!canEdit || plan.isFree}
              value={monthlyUnits}
              onChange={(e) => setMonthlyUnits(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums disabled:opacity-50"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t(ap.tarifAnnuel, { dev: currency })}
            </label>
            <input
              type="number"
              min={0}
              step={stepInput}
              disabled={!canEdit || plan.isFree}
              value={annualUnits}
              onChange={(e) => setAnnualUnits(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums disabled:opacity-50"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {ap.dureeEssaiJours}
            </label>
            <input
              type="number"
              min={estForfaitEssai ? 1 : 0}
              max={365}
              disabled={!canEdit || !estForfaitEssai}
              readOnly={estForfaitEssai}
              aria-readonly={estForfaitEssai}
              value={trialDays}
              onChange={(e) => setTrialDays(e.target.value)}
              className={`w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums disabled:opacity-50 ${
                estForfaitEssai ? 'bg-slate-50 dark:bg-slate-900/70 cursor-not-allowed' : ''
              }`}
            />
            {estForfaitEssai && (
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {ap.noteDureeEssai}
              </p>
            )}
          </div>
        </div>

        {/* Limites quantitatives */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Limite utilisateurs (vide = illimité)
            </label>
            <input
              type="number"
              min={1}
              disabled={!canEdit}
              value={maxUsers}
              onChange={(e) => setMaxUsers(e.target.value)}
              placeholder="Illimité"
              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Limite factures / mois (vide = illimité)
            </label>
            <input
              type="number"
              min={1}
              disabled={!canEdit}
              value={maxInvoicesPerMonth}
              onChange={(e) => setMaxInvoicesPerMonth(e.target.value)}
              placeholder="Illimité"
              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Stockage max (Mo)
            </label>
            <input
              type="number"
              min={10}
              disabled={!canEdit}
              value={maxStorageMb}
              onChange={(e) => setMaxStorageMb(e.target.value)}
              placeholder="512"
              className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
            />
          </div>
        </div>

        {/* Modules inclus */}
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          {(
            [
              ['multiCurrency', 'Multi-devises'],
              ['bankReconciliation', 'Rapprochement bancaire'],
              ['payroll', 'Paie'],
              ['projects', 'Projets'],
              ['inventoryAdvanced', 'Stocks avancés'],
              ['automation', 'Automatisation'],
              ['externalAccountant', 'Portail comptable'],
            ] as const
          ).map(([cle, lib]) => (
            <label key={cle} className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={Boolean(limitsState[cle])}
                onChange={(e) =>
                  setLimitsState((prev) => ({ ...prev, [cle]: e.target.checked }))
                }
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span>{lib}</span>
            </label>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={allowsMonthly}
              onChange={(e) => setAllowsMonthly(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>{ap.facturationMensuelle}</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={allowsAnnual}
              onChange={(e) => setAllowsAnnual(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>{ap.facturationAnnuelle}</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled
              checked={estForfaitEssai}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>{ap.essaiGratuitEligible}</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>{ap.forfaitVisibleCatalogue}</span>
          </label>
        </div>

        {canEdit && (
          <div className="flex justify-end">
            <BoutonPrincipal type="submit" disabled={enCours}>
              {enCours ? ap.enregistrement : ap.enregistrerForfait}
            </BoutonPrincipal>
          </div>
        )}
      </form>
    </Carte>
  );
}

export function PageAdminPlateforme() {
  const { langue, dict, t } = utiliserTraduction();
  const ap = dict.adminPlateformePage;
  const up = dict.utilisateursPage;
  const cm = dict.couleursMarque;

  const {
    workspace,
    isSuperuser,
    platformRole,
    currentUserId,
    attachedCompaniesCount,
    platformAdminOverview,
    platformAdminLoading,
    obtenirConfigPlateforme,
    chargerApercuPlateformeAdmin,
    majAbonnementEntreprisePlateforme,
    gererProprietaireEntreprisePlateforme,
    relancerEntreprisePlateforme,
    actionsGroupeesEntreprisesPlateforme,
    exporterCsvEntreprisesPlateforme,
    validerPaiementAdminAction,
    majUtilisateurPlateforme,
    deconnecterUtilisateurPlateforme,
    reinitialiserMotDePasseUtilisateurPlateforme,
    mettreAJourTarifPlanAction,
    mettreAJourConfigPlateforme,
    reinitialiserConfigPlateforme,
    creerCouponPlateforme,
    majCouponPlateforme,
    supprimerCouponPlateforme,
    enregistrerFeatureFlagPlateforme,
    creerTicketPlateforme,
    majTicketPlateforme,
    creerAnnoncePlateforme,
    majAnnoncePlateforme,
    creerDemandeRgpdPlateforme,
    majModeleEmailPlateforme,
    gererAccesSupportPlateforme,
    activeSubTab,
    definirModaleNouvelleEntrepriseOuverte,
    definirRoute,
    definirSousOnglet,
    afficherNotification,
  } = utiliserMagasinApplication();

  const COULEURS_ACCENT = [
    { hex: '#059669', nom: cm.emeraude, pastille: 'bg-emerald-600' },
    { hex: '#2563EB', nom: cm.cobalt, pastille: 'bg-blue-600' },
    { hex: '#0F172A', nom: cm.ardoise, pastille: 'bg-slate-900' },
    { hex: '#4F46E5', nom: cm.indigo, pastille: 'bg-indigo-600' },
    { hex: '#D97706', nom: cm.ambre, pastille: 'bg-amber-600' },
    { hex: '#E11D48', nom: cm.carmin, pastille: 'bg-rose-600' },
  ];

  const aAccesPlateforme = isSuperuser || Boolean(platformRole);
  const plateforme = platformAdminOverview?.platform || obtenirConfigPlateforme();
  const actorRole =
    platformAdminOverview?.currentActorRole ||
    platformRole ||
    (isSuperuser ? 'superutilisateur' : '');

  const aDroitSection = (section: OngletConsole) =>
    peutAccederSectionAdminPlateforme(actorRole, section);

  const onglet: OngletConsole =
    normaliserSectionAdminPlateforme(activeSubTab) || 'vue-ensemble';
  const setOnglet = (section: OngletConsole) => {
    definirSousOnglet(section);
  };
  const [periodeAnalytique, setPeriodeAnalytique] = useState<'day' | 'week' | 'month'>('week');

  // Filtres tableau entreprises
  const [rechercheEntreprise, setRechercheEntreprise] = useState('');
  const [filtreForfait, setFiltreForfait] = useState<string>('tous');
  const [filtreStatutSub, setFiltreStatutSub] = useState<string>('tous');
  const [filtrePaysVille, setFiltrePaysVille] = useState<string>('tous');
  const [filtreSecteur, setFiltreSecteur] = useState<string>('tous');
  const [filtreAnomalies, setFiltreAnomalies] = useState(false);
  const [triEntreprises, setTriEntreprises] = useState<'desc' | 'asc'>('desc');
  const [pageEntreprises, setPageEntreprises] = useState(1);
  const [selectedCompanyIds, setSelectedCompanyIds] = useState<string[]>([]);
  const [bulkStatusTarget, setBulkStatusTarget] = useState('suspendu');
  const [bulkReason, setBulkReason] = useState('');
  const [bulkEnCours, setBulkEnCours] = useState(false);

  // Modale Gérer entreprise
  const [entrepriseModaleId, setEntrepriseModaleId] = useState<string | null>(null);

  // File paiements
  const [filtreQueueStatut, setFiltreQueueStatut] = useState<'tous' | 'EN_VERIFICATION' | 'EN_ATTENTE'>('tous');
  const [queueRefusId, setQueueRefusId] = useState<string | null>(null);
  const [queueRefusMotif, setQueueRefusMotif] = useState('');
  const [queuePreuveLightbox, setQueuePreuveLightbox] = useState<string | null>(null);
  const [queueActionId, setQueueActionId] = useState<string | null>(null);

  // Utilisateurs & Sécurité
  const [rechercheUser, setRechercheUser] = useState('');
  const [filtreUser, setFiltreUser] = useState<
    'tous' | 'superusers' | 'staff' | 'plateforme_staff' | 'actifs' | 'inactifs'
  >('tous');
  const [triUsers, setTriUsers] = useState<'desc' | 'asc'>('desc');
  const [utilisateurModaleMdp, setUtilisateurModaleMdp] =
    useState<UtilisateurResumePlateforme | null>(null);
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

  // Coupons & Feature flags
  const [couponCode, setCouponCode] = useState('');
  const [couponType, setCouponType] = useState<'percent' | 'fixed_cents'>('percent');
  const [couponValeur, setCouponValeur] = useState('20');
  const [couponPlanCode, setCouponPlanCode] = useState('');
  const [couponMaxRedemptions, setCouponMaxRedemptions] = useState('');
  const [couponDesc, setCouponDesc] = useState('');
  const [couponReason, setCouponReason] = useState('');

  const [flagKey, setFlagKey] = useState('');
  const [flagName, setFlagName] = useState('');
  const [flagDesc, setFlagDesc] = useState('');
  const [flagGlobal, setFlagGlobal] = useState(false);
  const [flagPlanCodes, setFlagPlanCodes] = useState<string[]>([]);

  // Support, Annonces, RGPD & Accès exceptionnel
  const [ticketCompanyId, setTicketCompanyId] = useState('');
  const [ticketEmail, setTicketEmail] = useState('');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketPriority, setTicketPriority] = useState<'basse' | 'normale' | 'haute' | 'urgente'>('normale');
  const [ticketDesc, setTicketDesc] = useState('');

  const [annonceTitle, setAnnonceTitle] = useState('');
  const [annonceMessage, setAnnonceMessage] = useState('');
  const [annonceSeverity, setAnnonceSeverity] = useState<'info' | 'warning' | 'maintenance'>('info');
  const [annonceShowBanner, setAnnonceShowBanner] = useState(true);
  const [annonceSendEmail, setAnnonceSendEmail] = useState(false);

  const [rgpdCompanyId, setRgpdCompanyId] = useState('');
  const [rgpdType, setRgpdType] = useState<'export' | 'suppression'>('export');
  const [rgpdEmail, setRgpdEmail] = useState('');
  const [rgpdReason, setRgpdReason] = useState('');

  const [accesCompanyId, setAccesCompanyId] = useState('');
  const [accesStaffUserId, setAccesStaffUserId] = useState('');
  const [accesHours, setAccesHours] = useState('4');
  const [accesReason, setAccesReason] = useState('');

  // Audit filters
  const [auditActorFilter, setAuditActorFilter] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditCompanyFilter, setAuditCompanyFilter] = useState('');
  const [auditLogsFiltres, setAuditLogsFiltres] = useState<EntreeAuditPlateforme[] | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);

  // Configuration plateforme & Modèles d'e-mail
  const inputLogoRef = useRef<HTMLInputElement | null>(null);
  const [traitementLogo, setTraitementLogo] = useState(false);
  const [platformName, setPlatformName] = useState(plateforme.platformName);
  const [tagline, setTagline] = useState(plateforme.tagline);
  const [description, setDescription] = useState(plateforme.description);
  const [accentColor, setAccentColor] = useState(plateforme.accentColor || '#059669');
  const [supportEmail, setSupportEmail] = useState(plateforme.supportEmail);
  const [senderEmail, setSenderEmail] = useState(plateforme.senderEmail || plateforme.supportEmail);
  const [supportPhone, setSupportPhone] = useState(plateforme.supportPhone);
  const [cityCountry, setCityCountry] = useState(plateforme.cityCountry);
  const [defaultCurrency, setDefaultCurrency] = useState<CodeDevise>(plateforme.defaultCurrency || 'HTG');
  const [defaultTrialDays, setDefaultTrialDays] = useState(String(plateforme.defaultTrialDays ?? 30));
  const [dataRetentionDays, setDataRetentionDays] = useState(String(plateforme.dataRetentionDays ?? 365));
  const [copyrightText, setCopyrightText] = useState(plateforme.copyrightText);
  const [legalNotice, setLegalNotice] = useState(plateforme.legalNotice);
  const [maintenanceNotice, setMaintenanceNotice] = useState(plateforme.maintenanceNotice || '');
  const [maintenanceMode, setMaintenanceMode] = useState(Boolean(plateforme.maintenanceMode));
  const [allowPublicSignup, setAllowPublicSignup] = useState(plateforme.allowPublicSignup);
  const [requirePlatform2fa, setRequirePlatform2fa] = useState(Boolean(plateforme.requirePlatform2fa));

  const [selectedTemplateKey, setSelectedTemplateKey] = useState('');
  const [tplSubject, setTplSubject] = useState('');
  const [tplBody, setTplBody] = useState('');

  // Passerelles de dons (données live API)
  const [passerellesDons, setPasserellesDons] =
    useState<ConfigurationPasserellesEnLigne | null>(null);
  const [passerellesDonsLoading, setPasserellesDonsLoading] = useState(false);
  const [passerellesDonsErreur, setPasserellesDonsErreur] = useState<string | null>(null);

  useEffect(() => {
    if (aAccesPlateforme) {
      void chargerApercuPlateformeAdmin(periodeAnalytique);
    }
  }, [aAccesPlateforme, chargerApercuPlateformeAdmin, periodeAnalytique]);

  useEffect(() => {
    if (!aAccesPlateforme || onglet !== 'dons') return;
    let annule = false;
    setPasserellesDonsLoading(true);
    setPasserellesDonsErreur(null);
    void clientApi.chargerPasserellesDons().then((res) => {
      if (annule) return;
      setPasserellesDonsLoading(false);
      if (res.ok && res.onlineGateways) {
        setPasserellesDons(res.onlineGateways);
      } else {
        setPasserellesDons(null);
        setPasserellesDonsErreur(res.error || 'Passerelles de dons indisponibles.');
      }
    });
    return () => {
      annule = true;
    };
  }, [aAccesPlateforme, onglet]);

  useEffect(() => {
    setPlatformName(plateforme.platformName);
    setTagline(plateforme.tagline);
    setDescription(plateforme.description);
    setAccentColor(plateforme.accentColor || '#059669');
    setSupportEmail(plateforme.supportEmail);
    setSenderEmail(plateforme.senderEmail || plateforme.supportEmail);
    setSupportPhone(plateforme.supportPhone);
    setCityCountry(plateforme.cityCountry);
    setDefaultCurrency(plateforme.defaultCurrency || 'HTG');
    setDefaultTrialDays(String(plateforme.defaultTrialDays ?? 30));
    setDataRetentionDays(String(plateforme.dataRetentionDays ?? 365));
    setCopyrightText(plateforme.copyrightText);
    setLegalNotice(plateforme.legalNotice);
    setMaintenanceNotice(plateforme.maintenanceNotice || '');
    setMaintenanceMode(Boolean(plateforme.maintenanceMode));
    setAllowPublicSignup(plateforme.allowPublicSignup);
    setRequirePlatform2fa(Boolean(plateforme.requirePlatform2fa));
  }, [
    plateforme.platformName,
    plateforme.tagline,
    plateforme.description,
    plateforme.accentColor,
    plateforme.supportEmail,
    plateforme.senderEmail,
    plateforme.supportPhone,
    plateforme.cityCountry,
    plateforme.defaultCurrency,
    plateforme.defaultTrialDays,
    plateforme.dataRetentionDays,
    plateforme.copyrightText,
    plateforme.legalNotice,
    plateforme.maintenanceNotice,
    plateforme.maintenanceMode,
    plateforme.allowPublicSignup,
    plateforme.requirePlatform2fa,
  ]);

  const templatesListe = platformAdminOverview?.emailTemplates || AUCUN_MODELE_EMAIL;
  useEffect(() => {
    if (templatesListe.length === 0) return;
    const actuel =
      templatesListe.find((tpl) => tpl.key === selectedTemplateKey) || templatesListe[0];
    if (actuel && actuel.key !== selectedTemplateKey) {
      setSelectedTemplateKey(actuel.key);
    }
    if (actuel) {
      setTplSubject(actuel.subject);
      setTplBody(actuel.bodyText);
    }
  }, [templatesListe, selectedTemplateKey]);

  const paysVillesDisponibles = useMemo(() => {
    const vals = new Set<string>();
    for (const c of platformAdminOverview?.companies || []) {
      const lbl = [c.country, c.city].filter(Boolean).join(' · ');
      if (lbl) vals.add(lbl);
    }
    return Array.from(vals).sort();
  }, [platformAdminOverview?.companies]);

  const secteursDisponibles = useMemo(() => {
    const vals = new Set<string>();
    for (const c of platformAdminOverview?.companies || []) {
      if (c.sector) vals.add(c.sector);
    }
    return Array.from(vals).sort();
  }, [platformAdminOverview?.companies]);

  const entreprisesFiltrees = useMemo(() => {
    const liste = platformAdminOverview?.companies || [];
    const q = rechercheEntreprise.trim().toLowerCase();
    const filtrees = liste.filter((c) => {
      if (filtreForfait !== 'tous' && c.subscription?.planCode !== filtreForfait) return false;
      if (filtreStatutSub !== 'tous') {
        if (filtreStatutSub === 'suspendu') {
          if (!c.isSuspended && c.subscription?.status !== 'suspendu') return false;
        } else if (c.subscription?.status !== filtreStatutSub) {
          return false;
        }
      }
      if (filtrePaysVille !== 'tous') {
        const lbl = [c.country, c.city].filter(Boolean).join(' · ');
        if (lbl !== filtrePaysVille) return false;
      }
      if (filtreSecteur !== 'tous' && c.sector !== filtreSecteur) return false;
      if (filtreAnomalies && !(c.hasAnomaly || (c.anomalies && c.anomalies.length > 0))) {
        return false;
      }
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.city || '').toLowerCase().includes(q) ||
        (c.country || '').toLowerCase().includes(q) ||
        (c.nif || '').toLowerCase().includes(q) ||
        (c.ownerEmail || '').toLowerCase().includes(q) ||
        (c.ownerName || '').toLowerCase().includes(q)
      );
    });
    return [...filtrees].sort((a, b) =>
      comparerChronologie(
        triEntreprises,
        a.createdAt,
        b.createdAt,
        triEntreprises === 'desc' ? b.name.localeCompare(a.name) : a.name.localeCompare(b.name)
      )
    );
  }, [
    platformAdminOverview?.companies,
    rechercheEntreprise,
    filtreForfait,
    filtreStatutSub,
    filtrePaysVille,
    filtreSecteur,
    filtreAnomalies,
    triEntreprises,
  ]);

  const PAR_PAGE = 15;
  const totalPagesEntreprises = Math.max(1, Math.ceil(entreprisesFiltrees.length / PAR_PAGE));
  const entreprisesPage = useMemo(() => {
    const pageSafe = Math.min(pageEntreprises, totalPagesEntreprises);
    const debut = (pageSafe - 1) * PAR_PAGE;
    return entreprisesFiltrees.slice(debut, debut + PAR_PAGE);
  }, [entreprisesFiltrees, pageEntreprises, totalPagesEntreprises]);

  const entrepriseModale = useMemo<EntrepriseResumePlateforme | null>(() => {
    if (!entrepriseModaleId) return null;
    return (platformAdminOverview?.companies || []).find((c) => c.id === entrepriseModaleId) || null;
  }, [entrepriseModaleId, platformAdminOverview?.companies]);

  const utilisateursFiltres = useMemo(() => {
    const liste = (platformAdminOverview?.users || []).map((u) => ({
      ...u,
      avatarDataUrl: (u.avatarDataUrl || '').trim(),
    }));
    const q = rechercheUser.trim().toLowerCase();
    const filtres = liste.filter((u) => {
      if (filtreUser === 'superusers' && !u.isSuperuser) return false;
      if (filtreUser === 'staff' && !u.isStaff) return false;
      if (filtreUser === 'plateforme_staff' && !u.platformRole && !u.isSuperuser) return false;
      if (filtreUser === 'actifs' && !u.isActive) return false;
      if (filtreUser === 'inactifs' && u.isActive) return false;
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.username || '').toLowerCase().includes(q) ||
        (u.phoneE164 || '').toLowerCase().includes(q)
      );
    });
    return [...filtres].sort((a, b) =>
      comparerChronologie(
        triUsers,
        a.createdAt || a.lastLogin,
        b.createdAt || b.lastLogin,
        triUsers === 'desc'
          ? b.fullName.localeCompare(a.fullName)
          : a.fullName.localeCompare(b.fullName)
      )
    );
  }, [platformAdminOverview?.users, rechercheUser, filtreUser, triUsers]);

  const queuePaiements = useMemo(() => {
    const liste = platformAdminOverview?.paymentQueue || [];
    if (filtreQueueStatut === 'tous') return liste;
    return liste.filter((p) => p.status === filtreQueueStatut);
  }, [platformAdminOverview?.paymentQueue, filtreQueueStatut]);

  if (!aAccesPlateforme) {
    return (
      <Carte>
        <div className="py-12 text-center space-y-3">
          <ShieldAlert className="w-10 h-10 mx-auto text-red-500" />
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            {ap.accesReserveTitre}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {ap.accesReserveDesc1} <code className="font-mono">is_superuser</code> {ap.accesReserveDesc2}
          </p>
          <BoutonPrincipal onClick={() => definirRoute('tableau-de-bord')}>
            {ap.retourTableauDeBord}
          </BoutonPrincipal>
        </div>
      </Carte>
    );
  }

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
      supportEmail: supportEmail.trim() || 'elconquistadorbaoulyn@gmail.com',
      senderEmail: senderEmail.trim() || supportEmail.trim() || 'elconquistadorbaoulyn@gmail.com',
      supportPhone: supportPhone.trim(),
      cityCountry: cityCountry.trim(),
      defaultCurrency,
      defaultTrialDays: Math.max(1, Math.min(90, parseInt(defaultTrialDays, 10) || 30)),
      dataRetentionDays: Math.max(30, parseInt(dataRetentionDays, 10) || 365),
      copyrightText:
        copyrightText.trim() || t(dict.parametresPage.copyrightDefaut, { nom: platformName.trim() }),
      legalNotice: legalNotice.trim(),
      maintenanceNotice: maintenanceNotice.trim() || undefined,
      maintenanceMode,
      allowPublicSignup,
      requirePlatform2fa,
    });
  };

  const auditFiltreActifRef = useRef(false);
  auditFiltreActifRef.current = auditLogsFiltres !== null;

  const chargerAuditFiltre = async () => {
    setAuditLoading(true);
    const res = await clientApi.obtenirAuditPlateformeAdmin({
      actor: auditActorFilter.trim() || undefined,
      action: auditActionFilter.trim() || undefined,
      companyId: auditCompanyFilter || undefined,
    });
    setAuditLoading(false);
    if (res.ok) {
      setAuditLogsFiltres(res.logs);
    }
  };

  useEffect(() => {
    if (!aAccesPlateforme || !auditFiltreActifRef.current) return;
    let annule = false;
    void clientApi
      .obtenirAuditPlateformeAdmin({
        actor: auditActorFilter.trim() || undefined,
        action: auditActionFilter.trim() || undefined,
        companyId: auditCompanyFilter || undefined,
      })
      .then((res) => {
        if (!annule && res.ok) {
          setAuditLogsFiltres(res.logs);
        }
      });
    return () => {
      annule = true;
    };
  }, [aAccesPlateforme, platformAdminOverview?.auditLogs]);

  const kpis = platformAdminOverview?.kpis;
  const analytics = platformAdminOverview?.analytics;
  const plans = platformAdminOverview?.plans || [];
  const coupons = platformAdminOverview?.coupons || [];
  const featureFlags = platformAdminOverview?.featureFlags || [];
  const tickets = platformAdminOverview?.tickets || [];
  const announcements = platformAdminOverview?.announcements || [];
  const gdprRequests = platformAdminOverview?.gdprRequests || [];
  const exceptionalAccesses = platformAdminOverview?.exceptionalAccesses || [];
  const auditAffiches = auditLogsFiltres ?? platformAdminOverview?.auditLogs ?? [];
  const sessionsActives = platformAdminOverview?.security?.activeSessions || [];
  const failedLogins = platformAdminOverview?.security?.failedLogins || [];
  const health = platformAdminOverview?.health;

  const sectionsDisponibles: OngletConsole[] = (
    [
      'vue-ensemble',
      'entreprises',
      'utilisateurs',
      'paiements',
      'forfaits',
      'coupons',
      'support',
      'annonces',
      'dons',
      'audit',
      'sante',
      'configuration',
    ] as OngletConsole[]
  ).filter((s) => aDroitSection(s));

  const ongletActif: OngletConsole = aDroitSection(onglet)
    ? onglet
    : sectionsDisponibles[0] || 'vue-ensemble';

  const ENTETES_SECTIONS: Record<OngletConsole, { titre: string; sousTitre: string }> = {
    'vue-ensemble': {
      titre: ap.titre,
      sousTitre: ap.sousTitre,
    },
    entreprises: {
      titre: 'Entreprises & abonnements',
      sousTitre: 'Supervision des dossiers inscrits, essais gratuits, échéances et anomalies.',
    },
    utilisateurs: {
      titre: 'Utilisateurs globaux & sécurité',
      sousTitre: 'Comptes plateforme, sessions actives et tentatives de connexion récentes.',
    },
    paiements: {
      titre: 'Validation des paiements',
      sousTitre: 'File de vérification et d’approbation des preuves de paiement.',
    },
    forfaits: {
      titre: 'Forfaits & tarifs',
      sousTitre: 'Catalogue officiel des formules, tarifs, cycles de facturation et limites.',
    },
    coupons: {
      titre: 'Coupons promotionnels',
      sousTitre: 'Codes de remise en pourcentage ou montant fixe sur vos abonnements.',
    },
    support: {
      titre: 'Tickets & demandes',
      sousTitre: 'Support client, demandes RGPD et autorisations d’accès exceptionnel.',
    },
    annonces: {
      titre: 'Annonces globales',
      sousTitre: 'Bannières in-app et communications groupées vers les propriétaires.',
    },
    dons: {
      titre: 'Dons plateforme',
      sousTitre: 'État en temps réel des passerelles de dons Stripe et PayPal.',
    },
    audit: {
      titre: 'Journal d’audit',
      sousTitre: 'Historique immuable en lecture seule de toutes les actions d’administration.',
    },
    sante: {
      titre: 'Santé technique',
      sousTitre: 'Indicateurs base de données, tâches en échec, e-mails et stockage.',
    },
    configuration: {
      titre: 'Configuration & Feature flags',
      sousTitre: 'Identité visuelle, paramètres généraux, drapeaux fonctionnels et modèles d’e-mails.',
    },
  };
  const enteteActuelle = ENTETES_SECTIONS[ongletActif];

  return (
    <div className="space-y-6">
      <EntetePage
        title={enteteActuelle.titre}
        subtitle={`${enteteActuelle.sousTitre}${actorRole && actorRole !== 'superutilisateur' ? ` · Rôle plateforme : ${actorRole}` : ''}`}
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
              onClick={() => void chargerApercuPlateformeAdmin(periodeAnalytique)}
              disabled={platformAdminLoading}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${platformAdminLoading ? 'animate-spin' : ''}`} />
              {ap.actualiser}
            </BoutonSecondaire>
          </div>
        }
      />

      {platformAdminLoading && !platformAdminOverview ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-24 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
              />
            ))}
          </div>
          <div className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
        </div>
      ) : !platformAdminOverview ? (
        <Carte title={ap.donneesIndisponiblesTitre} subtitle={ap.donneesIndisponiblesDesc}>
          <BoutonPrincipal onClick={() => void chargerApercuPlateformeAdmin(periodeAnalytique)}>
            <RefreshCw className="w-3.5 h-3.5" /> {ap.reessayer}
          </BoutonPrincipal>
        </Carte>
      ) : (
        <>
          {/* ==================== VUE D'ENSEMBLE (PILOTAGE) ==================== */}
          {ongletActif === 'vue-ensemble' && (
            <div className="space-y-6">
          {/* KPIs principaux (cliquables pour filtrer) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <CarteStatistique
              label={ap.kpiEntreprises}
              value={String(kpis?.totalCompanies ?? 0)}
              tooltip="Cliquez pour afficher toutes les entreprises inscrites"
              meta={`${t(ap.kpiEntreprisesMeta, {
                free: kpis?.freeCount ?? 0,
                expired: kpis?.expiredCount ?? 0,
              })}${kpis?.anomaliesCount ? ` · ${kpis.anomaliesCount} anomalie(s)` : ''}`}
              onClick={() => {
                setOnglet('entreprises');
                setFiltreStatutSub('tous');
                setFiltreAnomalies(false);
                setPageEntreprises(1);
              }}
            />
            <CarteStatistique
              label={ap.kpiEssais}
              value={String(kpis?.trialsCount ?? 0)}
              tone="warning"
              tooltip="Cliquez pour filtrer uniquement les entreprises en essai gratuit"
              meta={ap.kpiEssaisMeta}
              onClick={() => {
                setOnglet('entreprises');
                setFiltreStatutSub('essai');
                setFiltreAnomalies(false);
                setPageEntreprises(1);
              }}
            />
            <CarteStatistique
              label={ap.kpiPayants}
              value={String(kpis?.activePaidCount ?? 0)}
              tone="positive"
              tooltip="Cliquez pour filtrer uniquement les abonnements payants actifs"
              meta={t(ap.kpiPayantsMeta, { count: kpis?.pendingPaymentsCount ?? 0 })}
              onClick={() => {
                setOnglet('entreprises');
                setFiltreStatutSub('actif');
                setFiltreAnomalies(false);
                setPageEntreprises(1);
              }}
            />
            <CarteStatistique
              label={ap.kpiUtilisateurs}
              value={String(kpis?.activeUsers ?? 0)}
              tooltip="Utilisateurs actifs sur les 30 derniers jours et total des comptes"
              meta={`${kpis?.activeUsers30d ?? 0} actifs (30j) · ${kpis?.totalUsers ?? 0} total`}
              onClick={() => {
                if (aDroitSection('utilisateurs')) setOnglet('utilisateurs');
              }}
            />
          </div>

          {/* KPIs Revenus SaaS : MRR, ARR, Conversion, Attrition */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <CarteStatistique
              label={ap.mrrTitre}
              value={formaterMontantAbonnement(kpis?.mrrHtgCents ?? 0, 'HTG')}
              tone="positive"
              tooltip="Revenu mensuel récurrent converti en HTG (inclut abonnements mensuels + annuels / 12)"
              meta={`${formaterMontantAbonnement(kpis?.mrrUsdCents ?? 0, 'USD')} · ${(kpis?.mrrGrowthPercent ?? 0) >= 0 ? '+' : ''}${kpis?.mrrGrowthPercent ?? 0}% vs mois préc.`}
            />
            <CarteStatistique
              label={ap.arrTitre}
              value={formaterMontantAbonnement(kpis?.arrHtgCents ?? 0, 'HTG')}
              tooltip="Revenu annuel récurrent projeté (MRR × 12)"
              meta={formaterMontantAbonnement(kpis?.arrUsdCents ?? 0, 'USD')}
            />
            <CarteStatistique
              label={ap.conversionTitre}
              value={`${kpis?.trialConversionPercent ?? 0}%`}
              tooltip="Pourcentage d'entreprises ayant converti vers un abonnement payant actif"
              meta={`${kpis?.activePaidCount ?? 0} payant(s) · ${kpis?.trialsCount ?? 0} essai(s)`}
            />
            <CarteStatistique
              label={ap.churnTitre}
              value={`${kpis?.monthlyChurnPercent ?? 0}%`}
              tone={(kpis?.monthlyChurnPercent ?? 0) > 10 ? 'danger' : 'neutral'}
              tooltip="Part d'entreprises expirées, annulées ou suspendues"
              meta={`${kpis?.suspendedCount ?? 0} suspendue(s) · ${kpis?.expiredCount ?? 0} exp./ann.`}
            />
          </div>

          {/* Alertes opérationnelles (Essais J-7, Échéances 14j, Paiements en attente/échoués) */}
          {analytics &&
            ((analytics.expiringTrials7d?.length || 0) > 0 ||
              (analytics.expiringSubscriptions14d?.length || 0) > 0 ||
              (analytics.unpaidOverdueInvoices?.length || 0) > 0) && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <Carte
                  title={`Essais expirant sous 7 j (${analytics.expiringTrials7d?.length || 0})`}
                  subtitle="Relance directe par e-mail aux propriétaires"
                >
                  {(analytics.expiringTrials7d || []).length === 0 ? (
                    <p className="text-xs text-slate-500">Aucun essai n’expire dans les 7 jours.</p>
                  ) : (
                    <div className="space-y-2 max-h-44 overflow-y-auto text-xs">
                      {analytics.expiringTrials7d.map((item) => (
                        <div
                          key={item.companyId}
                          className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{item.companyName}</div>
                            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                              J-{item.daysRemaining} · {formaterDateEcheance(item.trialEndAt)}
                            </div>
                          </div>
                          <BoutonSecondaire
                            onClick={() =>
                              void relancerEntreprisePlateforme(item.companyId, {
                                reason: 'Relance automatique essai expirant sous 7 jours',
                              })
                            }
                          >
                            <Send className="w-3 h-3" /> {ap.relancerBtn}
                          </BoutonSecondaire>
                        </div>
                      ))}
                    </div>
                  )}
                </Carte>

                <Carte
                  title={`Échéances payantes 14 j (${analytics.expiringSubscriptions14d?.length || 0})`}
                  subtitle="Abonnements actifs arrivant à renouvellement"
                >
                  {(analytics.expiringSubscriptions14d || []).length === 0 ? (
                    <p className="text-xs text-slate-500">Aucune échéance dans les 14 jours.</p>
                  ) : (
                    <div className="space-y-2 max-h-44 overflow-y-auto text-xs">
                      {analytics.expiringSubscriptions14d.map((item) => (
                        <div
                          key={item.companyId}
                          className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{item.companyName}</div>
                            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {item.planName} · J-{item.daysRemaining}
                            </div>
                          </div>
                          <BoutonSecondaire onClick={() => setEntrepriseModaleId(item.companyId)}>
                            {ap.gererBtn}
                          </BoutonSecondaire>
                        </div>
                      ))}
                    </div>
                  )}
                </Carte>

                <Carte
                  title={`Paiements en souffrance (${analytics.unpaidOverdueInvoices?.length || 0})`}
                  subtitle="Preuves en attente ou tentatives échouées"
                >
                  {(analytics.unpaidOverdueInvoices || []).length === 0 ? (
                    <p className="text-xs text-slate-500">Aucun paiement en attente ou échoué.</p>
                  ) : (
                    <div className="space-y-2 max-h-44 overflow-y-auto text-xs">
                      {analytics.unpaidOverdueInvoices.map((inv) => (
                        <div
                          key={inv.paymentId}
                          className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{inv.companyName}</div>
                            <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                              {inv.transactionReference} ·{' '}
                              {formaterMontantAbonnement(inv.amountCents, inv.currency as CodeDevise)}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <BadgeStatut status={inv.status} />
                            <BoutonSecondaire onClick={() => setEntrepriseModaleId(inv.companyId)}>
                              Voir
                            </BoutonSecondaire>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Carte>
              </div>
            )}

              {/* Accès rapides de pilotage */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {aDroitSection('paiements') && (
                  <button
                    type="button"
                    onClick={() => setOnglet('paiements')}
                    className="text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-300 dark:hover:border-emerald-700 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
                      <span>Validation paiements</span>
                      <CreditCard className="w-4 h-4 text-amber-600" />
                    </div>
                    <div className="mt-1.5 text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {platformAdminOverview?.paymentQueue?.length ?? kpis?.pendingPaymentsCount ?? 0}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">Demande(s) à vérifier</div>
                  </button>
                )}
                {aDroitSection('support') && (
                  <button
                    type="button"
                    onClick={() => setOnglet('support')}
                    className="text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-300 dark:hover:border-emerald-700 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
                      <span>Tickets ouverts</span>
                      <Ticket className="w-4 h-4 text-sky-600" />
                    </div>
                    <div className="mt-1.5 text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {tickets.filter((tk) => tk.status === 'ouvert' || tk.status === 'en_cours').length}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">À traiter ou en cours</div>
                  </button>
                )}
                {aDroitSection('forfaits') && (
                  <button
                    type="button"
                    onClick={() => setOnglet('forfaits')}
                    className="text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-300 dark:hover:border-emerald-700 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
                      <span>Forfaits actifs</span>
                      <Tag className="w-4 h-4 text-emerald-600" />
                    </div>
                    <div className="mt-1.5 text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {plans.filter((p) => p.isActive !== false).length}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">{coupons.length} coupon(s) configuré(s)</div>
                  </button>
                )}
                {aDroitSection('sante') && (
                  <button
                    type="button"
                    onClick={() => setOnglet('sante')}
                    className="text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-300 dark:hover:border-emerald-700 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
                      <span>Santé technique</span>
                      <Activity
                        className={`w-4 h-4 ${
                          health?.status === 'ok' ? 'text-emerald-600' : 'text-amber-600'
                        }`}
                      />
                    </div>
                    <div className="mt-1.5 text-lg font-bold text-slate-900 dark:text-slate-100">
                      {health?.status === 'ok' ? 'Opérationnelle' : health ? 'À surveiller' : '—'}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      {health ? `${health.recentErrorsCount} erreur(s) récente(s)` : 'Vérification en attente'}
                    </div>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* ==================== ONGLET 1 : ENTREPRISES ==================== */}
          {ongletActif === 'entreprises' && (
            <div className="space-y-4">
              {/* Bannière stricte isolation comptable */}
              <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/80 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-200">
                <Lock className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700 dark:text-emerald-400" />
                <span>{ap.isolationNote}</span>
              </div>

              {/* Graphiques inscriptions & répartition */}
              {analytics && (
                <GraphiquesPlateforme
                  analytics={analytics}
                  plans={plans}
                  period={periodeAnalytique}
                  onPeriodChange={(next) => {
                    setPeriodeAnalytique(next);
                    void chargerApercuPlateformeAdmin(next);
                  }}
                />
              )}

              {/* Barre de filtres avancés + Export CSV */}
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative flex-1 min-w-[220px] max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={rechercheEntreprise}
                    onChange={(e) => {
                      setRechercheEntreprise(e.target.value);
                      setPageEntreprises(1);
                    }}
                    placeholder={ap.rechercherEntreprisePlaceholder}
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>

                <select
                  value={filtreForfait}
                  onChange={(e) => {
                    setFiltreForfait(e.target.value);
                    setPageEntreprises(1);
                  }}
                  aria-label="Filtrer par forfait"
                  className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="tous">Tous les forfaits</option>
                  {plans.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name}
                    </option>
                  ))}
                </select>

                <select
                  value={filtreStatutSub}
                  onChange={(e) => {
                    setFiltreStatutSub(e.target.value);
                    setPageEntreprises(1);
                  }}
                  aria-label="Filtrer par statut"
                  className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="tous">{ap.statutTous}</option>
                  <option value="essai">{ap.statutEssai}</option>
                  <option value="actif">{ap.statutActifPayant}</option>
                  <option value="gratuit">{ap.statutGratuit}</option>
                  <option value="en_attente_paiement">{ap.statutAttentePaiement}</option>
                  <option value="expire">{ap.statutExpire}</option>
                  <option value="annule">{ap.statutAnnule}</option>
                  <option value="suspendu">{ap.statutSuspendu}</option>
                </select>

                <select
                  value={filtrePaysVille}
                  onChange={(e) => {
                    setFiltrePaysVille(e.target.value);
                    setPageEntreprises(1);
                  }}
                  aria-label="Filtrer par pays ou ville"
                  className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="tous">Tous pays / villes</option>
                  {paysVillesDisponibles.map((pv) => (
                    <option key={pv} value={pv}>
                      {pv}
                    </option>
                  ))}
                </select>

                <select
                  value={filtreSecteur}
                  onChange={(e) => {
                    setFiltreSecteur(e.target.value);
                    setPageEntreprises(1);
                  }}
                  aria-label="Filtrer par secteur"
                  className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="tous">Tous secteurs</option>
                  {secteursDisponibles.map((sec) => (
                    <option key={sec} value={sec}>
                      {sec}
                    </option>
                  ))}
                </select>

                <label className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={filtreAnomalies}
                    onChange={(e) => {
                      setFiltreAnomalies(e.target.checked);
                      setPageEntreprises(1);
                    }}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  <span>{ap.filtreAnomaliesUniquement}</span>
                </label>

                <select
                  value={triEntreprises}
                  onChange={(e) => setTriEntreprises(e.target.value as 'desc' | 'asc')}
                  aria-label={ap.triChronoLabel}
                  className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="desc">{ap.triDecroissant}</option>
                  <option value="asc">{ap.triCroissant}</option>
                </select>

                <BoutonSecondaire onClick={() => void exporterCsvEntreprisesPlateforme()}>
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{ap.exportCsv}</span>
                </BoutonSecondaire>
              </div>

              {/* Actions groupées */}
              {selectedCompanyIds.length > 0 && (
                <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 flex flex-wrap items-center gap-2.5 text-xs">
                  <span className="font-semibold text-emerald-900 dark:text-emerald-100">
                    {selectedCompanyIds.length} entreprise(s) sélectionnée(s)
                  </span>
                  <input
                    type="text"
                    value={bulkReason}
                    onChange={(e) => setBulkReason(e.target.value)}
                    placeholder="Motif administratif obligatoire pour action groupée *"
                    className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded-md border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-950"
                  />
                  <BoutonSecondaire
                    disabled={bulkReason.trim().length < 3 || bulkEnCours}
                    onClick={async () => {
                      setBulkEnCours(true);
                      const res = await actionsGroupeesEntreprisesPlateforme({
                        companyIds: selectedCompanyIds,
                        action: 'send_reminder',
                        reason: bulkReason.trim(),
                      });
                      setBulkEnCours(false);
                      if (res.ok) {
                        setSelectedCompanyIds([]);
                        setBulkReason('');
                      }
                    }}
                  >
                    <Send className="w-3.5 h-3.5" /> Relancer e-mail
                  </BoutonSecondaire>
                  {(actorRole === 'superutilisateur' || actorRole === 'finance') && (
                    <div className="flex items-center gap-1.5">
                      <select
                        value={bulkStatusTarget}
                        onChange={(e) => setBulkStatusTarget(e.target.value)}
                        className="px-2 py-1.5 rounded-md border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-950"
                      >
                        <option value="suspendu">Suspendre</option>
                        <option value="actif">Activer</option>
                        <option value="expire">Marquer expiré</option>
                      </select>
                      <BoutonPrincipal
                        disabled={bulkReason.trim().length < 3 || bulkEnCours}
                        onClick={async () => {
                          setBulkEnCours(true);
                          const res = await actionsGroupeesEntreprisesPlateforme({
                            companyIds: selectedCompanyIds,
                            action: 'change_status',
                            status: bulkStatusTarget,
                            reason: bulkReason.trim(),
                          });
                          setBulkEnCours(false);
                          if (res.ok) {
                            setSelectedCompanyIds([]);
                            setBulkReason('');
                          }
                        }}
                      >
                        Appliquer statut
                      </BoutonPrincipal>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedCompanyIds([])}
                    className="text-xs text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                  >
                    Tout désélectionner
                  </button>
                </div>
              )}

              <Carte>
                {entreprisesPage.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">{ap.aucuneEntreprise}</div>
                ) : (
                  <>
                    {/* Vue Tableau Desktop */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-xs text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                            <th className="py-2.5 pr-2 w-8">
                              <input
                                type="checkbox"
                                aria-label="Tout sélectionner sur cette page"
                                checked={
                                  entreprisesPage.length > 0 &&
                                  entreprisesPage.every((c) => selectedCompanyIds.includes(c.id))
                                }
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedCompanyIds(
                                      Array.from(
                                        new Set([
                                          ...selectedCompanyIds,
                                          ...entreprisesPage.map((c) => c.id),
                                        ])
                                      )
                                    );
                                  } else {
                                    const idsPage = new Set(entreprisesPage.map((c) => c.id));
                                    setSelectedCompanyIds((prev) =>
                                      prev.filter((id) => !idsPage.has(id))
                                    );
                                  }
                                }}
                                className="rounded border-slate-300 text-emerald-600"
                              />
                            </th>
                            <th className="py-2.5 pr-3 font-semibold">{ap.colEntreprise}</th>
                            <th className="py-2.5 pr-3 font-semibold">{ap.colProprietaire} / Activité</th>
                            <th className="py-2.5 pr-3 font-semibold">Onboarding & Quotas</th>
                            <th className="py-2.5 pr-3 font-semibold">{ap.colForfait}</th>
                            <th className="py-2.5 pr-3 font-semibold">{ap.colStatut}</th>
                            <th className="py-2.5 pr-3 font-semibold">{ap.colEcheanceFinEssai}</th>
                            <th className="py-2.5 font-semibold text-right">{ap.colAction}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                          {entreprisesPage.map((c) => {
                            const sub = c.subscription;
                            const aAnomalie = Boolean(c.hasAnomaly || (c.anomalies && c.anomalies.length > 0));
                            const usersPct =
                              c.usageMetrics?.maxUsers && c.usageMetrics.maxUsers > 0
                                ? Math.min(
                                  100,
                                  Math.round((c.usageMetrics.usersCount / c.usageMetrics.maxUsers) * 100)
                                )
                                : 0;
                            const invPct =
                              c.usageMetrics?.maxInvoices && c.usageMetrics.maxInvoices > 0
                                ? Math.min(
                                  100,
                                  Math.round(
                                    (c.usageMetrics.invoicesCount / c.usageMetrics.maxInvoices) * 100
                                  )
                                )
                                : 0;
                            const storagePct =
                              c.usageMetrics?.maxStorageBytes && c.usageMetrics.maxStorageBytes > 0
                                ? Math.min(
                                  100,
                                  Math.round(
                                    (c.usageMetrics.storageBytes / c.usageMetrics.maxStorageBytes) * 100
                                  )
                                )
                                : 0;

                            return (
                              <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                                <td className="py-3 pr-2 align-top">
                                  <input
                                    type="checkbox"
                                    aria-label={`Sélectionner ${c.name}`}
                                    checked={selectedCompanyIds.includes(c.id)}
                                    onChange={(e) => {
                                      setSelectedCompanyIds((prev) =>
                                        e.target.checked
                                          ? [...prev, c.id]
                                          : prev.filter((id) => id !== c.id)
                                      );
                                    }}
                                    className="rounded border-slate-300 text-emerald-600"
                                  />
                                </td>
                                <td className="py-3 pr-3 align-top">
                                  <div className="flex items-start gap-2.5">
                                    <LogoEntreprisePlateforme
                                      name={c.name}
                                      logoDataUrl={c.logoDataUrl}
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                                          {c.name}
                                        </span>
                                        {aAnomalie && <BadgeStatut status="anomalie" />}
                                        {c.isSuspended && <BadgeStatut status="suspendu" />}
                                      </div>
                                      <div className="text-[11px] text-slate-500 mt-0.5">
                                        {c.sector} · {c.city || '—'}, {c.country} · {c.primaryCurrency}
                                        {c.nif ? t(ap.idFiscalInline, { nif: c.nif }) : ''}
                                      </div>
                                      {c.createdAt && (
                                        <div className="text-[10px] font-mono tabular-nums text-slate-400">
                                          {t(ap.creeLePrefix, { date: formaterDateCourte(c.createdAt) })}
                                        </div>
                                      )}
                                      {aAnomalie && c.anomalies && c.anomalies.length > 0 && (
                                        <div className="mt-1 text-[10px] text-red-600 dark:text-red-400">
                                          {c.anomalies.map((a) => a.label).join(' · ')}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </td>

                                <td className="py-3 pr-3 align-top">
                                  <div className="font-medium text-slate-800 dark:text-slate-200">
                                    {c.ownerName || (
                                      <span className="text-red-600 dark:text-red-400 font-semibold">
                                        Sans propriétaire
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-500">{c.ownerEmail || '—'}</div>
                                  <div className="text-[10px] text-slate-400 font-mono tabular-nums mt-0.5">
                                    Conn. : {formaterDateCourte(c.ownerLastLogin)} · Act. :{' '}
                                    {formaterDateCourte(c.lastActivityAt)}
                                  </div>
                                </td>

                                <td className="py-3 pr-3 align-top min-w-[165px] space-y-1.5">
                                  <div className="flex items-center justify-between text-[11px]">
                                    <span className="text-slate-500">Onboarding</span>
                                    <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                                      {c.onboardingCounters?.completedCount ?? 0}/
                                      {c.onboardingCounters?.totalSteps ?? 3}
                                    </span>
                                  </div>
                                  <div className="space-y-1 text-[10px] text-slate-500 font-mono tabular-nums">
                                    <div>
                                      Membres : {c.usageMetrics?.usersCount ?? c.membersCount}
                                      {c.usageMetrics?.maxUsers ? `/${c.usageMetrics.maxUsers}` : ''}
                                      {c.usageMetrics?.maxUsers && (
                                        <div className="h-1 w-full bg-slate-200 dark:bg-slate-800 rounded-full mt-0.5 overflow-hidden">
                                          <div
                                            className={`h-full rounded-full ${usersPct >= 90 ? 'bg-red-500' : 'bg-emerald-600'}`}
                                            style={{ width: `${usersPct}%` }}
                                          />
                                        </div>
                                      )}
                                    </div>
                                    <div>
                                      Fact./mois : {c.usageMetrics?.invoicesCount ?? 0}
                                      {c.usageMetrics?.maxInvoices ? `/${c.usageMetrics.maxInvoices}` : ''}
                                      {c.usageMetrics?.maxInvoices && (
                                        <div className="h-1 w-full bg-slate-200 dark:bg-slate-800 rounded-full mt-0.5 overflow-hidden">
                                          <div
                                            className={`h-full rounded-full ${invPct >= 90 ? 'bg-red-500' : 'bg-emerald-600'}`}
                                            style={{ width: `${invPct}%` }}
                                          />
                                        </div>
                                      )}
                                    </div>
                                    <div>
                                      Stockage : {formaterOctets(c.usageMetrics?.storageBytes)}
                                      {c.usageMetrics?.maxStorageBytes
                                        ? `/${formaterOctets(c.usageMetrics.maxStorageBytes)}`
                                        : ''}
                                      {c.usageMetrics?.maxStorageBytes && (
                                        <div className="h-1 w-full bg-slate-200 dark:bg-slate-800 rounded-full mt-0.5 overflow-hidden">
                                          <div
                                            className={`h-full rounded-full ${storagePct >= 90 ? 'bg-amber-500' : 'bg-emerald-600'}`}
                                            style={{ width: `${storagePct}%` }}
                                          />
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </td>

                                <td className="py-3 pr-3 align-top">
                                  <div className="font-medium">{sub?.planNameSnapshot || 'Pro'}</div>
                                  <div className="text-[11px] text-slate-400">
                                    {t(ap.cyclePrefix, { cycle: sub?.billingCycle || 'aucun' })}
                                  </div>
                                </td>

                                <td className="py-3 pr-3 align-top">
                                  <div className="space-y-1">
                                    {sub ? <BadgeStatut status={sub.status} /> : '—'}
                                    {(c.pendingPaymentsCount ?? 0) > 0 && (
                                      <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                        {c.pendingPaymentsCount} paiement(s) en attente
                                      </div>
                                    )}
                                  </div>
                                </td>

                                <td className="py-3 pr-3 align-top font-mono tabular-nums text-[11px] text-slate-500">
                                  {sub?.status === 'essai'
                                    ? formaterDateEcheance(sub.trialEndAt)
                                    : formaterDateEcheance(sub?.currentPeriodEnd)}
                                </td>

                                <td className="py-3 align-top text-right">
                                  <BoutonSecondaire onClick={() => setEntrepriseModaleId(c.id)}>
                                    {ap.gererBtn}
                                  </BoutonSecondaire>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Vue Cartes Mobile (< md) */}
                    <div className="md:hidden space-y-3">
                      {entreprisesPage.map((c) => {
                        const sub = c.subscription;
                        const aAnomalie = Boolean(c.hasAnomaly || (c.anomalies && c.anomalies.length > 0));
                        return (
                          <div
                            key={c.id}
                            className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-2.5 min-w-0">
                                <LogoEntreprisePlateforme
                                  name={c.name}
                                  logoDataUrl={c.logoDataUrl}
                                />
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-1.5">
                                    <span>{c.name}</span>
                                    {aAnomalie && <BadgeStatut status="anomalie" />}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {c.sector} · {c.city || '—'}, {c.country}
                                  </div>
                                </div>
                              </div>
                              {sub && <BadgeStatut status={sub.status} />}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-300">
                              Propriétaire : {c.ownerName || 'Aucun'} ({c.ownerEmail || '—'})
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 font-mono tabular-nums">
                              <span>
                                Onboarding {c.onboardingCounters?.completedCount ?? 0}/3 ·{' '}
                                {c.membersCount} membre(s)
                              </span>
                              <span>
                                Éch. :{' '}
                                {sub?.status === 'essai'
                                  ? formaterDateEcheance(sub.trialEndAt)
                                  : formaterDateEcheance(sub?.currentPeriodEnd)}
                              </span>
                            </div>
                            <div className="flex justify-end">
                              <BoutonSecondaire onClick={() => setEntrepriseModaleId(c.id)}>
                                {ap.gererBtn}
                              </BoutonSecondaire>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Pagination */}
                    {totalPagesEntreprises > 1 && (
                      <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
                        <span className="font-mono tabular-nums">
                          Page {Math.min(pageEntreprises, totalPagesEntreprises)} /{' '}
                          {totalPagesEntreprises} ({entreprisesFiltrees.length} résultats)
                        </span>
                        <div className="flex items-center gap-2">
                          <BoutonSecondaire
                            disabled={pageEntreprises <= 1}
                            onClick={() => setPageEntreprises((p) => Math.max(1, p - 1))}
                          >
                            Précédent
                          </BoutonSecondaire>
                          <BoutonSecondaire
                            disabled={pageEntreprises >= totalPagesEntreprises}
                            onClick={() =>
                              setPageEntreprises((p) => Math.min(totalPagesEntreprises, p + 1))
                            }
                          >
                            Suivant
                          </BoutonSecondaire>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </Carte>
            </div>
          )}

          {/* ==================== ONGLET 2 : FILE DE VALIDATION DES PAIEMENTS ==================== */}
          {ongletActif === 'paiements' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-600 dark:text-slate-300">Statut :</span>
                  <select
                    value={filtreQueueStatut}
                    onChange={(e) =>
                      setFiltreQueueStatut(
                        e.target.value as 'tous' | 'EN_VERIFICATION' | 'EN_ATTENTE'
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="tous">Tous en attente ({platformAdminOverview.paymentQueue?.length || 0})</option>
                    <option value="EN_VERIFICATION">Preuve soumise (En vérification)</option>
                    <option value="EN_ATTENTE">En attente de preuve</option>
                  </select>
                </div>
              </div>

              <Carte
                title="File de validation des paiements (MonCash, virement, etc.)"
                subtitle="Validez ou refusez les preuves soumises avec traçabilité et notification automatique au propriétaire."
              >
                {queuePaiements.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    Aucun paiement en attente de validation pour ce filtre.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {queuePaiements.map((pay) => {
                      const occupe = queueActionId === pay.id;
                      return (
                        <div
                          key={pay.id}
                          className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 space-y-2 text-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                                  {pay.companyName || pay.companyId}
                                </span>
                                <BadgeStatut status={pay.status} />
                                {pay.duplicateAttemptSameDay && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-[10px] font-semibold">
                                    {ap.tentativesMultiplesBadge}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Réf. : <span className="font-mono font-semibold">{pay.transactionReference}</span>
                                {' · '}
                                <strong className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                  {formaterMontantAbonnement(pay.amountCents, pay.currency)}
                                </strong>
                                {' · '}
                                {pay.paymentMethod || pay.provider}
                                {' · '}
                                {formaterDateCourte(pay.createdAt)}
                              </div>
                              {pay.proofReference && (
                                <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                                  Preuve soumise : {pay.proofReference}
                                  {pay.proofNote ? ` (${pay.proofNote})` : ''}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {pay.proofImageDataUrl && (
                                <button
                                  type="button"
                                  onClick={() => setQueuePreuveLightbox(pay.proofImageDataUrl || null)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-medium cursor-pointer"
                                >
                                  <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>Capture preuve</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={occupe}
                                onClick={async () => {
                                  setQueueActionId(pay.id);
                                  await validerPaiementAdminAction({
                                    transactionReference: pay.transactionReference,
                                    outcome: 'REUSSI',
                                  });
                                  setQueueActionId(null);
                                }}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <Check className="w-3.5 h-3.5" /> {ap.btnValiderPaiement}
                              </button>
                              <button
                                type="button"
                                disabled={occupe}
                                onClick={() => {
                                  setQueueRefusId(queueRefusId === pay.id ? null : pay.id);
                                  setQueueRefusMotif('');
                                }}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 bg-white dark:bg-slate-950 font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <X className="w-3.5 h-3.5" /> {ap.btnRefuserPaiement}
                              </button>
                            </div>
                          </div>

                          {queueRefusId === pay.id && (
                            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                value={queueRefusMotif}
                                onChange={(e) => setQueueRefusMotif(e.target.value)}
                                placeholder="Motif obligatoire du refus (visible par le propriétaire) *"
                                className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-800 bg-white dark:bg-slate-950"
                              />
                              <button
                                type="button"
                                disabled={queueRefusMotif.trim().length < 3 || occupe}
                                onClick={async () => {
                                  setQueueActionId(pay.id);
                                  const res = await validerPaiementAdminAction({
                                    transactionReference: pay.transactionReference,
                                    outcome: 'ECHOUE',
                                    reason: queueRefusMotif.trim(),
                                  });
                                  setQueueActionId(null);
                                  if (res.ok) {
                                    setQueueRefusId(null);
                                    setQueueRefusMotif('');
                                  }
                                }}
                                className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                              >
                                {ap.confirmRefusPaiement}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Carte>
            </div>
          )}

          {/* ==================== ONGLET 3 : FORFAITS, COUPONS & FEATURE FLAGS ==================== */}
          {ongletActif === 'forfaits' && (
            <div className="space-y-6">
              <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-600 dark:text-slate-300">
                <span>{ap.noteDeviseForfaits}</span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {plans.map((plan) => (
                  <EditeurPlanPlateforme
                    key={plan.code}
                    plan={plan}
                    platformDefaultCurrency={plateforme.defaultCurrency || 'HTG'}
                    platformDefaultTrialDays={plateforme.defaultTrialDays ?? 30}
                    canEdit={actorRole === 'superutilisateur'}
                    onSave={mettreAJourTarifPlanAction}
                  />
                ))}
              </div>
            </div>
          )}

          {/* ==================== ONGLET COUPONS PROMOTIONNELS ==================== */}
          {ongletActif === 'coupons' && (
            <div className="space-y-6">
              {/* Coupons promotionnels */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <Carte
                  className="lg:col-span-5"
                  title="Créer un coupon promotionnel"
                  subtitle="Remise en pourcentage ou montant fixe sur un forfait"
                >
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const res = await creerCouponPlateforme({
                        code: couponCode.trim().toUpperCase(),
                        description: couponDesc.trim(),
                        discountType: couponType,
                        discountValue: Number(couponValeur) || 0,
                        currency: plateforme.defaultCurrency || 'HTG',
                        applicablePlanCode: couponPlanCode.trim(),
                        maxRedemptions: couponMaxRedemptions
                          ? Math.max(1, parseInt(couponMaxRedemptions, 10) || 1)
                          : null,
                        isActive: true,
                        reason: couponReason.trim() || 'Création coupon console plateforme',
                      });
                      if (res.ok) {
                        setCouponCode('');
                        setCouponDesc('');
                        setCouponReason('');
                      }
                    }}
                    className="space-y-3 text-xs"
                  >
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block font-semibold mb-1">Code *</label>
                        <input
                          type="text"
                          required
                          value={couponCode}
                          onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                          placeholder="BIENVENUE20"
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Type</label>
                        <select
                          value={couponType}
                          onChange={(e) =>
                            setCouponType(e.target.value as 'percent' | 'fixed_cents')
                          }
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        >
                          <option value="percent">Pourcentage (%)</option>
                          <option value="fixed_cents">Montant fixe (centimes)</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2.5">
                      <div>
                        <label className="block font-semibold mb-1">Valeur *</label>
                        <input
                          type="number"
                          min={1}
                          required
                          value={couponValeur}
                          onChange={(e) => setCouponValeur(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Forfait cible</label>
                        <select
                          value={couponPlanCode}
                          onChange={(e) => setCouponPlanCode(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        >
                          <option value="">Tous</option>
                          {plans.map((p) => (
                            <option key={p.code} value={p.code}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Limite util.</label>
                        <input
                          type="number"
                          min={1}
                          value={couponMaxRedemptions}
                          onChange={(e) => setCouponMaxRedemptions(e.target.value)}
                          placeholder="Illimité"
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
                        />
                      </div>
                    </div>
                    <input
                      type="text"
                      value={couponDesc}
                      onChange={(e) => setCouponDesc(e.target.value)}
                      placeholder="Description interne"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <div className="flex justify-end">
                      <BoutonPrincipal type="submit" disabled={!couponCode.trim()}>
                        <Tag className="w-3.5 h-3.5" /> Créer le coupon
                      </BoutonPrincipal>
                    </div>
                  </form>
                </Carte>

                <Carte
                  className="lg:col-span-7"
                  title={`Coupons enregistrés (${coupons.length})`}
                  subtitle="Activez, suspendez ou supprimez les codes promotionnels"
                >
                  {coupons.length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center">
                      Aucun coupon promotionnel configuré.
                    </p>
                  ) : (
                    <div className="space-y-2 text-xs">
                      {coupons.map((cp) => (
                        <div
                          key={cp.id}
                          className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                {cp.code}
                              </span>
                              <BadgeStatut status={cp.isActive ? 'actif' : 'annule'} />
                              <span className="font-mono text-emerald-700 dark:text-emerald-400">
                                {cp.discountType === 'percent'
                                  ? `-${cp.discountValue}%`
                                  : `-${formaterMontantAbonnement(cp.discountValue, (cp.currency as CodeDevise) || 'HTG')}`}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {cp.description || 'Sans description'} · Utilisations :{' '}
                              {cp.redemptionsCount}
                              {cp.maxRedemptions ? `/${cp.maxRedemptions}` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <BoutonSecondaire
                              onClick={() =>
                                void majCouponPlateforme(cp.id, { isActive: !cp.isActive })
                              }
                            >
                              {cp.isActive ? 'Désactiver' : 'Activer'}
                            </BoutonSecondaire>
                            <BoutonSecondaire onClick={() => void supprimerCouponPlateforme(cp.id)}>
                              <Trash2 className="w-3.5 h-3.5 text-red-600" />
                            </BoutonSecondaire>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Carte>
              </div>
            </div>
          )}

          {/* ==================== FEATURE FLAGS (CONFIGURATION) ==================== */}
          {ongletActif === 'configuration' && (
            <div className="space-y-6">
              {/* Feature Flags */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <Carte
                  className="lg:col-span-5"
                  title="Créer / Mettre à jour un Feature Flag"
                  subtitle="Activable globalement ou ciblé par forfait"
                >
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const res = await enregistrerFeatureFlagPlateforme({
                        key: flagKey.trim(),
                        name: flagName.trim(),
                        description: flagDesc.trim(),
                        enabledGlobally: flagGlobal,
                        planCodes: flagPlanCodes,
                      });
                      if (res.ok) {
                        setFlagKey('');
                        setFlagName('');
                        setFlagDesc('');
                        setFlagPlanCodes([]);
                      }
                    }}
                    className="space-y-3 text-xs"
                  >
                    <input
                      type="text"
                      required
                      value={flagKey}
                      onChange={(e) => setFlagKey(e.target.value)}
                      placeholder="Clé technique (ex: pos_hors_ligne) *"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={flagName}
                      onChange={(e) => setFlagName(e.target.value)}
                      placeholder="Libellé fonctionnel *"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <input
                      type="text"
                      value={flagDesc}
                      onChange={(e) => setFlagDesc(e.target.value)}
                      placeholder="Description"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={flagGlobal}
                          onChange={(e) => setFlagGlobal(e.target.checked)}
                          className="rounded border-slate-300 text-emerald-600"
                        />
                        <span>Activé globalement</span>
                      </label>
                      {plans.map((p) => (
                        <label key={p.code} className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={flagPlanCodes.includes(p.code)}
                            onChange={(e) =>
                              setFlagPlanCodes((prev) =>
                                e.target.checked
                                  ? [...prev, p.code]
                                  : prev.filter((c) => c !== p.code)
                              )
                            }
                            className="rounded border-slate-300 text-emerald-600"
                          />
                          <span>{p.name}</span>
                        </label>
                      ))}
                    </div>
                    <div className="flex justify-end">
                      <BoutonPrincipal type="submit" disabled={!flagKey.trim() || !flagName.trim()}>
                        <Flag className="w-3.5 h-3.5" /> Enregistrer le flag
                      </BoutonPrincipal>
                    </div>
                  </form>
                </Carte>

                <Carte
                  className="lg:col-span-7"
                  title={`Feature flags actifs (${featureFlags.length})`}
                  subtitle="Déploiement progressif des modules par forfait ou entreprise"
                >
                  <div className="space-y-2 text-xs">
                    {featureFlags.map((ff) => (
                      <div
                        key={ff.key}
                        className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold">{ff.name}</span>
                            <span className="font-mono text-[11px] text-slate-400">{ff.key}</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {ff.description || '—'} · Forfaits :{' '}
                            {ff.planCodes.length > 0 ? ff.planCodes.join(', ') : 'Aucun'}
                          </div>
                        </div>
                        <BoutonSecondaire
                          onClick={() =>
                            void enregistrerFeatureFlagPlateforme({
                              key: ff.key,
                              name: ff.name,
                              description: ff.description,
                              enabledGlobally: !ff.enabledGlobally,
                              planCodes: ff.planCodes,
                              companyIds: ff.companyIds,
                            })
                          }
                        >
                          {ff.enabledGlobally ? 'Global : Activé' : 'Global : Désactivé'}
                        </BoutonSecondaire>
                      </div>
                    ))}
                  </div>
                </Carte>
              </div>
            </div>
          )}

          {/* ==================== ONGLET 4 : UTILISATEURS & SÉCURITÉ ==================== */}
          {ongletActif === 'utilisateurs' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[240px] max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={rechercheUser}
                    onChange={(e) => setRechercheUser(e.target.value)}
                    placeholder={ap.rechercherUserPlaceholder}
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <select
                    value={triUsers}
                    onChange={(e) => setTriUsers(e.target.value as 'desc' | 'asc')}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="desc">{ap.triDecroissant}</option>
                    <option value="asc">{ap.triCroissant}</option>
                  </select>
                  <select
                    value={filtreUser}
                    onChange={(e) =>
                      setFiltreUser(
                        e.target.value as
                        | 'tous'
                        | 'superusers'
                        | 'staff'
                        | 'plateforme_staff'
                        | 'actifs'
                        | 'inactifs'
                      )
                    }
                    className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="tous">{ap.filtreTousComptes}</option>
                    <option value="superusers">{ap.filtreSuperusers}</option>
                    <option value="plateforme_staff">Staff plateforme (Support / Finance / Tech)</option>
                    <option value="staff">{ap.filtreStaff}</option>
                    <option value="actifs">{ap.filtreActifs}</option>
                    <option value="inactifs">{ap.filtreInactifs}</option>
                  </select>
                </div>
              </div>

              <Carte>
                {utilisateursFiltres.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">{ap.aucunUser}</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 pr-3 font-semibold">{ap.colUtilisateur}</th>
                          <th className="py-2.5 pr-3 font-semibold">2FA & Téléphone</th>
                          <th className="py-2.5 pr-3 font-semibold">{ap.colDossiersRoles}</th>
                          <th className="py-2.5 pr-3 font-semibold">Rôle plateforme & Privilèges</th>
                          <th className="py-2.5 font-semibold text-right">{ap.colActions}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {utilisateursFiltres.map((u) => {
                          const estMoi = u.id === currentUserId;
                          return (
                            <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                              <td className="py-3 pr-3">
                                <div className="flex items-center gap-2.5">
                                  <AvatarUtilisateur
                                    name={u.fullName}
                                    avatarDataUrl={u.avatarDataUrl || u.googlePictureUrl}
                                    size="sm"
                                  />
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                                      <span className="truncate">{u.fullName}</span>
                                      {estMoi && (
                                        <span className="text-[10px] text-emerald-700 dark:text-emerald-400 shrink-0">
                                          {ap.vousBadge}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-slate-500 truncate">{u.email}</div>
                                    <div className="text-[10px] font-mono tabular-nums text-slate-400">
                                      {u.username ? `@${u.username} · ` : ''}
                                      Dernière conn. : {formaterDateCourte(u.lastLogin)}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 pr-3 space-y-1">
                                <div>
                                  <BadgeStatut status={u.twoFactorEnabled ? 'actif' : 'en_attente'} />
                                  <span className="ml-1.5 text-[11px] text-slate-500">
                                    {u.twoFactorEnabled ? '2FA activée' : '2FA inactive'}
                                  </span>
                                </div>
                                <div className="font-mono text-[11px] text-slate-500">
                                  {u.phoneE164 || '—'}
                                </div>
                              </td>
                              <td className="py-3 pr-3">
                                <div className="font-mono tabular-nums font-semibold">
                                  {t(ap.dossiersCount, { count: u.companiesCount })}
                                </div>
                                <div className="text-[11px] text-slate-500">{u.rolesSummary || '—'}</div>
                              </td>
                              <td className="py-3 pr-3 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <BadgeStatut status={u.isActive ? 'actif' : 'annule'} />
                                  {u.isSuperuser ? (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-semibold text-[11px]">
                                      <ShieldCheck className="w-3 h-3" /> {ap.privSuperuser}
                                    </span>
                                  ) : (
                                    <select
                                      disabled={actorRole !== 'superutilisateur'}
                                      value={u.platformRole || ''}
                                      onChange={(e) =>
                                        void majUtilisateurPlateforme(u.id, {
                                          platformRole: e.target.value,
                                          reason: `Attribution rôle plateforme : ${e.target.value || 'aucun'}`,
                                        })
                                      }
                                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                                    >
                                      <option value="">Utilisateur standard</option>
                                      <option value="support">Staff · Support</option>
                                      <option value="finance">Staff · Finance</option>
                                      <option value="technique">Staff · Technique</option>
                                    </select>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 text-right">
                                <div className="inline-flex flex-nowrap items-center justify-end gap-1.5 whitespace-nowrap">
                                  {!estMoi && actorRole === 'superutilisateur' && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void majUtilisateurPlateforme(u.id, {
                                            isActive: !u.isActive,
                                          })
                                        }
                                        title={u.isActive ? ap.desactiver : ap.activer}
                                        aria-label={u.isActive ? ap.desactiver : ap.activer}
                                        className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
                                      >
                                        {u.isActive ? (
                                          <UserX className="w-3.5 h-3.5 text-red-600" />
                                        ) : (
                                          <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                                        )}
                                      </button>
                                      {!u.isSuperuser && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void majUtilisateurPlateforme(u.id, {
                                              isStaff: !u.isStaff,
                                            })
                                          }
                                          title={u.isStaff ? ap.retirerStaff : ap.donnerStaff}
                                          aria-label={u.isStaff ? ap.retirerStaff : ap.donnerStaff}
                                          className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
                                        >
                                          {u.isStaff ? (
                                            <ShieldOff className="w-3.5 h-3.5 text-amber-600" />
                                          ) : (
                                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                                          )}
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void deconnecterUtilisateurPlateforme(
                                            u.id,
                                            'Déconnexion forcée depuis la console plateforme'
                                          )
                                        }
                                        title="Déconnecter l'utilisateur"
                                        aria-label="Déconnecter l'utilisateur"
                                        className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors shrink-0 cursor-pointer"
                                      >
                                        <LogOut className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    disabled={estMoi}
                                    onClick={() => {
                                      setUtilisateurModaleMdp(u);
                                      setModeReinitMdp('temp_password');
                                      setMdpTempUser('');
                                      setExigerChangementUser(true);
                                      setRevoquerSessionsUser(true);
                                      setCanalReinitUser('auto');
                                      setErreurReinitUser(null);
                                      setConfirmationMdpTempUser(null);
                                      setMdpCopie(false);
                                    }}
                                    title={estMoi ? ap.reinitialiserMdpSoiTooltip : ap.reinitialiserMdpBtn}
                                    aria-label={estMoi ? ap.reinitialiserMdpSoiTooltip : ap.reinitialiserMdpBtn}
                                    className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0 cursor-pointer"
                                  >
                                    <KeyRound className="w-3.5 h-3.5 text-emerald-600" />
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

              {/* Sécurité : Sessions actives & Tentatives échouées */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <Carte
                  title={`Sessions actives (${sessionsActives.length})`}
                  subtitle="Déconnexion forcée immédiate possible pour tout compte"
                >
                  {sessionsActives.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4">Aucune session active remontée.</p>
                  ) : (
                    <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
                      {sessionsActives.map((s) => (
                        <div
                          key={s.id}
                          className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold truncate">
                              {s.userName || s.userEmail}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 truncate">
                              IP {s.ipAddress || '—'} · Vu {formaterDateCourte(s.lastSeenAt)}
                            </div>
                          </div>
                          <BoutonSecondaire
                            onClick={() =>
                              void deconnecterUtilisateurPlateforme(
                                s.userId,
                                'Révocation de session active depuis Sécurité'
                              )
                            }
                          >
                            Déconnecter
                          </BoutonSecondaire>
                        </div>
                      ))}
                    </div>
                  )}
                </Carte>

                <Carte
                  title={`Connexions échouées récentes (${failedLogins.length})`}
                  subtitle="Surveillance des tentatives d'accès refusées"
                >
                  {failedLogins.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4">Aucune connexion échouée récente.</p>
                  ) : (
                    <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
                      {failedLogins.map((fl, idx) => (
                        <div
                          key={fl.id || `${fl.identifier}-${idx}`}
                          className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-mono font-semibold truncate">{fl.identifier}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {fl.reason} · IP {fl.ipAddress || '—'}
                            </div>
                          </div>
                          <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                            {formaterDateCourte(fl.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </Carte>
              </div>
            </div>
          )}

          {/* ==================== ONGLET 5 : SUPPORT, ANNONCES, RGPD & ACCÈS ==================== */}
          {ongletActif === 'support' && (
            <div className="space-y-6">
              {/* Tickets de support */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <Carte
                  className="lg:col-span-4"
                  title="Nouveau ticket de support"
                  subtitle="Enregistrer une demande client ou interne"
                >
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const res = await creerTicketPlateforme({
                        companyId: ticketCompanyId || undefined,
                        requesterEmail: ticketEmail.trim(),
                        subject: ticketSubject.trim(),
                        description: ticketDesc.trim(),
                        priority: ticketPriority,
                      });
                      if (res.ok) {
                        setTicketEmail('');
                        setTicketSubject('');
                        setTicketDesc('');
                      }
                    }}
                    className="space-y-3 text-xs"
                  >
                    <select
                      value={ticketCompanyId}
                      onChange={(e) => setTicketCompanyId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">Entreprise (optionnel)…</option>
                      {platformAdminOverview.companies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="email"
                      required
                      value={ticketEmail}
                      onChange={(e) => setTicketEmail(e.target.value)}
                      placeholder="Courriel du demandeur *"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <input
                      type="text"
                      required
                      value={ticketSubject}
                      onChange={(e) => setTicketSubject(e.target.value)}
                      placeholder="Objet du ticket *"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <select
                      value={ticketPriority}
                      onChange={(e) =>
                        setTicketPriority(
                          e.target.value as 'basse' | 'normale' | 'haute' | 'urgente'
                        )
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="basse">Priorité basse</option>
                      <option value="normale">Priorité normale</option>
                      <option value="haute">Priorité haute</option>
                      <option value="urgente">Priorité urgente</option>
                    </select>
                    <textarea
                      rows={3}
                      value={ticketDesc}
                      onChange={(e) => setTicketDesc(e.target.value)}
                      placeholder="Description détaillée"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <div className="flex justify-end">
                      <BoutonPrincipal type="submit" disabled={!ticketSubject.trim() || !ticketEmail.includes('@')}>
                        <Ticket className="w-3.5 h-3.5" /> Créer le ticket
                      </BoutonPrincipal>
                    </div>
                  </form>
                </Carte>

                <Carte
                  className="lg:col-span-8"
                  title={`Tickets de support (${tickets.length})`}
                  subtitle="Suivi de statut et priorité par entreprise"
                >
                  {tickets.length === 0 ? (
                    <p className="text-xs text-slate-500 py-8 text-center">Aucun ticket enregistré.</p>
                  ) : (
                    <div className="space-y-2.5 max-h-96 overflow-y-auto text-xs">
                      {tickets.map((tk) => (
                        <div
                          key={tk.id}
                          className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-bold text-slate-500">{tk.reference}</span>
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {tk.subject}
                              </span>
                              <BadgeStatut status={tk.priority} />
                              <BadgeStatut status={tk.status} />
                            </div>
                            <select
                              value={tk.status}
                              onChange={(e) =>
                                void majTicketPlateforme({
                                  id: tk.id,
                                  status: e.target.value as
                                    | 'ouvert'
                                    | 'en_cours'
                                    | 'en_attente'
                                    | 'resolu'
                                    | 'ferme',
                                })
                              }
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            >
                              <option value="ouvert">Ouvert</option>
                              <option value="en_cours">En cours</option>
                              <option value="en_attente">En attente</option>
                              <option value="resolu">Résolu</option>
                              <option value="ferme">Fermé</option>
                            </select>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {tk.companyName || 'Plateforme'} · {tk.requesterEmail} ·{' '}
                            {formaterDateCourte(tk.createdAt)}
                          </div>
                          {tk.description && <p className="text-slate-600 dark:text-slate-300">{tk.description}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </Carte>
              </div>
            </div>
          )}

          {/* ==================== ONGLET ANNONCES GLOBALES ==================== */}
          {ongletActif === 'annonces' && (
            <div className="space-y-6">
              {/* Annonces globales & E-mail groupé */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <Carte
                  className="lg:col-span-5"
                  title="Publier une annonce globale"
                  subtitle="Bannière affichée aux utilisateurs et/ou envoi e-mail aux propriétaires"
                >
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const res = await creerAnnoncePlateforme({
                        title: annonceTitle.trim(),
                        message: annonceMessage.trim(),
                        severity: annonceSeverity,
                        isActive: true,
                        showBanner: annonceShowBanner,
                        sendEmailToOwners: annonceSendEmail,
                      });
                      if (res.ok) {
                        setAnnonceTitle('');
                        setAnnonceMessage('');
                        setAnnonceSendEmail(false);
                      }
                    }}
                    className="space-y-3 text-xs"
                  >
                    <input
                      type="text"
                      required
                      value={annonceTitle}
                      onChange={(e) => setAnnonceTitle(e.target.value)}
                      placeholder="Titre de l'annonce *"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <textarea
                      rows={3}
                      required
                      value={annonceMessage}
                      onChange={(e) => setAnnonceMessage(e.target.value)}
                      placeholder="Message d'information ou avis de maintenance *"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <select
                      value={annonceSeverity}
                      onChange={(e) =>
                        setAnnonceSeverity(e.target.value as 'info' | 'warning' | 'maintenance')
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="info">Information</option>
                      <option value="warning">Avertissement</option>
                      <option value="maintenance">Maintenance</option>
                    </select>
                    <div className="space-y-1.5">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={annonceShowBanner}
                          onChange={(e) => setAnnonceShowBanner(e.target.checked)}
                          className="rounded border-slate-300 text-emerald-600"
                        />
                        <span>Afficher la bannière dans l’interface</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={annonceSendEmail}
                          onChange={(e) => setAnnonceSendEmail(e.target.checked)}
                          className="rounded border-slate-300 text-emerald-600"
                        />
                        <span>Envoyer un e-mail groupé à tous les propriétaires</span>
                      </label>
                    </div>
                    <div className="flex justify-end">
                      <BoutonPrincipal type="submit" disabled={!annonceTitle.trim() || !annonceMessage.trim()}>
                        <Bell className="w-3.5 h-3.5" /> Publier l’annonce
                      </BoutonPrincipal>
                    </div>
                  </form>
                </Carte>

                <Carte
                  className="lg:col-span-7"
                  title={`Annonces globales (${announcements.length})`}
                  subtitle="Activez ou masquez les bannières en temps réel"
                >
                  {announcements.length === 0 ? (
                    <p className="text-xs text-slate-500 py-8 text-center">Aucune annonce publiée.</p>
                  ) : (
                    <div className="space-y-2.5 text-xs">
                      {announcements.map((an) => (
                        <div
                          key={an.id}
                          className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-start justify-between gap-2"
                        >
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold">{an.title}</span>
                              <BadgeStatut status={an.isActive ? 'actif' : 'annule'} />
                            </div>
                            <p className="text-slate-600 dark:text-slate-300">{an.message}</p>
                            <div className="text-[11px] text-slate-400">
                              Par {an.createdByName} · {formaterDateCourte(an.createdAt)} ·{' '}
                              {an.emailsSentCount} e-mail(s)
                            </div>
                          </div>
                          <BoutonSecondaire
                            onClick={() =>
                              void majAnnoncePlateforme({ id: an.id, isActive: !an.isActive })
                            }
                          >
                            {an.isActive ? 'Désactiver' : 'Activer'}
                          </BoutonSecondaire>
                        </div>
                      ))}
                    </div>
                  )}
                </Carte>
              </div>
            </div>
          )}

          {/* ==================== SUPPORT : DEMANDES RGPD & ACCÈS EXCEPTIONNEL ==================== */}
          {ongletActif === 'support' && (
            <div className="space-y-6">
              {/* Demandes RGPD & Accès exceptionnel Support */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <Carte
                  title="Demandes RGPD (Export & Suppression)"
                  subtitle="Traçabilité stricte sans exposer de contenu comptable à la console"
                >
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const res = await creerDemandeRgpdPlateforme({
                        companyId: rgpdCompanyId,
                        requestType: rgpdType,
                        requesterEmail: rgpdEmail.trim() || undefined,
                        reason: rgpdReason.trim(),
                        processNow: true,
                      });
                      if (res.ok) {
                        setRgpdReason('');
                        setRgpdEmail('');
                      }
                    }}
                    className="space-y-2.5 text-xs pb-4 border-b border-slate-100 dark:border-slate-800"
                  >
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        required
                        value={rgpdCompanyId}
                        onChange={(e) => setRgpdCompanyId(e.target.value)}
                        className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="">Entreprise…</option>
                        {platformAdminOverview.companies.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={rgpdType}
                        onChange={(e) => setRgpdType(e.target.value as 'export' | 'suppression')}
                        className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="export">Export métadonnées RGPD</option>
                        <option value="suppression">Suppression / anonymisation</option>
                      </select>
                    </div>
                    <input
                      type="email"
                      value={rgpdEmail}
                      onChange={(e) => setRgpdEmail(e.target.value)}
                      placeholder="Courriel du demandeur (optionnel)"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={rgpdReason}
                      onChange={(e) => setRgpdReason(e.target.value)}
                      placeholder="Motif réglementaire obligatoire *"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <div className="flex justify-end">
                      <BoutonPrincipal
                        type="submit"
                        disabled={!rgpdCompanyId || rgpdReason.trim().length < 3}
                      >
                        Exécuter et tracer
                      </BoutonPrincipal>
                    </div>
                  </form>

                  <div className="mt-3 space-y-2 max-h-56 overflow-y-auto text-xs">
                    {gdprRequests.map((req) => (
                      <div
                        key={req.id}
                        className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">
                            {req.companyName} · {req.requestType.toUpperCase()}
                          </span>
                          <BadgeStatut status={req.status} />
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{req.traceSummary || req.reason}</div>
                      </div>
                    ))}
                  </div>
                </Carte>

                <Carte
                  title="Accès exceptionnel support (désactivé par défaut)"
                  subtitle="Durée limitée (1 à 72 h) avec motif obligatoire et traçabilité audit"
                >
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const res = await gererAccesSupportPlateforme({
                        action: 'grant',
                        companyId: accesCompanyId,
                        staffUserId: accesStaffUserId || currentUserId,
                        durationHours: Math.max(1, Math.min(72, parseInt(accesHours, 10) || 4)),
                        reason: accesReason.trim(),
                      });
                      if (res.ok) {
                        setAccesReason('');
                      }
                    }}
                    className="space-y-2.5 text-xs pb-4 border-b border-slate-100 dark:border-slate-800"
                  >
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        required
                        value={accesCompanyId}
                        onChange={(e) => setAccesCompanyId(e.target.value)}
                        className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="">Entreprise cible…</option>
                        {platformAdminOverview.companies.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={accesStaffUserId}
                        onChange={(e) => setAccesStaffUserId(e.target.value)}
                        className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="">Moi-même</option>
                        {platformAdminOverview.users
                          .filter((u) => u.isSuperuser || Boolean(u.platformRole))
                          .map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.fullName} ({u.platformRole || 'Superuser'})
                            </option>
                          ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="number"
                        min={1}
                        max={72}
                        value={accesHours}
                        onChange={(e) => setAccesHours(e.target.value)}
                        placeholder="Heures"
                        className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                      />
                      <input
                        type="text"
                        required
                        minLength={3}
                        value={accesReason}
                        onChange={(e) => setAccesReason(e.target.value)}
                        placeholder="Motif ticket support *"
                        className="col-span-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div className="flex justify-end">
                      <BoutonPrincipal
                        type="submit"
                        disabled={!accesCompanyId || accesReason.trim().length < 3}
                      >
                        Accorder accès temporaire
                      </BoutonPrincipal>
                    </div>
                  </form>

                  <div className="mt-3 space-y-2 max-h-56 overflow-y-auto text-xs">
                    {exceptionalAccesses.map((ax) => (
                      <div
                        key={ax.id}
                        className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate">
                            {ax.companyName} → {ax.targetStaffName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {ax.reason} · Expire {formaterDateCourte(ax.expiresAt)}
                          </div>
                        </div>
                        {ax.isActive && !ax.revokedAt ? (
                          <BoutonSecondaire
                            onClick={() =>
                              void gererAccesSupportPlateforme({ action: 'revoke', id: ax.id })
                            }
                          >
                            Révoquer
                          </BoutonSecondaire>
                        ) : (
                          <BadgeStatut status="annule" />
                        )}
                      </div>
                    ))}
                  </div>
                </Carte>
              </div>
            </div>
          )}

          {/* ==================== ONGLET DONS PLATEFORME ==================== */}
          {ongletActif === 'dons' && (
            <div className="space-y-6">
              <Carte
                title="Passerelles de dons en ligne"
                subtitle="Statut en direct récupéré depuis le serveur (Stripe et PayPal)"
                action={
                  <BoutonSecondaire
                    onClick={() => {
                      setPasserellesDonsLoading(true);
                      setPasserellesDonsErreur(null);
                      void clientApi.chargerPasserellesDons().then((res) => {
                        setPasserellesDonsLoading(false);
                        if (res.ok && res.onlineGateways) {
                          setPasserellesDons(res.onlineGateways);
                        } else {
                          setPasserellesDons(null);
                          setPasserellesDonsErreur(
                            res.error || 'Passerelles de dons indisponibles.'
                          );
                        }
                      });
                    }}
                    disabled={passerellesDonsLoading}
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${passerellesDonsLoading ? 'animate-spin' : ''}`}
                    />
                    Vérifier
                  </BoutonSecondaire>
                }
              >
                {passerellesDonsLoading && !passerellesDons ? (
                  <div className="h-24 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
                ) : passerellesDonsErreur ? (
                  <div className="flex items-start gap-2.5 p-3 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <span>{passerellesDonsErreur}</span>
                  </div>
                ) : passerellesDons ? (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                          Stripe
                        </span>
                        <BadgeStatut status={passerellesDons.stripe.enabled ? 'actif' : 'inactif'} />
                      </div>
                      <div className="text-slate-500">
                        {passerellesDons.stripe.enabled
                          ? `Clé publique configurée · ${
                              passerellesDons.stripe.wallets.length > 0
                                ? passerellesDons.stripe.wallets.join(', ')
                                : 'Carte bancaire'
                            }`
                          : 'Passerelle désactivée côté serveur.'}
                      </div>
                    </div>
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                          PayPal
                        </span>
                        <BadgeStatut status={passerellesDons.paypal.enabled ? 'actif' : 'inactif'} />
                      </div>
                      <div className="text-slate-500">
                        {passerellesDons.paypal.enabled
                          ? `Environnement : ${passerellesDons.paypal.env}`
                          : 'Passerelle désactivée côté serveur.'}
                      </div>
                    </div>
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                          Devises acceptées
                        </span>
                        <Heart className="w-4 h-4 text-rose-500" />
                      </div>
                      <div className="font-mono text-slate-700 dark:text-slate-200">
                        {passerellesDons.supportedCurrencies.length > 0
                          ? passerellesDons.supportedCurrencies.join(', ')
                          : 'Aucune devise active'}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    Aucune information de passerelle n’est disponible pour le moment.
                  </p>
                )}
              </Carte>

              <Carte
                title="Historique des dons"
                subtitle="Consultation des contributions enregistrées"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-slate-600 dark:text-slate-300">
                  <p className="max-w-2xl">
                    L’API d’administration des transactions de dons n’est pas encore exposée dans cette console web. Aucune donnée fictive n’est affichée : consultez directement les enregistrements réels dans l’administration Django.
                  </p>
                  {isSuperuser && (
                    <a
                      href={obtenirUrlAdminDjango()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Ouvrir Django Admin
                    </a>
                  )}
                </div>
              </Carte>
            </div>
          )}

          {/* ==================== ONGLET 6 : JOURNAL D'AUDIT (LECTURE SEULE) ==================== */}
          {ongletActif === 'audit' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <input
                  type="text"
                  value={auditActorFilter}
                  onChange={(e) => setAuditActorFilter(e.target.value)}
                  placeholder="Filtrer par acteur (nom ou courriel)…"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 min-w-[200px]"
                />
                <input
                  type="text"
                  value={auditActionFilter}
                  onChange={(e) => setAuditActionFilter(e.target.value)}
                  placeholder="Filtrer par action…"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 min-w-[180px]"
                />
                <select
                  value={auditCompanyFilter}
                  onChange={(e) => setAuditCompanyFilter(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="">Toutes les entreprises</option>
                  {platformAdminOverview.companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <BoutonPrincipal onClick={() => void chargerAuditFiltre()} disabled={auditLoading}>
                  {auditLoading ? 'Chargement…' : 'Filtrer'}
                </BoutonPrincipal>
                {auditLogsFiltres && (
                  <BoutonSecondaire
                    onClick={() => {
                      setAuditActorFilter('');
                      setAuditActionFilter('');
                      setAuditCompanyFilter('');
                      setAuditLogsFiltres(null);
                    }}
                  >
                    Réinitialiser
                  </BoutonSecondaire>
                )}
              </div>

              <Carte
                title="Journal d'audit plateforme (lecture seule)"
                subtitle="Traçabilité immuable des actions administratives, motifs et adresses IP"
              >
                {auditAffiches.length === 0 ? (
                  <p className="text-xs text-slate-500 py-8 text-center">
                    Aucune entrée d’audit pour ces critères.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                          <th className="py-2 pr-3 font-semibold">Date</th>
                          <th className="py-2 pr-3 font-semibold">Acteur</th>
                          <th className="py-2 pr-3 font-semibold">Action</th>
                          <th className="py-2 pr-3 font-semibold">Entreprise / Cible</th>
                          <th className="py-2 pr-3 font-semibold">Motif</th>
                          <th className="py-2 font-semibold">Adresse IP</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {auditAffiches.map((ev) => (
                          <tr key={ev.id}>
                            <td className="py-2.5 pr-3 font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                              {formaterDateCourte(ev.createdAt)}
                            </td>
                            <td className="py-2.5 pr-3">
                              <div className="font-semibold">{ev.actorName || ev.actorEmail}</div>
                              <div className="text-[10px] text-slate-400">{ev.actorRole}</div>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[11px]">{ev.action}</td>
                            <td className="py-2.5 pr-3">
                              {ev.companyName || ev.targetLabel || ev.targetId || '—'}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-300">
                              {ev.reason || '—'}
                            </td>
                            <td className="py-2.5 font-mono text-[11px] text-slate-500">
                              {ev.ipAddress || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Carte>
            </div>
          )}

          {/* ==================== ONGLET SANTÉ TECHNIQUE ==================== */}
          {ongletActif === 'sante' && (
            <div className="space-y-6">
              {/* Santé technique */}
              {health ? (
                <Carte
                  title="Santé technique de la plateforme"
                  subtitle={`Moteur base de données : ${health.databaseEngine} · Vérifié ${formaterDateCourte(health.checkedAt)}`}
                  action={<BadgeStatut status={health.status === 'ok' ? 'actif' : 'anomalie'} />}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs mb-4">
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500">Tâches en échec</div>
                      <div className="mt-1 text-lg font-mono font-bold tabular-nums">
                        {health.failedJobsCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500">E-mails non envoyés</div>
                      <div className="mt-1 text-lg font-mono font-bold tabular-nums">
                        {health.unsentEmailsCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500">Erreurs récentes</div>
                      <div className="mt-1 text-lg font-mono font-bold tabular-nums">
                        {health.recentErrorsCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                      <div className="text-slate-500">Stockage pièces jointes</div>
                      <div className="mt-1 text-lg font-mono font-bold tabular-nums">
                        {formaterOctets(health.totalStorageBytes)}
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    {(health.integrations || []).map((integ) => (
                      <div
                        key={integ.name}
                        className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{integ.name}</div>
                          <div className="text-[11px] text-slate-500 truncate">{integ.detail}</div>
                        </div>
                        <Activity className="w-4 h-4 text-emerald-600 shrink-0" />
                      </div>
                    ))}
                  </div>
                </Carte>
              ) : (
                <Carte
                  title="Santé technique indisponible"
                  subtitle="Aucune mesure de santé n’a été remontée par le serveur."
                >
                  <BoutonSecondaire onClick={() => void chargerApercuPlateformeAdmin(periodeAnalytique)}>
                    <RefreshCw className="w-3.5 h-3.5" /> Actualiser
                  </BoutonSecondaire>
                </Carte>
              )}
            </div>
          )}

          {/* ==================== ONGLET CONFIGURATION & E-MAILS ==================== */}
          {ongletActif === 'configuration' && (
            <div className="space-y-6">
              {/* Logo + Accès Django Admin */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <Carte
                  className="lg:col-span-5"
                  title={ap.logoPlateformeTitre}
                  subtitle={ap.logoPlateformeSousTitre}
                >
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-4 rounded-xl border border-slate-200 bg-white flex flex-col items-center justify-center gap-2 min-h-[112px]">
                        {plateforme.logoDataUrl ? (
                          <img
                            src={plateforme.logoDataUrl}
                            alt={plateforme.platformName}
                            referrerPolicy="no-referrer"
                            className="max-h-14 max-w-full object-contain"
                          />
                        ) : (
                          <div
                            className="w-11 h-11 rounded-lg text-white flex items-center justify-center font-display font-bold text-base"
                            style={{ backgroundColor: accentColor }}
                          >
                            {platformName.slice(0, 2).toUpperCase() || 'CL'}
                          </div>
                        )}
                        <span className="text-[10px] text-slate-400">{ap.fondClair}</span>
                      </div>
                      <div className="p-4 rounded-xl border border-slate-800 bg-slate-950 flex flex-col items-center justify-center gap-2 min-h-[112px]">
                        {plateforme.logoDataUrl ? (
                          <img
                            src={plateforme.logoDataUrl}
                            alt={plateforme.platformName}
                            referrerPolicy="no-referrer"
                            className="max-h-14 max-w-full object-contain"
                          />
                        ) : (
                          <div
                            className="w-11 h-11 rounded-lg text-white flex items-center justify-center font-display font-bold text-base"
                            style={{ backgroundColor: accentColor }}
                          >
                            {platformName.slice(0, 2).toUpperCase() || 'CL'}
                          </div>
                        )}
                        <span className="text-[10px] text-slate-400">{ap.fondSombre}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={inputLogoRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void televerserLogo(f);
                        }}
                      />
                      <BoutonPrincipal
                        disabled={traitementLogo}
                        onClick={() => inputLogoRef.current?.click()}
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
                      {plateforme.logoDataUrl && (
                        <span className="text-[11px] font-mono text-slate-400">
                          {estimerTailleDataUrlKo(plateforme.logoDataUrl)} Ko
                        </span>
                      )}
                    </div>

                    <div>
                      <div className="text-xs font-semibold mb-2 flex items-center gap-1.5">
                        <Palette className="w-3.5 h-3.5 text-slate-500" /> {ap.couleurAccent}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {COULEURS_ACCENT.map((c) => (
                          <button
                            key={c.hex}
                            type="button"
                            onClick={() => setAccentColor(c.hex)}
                            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${accentColor === c.hex
                                ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                : 'border-slate-200 dark:border-slate-700'
                              }`}
                          >
                            <span className={`w-3 h-3 rounded-full ${c.pastille}`} />
                            <span>{c.nom}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </Carte>

                <Carte
                  className="lg:col-span-7"
                  title={ap.djangoAdminTitre}
                  subtitle={ap.djangoAdminSousTitre}
                >
                  <div className="space-y-4 text-xs">
                    <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                      {ap.djangoAdminDesc1} <code className="font-mono">createsuperuser</code>{' '}
                      {ap.djangoAdminDesc2} <code className="font-mono">/clairLivre/</code>.
                    </p>
                    <a
                      href={obtenirUrlAdminDjango()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                    >
                      <ExternalLink className="w-4 h-4" />
                      <span>{ap.ouvrirAdminBtn}</span>
                    </a>
                  </div>
                </Carte>
              </div>

              {/* Paramètres généraux plateforme */}
              <Carte title={ap.configGeneraleTitre} subtitle={ap.configGeneraleSousTitre}>
                <form onSubmit={sauvegarderPlateforme} className="space-y-4 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold mb-1">{ap.nomPlateformeReq}</label>
                      <input
                        type="text"
                        required
                        value={platformName}
                        onChange={(e) => setPlatformName(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{ap.sloganLabel}</label>
                      <input
                        type="text"
                        value={tagline}
                        onChange={(e) => setTagline(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{ap.courrielSupport}</label>
                      <input
                        type="email"
                        value={supportEmail}
                        onChange={(e) => setSupportEmail(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">E-mail d’expédition (SMTP)</label>
                      <input
                        type="email"
                        value={senderEmail}
                        onChange={(e) => setSenderEmail(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{ap.telephone}</label>
                      <input
                        type="text"
                        value={supportPhone}
                        onChange={(e) => setSupportPhone(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{ap.villePays}</label>
                      <input
                        type="text"
                        value={cityCountry}
                        onChange={(e) => setCityCountry(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{ap.deviseDefaut}</label>
                      <select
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
                    <div>
                      <label className="block font-semibold mb-1">Durée d’essai par défaut (jours)</label>
                      <input
                        type="number"
                        min={1}
                        max={90}
                        value={defaultTrialDays}
                        onChange={(e) => setDefaultTrialDays(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Rétention logs & audit (jours)</label>
                      <input
                        type="number"
                        min={30}
                        value={dataRetentionDays}
                        onChange={(e) => setDataRetentionDays(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">{ap.descriptionPublique}</label>
                    <textarea
                      rows={2}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold mb-1">{ap.copyright}</label>
                      <input
                        type="text"
                        value={copyrightText}
                        onChange={(e) => setCopyrightText(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">{ap.mentionConformite}</label>
                      <input
                        type="text"
                        value={legalNotice}
                        onChange={(e) => setLegalNotice(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">{ap.banniereInfo}</label>
                    <input
                      type="text"
                      value={maintenanceNotice}
                      onChange={(e) => setMaintenanceNotice(e.target.value)}
                      placeholder={ap.bannierePlaceholder}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowPublicSignup}
                        onChange={(e) => setAllowPublicSignup(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 text-emerald-600"
                      />
                      <div>
                        <div className="font-semibold">{ap.autoriserSignupTitre}</div>
                        <div className="text-[11px] text-slate-500">{ap.autoriserSignupDesc}</div>
                      </div>
                    </label>
                    <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={requirePlatform2fa}
                        onChange={(e) => setRequirePlatform2fa(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 text-emerald-600"
                      />
                      <div>
                        <div className="font-semibold">2FA obligatoire (comptes plateforme)</div>
                        <div className="text-[11px] text-slate-500">
                          Exige l’activation de la 2FA pour les superusers et le staff plateforme.
                        </div>
                      </div>
                    </label>
                    <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={maintenanceMode}
                        onChange={(e) => setMaintenanceMode(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 text-amber-600"
                      />
                      <div>
                        <div className="font-semibold">Mode maintenance actif</div>
                        <div className="text-[11px] text-slate-500">
                          Affiche le bandeau de maintenance sur toute la plateforme.
                        </div>
                      </div>
                    </label>
                  </div>

                  <div className="flex flex-wrap justify-between gap-2 pt-2">
                    <BoutonSecondaire onClick={() => reinitialiserConfigPlateforme()}>
                      <RotateCcw className="w-3.5 h-3.5" /> {ap.retablirDefaut}
                    </BoutonSecondaire>
                    <BoutonPrincipal type="submit">{ap.enregistrerPlateforme}</BoutonPrincipal>
                  </div>
                </form>
              </Carte>

              {/* Modèles d'e-mails */}
              {templatesListe.length > 0 && (
                <Carte
                  title="Modèles d’e-mails automatisés"
                  subtitle="Personnalisez l’objet et le corps des notifications transactionnelles SaaS"
                >
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
                    <div className="lg:col-span-4 space-y-1.5">
                      {templatesListe.map((tpl) => (
                        <button
                          key={tpl.key}
                          type="button"
                          onClick={() => {
                            setSelectedTemplateKey(tpl.key);
                            setTplSubject(tpl.subject);
                            setTplBody(tpl.bodyText);
                          }}
                          className={`w-full text-left px-3 py-2 rounded-lg border cursor-pointer ${selectedTemplateKey === tpl.key
                              ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 font-semibold text-emerald-800 dark:text-emerald-200'
                              : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900'
                            }`}
                        >
                          <div className="flex items-center gap-1.5">
                            <Mail className="w-3.5 h-3.5 shrink-0" />
                            <span>{tpl.name}</span>
                          </div>
                        </button>
                      ))}
                    </div>

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!selectedTemplateKey) return;
                        await majModeleEmailPlateforme({
                          key: selectedTemplateKey,
                          subject: tplSubject.trim(),
                          bodyText: tplBody,
                        });
                      }}
                      className="lg:col-span-8 space-y-3"
                    >
                      <div>
                        <label className="block font-semibold mb-1">Objet du courriel</label>
                        <input
                          type="text"
                          required
                          value={tplSubject}
                          onChange={(e) => setTplSubject(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Contenu texte</label>
                        <textarea
                          rows={5}
                          required
                          value={tplBody}
                          onChange={(e) => setTplBody(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                        />
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Variables disponibles :{' '}
                        <span className="font-mono">
                          {templatesListe.find((tpl) => tpl.key === selectedTemplateKey)
                            ?.variablesHelp || '—'}
                        </span>
                      </div>
                      <div className="flex justify-end">
                        <BoutonPrincipal type="submit">Enregistrer le modèle</BoutonPrincipal>
                      </div>
                    </form>
                  </div>
                </Carte>
              )}
            </div>
          )}
        </>
      )}

      {/* Modale Gérer Entreprise & Abonnement */}
      <ModaleGererAbonnement
        company={entrepriseModale}
        plans={plans}
        users={platformAdminOverview?.users || []}
        currentActorRole={actorRole}
        onClose={() => setEntrepriseModaleId(null)}
        onUpdateSubscription={majAbonnementEntreprisePlateforme}
        onValidatePayment={validerPaiementAdminAction}
        onInviteOwner={(companyId, payload) =>
          gererProprietaireEntreprisePlateforme(companyId, {
            action: 'invite',
            email: payload.email,
            name: payload.name,
            reason: payload.reason,
          })
        }
        onTransferOwnership={(companyId, payload) =>
          gererProprietaireEntreprisePlateforme(companyId, {
            action: 'transfer',
            targetUserId: payload.targetUserId,
            reason: payload.reason,
          })
        }
        onResetOwnerAccess={(companyId, payload) =>
          relancerEntreprisePlateforme(companyId, {
            reason: `Réinitialisation accès propriétaire : ${payload.reason}`,
          })
        }
        onToggleSuspend={(companyId, payload) =>
          majAbonnementEntreprisePlateforme(companyId, {
            action: payload.action,
            reason: payload.reason,
          })
        }
        onSoftDelete={(companyId, payload) =>
          majAbonnementEntreprisePlateforme(companyId, {
            action: payload.action,
            confirmCompanyName: payload.confirmCompanyName,
            reason: payload.reason,
          })
        }
        onRemind={relancerEntreprisePlateforme}
      />

      {/* Lightbox preuve de paiement depuis la file de validation */}
      <Modale
        open={Boolean(queuePreuveLightbox)}
        onClose={() => setQueuePreuveLightbox(null)}
        title="Capture de justificatif de paiement"
        maxWidthClass="max-w-xl"
      >
        {queuePreuveLightbox && (
          <div className="space-y-3">
            <img
              src={queuePreuveLightbox}
              alt="Justificatif de paiement"
              className="w-full max-h-[65vh] object-contain rounded-lg border border-slate-200 dark:border-slate-700"
            />
            <div className="flex justify-end">
              <BoutonSecondaire onClick={() => setQueuePreuveLightbox(null)}>
                Fermer
              </BoutonSecondaire>
            </div>
          </div>
        )}
      </Modale>

      {/* Modale de réinitialisation sécurisée du mot de passe d'un utilisateur global */}
      <Modale
        open={Boolean(utilisateurModaleMdp)}
        onClose={() => {
          if (!reinitMdpEnCours) fermerModaleMdpUtilisateur();
        }}
        title={
          utilisateurModaleMdp
            ? t('utilisateursPage.modaleMdpTitreNom', { nom: utilisateurModaleMdp.fullName })
            : up.modaleMdpTitre
        }
        subtitle={
          utilisateurModaleMdp
            ? `${utilisateurModaleMdp.email}${utilisateurModaleMdp.username ? ` · @${utilisateurModaleMdp.username}` : ''}`
            : ''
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
                className={`py-1.5 px-2 rounded-md font-semibold transition-colors cursor-pointer ${modeReinitMdp === 'temp_password'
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
                className={`py-1.5 px-2 rounded-md font-semibold transition-colors cursor-pointer ${modeReinitMdp === 'send_reset'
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
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    {up.canalEnvoi}
                  </div>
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
                    className={`flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 ${utilisateurModaleMdp.phoneVerified
                        ? 'cursor-pointer'
                        : 'opacity-50 cursor-not-allowed'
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
