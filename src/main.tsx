import { createRoot } from 'react-dom/client';
import Application from './Application.tsx';
import { LimiteErreurPwa } from './composants/pwa/ComposantsPwa';
import './index.css';

async function nettoyerAncienServiceWorkerSiBuildChange(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const buildId = import.meta.env.VITE_APP_BUILD_ID || 'unknown';
  let ancienBuild = '';
  try {
    ancienBuild = window.sessionStorage.getItem('clairlivre-build-id') || '';
  } catch {
    ancienBuild = '';
  }
  if (ancienBuild === buildId) return false;

  try {
    window.sessionStorage.setItem('clairlivre-build-id', buildId);
  } catch {
    // Si sessionStorage est indisponible, l'app reste utilisable.
  }

  if (!('serviceWorker' in navigator) && !('caches' in window)) return false;

  try {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      if (registrations.length > 0) {
        await Promise.all(registrations.map((registration) => registration.unregister()));
      }
    }
    if ('caches' in window) {
      const cacheNames = await window.caches.keys();
      await Promise.all(
        cacheNames
          .filter((name) => name.startsWith('workbox-') || name.includes('clairlivre'))
          .map((name) => window.caches.delete(name))
      );
    }
  } catch {
    // Ne pas bloquer l'application si la suppression du cache échoue.
  }

  if (ancienBuild) {
    window.location.reload();
    return true;
  }
  return false;
}

void nettoyerAncienServiceWorkerSiBuildChange().then((rechargementDemarre) => {
  if (rechargementDemarre) return;
  createRoot(document.getElementById('root')!).render(
    <LimiteErreurPwa>
      <Application />
    </LimiteErreurPwa>
  );
});
