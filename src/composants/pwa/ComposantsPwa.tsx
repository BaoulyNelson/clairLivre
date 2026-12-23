// ============================================================================
// COMPOSANTS PWA — BOUTON D'INSTALLATION, INVITATION DISCRÈTE, MAJ & HORS-LIGNE
// ============================================================================

import React, { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, Share, Wifi, WifiOff, X } from 'lucide-react';
import {
  utiliserInstallationPwa,
  utiliserMiseAJourPwa,
  utiliserStatutConnexion,
} from '../../crochets/utiliserPwa';
import { obtenirLangueActive, utiliserTraduction } from '../../traductions';
import type { CodeLangue } from '../../types/comptabilite';

interface TextesPwa {
  installerApp: string;
  installerCourt: string;
  installerIOS: string;
  titreInvitation: string;
  descInvitation: string;
  descInvitationIOS: string;
  plusTard: string;
  voirEtapes: string;
  titreGuideIOS: string;
  etape1IOS: string;
  etape2IOS: string;
  fermer: string;
  horsLigneTitre: string;
  horsLigneDesc: string;
  reessayer: string;
  retourEnLigne: string;
  majTitre: string;
  majDesc: string;
  majBouton: string;
  erreurTitre: string;
  erreurDesc: string;
  recharger: string;
  retourAccueil: string;
}

const TEXTES_PWA: Record<CodeLangue, TextesPwa> = {
  fr: {
    installerApp: "Installer l'application",
    installerCourt: 'Installer',
    installerIOS: 'Installer sur iOS',
    titreInvitation: 'Installer ClairLivre',
    descInvitation: 'Accès rapide en fenêtre dédiée sur Android, Windows, macOS ou Linux.',
    descInvitationIOS: "Ajoutez ClairLivre à l'écran d'accueil pour un accès plein écran.",
    plusTard: 'Plus tard',
    voirEtapes: 'Comment faire',
    titreGuideIOS: 'Installer sur iPhone / iPad',
    etape1IOS: '1. Appuyez sur le bouton Partager dans la barre Safari.',
    etape2IOS: "2. Faites défiler et touchez « Sur l'écran d'accueil », puis « Ajouter ».",
    fermer: 'Fermer',
    horsLigneTitre: 'Mode hors ligne',
    horsLigneDesc: 'Connexion interrompue. Vérifiez votre réseau avant d’enregistrer.',
    reessayer: 'Réessayer',
    retourEnLigne: 'Connexion internet rétablie.',
    majTitre: 'Mise à jour disponible',
    majDesc: 'Une nouvelle version de ClairLivre est prête à être appliquée.',
    majBouton: 'Mettre à jour',
    erreurTitre: 'Affichage temporairement interrompu',
    erreurDesc:
      'Une erreur inattendue ou une coupure réseau est survenue. Rechargez la page pour reprendre votre session.',
    recharger: "Recharger l'application",
    retourAccueil: "Retour à l'accueil",
  },
  en: {
    installerApp: 'Install app',
    installerCourt: 'Install',
    installerIOS: 'Install on iOS',
    titreInvitation: 'Install ClairLivre',
    descInvitation: 'Fast standalone access on Android, Windows, macOS, or Linux.',
    descInvitationIOS: 'Add ClairLivre to your Home Screen for full-screen access.',
    plusTard: 'Later',
    voirEtapes: 'How to install',
    titreGuideIOS: 'Install on iPhone / iPad',
    etape1IOS: '1. Tap the Share button in Safari toolbar.',
    etape2IOS: '2. Scroll down and tap "Add to Home Screen", then "Add".',
    fermer: 'Close',
    horsLigneTitre: 'Offline mode',
    horsLigneDesc: 'No internet connection. Reconnect before saving changes.',
    reessayer: 'Retry',
    retourEnLigne: 'Internet connection restored.',
    majTitre: 'Update ready',
    majDesc: 'A new version of ClairLivre is ready to be applied.',
    majBouton: 'Update now',
    erreurTitre: 'Display temporarily interrupted',
    erreurDesc:
      'An unexpected error or network drop occurred. Reload to resume your session.',
    recharger: 'Reload app',
    retourAccueil: 'Back to home',
  },
  ht: {
    installerApp: 'Enstale aplikasyon an',
    installerCourt: 'Enstale',
    installerIOS: 'Enstale sou iOS',
    titreInvitation: 'Enstale ClairLivre',
    descInvitation: 'Aksè rapid nan fenèt separe sou Android, Windows, macOS oswa Linux.',
    descInvitationIOS: 'Ajoute ClairLivre sou ekran akèy ou pou aksè pi rapid.',
    plusTard: 'Pi ta',
    voirEtapes: 'Kijan pou fè sa',
    titreGuideIOS: 'Enstale sou iPhone / iPad',
    etape1IOS: '1. Peze bouton Pataje nan ba Safari a.',
    etape2IOS: '2. Desann epi chwazi « Add to Home Screen », aprè sa « Add ».',
    fermer: 'Fèmen',
    horsLigneTitre: 'San entènèt',
    horsLigneDesc: 'Koneksyon an koupe. Verifye rezo w anvan w anrejistre.',
    reessayer: 'Eseye ankò',
    retourEnLigne: 'Koneksyon entènèt la retounen.',
    majTitre: 'Mizajou disponib',
    majDesc: 'Yon nouvo vèsyon ClairLivre pare pou enstale.',
    majBouton: 'Mete ajou',
    erreurTitre: 'Afichaj la koupe tanporèman',
    erreurDesc: 'Gen yon erè oswa koupi entènèt. Rechaje paj la pou kontinye.',
    recharger: 'Rechaje aplikasyon an',
    retourAccueil: 'Retounen nan akèy la',
  },
  es: {
    installerApp: 'Instalar aplicación',
    installerCourt: 'Instalar',
    installerIOS: 'Instalar en iOS',
    titreInvitation: 'Instalar ClairLivre',
    descInvitation: 'Acceso rápido en ventana dedicada en Android, Windows, macOS o Linux.',
    descInvitationIOS: 'Añade ClairLivre a la pantalla de inicio para acceso directo.',
    plusTard: 'Más tarde',
    voirEtapes: 'Cómo hacerlo',
    titreGuideIOS: 'Instalar en iPhone / iPad',
    etape1IOS: '1. Pulsa el botón Compartir en la barra de Safari.',
    etape2IOS: '2. Desliza y toca «Añadir a pantalla de inicio», luego «Añadir».',
    fermer: 'Cerrar',
    horsLigneTitre: 'Sin conexión',
    horsLigneDesc: 'Conexión interrumpida. Revisa tu red antes de guardar cambios.',
    reessayer: 'Reintentar',
    retourEnLigne: 'Conexión a internet restablecida.',
    majTitre: 'Actualización disponible',
    majDesc: 'Una nueva versión de ClairLivre está lista para aplicarse.',
    majBouton: 'Actualizar',
    erreurTitre: 'Visualización interrumpida',
    erreurDesc:
      'Ocurrió un error inesperado o un corte de red. Recarga la página para continuar.',
    recharger: 'Recargar aplicación',
    retourAccueil: 'Volver al inicio',
  },
};

