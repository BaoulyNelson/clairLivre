// ============================================================================
// APP SPLASH LOADER — ÉCRAN D'INITIALISATION PLEIN ÉCRAN (PALETTE CLAIRE)
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Loader2,
  RotateCw,
  ShieldCheck,
} from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { utiliserTraduction } from '../../traductions';

const DUREE_ETAPE_SESSION_MS = 650;
const DUREE_ETAPE_ENTREPRISE_MS = 700;
const DUREE_ETAPE_INDICATEURS_MS = 700;
const DUREE_PAUSE_PRET_MS = 550;
const DUREE_FONDU_MS = 450;

type EtapeSplash = 'session' | 'company' | 'indicators' | 'ready';

const ORDRE_ETAPES: Record<EtapeSplash, number> = {
  session: 0,
  company: 1,
  indicators: 2,
  ready: 3,
};

type EtatMicroEtape = 'pending' | 'in_progress' | 'done' | 'error';

interface MicroEtape {
  id: string;
  index: string;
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
  const currentUserGooglePictureUrl = utiliserMagasinApplication(
    (s) => s.currentUserGooglePictureUrl
  );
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

  const [avatarErreur, setAvatarErreur] = useState(false);
  const avatarSource = currentUserAvatarDataUrl || currentUserGooglePictureUrl || '';

  useEffect(() => {
    setAvatarErreur(false);
  }, [avatarSource]);

