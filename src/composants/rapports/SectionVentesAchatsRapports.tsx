import React, { useMemo } from 'react';
import { Search } from 'lucide-react';
import type {
  LigneRapportArticle,
  LigneRapportCategorie,
  LigneRapportTiers,
  ResultatRapportsOperationnels,
} from '../../moteur/rapportsOperationnels';
import type { CodeDevise } from '../../types/comptabilite';
import { utiliserTraduction } from '../../traductions';
import { formaterDateFr, formaterMontant } from '../../utilitaires/monnaie';
import { Carte, CarteStatistique } from '../interface/ComposantsCommuns';

export type FluxRapportOperationnel = 'ventes' | 'achats';
export type VueRapportOperationnel = 'article' | 'categorie' | 'tiers';

interface PropsSectionVentesAchats {
  resultat: ResultatRapportsOperationnels;
  flux: FluxRapportOperationnel;
  onChangeFlux: (flux: FluxRapportOperationnel) => void;
  vue: VueRapportOperationnel;
  onChangeVue: (vue: VueRapportOperationnel) => void;
  includePos: boolean;
  onChangeIncludePos: (val: boolean) => void;
  recherche: string;
  onChangeRecherche: (q: string) => void;
  baseCurrency: CodeDevise;
  startDate: string;
  endDate: string;
}

function formaterQuantite(q: number): string {
  return Number.isInteger(q) ? String(q) : q.toFixed(2);
}

