// ============================================================================
// ÉCRAN D'INITIALISATION / SPLASH SCREEN AVEC PRELOADER — CLAIRLIVRE
// Affiché entre la connexion réussie et l'arrivée sur l'espace applicatif.
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  Loader2,
} from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { utiliserTraduction } from '../../traductions';

function MarqueClairLivre({
  logoDataUrl,
  platformName,
}: {
  logoDataUrl?: string;
  platformName: string;
}) {
  const [imageEnErreur, setImageEnErreur] = useState(false);

  if (logoDataUrl && !imageEnErreur) {
    return (
      <img
        src={logoDataUrl}
        alt={platformName}
        referrerPolicy="no-referrer"
        onError={() => setImageEnErreur(true)}
        className="w-11 h-11 rounded-lg object-contain border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1 shrink-0"
      />
    );
  }

  return (
    <div
      className="w-11 h-11 rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 flex items-center justify-center shrink-0"
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 64" className="w-7 h-7">
        <path
          d="M11 17c7-3 14-2 21 3 7-5 14-6 21-3v29c-7-3-14-2-21 3-7-5-14-6-21-3z"
          fill="currentColor"
          className="text-white dark:text-slate-900"
          stroke="#059669"
          strokeLinejoin="round"
          strokeWidth="3.2"
        />
        <path
          d="M32 20v29M17 25c5-1 9 0 12 2m18-2c-5-1-9 0-12 2"
          fill="none"
          stroke="#059669"
          strokeLinecap="round"
          strokeWidth="2.5"
        />
        <path
          d="m19 39 8-7 6 5 12-13m-1 0h7v7"
          fill="none"
          stroke="#0e7490"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="3"
        />
      </svg>
    </div>
  );
}

