// ============================================================================
// UTILITAIRE GOOGLE IDENTITY SERVICES (GIS) — CLAIRLIVRE
// Charge dynamiquement https://accounts.google.com/gsi/client et récupère un
// jeton ID Google officiel vérifié côté serveur.
// ============================================================================

export interface IdentiteGoogleClient {
  idToken?: string;
  email: string;
  name: string;
  sub?: string;
  mode: 'google_gis';
}

interface GoogleCredentialResponse {
  credential?: string;
}

interface GoogleAccountsIdApi {
  initialize: (config: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
  }) => void;
  prompt: (
    momentListener?: (notification: {
      isNotDisplayed?: () => boolean;
      isSkippedMoment?: () => boolean;
      isDismissedMoment?: () => boolean;
    }) => void
  ) => void;
  renderButton?: (
    parent: HTMLElement,
    options: Record<string, string | number | boolean>
  ) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsIdApi;
      };
    };
  }
}

let googleClientIdRuntime = '';

/** Stocke le Client ID OAuth public transmis par l'API (/api/v1/noyau/espace/). */
export function definirGoogleClientIdRuntime(clientId?: string | null): void {
  const propre = (clientId || '').trim();
  if (propre) {
    googleClientIdRuntime = propre;
  }
}

export function obtenirGoogleClientId(): string {
  const env =
    typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      : undefined;
  return (env?.VITE_GOOGLE_CLIENT_ID || '').trim() || googleClientIdRuntime;
}

export function estGoogleOAuthReelConfigure(): boolean {
  return obtenirGoogleClientId().length > 0;
}

export function redirigerVersConnexionGoogle(
  flow: 'login' | 'register' | 'invite',
  invitationCode?: string
): void {
  const params = new URLSearchParams({ flow });
  if (invitationCode) params.set('invitation_code', invitationCode);
  window.location.assign(`/api/v1/auth/google/login/?${params.toString()}`);
}

let promesseChargementGis: Promise<void> | null = null;

export function chargerScriptGoogleGis(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Environnement navigateur requis.'));
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (promesseChargementGis) return promesseChargementGis;

  promesseChargementGis = new Promise<void>((resolve, reject) => {
    const existant = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existant) {
      existant.addEventListener('load', () => resolve(), { once: true });
      existant.addEventListener(
        'error',
        () => reject(new Error('Impossible de charger le service de connexion Google.')),
        { once: true }
      );
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      promesseChargementGis = null;
      reject(new Error('Impossible de charger le service de connexion Google.'));
    };
    document.head.appendChild(script);
  });

  return promesseChargementGis;
}

/** Décode uniquement la charge utile JWT pour pré-remplir l'interface ;
 * la vérification cryptographique fait toujours foi côté serveur. */
export function decoderPayloadJwtGoogle(idToken: string): {
  email: string;
  name: string;
  sub: string;
} {
  try {
    const parts = idToken.split('.');
    if (parts.length < 2) return { email: '', name: '', sub: '' };
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json = decodeURIComponent(
      Array.from(atob(pad))
        .map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`)
        .join('')
    );
    const payload = JSON.parse(json) as Record<string, unknown>;
    return {
      email: String(payload.email || '').trim().toLowerCase(),
      name: String(payload.name || '').trim(),
      sub: String(payload.sub || '').trim(),
    };
  } catch {
    return { email: '', name: '', sub: '' };
  }
}

function construireIdentiteDepuisJeton(token: string): IdentiteGoogleClient {
  const decoded = decoderPayloadJwtGoogle(token);
  return {
    idToken: token,
    email: decoded.email,
    name: decoded.name || decoded.email.split('@')[0],
    sub: decoded.sub,
    mode: 'google_gis',
  };
}

export async function demanderIdTokenGoogleGis(): Promise<IdentiteGoogleClient> {
  const clientId = obtenirGoogleClientId();
  if (!clientId) {
    throw new Error('Connexion Google momentanément indisponible.');
  }
  await chargerScriptGoogleGis();
  const gis = window.google?.accounts?.id;
  if (!gis) {
    throw new Error('Connexion Google momentanément indisponible.');
  }

  return new Promise<IdentiteGoogleClient>((resolve, reject) => {
    let regle = false;
    gis.initialize({
      client_id: clientId,
      auto_select: false,
      cancel_on_tap_outside: true,
      callback: (res) => {
        if (regle) return;
        const token = res.credential?.trim();
        if (!token) {
          regle = true;
          reject(new Error('Aucun jeton Google reçu.'));
          return;
        }
        regle = true;
        resolve(construireIdentiteDepuisJeton(token));
      },
    });

    gis.prompt((notification) => {
      if (regle) return;
      if (notification.isNotDisplayed?.() || notification.isSkippedMoment?.()) {
        regle = true;
        reject(new Error('FENETRE_GOOGLE_BLOQUEE'));
      } else if (notification.isDismissedMoment?.()) {
        regle = true;
        reject(new Error('CONNEXION_GOOGLE_ANNULEE'));
      }
    });
  });
}

/** Affiche le bouton officiel Google Sign-In lorsque One Tap est masqué par le navigateur. */
export async function afficherBoutonGoogleGis(
  conteneur: HTMLElement,
  onIdentite: (identite: IdentiteGoogleClient) => void,
  onErreur: (message: string) => void,
  locale?: string
): Promise<void> {
  const clientId = obtenirGoogleClientId();
  if (!clientId) {
    onErreur('Connexion Google momentanément indisponible.');
    return;
  }
  await chargerScriptGoogleGis();
  const gis = window.google?.accounts?.id;
  if (!gis || !gis.renderButton) {
    onErreur('Connexion Google momentanément indisponible.');
    return;
  }

  gis.initialize({
    client_id: clientId,
    auto_select: false,
    cancel_on_tap_outside: true,
    callback: (res) => {
      const token = res.credential?.trim();
      if (!token) {
        onErreur('Aucun jeton Google reçu.');
        return;
      }
      onIdentite(construireIdentiteDepuisJeton(token));
    },
  });

  conteneur.replaceChildren();
  gis.renderButton(conteneur, {
    type: 'standard',
    theme: 'outline',
    size: 'large',
    text: 'continue_with',
    shape: 'rectangular',
    width: Math.min(340, Math.max(240, conteneur.clientWidth || 320)),
    ...(locale ? { locale } : {}),
  });
}
