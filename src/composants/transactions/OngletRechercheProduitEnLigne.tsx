import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Barcode,
  CheckCircle2,
  Loader2,
  Package,
  Search,
  Sparkles,
} from 'lucide-react';
import type { CodeDevise, Produit, TypeCodeBarre } from '../../types/comptabilite';
import { produitPossedeCodeBarre } from '../../utilitaires/codesBarres';
import { formaterMontant, versCentimes } from '../../utilitaires/monnaie';
import { nettoyerUrlImageProduit } from '../../utilitaires/posEnterprise';

export type FormatCodeBarreEnLigne = 'EAN13' | 'UPC_A' | 'EAN8' | 'ITF14' | 'CODE128';

export interface ResultatProduitEnLigne {
  id: string;
  source: 'Open Food Facts' | 'DummyJSON';
  name: string;
  brand?: string;
  category?: string;
  imageUrl?: string;
  barcode?: string;
  barcodeFormat?: FormatCodeBarreEnLigne;
  priceUsd?: number;
}

const SUGGESTIONS_NOM = ['laptop', 'phone', 'coca', 'chocolate', 'coffee', 'watch'] as const;
const EXEMPLES_CODES_BARRES = ['3017620422003', '5449000000996'] as const;

export function normaliserNomComparaisonProduit(valeur: string): string {
  return String(valeur || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function mapperFormatEnLigneVersType(
  format?: FormatCodeBarreEnLigne
): TypeCodeBarre | '' {
  if (!format) return '';
  if (format === 'EAN13') return 'EAN13';
  if (format === 'UPC_A') return 'UPC_A';
  return 'CODE128';
}

export function OngletRechercheProduitEnLigne({
  produitsExistants,
  produitExcluId,
  baseCurrency,
  tauxUsdVersBase,
  onUtiliserFiche,
  onChargerExistant,
}: {
  produitsExistants: Produit[];
  produitExcluId?: string;
  baseCurrency: CodeDevise;
  tauxUsdVersBase: number;
  onUtiliserFiche: (item: ResultatProduitEnLigne, prixBaseEstime?: number) => void;
  onChargerExistant: (produit: Produit) => void;
}) {
  const [requeteNom, setRequeteNom] = useState('');
  const [codeRecherche, setCodeRecherche] = useState('');
  const [chargementNom, setChargementNom] = useState(false);
  const [chargementCode, setChargementCode] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [avertissements, setAvertissements] = useState<string[]>([]);
  const [resultats, setResultats] = useState<ResultatProduitEnLigne[]>([]);
  const [rechercheLancee, setRechercheLancee] = useState(false);
  const [imagesEnErreur, setImagesEnErreur] = useState<Record<string, boolean>>({});

  const convertirPrixUsd = (priceUsd?: number): number | undefined => {
    if (!priceUsd || !Number.isFinite(priceUsd) || priceUsd <= 0) return undefined;
    if (baseCurrency === 'USD') return Math.round(priceUsd * 100) / 100;
    const tauxValide = Number.isFinite(tauxUsdVersBase) && tauxUsdVersBase > 0 ? tauxUsdVersBase : 133;
    const brut = priceUsd * tauxValide;
    return baseCurrency === 'HTG' ? Math.round(brut) : Math.round(brut * 100) / 100;
  };

  const trouverDoublonCatalogue = useMemo(() => {
    return (item: ResultatProduitEnLigne): Produit | null => {
      const code = (item.barcode || '').trim();
      const nomNorm = normaliserNomComparaisonProduit(item.name);
      for (const p of produitsExistants) {
        if (produitExcluId && p.id === produitExcluId) continue;
        if (code && produitPossedeCodeBarre(p, code)) return p;
        if (nomNorm && normaliserNomComparaisonProduit(p.name) === nomNorm) return p;
      }
      return null;
    };
  }, [produitsExistants, produitExcluId]);

  const lancerRechercheNom = async (termeOverride?: string) => {
    const q = (termeOverride ?? requeteNom).trim();
    if (q.length < 2) {
      setErreur('Saisissez au moins 2 caractères pour lancer une recherche.');
      return;
    }
    if (termeOverride !== undefined) {
      setRequeteNom(q);
    }
    setChargementNom(true);
    setErreur(null);
    setAvertissements([]);
    setRechercheLancee(true);
    try {
      const resp = await fetch(`/api/products/search?q=${encodeURIComponent(q)}`, {
        headers: { Accept: 'application/json' },
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        results?: ResultatProduitEnLigne[];
        warnings?: string[];
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setResultats([]);
        setErreur(data.error || 'La recherche en ligne a échoué. Veuillez réessayer.');
        return;
      }
      setResultats(Array.isArray(data.results) ? data.results : []);
      setAvertissements(Array.isArray(data.warnings) ? data.warnings : []);
      setImagesEnErreur({});
    } catch {
      setResultats([]);
      setErreur('Impossible de joindre le service de recherche en ligne.');
    } finally {
      setChargementNom(false);
    }
  };

  const lancerLookupCodeBarre = async (codeOverride?: string) => {
    const code = (codeOverride ?? codeRecherche).replace(/[\s-]+/g, '').trim();
    if (!/^\d{8,14}$/.test(code)) {
      setErreur('Le code-barres fabricant doit contenir entre 8 et 14 chiffres.');
      return;
    }
    if (codeOverride !== undefined) {
      setCodeRecherche(code);
    }
    setChargementCode(true);
    setErreur(null);
    setAvertissements([]);
    setRechercheLancee(true);
    try {
      const resp = await fetch(`/api/products/barcode/${encodeURIComponent(code)}`, {
        headers: { Accept: 'application/json' },
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        product?: ResultatProduitEnLigne;
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.product) {
        setResultats([]);
        setErreur(data.error || `Aucun produit trouvé pour le code-barres ${code}.`);
        return;
      }
      setResultats([data.product]);
      setImagesEnErreur({});
    } catch {
      setResultats([]);
      setErreur('Impossible de joindre la base de codes-barres pour le moment.');
    } finally {
      setChargementCode(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Recherche par nom */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Rechercher un produit par nom (Open Food Facts + DummyJSON)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Pré-remplissez la fiche produit en un clic avec photo, marque et code-barres vérifié.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={requeteNom}
                onChange={(e) => setRequeteNom(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void lancerRechercheNom();
                  }
                }}
                placeholder="Ex. Coca-Cola, laptop, chocolate..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
            </div>
            <button
              type="button"
              disabled={chargementNom || chargementCode}
              onClick={() => void lancerRechercheNom()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {chargementNom ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Search className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Rechercher</span>
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
              Suggestions :
            </span>
            {SUGGESTIONS_NOM.map((mot) => (
              <button
                key={mot}
                type="button"
                disabled={chargementNom || chargementCode}
                onClick={() => void lancerRechercheNom(mot)}
                className="px-2.5 py-1 text-[11px] font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors cursor-pointer"
              >
                {mot}
              </button>
            ))}
          </div>
        </div>

        {/* Recherche par code-barres fabricant */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Identifier un code-barres fabricant
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Saisissez un code EAN / UPC de 8 à 14 chiffres.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 min-w-0">
              <Barcode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                inputMode="numeric"
                maxLength={14}
                value={codeRecherche}
                onChange={(e) => setCodeRecherche(e.target.value.replace(/[^\d]/g, '').slice(0, 14))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void lancerLookupCodeBarre();
                  }
                }}
                placeholder="3017620422003"
                className="w-full pl-9 pr-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
            </div>
            <button
              type="button"
              disabled={chargementNom || chargementCode}
              onClick={() => void lancerLookupCodeBarre()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {chargementCode ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Identifier</span>
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
              Exemples :
            </span>
            {EXEMPLES_CODES_BARRES.map((ex) => (
              <button
                key={ex}
                type="button"
                disabled={chargementNom || chargementCode}
                onClick={() => void lancerLookupCodeBarre(ex)}
                className="px-2.5 py-1 text-[11px] font-mono tabular-nums font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors cursor-pointer"
              >
                {ex}
              </button>
            ))}
          </div>
        </div>
      </div>

      {erreur && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{erreur}</span>
        </div>
      )}

      {avertissements.length > 0 && !erreur && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{avertissements.join(' ')}</span>
        </div>
      )}

      {chargementNom || chargementCode ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 py-12 text-sm text-slate-500 dark:text-slate-400">
          <Loader2 className="w-5 h-5 animate-spin text-emerald-600" />
          <span>Recherche en cours dans les catalogues en ligne...</span>
        </div>
      ) : resultats.length > 0 ? (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>
              <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {resultats.length}
              </strong>{' '}
              fiche{resultats.length > 1 ? 's' : ''} trouvée{resultats.length > 1 ? 's' : ''}
            </span>
            <span className="font-mono tabular-nums text-[11px]">
              1 USD ≈ {baseCurrency === 'USD' ? '1.00 USD' : `${Number(tauxUsdVersBase || 133).toFixed(2)} ${baseCurrency}`}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {resultats.map((item) => {
              const existant = trouverDoublonCatalogue(item);
              const imgPropre = nettoyerUrlImageProduit(item.imageUrl);
              const afficherImg = Boolean(imgPropre && !imagesEnErreur[item.id]);
              const prixBaseEstime = convertirPrixUsd(item.priceUsd);
              const prixAffiche =
                prixBaseEstime !== undefined
                  ? formaterMontant(versCentimes(prixBaseEstime, baseCurrency), baseCurrency)
                  : null;
              const metaParts = [item.source, item.brand, item.category].filter(Boolean);

              return (
                <article
                  key={item.id}
                  className="flex flex-col rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 overflow-hidden shadow-xs hover:border-emerald-300 dark:hover:border-emerald-700 transition-colors"
                >
                  <div className="relative aspect-[4/3] bg-slate-100 dark:bg-slate-900 flex items-center justify-center overflow-hidden">
                    {afficherImg ? (
                      <img
                        src={imgPropre}
                        alt={item.name}
                        loading="lazy"
                        onError={() =>
                          setImagesEnErreur((prev) => ({ ...prev, [item.id]: true }))
                        }
                        className="w-full h-full object-contain p-2 bg-white"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-1 text-slate-400">
                        <Package className="w-8 h-8" />
                        <span className="text-[11px]">Sans image</span>
                      </div>
                    )}
                    {existant && (
                      <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 shadow-xs">
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        <span className="font-mono tabular-nums">
                          Déjà importé (stock : {existant.stockQty ?? 0})
                        </span>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col flex-1 p-3.5 gap-2">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                      {metaParts.join(' · ')}
                    </p>
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 line-clamp-2 min-h-[2.5rem]">
                      {item.name}
                    </h4>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 mt-auto text-xs border-t border-slate-100 dark:border-slate-800">
                      <span className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                        {item.barcode ? (
                          <>
                            {item.barcode}
                            {item.barcodeFormat ? ` · ${item.barcodeFormat}` : ''}
                          </>
                        ) : (
                          'Sans code-barres'
                        )}
                      </span>
                      <span
                        className={
                          prixAffiche
                            ? 'font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100'
                            : 'text-[11px] text-slate-500 dark:text-slate-400 italic'
                        }
                      >
                        {prixAffiche || 'Prix à définir'}
                      </span>
                    </div>

                    {existant ? (
                      <button
                        type="button"
                        onClick={() => onChargerExistant(existant)}
                        className="mt-1 inline-flex items-center justify-center gap-1.5 w-full px-3 py-2 text-xs font-semibold rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Déjà importé</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onUtiliserFiche(item, prixBaseEstime)}
                        className="mt-1 inline-flex items-center justify-center gap-1.5 w-full px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        <span>Utiliser cette fiche</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 py-10 px-4 text-center">
          <Search className="w-7 h-7 text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            {rechercheLancee
              ? 'Aucun produit correspondant trouvé.'
              : 'Lancez une recherche par nom ou par code-barres fabricant.'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
            Les doublons déjà présents dans votre catalogue sont automatiquement signalés pour éviter les fiches en double.
          </p>
        </div>
      )}
    </div>
  );
}
