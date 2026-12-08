// ============================================================================
// MODALE SCANNER CODE-BARRES & QR PAR CAMÉRA (HYBRIDE NATIF + ZXING + PHOTO)
// ============================================================================
// Détecte automatiquement les codes-barres 1D (EAN-13, EAN-8, UPC-A, UPC-E,
// Code 128, Code 39, Code 93, ITF, Codabar) et 2D (QR Code, Data Matrix)
// à l'horizontale ET à la verticale (0° / 90°), sans aucune saisie clavier.
// Propose aussi la lecture depuis une photo / capture appareil photo native.
// ============================================================================

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Flashlight,
  FlashlightOff,
  ImagePlus,
  Loader2,
  RefreshCw,
  SwitchCamera,
  X,
} from 'lucide-react';
import {
  jouerBipScanner,
  normaliserCodeBarres,
} from '../../services/servicePosHorsLigne';
import { utiliserTraduction } from '../../traductions';

interface NativeBarcodeResult {
  rawValue?: string;
}

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<NativeBarcodeResult[]>;
}

interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

export interface ModaleScannerCodeBarresProps {
  open: boolean;
  onClose: () => void;
  /** Appelé dès qu'un code-barres ou QR code est détecté (normalisé, sans espaces). */
  onDetecte: (code: string) => void;
  /** Mode continu par défaut (utile en caisse POS pour enchaîner plusieurs produits). */
  modeContinuDefaut?: boolean;
  /** Affiche la case à cocher pour activer/désactiver le scan continu. */
  autoriserModeContinu?: boolean;
  /** Joue un bip sonore à la détection (désactiver si le parent joue déjà un bip). */
  jouerBip?: boolean;
  /** Retour contextuel affiché par-dessus le viseur en mode continu. */
  dernierRetour?: { type: 'ok' | 'err'; texte: string } | null;
}

const FORMATS_NATIFS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'itf',
  'codabar',
  'qr_code',
  'data_matrix',
];

const FORMATS_ZXING: BarcodeFormat[] = [
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.UPC_EAN_EXTENSION,
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.CODE_93,
  BarcodeFormat.ITF,
  BarcodeFormat.CODABAR,
  BarcodeFormat.QR_CODE,
  BarcodeFormat.DATA_MATRIX,
];

function creerLecteurZxing(): BrowserMultiFormatReader {
  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, FORMATS_ZXING);
  hints.set(DecodeHintType.TRY_HARDER, true);
  return new BrowserMultiFormatReader(hints);
}

async function creerDetecteurNatif(): Promise<NativeBarcodeDetector | null> {
  if (typeof window === 'undefined') return null;
  const Ctor = (window as unknown as { BarcodeDetector?: NativeBarcodeDetectorConstructor })
    .BarcodeDetector;
  if (!Ctor) return null;
  try {
    let formats = FORMATS_NATIFS;
    if (typeof Ctor.getSupportedFormats === 'function') {
      const supportes = await Ctor.getSupportedFormats();
      const filtres = FORMATS_NATIFS.filter((f) => supportes.includes(f));
      if (!filtres.includes('ean_13') || !filtres.includes('upc_a')) {
        return null;
      }
      formats = filtres;
    }
    return new Ctor({ formats });
  } catch {
    return null;
  }
}

function dessinerSourceTournee(
  source: HTMLVideoElement | HTMLImageElement,
  sourceW: number,
  sourceH: number,
  angleDeg: 0 | 90 | 180 | 270,
  canvas: HTMLCanvasElement,
  maxDim: number
): boolean {
  if (sourceW <= 0 || sourceH <= 0) return false;
  const echelle = Math.min(1, maxDim / Math.max(sourceW, sourceH));
  const w = Math.max(1, Math.round(sourceW * echelle));
  const h = Math.max(1, Math.round(sourceH * echelle));
  const estVertical = angleDeg === 90 || angleDeg === 270;
  canvas.width = estVertical ? h : w;
  canvas.height = estVertical ? w : h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((angleDeg * Math.PI) / 180);
  ctx.drawImage(source, -w / 2, -h / 2, w, h);
  ctx.restore();
  return true;
}

