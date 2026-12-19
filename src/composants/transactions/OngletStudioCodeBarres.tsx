import React, { useEffect, useMemo, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Printer,
  RefreshCw,
  Wand2,
} from 'lucide-react';
import type { CodeDevise, TypeCodeBarre } from '../../types/comptabilite';
import {
  calculerCleEan13,
  calculerCleUpca,
} from '../../utilitaires/codesBarres';
import { formaterMontant, versCentimes } from '../../utilitaires/monnaie';

export type FormatStudioCodeBarre =
  | 'EAN13'
  | 'UPC'
  | 'EAN8'
  | 'CODE128'
  | 'CODE39'
  | 'ITF14';

interface ConfigFormat {
  id: FormatStudioCodeBarre;
  label: string;
  jsBarcodeFormat: string;
  regle: string;
  exemple: string;
}

const FORMATS_STUDIO: readonly ConfigFormat[] = [
  {
    id: 'EAN13',
    label: 'EAN-13',
    jsBarcodeFormat: 'EAN13',
    regle: '12 ou 13 chiffres · Préfixe interne 200 · Clé GS1 Modulo-10',
    exemple: '2001234567893',
  },
  {
    id: 'UPC',
    label: 'UPC-A',
    jsBarcodeFormat: 'UPC',
    regle: '11 ou 12 chiffres · Standard Amérique du Nord · Clé GS1 Modulo-10',
    exemple: '042100005264',
  },
  {
    id: 'EAN8',
    label: 'EAN-8',
    jsBarcodeFormat: 'EAN8',
    regle: '7 ou 8 chiffres · Petit emballage · Clé GS1 Modulo-10',
    exemple: '96385074',
  },
  {
    id: 'CODE128',
    label: 'CODE 128',
    jsBarcodeFormat: 'CODE128',
    regle: 'Alphanumérique libre ASCII · Idéal pour étiquettes internes',
    exemple: 'CL-482910',
  },
  {
    id: 'CODE39',
    label: 'CODE 39',
    jsBarcodeFormat: 'CODE39',
    regle: 'Majuscules A-Z, chiffres 0-9 et symboles - . $ / + % espace',
    exemple: 'ART-2026',
  },
  {
    id: 'ITF14',
    label: 'ITF-14',
    jsBarcodeFormat: 'ITF14',
    regle: '13 ou 14 chiffres · Cartons et palettes logistiques · Clé GS1',
    exemple: '10012345678902',
  },
] as const;

function calculerCleModulo10(base: string): string {
  let somme = 0;
  for (let i = 0; i < base.length; i += 1) {
    const poids = (base.length - i) % 2 === 1 ? 3 : 1;
    somme += Number(base[i]) * poids;
  }
  return String((10 - (somme % 10)) % 10);
}

function chiffresAleatoires(longueur: number): string {
  let out = '';
  for (let i = 0; i < longueur; i += 1) {
    out += String(Math.floor(Math.random() * 10));
  }
  return out;
}

function genererCodeValidePourFormat(format: FormatStudioCodeBarre): string {
  if (format === 'EAN13') {
    const base12 = `200${chiffresAleatoires(9)}`;
    return `${base12}${calculerCleEan13(base12)}`;
  }
  if (format === 'UPC') {
    const base11 = `0${chiffresAleatoires(10)}`;
    return `${base11}${calculerCleUpca(base11)}`;
  }
  if (format === 'EAN8') {
    const base7 = `2${chiffresAleatoires(6)}`;
    return `${base7}${calculerCleModulo10(base7)}`;
  }
  if (format === 'ITF14') {
    const base13 = `100${chiffresAleatoires(10)}`;
    return `${base13}${calculerCleModulo10(base13)}`;
  }
  if (format === 'CODE39') {
    return `ART-${chiffresAleatoires(6)}`;
  }
  return `CL-${chiffresAleatoires(6)}`;
}