export function SectionVentesAchatsRapports({
  resultat,
  flux,
  onChangeFlux,
  vue,
  onChangeVue,
  includePos,
  onChangeIncludePos,
  recherche,
  onChangeRecherche,
  baseCurrency,
  startDate,
  endDate,
}: PropsSectionVentesAchats) {
  const { dict, t } = utiliserTraduction();
  const rp = dict.rapports;

  const bloc = flux === 'ventes' ? resultat.sales : resultat.purchases;
  const q = recherche.trim().toLowerCase();

  const itemsFiltres = useMemo<LigneRapportArticle[]>(() => {
    if (!q) return bloc.byItem;
    return bloc.byItem.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q)
    );
  }, [bloc.byItem, q]);

  const categoriesFiltrees = useMemo<LigneRapportCategorie[]>(() => {
    if (!q) return bloc.byCategory;
    return bloc.byCategory.filter((r) => r.category.toLowerCase().includes(q));
  }, [bloc.byCategory, q]);

  const tiersFiltres = useMemo<LigneRapportTiers[]>(() => {
    if (!q) return bloc.byParty;
    return bloc.byParty.filter(
      (r) => r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q)
    );
  }, [bloc.byParty, q]);

  const ecartNetCents = resultat.sales.summary.subtotalCents - resultat.purchases.summary.subtotalCents;
  const periodeTexte = t('rapports.duAu', '', {
    debut: formaterDateFr(startDate),
    fin: formaterDateFr(endDate),
  });
  const sousTitre =
    flux === 'ventes'
      ? t('rapports.sousTitreVentesOp', '', { periode: periodeTexte })
      : t('rapports.sousTitreAchatsOp', '', { periode: periodeTexte });

  const totauxActifs = useMemo(() => {
    const lignes =
      vue === 'article' ? itemsFiltres : vue === 'categorie' ? categoriesFiltrees : tiersFiltres;
    return lignes.reduce(
      (acc, r) => ({
        quantity: acc.quantity + r.quantity,
        subtotalCents: acc.subtotalCents + r.subtotalCents,
        taxCents: acc.taxCents + r.taxCents,
        totalCents: acc.totalCents + r.totalCents,
        sharePercent: acc.sharePercent + r.sharePercent,
      }),
      { quantity: 0, subtotalCents: 0, taxCents: 0, totalCents: 0, sharePercent: 0 }
    );
  }, [vue, itemsFiltres, categoriesFiltrees, tiersFiltres]);
  const partTotaleAffichee = (q ? totauxActifs.sharePercent : 100).toFixed(1);
  const docsTotalAffiche = q ? '—' : String(bloc.summary.documentCount);

  const nombreLignesAffichees =
    vue === 'article'
      ? itemsFiltres.length
      : vue === 'categorie'
        ? categoriesFiltrees.length
        : tiersFiltres.length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <CarteStatistique
          label={rp.ventesNettesHt}
          value={formaterMontant(resultat.sales.summary.subtotalCents, baseCurrency)}
          meta={t('rapports.totalDocsVentesMeta', '', {
            factures: resultat.sales.summary.invoiceCount,
            pos: resultat.sales.summary.posCount,
            avoirs: resultat.sales.summary.creditNoteCount,
            ttc: formaterMontant(resultat.sales.summary.totalCents, baseCurrency),
          })}
          tone="positive"
          onClick={() => onChangeFlux('ventes')}
        />
        <CarteStatistique
          label={rp.achatsNetsHt}
          value={formaterMontant(resultat.purchases.summary.subtotalCents, baseCurrency)}
          meta={t('rapports.totalDocsAchatsMeta', '', {
            factures: resultat.purchases.summary.invoiceCount,
            depenses: resultat.purchases.summary.posCount,
            avoirs: resultat.purchases.summary.creditNoteCount,
            ttc: formaterMontant(resultat.purchases.summary.totalCents, baseCurrency),
          })}
          tone="neutral"
          onClick={() => onChangeFlux('achats')}
        />
        <CarteStatistique
          label={rp.ecartVentesAchats}
          value={formaterMontant(ecartNetCents, baseCurrency)}
          meta={t('rapports.ecartVentesAchatsMeta', '', {
            qteVentes: formaterQuantite(resultat.sales.summary.quantityTotal),
            qteAchats: formaterQuantite(resultat.purchases.summary.quantityTotal),
          })}
          tone={ecartNetCents >= 0 ? 'positive' : 'danger'}
        />
      </div>

      <Carte
        title={
          flux === 'ventes'
            ? `${rp.fluxVentes} — ${vue === 'article' ? rp.parArticle : vue === 'categorie' ? rp.parCategorie : rp.parClient}`
            : `${rp.fluxAchats} — ${vue === 'article' ? rp.parArticle : vue === 'categorie' ? rp.parCategorie : rp.parFournisseur}`
        }
        subtitle={sousTitre}
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => onChangeFlux('ventes')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    flux === 'ventes'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {rp.fluxVentes}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeFlux('achats')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    flux === 'achats'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {rp.fluxAchats}
                </button>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => onChangeVue('article')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    vue === 'article'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {rp.parArticle}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeVue('categorie')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    vue === 'categorie'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {rp.parCategorie}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeVue('tiers')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    vue === 'tiers'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {flux === 'ventes' ? rp.parClient : rp.parFournisseur}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {flux === 'ventes' && (
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={includePos}
                    onChange={(e) => onChangeIncludePos(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>{rp.inclurePos}</span>
                </label>
              )}
              <div className="relative min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={recherche}
                  onChange={(e) => onChangeRecherche(e.target.value)}
                  placeholder={rp.rechercherPlaceholder}
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>
          </div>

          {nombreLignesAffichees === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              {rp.aucuneDonneeOperationnelle}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    {vue === 'article' && (
                      <>
                        <th className="py-2 pr-3 text-left whitespace-nowrap">{rp.colSkuCode}</th>
                        <th className="py-2 pr-3 text-left whitespace-nowrap">{rp.colArticle}</th>
                        <th className="py-2 pr-3 text-left whitespace-nowrap">{rp.colCategorie}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colQte}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colPuMoyen}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colNbDocs}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colTotalHt}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colTaxes}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colTotalTtc}</th>
                        <th className="py-2 pl-2 text-right whitespace-nowrap">{rp.colPartPct}</th>
                      </>
                    )}
                    {vue === 'categorie' && (
                      <>
                        <th className="py-2 pr-3 text-left whitespace-nowrap">{rp.colCategorie}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colNbArticles}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colNbDocs}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colQte}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colTotalHt}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colTaxes}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colTotalTtc}</th>
                        <th className="py-2 pl-2 text-right whitespace-nowrap">{rp.colPartPct}</th>
                      </>
                    )}
                    {vue === 'tiers' && (
                      <>
                        <th className="py-2 pr-3 text-left whitespace-nowrap">{rp.colCode}</th>
                        <th className="py-2 pr-3 text-left whitespace-nowrap">
                          {flux === 'ventes' ? rp.colClient : rp.colFournisseur}
                        </th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colNbDocs}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colQte}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colTotalHt}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colTaxes}</th>
                        <th className="py-2 px-2 text-right whitespace-nowrap">{rp.colTotalTtc}</th>
                        <th className="py-2 pl-2 text-right whitespace-nowrap">{rp.colPartPct}</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {vue === 'article' &&
                    itemsFiltres.map((r) => (
                      <tr key={r.key} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 pr-3 font-mono text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          {r.sku}
                        </td>
                        <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100">
                          {r.name}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-400">
                          {r.category}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {formaterQuantite(r.quantity)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {formaterMontant(r.averageUnitPriceCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500">
                          {r.documentCount}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-medium">
                          {formaterMontant(r.subtotalCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500">
                          {formaterMontant(r.taxCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {formaterMontant(r.totalCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono tabular-nums text-slate-500">
                          {r.sharePercent.toFixed(1)} %
                        </td>
                      </tr>
                    ))}

                  {vue === 'categorie' &&
                    categoriesFiltrees.map((r) => (
                      <tr key={r.key} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100">
                          {r.category}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {r.itemCount}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500">
                          {r.documentCount}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {formaterQuantite(r.quantity)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-medium">
                          {formaterMontant(r.subtotalCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500">
                          {formaterMontant(r.taxCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {formaterMontant(r.totalCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono tabular-nums text-slate-500">
                          {r.sharePercent.toFixed(1)} %
                        </td>
                      </tr>
                    ))}

                  {vue === 'tiers' &&
                    tiersFiltres.map((r) => (
                      <tr key={r.key} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 pr-3 font-mono text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          {r.code}
                        </td>
                        <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100">
                          {r.name}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500">
                          {r.documentCount}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {formaterQuantite(r.quantity)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-medium">
                          {formaterMontant(r.subtotalCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500">
                          {formaterMontant(r.taxCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {formaterMontant(r.totalCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono tabular-nums text-slate-500">
                          {r.sharePercent.toFixed(1)} %
                        </td>
                      </tr>
                    ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-bold">
                    {vue === 'article' && (
                      <>
                        <td className="py-2.5 pr-3" colSpan={3}>
                          {rp.colTotalLigne}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {formaterQuantite(totauxActifs.quantity)}
                        </td>
                        <td className="py-2.5 px-2 text-right text-slate-400">—</td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500">
                          {docsTotalAffiche}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {formaterMontant(totauxActifs.subtotalCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {formaterMontant(totauxActifs.taxCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formaterMontant(totauxActifs.totalCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono tabular-nums">{partTotaleAffichee} %</td>
                      </>
                    )}
                    {vue === 'categorie' && (
                      <>
                        <td className="py-2.5 pr-3" colSpan={2}>
                          {rp.colTotalLigne}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500">
                          {docsTotalAffiche}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {formaterQuantite(totauxActifs.quantity)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {formaterMontant(totauxActifs.subtotalCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {formaterMontant(totauxActifs.taxCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formaterMontant(totauxActifs.totalCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono tabular-nums">{partTotaleAffichee} %</td>
                      </>
                    )}
                    {vue === 'tiers' && (
                      <>
                        <td className="py-2.5 pr-3" colSpan={2}>
                          {rp.colTotalLigne}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500">
                          {docsTotalAffiche}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {formaterQuantite(totauxActifs.quantity)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {formaterMontant(totauxActifs.subtotalCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {formaterMontant(totauxActifs.taxCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formaterMontant(totauxActifs.totalCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono tabular-nums">{partTotaleAffichee} %</td>
                      </>
                    )}
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      </Carte>
    </div>
  );
}
