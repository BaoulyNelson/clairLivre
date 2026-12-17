// ============================================================================
// MODULE 3.5 — COMPTABILITÉ, PLAN COMPTABLE, JOURNAL, CLÔTURE, IMMOS, BUDGETS & STOCKS
// ============================================================================

import React, { useMemo, useState } from 'react';
import {
  Lock,
  Plus,
  RotateCcw,
  Unlock,
} from 'lucide-react';
import {
  PanneauBudgetsEtPrevisionnel,
  PanneauStocksAvances,
} from '../composants/comptabilite/SectionStocksEtBudgets';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  EntetePage,
  Modale,
  OngletsSegmentes,
  TableauDonnees,
} from '../composants/interface/ComposantsCommuns';
import { obtenirDecimalesDevise } from '../configuration/devises';
import { obtenirPackPays } from '../configuration/packsPays';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import {
  calculerBalanceGenerale,
  calculerCompteResultat,
  identifiantSuivantMoteur,
} from '../moteur/moteurComptable';
import type { CompteComptable, NatureCompte, TypeCompte } from '../types/comptabilite';
import { utiliserTraduction } from '../traductions';
import { dateDuJourDansFuseau, depuisCentimes, formaterDateFr, formaterMontant, versCentimes } from '../utilitaires/monnaie';

