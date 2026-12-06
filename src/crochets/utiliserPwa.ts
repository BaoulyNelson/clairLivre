// ============================================================================
// HOOKS PWA — INSTALLATION, MISES À JOUR SERVICE WORKER & STATUT HORS-LIGNE
// Zéro localStorage : tout l'état d'invitation est conservé en mémoire.
// ============================================================================

import { useCallback, useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

export interface EvenementInstallationPwa extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

type EcouteurInstall = () => void;

let evenementInstallDiffere: EvenementInstallationPwa | null = null;
let installationTermineeMemoire = false;
let invitationMasqueeSession = false;
let ecouteursInit = false;
const ecouteursInstall = new Set<EcouteurInstall>();

function notifierEcouteursInstall(): void {
  ecouteursInstall.forEach((fn) => fn());
}

function detecterModeAutonome(): boolean {
  if (typeof window === 'undefined') return false;
  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: window-controls-overlay)').matches);
  const iosStandalone =
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standaloneMedia || iosStandalone;
}

function detecterIOS(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  const estClassique = /iphone|ipad|ipod/.test(ua);
  const estIPadOs =
    window.navigator.platform === 'MacIntel' && (window.navigator.maxTouchPoints || 0) > 1;
  return estClassique || estIPadOs;
}

function assurerCaptureInstallationGlobale(): void {
  if (ecouteursInit || typeof window === 'undefined') return;
  ecouteursInit = true;
  installationTermineeMemoire = detecterModeAutonome();

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    evenementInstallDiffere = e as EvenementInstallationPwa;
    notifierEcouteursInstall();
  });

  window.addEventListener('appinstalled', () => {
    installationTermineeMemoire = true;
    evenementInstallDiffere = null;
    notifierEcouteursInstall();
  });

  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(display-mode: standalone)');
    const onChange = (evt: MediaQueryListEvent) => {
      if (evt.matches) {
        installationTermineeMemoire = true;
        evenementInstallDiffere = null;
        notifierEcouteursInstall();
      }
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
    }
  }
}

// Capture dès le chargement du module pour ne jamais manquer beforeinstallprompt
assurerCaptureInstallationGlobale();

export function utiliserInstallationPwa() {
  const [, forcerRendu] = useState(0);
  const [estIOS] = useState<boolean>(() => detecterIOS());

  useEffect(() => {
    assurerCaptureInstallationGlobale();
    const cb = () => forcerRendu((n) => n + 1);
    ecouteursInstall.add(cb);
    return () => {
      ecouteursInstall.delete(cb);
    };
  }, []);

  const installer = useCallback(async (): Promise<boolean> => {
    if (!evenementInstallDiffere) return false;
    try {
      await evenementInstallDiffere.prompt();
      const { outcome } = await evenementInstallDiffere.userChoice;
      evenementInstallDiffere = null;
      if (outcome === 'accepted') {
        installationTermineeMemoire = true;
        notifierEcouteursInstall();
        return true;
      }
      invitationMasqueeSession = true;
      notifierEcouteursInstall();
      return false;
    } catch {
      return false;
    }
  }, []);

  const masquerInvitation = useCallback(() => {
    invitationMasqueeSession = true;
    notifierEcouteursInstall();
  }, []);

  const estInstalle = installationTermineeMemoire || detecterModeAutonome();
  const estInstallable = !estInstalle && Boolean(evenementInstallDiffere);

  return {
    estInstallable,
    estInstalle,
    estIOS: !estInstalle && estIOS,
    invitationMasquee: invitationMasqueeSession,
    installer,
    masquerInvitation,
  };
}

export function utiliserStatutConnexion() {
  const [estEnLigne, setEstEnLigne] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [vientDeSeReconnecter, setVientDeSeReconnecter] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onOnline = () => {
      setEstEnLigne(true);
      setVientDeSeReconnecter(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setVientDeSeReconnecter(false), 4500);
    };
    const onOffline = () => {
      if (timer) clearTimeout(timer);
      setVientDeSeReconnecter(false);
      setEstEnLigne(false);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return { estEnLigne, vientDeSeReconnecter };
}

const INTERVALLE_VERIF_MAJ_MS = 30 * 60 * 1000; // 30 minutes
let swEnregistre = false;
let majDisponibleMemoire = false;
let fnUpdateSw: ((reloadPage?: boolean) => Promise<void>) | null = null;
const ecouteursMaj = new Set<() => void>();

function notifierEcouteursMaj(): void {
  ecouteursMaj.forEach((fn) => fn());
}

export function utiliserMiseAJourPwa() {
  const [, forcerRendu] = useState(0);

  useEffect(() => {
    const cb = () => forcerRendu((n) => n + 1);
    ecouteursMaj.add(cb);

    if (!swEnregistre && typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      swEnregistre = true;
      const avaitControleurInitial = Boolean(navigator.serviceWorker.controller);

      const onControllerChange = () => {
        if (!avaitControleurInitial) return;
        majDisponibleMemoire = true;
        notifierEcouteursMaj();
      };
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

      try {
        fnUpdateSw = registerSW({
          immediate: true,
          onNeedRefresh() {
            majDisponibleMemoire = true;
            notifierEcouteursMaj();
          },
          onRegisteredSW(_swUrl, registration) {
            if (!registration) return;
            const verifierMaj = () => {
              if (navigator.onLine) {
                void registration.update().catch(() => {
                  // Ignorer les erreurs réseau transitoires lors d'une vérification en arrière-plan
                });
              }
            };
            window.setInterval(verifierMaj, INTERVALLE_VERIF_MAJ_MS);
            window.addEventListener('online', verifierMaj);
            document.addEventListener('visibilitychange', () => {
              if (document.visibilityState === 'visible') {
                verifierMaj();
              }
            });
          },
          onRegisterError() {
            // En cas de contexte non sécurisé ou navigateur restreint, l'app continue normalement
          },
        });
      } catch {
        // Ignorer si le module Service Worker n'est pas supporté
      }
    }

    return () => {
      ecouteursMaj.delete(cb);
    };
  }, []);

  const appliquerMiseAJour = useCallback(async () => {
    majDisponibleMemoire = false;
    notifierEcouteursMaj();
    if (fnUpdateSw) {
      try {
        await fnUpdateSw(true);
        return;
      } catch {
        // Repli sur rechargement complet ci-dessous
      }
    }
    window.location.reload();
  }, []);

  const ignorerMiseAJour = useCallback(() => {
    majDisponibleMemoire = false;
    notifierEcouteursMaj();
  }, []);

  return {
    miseAJourDisponible: majDisponibleMemoire,
    appliquerMiseAJour,
    ignorerMiseAJour,
  };
}
