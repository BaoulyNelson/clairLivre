// ============================================================================
// APP SPLASH LOADER — ÉCRAN D'INITIALISATION MINIMALISTE (CLAIRLIVRE × STRIPE)
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { utiliserTraduction } from '../../traductions';

const DUREE_MIN_MS = 400;
const DUREE_FONDU_MS = 300;

export function AppSplashLoader() {
  const { t } = utiliserTraduction();

  const workspace = utiliserMagasinApplication((s) => s.workspace);
  const obtenirConfigPlateforme = utiliserMagasinApplication((s) => s.obtenirConfigPlateforme);
  const apiReady = utiliserMagasinApplication((s) => s.apiReady);
  const isAuthenticated = utiliserMagasinApplication((s) => s.isAuthenticated);
  const isSuperuser = utiliserMagasinApplication((s) => s.isSuperuser);
  const platformRole = utiliserMagasinApplication((s) => s.platformRole);
  const attachedCompaniesCount = utiliserMagasinApplication((s) => s.attachedCompaniesCount);
  const postLoginSplashActive = utiliserMagasinApplication((s) => s.postLoginSplashActive);
  const postLoginSyncCompleted = utiliserMagasinApplication((s) => s.postLoginSyncCompleted);
  const splashStage = utiliserMagasinApplication((s) => s.splashStage);
  const splashError = utiliserMagasinApplication((s) => s.splashError);
  const terminerSplashConnexion = utiliserMagasinApplication((s) => s.terminerSplashConnexion);
  const initialiserDepuisApi = utiliserMagasinApplication((s) => s.initialiserDepuisApi);

  const plateforme = workspace.platform ?? obtenirConfigPlateforme();
  const estSuperuserSansDossier =
    isAuthenticated && (isSuperuser || Boolean(platformRole)) && attachedCompaniesCount === 0;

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

  // Réinitialiser l'horodatage minimal lors d'une nouvelle tentative ou activation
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

  const { pourcentage, largeurClasse, libelleEtat, enErreur } = useMemo(() => {
    if (splashStage === 'error' || Boolean(splashError)) {
      return {
        pourcentage: 32,
        largeurClasse: 'w-[32%] bg-red-600 dark:bg-red-500',
        libelleEtat: splashError || t('application.splash.errorFallback'),
        enErreur: true,
      };
    }

    switch (splashStage) {
      case 'session':
        return {
          pourcentage: 32,
          largeurClasse: 'w-[32%] bg-emerald-600 dark:bg-emerald-500',
          libelleEtat: t('application.splash.stepSession'),
          enErreur: false,
        };
      case 'company':
        return {
          pourcentage: 68,
          largeurClasse: 'w-[68%] bg-emerald-600 dark:bg-emerald-500',
          libelleEtat: estSuperuserSansDossier
            ? t('application.splash.stepPlatform')
            : t('application.splash.stepCompany'),
          enErreur: false,
        };
      case 'indicators':
        return {
          pourcentage: 92,
          largeurClasse: 'w-[92%] bg-emerald-600 dark:bg-emerald-500',
          libelleEtat: t('application.splash.stepIndicators'),
          enErreur: false,
        };
      case 'ready':
      default:
        return {
          pourcentage: 100,
          largeurClasse: 'w-full bg-emerald-600 dark:bg-emerald-500',
          libelleEtat: t('application.splash.stepReady'),
          enErreur: false,
        };
    }
  }, [estSuperuserSansDossier, splashError, splashStage, t]);

  return (
    <div
      role="status"
      aria-busy={!enErreur}
      aria-label={t('application.splash.loadingAria', undefined, {
        plateforme: plateforme.platformName,
      })}
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 px-6 font-['Inter',var(--font-sans)] antialiased transition-all duration-300 ease-out motion-reduce:transition-none ${
        fadingOut
          ? 'opacity-0 scale-[0.99] pointer-events-none'
          : 'opacity-100 scale-100'
      }`}
    >
      <div className="w-full max-w-[280px] flex flex-col items-center">
        {/* Logo ClairLivre centré + pulsation subtile */}
        <div className="relative flex items-center justify-center mb-7">
          {!enErreur && !fadingOut && (
            <span
              aria-hidden="true"
              className="absolute -inset-2 rounded-2xl bg-emerald-500/10 dark:bg-emerald-400/10 motion-safe:animate-pulse motion-reduce:animate-none"
            />
          )}
          <div className="relative flex h-12 w-12 items-center justify-center rounded-xl bg-white dark:bg-slate-900 shadow-sm ring-1 ring-slate-900/5 dark:ring-white/10">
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
                className="h-6 w-6 text-emerald-600 dark:text-emerald-500"
                aria-hidden="true"
              >
                <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
                <path d="M9 8h6" />
                <path d="M9 12h4" />
              </svg>
            )}
          </div>
        </div>

        {/* Barre de progression ultra-fine */}
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pourcentage}
          aria-label={libelleEtat}
          className="h-1 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800"
        >
          <div
            className={`h-full rounded-full transition-all duration-300 ease-out motion-reduce:transition-none ${largeurClasse}`}
          />
        </div>

        {/* Statut discret + pourcentage tabulaire */}
        <div className="mt-3 flex w-full items-center justify-between gap-3">
          <p
            aria-live="polite"
            className={`truncate text-sm ${
              enErreur
                ? 'text-red-600 dark:text-red-400 font-medium'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {libelleEtat}
          </p>
          {!enErreur && (
            <span className="shrink-0 text-xs font-medium tabular-nums text-slate-400 dark:text-slate-500">
              {pourcentage}%
            </span>
          )}
        </div>

        {/* Bouton Réessayer uniquement en cas d'erreur */}
        {enErreur && (
          <button
            type="button"
            onClick={() => void initialiserDepuisApi()}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white shadow-xs transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-slate-200 cursor-pointer"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('application.splash.retry')}</span>
          </button>
        )}
      </div>
    </div>
  );
}

export default AppSplashLoader;
