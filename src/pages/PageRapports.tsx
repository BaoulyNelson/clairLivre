// ============================================================================
// MODULE 3.9 — RAPPORTS FINANCIERS, CONSTRUCTEUR & FORAGE (DRILL-DOWN)
// Tous les états sont calculés en direct à partir des écritures comptables.
// ============================================================================

import React, { useMemo, useState } from 'react';
import { Bookmark, CheckCircle2, Download, Mail, Printer, Star, Trash2 } from 'lucide-react';
import {
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  EntetePage,
  OngletsSegmentes,
} from '../composants/interface/ComposantsCommuns';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { utiliserTraduction } from '../traductions';
import {
  calculerBalanceGenerale,
  calculerBilan,
  calculerCompteResultat,
  calculerFluxTresorerie,
} from '../moteur/moteurComptable';
import {
  calculerAnalytiquePos,
  calculerRapportsOperationnels,
} from '../moteur/rapportsOperationnels';
import {
  SectionVentesAchatsRapports,
  type FluxRapportOperationnel,
  type VueRapportOperationnel,
} from '../composants/rapports/SectionVentesAchatsRapports';
import { SectionAnalytiquePosRapports } from '../composants/rapports/SectionAnalytiquePosRapports';
import type { VueRapportEnregistree } from '../types/comptabilite';
import {
  exporterVersCsv,
  exporterVersExcel,
  genererPdfRapportGestion,
  genererPdfRapportSimple,
} from '../utilitaires/exportations';
import { obtenirDecimalesDevise } from '../configuration/devises';
import { dateDuJourDansFuseau, depuisCentimes, formaterDateFr, formaterMontant } from '../utilitaires/monnaie';
import { calculerValorisationStocksEtFefo } from '../utilitaires/posEnterprise';

function decalerAnneeIso(iso: string, delta: number): string {
  const m = iso.match(/^(\d{4})-(\d{2}-\d{2})$/);
  if (!m) return iso;
  return `${Number(m[1]) + delta}-${m[2]}`;
}

