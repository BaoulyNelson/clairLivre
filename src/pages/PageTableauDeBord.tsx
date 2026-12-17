// ============================================================================
// MODULE 3.1 — TABLEAU DE BORD DE PILOTAGE FINANCIER
// Tous les chiffres proviennent directement du grand livre et des documents.
// ============================================================================

import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Landmark,
  Plus,
  Receipt,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BoutonPrincipal,
  BoutonSecondaire,
  BadgeStatut,
  Carte,
  CarteStatistique,
  EntetePage,
} from '../composants/interface/ComposantsCommuns';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { utiliserTraduction } from '../traductions';
import {
  calculerBalanceGenerale,
  calculerBilan,
  calculerCompteResultat,
  calculerSyntheseTaxes,
} from '../moteur/moteurComptable';
import { obtenirPackPays } from '../configuration/packsPays';
import {
  convertirCentimesVersBase,
  dateDuJourDansFuseau,
  depuisCentimes,
  formaterDateFr,
  formaterMontant,
  formaterMontantCompact,
  versCentimes,
} from '../utilitaires/monnaie';

const COULEURS_GRAPHIQUES = ['#059669', '#0284c7', '#d97706', '#6366f1', '#dc2626', '#64748b'];

export function PageTableauDeBord() {
  const {
    obtenirEntrepriseActive,
    definirRoute,
    definirModaleRapide,
    definirAssistantOuvert,
    definirCompteDetailId,
  } = utiliserMagasinApplication();
  const { langue, dict, t } = utiliserTraduction();
  const td = dict.tableauDeBord;
  const intlLocale = langue === 'en' ? 'en-US' : langue === 'es' ? 'es-ES' : 'fr-FR';
  const company = obtenirEntrepriseActive();
  const baseCurrency = company.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(company.settings.timezone);
  const pack = obtenirPackPays(
    company.settings.countryPackCode || company.settings.countryCode || company.settings.country
  );
  const taxLabel = company.settings.indirectTaxLabel || pack.indirectTaxName || 'Taxe';
  const taxAuthority =
    company.settings.taxAuthorityName || pack.taxAuthorityName || 'Administration fiscale';

  const anchorIso = useMemo(() => {
    const latestEntry = company.journalEntries.reduce(
      (max, e) => (e.date > max ? e.date : max),
      ''
    );
    return latestEntry || todayIso;
  }, [company.journalEntries, todayIso]);

  const anchorMonth = anchorIso.slice(0, 7);
  const anchorMonthShort = useMemo(() => {
    const [y, m] = anchorMonth.split('-').map(Number);
    if (!y || !m) return anchorMonth;
    return new Intl.DateTimeFormat(intlLocale, {
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(y, m - 1, 1)));
  }, [anchorMonth, intlLocale]);

  const fiscalStartIso = useMemo(() => {
    const activePeriod = company.fiscalPeriods.find((p) => !p.isLocked);
    if (activePeriod?.startDate) return activePeriod.startDate;
    const startMonth = company.settings.fiscalYearStartMonth || 1;
    const y = Number(anchorIso.slice(0, 4));
    const m = Number(anchorIso.slice(5, 7));
    const fyYear = m < startMonth ? y - 1 : y;
    return `${fyYear}-${String(startMonth).padStart(2, '0')}-01`;
  }, [company.fiscalPeriods, company.settings.fiscalYearStartMonth, anchorIso]);

  // Calculs comptables en direct à partir du grand livre
  const kpis = useMemo(() => {
    const tb = calculerBalanceGenerale(company.accounts, company.journalEntries, { endDate: anchorIso });
    const cashCents = tb.rows
      .filter((r) => r.type === 'banque_caisse')
      .reduce((s, r) => s + r.netBalanceCents, 0);

    const openSales = company.salesDocuments.filter(
      (d) =>
        d.type === 'facture' &&
        d.status !== 'payée' &&
        d.status !== 'annulée' &&
        d.status !== 'brouillon'
    );
    const unpaidCents = openSales.reduce(
      (s, d) =>
        s +
        convertirCentimesVersBase(
          Math.max(0, d.totalCents - (d.withholdingCents || 0) - d.paidCents),
          d.exchangeRate || 1
        ),
      0
    );
    const overdueCount = openSales.filter((d) => d.status === 'en_retard').length;

    const monthPnl = calculerCompteResultat(
      company.accounts,
      company.journalEntries,
      `${anchorMonth}-01`,
      `${anchorMonth}-31`
    );
    const ytdPnl = calculerCompteResultat(
      company.accounts,
      company.journalEntries,
      fiscalStartIso,
      `${anchorMonth}-31`
    );
    const taxPeriod = calculerSyntheseTaxes({
      salesDocuments: company.salesDocuments,
      purchaseDocuments: company.purchaseDocuments,
      startDate: fiscalStartIso,
      endDate: anchorIso,
    });
    const bs = calculerBilan(company.accounts, company.journalEntries, anchorIso);

    return {
      cashCents,
      unpaidCents,
      overdueCount,
      monthExpensesCents: monthPnl.totalExpensesCents + monthPnl.totalCogsCents,
      ytdNetIncomeCents: ytdPnl.netIncomeCents,
      ytdRevenueCents: ytdPnl.totalRevenueCents,
      taxPayableCents: Math.max(0, taxPeriod.netTcaPayableCents),
      isBalanced: bs.isBalanced,
    };
  }, [company, anchorIso, anchorMonth, fiscalStartIso]);

  // Série 12 mois glissants jusqu'au mois d'ancrage
  const monthlySeries = useMemo(() => {
    const [aYear, aMonth] = anchorMonth.split('-').map(Number);
    const fmt = new Intl.DateTimeFormat(intlLocale, {
      month: 'short',
      year: '2-digit',
      timeZone: 'UTC',
    });
    const months: { key: string; label: string }[] = [];
    for (let offset = -11; offset <= 0; offset++) {
      const dt = new Date(Date.UTC(aYear, aMonth - 1 + offset, 1));
      const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
      months.push({ key, label: fmt.format(dt) });
    }

    const monthlyRows = months.map((m) => {
      const pnl = calculerCompteResultat(
        company.accounts,
        company.journalEntries,
        `${m.key}-01`,
        `${m.key}-31`
      );
      const entrees = Math.round(depuisCentimes(pnl.totalRevenueCents, baseCurrency));
      const sorties = Math.round(
        depuisCentimes(pnl.totalCogsCents + pnl.totalExpensesCents, baseCurrency)
      );
      return { name: m.label, entrees, sorties };
    });

    const net12m = monthlyRows.reduce((s, r) => s + (r.entrees - r.sorties), 0);
    let runningCash = depuisCentimes(kpis.cashCents, baseCurrency) - net12m;
    return monthlyRows.map((row) => {
      runningCash += row.entrees - row.sorties;
      return {
        ...row,
        tresorerie: Math.max(0, Math.round(runningCash)),
      };
    });
  }, [company.accounts, company.journalEntries, intlLocale, anchorMonth, baseCurrency, kpis.cashCents]);

  // Projection de trésorerie à 30 / 60 / 90 jours
  const projectionSeries = useMemo(() => {
    const base = depuisCentimes(kpis.cashCents, baseCurrency);
    const avgMonthlyNet =
      monthlySeries.slice(-4).reduce((s, m) => s + (m.entrees - m.sorties), 0) / 4;
    const unpaid = depuisCentimes(kpis.unpaidCents, baseCurrency);
    return [
      { horizon: td.aujourdhui, solde: Math.round(base) },
      { horizon: td.plus30, solde: Math.round(base + avgMonthlyNet * 0.9 + unpaid * 0.45) },
      { horizon: td.plus60, solde: Math.round(base + avgMonthlyNet * 1.85 + unpaid * 0.65) },
      { horizon: td.plus90, solde: Math.round(base + avgMonthlyNet * 2.8 + unpaid * 0.75) },
    ];
  }, [kpis.cashCents, kpis.unpaidCents, monthlySeries, baseCurrency, td]);

  // Répartition dépenses par catégorie (6 derniers mois)
  const expenseCategories = useMemo(() => {
    const [aYear, aMonth] = anchorMonth.split('-').map(Number);
    const startDt = new Date(Date.UTC(aYear, aMonth - 6, 1));
    const sixMonthsStart = `${startDt.getUTCFullYear()}-${String(startDt.getUTCMonth() + 1).padStart(2, '0')}-01`;
    const pnl = calculerCompteResultat(
      company.accounts,
      company.journalEntries,
      sixMonthsStart,
      `${anchorMonth}-31`
    );
    return [...pnl.expenseRows]
      .sort((a, b) => b.netBalanceCents - a.netBalanceCents)
      .slice(0, 6)
      .map((r) => ({
        name: r.name.split('—')[0].slice(0, 26),
        value: Math.round(depuisCentimes(r.netBalanceCents, baseCurrency)),
        accountId: r.accountId,
      }));
  }, [company.accounts, company.journalEntries, anchorMonth, baseCurrency]);

  // Alertes opérationnelles
  const pendingBankCount = company.bankTransactions.filter((t) => t.status === 'à_catégoriser').length;
  const openBillsCount = company.purchaseDocuments.filter(
    (b) => b.type === 'facture_fournisseur' && b.status !== 'payée' && b.status !== 'annulée'
  ).length;
  const openReconciliation = company.bankReconciliations.find((r) => r.status === 'en_cours');
  const openReconciliationBankName =
    company.bankAccounts.find((b) => b.id === openReconciliation?.bankAccountId)?.name ||
    td.bancaireParDefaut;
  const recentAudit = company.auditLogs.slice(0, 6);

  return (
    <div className="space-y-6">
      <EntetePage
        title={td.titre}
        subtitle={t('tableauDeBord.sousTitre', '', {
          entreprise: company.settings.name,
          exercice: company.settings.fiscalYearLabel,
          etat: kpis.isBalanced ? td.equilibre : td.aVerifier,
        })}
        actions={
          <>
            <BoutonSecondaire onClick={() => definirAssistantOuvert(true)}>
              <Sparkles className="w-4 h-4 text-emerald-600" />
              {td.assistantBtn}
            </BoutonSecondaire>
            <BoutonSecondaire onClick={() => definirModaleRapide('expense')}>
              <Receipt className="w-4 h-4" />
              {td.saisirDepense}
            </BoutonSecondaire>
            <BoutonPrincipal onClick={() => definirModaleRapide('invoice')}>
              <Plus className="w-4 h-4" />
              {td.nouvelleFacture}
            </BoutonPrincipal>
          </>
        }
      />

      {/* 5 Cartes KPI principales */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <CarteStatistique
          label={td.tresorerieDispo}
          value={formaterMontantCompact(kpis.cashCents, baseCurrency)}
          valueTitle={formaterMontant(kpis.cashCents, baseCurrency)}
          meta={t('tableauDeBord.comptesEtCaisses', '', { count: company.bankAccounts.length })}
          tone="positive"
          onClick={() => definirRoute('banque')}
        />
        <CarteStatistique
          label={td.facturesImpayees}
          value={formaterMontantCompact(kpis.unpaidCents, baseCurrency)}
          valueTitle={formaterMontant(kpis.unpaidCents, baseCurrency)}
          meta={t('tableauDeBord.facturesEnRetard', '', { count: kpis.overdueCount })}
          tone={kpis.overdueCount > 0 ? 'danger' : 'neutral'}
          onClick={() => definirRoute('ventes', 'factures')}
        />
        <CarteStatistique
          label={t('tableauDeBord.depensesCmv', '', { mois: anchorMonthShort })}
          value={formaterMontantCompact(kpis.monthExpensesCents, baseCurrency)}
          valueTitle={formaterMontant(kpis.monthExpensesCents, baseCurrency)}
          meta={t('tableauDeBord.facturesFournisseurARegler', '', { count: openBillsCount })}
          onClick={() => definirRoute('depenses')}
        />
        <CarteStatistique
          label={td.beneficeNetExercice}
          value={formaterMontantCompact(kpis.ytdNetIncomeCents, baseCurrency)}
          valueTitle={formaterMontant(kpis.ytdNetIncomeCents, baseCurrency)}
          meta={t('tableauDeBord.caCumule', '', {
            montant: formaterMontantCompact(kpis.ytdRevenueCents, baseCurrency),
          })}
          tone={kpis.ytdNetIncomeCents >= 0 ? 'positive' : 'danger'}
          onClick={() => definirRoute('rapports')}
        />
        <CarteStatistique
          label={t('tableauDeBord.taxeAReverser', '', { taxLabel })}
          value={formaterMontantCompact(kpis.taxPayableCents, baseCurrency)}
          valueTitle={formaterMontant(kpis.taxPayableCents, baseCurrency)}
          meta={t('tableauDeBord.autoriteMeta', '', { authority: taxAuthority })}
          tone="warning"
          onClick={() => definirRoute('taxes')}
        />
      </div>

      {/* Graphiques principaux : Entrées vs Sorties (12 mois) & Projection trésorerie */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Carte
          className="lg:col-span-8"
          title={td.produitsCharges12m}
          subtitle={t('tableauDeBord.produitsChargesSousTitre', '', { devise: baseCurrency })}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlySeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis
                  tick={{ fontSize: 11 }}
                  tickFormatter={(v) =>
                    Math.abs(v) >= 1_000_000
                      ? `${(v / 1_000_000).toFixed(1)}M`
                      : Math.abs(v) >= 1_000
                        ? `${Math.round(v / 1000)}k`
                        : String(v)
                  }
                />
                <Tooltip
                  formatter={(value) => formaterMontant(versCentimes(Number(value), baseCurrency), baseCurrency)}
                  contentStyle={{ fontSize: 12, borderRadius: 8 }}
                />
                <Bar dataKey="entrees" name={td.entrees} fill="#059669" radius={[4, 4, 0, 0]} />
                <Bar dataKey="sorties" name={td.sorties} fill="#94a3b8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Carte>

        <Carte
          className="lg:col-span-4"
          title={td.projectionTitre}
          subtitle={td.projectionSousTitre}
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={projectionSeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="horizon" tick={{ fontSize: 11 }} />
                <YAxis
                  tick={{ fontSize: 11 }}
                  tickFormatter={(v) =>
                    Math.abs(v) >= 1_000_000
                      ? `${(v / 1_000_000).toFixed(1)}M`
                      : Math.abs(v) >= 1_000
                        ? `${Math.round(v / 1000)}k`
                        : String(v)
                  }
                />
                <Tooltip
                  formatter={(value) => formaterMontant(versCentimes(Number(value), baseCurrency), baseCurrency)}
                  contentStyle={{ fontSize: 12, borderRadius: 8 }}
                />
                <Area
                  type="monotone"
                  dataKey="solde"
                  name={td.tresorerieProjetee}
                  stroke="#059669"
                  fill="#059669"
                  fillOpacity={0.15}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Carte>
      </div>

      {/* Ligne inférieure : Dépenses par catégorie + Alertes & Tâches + Activité récente */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Carte
          className="lg:col-span-4"
          title={td.postesCharges6m}
          subtitle={td.postesChargesSousTitre}
        >
          {expenseCategories.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
              {td.aucuneCharge6m}
            </div>
          ) : (
            <>
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={expenseCategories}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={45}
                      outerRadius={75}
                      paddingAngle={2}
                    >
                      {expenseCategories.map((entry, idx) => (
                        <Cell
                          key={entry.accountId}
                          fill={COULEURS_GRAPHIQUES[idx % COULEURS_GRAPHIQUES.length]}
                          className="cursor-pointer"
                          onClick={() => definirCompteDetailId(entry.accountId)}
                        />
                      ))}
                    </Pie>
                    <Tooltip formatter={(value) => formaterMontant(versCentimes(Number(value), baseCurrency), baseCurrency)} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-2 space-y-1.5 text-xs">
                {expenseCategories.map((ec, idx) => (
                  <button
                    key={ec.accountId}
                    type="button"
                    onClick={() => definirCompteDetailId(ec.accountId)}
                    className="w-full flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/60 px-2 py-1 rounded cursor-pointer"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: COULEURS_GRAPHIQUES[idx % COULEURS_GRAPHIQUES.length] }}
                      />
                      <span className="truncate">{ec.name}</span>
                    </span>
                    <span className="font-mono tabular-nums font-medium">
                      {formaterMontantCompact(versCentimes(ec.value, baseCurrency), baseCurrency)}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
        </Carte>

        <Carte
          className="lg:col-span-4"
          title={td.alertesTachesTitre}
          subtitle={td.alertesTachesSousTitre}
        >
          <div className="space-y-2.5 text-xs">
            <button
              type="button"
              onClick={() => definirRoute('banque')}
              className="w-full text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-500 flex items-center justify-between gap-2 cursor-pointer"
            >
              <div className="flex items-start gap-2.5">
                <Landmark className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    {t('tableauDeBord.txACategoriser', '', { count: pendingBankCount })}
                  </div>
                  <div className="text-slate-500">{td.suggestionsPretes}</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => definirRoute('ventes')}
              className="w-full text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-500 flex items-center justify-between gap-2 cursor-pointer"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    {t('tableauDeBord.facturesClientsRetard', '', { count: kpis.overdueCount })}
                  </div>
                  <div className="text-slate-500">{td.relancerOuEncaisser}</div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            {openReconciliation && (
              <button
                type="button"
                onClick={() => definirRoute('banque', 'rapprochement')}
                className="w-full text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-500 flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="flex items-start gap-2.5">
                  <TrendingUp className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">
                      {t('tableauDeBord.rapprochementEnCours', '', { banque: openReconciliationBankName })}
                    </div>
                    <div className="text-slate-500">
                      {t('tableauDeBord.releveAFinaliser', '', {
                        date: formaterDateFr(openReconciliation.statementDate),
                      })}
                    </div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            )}

            <button
              type="button"
              onClick={() => definirRoute('taxes')}
              className="w-full text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-500 flex items-center justify-between gap-2 cursor-pointer"
            >
              <div className="flex items-start gap-2.5">
                <Receipt className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    {t('tableauDeBord.declarationTaxeEnCours', '', { taxLabel })}
                  </div>
                  <div className="text-slate-500">
                    {t('tableauDeBord.soldeEstime', '', {
                      montant: formaterMontant(kpis.taxPayableCents, baseCurrency),
                    })}
                  </div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          </div>
        </Carte>

        <Carte
          className="lg:col-span-4"
          title={td.activiteRecenteTitre}
          action={
            <button
              type="button"
              onClick={() => definirRoute('utilisateurs')}
              className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {td.voirTout}
            </button>
          }
        >
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {recentAudit.length === 0 ? (
              <div className="py-8 text-center text-slate-500 dark:text-slate-400">
                {td.aucuneActivite}
              </div>
            ) : (
              recentAudit.map((log) => (
                <div key={log.id} className="py-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {log.entityType} · <span className="font-mono">{log.entityLabel}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {log.userName} · {formaterDateFr(log.timestamp)}
                    </div>
                  </div>
                  <BadgeStatut status={log.action === 'extourne' ? 'extournée' : 'validée'} />
                </div>
              ))
            )}
          </div>
        </Carte>
      </div>
    </div>
  );
}