export function PageComptabilite() {
  const {
    obtenirEntrepriseActive,
    activeSubTab,
    definirSousOnglet,
    definirModaleRapide,
    definirCompteDetailId,
    extournerEcriture,
    basculerVerrouillagePeriode,
    enregistrerCompte,
    executerAmortissementImmobilisation,
    cederImmobilisation,
    ajusterStockProduit,
  } = utiliserMagasinApplication();

  const { dict, t } = utiliserTraduction();
  const cDict = dict.comptabilitePage;
  const company = obtenirEntrepriseActive();
  const baseCurrency = company.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(company.settings.timezone);
  const pack = obtenirPackPays(company.settings.countryPackCode || company.settings.countryCode);
  const accountingStandard = company.settings.accountingStandard || pack.accountingStandard;
  const baseStep = obtenirDecimalesDevise(baseCurrency) === 0 ? '1' : '0.01';
  const tab = activeSubTab || 'plan';

  const [journalFilter, setJournalFilter] = useState<string>('tous');
  const [newAccModal, setNewAccModal] = useState(false);
  const [accCode, setAccCode] = useState('');
  const [accName, setAccName] = useState('');
  const [accNature, setAccNature] = useState<NatureCompte>('charges');

  const [stockAdjustTarget, setStockAdjustTarget] = useState<string | null>(null);
  const [stockDelta, setStockDelta] = useState('5');
  const [stockReason, setStockReason] = useState(cDict.modaleStock.motifDefaut);

  const [disposeTargetId, setDisposeTargetId] = useState<string | null>(null);
  const [disposalDate, setDisposalDate] = useState(todayIso);
  const [disposalAmount, setDisposalAmount] = useState('0');
  const [disposalBankId, setDisposalBankId] = useState(company.bankAccounts[0]?.id || '');

  const trialBalance = useMemo(
    () => calculerBalanceGenerale(company.accounts, company.journalEntries),
    [company.accounts, company.journalEntries]
  );

  const balanceMap = useMemo(() => {
    const m = new Map<string, number>();
    trialBalance.rows.forEach((r) => m.set(r.accountId, r.netBalanceCents));
    return m;
  }, [trialBalance]);

  const filteredEntries = useMemo(() => {
    return company.journalEntries
      .filter((e) => (journalFilter === 'tous' ? true : e.journal === journalFilter))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [company.journalEntries, journalFilter]);

  const ytdRange = useMemo(() => {
    const openPeriod = company.fiscalPeriods.find((p) => !p.isLocked) || company.fiscalPeriods[0];
    if (openPeriod) {
      return {
        start: openPeriod.startDate,
        end: openPeriod.endDate < todayIso ? openPeriod.endDate : todayIso,
        fiscalEnd: openPeriod.endDate,
      };
    }
    const year = Number(todayIso.slice(0, 4));
    const month = Number(todayIso.slice(5, 7));
    const startMonth = company.settings.fiscalYearStartMonth || 1;
    const fyStartYear = month >= startMonth ? year : year - 1;
    const start = `${fyStartYear}-${String(startMonth).padStart(2, '0')}-01`;
    const fiscalEnd = new Date(
      Date.UTC(fyStartYear + 1, startMonth - 1, 0)
    )
      .toISOString()
      .slice(0, 10);
    return {
      start,
      end: fiscalEnd < todayIso ? fiscalEnd : todayIso,
      fiscalEnd,
    };
  }, [company.fiscalPeriods, company.settings.fiscalYearStartMonth, todayIso]);

  const ytdPnl = useMemo(
    () => calculerCompteResultat(company.accounts, company.journalEntries, ytdRange.start, ytdRange.end),
    [company.accounts, company.journalEntries, ytdRange]
  );

  const ytdActualByAccount = useMemo(() => {
    const m = new Map<string, number>();
    [...ytdPnl.revenueRows, ...ytdPnl.cogsRows, ...ytdPnl.expenseRows].forEach((r) => {
      m.set(r.accountId, r.netBalanceCents);
    });
    return m;
  }, [ytdPnl]);

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accCode.trim() || !accName.trim()) return;
    const typeMap: Record<NatureCompte, TypeCompte> = {
      actif: 'actif_courant',
      passif: 'passif_courant',
      capitaux: 'capitaux_propres',
      produits: 'produits',
      charges: 'charges_exploitation',
    };
    const newAcc: CompteComptable = {
      id: identifiantSuivantMoteur('acc'),
      code: accCode.trim(),
      name: accName.trim(),
      type: typeMap[accNature],
      nature: accNature,
      normalBalance: accNature === 'actif' || accNature === 'charges' ? 'debit' : 'credit',
      currency: baseCurrency,
      isActive: true,
    };
    const res = await enregistrerCompte(newAcc);
    if (res.ok) {
      setAccCode('');
      setAccName('');
      setNewAccModal(false);
    }
  };

  return (
    <div className="space-y-6">
      <EntetePage
        title={cDict.titre}
        subtitle={t('comptabilitePage.sousTitre', '', { standard: accountingStandard })}
        actions={
          <>
            <BoutonSecondaire onClick={() => setNewAccModal(true)}>
              <Plus className="w-4 h-4" /> {cDict.nouveauCompteBtn}
            </BoutonSecondaire>
            <BoutonPrincipal onClick={() => definirModaleRapide('journal')}>
              <Plus className="w-4 h-4" /> {cDict.ecritureManuelleBtn}
            </BoutonPrincipal>
          </>
        }
      />

      <OngletsSegmentes
        activeTab={tab}
        onChange={(id) => definirSousOnglet(id)}
        tabs={[
          { id: 'plan', label: cDict.onglets.plan, count: company.accounts.length },
          { id: 'journal', label: cDict.onglets.journal, count: company.journalEntries.length },
          { id: 'balance', label: cDict.onglets.balance },
          { id: 'periodes', label: cDict.onglets.periodes, count: company.fiscalPeriods.length },
          { id: 'immo', label: cDict.onglets.immo, count: company.fixedAssets.length },
          { id: 'budgets', label: cDict.onglets.budgets },
          { id: 'stocks', label: cDict.onglets.stocks },
          {
            id: 'centres',
            label: cDict.onglets.centres,
            count: company.costCenters.length + (company.locations?.length || 0),
          },
        ]}
      />

      {/* 1. PLAN COMPTABLE */}
      {tab === 'plan' && (
        <TableauDonnees
          data={company.accounts}
          onRowClick={(a) => definirCompteDetailId(a.id)}
          searchPlaceholder={cDict.plan.recherchePlaceholder}
          searchFilter={(a, q) => a.code.includes(q) || a.name.toLowerCase().includes(q)}
          pageSize={20}
          columns={[
            { key: 'code', header: cDict.plan.colCode, sortValue: (a) => a.code, render: (a) => <span className="font-mono font-bold text-xs text-emerald-700 dark:text-emerald-400">{a.code}</span> },
            { key: 'name', header: cDict.plan.colIntitule, sortValue: (a) => a.name, render: (a) => <span className="text-xs font-medium">{a.name}</span> },
            { key: 'nature', header: cDict.plan.colNature, render: (a) => <span className="text-xs text-slate-500">{dict.comptabilite[a.nature] || a.nature}</span> },
            { key: 'curr', header: cDict.plan.colDevise, render: (a) => <span className="font-mono text-xs">{a.currency}</span> },
            {
              key: 'bal',
              header: t('comptabilitePage.plan.colSolde', '', { devise: baseCurrency }),
              align: 'right',
              sortValue: (a) => balanceMap.get(a.id) || 0,
              render: (a) => (
                <span className="text-xs font-semibold">
                  {formaterMontant(balanceMap.get(a.id) || 0, baseCurrency)}
                </span>
              ),
            },
            {
              key: 'act',
              header: cDict.plan.colRegistre,
              align: 'right',
              render: (a) => (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    definirCompteDetailId(a.id);
                  }}
                  className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  {cDict.plan.ouvrir}
                </button>
              ),
            },
          ]}
        />
      )}

      {/* 2. JOURNAL DES OPÉRATIONS */}
      {tab === 'journal' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {(['tous', 'VE', 'AC', 'BQ', 'PA', 'IM', 'OD', 'AN'] as const).map((j) => (
              <button
                key={j}
                type="button"
                onClick={() => setJournalFilter(j)}
                className={`px-3 py-1 rounded-md text-xs font-semibold border cursor-pointer ${
                  journalFilter === j
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border-transparent'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                }`}
              >
                {j === 'tous' ? cDict.journal.tousJournaux : j}
              </button>
            ))}
          </div>

          <TableauDonnees
            data={filteredEntries}
            searchPlaceholder={cDict.journal.recherchePlaceholder}
            searchFilter={(e, q) =>
              e.entryNumber.toLowerCase().includes(q) ||
              e.reference.toLowerCase().includes(q) ||
              e.memo.toLowerCase().includes(q)
            }
            columns={[
              { key: 'num', header: cDict.journal.colNum, render: (e) => <span className="font-mono font-semibold text-xs">{e.entryNumber}</span> },
              { key: 'date', header: cDict.journal.colDate, sortValue: (e) => e.date, render: (e) => <span className="font-mono text-xs">{formaterDateFr(e.date)}</span> },
              { key: 'j', header: cDict.journal.colJnl, render: (e) => <span className="font-mono text-xs font-bold">{e.journal}</span> },
              {
                key: 'memo',
                header: cDict.journal.colLibelle,
                render: (e) => (
                  <div className="text-xs">
                    <div className="font-medium">{e.memo}</div>
                    <div className="text-[11px] text-slate-400">
                      {e.lines.slice(0, 3).map((l) => `${l.accountCode} (${l.debitCents > 0 ? cDict.journal.debitCourt : cDict.journal.creditCourt})`).join(' · ')}
                    </div>
                  </div>
                ),
              },
              {
                key: 'amt',
                header: cDict.journal.colTotal,
                align: 'right',
                render: (e) => (
                  <span className="text-xs font-semibold">
                    {formaterMontant(e.lines.reduce((s, l) => s + l.debitCents, 0), baseCurrency)}
                  </span>
                ),
              },
              { key: 'st', header: cDict.journal.colStatut, render: (e) => <BadgeStatut status={e.status} /> },
              {
                key: 'act',
                header: cDict.journal.colAction,
                align: 'right',
                render: (e) =>
                  e.status === 'validée' ? (
                    <button
                      type="button"
                      onClick={() => void extournerEcriture(e.id, cDict.journal.motifContrePassation)}
                      className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-red-600 cursor-pointer"
                      title={cDict.journal.extournerTitre}
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> {cDict.journal.extournerBtn}
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-400">{cDict.journal.extournee}</span>
                  ),
              },
            ]}
          />
        </div>
      )}

      {/* 3. BALANCE GÉNÉRALE */}
      {tab === 'balance' && (
        <Carte
          title={cDict.balance.titre}
          subtitle={
            trialBalance.isBalanced
              ? cDict.balance.equilibree
              : cDict.balance.desequilibree
          }
        >
          {trialBalance.rows.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              {cDict.balance.aucunMouvement}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 text-left">{cDict.balance.colCompte}</th>
                    <th className="py-2 text-right">{cDict.balance.colTotalDebits}</th>
                    <th className="py-2 text-right">{cDict.balance.colTotalCredits}</th>
                    <th className="py-2 text-right">{cDict.balance.colSoldeDebiteur}</th>
                    <th className="py-2 text-right">{cDict.balance.colSoldeCrediteur}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {trialBalance.rows.map((r) => (
                    <tr
                      key={r.accountId}
                      onClick={() => definirCompteDetailId(r.accountId)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                    >
                      <td className="py-2">
                        <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 mr-2">{r.code}</span>
                        <span>{r.name}</span>
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums">{formaterMontant(r.totalDebitCents, baseCurrency, false)}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{formaterMontant(r.totalCreditCents, baseCurrency, false)}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{r.debitBalanceCents > 0 ? formaterMontant(r.debitBalanceCents, baseCurrency, false) : '—'}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{r.creditBalanceCents > 0 ? formaterMontant(r.creditBalanceCents, baseCurrency, false) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-300 dark:border-slate-700 font-bold">
                    <td className="py-2.5">{cDict.balance.totauxGeneraux}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(trialBalance.totalDebitCents, baseCurrency)}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(trialBalance.totalCreditCents, baseCurrency)}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(trialBalance.totalDebitBalanceCents, baseCurrency)}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(trialBalance.totalCreditBalanceCents, baseCurrency)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </Carte>
      )}

      {/* 4. CLÔTURE ET VERROUILLAGE DES PÉRIODES */}
      {tab === 'periodes' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {company.fiscalPeriods.map((fp) => (
            <Carte key={fp.id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-sm">{fp.name}</div>
                  <div className="text-xs text-slate-500 font-mono mt-0.5">
                    {formaterDateFr(fp.startDate)} → {formaterDateFr(fp.endDate)}
                  </div>
                </div>
                {fp.isLocked ? (
                  <Lock className="w-5 h-5 text-red-600 shrink-0" />
                ) : (
                  <Unlock className="w-5 h-5 text-emerald-600 shrink-0" />
                )}
              </div>
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                <span className={fp.isLocked ? 'text-red-600 font-semibold' : 'text-emerald-600 font-semibold'}>
                  {fp.isLocked ? cDict.periodes.verrouilleeTexte : cDict.periodes.ouverteTexte}
                </span>
                <BoutonSecondaire onClick={() => void basculerVerrouillagePeriode(fp.id)}>
                  {fp.isLocked ? cDict.periodes.deverrouiller : cDict.periodes.verrouiller}
                </BoutonSecondaire>
              </div>
            </Carte>
          ))}
        </div>
      )}

      {/* 5. IMMOBILISATIONS & AMORTISSEMENTS */}
      {tab === 'immo' && (
        <TableauDonnees
          data={company.fixedAssets}
          emptyTitle={cDict.immo.videTitre}
          emptyDescription={cDict.immo.videDesc}
          columns={[
            { key: 'code', header: cDict.immo.colCode, render: (a) => <span className="font-mono text-xs font-bold">{a.code}</span> },
            {
              key: 'name',
              header: cDict.immo.colImmo,
              render: (a) => (
                <div>
                  <div className="text-xs font-semibold">{a.name}</div>
                  <div className="text-[11px] text-slate-400">
                    {a.category} · {t('comptabilitePage.immo.methodeDuree', '', { methode: a.method, ans: a.usefulLifeYears })}
                  </div>
                </div>
              ),
            },
            { key: 'acq', header: cDict.immo.colValeurBrute, align: 'right', render: (a) => <span className="text-xs tabular-nums">{formaterMontant(a.acquisitionCostCents, baseCurrency)}</span> },
            { key: 'acc', header: cDict.immo.colAmortCumules, align: 'right', render: (a) => <span className="text-xs text-slate-500 tabular-nums">{formaterMontant(a.accumulatedDepCents, baseCurrency)}</span> },
            { key: 'vnc', header: cDict.immo.colVnc, align: 'right', render: (a) => <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">{formaterMontant(a.acquisitionCostCents - a.accumulatedDepCents, baseCurrency)}</span> },
            { key: 'st', header: cDict.immo.colStatut, render: (a) => <BadgeStatut status={a.status === 'cédée' ? 'annulée' : 'actif'} /> },
            {
              key: 'act',
              header: cDict.immo.colOperations,
              align: 'right',
              render: (a) =>
                a.status === 'en_service' ? (
                  <div className="flex items-center justify-end gap-1.5">
                    <BoutonSecondaire onClick={() => void executerAmortissementImmobilisation(a.id, todayIso)}>
                      {cDict.immo.amortirMois}
                    </BoutonSecondaire>
                    <BoutonSecondaire
                      onClick={() => {
                        setDisposeTargetId(a.id);
                        setDisposalAmount(String(depuisCentimes(a.acquisitionCostCents - a.accumulatedDepCents, baseCurrency)));
                        setDisposalBankId(company.bankAccounts[0]?.id || '');
                      }}
                    >
                      {cDict.immo.ceder}
                    </BoutonSecondaire>
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-400">
                    {t('comptabilitePage.immo.cedeeLe', '', { date: formaterDateFr(a.disposalDate || '') })}
                  </span>
                ),
            },
          ]}
        />
      )}

      {/* 6. BUDGETS VS RÉEL & PRÉVISIONNEL 90 JOURS */}
      {tab === 'budgets' && (
        <PanneauBudgetsEtPrevisionnel
          ytdActualByAccount={ytdActualByAccount}
          ytdRange={ytdRange}
        />
      )}

      {/* 7. STOCKS, KITS & ENTREPÔTS */}
      {tab === 'stocks' && (
        <PanneauStocksAvances onSingleAdjust={(productId) => setStockAdjustTarget(productId)} />
      )}

      {/* 8. CENTRES DE COÛTS & SUCCURSALES */}
      {tab === 'centres' && (
        <div className="space-y-4">
          <Carte title={cDict.centres.titreCentres}>
            <TableauDonnees
              data={company.costCenters}
              columns={[
                { key: 'code', header: cDict.centres.colCode, render: (c) => <span className="font-mono text-xs font-bold">{c.code}</span> },
                { key: 'name', header: cDict.centres.colNomCentre, render: (c) => <span className="text-xs font-semibold">{c.name}</span> },
                { key: 'type', header: cDict.centres.colType, render: (c) => <span className="text-xs">{cDict.centres.types[c.type] || c.type}</span> },
                { key: 'st', header: cDict.centres.colStatut, render: (c) => <BadgeStatut status={c.isActive ? 'actif' : 'brouillon'} /> },
              ]}
            />
          </Carte>

          <Carte title={cDict.centres.titreSuccursales}>
            {(company.locations || []).length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                {cDict.centres.aucuneSuccursale}
              </div>
            ) : (
              <TableauDonnees
                data={company.locations || []}
                columns={[
                  { key: 'code', header: cDict.centres.colCode, render: (l) => <span className="font-mono text-xs font-bold">{l.code}</span> },
                  { key: 'name', header: cDict.centres.colSuccursale, render: (l) => <span className="text-xs font-semibold">{l.name}</span> },
                  { key: 'city', header: cDict.centres.colVille, render: (l) => <span className="text-xs">{l.city}</span> },
                  { key: 'st', header: cDict.centres.colStatut, render: (l) => <BadgeStatut status={l.isActive ? 'actif' : 'brouillon'} /> },
                ]}
              />
            )}
          </Carte>
        </div>
      )}

      {/* Modale nouveau compte comptable */}
      <Modale open={newAccModal} onClose={() => setNewAccModal(false)} title={cDict.modaleCompte.titre} maxWidthClass="max-w-md">
        <form onSubmit={handleCreateAccount} className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">{cDict.modaleCompte.numeroLabel}</label>
            <input required value={accCode} onChange={(e) => setAccCode(e.target.value)} placeholder={cDict.modaleCompte.numeroPlaceholder} className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block font-semibold mb-1">{cDict.modaleCompte.intituleLabel}</label>
            <input required value={accName} onChange={(e) => setAccName(e.target.value)} placeholder={cDict.modaleCompte.intitulePlaceholder} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block font-semibold mb-1">{cDict.modaleCompte.natureLabel}</label>
            <select value={accNature} onChange={(e) => setAccNature(e.target.value as NatureCompte)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
              <option value="actif">{cDict.modaleCompte.natActif}</option>
              <option value="passif">{cDict.modaleCompte.natPassif}</option>
              <option value="capitaux">{cDict.modaleCompte.natCapitaux}</option>
              <option value="produits">{cDict.modaleCompte.natProduits}</option>
              <option value="charges">{cDict.modaleCompte.natCharges}</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <BoutonSecondaire onClick={() => setNewAccModal(false)}>{cDict.modaleCompte.annuler}</BoutonSecondaire>
            <BoutonPrincipal type="submit">{cDict.modaleCompte.creer}</BoutonPrincipal>
          </div>
        </form>
      </Modale>

      {/* Modale ajustement de stock */}
      {stockAdjustTarget && (
        <Modale open={true} onClose={() => setStockAdjustTarget(null)} title={cDict.modaleStock.titre} maxWidthClass="max-w-md">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await ajusterStockProduit(stockAdjustTarget, parseInt(stockDelta, 10) || 0, stockReason || cDict.modaleStock.motifDefaut);
              if (res.ok) setStockAdjustTarget(null);
            }}
            className="space-y-3 text-xs"
          >
            <div>
              <label className="block font-semibold mb-1">{cDict.modaleStock.variationLabel}</label>
              <input type="number" value={stockDelta} onChange={(e) => setStockDelta(e.target.value)} className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div>
              <label className="block font-semibold mb-1">{cDict.modaleStock.motifLabel}</label>
              <input value={stockReason} onChange={(e) => setStockReason(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div className="flex justify-end gap-2">
              <BoutonSecondaire onClick={() => setStockAdjustTarget(null)}>{cDict.modaleStock.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit">{cDict.modaleStock.valider}</BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}

      {/* Modale cession d'immobilisation */}
      {disposeTargetId && (
        <Modale
          open={true}
          onClose={() => setDisposeTargetId(null)}
          title={cDict.modaleCession.titre}
          subtitle={cDict.modaleCession.sousTitre}
          maxWidthClass="max-w-md"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await cederImmobilisation({
                assetId: disposeTargetId,
                disposalDate,
                disposalAmountCents: versCentimes(parseFloat(disposalAmount) || 0, baseCurrency),
                bankAccountId: disposalBankId,
              });
              if (res.ok) setDisposeTargetId(null);
            }}
            className="space-y-3 text-xs"
          >
            <div>
              <label className="block font-semibold mb-1">{cDict.modaleCession.dateLabel}</label>
              <input
                type="date"
                required
                value={disposalDate}
                onChange={(e) => setDisposalDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">{t('comptabilitePage.modaleCession.prixLabel', '', { devise: baseCurrency })}</label>
              <input
                type="number"
                min="0"
                step={baseStep}
                value={disposalAmount}
                onChange={(e) => setDisposalAmount(e.target.value)}
                className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">{cDict.modaleCession.compteLabel}</label>
              <select
                value={disposalBankId}
                onChange={(e) => setDisposalBankId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {company.bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>{b.name} ({b.currency})</option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setDisposeTargetId(null)}>{cDict.modaleCession.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit">{cDict.modaleCession.comptabiliser}</BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}
    </div>
  );
}
