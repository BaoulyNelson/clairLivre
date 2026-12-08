import React, { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { FileDown, Printer } from 'lucide-react';
import type { SourceCodeBarre, TypeCodeBarre } from '../../types/comptabilite';
import {
  detecterFormatJsBarcode,
  imprimerEtiquettesCodeBarre,
  libelleSourceCodeBarre,
  libelleTypeCodeBarre,
  normaliserCodeBarreStrict,
  telechargerPdfEtiquettesCodeBarre,
} from '../../utilitaires/codesBarres';

interface ApercuCodeBarreProps {
  code: string;
  type?: TypeCodeBarre | null;
  source?: SourceCodeBarre | null;
  nomProduit: string;
  sku?: string;
  prixFormate: string;
  nomEntreprise?: string;
  afficherImpression?: boolean;
  compact?: boolean;
}

export function ApercuCodeBarre({
  code,
  type,
  source,
  nomProduit,
  sku,
  prixFormate,
  nomEntreprise,
  afficherImpression = true,
  compact = false,
}: ApercuCodeBarreProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [erreurRendu, setErreurRendu] = useState(false);
  const [panneauImpression, setPanneauImpression] = useState(!compact);
  const [quantite, setQuantite] = useState('1');

  const codePropre = normaliserCodeBarreStrict(code, type);
  const formatSvg = detecterFormatJsBarcode(codePropre, type);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !codePropre) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    try {
      JsBarcode(svg, codePropre, {
        format: formatSvg,
        width: compact ? 1.45 : 1.8,
        height: compact ? 38 : 50,
        displayValue: true,
        fontSize: compact ? 11 : 13,
        margin: 4,
        background: '#ffffff',
        lineColor: '#0f172a',
      });
      setErreurRendu(false);
    } catch {
      try {
        JsBarcode(svg, codePropre, {
          format: 'CODE128',
          width: compact ? 1.35 : 1.65,
          height: compact ? 38 : 50,
          displayValue: true,
          fontSize: compact ? 11 : 13,
          margin: 4,
          background: '#ffffff',
          lineColor: '#0f172a',
        });
        setErreurRendu(false);
      } catch {
        setErreurRendu(true);
      }
    }
  }, [codePropre, formatSvg, compact]);

  if (!codePropre) return null;

  const qteNumerique = Math.max(1, Math.min(100, Math.round(Number(quantite) || 1)));

  const lancerImpression = () => {
    imprimerEtiquettesCodeBarre({
      code: codePropre,
      type,
      nomProduit: nomProduit.trim() || 'Produit',
      sku,
      prixFormate,
      nomEntreprise,
      quantite: qteNumerique,
    });
  };

  const lancerPdf = () => {
    telechargerPdfEtiquettesCodeBarre({
      code: codePropre,
      type,
      nomProduit: nomProduit.trim() || 'Produit',
      sku,
      prixFormate,
      nomEntreprise,
      quantite: qteNumerique,
    });
  };

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px]">
          <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold">
            {libelleTypeCodeBarre(type)}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded font-semibold ${
              source === 'GENERE'
                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                : 'bg-sky-100 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800'
            }`}
          >
            {libelleSourceCodeBarre(source)}
          </span>
          {source === 'GENERE' && (
            <span className="text-slate-500 dark:text-slate-400">Préfixe interne 20</span>
          )}
        </div>
        {afficherImpression && compact && (
          <button
            type="button"
            onClick={() => setPanneauImpression((o) => !o)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Imprimer l&apos;étiquette
          </button>
        )}
      </div>

      <div className="rounded-md bg-white border border-slate-200 p-2 flex flex-col items-center justify-center overflow-x-auto">
        {!compact && (
          <div className="text-[11px] font-semibold text-slate-800 truncate max-w-full mb-0.5">
            {nomProduit.trim() || 'Aperçu étiquette'}
          </div>
        )}
        {erreurRendu ? (
          <div className="text-xs font-mono text-slate-600 py-3">{codePropre}</div>
        ) : (
          <svg
            ref={svgRef}
            role="img"
            aria-label={`Code-barres ${codePropre}`}
            className="max-w-full h-auto"
          />
        )}
        {!compact && (
          <div className="w-full flex items-center justify-between text-[11px] text-slate-600 px-1 mt-0.5">
            <span className="font-mono">{sku || ''}</span>
            <span className="font-mono font-bold text-slate-900">{prixFormate}</span>
          </div>
        )}
      </div>

      {afficherImpression && panneauImpression && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/80 dark:border-slate-800">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <span>Quantité :</span>
            <input
              type="number"
              min={1}
              max={100}
              value={quantite}
              onChange={(e) => setQuantite(e.target.value)}
              aria-label="Nombre d'étiquettes à imprimer"
              className="w-16 px-2 py-1 text-xs font-mono tabular-nums rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </label>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={lancerImpression}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimer ({qteNumerique})
            </button>
            <button
              type="button"
              onClick={lancerPdf}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              PDF A4
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
