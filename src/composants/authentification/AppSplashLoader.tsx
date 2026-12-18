// ============================================================================
// APP SPLASH LOADER — PORTAIL D'INITIALISATION SAAS (CLAIRLIVRE × LINEAR/STRIPE)
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Check,
  Loader2,
  RefreshCw,
  RotateCw,
  ShieldCheck,
} from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { utiliserTraduction } from '../../traductions';

const DUREE_MIN_MS = 400;
const DUREE_FONDU_MS = 300;

type EtatMicroEtape = 'pending' | 'in_progress' | 'done' | 'error';

interface MicroEtape {
  id: string;
  label: string;
  state: EtatMicroEtape;
}

function extraireInitiales(nom: string): string {
  const mots = nom.trim().split(/\s+/).filter(Boolean);
  if (mots.length === 0) return 'CL';
  if (mots.length === 1) return mots[0].slice(0, 2).toUpperCase();
  return `${mots[0][0]}${mots[mots.length - 1][0]}`.toUpperCase();
}

export function AppSplashLoader() {
  const { t } = utiliserTraduction();

  const workspace = utiliserMagasinApplication((s) => s.workspace);
  const obtenirConfigPlateforme = utiliserMagasinApplication((s) => s.obtenirConfigPlateforme);
  const apiReady = utiliserMagasinApplication((s) => s.apiReady);
  const isAuthenticated = utiliserMagasinApplication((s) => s.isAuthenticated);
  const isSuperuser = utiliserMagasinApplication((s) => s.isSuperuser);
  const platformRole = utiliserMagasinApplication((s) => s.platformRole);
  const attachedCompaniesCount = utiliserMagasinApplication((s) => s.attachedCompaniesCount);
  const currentUserName = utiliserMagasinApplication((s) => s.currentUserName);
  const currentUserAvatarDataUrl = utiliserMagasinApplication((s) => s.currentUserAvatarDataUrl);
  const currentUserGooglePictureUrl = utiliserMagasinApplication((s) => s.currentUserGooglePictureUrl);
  const avatarUtilisateurActif = currentUserAvatarDataUrl || currentUserGooglePictureUrl;
  const currentUserRole = utiliserMagasinApplication((s) => s.currentUserRole);
  const postLoginSplashActive = utiliserMagasinApplication((s) => s.postLoginSplashActive);
  const postLoginSyncCompleted = utiliserMagasinApplication((s) => s.postLoginSyncCompleted);
  const splashStage = utiliserMagasinApplication((s) => s.splashStage);
  const splashError = utiliserMagasinApplication((s) => s.splashError);
  const terminerSplashConnexion = utiliserMagasinApplication((s) => s.terminerSplashConnexion);
  const revenirAConnexionDepuisSplash = utiliserMagasinApplication(
    (s) => s.revenirAConnexionDepuisSplash
  );
  const initialiserDepuisApi = utiliserMagasinApplication((s) => s.initialiserDepuisApi);

  const plateforme = workspace.platform ?? obtenirConfigPlateforme();
  const entrepriseActive = workspace.companies[workspace.activeCompanyId];
  const aAccesPlateforme = isSuperuser || Boolean(platformRole);
  const estSuperuserSansDossier =
    isAuthenticated && aAccesPlateforme && attachedCompaniesCount === 0;
  const estUtilisateurSansDossier =
    isAuthenticated && !aAccesPlateforme && attachedCompaniesCount === 0;

  const prenomUtilisateur = useMemo(() => {
    const propre = (currentUserName || '').trim();
    if (!propre) return '';
    return propre.split(/\s+/)[0] || '';
  }, [currentUserName]);

  const roleAffiche = useMemo(() => {
    if (!isAuthenticated) return '';
    if (estSuperuserSansDossier) {
      return t('roles.Super-admin', 'Super-admin');
    }
    return t(`roles.${currentUserRole}`, currentUserRole);
  }, [currentUserRole, estSuperuserSansDossier, isAuthenticated, t]);

  const libelleDossier = useMemo(() => {
    if (!isAuthenticated) return '';
    if (estSuperuserSansDossier) return 'Console plateforme';
    return entrepriseActive?.settings?.name || '';
  }, [entrepriseActive?.settings?.name, estSuperuserSansDossier, isAuthenticated]);

  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const [fadingOut, setFadingOut] = useState(false);
  const mountTimeRef = useRef<number>(
    typeof performance !== 'undefined' ? performance.now() : Date.now()
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => {
      setPrefersReducedMotion(event.matches);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (splashStage === 'session' && !fadingOut) {
      mountTimeRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
  }, [splashStage, fadingOut]);

  const pretPourSortie =
    apiReady &&
    isAuthenticated &&
    postLoginSplashActive &&
    postLoginSyncCompleted &&
    splashStage === 'ready' &&
    !splashError;

  useEffect(() => {
    if (!pretPourSortie) {
      setFadingOut(false);
      return;
    }

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsed = Math.max(0, now - mountTimeRef.current);
    const minWait = prefersReducedMotion ? 0 : Math.max(0, DUREE_MIN_MS - elapsed);
    const fadeDuration = prefersReducedMotion ? 0 : DUREE_FONDU_MS;

    let fadeTimer: ReturnType<typeof setTimeout> | undefined;
    const minTimer = setTimeout(() => {
      if (fadeDuration === 0) {
        terminerSplashConnexion();
        return;
      }
      setFadingOut(true);
      fadeTimer = setTimeout(() => {
        terminerSplashConnexion();
      }, fadeDuration);
    }, minWait);

    return () => {
      clearTimeout(minTimer);
      if (fadeTimer) {
        clearTimeout(fadeTimer);
      }
    };
  }, [pretPourSortie, prefersReducedMotion, terminerSplashConnexion]);

  const enErreur = splashStage === 'error' || Boolean(splashError);

  const { pourcentage, largeurClasse, etapes, libelleStatutActif } = useMemo(() => {
    const labelEtape2 = estSuperuserSansDossier
      ? t('application.splash.stepPlatform')
      : estUtilisateurSansDossier
        ? t('application.splash.stepOnboarding')
        : t('application.splash.stepCompany');

    const labelEtape4 = estSuperuserSansDossier
      ? t('application.splash.stepPlatformOpen')
      : estUtilisateurSansDossier
        ? t('application.splash.stepOnboardingOpen')
        : t('application.splash.stepDashboard');

    if (enErreur) {
      const listeErreur: MicroEtape[] = [
        { id: 'session', label: t('application.splash.stepSession'), state: 'error' },
        { id: 'company', label: labelEtape2, state: 'pending' },
        { id: 'indicators', label: t('application.splash.stepIndicators'), state: 'pending' },
        { id: 'open', label: labelEtape4, state: 'pending' },
      ];
      return {
        pourcentage: 28,
        largeurClasse:
          'w-[28%] bg-gradient-to-r from-red-600 to-amber-500 dark:from-red-500 dark:to-amber-400',
        etapes: listeErreur,
        libelleStatutActif: t('application.splash.errorLabel'),
      };
    }

    if (splashStage === 'session') {
      return {
        pourcentage: 28,
        largeurClasse:
          'w-[28%] bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-400 dark:from-emerald-500 dark:via-emerald-400 dark:to-teal-300 shadow-[0_0_12px_rgba(16,185,129,0.35)]',
        etapes: [
          { id: 'session', label: t('application.splash.stepSession'), state: 'in_progress' },
          { id: 'company', label: labelEtape2, state: 'pending' },
          { id: 'indicators', label: t('application.splash.stepIndicators'), state: 'pending' },
          { id: 'open', label: labelEtape4, state: 'pending' },
        ] satisfies MicroEtape[],
        libelleStatutActif: t('application.splash.syncingLabel'),
      };
    }

    if (splashStage === 'company') {
      return {
        pourcentage: 62,
        largeurClasse:
          'w-[62%] bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-400 dark:from-emerald-500 dark:via-emerald-400 dark:to-teal-300 shadow-[0_0_12px_rgba(16,185,129,0.35)]',
        etapes: [
          { id: 'session', label: t('application.splash.stepSession'), state: 'done' },
          { id: 'company', label: labelEtape2, state: 'in_progress' },
          { id: 'indicators', label: t('application.splash.stepIndicators'), state: 'pending' },
          { id: 'open', label: labelEtape4, state: 'pending' },
        ] satisfies MicroEtape[],
        libelleStatutActif: t('application.splash.syncingLabel'),
      };
    }

    if (splashStage === 'indicators') {
      return {
        pourcentage: 88,
        largeurClasse:
          'w-[88%] bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-400 dark:from-emerald-500 dark:via-emerald-400 dark:to-teal-300 shadow-[0_0_12px_rgba(16,185,129,0.35)]',
        etapes: [
          { id: 'session', label: t('application.splash.stepSession'), state: 'done' },
          { id: 'company', label: labelEtape2, state: 'done' },
          { id: 'indicators', label: t('application.splash.stepIndicators'), state: 'in_progress' },
          { id: 'open', label: labelEtape4, state: 'pending' },
        ] satisfies MicroEtape[],
        libelleStatutActif: t('application.splash.syncingLabel'),
      };
    }

    const etapeFinale: EtatMicroEtape =
      fadingOut || prefersReducedMotion ? 'done' : 'in_progress';

    return {
      pourcentage: 100,
      largeurClasse:
        'w-full bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-400 dark:from-emerald-500 dark:via-emerald-400 dark:to-teal-300 shadow-[0_0_14px_rgba(16,185,129,0.4)]',
      etapes: [
        { id: 'session', label: t('application.splash.stepSession'), state: 'done' },
        { id: 'company', label: labelEtape2, state: 'done' },
        { id: 'indicators', label: t('application.splash.stepIndicators'), state: 'done' },
        { id: 'open', label: labelEtape4, state: etapeFinale },
      ] satisfies MicroEtape[],
      libelleStatutActif: t('application.splash.readyLabel'),
    };
  }, [
    enErreur,
    estSuperuserSansDossier,
    estUtilisateurSansDossier,
    fadingOut,
    prefersReducedMotion,
    splashStage,
    t,
  ]);

  const titreAccueil = useMemo(() => {
    if (isAuthenticated && prenomUtilisateur) {
      return t('application.splash.welcomeUser', undefined, {
        plateforme: plateforme.platformName,
        name: prenomUtilisateur,
      });
    }
    return t('application.splash.welcomeTitle', undefined, {
      plateforme: plateforme.platformName,
    });
  }, [isAuthenticated, plateforme.platformName, prenomUtilisateur, t]);

  const detailErreurTechnique = useMemo(() => {
    const brut = (splashError || '').trim();
    if (!brut) {
      return t('application.splash.errorFallback');
    }
    return brut;
  }, [splashError, t]);

  return (
    <div
      role="status"
      aria-busy={!enErreur}
      aria-label={t('application.splash.loadingAria', undefined, {
        plateforme: plateforme.platformName,
      })}
      className={`fixed inset-0 z-50 flex min-h-screen w-full flex-col justify-between overflow-x-hidden overflow-y-auto bg-slate-50 px-4 py-5 text-slate-900 font-['Inter',var(--font-sans)] antialiased transition-all duration-300 ease-out motion-reduce:transition-none sm:px-8 sm:py-7 dark:bg-[#030712] dark:text-slate-100 ${
        fadingOut
          ? 'pointer-events-none scale-[0.985] opacity-0'
          : 'scale-100 opacity-100'
      }`}
    >
      {/* Grille architecturale subtile estompée sur les bords */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[linear-gradient(to_right,rgba(15,23,42,0.045)_1px,transparent_1px),linear-gradient(to_bottom,rgba(15,23,42,0.045)_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:radial-gradient(ellipse_78%_68%_at_50%_50%,#000_42%,transparent_100%)] dark:bg-[linear-gradient(to_right,rgba(255,255,255,0.04)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.04)_1px,transparent_1px)]"
      />

      {/* Halo radial émeraude centré derrière la carte */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 flex items-center justify-center"
      >
        <div className="h-[34rem] w-[34rem] max-w-full rounded-full bg-[radial-gradient(circle_at_center,rgba(16,185,129,0.13)_0%,transparent_68%)] dark:bg-[radial-gradient(circle_at_center,rgba(16,185,129,0.15)_0%,transparent_66%)]" />
      </div>

      {/* En-tête discret dans les coins supérieurs */}
      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-600/20 bg-emerald-600 text-white shadow-xs dark:border-emerald-400/20 dark:bg-emerald-500/15 dark:text-emerald-400">
            {plateforme.logoDataUrl ? (
              <img
                src={plateforme.logoDataUrl}
                alt={plateforme.platformName}
                className="h-5 w-5 object-contain"
              />
            ) : (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-4 w-4"
                aria-hidden="true"
              >
                <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
                <path d="M9 8h6" />
                <path d="M9 12h4" />
              </svg>
            )}
          </span>
          <span className="font-display text-sm font-bold tracking-tight text-slate-900 sm:text-base dark:text-white">
            {plateforme.platformName}
          </span>
          <span
            aria-hidden="true"
            className="hidden h-3.5 w-px bg-slate-300 sm:inline-block dark:bg-white/15"
          />
          <span className="hidden font-mono text-[10px] font-medium uppercase tracking-[0.22em] text-slate-400 sm:inline dark:text-slate-500">
            CLAIRLIVRE
          </span>
        </div>

        {/* Contexte utilisateur / dossier ou session sécurisée */}
        {isAuthenticated && currentUserName ? (
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="min-w-0 text-right">
              <p className="truncate text-xs font-medium text-slate-700 dark:text-slate-200 max-w-[140px] sm:max-w-[220px]">
                {currentUserName}
              </p>
              <p className="hidden truncate text-[11px] text-slate-500 sm:block dark:text-slate-400 max-w-[240px]">
                {[roleAffiche, libelleDossier].filter(Boolean).join(' · ')}
              </p>
            </div>
            {avatarUtilisateurActif ? (
              <img
                src={avatarUtilisateurActif}
                alt={currentUserName}
                className="h-8 w-8 shrink-0 rounded-lg border border-slate-200 object-cover dark:border-white/15"
              />
            ) : (
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200/90 bg-white text-xs font-semibold text-emerald-700 shadow-2xs dark:border-white/10 dark:bg-slate-900 dark:text-emerald-400">
                {extraireInitiales(currentUserName)}
              </span>
            )}
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>{t('application.splash.secureEnv')}</span>
          </div>
        )}
      </header>

      {/* Bloc central en carte vitrée */}
      <main className="relative z-10 my-6 flex w-full items-center justify-center">
        <section className="w-full max-w-lg rounded-2xl border border-slate-200/90 bg-white/85 p-6 shadow-[0_20px_50px_-12px_rgba(15,23,42,0.09)] backdrop-blur-xl sm:p-8 dark:border-white/10 dark:bg-slate-900/60 dark:shadow-[0_24px_64px_-12px_rgba(0,0,0,0.65)]">
          {/* Ligne supérieure : icône lumineuse + indicateur d'actualisation éditorial */}
          <div className="flex items-start justify-between gap-4">
            <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-emerald-500/20 bg-emerald-500/10 shadow-[0_0_24px_rgba(16,185,129,0.16)] dark:border-emerald-400/20 dark:bg-emerald-500/10">
              {plateforme.logoDataUrl ? (
                <img
                  src={plateforme.logoDataUrl}
                  alt={plateforme.platformName}
                  className="h-7 w-7 object-contain"
                />
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-6 w-6 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                >
                  <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
                  <path d="M9 8h6" />
                  <path d="M9 12h4" />
                </svg>
              )}
            </div>

            <div className="flex items-center gap-2 pt-1 text-right">
              {enErreur ? (
                <AlertTriangle
                  className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
              ) : splashStage === 'ready' ? (
                <Check
                  className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
              ) : (
                <RefreshCw
                  className="h-3.5 w-3.5 shrink-0 text-emerald-600 motion-safe:animate-spin motion-reduce:animate-none dark:text-emerald-400"
                  aria-hidden="true"
                />
              )}
              <span className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
                {libelleStatutActif}
              </span>
            </div>
          </div>

          {/* Identité & typographie */}
          <div className="mt-5">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-700 dark:text-emerald-400">
              {t('application.splash.eyebrow')}
            </p>
            <h1 className="mt-2 font-['Inter',var(--font-sans)] text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl dark:text-white break-words">
              {titreAccueil}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              {t('application.splash.subtitle')}
            </p>
            {libelleDossier && (
              <div className="mt-3 inline-flex max-w-full items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                <Building2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span className="break-words">{libelleDossier}</span>
              </div>
            )}
          </div>

          {/* Progression segmentée + compteur grand format tabular-nums */}
          <div className="mt-7">
            <div className="flex items-end justify-between gap-4">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-400 dark:text-slate-500">
                CLAIRLIVRE · SYNC
              </span>
              <div className="flex items-baseline gap-0.5 tabular-nums">
                <span className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
                  {pourcentage}
                </span>
                <span className="text-sm font-medium text-slate-400 dark:text-slate-500">%</span>
              </div>
            </div>

            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pourcentage}
              aria-label={libelleStatutActif}
              className="relative mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800/90"
            >
              <div
                className={`h-full rounded-full transition-all duration-300 ease-out motion-reduce:transition-none ${largeurClasse}`}
              />
              {/* Repères de segmentation à 25 / 50 / 75 % */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-1/4 w-px bg-white/75 dark:bg-[#030712]/70"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-2/4 w-px bg-white/75 dark:bg-[#030712]/70"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-3/4 w-px bg-white/75 dark:bg-[#030712]/70"
              />
            </div>
          </div>

          {/* Checklist 4 micro-étapes en temps réel */}
          <ul
            aria-live="polite"
            className="mt-5 space-y-2.5 border-t border-slate-200/80 pt-5 dark:border-white/10"
          >
            {etapes.map((etape) => (
              <li key={etape.id} className="flex items-center gap-3 text-sm">
                {etape.state === 'done' && (
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                    <Check className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
                  </span>
                )}
                {etape.state === 'in_progress' && (
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                    <Loader2
                      className="h-3.5 w-3.5 motion-safe:animate-spin motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  </span>
                )}
                {etape.state === 'error' && (
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-500/15 text-amber-600 dark:bg-red-500/20 dark:text-amber-400">
                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                  </span>
                )}
                {etape.state === 'pending' && (
                  <span
                    aria-hidden="true"
                    className="h-5 w-5 shrink-0 rounded-full border border-slate-300/90 dark:border-slate-700"
                  />
                )}
                <span
                  className={
                    etape.state === 'in_progress'
                      ? 'font-medium text-slate-900 dark:text-white'
                      : etape.state === 'done'
                        ? 'text-slate-700 dark:text-slate-300'
                        : etape.state === 'error'
                          ? 'font-medium text-red-700 dark:text-red-300'
                          : 'text-slate-400 dark:text-slate-500'
                  }
                >
                  {etape.label}
                </span>
              </li>
            ))}
          </ul>

          {/* Alerte d'erreur complète (sans troncature) + actions */}
          {enErreur && (
            <div className="mt-6 rounded-xl border border-red-200 bg-red-50/90 p-4 dark:border-red-500/25 dark:bg-red-950/35">
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold leading-snug text-red-900 dark:text-red-100 break-words">
                    {t('application.splash.errorTitle', undefined, {
                      plateforme: plateforme.platformName,
                    })}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-red-700/90 dark:text-red-300/85 break-words">
                    {detailErreurTechnique}
                  </p>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void initialiserDepuisApi()}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400 cursor-pointer"
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('application.splash.retry')}</span>
                </button>
                <button
                  type="button"
                  onClick={revenirAConnexionDepuisSplash}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('application.splash.backToLogin')}</span>
                </button>
              </div>
            </div>
          )}
        </section>
      </main>

      {/* Pied éditorial discret */}
      <footer className="relative z-10 mx-auto w-full max-w-6xl text-center">
        <p className="font-mono text-[10px] tracking-[0.2em] uppercase text-slate-400 dark:text-slate-600">
          {plateforme.platformName}
        </p>
      </footer>
    </div>
  );
}

export default AppSplashLoader;