function preparerValeurStudio(
  brut: string,
  format: FormatStudioCodeBarre
): {
  valide: boolean;
  code: string;
  cleAutoCalculee: string | null;
  erreur: string | null;
} {
  const propre = brut.trim();
  if (!propre) {
    return {
      valide: false,
      code: '',
      cleAutoCalculee: null,
      erreur: 'Saisissez ou générez une valeur de code-barres.',
    };
  }

  if (format === 'EAN13') {
    const digits = propre.replace(/[\s-]+/g, '');
    if (!/^\d+$/.test(digits)) {
      return { valide: false, code: digits, cleAutoCalculee: null, erreur: 'EAN-13 accepte uniquement des chiffres.' };
    }
    if (digits.length === 12) {
      const cle = calculerCleEan13(digits);
      return {
        valide: true,
        code: `${digits}${cle}`,
        cleAutoCalculee: `Clé de contrôle GS1 calculée automatiquement : ${cle}`,
        erreur: null,
      };
    }
    if (digits.length === 13) {
      const base = digits.slice(0, 12);
      const cleAttendue = calculerCleEan13(base);
      if (digits[12] !== cleAttendue) {
        return {
          valide: true,
          code: `${base}${cleAttendue}`,
          cleAutoCalculee: `Clé de contrôle corrigée automatiquement (${digits[12]} → ${cleAttendue})`,
          erreur: null,
        };
      }
      return { valide: true, code: digits, cleAutoCalculee: null, erreur: null };
    }
    return {
      valide: false,
      code: digits,
      cleAutoCalculee: null,
      erreur: 'Un code EAN-13 doit contenir 12 ou 13 chiffres.',
    };
  }

  if (format === 'UPC') {
    const digits = propre.replace(/[\s-]+/g, '');
    if (!/^\d+$/.test(digits)) {
      return { valide: false, code: digits, cleAutoCalculee: null, erreur: 'UPC-A accepte uniquement des chiffres.' };
    }
    if (digits.length === 11) {
      const cle = calculerCleUpca(digits);
      return {
        valide: true,
        code: `${digits}${cle}`,
        cleAutoCalculee: `Clé de contrôle GS1 calculée automatiquement : ${cle}`,
        erreur: null,
      };
    }
    if (digits.length === 12) {
      const base = digits.slice(0, 11);
      const cleAttendue = calculerCleUpca(base);
      if (digits[11] !== cleAttendue) {
        return {
          valide: true,
          code: `${base}${cleAttendue}`,
          cleAutoCalculee: `Clé de contrôle corrigée automatiquement (${digits[11]} → ${cleAttendue})`,
          erreur: null,
        };
      }
      return { valide: true, code: digits, cleAutoCalculee: null, erreur: null };
    }
    return {
      valide: false,
      code: digits,
      cleAutoCalculee: null,
      erreur: 'Un code UPC-A doit contenir 11 ou 12 chiffres.',
    };
  }

  if (format === 'EAN8') {
    const digits = propre.replace(/[\s-]+/g, '');
    if (!/^\d+$/.test(digits)) {
      return { valide: false, code: digits, cleAutoCalculee: null, erreur: 'EAN-8 accepte uniquement des chiffres.' };
    }
    if (digits.length === 7) {
      const cle = calculerCleModulo10(digits);
      return {
        valide: true,
        code: `${digits}${cle}`,
        cleAutoCalculee: `Clé de contrôle GS1 calculée automatiquement : ${cle}`,
        erreur: null,
      };
    }
    if (digits.length === 8) {
      const base = digits.slice(0, 7);
      const cleAttendue = calculerCleModulo10(base);
      if (digits[7] !== cleAttendue) {
        return {
          valide: true,
          code: `${base}${cleAttendue}`,
          cleAutoCalculee: `Clé de contrôle corrigée automatiquement (${digits[7]} → ${cleAttendue})`,
          erreur: null,
        };
      }
      return { valide: true, code: digits, cleAutoCalculee: null, erreur: null };
    }
    return {
      valide: false,
      code: digits,
      cleAutoCalculee: null,
      erreur: 'Un code EAN-8 doit contenir 7 ou 8 chiffres.',
    };
  }

  if (format === 'ITF14') {
    const digits = propre.replace(/[\s-]+/g, '');
    if (!/^\d+$/.test(digits)) {
      return { valide: false, code: digits, cleAutoCalculee: null, erreur: 'ITF-14 accepte uniquement des chiffres.' };
    }
    if (digits.length === 13) {
      const cle = calculerCleModulo10(digits);
      return {
        valide: true,
        code: `${digits}${cle}`,
        cleAutoCalculee: `Clé de contrôle GS1 calculée automatiquement : ${cle}`,
        erreur: null,
      };
    }
    if (digits.length === 14) {
      const base = digits.slice(0, 13);
      const cleAttendue = calculerCleModulo10(base);
      if (digits[13] !== cleAttendue) {
        return {
          valide: true,
          code: `${base}${cleAttendue}`,
          cleAutoCalculee: `Clé de contrôle corrigée automatiquement (${digits[13]} → ${cleAttendue})`,
          erreur: null,
        };
      }
      return { valide: true, code: digits, cleAutoCalculee: null, erreur: null };
    }
    return {
      valide: false,
      code: digits,
      cleAutoCalculee: null,
      erreur: 'Un code ITF-14 doit contenir 13 ou 14 chiffres.',
    };
  }

  if (format === 'CODE39') {
    const upper = propre.toUpperCase();
    if (!/^[0-9A-Z\-.\s$/+%]+$/.test(upper)) {
      return {
        valide: false,
        code: upper,
        cleAutoCalculee: null,
        erreur: 'CODE 39 accepte uniquement A-Z, 0-9 et - . $ / + % espace.',
      };
    }
    return { valide: true, code: upper, cleAutoCalculee: null, erreur: null };
  }

  // CODE128
  if (!/^[\x20-\x7E]+$/.test(propre)) {
    return {
      valide: false,
      code: propre,
      cleAutoCalculee: null,
      erreur: 'CODE 128 accepte uniquement les caractères ASCII standards.',
    };
  }
  return { valide: true, code: propre, cleAutoCalculee: null, erreur: null };
}

