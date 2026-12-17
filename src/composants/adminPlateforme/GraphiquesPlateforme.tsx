// ============================================================================
// GRAPHIQUES ANALYTIQUES PLATEFORME — INSCRIPTIONS & RÉPARTITION PAR FORFAIT
// ============================================================================

import React from 'react';
import { Carte } from '../interface/ComposantsCommuns';
import type { AnalytiqueAdminPlateforme } from '../../types/comptabilite';

export function GraphiquesPlateforme({
  analytics,
  plans = [],
  period,
  onPeriodChange,
}: {
  analytics: AnalytiqueAdminPlateforme;
  plans?: { code: string; name: string }[];
  period: 'day' | 'week' | 'month';
  onPeriodChange: (next: 'day' | 'week' | 'month') => void;
}) {
  const serie = analytics.signupSeries || [];
  const maxVal = Math.max(1, ...serie.map((s) => s.count));
  const totalPlans = Math.max(
    1,
    (analytics.planDistribution || []).reduce((acc, item) => acc + (item.count || 0), 0)
  );
  const totalStatuts = Math.max(
    1,
    (analytics.statusDistribution || []).reduce((acc, item) => acc + (item.count || 0), 0)
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Courbe / Barres des inscriptions */}
      <Carte
        className="lg:col-span-7"
        title="Évolution des inscriptions"
        subtitle="Nouvelles entreprises créées sur la période sélectionnée"
        action={
          <div className="inline-flex items-center gap-1 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-xs">
            {(
              [
                ['day', 'Jour'],
                ['week', 'Semaine'],
                ['month', 'Mois'],
              ] as const
            ).map(([cle, libelle]) => (
              <button
                key={cle}
                type="button"
                onClick={() => onPeriodChange(cle)}
                className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  period === cle
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {libelle}
              </button>
            ))}
          </div>
        }
      >
        {serie.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            Aucune donnée d’inscription disponible sur cette période.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="overflow-x-auto">
              <svg
                viewBox={`0 0 ${Math.max(420, serie.length * 48)} 168`}
                className="w-full h-44"
                role="img"
                aria-label="Graphique des inscriptions d'entreprises"
              >
                <line
                  x1="12"
                  y1="132"
                  x2={Math.max(408, serie.length * 48 - 12)}
                  y2="132"
                  className="stroke-slate-200 dark:stroke-slate-700"
                  strokeWidth="1"
                />
                <line
                  x1="12"
                  y1="72"
                  x2={Math.max(408, serie.length * 48 - 12)}
                  y2="72"
                  className="stroke-slate-100 dark:stroke-slate-800"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                {serie.map((pt, idx) => {
                  const totalWidth = Math.max(420, serie.length * 48);
                  const stepW = (totalWidth - 24) / serie.length;
                  const barW = Math.min(28, Math.max(12, stepW * 0.56));
                  const barH = pt.count > 0 ? Math.max(6, Math.round((pt.count / maxVal) * 102)) : 2;
                  const x = 12 + idx * stepW + (stepW - barW) / 2;
                  const y = 132 - barH;
                  return (
                    <g key={`${pt.label}-${idx}`}>
                      <title>{`${pt.label} : ${pt.count} entreprise(s)`}</title>
                      <rect
                        x={x}
                        y={y}
                        width={barW}
                        height={barH}
                        rx="4"
                        className={
                          pt.count > 0
                            ? 'fill-emerald-600 dark:fill-emerald-500'
                            : 'fill-slate-200 dark:fill-slate-800'
                        }
                      />
                      {pt.count > 0 && (
                        <text
                          x={x + barW / 2}
                          y={y - 5}
                          textAnchor="middle"
                          className="fill-slate-700 dark:fill-slate-200 text-[10px] font-mono font-semibold"
                        >
                          {pt.count}
                        </text>
                      )}
                      <text
                        x={x + barW / 2}
                        y="150"
                        textAnchor="middle"
                        className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
                      >
                        {pt.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-2">
              <span>
                Total sur la fenêtre :{' '}
                <strong className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {serie.reduce((acc, s) => acc + s.count, 0)}
                </strong>{' '}
                inscription(s)
              </span>
              <span>
                Pic :{' '}
                <strong className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {maxVal}
                </strong>
              </span>
            </div>
          </div>
        )}
      </Carte>

      {/* Répartition par forfait & par statut */}
      <Carte
        className="lg:col-span-5"
        title="Répartition par forfait et statut"
        subtitle="Distribution instantanée des entreprises actives"
      >
        <div className="space-y-4 text-xs">
          <div className="space-y-2">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Par forfait
            </div>
            {(analytics.planDistribution || []).map((item) => {
              const pct = Math.round(((item.count || 0) / totalPlans) * 100);
              const nomPlan =
                plans.find((p) => p.code === item.planCode)?.name || item.planCode;
              return (
                <div key={item.planCode} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {nomPlan}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                      {item.count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 dark:bg-emerald-500 rounded-full"
                      style={{ width: `${Math.max(item.count > 0 ? 4 : 0, pct)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Par statut d’abonnement
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
              {(analytics.statusDistribution || []).map((st) => {
                const pct = Math.round(((st.count || 0) / totalStatuts) * 100);
                return (
                  <div
                    key={st.status}
                    className="flex items-center justify-between gap-2 py-1 border-b border-slate-100 dark:border-slate-800/70"
                  >
                    <span className="text-slate-600 dark:text-slate-300 capitalize truncate">
                      {st.status.replace(/_/g, ' ')}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {st.count} <span className="text-[10px] font-normal text-slate-400">({pct}%)</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </Carte>
    </div>
  );
}