const ModaleGuideIOS: React.FC<{ textes: TextesPwa; onFermer: () => void }> = ({
  textes,
  onFermer,
}) => (
  <div
    className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
    role="dialog"
    aria-modal="true"
    aria-labelledby="pwa-ios-guide-titre"
    onClick={onFermer}
  >
    <div
      className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-5 shadow-2xl space-y-4"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <Share className="w-4 h-4" />
          </div>
          <h3
            id="pwa-ios-guide-titre"
            className="text-sm font-display font-bold text-slate-900 dark:text-slate-100"
          >
            {textes.titreGuideIOS}
          </h3>
        </div>
        <button
          type="button"
          onClick={onFermer}
          aria-label={textes.fermer}
          className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="space-y-2 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
        <p>{textes.etape1IOS}</p>
        <p>{textes.etape2IOS}</p>
      </div>
      <button
        type="button"
        onClick={onFermer}
        className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-700 py-2 text-xs font-semibold text-white transition-colors cursor-pointer"
      >
        {textes.fermer}
      </button>
    </div>
  </div>
);

export const BoutonInstallerPwa: React.FC<{
  variante?: 'public' | 'barre' | 'lateral';
  repli?: boolean;
}> = ({ variante = 'barre', repli = false }) => {
  const { langue } = utiliserTraduction();
  const textes = TEXTES_PWA[langue] || TEXTES_PWA.fr;
  const { estInstallable, estInstalle, estIOS, installer } = utiliserInstallationPwa();
  const [guideIOSOuvert, setGuideIOSOuvert] = useState(false);

  if (estInstalle || (!estInstallable && !estIOS)) {
    return null;
  }

  const gererClic = () => {
    if (estInstallable) {
      void installer();
    } else if (estIOS) {
      setGuideIOSOuvert(true);
    }
  };

  if (variante === 'public') {
    const libelleAccessible = estIOS ? textes.installerIOS : textes.installerApp;
    return (
      <>
        <button
          type="button"
          onClick={gererClic}
          title={libelleAccessible}
          aria-label={libelleAccessible}
          className="inline-flex items-center justify-center gap-1.5 p-2 sm:px-3 sm:py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-xs font-semibold text-emerald-800 dark:text-emerald-200 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
          <span className="hidden lg:inline">{textes.installerApp}</span>
          <span className="hidden sm:inline lg:hidden">{textes.installerCourt}</span>
        </button>
        {guideIOSOuvert && (
          <ModaleGuideIOS textes={textes} onFermer={() => setGuideIOSOuvert(false)} />
        )}
      </>
    );
  }

  if (variante === 'lateral') {
    return (
      <>
        <button
          type="button"
          onClick={gererClic}
          title={estIOS ? textes.installerIOS : textes.installerApp}
          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border border-emerald-200/80 dark:border-emerald-800/70 transition-colors cursor-pointer ${
            repli ? 'justify-center' : ''
          }`}
        >
          <Download className="w-4 h-4 shrink-0" />
          {!repli && <span className="truncate">{textes.installerApp}</span>}
        </button>
        {guideIOSOuvert && (
          <ModaleGuideIOS textes={textes} onFermer={() => setGuideIOSOuvert(false)} />
        )}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={gererClic}
        title={estIOS ? textes.installerIOS : textes.installerApp}
        aria-label={estIOS ? textes.installerIOS : textes.installerApp}
        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-xs font-semibold text-emerald-700 dark:text-emerald-300 transition-colors cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden xl:inline">{textes.installerApp}</span>
      </button>
      {guideIOSOuvert && (
        <ModaleGuideIOS textes={textes} onFermer={() => setGuideIOSOuvert(false)} />
      )}
    </>
  );
};

export const SuperpositionPwa: React.FC<{
  logoDataUrl?: string;
  onReconnexion?: () => void;
}> = ({ logoDataUrl, onReconnexion }) => {
  const { langue } = utiliserTraduction();
  const textes = TEXTES_PWA[langue] || TEXTES_PWA.fr;
  const { estEnLigne, vientDeSeReconnecter } = utiliserStatutConnexion();
  const { miseAJourDisponible, appliquerMiseAJour, ignorerMiseAJour } = utiliserMiseAJourPwa();
  const {
    estInstallable,
    estInstalle,
    estIOS,
    invitationMasquee,
    installer,
    masquerInvitation,
  } = utiliserInstallationPwa();
  const [guideIOSOuvert, setGuideIOSOuvert] = useState(false);
  const etaitHorsLigneRef = useRef(false);

  useEffect(() => {
    if (!estEnLigne) {
      etaitHorsLigneRef.current = true;
    } else if (etaitHorsLigneRef.current) {
      etaitHorsLigneRef.current = false;
      onReconnexion?.();
    }
  }, [estEnLigne, onReconnexion]);

  const afficherInvitation =
    !estInstalle && !invitationMasquee && !miseAJourDisponible && estEnLigne && (estInstallable || estIOS);

  return (
    <>
      {/* Bandeau discret hors-ligne / retour en ligne */}
      {!estEnLigne && (
        <div
          role="status"
          aria-live="assertive"
          className="no-print fixed bottom-4 left-4 right-4 sm:right-auto sm:max-w-md z-[60] flex items-center gap-3 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/95 px-3.5 py-2.5 text-amber-950 dark:text-amber-100 shadow-lg"
        >
          <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <div className="min-w-0 flex-1 text-xs leading-snug">
            <p className="font-semibold">{textes.horsLigneTitre}</p>
            <p className="text-amber-800 dark:text-amber-200/90">{textes.horsLigneDesc}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (navigator.onLine) {
                onReconnexion?.();
              } else {
                window.location.reload();
              }
            }}
            className="shrink-0 rounded-lg bg-amber-600 hover:bg-amber-700 px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors cursor-pointer"
          >
            {textes.reessayer}
          </button>
        </div>
      )}

      {estEnLigne && vientDeSeReconnecter && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-4 left-4 z-[60] flex items-center gap-2 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg"
        >
          <Wifi className="w-4 h-4 shrink-0" />
          <span>{textes.retourEnLigne}</span>
        </div>
      )}

      {/* Notification de mise à jour Service Worker prête */}
      {miseAJourDisponible && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-4 right-4 left-4 sm:left-auto sm:max-w-sm z-[65] rounded-xl border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 p-3.5 shadow-xl"
        >
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <RefreshCw className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-900 dark:text-slate-100">
                {textes.majTitre}
              </p>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 leading-snug">
                {textes.majDesc}
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void appliquerMiseAJour()}
                  className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer"
                >
                  {textes.majBouton}
                </button>
                <button
                  type="button"
                  onClick={ignorerMiseAJour}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                >
                  {textes.plusTard}
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={ignorerMiseAJour}
              aria-label={textes.fermer}
              className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Invitation discrète à l'installation PWA (Android / Desktop / iOS Safari) */}
      {afficherInvitation && (
        <div
          role="region"
          aria-label={textes.titreInvitation}
          className="no-print fixed bottom-4 right-4 left-4 sm:left-auto sm:max-w-xs z-[55] rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm p-3.5 shadow-lg"
        >
          <div className="flex items-start gap-3">
            <img
              src={logoDataUrl || '/pwa-192x192.png'}
              alt="ClairLivre"
              className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-900 dark:text-slate-100">
                {textes.titreInvitation}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                {estInstallable ? textes.descInvitation : textes.descInvitationIOS}
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (estInstallable) {
                      void installer();
                    } else {
                      setGuideIOSOuvert(true);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  {estInstallable ? textes.installerCourt : textes.voirEtapes}
                </button>
                <button
                  type="button"
                  onClick={masquerInvitation}
                  className="rounded-lg px-2 py-1.5 text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                >
                  {textes.plusTard}
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={masquerInvitation}
              aria-label={textes.fermer}
              className="p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {guideIOSOuvert && (
        <ModaleGuideIOS
          textes={textes}
          onFermer={() => {
            setGuideIOSOuvert(false);
            masquerInvitation();
          }}
        />
      )}
    </>
  );
};

interface EtatLimiteErreur {
  enErreur: boolean;
  errorMessage?: string;
}

/** Empêche tout écran blanc en mode PWA installée lors d'une coupure réseau ou erreur de rendu. */
export class LimiteErreurPwa extends React.Component<
  { children: React.ReactNode },
  EtatLimiteErreur
> {
  state: EtatLimiteErreur = { enErreur: false };

  static getDerivedStateFromError(error: Error): EtatLimiteErreur {
    const raw = error instanceof Error ? error.message : String(error || '');
    const cleaned = raw.trim().slice(0, 180);
    return {
      enErreur: true,
      errorMessage: cleaned || undefined,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[LimiteErreurPwa]', error, info?.componentStack || '');
  }

  private gererRetourAccueil = (): void => {
    this.setState({ enErreur: false, errorMessage: undefined });
    if (typeof window !== 'undefined') {
      window.location.hash = '#/';
    }
  };

  render() {
    if (this.state.enErreur) {
      const horsLigne = typeof navigator !== 'undefined' && !navigator.onLine;
      const langue = obtenirLangueActive();
      const textes = TEXTES_PWA[langue] || TEXTES_PWA.fr;
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 text-center shadow-lg space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 flex items-center justify-center">
              {horsLigne ? (
                <WifiOff className="w-7 h-7 text-amber-600 dark:text-amber-400" />
              ) : (
                <RefreshCw className="w-7 h-7 text-emerald-600 dark:text-emerald-400" />
              )}
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
                {horsLigne ? textes.horsLigneTitre : textes.erreurTitre}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {horsLigne ? textes.horsLigneDesc : textes.erreurDesc}
              </p>
              {!horsLigne && this.state.errorMessage && (
                <p className="mt-2 rounded-lg bg-slate-100 dark:bg-slate-800/70 px-3 py-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-300 break-words">
                  {this.state.errorMessage}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer"
              >
                {textes.recharger}
              </button>
              <button
                type="button"
                onClick={this.gererRetourAccueil}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 py-2 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                {textes.retourAccueil}
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