export function PageRapports() {
  const {
    obtenirEntrepriseActive,
    activeSubTab,
    definirSousOnglet,
    definirCompteDetailId,
    enregistrerVueRapport,
    supprimerVueRapport,
    afficherNotification,
    currentUserName,
  } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const rp = dict.rapports;
  const company = obtenirEntrepriseActive();
  const baseCurrency = company.settings.primaryCurrency || 'USD';
  const baseDecimals = obtenirDecimalesDevise(baseCurrency);
  const todayIso = dateDuJourDansFuseau(company.settings.timezone);
  const tab = activeSubTab || 'resultat';

  const defaultRange = useMemo(() => {
    const activePeriod =
      company.fiscalPeriods.find((p) => !p.isLocked) || company.fiscalPeriods[0];
    const latestEntry = company.journalEntries.reduce(
      (max, e) => (e.date > max ? e.date : max),
      ''
    );
    const earliestEntry = company.journalEntries.reduce(
      (min, e) => (!min || e.date < min ? e.date : min),
      ''
    );
    const startMonth = String(company.settings.fiscalYearStartMonth || 1).padStart(2, '0');
    const yearNum = Number((latestEntry || todayIso).slice(0, 4));
    const currentMonth = Number((latestEntry || todayIso).slice(5, 7));
    const fyStartYear = currentMonth < (company.settings.fiscalYearStartMonth || 1) ? yearNum - 1 : yearNum;
    const start = activePeriod?.startDate || earliestEntry || `${fyStartYear}-${startMonth}-01`;
    const end = latestEntry || todayIso;
    return { start: start <= end ? start : `${end.slice(0, 4)}-01-01`, end };
  }, [company.fiscalPeriods, company.journalEntries, company.settings.fiscalYearStartMonth, todayIso]);

  const [startDate, setStartDate] = useState(defaultRange.start);
  const [endDate, setEndDate] = useState(defaultRange.end);
  const [costCenterId, setCostCenterId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [comparePrior, setComparePrior] = useState(true);
  const [showPercentOfRevenue, setShowPercentOfRevenue] = useState(true);
  const [newViewName, setNewViewName] = useState('');
  const [favorites, setFavorites] = useState<string[]>(['resultat', 'bilan']);
  const [customCols, setCustomCols] = useState({ code: true, nature: true, debit: true, credit: true, net: true });
  const [opFlux, setOpFlux] = useState<FluxRapportOperationnel>('ventes');
  const [opVue, setOpVue] = useState<VueRapportOperationnel>('article');
  const [opIncludePos, setOpIncludePos] = useState(true);
  const [opRecherche, setOpRecherche] = useState('');

  const pnl = useMemo(
    () =>
      calculerCompteResultat(company.accounts, company.journalEntries, startDate, endDate, {
        costCenterId: costCenterId || undefined,
        locationId: locationId || undefined,
      }),
    [company.accounts, company.journalEntries, startDate, endDate, costCenterId, locationId]
  );

  // Période comparative N-1 calculée dynamiquement selon la plage active
  const pnlPrior = useMemo(
    () =>
      calculerCompteResultat(
        company.accounts,
        company.journalEntries,
        decalerAnneeIso(startDate, -1),
        decalerAnneeIso(endDate, -1),
        {
          costCenterId: costCenterId || undefined,
          locationId: locationId || undefined,
        }
      ),
    [company.accounts, company.journalEntries, startDate, endDate, costCenterId, locationId]
  );

  const balanceSheet = useMemo(
    () => calculerBilan(company.accounts, company.journalEntries, endDate),
    [company.accounts, company.journalEntries, endDate]
  );

  const cashFlow = useMemo(
    () => calculerFluxTresorerie(company.accounts, company.journalEntries, startDate, endDate),
    [company.accounts, company.journalEntries, startDate, endDate]
  );

  const tb = useMemo(
    () =>
      calculerBalanceGenerale(company.accounts, company.journalEntries, {
        startDate,
        endDate,
        costCenterId: costCenterId || undefined,
        locationId: locationId || undefined,
      }),
    [company.accounts, company.journalEntries, startDate, endDate, costCenterId, locationId]
  );

  const locationBreakdowns = useMemo(
    () =>
      (company.locations || []).map((loc) => ({
        loc,
        pnl: calculerCompteResultat(company.accounts, company.journalEntries, startDate, endDate, {
          locationId: loc.id,
        }),
      })),
    [company.locations, company.accounts, company.journalEntries, startDate, endDate]
  );

  const costCenterBreakdowns = useMemo(
    () =>
      company.costCenters.map((cc) => ({
        cc,
        pnl: calculerCompteResultat(company.accounts, company.journalEntries, startDate, endDate, {
          costCenterId: cc.id,
        }),
      })),
    [company.costCenters, company.accounts, company.journalEntries, startDate, endDate]
  );

  const operationalReports = useMemo(
    () =>
      calculerRapportsOperationnels({
        salesDocuments: company.salesDocuments || [],
        purchaseDocuments: company.purchaseDocuments || [],
        products: company.products || [],
        customers: company.customers || [],
        vendors: company.vendors || [],
        accounts: company.accounts || [],
        options: {
          startDate,
          endDate,
          locationId: locationId || undefined,
          costCenterId: costCenterId || undefined,
          includePos: opIncludePos,
          uncategorizedLabel: rp.nonCategorise,
          walkInCustomerLabel: rp.clientComptoir,
          unknownVendorLabel: rp.fournisseurInconnu,
          shippingItemLabel: rp.fraisLivraison,
        },
      }),
    [
      company.salesDocuments,
      company.purchaseDocuments,
      company.products,
      company.customers,
      company.vendors,
      company.accounts,
      startDate,
      endDate,
      locationId,
      costCenterId,
      opIncludePos,
      rp.nonCategorise,
      rp.clientComptoir,
      rp.fournisseurInconnu,
      rp.fraisLivraison,
    ]
  );

  const posAnalytics = useMemo(
    () =>
      calculerAnalytiquePos({
        salesDocuments: company.salesDocuments || [],
        posSessions: company.posSessions || [],
        options: {
          startDate,
          endDate,
          locationId: locationId || undefined,
          costCenterId: costCenterId || undefined,
          defaultCashierLabel: rp.colCaissier,
        },
      }),
    [
      company.salesDocuments,
      company.posSessions,
      startDate,
      endDate,
      locationId,
      costCenterId,
      rp.colCaissier,
    ]
  );

  const stockValuation = useMemo(
    () =>
      calculerValorisationStocksEtFefo({
        products: company.products || [],
        stockBatches: company.stockBatches || [],
        asOfDateIso: endDate,
        uncategorizedLabel: rp.nonCategorise,
        noBrandLabel: rp.sansMarque,
      }),
    [company.products, company.stockBatches, endDate, rp.nonCategorise, rp.sansMarque]
  );

  const pctCa = (valCents: number) =>
    pnl.totalRevenueCents > 0 ? `${((valCents / pnl.totalRevenueCents) * 100).toFixed(1)} %` : '—';

  const formatVariance = (cur: number, prev: number) => {
    const diff = cur - prev;
    const pct = prev !== 0 ? ` (${diff >= 0 ? '+' : ''}${((diff / Math.abs(prev)) * 100).toFixed(1)}%)` : '';
    return `${diff >= 0 ? '+' : ''}${formaterMontant(diff, baseCurrency)}${pct}`;
  };

  const pnlColCount = 2 + (showPercentOfRevenue ? 1 : 0) + (comparePrior ? 2 : 0);

  const toggleFav = (id: string) => {
    setFavorites((f) => (f.includes(id) ? f.filter((x) => x !== id) : [...f, id]));
  };

  const handleExportCurrent = (fmt: 'pdf' | 'excel' | 'csv') => {
    const colMontant = t('rapports.exportMontantCol', '', { devise: baseCurrency });
    if (tab === 'pos') {
      const sousTitrePdf = t('rapports.duAu', '', {
        debut: formaterDateFr(startDate),
        fin: formaterDateFr(endDate),
      });
      const rows = posAnalytics.byCashier.map((c) => ({
        [rp.colCaissier]: c.cashierName,
        [rp.colTickets]: c.ticketsCount,
        [rp.colPanierMoyen]: depuisCentimes(c.averageBasketCents, baseCurrency).toFixed(baseDecimals),
        [rp.colRemises]: depuisCentimes(c.discountsCents, baseCurrency).toFixed(baseDecimals),
        [rp.posCaNet]: depuisCentimes(c.netSalesCents, baseCurrency).toFixed(baseDecimals),
      }));
      if (fmt === 'excel') exporterVersExcel('analytique_pos.xlsx', rp.tabAnalytiquePos, rows);
      else if (fmt === 'csv') exporterVersCsv('analytique_pos.csv', rows);
      else
        genererPdfRapportSimple({
          title: rp.tabAnalytiquePos,
          subtitle: sousTitrePdf,
          companyName: company.settings.name,
          columns: [rp.colCaissier, rp.colTickets, rp.colPanierMoyen, rp.colRemises, rp.posCaNet],
          rows: posAnalytics.byCashier.map((c) => [
            c.cashierName,
            String(c.ticketsCount),
            formaterMontant(c.averageBasketCents, baseCurrency),
            formaterMontant(c.discountsCents, baseCurrency),
            formaterMontant(c.netSalesCents, baseCurrency),
          ]),
        });
      return;
    }
    if (tab === 'ventes_achats') {
      const bloc = opFlux === 'ventes' ? operationalReports.sales : operationalReports.purchases;
      const q = opRecherche.trim().toLowerCase();
      const vueSuffix =
        opVue === 'article' ? 'article' : opVue === 'categorie' ? 'categorie' : opFlux === 'ventes' ? 'client' : 'fournisseur';
      const baseFilename = `${opFlux}_par_${vueSuffix}`;
      const titrePdf =
        opFlux === 'ventes'
          ? `${rp.fluxVentes} - ${opVue === 'article' ? rp.parArticle : opVue === 'categorie' ? rp.parCategorie : rp.parClient}`
          : `${rp.fluxAchats} - ${opVue === 'article' ? rp.parArticle : opVue === 'categorie' ? rp.parCategorie : rp.parFournisseur}`;
      const sousTitrePdf = t('rapports.duAu', '', {
        debut: formaterDateFr(startDate),
        fin: formaterDateFr(endDate),
      });

      if (opVue === 'article') {
        const filtered = q
          ? bloc.byItem.filter(
              (r) =>
                r.name.toLowerCase().includes(q) ||
                r.sku.toLowerCase().includes(q) ||
                r.category.toLowerCase().includes(q)
            )
          : bloc.byItem;
        const rows = filtered.map((r) => ({
          [rp.colSkuCode]: r.sku,
          [rp.colArticle]: r.name,
          [rp.colCategorie]: r.category,
          [rp.colQte]: r.quantity,
          [rp.colPuMoyen]: depuisCentimes(r.averageUnitPriceCents, baseCurrency).toFixed(baseDecimals),
          [rp.colNbDocs]: r.documentCount,
          [rp.colTotalHt]: depuisCentimes(r.subtotalCents, baseCurrency).toFixed(baseDecimals),
          [rp.colTaxes]: depuisCentimes(r.taxCents, baseCurrency).toFixed(baseDecimals),
          [rp.colTotalTtc]: depuisCentimes(r.totalCents, baseCurrency).toFixed(baseDecimals),
          [rp.colPartPct]: `${r.sharePercent.toFixed(1)}%`,
        }));
        if (fmt === 'excel') exporterVersExcel(`${baseFilename}.xlsx`, titrePdf, rows);
        else if (fmt === 'csv') exporterVersCsv(`${baseFilename}.csv`, rows);
        else
          genererPdfRapportSimple({
            title: titrePdf,
            subtitle: sousTitrePdf,
            companyName: company.settings.name,
            columns: [rp.colSkuCode, rp.colArticle, rp.colCategorie, rp.colQte, rp.colTotalHt, rp.colPartPct],
            rows: filtered.map((r) => [
              r.sku,
              r.name,
              r.category,
              String(r.quantity),
              formaterMontant(r.subtotalCents, baseCurrency),
              `${r.sharePercent.toFixed(1)}%`,
            ]),
          });
      } else if (opVue === 'categorie') {
        const filtered = q
          ? bloc.byCategory.filter((r) => r.category.toLowerCase().includes(q))
          : bloc.byCategory;
        const rows = filtered.map((r) => ({
          [rp.colCategorie]: r.category,
          [rp.colNbArticles]: r.itemCount,
          [rp.colNbDocs]: r.documentCount,
          [rp.colQte]: r.quantity,
          [rp.colTotalHt]: depuisCentimes(r.subtotalCents, baseCurrency).toFixed(baseDecimals),
          [rp.colTaxes]: depuisCentimes(r.taxCents, baseCurrency).toFixed(baseDecimals),
          [rp.colTotalTtc]: depuisCentimes(r.totalCents, baseCurrency).toFixed(baseDecimals),
          [rp.colPartPct]: `${r.sharePercent.toFixed(1)}%`,
        }));
        if (fmt === 'excel') exporterVersExcel(`${baseFilename}.xlsx`, titrePdf, rows);
        else if (fmt === 'csv') exporterVersCsv(`${baseFilename}.csv`, rows);
        else
          genererPdfRapportSimple({
            title: titrePdf,
            subtitle: sousTitrePdf,
            companyName: company.settings.name,
            columns: [rp.colCategorie, rp.colNbArticles, rp.colQte, rp.colTotalHt, rp.colTotalTtc, rp.colPartPct],
            rows: filtered.map((r) => [
              r.category,
              String(r.itemCount),
              String(r.quantity),
              formaterMontant(r.subtotalCents, baseCurrency),
              formaterMontant(r.totalCents, baseCurrency),
              `${r.sharePercent.toFixed(1)}%`,
            ]),
          });
      } else {
        const filtered = q
          ? bloc.byParty.filter(
              (r) => r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q)
            )
          : bloc.byParty;
        const colTiers = opFlux === 'ventes' ? rp.colClient : rp.colFournisseur;
        const rows = filtered.map((r) => ({
          [rp.colCode]: r.code,
          [colTiers]: r.name,
          [rp.colNbDocs]: r.documentCount,
          [rp.colQte]: r.quantity,
          [rp.colTotalHt]: depuisCentimes(r.subtotalCents, baseCurrency).toFixed(baseDecimals),
          [rp.colTaxes]: depuisCentimes(r.taxCents, baseCurrency).toFixed(baseDecimals),
          [rp.colTotalTtc]: depuisCentimes(r.totalCents, baseCurrency).toFixed(baseDecimals),
          [rp.colPartPct]: `${r.sharePercent.toFixed(1)}%`,
        }));
        if (fmt === 'excel') exporterVersExcel(`${baseFilename}.xlsx`, titrePdf, rows);
        else if (fmt === 'csv') exporterVersCsv(`${baseFilename}.csv`, rows);
        else
          genererPdfRapportSimple({
            title: titrePdf,
            subtitle: sousTitrePdf,
            companyName: company.settings.name,
            columns: [rp.colCode, colTiers, rp.colNbDocs, rp.colQte, rp.colTotalHt, rp.colPartPct],
            rows: filtered.map((r) => [
              r.code,
              r.name,
              String(r.documentCount),
              String(r.quantity),
              formaterMontant(r.subtotalCents, baseCurrency),
              `${r.sharePercent.toFixed(1)}%`,
            ]),
          });
      }
      return;
    }

    if (tab === 'stocks') {
      const rows = stockValuation.items.map((r) => ({
        [rp.colSkuCode]: r.sku,
        [rp.colArticle]: r.name,
        [rp.colCategorie]: r.category,
        [rp.stockColMarque]: r.brand,
        [rp.colQte]: r.stockQty,
        [rp.stockColReserve]: r.reservedQty,
        [rp.stockColDisponible]: r.availableQty,
        [rp.stockColCmup]: depuisCentimes(r.unitCostCents, baseCurrency).toFixed(baseDecimals),
        [rp.stockColValeur]: depuisCentimes(r.totalValueCents, baseCurrency).toFixed(baseDecimals),
      }));
      if (fmt === 'excel') exporterVersExcel('valorisation_stocks.xlsx', rp.tabStocksValorisation, rows);
      else if (fmt === 'csv') exporterVersCsv('valorisation_stocks.csv', rows);
      else
        genererPdfRapportSimple({
          title: rp.tabStocksValorisation,
          subtitle: t('rapports.exportAuDate', '', { date: formaterDateFr(endDate) }),
          companyName: company.settings.name,
          columns: [rp.colSkuCode, rp.colArticle, rp.colQte, rp.stockColDisponible, rp.stockColCmup, rp.stockColValeur],
          rows: stockValuation.items.map((r) => [
            r.sku,
            r.name,
            String(r.stockQty),
            String(r.availableQty),
            formaterMontant(r.unitCostCents, baseCurrency),
            formaterMontant(r.totalValueCents, baseCurrency),
          ]),
        });
      return;
    }

    if (tab === 'bilan') {
      const rows = [
        ...balanceSheet.currentAssets.map((r) => ({ [rp.exportSectionCol]: rp.actifCourant, [rp.exportCompteCol]: `${r.code} ${r.name}`, [colMontant]: depuisCentimes(r.netBalanceCents, baseCurrency).toFixed(baseDecimals) })),
        ...balanceSheet.fixedAssets.map((r) => ({ [rp.exportSectionCol]: rp.immobilisationsCourt, [rp.exportCompteCol]: `${r.code} ${r.name}`, [colMontant]: depuisCentimes(r.netBalanceCents, baseCurrency).toFixed(baseDecimals) })),
        ...balanceSheet.currentLiabilities.map((r) => ({ [rp.exportSectionCol]: rp.passifCourant, [rp.exportCompteCol]: `${r.code} ${r.name}`, [colMontant]: depuisCentimes(r.netBalanceCents, baseCurrency).toFixed(baseDecimals) })),
        ...balanceSheet.equityRows.map((r) => ({ [rp.exportSectionCol]: rp.capitauxPropres, [rp.exportCompteCol]: `${r.code} ${r.name}`, [colMontant]: depuisCentimes(r.netBalanceCents, baseCurrency).toFixed(baseDecimals) })),
      ];
      if (fmt === 'excel') exporterVersExcel('bilan_comptable.xlsx', rp.exportFeuilleBilan, rows);
      else if (fmt === 'csv') exporterVersCsv('bilan_comptable.csv', rows);
      else
        genererPdfRapportSimple({
          title: rp.tabBilan,
          subtitle: t('rapports.exportAuDate', '', { date: formaterDateFr(endDate) }),
          companyName: company.settings.name,
          columns: [rp.exportSectionCol, rp.exportCompteCol, colMontant],
          rows: rows.map((r) => [r[rp.exportSectionCol], r[rp.exportCompteCol], r[colMontant]]),
        });
    } else {
      const rows = [...pnl.revenueRows, ...pnl.cogsRows, ...pnl.expenseRows].map((r) => ({
        [rp.exportNatureCol]: r.nature,
        [rp.exportCompteCol]: `${r.code} ${r.name}`,
        [colMontant]: depuisCentimes(r.netBalanceCents, baseCurrency).toFixed(baseDecimals),
      }));
      if (fmt === 'excel') exporterVersExcel('compte_resultat.xlsx', rp.exportFeuilleResultat, rows);
      else if (fmt === 'csv') exporterVersCsv('compte_resultat.csv', rows);
      else
        genererPdfRapportSimple({
          title: rp.tabResultat,
          subtitle: t('rapports.duAu', '', {
            debut: formaterDateFr(startDate),
            fin: formaterDateFr(endDate),
          }),
          companyName: company.settings.name,
          columns: [rp.exportNatureCol, rp.exportCompteCol, colMontant],
          rows: rows.map((r) => [r[rp.exportNatureCol], r[rp.exportCompteCol], r[colMontant]]),
        });
    }
  };

  return (
    <div className="space-y-6">
      <EntetePage
        title={rp.titre}
        subtitle={rp.sousTitre}
        actions={
          <>
            <BoutonSecondaire onClick={() => handleExportCurrent('csv')}>
              <Download className="w-3.5 h-3.5" /> {rp.csv}
            </BoutonSecondaire>
            <BoutonSecondaire onClick={() => handleExportCurrent('excel')}>
              <Download className="w-3.5 h-3.5" /> {rp.excel}
            </BoutonSecondaire>
            <BoutonSecondaire onClick={() => handleExportCurrent('pdf')}>
              <Printer className="w-3.5 h-3.5" /> {rp.pdfA4}
            </BoutonSecondaire>
            <BoutonSecondaire
              onClick={() =>
                genererPdfRapportGestion({
                  company: company.settings,
                  authorName: currentUserName,
                  startDate,
                  endDate,
                  pnl,
                  balanceSheet,
                  cashFlow,
                })
              }
            >
              <Printer className="w-3.5 h-3.5" /> {rp.dossierGestionPdf}
            </BoutonSecondaire>
            <BoutonPrincipal
              onClick={() =>
                afficherNotification({
                  title: rp.envoiPlanifieTitre,
                  description: t('rapports.envoiPlanifieDesc', '', {
                    tab,
                    email: company.settings.email,
                  }),
                  variant: 'info',
                })
              }
            >
              <Mail className="w-3.5 h-3.5" /> {rp.planifierEnvoi}
            </BoutonPrincipal>
          </>
        }
      />

      {/* Barre de filtres période, succursale, classe & vues mémorisées */}
      <Carte>
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block font-semibold text-slate-500 mb-1">{rp.du}</label>
                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="block font-semibold text-slate-500 mb-1">{rp.au}</label>
                <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="block font-semibold text-slate-500 mb-1">{rp.succursale}</label>
                <select value={locationId} onChange={(e) => setLocationId(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
                  <option value="">{rp.tousSites}</option>
                  {(company.locations || []).map((loc) => (
                    <option key={loc.id} value={loc.id}>{loc.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-500 mb-1">{rp.centreCouts}</label>
                <select value={costCenterId} onChange={(e) => setCostCenterId(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
                  <option value="">{rp.touteEntreprise}</option>
                  {company.costCenters.map((cc) => (
                    <option key={cc.id} value={cc.id}>{cc.name}</option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 py-1.5 cursor-pointer">
                <input type="checkbox" checked={comparePrior} onChange={(e) => setComparePrior(e.target.checked)} />
                <span>{rp.comparatifN1}</span>
              </label>
              <label className="flex items-center gap-2 py-1.5 cursor-pointer">
                <input type="checkbox" checked={showPercentOfRevenue} onChange={(e) => setShowPercentOfRevenue(e.target.checked)} />
                <span>{rp.pctDuCa}</span>
              </label>
            </div>
            <button
              type="button"
              onClick={() => toggleFav(tab)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Star className={`w-3.5 h-3.5 ${favorites.includes(tab) ? 'fill-amber-400 text-amber-500' : 'text-slate-400'}`} />
              <span>{favorites.includes(tab) ? rp.rapportFavori : rp.ajouterFavoris}</span>
            </button>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-500 font-semibold flex items-center gap-1 mr-1">
                <Bookmark className="w-3.5 h-3.5" /> {rp.vuesMemorisees}
              </span>
              {(company.savedReports || []).map((v) => (
                <span
                  key={v.id}
                  className="inline-flex items-center rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                >
                  <button
                    type="button"
                    onClick={() => {
                      definirSousOnglet(v.reportTab);
                      setStartDate(v.startDate);
                      setEndDate(v.endDate);
                      setCostCenterId(v.costCenterId || '');
                      setLocationId(v.locationId || '');
                      setComparePrior(v.comparePrior);
                      setShowPercentOfRevenue(Boolean(v.showPercentOfRevenue));
                    }}
                    className="px-2 py-1 hover:text-emerald-700 dark:hover:text-emerald-400 font-medium cursor-pointer"
                  >
                    {v.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => supprimerVueRapport(v.id)}
                    title={rp.supprimerVue}
                    className="px-1.5 py-1 text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <input
                value={newViewName}
                onChange={(e) => setNewViewName(e.target.value)}
                placeholder={rp.nomVuePlaceholder}
                className="w-40 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <BoutonSecondaire
                onClick={() => {
                  const name =
                    newViewName.trim() ||
                    t('rapports.vueParDefaut', '', { tab, date: formaterDateFr(endDate) });
                  const reportTab: VueRapportEnregistree['reportTab'] =
                    tab === 'bilan' ||
                    tab === 'tresorerie' ||
                    tab === 'constructeur' ||
                    tab === 'analytique' ||
                    tab === 'ventes_achats' ||
                    tab === 'pos'
                      ? tab
                      : 'resultat';
                  enregistrerVueRapport({
                    name,
                    reportTab,
                    startDate,
                    endDate,
                    costCenterId: costCenterId || undefined,
                    locationId: locationId || undefined,
                    comparePrior,
                    showPercentOfRevenue,
                  });
                  setNewViewName('');
                }}
              >
                {rp.memoriserVueBtn}
              </BoutonSecondaire>
            </div>
          </div>
        </div>
      </Carte>

      <OngletsSegmentes
        activeTab={tab}
        onChange={(id) => definirSousOnglet(id)}
        tabs={[
          { id: 'resultat', label: rp.tabResultat },
          { id: 'ventes_achats', label: rp.tabVentesAchats },
          { id: 'pos', label: rp.tabAnalytiquePos },
          { id: 'stocks', label: rp.tabStocksValorisation },
          { id: 'bilan', label: rp.tabBilan },
          { id: 'tresorerie', label: rp.tabTresorerie },
          { id: 'analytique', label: rp.tabAnalytique },
          { id: 'constructeur', label: rp.tabConstructeur },
        ]}
      />

      {/* 1. COMPTE DE RÉSULTAT */}
      {tab === 'resultat' && (
        <Carte
          title={rp.resultatTitre}
          subtitle={t('rapports.periodeDuAu', '', {
            debut: formaterDateFr(startDate),
            fin: formaterDateFr(endDate),
          })}
        >
          {pnl.revenueRows.length === 0 && pnl.cogsRows.length === 0 && pnl.expenseRows.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              {rp.aucunProduitCharge}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 text-left">{rp.colRubrique}</th>
                    <th className="py-2 text-right">{rp.colPeriodeActuelle}</th>
                    {showPercentOfRevenue && <th className="py-2 text-right">{rp.colPctCa}</th>}
                    {comparePrior && <th className="py-2 text-right">{rp.colComparatifN1}</th>}
                    {comparePrior && <th className="py-2 text-right">{t('rapports.colEcart', '', { devise: baseCurrency })}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  <tr className="bg-slate-50 dark:bg-slate-950 font-bold">
                    <td className="py-2 px-2" colSpan={pnlColCount}>{rp.produitsExploitation}</td>
                  </tr>
                  {pnl.revenueRows.map((r) => {
                    const prev = pnlPrior.revenueRows.find((x) => x.accountId === r.accountId)?.netBalanceCents || 0;
                    return (
                      <tr
                        key={r.accountId}
                        onClick={() => definirCompteDetailId(r.accountId)}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                      >
                        <td className="py-2 pl-4">
                          <span className="font-mono text-emerald-700 dark:text-emerald-400 mr-2">{r.code}</span>
                          {r.name}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums">{formaterMontant(r.netBalanceCents, baseCurrency)}</td>
                        {showPercentOfRevenue && <td className="py-2 text-right font-mono tabular-nums text-slate-500">{pctCa(r.netBalanceCents)}</td>}
                        {comparePrior && <td className="py-2 text-right font-mono tabular-nums text-slate-500">{formaterMontant(prev, baseCurrency)}</td>}
                        {comparePrior && <td className="py-2 text-right font-mono tabular-nums text-slate-500">{formatVariance(r.netBalanceCents, prev)}</td>}
                      </tr>
                    );
                  })}
                  <tr className="font-bold border-t border-slate-300 dark:border-slate-700">
                    <td className="py-2 px-2">{rp.totalProduits}</td>
                    <td className="py-2 text-right font-mono tabular-nums">{formaterMontant(pnl.totalRevenueCents, baseCurrency)}</td>
                    {showPercentOfRevenue && <td className="py-2 text-right font-mono tabular-nums">100.0 %</td>}
                    {comparePrior && <td className="py-2 text-right font-mono tabular-nums text-slate-500">{formaterMontant(pnlPrior.totalRevenueCents, baseCurrency)}</td>}
                    {comparePrior && <td className="py-2 text-right font-mono tabular-nums text-slate-500">{formatVariance(pnl.totalRevenueCents, pnlPrior.totalRevenueCents)}</td>}
                  </tr>

                  <tr className="bg-slate-50 dark:bg-slate-950 font-bold">
                    <td className="py-2 px-2" colSpan={pnlColCount}>{rp.coutVentesMarge}</td>
                  </tr>
                  {pnl.cogsRows.map((r) => {
                    const prev = pnlPrior.cogsRows.find((x) => x.accountId === r.accountId)?.netBalanceCents || 0;
                    return (
                      <tr
                        key={r.accountId}
                        onClick={() => definirCompteDetailId(r.accountId)}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                      >
                        <td className="py-2 pl-4">
                          <span className="font-mono text-emerald-700 dark:text-emerald-400 mr-2">{r.code}</span>
                          {r.name}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums">{formaterMontant(r.netBalanceCents, baseCurrency)}</td>
                        {showPercentOfRevenue && <td className="py-2 text-right font-mono tabular-nums text-slate-500">{pctCa(r.netBalanceCents)}</td>}
                        {comparePrior && <td className="py-2 text-right font-mono tabular-nums text-slate-500">{formaterMontant(prev, baseCurrency)}</td>}
                        {comparePrior && <td className="py-2 text-right font-mono tabular-nums text-slate-500">{formatVariance(r.netBalanceCents, prev)}</td>}
                      </tr>
                    );
                  })}
                  <tr className="font-bold bg-emerald-50/50 dark:bg-emerald-950/20">
                    <td className="py-2 px-2">{rp.margeBrute}</td>
                    <td className="py-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">{formaterMontant(pnl.grossProfitCents, baseCurrency)}</td>
                    {showPercentOfRevenue && <td className="py-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">{pctCa(pnl.grossProfitCents)}</td>}
                    {comparePrior && <td className="py-2 text-right font-mono tabular-nums text-slate-500">{formaterMontant(pnlPrior.grossProfitCents, baseCurrency)}</td>}
                    {comparePrior && <td className="py-2 text-right font-mono tabular-nums text-slate-500">{formatVariance(pnl.grossProfitCents, pnlPrior.grossProfitCents)}</td>}
                  </tr>

                  <tr className="bg-slate-50 dark:bg-slate-950 font-bold">
                    <td className="py-2 px-2" colSpan={pnlColCount}>{rp.chargesExploitation}</td>
                  </tr>
                  {pnl.expenseRows.map((r) => {
                    const prev = pnlPrior.expenseRows.find((x) => x.accountId === r.accountId)?.netBalanceCents || 0;
                    return (
                      <tr
                        key={r.accountId}
                        onClick={() => definirCompteDetailId(r.accountId)}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                      >
                        <td className="py-2 pl-4">
                          <span className="font-mono text-emerald-700 dark:text-emerald-400 mr-2">{r.code}</span>
                          {r.name}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums">{formaterMontant(r.netBalanceCents, baseCurrency)}</td>
                        {showPercentOfRevenue && <td className="py-2 text-right font-mono tabular-nums text-slate-500">{pctCa(r.netBalanceCents)}</td>}
                        {comparePrior && <td className="py-2 text-right font-mono tabular-nums text-slate-500">{formaterMontant(prev, baseCurrency)}</td>}
                        {comparePrior && <td className="py-2 text-right font-mono tabular-nums text-slate-500">{formatVariance(r.netBalanceCents, prev)}</td>}
                      </tr>
                    );
                  })}
                  <tr className="font-bold border-t-2 border-slate-300 dark:border-slate-700 text-sm">
                    <td className="py-3 px-2">{rp.resultatNetPeriode}</td>
                    <td className={`py-3 text-right font-mono tabular-nums ${pnl.netIncomeCents >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'}`}>
                      {formaterMontant(pnl.netIncomeCents, baseCurrency)}
                    </td>
                    {showPercentOfRevenue && <td className="py-3 text-right font-mono tabular-nums">{pctCa(pnl.netIncomeCents)}</td>}
                    {comparePrior && <td className="py-3 text-right font-mono tabular-nums text-slate-500">{formaterMontant(pnlPrior.netIncomeCents, baseCurrency)}</td>}
                    {comparePrior && <td className="py-3 text-right font-mono tabular-nums text-slate-500">{formatVariance(pnl.netIncomeCents, pnlPrior.netIncomeCents)}</td>}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </Carte>
      )}

      {/* 2. BILAN COMPTABLE */}
      {tab === 'bilan' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-4 h-4" />
            {balanceSheet.isBalanced
              ? t('rapports.bilanEquilibre', '', {
                  date: formaterDateFr(endDate),
                  montant: formaterMontant(balanceSheet.totalAssetsCents, baseCurrency),
                })
              : t('rapports.bilanEcart', '', {
                  montant: formaterMontant(balanceSheet.discrepancyCents, baseCurrency),
                })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Carte title={rp.actifTitre}>
              <div className="space-y-3 text-xs">
                <div className="font-bold text-slate-500">{rp.actifCourant}</div>
                {balanceSheet.currentAssets.map((r) => (
                  <button
                    key={r.accountId}
                    type="button"
                    onClick={() => definirCompteDetailId(r.accountId)}
                    className="w-full flex justify-between py-1 hover:bg-slate-50 dark:hover:bg-slate-800/50 px-1 rounded cursor-pointer"
                  >
                    <span><span className="font-mono text-emerald-700 dark:text-emerald-400 mr-1.5">{r.code}</span>{r.name}</span>
                    <span className="font-mono tabular-nums">{formaterMontant(r.netBalanceCents, baseCurrency)}</span>
                  </button>
                ))}
                <div className="font-bold text-slate-500 pt-2 border-t border-slate-200 dark:border-slate-800">{rp.actifImmobilise}</div>
                {balanceSheet.fixedAssets.map((r) => (
                  <button
                    key={r.accountId}
                    type="button"
                    onClick={() => definirCompteDetailId(r.accountId)}
                    className="w-full flex justify-between py-1 hover:bg-slate-50 dark:hover:bg-slate-800/50 px-1 rounded cursor-pointer"
                  >
                    <span><span className="font-mono text-emerald-700 dark:text-emerald-400 mr-1.5">{r.code}</span>{r.name}</span>
                    <span className="font-mono tabular-nums">{formaterMontant(r.netBalanceCents, baseCurrency)}</span>
                  </button>
                ))}
                <div className="pt-3 border-t-2 border-slate-300 dark:border-slate-700 flex justify-between font-bold text-sm">
                  <span>{rp.totalActif}</span>
                  <span className="font-mono">{formaterMontant(balanceSheet.totalAssetsCents, baseCurrency)}</span>
                </div>
              </div>
            </Carte>

            <Carte title={rp.passifCapitauxTitre}>
              <div className="space-y-3 text-xs">
                <div className="font-bold text-slate-500">{rp.passifCourant}</div>
                {balanceSheet.currentLiabilities.map((r) => (
                  <button
                    key={r.accountId}
                    type="button"
                    onClick={() => definirCompteDetailId(r.accountId)}
                    className="w-full flex justify-between py-1 hover:bg-slate-50 dark:hover:bg-slate-800/50 px-1 rounded cursor-pointer"
                  >
                    <span><span className="font-mono text-emerald-700 dark:text-emerald-400 mr-1.5">{r.code}</span>{r.name}</span>
                    <span className="font-mono tabular-nums">{formaterMontant(r.netBalanceCents, baseCurrency)}</span>
                  </button>
                ))}
                <div className="font-bold text-slate-500 pt-2 border-t border-slate-200 dark:border-slate-800">{rp.passifNonCourant}</div>
                {balanceSheet.nonCurrentLiabilities.map((r) => (
                  <button
                    key={r.accountId}
                    type="button"
                    onClick={() => definirCompteDetailId(r.accountId)}
                    className="w-full flex justify-between py-1 hover:bg-slate-50 dark:hover:bg-slate-800/50 px-1 rounded cursor-pointer"
                  >
                    <span><span className="font-mono text-emerald-700 dark:text-emerald-400 mr-1.5">{r.code}</span>{r.name}</span>
                    <span className="font-mono tabular-nums">{formaterMontant(r.netBalanceCents, baseCurrency)}</span>
                  </button>
                ))}
                <div className="font-bold text-slate-500 pt-2 border-t border-slate-200 dark:border-slate-800">{rp.capitauxPropres}</div>
                {balanceSheet.equityRows.map((r) => (
                  <div key={r.accountId} className="flex justify-between py-1 px-1">
                    <span><span className="font-mono text-emerald-700 dark:text-emerald-400 mr-1.5">{r.code}</span>{r.name}</span>
                    <span className="font-mono tabular-nums">{formaterMontant(r.netBalanceCents, baseCurrency)}</span>
                  </div>
                ))}
                <div className="flex justify-between py-1 px-1 font-semibold text-emerald-700 dark:text-emerald-400">
                  <span>{rp.resultatNetCumule}</span>
                  <span className="font-mono tabular-nums">{formaterMontant(balanceSheet.currentNetIncomeCents, baseCurrency)}</span>
                </div>
                <div className="pt-3 border-t-2 border-slate-300 dark:border-slate-700 flex justify-between font-bold text-sm">
                  <span>{rp.totalPassifCapitaux}</span>
                  <span className="font-mono">{formaterMontant(balanceSheet.totalLiabilitiesAndEquityCents, baseCurrency)}</span>
                </div>
              </div>
            </Carte>
          </div>
        </div>
      )}

      {/* 3. TABLEAU DES FLUX DE TRÉSORERIE */}
      {tab === 'tresorerie' && (
        <Carte
          title={rp.fluxTitre}
          subtitle={t('rapports.duAu', '', {
            debut: formaterDateFr(startDate),
            fin: formaterDateFr(endDate),
          })}
        >
          <div className="space-y-2 text-xs max-w-2xl">
            <div className="flex justify-between py-1.5">
              <span>{rp.resultatNetComptable}</span>
              <span className="font-mono font-semibold">{formaterMontant(cashFlow.netIncomeCents, baseCurrency)}</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span>{rp.dotationsAmortissements}</span>
              <span className="font-mono">{formaterMontant(cashFlow.depreciationAddBackCents, baseCurrency)}</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span>{rp.varCreances}</span>
              <span className="font-mono">{formaterMontant(cashFlow.arChangeCents, baseCurrency)}</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span>{rp.varStocks}</span>
              <span className="font-mono">{formaterMontant(cashFlow.inventoryChangeCents, baseCurrency)}</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span>{rp.varDettes}</span>
              <span className="font-mono">{formaterMontant(cashFlow.apAndTaxChangeCents, baseCurrency)}</span>
            </div>
            <div className="flex justify-between py-2 border-t border-slate-200 dark:border-slate-800 font-bold">
              <span>{rp.fluxExploitation}</span>
              <span className="font-mono">{formaterMontant(cashFlow.operatingCashFlowCents, baseCurrency)}</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span>{rp.fluxInvestissement}</span>
              <span className="font-mono">{formaterMontant(cashFlow.investingCashFlowCents, baseCurrency)}</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span>{rp.fluxFinancement}</span>
              <span className="font-mono">{formaterMontant(cashFlow.financingCashFlowCents, baseCurrency)}</span>
            </div>
            <div className="flex justify-between py-2 border-t border-slate-200 dark:border-slate-800">
              <span>{rp.tresorerieOuverture}</span>
              <span className="font-mono">{formaterMontant(cashFlow.openingCashCents, baseCurrency)}</span>
            </div>
            <div className="flex justify-between py-2.5 border-t-2 border-slate-300 dark:border-slate-700 font-bold text-sm text-emerald-700 dark:text-emerald-400">
              <span>{rp.tresorerieCloture}</span>
              <span className="font-mono">{formaterMontant(cashFlow.endingCashCents, baseCurrency)}</span>
            </div>
          </div>
        </Carte>
      )}

      {/* 3B. ANALYTIQUE PAR SUCCURSALE & CLASSE */}
      {tab === 'analytique' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Carte
            title={rp.rentabiliteSuccursale}
            subtitle={t('rapports.duAu', '', {
              debut: formaterDateFr(startDate),
              fin: formaterDateFr(endDate),
            })}
          >
            {locationBreakdowns.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">{rp.aucuneSuccursale}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2 text-left">{rp.colSuccursale}</th>
                      <th className="py-2 text-right">{rp.colProduits}</th>
                      <th className="py-2 text-right">{rp.colMargeBrute}</th>
                      <th className="py-2 text-right">{rp.colResultatNet}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {locationBreakdowns.map(({ loc, pnl: lp }) => (
                      <tr key={loc.id}>
                        <td className="py-2.5 font-medium">
                          <span className="font-mono text-emerald-700 dark:text-emerald-400 mr-1.5">{loc.code}</span>
                          {loc.name}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(lp.totalRevenueCents, baseCurrency)}</td>
                        <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(lp.grossProfitCents, baseCurrency)}</td>
                        <td className={`py-2.5 text-right font-mono tabular-nums font-bold ${lp.netIncomeCents >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                          {formaterMontant(lp.netIncomeCents, baseCurrency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Carte>

          <Carte
            title={rp.rentabiliteCentre}
            subtitle={t('rapports.duAu', '', {
              debut: formaterDateFr(startDate),
              fin: formaterDateFr(endDate),
            })}
          >
            {costCenterBreakdowns.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">{rp.aucunCentre}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2 text-left">{rp.colCentre}</th>
                      <th className="py-2 text-right">{rp.colProduits}</th>
                      <th className="py-2 text-right">{rp.colMargeBrute}</th>
                      <th className="py-2 text-right">{rp.colResultatNet}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {costCenterBreakdowns.map(({ cc, pnl: cp }) => (
                      <tr key={cc.id}>
                        <td className="py-2.5 font-medium">
                          <span className="font-mono text-emerald-700 dark:text-emerald-400 mr-1.5">{cc.code}</span>
                          {cc.name}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(cp.totalRevenueCents, baseCurrency)}</td>
                        <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(cp.grossProfitCents, baseCurrency)}</td>
                        <td className={`py-2.5 text-right font-mono tabular-nums font-bold ${cp.netIncomeCents >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                          {formaterMontant(cp.netIncomeCents, baseCurrency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Carte>
        </div>
      )}

      {/* 4. CONSTRUCTEUR DE RAPPORTS PERSONNALISÉS */}
      {tab === 'constructeur' && (
        <div className="space-y-4">
          <Carte title={rp.colonnesTitre}>
            <div className="flex flex-wrap gap-4 text-xs">
              {(
                [
                  ['code', rp.colOptCode],
                  ['nature', rp.colOptNature],
                  ['debit', rp.colOptDebit],
                  ['credit', rp.colOptCredit],
                  ['net', rp.colOptNet],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={customCols[key]}
                    onChange={(e) => setCustomCols((prev) => ({ ...prev, [key]: e.target.checked }))}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </Carte>

          <Carte>
            {tb.rows.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                {rp.aucuneEcriturePlage}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      {customCols.code && <th className="py-2 text-left">{rp.colCode}</th>}
                      <th className="py-2 text-left">{rp.colCompte}</th>
                      {customCols.nature && <th className="py-2 text-left">{rp.colNature}</th>}
                      {customCols.debit && <th className="py-2 text-right">{rp.colDebit}</th>}
                      {customCols.credit && <th className="py-2 text-right">{rp.colCredit}</th>}
                      {customCols.net && <th className="py-2 text-right">{rp.colSoldeNet}</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {tb.rows.map((r) => (
                      <tr
                        key={r.accountId}
                        onClick={() => definirCompteDetailId(r.accountId)}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                      >
                        {customCols.code && <td className="py-2 font-mono text-emerald-700 dark:text-emerald-400">{r.code}</td>}
                        <td className="py-2 font-medium">{r.name}</td>
                        {customCols.nature && <td className="py-2 capitalize text-slate-500">{r.nature}</td>}
                        {customCols.debit && <td className="py-2 text-right font-mono tabular-nums">{formaterMontant(r.totalDebitCents, baseCurrency, false)}</td>}
                        {customCols.credit && <td className="py-2 text-right font-mono tabular-nums">{formaterMontant(r.totalCreditCents, baseCurrency, false)}</td>}
                        {customCols.net && <td className="py-2 text-right font-mono tabular-nums font-bold">{formaterMontant(r.netBalanceCents, baseCurrency)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Carte>
        </div>
      )}

      {/* 5. VENTES & ACHATS (PAR ARTICLE, CATÉGORIE, CLIENT / FOURNISSEUR) */}
      {tab === 'ventes_achats' && (
        <SectionVentesAchatsRapports
          resultat={operationalReports}
          flux={opFlux}
          onChangeFlux={setOpFlux}
          vue={opVue}
          onChangeVue={setOpVue}
          includePos={opIncludePos}
          onChangeIncludePos={setOpIncludePos}
          recherche={opRecherche}
          onChangeRecherche={setOpRecherche}
          baseCurrency={baseCurrency}
          startDate={startDate}
          endDate={endDate}
        />
      )}

      {/* 6. ANALYTIQUE POS (CAISSIERS, MODES, PANIER MOYEN, RAPPORTS Z) */}
      {tab === 'pos' && (
        <SectionAnalytiquePosRapports
          resultat={posAnalytics}
          baseCurrency={baseCurrency}
          startDate={startDate}
          endDate={endDate}
        />
      )}

      {/* 7. VALORISATION STOCKS CMUP, MARQUES, RÉAPPRO & EXPIRATIONS FEFO */}
      {tab === 'stocks' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Carte title={rp.stockKpiValeurCmup}>
              <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {formaterMontant(stockValuation.totalCostValueCents, baseCurrency)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {t('rapports.stockKpiArticlesSuivis', '', { count: stockValuation.totalTrackedCount })}
              </div>
            </Carte>
            <Carte title={rp.stockKpiValeurVente}>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formaterMontant(stockValuation.totalRetailValueCents, baseCurrency)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {t('rapports.stockKpiUnitesDispo', '', {
                  dispo: stockValuation.totalAvailableUnits,
                  reserve: stockValuation.totalReservedUnits,
                })}
              </div>
            </Carte>
            <Carte title={rp.stockKpiAlertesReappro}>
              <div className="text-xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                {stockValuation.lowStockCount + stockValuation.outOfStockCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {t('rapports.stockKpiDetailReappro', '', {
                  rupture: stockValuation.outOfStockCount,
                  bas: stockValuation.lowStockCount,
                })}
              </div>
            </Carte>
            <Carte title={rp.stockKpiLotsFefo}>
              <div className="text-xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
                {stockValuation.expiredLotsCount + stockValuation.expiringSoonLotsCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {t('rapports.stockKpiDetailLots', '', {
                  expires: stockValuation.expiredLotsCount,
                  bientot: stockValuation.expiringSoonLotsCount,
                })}
              </div>
            </Carte>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Carte title={rp.stockParCategorieTitre}>
              {stockValuation.byCategory.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500">{rp.stockAucunArticle}</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 text-left">{rp.colCategorie}</th>
                        <th className="py-2 text-right">{rp.colNbArticles}</th>
                        <th className="py-2 text-right">{rp.colQte}</th>
                        <th className="py-2 text-right">{rp.stockColValeur}</th>
                        <th className="py-2 text-right">{rp.colPartPct}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {stockValuation.byCategory.map((c) => (
                        <tr key={c.category}>
                          <td className="py-2 font-medium">{c.category}</td>
                          <td className="py-2 text-right font-mono">{c.productCount}</td>
                          <td className="py-2 text-right font-mono">{c.stockUnits}</td>
                          <td className="py-2 text-right font-mono font-semibold">{formaterMontant(c.totalValueCents, baseCurrency)}</td>
                          <td className="py-2 text-right font-mono">{c.sharePercent.toFixed(1)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Carte>

            <Carte title={rp.stockParMarqueTitre}>
              {stockValuation.byBrand.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500">{rp.stockAucunArticle}</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 text-left">{rp.stockColMarque}</th>
                        <th className="py-2 text-right">{rp.colNbArticles}</th>
                        <th className="py-2 text-right">{rp.colQte}</th>
                        <th className="py-2 text-right">{rp.stockColValeur}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {stockValuation.byBrand.map((b) => (
                        <tr key={b.brand}>
                          <td className="py-2 font-medium">{b.brand}</td>
                          <td className="py-2 text-right font-mono">{b.productCount}</td>
                          <td className="py-2 text-right font-mono">{b.stockUnits}</td>
                          <td className="py-2 text-right font-mono font-semibold">{formaterMontant(b.totalValueCents, baseCurrency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Carte>
          </div>

          {stockValuation.expiringLots.length > 0 && (
            <Carte title={rp.stockLotsFefoTitre}>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2 text-left">{rp.stockColLot}</th>
                      <th className="py-2 text-left">{rp.colArticle}</th>
                      <th className="py-2 text-left">{rp.stockColExpiration}</th>
                      <th className="py-2 text-right">{rp.colQte}</th>
                      <th className="py-2 text-right">{rp.stockColValeur}</th>
                      <th className="py-2 text-right">{rp.stockColStatut}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {stockValuation.expiringLots.map((l) => (
                      <tr key={l.lotId}>
                        <td className="py-2 font-mono font-semibold">{l.batchNumber}</td>
                        <td className="py-2">{l.productName} <span className="font-mono text-slate-400">({l.sku})</span></td>
                        <td className="py-2 font-mono">{formaterDateFr(l.expiryDate)}</td>
                        <td className="py-2 text-right font-mono">{l.qty}</td>
                        <td className="py-2 text-right font-mono">{formaterMontant(l.valueCents, baseCurrency)}</td>
                        <td className="py-2 text-right">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              l.severity === 'expire'
                                ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                : l.severity === 'bientot'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                  : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            }`}
                          >
                            {l.severity === 'expire'
                              ? rp.stockStatutExpire
                              : l.severity === 'bientot'
                                ? t('rapports.stockStatutJours', '', { days: l.daysRemaining })
                                : t('rapports.stockStatutJours', '', { days: l.daysRemaining })}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Carte>
          )}

          <Carte title={rp.stockDetailValorisationTitre}>
            {stockValuation.items.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">{rp.stockAucunArticle}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-2 text-left">{rp.colSkuCode}</th>
                      <th className="py-2 text-left">{rp.colArticle}</th>
                      <th className="py-2 text-left">{rp.colCategorie}</th>
                      <th className="py-2 text-right">{rp.colQte}</th>
                      <th className="py-2 text-right">{rp.stockColReserve}</th>
                      <th className="py-2 text-right">{rp.stockColDisponible}</th>
                      <th className="py-2 text-right">{rp.stockColCmup}</th>
                      <th className="py-2 text-right">{rp.stockColValeur}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {stockValuation.items.map((item) => (
                      <tr key={item.productId}>
                        <td className="py-2 font-mono">{item.sku}</td>
                        <td className="py-2 font-medium">{item.name}</td>
                        <td className="py-2 text-slate-500">{item.category}</td>
                        <td className="py-2 text-right font-mono">{item.stockQty} {item.unit}</td>
                        <td className="py-2 text-right font-mono text-slate-500">{item.reservedQty}</td>
                        <td className={`py-2 text-right font-mono font-semibold ${item.status === 'rupture' ? 'text-rose-600' : item.status === 'bas' ? 'text-amber-600' : ''}`}>
                          {item.availableQty}
                        </td>
                        <td className="py-2 text-right font-mono">{formaterMontant(item.unitCostCents, baseCurrency)}</td>
                        <td className="py-2 text-right font-mono font-bold">{formaterMontant(item.totalValueCents, baseCurrency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Carte>
        </div>
      )}
    </div>
  );
}
