import React from 'react';
import type { ResultatAnalytiquePos } from '../../moteur/rapportsOperationnels';
import type { CodeDevise } from '../../types/comptabilite';
import { utiliserTraduction } from '../../traductions';
import { formaterDateFr, formaterMontant } from '../../utilitaires/monnaie';
import { BadgeStatut, Carte, CarteStatistique } from '../interface/ComposantsCommuns';

interface PropsSectionAnalytiquePos {
  resultat: ResultatAnalytiquePos;
  baseCurrency: CodeDevise;
  startDate: string;
  endDate: string;
}

export function SectionAnalytiquePosRapports({
  resultat,
  baseCurrency,
  startDate,
  endDate,
}: PropsSectionAnalytiquePos) {
  const { dict, t } = utiliserTraduction();
  const rp = dict.rapports;
  const { kpis, byCashier, byPaymentMethod, zSessions } = resultat;

  const periodeTexte = t('rapports.duAu', '', {
    debut: formaterDateFr(startDate),
    fin: formaterDateFr(endDate),
  });
  const sousTitre = t('rapports.posAnalytiqueSousTitre', '', { periode: periodeTexte });

  const aucuneDonnee =
    kpis.ticketsCount === 0 &&
    kpis.returnsCount === 0 &&
    kpis.voidsCount === 0 &&
    zSessions.length === 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <CarteStatistique
          label={rp.posCaNet}
          value={formaterMontant(kpis.netSalesCents, baseCurrency)}
          meta={t('rapports.posTicketsNet', '', {
            n: kpis.ticketsCount,
            panier: formaterMontant(kpis.averageBasketCents, baseCurrency),
          })}
          tone={kpis.netSalesCents >= 0 ? 'positive' : 'danger'}
        />
        <CarteStatistique
          label={rp.posRemisesPromos}
          value={formaterMontant(kpis.totalDiscountsCents, baseCurrency)}
          meta={t('rapports.posPromosMeta', '', {
            montant: formaterMontant(kpis.promoDiscountsCents, baseCurrency),
          })}
          tone="neutral"
        />
        <CarteStatistique
          label={rp.posRetoursAnnuls}
          value={formaterMontant(kpis.returnsCents, baseCurrency)}
          meta={t('rapports.posRetoursMeta', '', {
            retours: kpis.returnsCount,
            annuls: kpis.voidsCount,
          })}
          tone={kpis.returnsCount > 0 || kpis.voidsCount > 0 ? 'warning' : 'neutral'}
        />
        <CarteStatistique
          label={rp.posEcartZCumule}
          value={String(kpis.closedSessionsCount)}
          meta={t('rapports.posEcartZMeta', '', {
            ecart: `${kpis.cumulativeVarianceCents >= 0 ? '+' : ''}${formaterMontant(kpis.cumulativeVarianceCents, baseCurrency)}`,
          })}
          tone={kpis.cumulativeVarianceCents === 0 ? 'positive' : 'warning'}
        />
      </div>

      {aucuneDonnee ? (
        <Carte title={rp.tabAnalytiquePos} subtitle={sousTitre}>
          <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            {rp.aucuneDonneePos}
          </div>
        </Carte>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Carte title={rp.posParCaissier} subtitle={sousTitre}>
              {byCashier.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">{rp.aucuneDonneePos}</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 text-left">{rp.colCaissier}</th>
                        <th className="py-2 text-right">{rp.colTickets}</th>
                        <th className="py-2 text-right">{rp.colPanierMoyen}</th>
                        <th className="py-2 text-right">{rp.colRemises}</th>
                        <th className="py-2 text-right">{rp.posCaNet}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {byCashier.map((row) => (
                        <tr key={row.key}>
                          <td className="py-2.5 font-medium text-slate-900 dark:text-slate-100">
                            {row.cashierName}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums">
                            {row.ticketsCount}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums text-slate-500">
                            {formaterMontant(row.averageBasketCents, baseCurrency)}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums text-slate-500">
                            {formaterMontant(row.discountsCents, baseCurrency)}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                            {formaterMontant(row.netSalesCents, baseCurrency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Carte>

            <Carte title={rp.posParMode} subtitle={sousTitre}>
              {byPaymentMethod.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">{rp.aucuneDonneePos}</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 text-left">{rp.posParMode}</th>
                        <th className="py-2 text-right">{rp.colTickets}</th>
                        <th className="py-2 text-right">{rp.colTotalTtc}</th>
                        <th className="py-2 text-right">{rp.colPartPct}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {byPaymentMethod.map((row) => (
                        <tr key={row.method}>
                          <td className="py-2.5 font-medium text-slate-900 dark:text-slate-100">
                            {row.label}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums">{row.count}</td>
                          <td className="py-2.5 text-right font-mono tabular-nums font-semibold">
                            {formaterMontant(row.totalCents, baseCurrency)}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums text-slate-500">
                            {row.sharePct.toFixed(1)} %
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Carte>
          </div>

          <Carte title={rp.posHistoriqueZ} subtitle={periodeTexte}>
            {zSessions.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">{rp.aucuneSessionZ}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2 text-left">Date</th>
                      <th className="py-2 text-left">{rp.colCaissier}</th>
                      <th className="py-2 text-left">Statut</th>
                      <th className="py-2 text-right">{rp.colTickets}</th>
                      <th className="py-2 text-right">{rp.colFondOuverture}</th>
                      <th className="py-2 text-right">{rp.colAttendu}</th>
                      <th className="py-2 text-right">{rp.colCompteZ}</th>
                      <th className="py-2 text-right">{rp.colEcartZ}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {zSessions.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2.5 font-mono">
                          {formaterDateFr((s.openedAt || '').slice(0, 10))}
                        </td>
                        <td className="py-2.5 font-medium">{s.cashierName}</td>
                        <td className="py-2.5">
                          <BadgeStatut status={s.status === 'ouverte' ? 'ouvert' : 'ferme'} />
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums">
                          {s.ticketsCount}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums text-slate-500">
                          {formaterMontant(s.openingFloatCents, baseCurrency)}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums">
                          {s.expectedCashCents !== null && s.expectedCashCents !== undefined
                            ? formaterMontant(s.expectedCashCents, baseCurrency)
                            : '—'}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums font-medium">
                          {s.countedCashCents !== null && s.countedCashCents !== undefined
                            ? formaterMontant(s.countedCashCents, baseCurrency)
                            : '—'}
                        </td>
                        <td
                          className={`py-2.5 text-right font-mono tabular-nums font-bold ${
                            (s.varianceCents ?? 0) === 0
                              ? 'text-emerald-600'
                              : (s.varianceCents ?? 0) > 0
                                ? 'text-sky-600'
                                : 'text-red-600'
                          }`}
                        >
                          {s.status === 'fermee' && s.varianceCents !== null && s.varianceCents !== undefined
                            ? `${s.varianceCents >= 0 ? '+' : ''}${formaterMontant(s.varianceCents, baseCurrency)}`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Carte>
        </>
      )}
    </div>
  );
}