export function mapperFormatStudioVersType(format: FormatStudioCodeBarre): TypeCodeBarre {
  if (format === 'EAN13') return 'EAN13';
  if (format === 'UPC') return 'UPC_A';
  return 'CODE128';
}

export function OngletStudioCodeBarres({
  nomProduit,
  prixVente,
  codeBarresActuel,
  baseCurrency,
  onAppliquerCode,
}: {
  nomProduit: string;
  prixVente: string;
  codeBarresActuel: string;
  baseCurrency: CodeDevise;
  onAppliquerCode: (payload: {
    code: string;
    format: FormatStudioCodeBarre;
    typeBackend: TypeCodeBarre;
    titreEtiquette: string;
  }) => void;
}) {
  const [format, setFormat] = useState<FormatStudioCodeBarre>('EAN13');
  const [valeur, setValeur] = useState<string>(
    () => codeBarresActuel.trim() || genererCodeValidePourFormat('EAN13')
  );
  const [titreEtiquette, setTitreEtiquette] = useState(nomProduit);
  const [prixLocal, setPrixLocal] = useState(prixVente);
  const [hauteurBarres, setHauteurBarres] = useState(64);
  const [largeurBarres, setLargeurBarres] = useState(2);
  const [afficherChiffres, setAfficherChiffres] = useState(true);
  const [afficherNomPrix, setAfficherNomPrix] = useState(true);
  const [nbEtiquettes, setNbEtiquettes] = useState(4);
  const [erreurRendu, setErreurRendu] = useState<string | null>(null);
  const [appliqueConfirme, setAppliqueConfirme] = useState(false);

  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    setTitreEtiquette(nomProduit);
  }, [nomProduit]);

  useEffect(() => {
    setPrixLocal(prixVente);
  }, [prixVente]);

  const configFormat = useMemo(
    () => FORMATS_STUDIO.find((f) => f.id === format) || FORMATS_STUDIO[0],
    [format]
  );

  const resultatPrep = useMemo(
    () => preparerValeurStudio(valeur, format),
    [valeur, format]
  );

  const prixFormate = useMemo(() => {
    const n = Number(String(prixLocal).replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) return '';
    return formaterMontant(versCentimes(n, baseCurrency), baseCurrency);
  }, [prixLocal, baseCurrency]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    while (svgEl.firstChild) {
      svgEl.removeChild(svgEl.firstChild);
    }
    if (!resultatPrep.valide || !resultatPrep.code) {
      setErreurRendu(null);
      return;
    }
    try {
      JsBarcode(svgEl, resultatPrep.code, {
        format: configFormat.jsBarcodeFormat,
        height: hauteurBarres,
        width: largeurBarres,
        displayValue: afficherChiffres,
        font: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: 13,
        margin: 10,
        background: '#ffffff',
        lineColor: '#0f172a',
      });
      setErreurRendu(null);
    } catch {
      setErreurRendu(
        `La valeur « ${resultatPrep.code} » n'est pas compatible avec le format ${configFormat.label}.`
      );
    }
  }, [
    resultatPrep.valide,
    resultatPrep.code,
    configFormat.jsBarcodeFormat,
    configFormat.label,
    hauteurBarres,
    largeurBarres,
    afficherChiffres,
  ]);

  const changerFormat = (nouveau: FormatStudioCodeBarre) => {
    setFormat(nouveau);
    setAppliqueConfirme(false);
    const verifActuel = preparerValeurStudio(valeur, nouveau);
    if (!verifActuel.valide) {
      setValeur(genererCodeValidePourFormat(nouveau));
    }
  };

  const handleGenerer = () => {
    setValeur(genererCodeValidePourFormat(format));
    setAppliqueConfirme(false);
  };

  const handleAppliquer = () => {
    if (!resultatPrep.valide || !resultatPrep.code || erreurRendu) return;
    onAppliquerCode({
      code: resultatPrep.code,
      format,
      typeBackend: mapperFormatStudioVersType(format),
      titreEtiquette: titreEtiquette.trim(),
    });
    setAppliqueConfirme(true);
    window.setTimeout(() => setAppliqueConfirme(false), 3000);
  };

  const serialiserSvg = (): string | null => {
    const svgEl = svgRef.current;
    if (!svgEl || !resultatPrep.valide || erreurRendu) return null;
    const serializer = new XMLSerializer();
    return serializer.serializeToString(svgEl);
  };

  const handleTelechargerSvg = () => {
    const svgStr = serialiserSvg();
    if (!svgStr) return;
    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `code-barres-${resultatPrep.code}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleTelechargerPng = () => {
    const svgStr = serialiserSvg();
    if (!svgStr) return;
    const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const padding = 24;
      const headerHeight = afficherNomPrix && (titreEtiquette.trim() || prixFormate) ? 44 : 0;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(360, img.width * 2 + padding * 2);
      canvas.height = img.height * 2 + padding * 2 + headerHeight;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        let topOffset = padding;
        if (headerHeight > 0) {
          ctx.fillStyle = '#0f172a';
          ctx.textAlign = 'center';
          if (titreEtiquette.trim()) {
            ctx.font = '600 20px system-ui, -apple-system, sans-serif';
            ctx.fillText(titreEtiquette.trim().slice(0, 40), canvas.width / 2, topOffset + 18);
          }
          if (prixFormate) {
            ctx.font = '700 18px ui-monospace, SFMono-Regular, monospace';
            ctx.fillStyle = '#047857';
            ctx.fillText(prixFormate, canvas.width / 2, topOffset + 40);
          }
          topOffset += headerHeight + 6;
        }
        const x = (canvas.width - img.width * 2) / 2;
        ctx.drawImage(img, x, topOffset, img.width * 2, img.height * 2);
        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `code-barres-${resultatPrep.code}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const handleImprimerPlanche = () => {
    const svgEl = svgRef.current;
    if (!svgEl || !resultatPrep.valide || erreurRendu) return;
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.className = 'fixed -left-[9999px] top-0 w-0 h-0 border-0';
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      iframe.remove();
      return;
    }

    const style = doc.createElement('style');
    style.textContent = `
      @page { size: auto; margin: 10mm; }
      body { font-family: system-ui, -apple-system, sans-serif; margin: 0; color: #0f172a; }
      .grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
      .card { border: 1px dashed #94a3b8; border-radius: 8px; padding: 10px 8px; text-align: center; break-inside: avoid; }
      .title { font-size: 11px; font-weight: 600; margin-bottom: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .price { font-size: 11px; font-weight: 700; font-family: ui-monospace, monospace; margin-bottom: 4px; color: #047857; }
      svg { max-width: 100%; height: auto; display: block; margin: 0 auto; }
    `;
    doc.head.appendChild(style);

    const grid = doc.createElement('div');
    grid.className = 'grid';

    const count = Math.max(1, Math.min(12, nbEtiquettes));
    for (let i = 0; i < count; i += 1) {
      const card = doc.createElement('div');
      card.className = 'card';
      if (afficherNomPrix && titreEtiquette.trim()) {
        const titleEl = doc.createElement('div');
        titleEl.className = 'title';
        titleEl.textContent = titreEtiquette.trim();
        card.appendChild(titleEl);
      }
      if (afficherNomPrix && prixFormate) {
        const priceEl = doc.createElement('div');
        priceEl.className = 'price';
        priceEl.textContent = prixFormate;
        card.appendChild(priceEl);
      }
      const clonedSvg = doc.importNode(svgEl, true);
      card.appendChild(clonedSvg);
      grid.appendChild(card);
    }

    doc.body.appendChild(grid);

    const win = iframe.contentWindow;
    window.setTimeout(() => {
      try {
        win?.focus();
        win?.print();
      } finally {
        window.setTimeout(() => iframe.remove(), 1200);
      }
    }, 120);
  };

  const erreurAffichee = resultatPrep.erreur || erreurRendu;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Colonne gauche : contrôles */}
      <div className="lg:col-span-6 space-y-4">
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
            Format du code-barres
          </span>
          <div className="grid grid-cols-3 gap-1.5">
            {FORMATS_STUDIO.map((fmt) => {
              const actif = fmt.id === format;
              return (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => changerFormat(fmt.id)}
                  className={`px-2.5 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    actif
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300'
                  }`}
                >
                  {fmt.label}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {configFormat.regle}
          </p>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="studio-code-barres-val"
            className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
          >
            Valeur du code-barres
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="studio-code-barres-val"
              type="text"
              value={valeur}
              onChange={(e) => {
                setValeur(e.target.value);
                setAppliqueConfirme(false);
              }}
              placeholder={configFormat.exemple}
              className="flex-1 min-w-0 px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
            <button
              type="button"
              onClick={handleGenerer}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              <span>Générer un code valide</span>
            </button>
          </div>
          {resultatPrep.cleAutoCalculee && !erreurRendu && (
            <p className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span className="font-mono tabular-nums">{resultatPrep.cleAutoCalculee}</span>
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <label
              htmlFor="studio-etiquette-titre"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
            >
              Titre sur l&apos;étiquette
            </label>
            <input
              id="studio-etiquette-titre"
              type="text"
              maxLength={80}
              value={titreEtiquette}
              onChange={(e) => setTitreEtiquette(e.target.value)}
              placeholder="Nom du produit"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label
              htmlFor="studio-etiquette-prix"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
            >
              Prix ({baseCurrency})
            </label>
            <input
              id="studio-etiquette-prix"
              type="text"
              inputMode="decimal"
              value={prixLocal}
              onChange={(e) => setPrixLocal(e.target.value)}
              placeholder="0"
              className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 p-3.5">
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                Hauteur des barres
              </span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {hauteurBarres} px
              </span>
            </div>
            <input
              type="range"
              min={36}
              max={110}
              step={2}
              value={hauteurBarres}
              onChange={(e) => setHauteurBarres(Number(e.target.value))}
              className="w-full accent-emerald-600"
            />
          </div>
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                Épaisseur
              </span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {largeurBarres.toFixed(1)}×
              </span>
            </div>
            <input
              type="range"
              min={1.2}
              max={3.0}
              step={0.1}
              value={largeurBarres}
              onChange={(e) => setLargeurBarres(Number(e.target.value))}
              className="w-full accent-emerald-600"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={afficherChiffres}
                onChange={(e) => setAfficherChiffres(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span>Afficher les chiffres sous les barres</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={afficherNomPrix}
                onChange={(e) => setAfficherNomPrix(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span>Afficher nom &amp; prix</span>
            </label>
          </div>
          <div>
            <label
              htmlFor="studio-nb-etiquettes"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
            >
              Étiquettes / planche
            </label>
            <input
              id="studio-nb-etiquettes"
              type="number"
              min={1}
              max={12}
              value={nbEtiquettes}
              onChange={(e) =>
                setNbEtiquettes(Math.max(1, Math.min(12, Number(e.target.value) || 1)))
              }
              className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      </div>

      {/* Colonne droite : aperçu & exports */}
      <div className="lg:col-span-6 space-y-4">
        <div className="rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-600 bg-white p-5 flex flex-col items-center justify-center min-h-[240px] text-center">
          {afficherNomPrix && (titreEtiquette.trim() || prixFormate) && !erreurAffichee && (
            <div className="mb-2 max-w-full">
              {titreEtiquette.trim() && (
                <p className="text-sm font-semibold text-slate-900 truncate max-w-[280px]">
                  {titreEtiquette.trim()}
                </p>
              )}
              {prixFormate && (
                <p className="text-sm font-bold font-mono tabular-nums text-emerald-700">
                  {prixFormate}
                </p>
              )}
            </div>
          )}

          <svg
            ref={svgRef}
            className={erreurAffichee ? 'hidden' : 'max-w-full h-auto'}
            aria-label={`Aperçu du code-barres ${resultatPrep.code}`}
          />

          {erreurAffichee && (
            <div className="flex flex-col items-center gap-2 text-rose-700 px-3">
              <AlertTriangle className="w-6 h-6" />
              <p className="text-xs font-medium">{erreurAffichee}</p>
            </div>
          )}

          {!erreurAffichee && (
            <p className="mt-2 text-[11px] text-slate-500 font-mono tabular-nums">
              {configFormat.label} · {resultatPrep.code}
            </p>
          )}
        </div>

        <button
          type="button"
          disabled={Boolean(erreurAffichee) || !resultatPrep.valide}
          onClick={handleAppliquer}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
        >
          {appliqueConfirme ? (
            <>
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Code appliqué à la fiche produit</span>
            </>
          ) : (
            <>
              <Wand2 className="w-4 h-4 shrink-0" />
              <span>Appliquer ce code au produit</span>
            </>
          )}
        </button>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            disabled={Boolean(erreurAffichee) || !resultatPrep.valide}
            onClick={handleTelechargerSvg}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>Télécharger SVG</span>
          </button>
          <button
            type="button"
            disabled={Boolean(erreurAffichee) || !resultatPrep.valide}
            onClick={handleTelechargerPng}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>Télécharger PNG</span>
          </button>
        </div>

        <button
          type="button"
          disabled={Boolean(erreurAffichee) || !resultatPrep.valide}
          onClick={handleImprimerPlanche}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5 shrink-0" />
          <span className="font-mono tabular-nums">
            Imprimer la planche ({nbEtiquettes} étiquette{nbEtiquettes > 1 ? 's' : ''})
          </span>
        </button>
      </div>
    </div>
  );
}