export function ModaleScannerCodeBarres({
  open,
  onClose,
  onDetecte,
  modeContinuDefaut = false,
  autoriserModeContinu = false,
  jouerBip = true,
  dernierRetour = null,
}: ModaleScannerCodeBarresProps) {
  const { dict, t } = utiliserTraduction();
  const s = dict.pos.scannerCamera;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const inputPhotoRef = useRef<HTMLInputElement | null>(null);
  const fluxRef = useRef<MediaStream | null>(null);
  const lecteurZxingRef = useRef<BrowserMultiFormatReader | null>(null);
  const detecteurNatifRef = useRef<NativeBarcodeDetector | null>(null);
  const dernierScanRef = useRef<{ code: string; ts: number }>({ code: '', ts: 0 });
  const modeContinuRef = useRef<boolean>(modeContinuDefaut);
  const onDetecteRef = useRef(onDetecte);
  const onCloseRef = useRef(onClose);
  const jouerBipRef = useRef(jouerBip);

  const [modeContinu, setModeContinu] = useState<boolean>(modeContinuDefaut);
  const [statut, setStatut] = useState<'demarrage' | 'actif' | 'erreur'>('demarrage');
  const [messageErreur, setMessageErreur] = useState<string>('');
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [cameraIndex, setCameraIndex] = useState<number>(0);
  const [deviceIdChoisi, setDeviceIdChoisi] = useState<string>('');
  const [torcheDisponible, setTorcheDisponible] = useState<boolean>(false);
  const [torcheActive, setTorcheActive] = useState<boolean>(false);
  const [codeCapture, setCodeCapture] = useState<string | null>(null);
  const [analysePhoto, setAnalysePhoto] = useState<boolean>(false);
  const [erreurPhoto, setErreurPhoto] = useState<string | null>(null);
  const [relanceCle, setRelanceCle] = useState<number>(0);

  useEffect(() => {
    modeContinuRef.current = modeContinu;
  }, [modeContinu]);

  useEffect(() => {
    onDetecteRef.current = onDetecte;
  }, [onDetecte]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    jouerBipRef.current = jouerBip;
  }, [jouerBip]);

  useEffect(() => {
    if (open) {
      setModeContinu(modeContinuDefaut);
      setCodeCapture(null);
      setErreurPhoto(null);
      dernierScanRef.current = { code: '', ts: 0 };
    }
  }, [open, modeContinuDefaut]);

  const arreterFlux = useCallback(() => {
    const flux = fluxRef.current;
    if (flux) {
      for (const piste of flux.getTracks()) {
        try {
          piste.stop();
        } catch {
          // Ignorer
        }
      }
      fluxRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // Ignorer
      }
    }
    setTorcheActive(false);
    setTorcheDisponible(false);
  }, []);

  const notifierCodeTrouve = useCallback((brut: string): boolean => {
    const propre = normaliserCodeBarres(brut);
    if (!propre || propre.length < 3) return false;

    const maintenant = Date.now();
    if (
      modeContinuRef.current &&
      dernierScanRef.current.code === propre &&
      maintenant - dernierScanRef.current.ts < 1800
    ) {
      return false;
    }
    dernierScanRef.current = { code: propre, ts: maintenant };
    setCodeCapture(propre);
    setErreurPhoto(null);

    if (jouerBipRef.current) {
      jouerBipScanner(true);
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(45);
      } catch {
        // Ignorer
      }
    }

    onDetecteRef.current(propre);

    if (!modeContinuRef.current) {
      window.setTimeout(() => {
        onCloseRef.current();
      }, 220);
      return true;
    }
    window.setTimeout(() => {
      setCodeCapture((curr) => (curr === propre ? null : curr));
    }, 1100);
    return false;
  }, []);

  // Fermeture par touche Échap
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  // Cycle de vie caméra + boucle de détection hybride (BarcodeDetector natif + ZXing 0°/90°)
  useEffect(() => {
    if (!open) {
      arreterFlux();
      return;
    }

    let annule = false;
    let timerBoucle: number | null = null;
    let compteurFrames = 0;

    const demarrer = async () => {
      arreterFlux();
      setStatut('demarrage');
      setMessageErreur('');

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setStatut('erreur');
        setMessageErreur(s.erreurIndisponible);
        return;
      }

      if (!lecteurZxingRef.current) {
        lecteurZxingRef.current = creerLecteurZxing();
      }
      if (!detecteurNatifRef.current) {
        detecteurNatifRef.current = await creerDetecteurNatif();
      }

      const contraintesVideo: MediaTrackConstraints = deviceIdChoisi
        ? {
            deviceId: { exact: deviceIdChoisi },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          }
        : {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          };

      let flux: MediaStream;
      try {
        flux = await navigator.mediaDevices.getUserMedia({
          video: contraintesVideo,
          audio: false,
        });
      } catch (err) {
        if (annule) return;
        const nomErr = (err as { name?: string } | null)?.name || '';
        // Si la caméra exacte n'est plus disponible, tenter n'importe quelle caméra
        if (deviceIdChoisi && (nomErr === 'OverconstrainedError' || nomErr === 'NotFoundError')) {
          try {
            flux = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          } catch (err2) {
            if (annule) return;
            const nom2 = (err2 as { name?: string } | null)?.name || '';
            setStatut('erreur');
            setMessageErreur(
              nom2 === 'NotAllowedError' || nom2 === 'SecurityError'
                ? s.erreurPermission
                : nom2 === 'NotFoundError'
                  ? s.erreurAucuneCamera
                  : nom2 === 'NotReadableError'
                    ? s.erreurOccupee
                    : s.erreurGenerique
            );
            return;
          }
        } else {
          setStatut('erreur');
          setMessageErreur(
            nomErr === 'NotAllowedError' || nomErr === 'SecurityError'
              ? s.erreurPermission
              : nomErr === 'NotFoundError'
                ? s.erreurAucuneCamera
                : nomErr === 'NotReadableError'
                  ? s.erreurOccupee
                  : s.erreurGenerique
          );
          return;
        }
      }

      if (annule) {
        for (const p of flux.getTracks()) p.stop();
        return;
      }

      fluxRef.current = flux;
      const piste = flux.getVideoTracks()[0];

      // Activer l'autofocus continu & vérifier la lampe torche si supportés
      if (piste && typeof piste.getCapabilities === 'function') {
        try {
          const caps = piste.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
            focusMode?: string[];
          };
          setTorcheDisponible(Boolean(caps.torch));
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            await piste.applyConstraints({
              advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
            });
          }
        } catch {
          // Certains pilotes webcam ignorent focusMode
        }
      }

      // Lister les caméras disponibles (après autorisation pour avoir les vrais labels)
      try {
        const peripheriques = await navigator.mediaDevices.enumerateDevices();
        const videos = peripheriques.filter((d) => d.kind === 'videoinput');
        if (!annule) {
          setCameras(videos);
          const idActuel = piste?.getSettings?.().deviceId;
          if (idActuel) {
            const idx = videos.findIndex((v) => v.deviceId === idActuel);
            if (idx >= 0) setCameraIndex(idx);
          }
        }
      } catch {
        // Ignorer
      }

      const video = videoRef.current;
      if (!video) return;
      video.srcObject = flux;
      try {
        await video.play();
      } catch {
        // Certains navigateurs lancent via autoPlay
      }

      if (annule) return;
      setStatut('actif');

      if (!canvasRef.current) {
        canvasRef.current = document.createElement('canvas');
      }

      const scannerFrame = async () => {
        if (annule) return;
        const vid = videoRef.current;
        const canvas = canvasRef.current;
        let doitFermer = false;

        if (vid && canvas && vid.readyState >= 2 && vid.videoWidth > 0 && vid.videoHeight > 0) {
          // 1. Tentative rapide via BarcodeDetector natif (GPU) si disponible
          const natif = detecteurNatifRef.current;
          if (natif) {
            try {
              const trouves = await natif.detect(vid);
              const brut = trouves.find((r) => r.rawValue && r.rawValue.trim())?.rawValue;
              if (brut) {
                doitFermer = notifierCodeTrouve(brut);
              }
            } catch {
              // On laisse ZXing prendre le relais ci-dessous
            }
          }

          // 2. Détection ZXing (alterne 0° horizontal et 90° vertical pour les bouteilles/flacons)
          if (!doitFermer && (!natif || compteurFrames % 3 === 0)) {
            const lecteur = lecteurZxingRef.current;
            if (lecteur) {
              const angle: 0 | 90 = compteurFrames % 2 === 0 ? 0 : 90;
              if (dessinerSourceTournee(vid, vid.videoWidth, vid.videoHeight, angle, canvas, 960)) {
                try {
                  const res = lecteur.decodeFromCanvas(canvas);
                  const txt = res?.getText?.();
                  if (txt) {
                    doitFermer = notifierCodeTrouve(txt);
                  }
                } catch {
                  // Aucun code-barres lisible sur cette image (normal entre 2 frames)
                }
              }
            }
          }
          compteurFrames += 1;
        }

        if (!annule && !doitFermer) {
          timerBoucle = window.setTimeout(() => {
            void scannerFrame();
          }, 160);
        }
      };

      timerBoucle = window.setTimeout(() => {
        void scannerFrame();
      }, 220);
    };

    void demarrer();

    return () => {
      annule = true;
      if (timerBoucle !== null) window.clearTimeout(timerBoucle);
      arreterFlux();
    };
  }, [
    open,
    deviceIdChoisi,
    relanceCle,
    arreterFlux,
    notifierCodeTrouve,
    s.erreurAucuneCamera,
    s.erreurGenerique,
    s.erreurIndisponible,
    s.erreurOccupee,
    s.erreurPermission,
  ]);

  const basculerCamera = () => {
    if (cameras.length < 2) return;
    const suivant = (cameraIndex + 1) % cameras.length;
    setCameraIndex(suivant);
    setDeviceIdChoisi(cameras[suivant].deviceId);
  };

  const basculerTorche = async () => {
    const piste = fluxRef.current?.getVideoTracks?.()[0];
    if (!piste || !torcheDisponible) return;
    const prochain = !torcheActive;
    try {
      await piste.applyConstraints({
        advanced: [{ torch: prochain } as MediaTrackConstraintSet],
      });
      setTorcheActive(prochain);
    } catch {
      setTorcheDisponible(false);
    }
  };

  const analyserPhotoSelectionnee = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fichier = e.target.files?.[0];
    e.target.value = '';
    if (!fichier) return;

    setAnalysePhoto(true);
    setErreurPhoto(null);

    const urlObjet = URL.createObjectURL(fichier);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('image_load_failed'));
        el.src = urlObjet;
      });

      const canvas = canvasRef.current || document.createElement('canvas');
      canvasRef.current = canvas;

      // 1. Essai avec BarcodeDetector natif si disponible
      const natif = detecteurNatifRef.current || (await creerDetecteurNatif());
      detecteurNatifRef.current = natif;
      if (natif) {
        try {
          const trouves = await natif.detect(img);
          const brut = trouves.find((r) => r.rawValue && r.rawValue.trim())?.rawValue;
          if (brut) {
            notifierCodeTrouve(brut);
            return;
          }
        } catch {
          // Poursuivre avec ZXing
        }
      }

      // 2. Essai ZXing sur les 4 orientations (0°, 90°, 180°, 270°) + 2 résolutions
      const lecteur = lecteurZxingRef.current || creerLecteurZxing();
      lecteurZxingRef.current = lecteur;
      const angles: Array<0 | 90 | 180 | 270> = [0, 90, 270, 180];
      const tailles = [1400, 900];

      for (const maxDim of tailles) {
        for (const angle of angles) {
          if (!dessinerSourceTournee(img, img.naturalWidth, img.naturalHeight, angle, canvas, maxDim)) {
            continue;
          }
          try {
            const res = lecteur.decodeFromCanvas(canvas);
            const txt = res?.getText?.();
            if (txt) {
              notifierCodeTrouve(txt);
              return;
            }
          } catch {
            // Tester l'orientation suivante
          }
        }
      }

      if (jouerBipRef.current) jouerBipScanner(false);
      setErreurPhoto(s.photoIntrouvable);
    } catch {
      setErreurPhoto(s.photoIntrouvable);
    } finally {
      URL.revokeObjectURL(urlObjet);
      setAnalysePhoto(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 bg-slate-950/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={s.titre}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        {/* En-tête */}
        <div className="flex items-start justify-between gap-3 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-900 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
              <Camera className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                {s.titre}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {s.sousTitre}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            aria-label={dict.actions.fermer}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Zone viseur caméra */}
        <div className="relative bg-slate-950 aspect-[4/3] sm:aspect-video w-full overflow-hidden flex items-center justify-center">
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`w-full h-full object-cover transition-opacity duration-200 ${
              statut === 'actif' ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {/* Cadre de visée actif */}
          {statut === 'actif' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <div
                className={`relative w-full max-w-[300px] h-36 sm:h-40 rounded-lg transition-colors duration-150 ${
                  codeCapture
                    ? 'ring-2 ring-emerald-400 bg-emerald-500/15'
                    : 'ring-1 ring-white/30'
                }`}
              >
                <span className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-[3px] border-l-[3px] border-emerald-400 rounded-tl-md" />
                <span className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-[3px] border-r-[3px] border-emerald-400 rounded-tr-md" />
                <span className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-[3px] border-l-[3px] border-emerald-400 rounded-bl-md" />
                <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-[3px] border-r-[3px] border-emerald-400 rounded-br-md" />
                <span
                  className={`absolute left-3 right-3 top-1/2 -translate-y-1/2 h-0.5 rounded-full ${
                    codeCapture ? 'bg-emerald-300' : 'bg-emerald-400/80 animate-pulse'
                  }`}
                />
              </div>
            </div>
          )}

          {/* Boutons rapides caméra (torche / changement d'objectif) */}
          {statut === 'actif' && (cameras.length > 1 || torcheDisponible) && (
            <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
              {torcheDisponible && (
                <button
                  type="button"
                  onClick={() => void basculerTorche()}
                  title={s.torche}
                  aria-label={s.torche}
                  className={`inline-flex items-center justify-center w-9 h-9 rounded-lg border backdrop-blur-sm cursor-pointer transition-colors ${
                    torcheActive
                      ? 'bg-amber-400/90 border-amber-300 text-slate-950'
                      : 'bg-slate-900/70 border-white/15 text-white hover:bg-slate-900/90'
                  }`}
                >
                  {torcheActive ? (
                    <FlashlightOff className="w-4 h-4" />
                  ) : (
                    <Flashlight className="w-4 h-4" />
                  )}
                </button>
              )}
              {cameras.length > 1 && (
                <button
                  type="button"
                  onClick={basculerCamera}
                  title={s.changerCamera}
                  aria-label={s.changerCamera}
                  className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-slate-900/70 border border-white/15 text-white hover:bg-slate-900/90 backdrop-blur-sm cursor-pointer"
                >
                  <SwitchCamera className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          {/* Démarrage */}
          {statut === 'demarrage' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-200 px-6 text-center">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
              <p className="text-xs font-medium">{s.demarrage}</p>
            </div>
          )}

          {/* Erreur caméra */}
          {statut === 'erreur' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-slate-100 px-6 text-center bg-slate-950/95">
              <AlertCircle className="w-7 h-7 text-amber-400" />
              <p className="text-xs leading-relaxed max-w-sm text-slate-200">{messageErreur}</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setRelanceCle((k) => k + 1)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-semibold text-white cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {s.reessayer}
                </button>
                <button
                  type="button"
                  onClick={() => inputPhotoRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  {s.scannerPhoto}
                </button>
              </div>
            </div>
          )}

          {/* Confirmation visuelle immédiate */}
          {codeCapture && !modeContinu && (
            <div className="absolute bottom-3 left-3 right-3 flex items-center justify-center">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-mono font-semibold shadow-lg">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{t('pos.scannerCamera.codeDetecte', undefined, { code: codeCapture })}</span>
              </div>
            </div>
          )}

          {/* Bandeau retour en mode continu (POS) */}
          {modeContinu && dernierRetour && (
            <div className="absolute bottom-3 left-3 right-3 flex items-center justify-center">
              <div
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold shadow-lg ${
                  dernierRetour.type === 'ok'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-rose-600 text-white'
                }`}
              >
                {dernierRetour.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span className="truncate max-w-[300px]">{dernierRetour.texte}</span>
              </div>
            </div>
          )}
        </div>

        {/* Barre inférieure : conseil, photo de secours, mode continu */}
        <div className="px-4 py-3 space-y-2.5 bg-white dark:bg-slate-900">
          {erreurPhoto ? (
            <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{erreurPhoto}</span>
            </p>
          ) : (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{s.conseil}</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={inputPhotoRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => void analyserPhotoSelectionnee(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={analysePhoto}
                onClick={() => inputPhotoRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                {analysePhoto ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ImagePlus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                )}
                <span>{analysePhoto ? s.analysePhoto : s.scannerPhoto}</span>
              </button>

              {autoriserModeContinu && (
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={modeContinu}
                    onChange={(e) => setModeContinu(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>{s.modeContinu}</span>
                </label>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {dict.actions.fermer}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