export function EcranInitialisationConnexion() {
  const {
    workspace,
    activeRoute,
    currentUserName,
    currentUserRole,
    isSuperuser,
    platformRole,
    attachedCompaniesCount,
    postLoginSyncCompleted,
    terminerSplashConnexion,
    obtenirConfigPlateforme,
  } = utiliserMagasinApplication();

  const { dict, t } = utiliserTraduction();
  const s = dict.application.splash;
  const plateforme = obtenirConfigPlateforme();
  const aAccesPlateforme = isSuperuser || Boolean(platformRole);
  const estSuperuserSansDossier = aAccesPlateforme && attachedCompaniesCount === 0;
  const estUtilisateurSansDossier = !aAccesPlateforme && attachedCompaniesCount === 0;
  const entreprise = !estSuperuserSansDossier
    ? workspace.companies[workspace.activeCompanyId]
    : undefined;

  const boutonEntrerRef = useRef<HTMLButtonElement | null>(null);
  const [mouvementReduit] = useState(() =>
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
  const [progression, setProgression] = useState<number>(mouvementReduit ? 100 : 12);
  const [autoRedirectionEnPause, setAutoRedirectionEnPause] = useState(false);
  const [secondesRestantes, setSecondesRestantes] = useState<number>(3);
  const horodatageDebutRef = useRef<number>(Date.now());
  const [delaiSecuriteEcoule, setDelaiSecuriteEcoule] = useState(false);

  // Sécurité : si une requête secondaire met trop de temps, autoriser l'achèvement au bout de 5 s
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDelaiSecuriteEcoule(true);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, []);

  const syncPret = postLoginSyncCompleted || delaiSecuriteEcoule;

  // Progression fluide 12 -> 83 pendant l'attente API, puis 83 -> 100 dès que la sync est prête
  useEffect(() => {
    if (mouvementReduit) {
      setProgression(syncPret ? 100 : 83);
      return;
    }

    const intervalle = window.setInterval(() => {
      const ecoule = Date.now() - horodatageDebutRef.current;
      setProgression((prev) => {
        if (prev >= 100) return 100;

        // Avant que la synchronisation API soit terminée (ou avant le battement minimal de 950 ms),
        // plafonner proprement à 83 % ("Vérification de la synchronisation…").
        const pretPourFinal = syncPret && ecoule >= 950;
        const plafond = pretPourFinal ? 100 : 83;
        if (prev >= plafond) return plafond;

        const pas = prev < 45 ? 7 : prev < 78 ? 5 : pretPourFinal ? 6 : 2;
        return Math.min(plafond, prev + pas);
      });
    }, 65);

    return () => window.clearInterval(intervalle);
  }, [mouvementReduit, syncPret]);

  const estPret = progression >= 100;

  // Focus automatique sur le bouton principal dès que l'écran est prêt
  useEffect(() => {
    if (estPret) {
      boutonEntrerRef.current?.focus();
    }
  }, [estPret]);

  // Compte à rebours discret d'entrée automatique une fois à 100 %, annulable par l'utilisateur
  useEffect(() => {
    if (!estPret || autoRedirectionEnPause) return;
    if (secondesRestantes <= 0) {
      terminerSplashConnexion();
      return;
    }
    const timer = window.setTimeout(() => {
      setSecondesRestantes((v) => v - 1);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [estPret, autoRedirectionEnPause, secondesRestantes, terminerSplashConnexion]);

  const libelleStatutCourant = useMemo(() => {
    if (progression >= 100) return s.stepReady;
    if (progression >= 80) return s.stepSync;
    if (progression >= 55) return s.stepRegisters;
    if (progression >= 28) return s.stepLedger;
    return s.stepSession;
  }, [progression, s]);

  const etapes = useMemo(
    () => [
      { id: 'session', label: s.checkSession, done: progression >= 28 },
      { id: 'ledger', label: s.checkLedger, done: progression >= 55 },
      { id: 'registers', label: s.checkRegisters, done: progression >= 80 },
      { id: 'indicators', label: s.checkIndicators, done: progression >= 100 },
    ],
    [progression, s]
  );

  const sousTitre = estSuperuserSansDossier
    ? s.subtitlePlatform
    : estUtilisateurSansDossier
      ? s.subtitleOnboarding
      : s.subtitleCompany;

  const libelleBoutonEntrer = useMemo(() => {
    if (activeRoute === 'admin-plateforme' || estSuperuserSansDossier) return s.enterPlatform;
    if (activeRoute === 'creer-entreprise' || estUtilisateurSansDossier) return s.enterOnboarding;
    if (activeRoute === 'abonnement') return s.enterSubscription;
    return s.enterDashboard;
  }, [activeRoute, estSuperuserSansDossier, estUtilisateurSansDossier, s]);

  const roleTraduit = isSuperuser
    ? t('roles.Super-admin', 'Super-admin')
    : t(`roles.${currentUserRole}`, currentUserRole);

  const resumeMetriques = useMemo(() => {
    if (estSuperuserSansDossier) {
      const nbEntreprises = Object.keys(workspace.companies || {}).length;
      return [
        { label: s.summaryCompanies, value: String(nbEntreprises) },
        { label: s.summaryCurrency, value: plateforme.defaultCurrency || 'USD' },
      ];
    }
    if (!entreprise) {
      return [{ label: s.summaryCurrency, value: plateforme.defaultCurrency || 'USD' }];
    }
    const nbCaissesEtBanques =
      (entreprise.bankAccounts?.length || 0) + (entreprise.posRegisters?.length || 0);
    return [
      { label: s.summaryAccounts, value: String(entreprise.accounts?.length || 0) },
      { label: s.summaryRegisters, value: String(nbCaissesEtBanques) },
      { label: s.summaryEntries, value: String(entreprise.journalEntries?.length || 0) },
      { label: s.summaryCurrency, value: entreprise.settings.primaryCurrency || 'USD' },
    ];
  }, [
    entreprise,
    estSuperuserSansDossier,
    plateforme.defaultCurrency,
    s.summaryAccounts,
    s.summaryCompanies,
    s.summaryCurrency,
    s.summaryEntries,
    s.summaryRegisters,
    workspace.companies,
  ]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col justify-between px-4 py-6 sm:px-8 sm:py-8">
      {/* En-tête minimaliste (marque + dossier actif en texte sobre) */}
      <header className="w-full max-w-2xl mx-auto flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <MarqueClairLivre
            logoDataUrl={plateforme.logoDataUrl}
            platformName={plateforme.platformName}
          />
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate">
            {plateforme.platformName}
          </span>
        </div>
        {entreprise?.settings.name && (
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
            {entreprise.settings.name}
          </span>
        )}
      </header>

      {/* Panneau central d'initialisation & bienvenue (niveau d'élévation unique) */}
      <main className="w-full max-w-2xl mx-auto my-auto py-8">
        <section
          aria-labelledby="splash-welcome-heading"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm p-6 sm:p-10 space-y-8"
        >
          {/* Bloc Bienvenue personnalisé */}
          <div className="space-y-3">
            <p className="text-xs font-semibold tracking-wider uppercase text-emerald-700 dark:text-emerald-400">
              {t('application.splash.welcomeTitle', undefined, {
                plateforme: plateforme.platformName,
              })}
            </p>
            <h1
              id="splash-welcome-heading"
              className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance"
            >
              {currentUserName || plateforme.platformName}
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-slate-600 dark:text-slate-300">
              <span className="font-medium text-slate-800 dark:text-slate-200">{roleTraduit}</span>
              {entreprise?.settings.name && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                    ·
                  </span>
                  <span>{entreprise.settings.name}</span>
                </>
              )}
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                ·
              </span>
              <span>{sousTitre}</span>
            </div>
          </div>

          {/* Barre de progression & statut en temps réel */}
          <div className="pt-6 border-t border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 min-w-0" aria-live="polite">
                {estPret ? (
                  <CheckCircle2
                    className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <Loader2
                    className="w-4 h-4 text-emerald-600 dark:text-emerald-400 animate-spin shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span className="text-sm font-medium text-slate-700 dark:text-slate-200 truncate">
                  {libelleStatutCourant}
                </span>
              </div>
              <span className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 shrink-0">
                {progression} / 100
              </span>
            </div>

            <div
              role="progressbar"
              aria-valuenow={progression}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={libelleStatutCourant}
              className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
            >
              <div
                className="h-full w-full rounded-full bg-emerald-600 dark:bg-emerald-500 origin-left transition-transform duration-150 ease-out"
                style={{ transform: `scaleX(${Math.max(0.02, progression / 100)})` }}
              />
            </div>

            {/* Étapes de préchargement (liste épurée sans cartes imbriquées) */}
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 pt-2">
              {etapes.map((etape) => (
                <li
                  key={etape.id}
                  className={`flex items-center gap-2 text-xs transition-colors ${
                    etape.done
                      ? 'text-slate-800 dark:text-slate-200 font-medium'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {etape.done ? (
                    <CheckCircle2
                      className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <Circle className="w-3.5 h-3.5 text-slate-300 dark:text-slate-700 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">{etape.label}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Synthèse des données synchronisées (grille typographique sans boîtes imbriquées) */}
          <div className="pt-6 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-4">
            {resumeMetriques.map((m) => (
              <div key={m.label} className="space-y-0.5">
                <p className="text-xs text-slate-500 dark:text-slate-400">{m.label}</p>
                <p className="font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {m.value}
                </p>
              </div>
            ))}
          </div>

          {/* Action d'entrée manuelle vers le tableau de bord */}
          <div className="pt-6 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="text-xs text-slate-500 dark:text-slate-400 min-h-[20px] flex items-center gap-2">
              {estPret && !autoRedirectionEnPause ? (
                <>
                  <span className="tabular-nums">
                    {t('application.splash.autoRedirectNotice', undefined, {
                      seconds: String(secondesRestantes),
                    })}
                  </span>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => setAutoRedirectionEnPause(true)}
                    className="font-medium text-slate-700 dark:text-slate-200 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded"
                  >
                    {s.stayOnScreen}
                  </button>
                </>
              ) : null}
            </div>

            <button
              ref={boutonEntrerRef}
              type="button"
              onClick={terminerSplashConnexion}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>{libelleBoutonEntrer}</span>
              <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
          </div>
        </section>
      </main>

      {/* Pied de page sobre */}
      <footer className="w-full max-w-2xl mx-auto text-center text-xs text-slate-400 dark:text-slate-500">
        {plateforme.platformName} · {plateforme.tagline}
      </footer>
    </div>
  );
}

export const SplashScreen = EcranInitialisationConnexion;