  const avatarVisible = Boolean(avatarSource) && !avatarErreur;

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
  const [displayStage, setDisplayStage] = useState<EtapeSplash>('session');
  const stageStartedAtRef = useRef<number>(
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

  const enErreur = splashStage === 'error' || Boolean(splashError);

  // Réinitialiser la séquence visuelle lors d'une nouvelle tentative
  useEffect(() => {
    if (splashStage === 'session' && !enErreur && !fadingOut) {
      setDisplayStage('session');
      stageStartedAtRef.current =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
  }, [splashStage, enErreur, fadingOut]);

  const realStage: EtapeSplash = splashStage === 'error' ? 'session' : splashStage;

  // Fait progresser les étapes à un rythme lisible sans jamais dépasser l'état réel de l'API
  useEffect(() => {
    if (enErreur || fadingOut) {
      return;
    }

    if (prefersReducedMotion) {
      setDisplayStage(realStage);
      return;
    }

    const rangVisuel = ORDRE_ETAPES[displayStage];
    const rangReel = ORDRE_ETAPES[realStage];
    if (rangVisuel >= rangReel) {
      return;
    }

    const etapeSuivante: EtapeSplash =
      displayStage === 'session'
        ? 'company'
        : displayStage === 'company'
          ? 'indicators'
          : 'ready';

    const dureeMinEtape =
      displayStage === 'session'
        ? DUREE_ETAPE_SESSION_MS
        : displayStage === 'company'
          ? DUREE_ETAPE_ENTREPRISE_MS
          : DUREE_ETAPE_INDICATEURS_MS;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const ecoule = Math.max(0, now - stageStartedAtRef.current);
    const attente = Math.max(0, dureeMinEtape - ecoule);

    const timer = setTimeout(() => {
      stageStartedAtRef.current =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      setDisplayStage(etapeSuivante);
    }, attente);

    return () => clearTimeout(timer);
  }, [displayStage, realStage, enErreur, fadingOut, prefersReducedMotion]);

  const pretPourSortie =
    apiReady &&
    isAuthenticated &&
    postLoginSplashActive &&
    postLoginSyncCompleted &&
    splashStage === 'ready' &&
    displayStage === 'ready' &&
    !splashError;

  useEffect(() => {
    if (!pretPourSortie) {
      setFadingOut(false);
      return;
    }

    const pausePret = prefersReducedMotion ? 0 : DUREE_PAUSE_PRET_MS;
    const fadeDuration = prefersReducedMotion ? 0 : DUREE_FONDU_MS;

    let fadeTimer: ReturnType<typeof setTimeout> | undefined;
    const readyTimer = setTimeout(() => {
      if (fadeDuration === 0) {
        terminerSplashConnexion();
        return;
      }
      setFadingOut(true);
      fadeTimer = setTimeout(() => {
        terminerSplashConnexion();
      }, fadeDuration);
    }, pausePret);

    return () => {
      clearTimeout(readyTimer);
      if (fadeTimer) {
        clearTimeout(fadeTimer);
      }
    };
  }, [pretPourSortie, prefersReducedMotion, terminerSplashConnexion]);

  const { pourcentage, largeurClasse, etapes, libelleEtapeActive, libelleStatutBadge } =
    useMemo(() => {
      const labelEtape2 = estSuperuserSansDossier
        ? t('application.splash.stepPlatformShort')
        : estUtilisateurSansDossier
          ? t('application.splash.stepOnboardingShort')
          : t('application.splash.stepCompanyShort');

      const labelEtape2Complet = estSuperuserSansDossier
        ? t('application.splash.stepPlatform')
        : estUtilisateurSansDossier
          ? t('application.splash.stepOnboarding')
          : t('application.splash.stepCompany');

      const labelEtape4 = estSuperuserSansDossier
        ? t('application.splash.stepPlatformOpenShort')
        : estUtilisateurSansDossier
          ? t('application.splash.stepOnboardingOpenShort')
          : t('application.splash.stepDashboardShort');

      const labelEtape4Complet = estSuperuserSansDossier
        ? t('application.splash.stepPlatformOpen')
        : estUtilisateurSansDossier
          ? t('application.splash.stepOnboardingOpen')
          : t('application.splash.stepDashboard');

      if (enErreur) {
        return {
          pourcentage: 28,
          largeurClasse: 'w-[28%] bg-red-600',
          etapes: [
            {
              id: 'session',
              index: '01',
              label: t('application.splash.stepSessionShort'),
              state: 'error',
            },
            { id: 'company', index: '02', label: labelEtape2, state: 'pending' },
            {
              id: 'indicators',
              index: '03',
              label: t('application.splash.stepIndicatorsShort'),
              state: 'pending',
            },
            { id: 'open', index: '04', label: labelEtape4, state: 'pending' },
          ] satisfies MicroEtape[],
          libelleEtapeActive: t('application.splash.errorLabel'),
          libelleStatutBadge: t('application.splash.errorLabel'),
        };
      }

      if (displayStage === 'session') {
        return {
          pourcentage: 28,
          largeurClasse: 'w-[28%] bg-emerald-600',
          etapes: [
            {
              id: 'session',
              index: '01',
              label: t('application.splash.stepSessionShort'),
              state: 'in_progress',
            },
            { id: 'company', index: '02', label: labelEtape2, state: 'pending' },
            {
              id: 'indicators',
              index: '03',
              label: t('application.splash.stepIndicatorsShort'),
              state: 'pending',
            },
            { id: 'open', index: '04', label: labelEtape4, state: 'pending' },
          ] satisfies MicroEtape[],
          libelleEtapeActive: t('application.splash.stepSession'),
          libelleStatutBadge: t('application.splash.syncingLabel'),
        };
      }

      if (displayStage === 'company') {
        return {
          pourcentage: 62,
          largeurClasse: 'w-[62%] bg-emerald-600',
          etapes: [
            {
              id: 'session',
              index: '01',
              label: t('application.splash.stepSessionShort'),
              state: 'done',
            },
            { id: 'company', index: '02', label: labelEtape2, state: 'in_progress' },
            {
              id: 'indicators',
              index: '03',
              label: t('application.splash.stepIndicatorsShort'),
              state: 'pending',
            },
            { id: 'open', index: '04', label: labelEtape4, state: 'pending' },
          ] satisfies MicroEtape[],
          libelleEtapeActive: labelEtape2Complet,
          libelleStatutBadge: t('application.splash.syncingLabel'),
        };
      }

      if (displayStage === 'indicators') {
        return {
          pourcentage: 88,
          largeurClasse: 'w-[88%] bg-emerald-600',
          etapes: [
            {
              id: 'session',
              index: '01',
              label: t('application.splash.stepSessionShort'),
              state: 'done',
            },
            { id: 'company', index: '02', label: labelEtape2, state: 'done' },
            {
              id: 'indicators',
              index: '03',
              label: t('application.splash.stepIndicatorsShort'),
              state: 'in_progress',
            },
            { id: 'open', index: '04', label: labelEtape4, state: 'pending' },
          ] satisfies MicroEtape[],
          libelleEtapeActive: t('application.splash.stepIndicators'),
          libelleStatutBadge: t('application.splash.syncingLabel'),
        };
      }

      const etapeFinale: EtatMicroEtape =
        fadingOut || prefersReducedMotion ? 'done' : 'in_progress';

      return {
        pourcentage: 100,
        largeurClasse: 'w-full bg-emerald-600',
        etapes: [
          {
            id: 'session',
            index: '01',
            label: t('application.splash.stepSessionShort'),
            state: 'done',
          },
          { id: 'company', index: '02', label: labelEtape2, state: 'done' },
          {
            id: 'indicators',
            index: '03',
            label: t('application.splash.stepIndicatorsShort'),
            state: 'done',
          },
          { id: 'open', index: '04', label: labelEtape4, state: etapeFinale },
        ] satisfies MicroEtape[],
        libelleEtapeActive: labelEtape4Complet,
        libelleStatutBadge: t('application.splash.readyLabel'),
      };
    }, [
      enErreur,
      estSuperuserSansDossier,
      estUtilisateurSansDossier,
      fadingOut,
      prefersReducedMotion,
      displayStage,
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
      className={`fixed inset-0 z-50 flex min-h-dvh w-full flex-col justify-between overflow-x-hidden overflow-y-auto bg-slate-50 text-slate-900 font-['Inter',var(--font-sans)] antialiased transition-all duration-500 ease-out motion-reduce:transition-none ${
        fadingOut
          ? 'pointer-events-none scale-[0.99] opacity-0'
          : 'scale-100 opacity-100'
      }`}
    >
      {/* Grille géométrique très discrète estompée sur les bords */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[linear-gradient(to_right,rgb(15_23_42)_1px,transparent_1px),linear-gradient(to_bottom,rgb(15_23_42)_1px,transparent_1px)] bg-[size:48px_48px] opacity-[0.04] [mask-image:radial-gradient(ellipse_72%_66%_at_50%_46%,#000_32%,transparent_100%)]"
      />

      {/* Halo radial émeraude doux centré derrière le logo */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 flex items-center justify-center"
      >
        <div className="h-[34rem] w-[34rem] max-w-[92vw] -translate-y-8 rounded-full bg-emerald-500/10 blur-3xl" />
      </div>

      {/* Barre supérieure discrète */}
      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-5 sm:px-8 sm:py-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-xs">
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
          <span className="whitespace-nowrap text-base font-bold tracking-tight text-slate-900">
            {plateforme.platformName}
          </span>
        </div>

        {/* Identité dynamique de la session active */}
        {isAuthenticated && currentUserName ? (
          <div className="flex min-w-0 items-center gap-3">
            <div className="min-w-0 text-right">
              <p className="max-w-[140px] truncate text-sm font-semibold text-slate-900 sm:max-w-[240px]">
                {currentUserName}
              </p>
              {(roleAffiche || libelleDossier) && (
                <p className="hidden max-w-[260px] truncate text-xs text-slate-500 sm:block">
                  {[roleAffiche, libelleDossier].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>
            {avatarVisible ? (
              <img
                src={avatarSource}
                alt={currentUserName}
                referrerPolicy="no-referrer"
                onError={() => setAvatarErreur(true)}
                className="h-9 w-9 shrink-0 rounded-full border border-slate-200/80 bg-white object-cover shadow-xs"
              />
            ) : (
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200/80 bg-white text-xs font-semibold text-emerald-700 shadow-xs">
                {extraireInitiales(currentUserName)}
              </span>
            )}
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            <span>{t('application.splash.secureEnv')}</span>
          </div>
        )}
      </header>

      {/* Bloc central ouvert — aucune carte / aucune boîte */}
      <main className="relative z-10 mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center px-4 py-8 sm:px-6 sm:py-10">
        {/* Logo centré épuré + badge discret de statut */}
        <div className="flex flex-col items-center gap-3">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-slate-200/80 bg-white shadow-sm">
            {plateforme.logoDataUrl ? (
              <img
                src={plateforme.logoDataUrl}
                alt={plateforme.platformName}
                className="h-9 w-9 object-contain"
              />
            ) : (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-8 w-8 text-emerald-600"
                aria-hidden="true"
              >
                <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
                <path d="M9 8h6" />
                <path d="M9 12h4" />
              </svg>
            )}
          </div>

          <span
            className={`inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] ${
              enErreur
                ? 'text-red-600'
                : displayStage === 'ready'
                  ? 'text-emerald-600'
                  : 'text-slate-500'
            }`}
          >
            {enErreur ? (
              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
            ) : displayStage === 'ready' ? (
              <Check className="h-3 w-3 shrink-0 stroke-[2.5]" aria-hidden="true" />
            ) : (
              <Loader2
                className="h-3 w-3 shrink-0 text-emerald-600 motion-safe:animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            )}
            <span>{libelleStatutBadge}</span>
          </span>
        </div>

        {/* Hiérarchie typographique ouverte */}
        <div className="mt-7 w-full text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-emerald-600">
            {t('application.splash.eyebrow')}
          </p>
          <h1 className="mx-auto mt-3 max-w-3xl text-balance text-3xl font-extrabold uppercase tracking-tight text-slate-900 sm:text-5xl">
            {titreAccueil}
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-sm leading-relaxed text-slate-500 sm:text-base">
            {t('application.splash.subtitle')}
          </p>
        </div>

        {/* Zone de progression segmentée + 4 étapes compactes */}
        <div className="mx-auto mt-10 w-full max-w-2xl px-1 sm:px-4">
          <div className="flex items-baseline justify-between gap-4">
            <span
              aria-live="polite"
              className={`min-w-0 truncate text-sm font-medium ${
                enErreur ? 'text-red-600' : 'text-slate-700'
              }`}
            >
              {libelleEtapeActive}
            </span>
            <span className="shrink-0 text-lg font-bold tabular-nums text-slate-900 sm:text-xl">
              {pourcentage}%
            </span>
          </div>

          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pourcentage}
            aria-label={libelleEtapeActive}
            className="relative mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-200/70"
          >
            <div
              className={`h-full rounded-full transition-all duration-700 ease-out motion-reduce:transition-none ${largeurClasse}`}
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-1/4 w-0.5 bg-slate-50"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-2/4 w-0.5 bg-slate-50"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-3/4 w-0.5 bg-slate-50"
            />
          </div>

          {/* 4 étapes horizontales compactes */}
          <ol className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-slate-200/80 pt-4 sm:grid-cols-4">
            {etapes.map((etape) => (
              <li key={etape.id} className="flex min-w-0 items-center gap-2">
                {etape.state === 'done' && (
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-600/15 text-emerald-600">
                    <Check className="h-2.5 w-2.5 stroke-[3]" aria-hidden="true" />
                  </span>
                )}
                {etape.state === 'in_progress' && (
                  <Loader2
                    className="h-4 w-4 shrink-0 text-emerald-600 motion-safe:animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                )}
                {etape.state === 'error' && (
                  <AlertTriangle
                    className="h-4 w-4 shrink-0 text-red-600"
                    aria-hidden="true"
                  />
                )}
                {etape.state === 'pending' && (
                  <span
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 rounded-full border border-slate-300"
                  />
                )}
                <span
                  className={`truncate text-xs ${
                    etape.state === 'in_progress'
                      ? 'font-semibold text-slate-900'
                      : etape.state === 'done'
                        ? 'font-medium text-slate-600'
                        : etape.state === 'error'
                          ? 'font-semibold text-red-700'
                          : 'text-slate-400'
                  }`}
                >
                  {etape.label}
                </span>
              </li>
            ))}
          </ol>

          {/* Alerte d'erreur complète (non tronquée) + actions */}
          {enErreur && (
            <div className="mt-8 border-t border-red-200/90 pt-6 text-center">
              <p className="text-sm font-semibold text-red-700 break-words">
                {t('application.splash.errorTitle', undefined, {
                  plateforme: plateforme.platformName,
                })}
              </p>
              <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-slate-600 break-words">
                {detailErreurTechnique}
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void initialiserDepuisApi()}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 cursor-pointer"
                >
                  <RotateCw className="h-4 w-4" aria-hidden="true" />
                  <span>{t('application.splash.retry')}</span>
                </button>
                <button
                  type="button"
                  onClick={revenirAConnexionDepuisSplash}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2.5 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-200/60 hover:text-slate-900 cursor-pointer"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>{t('application.splash.backToLogin')}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Pied respirant très discret */}
      <footer className="relative z-10 mx-auto w-full max-w-6xl px-5 py-5 text-center sm:px-8 sm:py-6">
        <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-slate-400">
          {plateforme.platformName}
        </p>
      </footer>
    </div>
  );
}

export default AppSplashLoader;
