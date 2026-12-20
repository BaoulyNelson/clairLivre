// ============================================================================
// MODULE 3.2 — BANQUE, FLUX À CATÉGORISER, RÈGLES, RAPPROCHEMENT & IMPORT
// ============================================================================

import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  CheckCircle2,
  FileSpreadsheet,
  Link2,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Split,
  XCircle,
} from 'lucide-react';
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
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { clientApi } from '../services/clientApi';
import { calculerEtatRapprochementDetaille } from '../moteur/moteurAvance';
import {
  calculerEcartRapprochement,
  calculerSoldeBancaireGrandLivreCentimes,
  identifiantSuivantMoteur,
} from '../moteur/moteurComptable';
import { utiliserTraduction } from '../traductions';
import type { CompteBancaire, TransactionBancaire } from '../types/comptabilite';
import { analyserTableurImporte, genererPdfRapportSimple } from '../utilitaires/exportations';
import { dateDuJourDansFuseau, depuisCentimes, formaterDateFr, formaterMontant, formaterMontantCompact, versCentimes } from '../utilitaires/monnaie';

export function PageBanque() {
  const {
    obtenirEntrepriseActive,
    activeSubTab,
    definirSousOnglet,
    definirModaleRapide,
    categoriserTransactionBancaire,
    rapprocherTransactionAvecDocument,
    ventilerTransactionBancaire,
    exclureTransactionBancaire,
    ajouterRegleBancaire,
    creerRapprochementBancaire,
    basculerPointageTransactionRapprochement,
    mettreAJourSoldeReleveRapprochement,
    finaliserRapprochement,
    rouvrirRapprochement,
    importerTransactionsBancaires,
    emettreCheque,
    afficherNotification,
    initialiserDepuisApi,
  } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const bq = dict.banque;

  const company = obtenirEntrepriseActive();
  const baseCurrency = company.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(company.settings.timezone);
  const tab = activeSubTab || 'flux';

  const [selectedBankId, setSelectedBankId] = useState(company.bankAccounts[0]?.id || '');
  const [txStatusFilter, setTxStatusFilter] = useState<'à_catégoriser' | 'catégorisée' | 'rapprochée' | 'toutes'>('à_catégoriser');
  const [matchTx, setMatchTx] = useState<TransactionBancaire | null>(null);
  const [splitTx, setSplitTx] = useState<TransactionBancaire | null>(null);
  const [splitLines, setSplitLines] = useState<
    { id: string; accountId: string; description: string; amount: string; taxRateId: string }[]
  >([]);
  const [newRecOpen, setNewRecOpen] = useState(false);
  const [newBankOpen, setNewBankOpen] = useState(false);
  const [bankAccountName, setBankAccountName] = useState('');
  const [bankInstitutionName, setBankInstitutionName] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankAccountType, setBankAccountType] = useState<CompteBancaire['type']>('courant');
  const [bankAccountCurrency, setBankAccountCurrency] = useState(baseCurrency);
  const [bankLedgerAccountId, setBankLedgerAccountId] = useState(
    company.accounts.find((account) => account.type === 'banque_caisse')?.id || ''
  );
  const [bankOpeningBalance, setBankOpeningBalance] = useState('0');
  const [newRecDate, setNewRecDate] = useState(todayIso);
  const [newRecEnding, setNewRecEnding] = useState('0');
  const [activeRecId, setActiveRecId] = useState(
    company.bankReconciliations.find((r) => r.status === 'en_cours')?.id ||
      company.bankReconciliations[0]?.id ||
      ''
  );

  // États formulaire règle bancaire
  const [ruleName, setRuleName] = useState('');
  const [ruleContains, setRuleContains] = useState('');
  const [ruleAccId, setRuleAccId] = useState('acc_6130');

  // États import CSV/Excel
  const [importHeaders, setImportHeaders] = useState<string[]>([]);
  const [importRows, setImportRows] = useState<Record<string, string>[]>([]);
  const [colDate, setColDate] = useState('');
  const [colDesc, setColDesc] = useState('');
  const [colAmount, setColAmount] = useState('');

  // États chèque
  const [checkNum, setCheckNum] = useState(`004${15 + company.checks.length}`);
  const [checkPayee, setCheckPayee] = useState('');
  const [checkAmount, setCheckAmount] = useState('');
  const [checkMemo, setCheckMemo] = useState('');

  const selectedBank = company.bankAccounts.find((b) => b.id === selectedBankId) || company.bankAccounts[0];
  const bankCurrency = selectedBank?.currency || baseCurrency;
  const bankStep = obtenirDecimalesDevise(bankCurrency) === 0 ? '1' : '0.01';
  const defaultTaxId = company.taxRates.find((t) => !t.isWithholding)?.id || 'tax_exonere';

  const filteredTxs = useMemo(() => {
    return company.bankTransactions
      .filter((t) => t.bankAccountId === selectedBank?.id)
      .filter((t) => (txStatusFilter === 'toutes' ? true : t.status === txStatusFilter))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [company.bankTransactions, selectedBank, txStatusFilter]);

  const activeRec =
    company.bankReconciliations.find((r) => r.id === activeRecId) || company.bankReconciliations[0];

  const recCalc = useMemo(() => {
    if (!activeRec) return null;
    return calculerEcartRapprochement({
      reconciliation: activeRec,
      transactions: company.bankTransactions,
    });
  }, [activeRec, company.bankTransactions]);

  const recStatement = useMemo(() => {
    if (!activeRec) return null;
    const bank = company.bankAccounts.find((b) => b.id === activeRec.bankAccountId) || selectedBank;
    if (!bank) return null;
    return calculerEtatRapprochementDetaille({
      reconciliation: activeRec,
      bankAccount: bank,
      transactions: company.bankTransactions,
      entries: company.journalEntries,
    });
  }, [activeRec, company.bankAccounts, company.bankTransactions, company.journalEntries, selectedBank]);

  const recTransactions = useMemo(() => {
    if (!activeRec) return [];
    return company.bankTransactions
      .filter((t) => t.bankAccountId === activeRec.bankAccountId && t.status !== 'exclue')
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 60);
  }, [activeRec, company.bankTransactions]);

  const pendingCount = company.bankTransactions.filter((t) => t.status === 'à_catégoriser').length;

  const handleSimulatedBankSync = async () => {
    if (!selectedBank) {
      afficherNotification({
        title: dict.modalesTx.encaissement.aucunCompteTresorerieConfigure,
        variant: 'erreur',
      });
      return;
    }
    const debitAmt = versCentimes(185, bankCurrency);
    const creditAmt = versCentimes(450, bankCurrency);
    await importerTransactionsBancaires(selectedBank.id, [
      {
        date: todayIso,
        description: bq.syncOpTelecom,
        payeeName: bq.syncTelecomPayee,
        amountCents: -debitAmt,
        currency: bankCurrency,
        suggestedAccountId: 'acc_6130',
        suggestedTaxRateId: defaultTaxId,
      },
      {
        date: todayIso,
        description: bq.syncOpVirement,
        payeeName: company.customers[0]?.name || bq.syncClientFallback,
        amountCents: creditAmt,
        currency: bankCurrency,
        suggestedAccountId: 'acc_4120',
        suggestedTaxRateId: defaultTaxId,
      },
    ]);
  };

  const handleFileImport = async (file: File) => {
    try {
      const { headers, rows } = await analyserTableurImporte(file);
      setImportHeaders(headers);
      setImportRows(rows);
      setColDate(headers.find((h) => h.toLowerCase().includes('date')) || headers[0] || '');
      setColDesc(headers.find((h) => h.toLowerCase().includes('lib') || h.toLowerCase().includes('desc')) || headers[1] || '');
      setColAmount(headers.find((h) => h.toLowerCase().includes('mont') || h.toLowerCase().includes('amount')) || headers[2] || '');
    } catch (err) {
      afficherNotification({ title: bq.errLectureFichier, description: err instanceof Error ? err.message : bq.formatInvalide, variant: 'erreur' });
    }
  };

  const handleConfirmImport = async () => {
    if (!colDate || !colDesc || !colAmount || importRows.length === 0) return;
    const mapped = importRows
      .map((r) => {
        const rawAmt = parseFloat(String(r[colAmount]).replace(/\s/g, '').replace(',', '.'));
        if (Number.isNaN(rawAmt) || rawAmt === 0) return null;
        return {
          date: r[colDate].slice(0, 10) || todayIso,
          description: r[colDesc] || bq.ligneImportee,
          payeeName: r[colDesc]?.split(' ')[0] || bq.tiersImporte,
          amountCents: versCentimes(rawAmt, bankCurrency),
          currency: bankCurrency,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const res = await importerTransactionsBancaires(selectedBank.id, mapped);
    if (res.ok) {
      setImportRows([]);
      definirSousOnglet('flux');
    }
  };

  return (
    <div className="space-y-6">
      <EntetePage
        layout="stacked"
        title={bq.titre}
        subtitle={bq.sousTitre}
        actions={
          <>
            <BoutonSecondaire onClick={handleSimulatedBankSync} className="whitespace-nowrap shrink-0">
              <RefreshCw className="w-4 h-4" />
              {bq.syncReleve}
            </BoutonSecondaire>
            <BoutonSecondaire onClick={() => setNewBankOpen(true)} className="whitespace-nowrap shrink-0">
              <Plus className="w-4 h-4" />
              {bq.ajouterCompteBancaire}
            </BoutonSecondaire>
            <BoutonSecondaire onClick={() => definirModaleRapide('bank_deposit')} className="whitespace-nowrap shrink-0">
              <Plus className="w-4 h-4" />
              {bq.depotGroupe}
            </BoutonSecondaire>
            <BoutonPrincipal onClick={() => definirModaleRapide('transfer')} className="whitespace-nowrap shrink-0">
              <ArrowLeftRight className="w-4 h-4" />
              {bq.virementInterne}
            </BoutonPrincipal>
          </>
        }
      />

      {/* Cartes des comptes bancaires & caisses */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {company.bankAccounts.map((bank) => {
          const glBal = calculerSoldeBancaireGrandLivreCentimes(bank, company.journalEntries);
          const pendingForBank = company.bankTransactions.filter(
            (t) => t.bankAccountId === bank.id && t.status === 'à_catégoriser'
          ).length;
          const active = bank.id === selectedBank?.id;
          return (
            <button
              key={bank.id}
              type="button"
              onClick={() => setSelectedBankId(bank.id)}
              className={`text-left w-full min-w-0 overflow-hidden p-4 rounded-xl border transition-colors cursor-pointer ${
                active
                  ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-500'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">{bank.name}</span>
                <span className="font-mono text-slate-400 shrink-0">{bank.accountNumberMasked}</span>
              </div>
              <div
                title={formaterMontant(glBal, baseCurrency)}
                className="mt-2 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 truncate"
              >
                {formaterMontantCompact(glBal, baseCurrency)}
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span className="truncate">{bank.isSimulatedConnected ? bq.fluxSimuleActif : bq.caisseInterne}</span>
                <span className={`shrink-0 ${pendingForBank > 0 ? 'text-amber-700 dark:text-amber-400 font-semibold' : ''}`}>
                  {t('banque.aCategoriserCount', undefined, { count: pendingForBank })}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <OngletsSegmentes
        activeTab={tab}
        onChange={(id) => definirSousOnglet(id)}
        tabs={[
          { id: 'flux', label: bq.tabFlux, count: pendingCount },
          { id: 'rapprochement', label: bq.tabRapprochement },
          { id: 'regles', label: bq.tabRegles, count: company.bankRules.length },
          { id: 'cheques', label: bq.tabCheques, count: company.checks.length },
          { id: 'import', label: bq.tabImport },
        ]}
      />

      {/* ONGLET 1 : FLUX BANCAIRE */}
      {tab === 'flux' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {(
                [
                  ['à_catégoriser', bq.filtreACategoriser],
                  ['catégorisée', bq.filtreCategorisees],
                  ['rapprochée', bq.filtreRapprochees],
                  ['toutes', bq.filtreToutes],
                ] as const
              ).map(([st, label]) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setTxStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                    txStatusFilter === st
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border-transparent'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <TableauDonnees
            data={filteredTxs}
            searchPlaceholder={bq.searchFlux}
            searchFilter={(r, q) =>
              r.description.toLowerCase().includes(q) || r.payeeName.toLowerCase().includes(q)
            }
            columns={[
              {
                key: 'date',
                header: bq.colDate,
                sortValue: (r) => r.date,
                render: (r) => <span className="font-mono text-xs">{formaterDateFr(r.date)}</span>,
              },
              {
                key: 'desc',
                header: bq.colLibelleTiers,
                sortValue: (r) => r.description,
                render: (r) => (
                  <div>
                    <div className="font-medium text-xs text-slate-900 dark:text-slate-100">{r.description}</div>
                    <div className="text-[11px] text-slate-500">{r.payeeName}</div>
                  </div>
                ),
              },
              {
                key: 'amount',
                header: bq.colMontant,
                align: 'right',
                sortValue: (r) => r.amountCents,
                render: (r) => (
                  <span
                    className={`font-semibold text-xs ${
                      r.amountCents >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {r.amountCents >= 0 ? '+' : ''}
                    {formaterMontant(r.amountCents, r.currency)}
                  </span>
                ),
              },
              {
                key: 'cat',
                header: bq.colCategorieSuggestion,
                render: (r) => {
                  const acc = company.accounts.find((a) => a.id === (r.categoryAccountId || r.suggestedAccountId));
                  return (
                    <span className="text-xs text-slate-600 dark:text-slate-300">
                      {acc ? `${acc.code} · ${acc.name}` : bq.aAffecter}
                    </span>
                  );
                },
              },
              {
                key: 'status',
                header: bq.colStatut,
                render: (r) => <BadgeStatut status={r.status} />,
              },
              {
                key: 'actions',
                header: bq.colActions,
                align: 'right',
                render: (r) =>
                  r.status === 'à_catégoriser' ? (
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void categoriserTransactionBancaire(
                            r.id,
                            r.suggestedAccountId || (r.amountCents > 0 ? 'acc_4100' : 'acc_6140'),
                            r.suggestedTaxRateId || defaultTaxId
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        <Check className="w-3 h-3" /> {bq.valider}
                      </button>
                      <button
                        type="button"
                        onClick={() => setMatchTx(r)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs cursor-pointer"
                      >
                        <Link2 className="w-3 h-3" /> {bq.rapprocher}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const half = Math.floor(Math.abs(r.amountCents) / 2);
                          const rest = Math.abs(r.amountCents) - half;
                          setSplitLines([
                            {
                              id: identifiantSuivantMoteur('sp'),
                              accountId: r.suggestedAccountId || (r.amountCents > 0 ? 'acc_4100' : 'acc_6140'),
                              description: t('banque.partLabel', undefined, { desc: r.description, n: 1 }),
                              amount: String(depuisCentimes(half, r.currency)),
                              taxRateId: r.suggestedTaxRateId || defaultTaxId,
                            },
                            {
                              id: identifiantSuivantMoteur('sp'),
                              accountId: r.amountCents > 0 ? 'acc_4120' : 'acc_6130',
                              description: t('banque.partLabel', undefined, { desc: r.description, n: 2 }),
                              amount: String(depuisCentimes(rest, r.currency)),
                              taxRateId: 'tax_exonere',
                            },
                          ]);
                          setSplitTx(r);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs cursor-pointer"
                      >
                        <Split className="w-3 h-3" /> {bq.ventiler}
                      </button>
                      <button
                        type="button"
                        onClick={() => void exclureTransactionBancaire(r.id)}
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                        title={bq.exclure}
                      >
                        <XCircle className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <span className="text-[11px] text-slate-400">{bq.comptabilisee}</span>
                  ),
              },
            ]}
          />
        </div>
      )}

      {/* ONGLET 2 : RAPPROCHEMENT BANCAIRE COMPLET */}
      {tab === 'rapprochement' && activeRec && recCalc && (
        <div className="space-y-4">
          <Carte>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={activeRec.id}
                  onChange={(e) => setActiveRecId(e.target.value)}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {company.bankReconciliations.map((r) => (
                    <option key={r.id} value={r.id}>
                      {t('banque.releveOption', undefined, {
                        date: formaterDateFr(r.statementDate),
                        statut: r.status === 'clôturé' ? bq.statutCloture : bq.statutEnCours,
                      })}
                    </option>
                  ))}
                </select>
                <BadgeStatut status={activeRec.status} />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <BoutonSecondaire
                  onClick={() => {
                    setNewRecEnding(
                      String(
                        depuisCentimes(
                          calculerSoldeBancaireGrandLivreCentimes(selectedBank, company.journalEntries),
                          bankCurrency
                        )
                      )
                    );
                    setNewRecOpen(true);
                  }}
                >
                  <Plus className="w-3.5 h-3.5" /> {bq.nouveauRapprochement}
                </BoutonSecondaire>
                {activeRec.status === 'en_cours' ? (
                  <BoutonPrincipal
                    disabled={!recCalc.isReadyToClose}
                    onClick={() => void finaliserRapprochement(activeRec.id)}
                  >
                    <CheckCircle2 className="w-4 h-4" /> {bq.finaliserRapprochement}
                  </BoutonPrincipal>
                ) : (
                  <BoutonSecondaire onClick={() => void rouvrirRapprochement(activeRec.id)}>
                    <RotateCcw className="w-4 h-4" /> {bq.annulerReouvrir}
                  </BoutonSecondaire>
                )}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs">
              <div className="min-w-0">
                <div className="text-slate-500 truncate">{bq.soldeOuverture}</div>
                <div className="mt-1 font-mono font-bold text-sm tabular-nums break-words">
                  {formaterMontant(activeRec.openingBalanceCents, bankCurrency)}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-slate-500 truncate">{bq.soldeFinalReleve}</div>
                {activeRec.status === 'en_cours' ? (
                  <input
                    type="number"
                    step={bankStep}
                    value={depuisCentimes(activeRec.statementEndingBalanceCents, bankCurrency)}
                    onChange={(e) =>
                      mettreAJourSoldeReleveRapprochement(activeRec.id, versCentimes(parseFloat(e.target.value) || 0, bankCurrency))
                    }
                    className="mt-1 w-full max-w-[11rem] px-2 py-1 font-mono font-bold text-sm rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                ) : (
                  <div className="mt-1 font-mono font-bold text-sm tabular-nums break-words">
                    {formaterMontant(activeRec.statementEndingBalanceCents, bankCurrency)}
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <div className="text-slate-500 truncate">{t('banque.soldePointe', undefined, { count: activeRec.clearedTransactionIds.length })}</div>
                <div className="mt-1 font-mono font-bold text-sm tabular-nums break-words">
                  {formaterMontant(recCalc.computedClearedBalanceCents, bankCurrency)}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-slate-500 truncate">{bq.ecartTempsReel}</div>
                <div
                  className={`mt-1 font-mono font-bold text-sm tabular-nums break-words ${
                    recCalc.differenceCents === 0 ? 'text-emerald-600' : 'text-red-600'
                  }`}
                >
                  {formaterMontant(recCalc.differenceCents, bankCurrency)}
                </div>
              </div>
            </div>
          </Carte>

          <TableauDonnees
            data={recTransactions}
            pageSize={15}
            columns={[
              {
                key: 'check',
                header: bq.colPointe,
                align: 'center',
                render: (t) => (
                  <input
                    type="checkbox"
                    disabled={activeRec.status === 'clôturé'}
                    checked={activeRec.clearedTransactionIds.includes(t.id)}
                    onChange={() => basculerPointageTransactionRapprochement(activeRec.id, t.id)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                ),
              },
              {
                key: 'date',
                header: bq.colDate,
                render: (t) => <span className="font-mono text-xs">{formaterDateFr(t.date)}</span>,
              },
              {
                key: 'desc',
                header: bq.colOperation,
                render: (t) => (
                  <div>
                    <div className="text-xs font-medium">{t.description}</div>
                    <div className="text-[11px] text-slate-400">{t.payeeName}</div>
                  </div>
                ),
              },
              {
                key: 'amt',
                header: bq.colMontant,
                align: 'right',
                render: (t) => (
                  <span className={t.amountCents >= 0 ? 'text-emerald-600 font-semibold' : ''}>
                    {formaterMontant(t.amountCents, t.currency)}
                  </span>
                ),
              },
            ]}
          />

          {recStatement && (
            <Carte
              title={bq.etatDetailleTitre}
              subtitle={t('banque.etatDetailleSousTitre', undefined, { date: formaterDateFr(activeRec.statementDate) })}
              action={
                <BoutonSecondaire
                  onClick={() =>
                    genererPdfRapportSimple({
                      title: t('banque.pdfTitre', undefined, { date: formaterDateFr(activeRec.statementDate) }),
                      subtitle: selectedBank.name,
                      companyName: company.settings.name,
                      columns: [bq.pdfColRubrique, t('banque.pdfColMontant', undefined, { devise: bankCurrency })],
                      rows: [
                        [bq.pdfSoldeFinal, formaterMontant(activeRec.statementEndingBalanceCents, bankCurrency)],
                        [bq.pdfDepotsTransit, formaterMontant(recStatement.depositsInTransitCents, bankCurrency)],
                        [bq.pdfChequesRetraits, formaterMontant(-recStatement.outstandingWithdrawalsCents, bankCurrency)],
                        [bq.pdfSoldeAjuste, formaterMontant(recStatement.adjustedBankBalanceCents, bankCurrency)],
                        [bq.pdfSoldeGl, formaterMontant(recStatement.glBalanceCents, baseCurrency)],
                        [bq.pdfEcartResiduel, formaterMontant(recStatement.bookVarianceCents, bankCurrency)],
                      ],
                    })
                  }
                >
                  <Printer className="w-3.5 h-3.5" /> {bq.imprimerEtat}
                </BoutonSecondaire>
              }
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="space-y-1.5">
                  <div className="flex justify-between py-1">
                    <span className="text-slate-500">{bq.soldeFinalCourt}</span>
                    <span className="font-mono font-semibold">{formaterMontant(activeRec.statementEndingBalanceCents, bankCurrency)}</span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-slate-500">{t('banque.depotsEnTransit', undefined, { count: recStatement.depositsInTransit.length })}</span>
                    <span className="font-mono text-emerald-600">+{formaterMontant(recStatement.depositsInTransitCents, bankCurrency)}</span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-slate-500">{t('banque.retraitsCheques', undefined, { count: recStatement.outstandingWithdrawals.length })}</span>
                    <span className="font-mono text-red-600">−{formaterMontant(recStatement.outstandingWithdrawalsCents, bankCurrency)}</span>
                  </div>
                  <div className="flex justify-between py-1.5 border-t border-slate-200 dark:border-slate-800 font-bold">
                    <span>{bq.soldeBancaireAjuste}</span>
                    <span className="font-mono">{formaterMontant(recStatement.adjustedBankBalanceCents, bankCurrency)}</span>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between py-1">
                    <span className="text-slate-500">{bq.totalEncaissementsPointes}</span>
                    <span className="font-mono">{formaterMontant(recStatement.clearedDepositsCents, bankCurrency)}</span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-slate-500">{bq.totalDecaissementsPointes}</span>
                    <span className="font-mono">{formaterMontant(recStatement.clearedWithdrawalsCents, bankCurrency)}</span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-slate-500">{bq.pdfSoldeGl}</span>
                    <span className="font-mono font-semibold">{formaterMontant(recStatement.glBalanceCents, baseCurrency)}</span>
                  </div>
                  <div className="flex justify-between py-1.5 border-t border-slate-200 dark:border-slate-800 font-bold">
                    <span>{bq.ecartReleveVsGl}</span>
                    <span className={`font-mono ${recStatement.bookVarianceCents === 0 ? 'text-emerald-600' : 'text-amber-600'}`}>
                      {formaterMontant(recStatement.bookVarianceCents, bankCurrency)}
                    </span>
                  </div>
                </div>
              </div>
            </Carte>
          )}
        </div>
      )}

      {/* ONGLET 3 : RÈGLES BANCAIRES */}
      {tab === 'regles' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Carte className="lg:col-span-4" title={bq.nouvelleRegleTitre}>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!ruleName || !ruleContains) return;
                const res = await ajouterRegleBancaire({
                  id: identifiantSuivantMoteur('br'),
                  name: ruleName,
                  priority: company.bankRules.length + 1,
                  direction: 'les_deux',
                  matchField: 'description',
                  matchOperator: 'contient',
                  matchValue: ruleContains,
                  assignAccountId: ruleAccId,
                  assignTaxRateId: defaultTaxId,
                  autoApply: false,
                  isActive: true,
                });
                if (res.ok) {
                  setRuleName('');
                  setRuleContains('');
                }
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="block font-semibold mb-1">{bq.nomRegle}</label>
                <input required value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder={bq.nomReglePlaceholder} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{bq.siContient}</label>
                <input required value={ruleContains} onChange={(e) => setRuleContains(e.target.value)} placeholder={bq.siContientPlaceholder} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{bq.affecterCompte}</label>
                <select value={ruleAccId} onChange={(e) => setRuleAccId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
                  {company.accounts.filter((a) => a.nature === 'charges' || a.nature === 'produits').map((a) => (
                    <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
                  ))}
                </select>
              </div>
              <BoutonPrincipal type="submit" className="w-full">{bq.creerRegle}</BoutonPrincipal>
            </form>
          </Carte>

          <div className="lg:col-span-8">
            <TableauDonnees
              data={company.bankRules}
              columns={[
                { key: 'name', header: bq.colRegle, render: (r) => <span className="font-semibold text-xs">{r.name}</span> },
                { key: 'cond', header: bq.colCondition, render: (r) => <span className="font-mono text-xs">{t('banque.conditionContient', undefined, { valeur: r.matchValue })}</span> },
                {
                  key: 'acc',
                  header: bq.colCompteCible,
                  render: (r) => {
                    const a = company.accounts.find((x) => x.id === r.assignAccountId);
                    return <span className="text-xs">{a ? `${a.code} ${a.name}` : '—'}</span>;
                  },
                },
                { key: 'st', header: bq.colStatut, render: (r) => <BadgeStatut status={r.isActive ? 'actif' : 'brouillon'} /> },
              ]}
            />
          </div>
        </div>
      )}

      {/* ONGLET 4 : CHÈQUES */}
      {tab === 'cheques' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Carte className="lg:col-span-4" title={bq.emettreChequeTitre}>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const res = await emettreCheque({
                  checkNumber: checkNum,
                  bankAccountId: selectedBank.id,
                  date: todayIso,
                  payeeName: checkPayee,
                  amountCents: versCentimes(parseFloat(checkAmount) || 0, bankCurrency),
                  memo: checkMemo || bq.motifDefaut,
                });
                if (res.ok) {
                  setCheckPayee('');
                  setCheckAmount('');
                  setCheckMemo('');
                }
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="block font-semibold mb-1">{bq.numCheque}</label>
                <input required value={checkNum} onChange={(e) => setCheckNum(e.target.value)} className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{bq.beneficiaire}</label>
                <input required value={checkPayee} onChange={(e) => setCheckPayee(e.target.value)} placeholder={bq.beneficiairePlaceholder} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{t('banque.montantLabel', undefined, { devise: bankCurrency })}</label>
                <input required type="number" step={bankStep} value={checkAmount} onChange={(e) => setCheckAmount(e.target.value)} className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{bq.motif}</label>
                <input value={checkMemo} onChange={(e) => setCheckMemo(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
              <BoutonPrincipal type="submit" className="w-full">{bq.emettreComptabiliser}</BoutonPrincipal>
            </form>
          </Carte>
          <div className="lg:col-span-8">
            <TableauDonnees
              data={company.checks}
              columns={[
                { key: 'num', header: bq.colNumCheque, render: (c) => <span className="font-mono font-semibold text-xs">{c.checkNumber}</span> },
                { key: 'date', header: bq.colDate, render: (c) => <span className="font-mono text-xs">{formaterDateFr(c.date)}</span> },
                { key: 'payee', header: bq.colBeneficiaire, render: (c) => <span className="text-xs font-medium">{c.payeeName}</span> },
                { key: 'amt', header: bq.colMontant, align: 'right', render: (c) => <span className="text-xs">{formaterMontant(c.amountCents, bankCurrency)}</span> },
                { key: 'st', header: bq.colStatut, render: (c) => <BadgeStatut status={c.status} /> },
              ]}
            />
          </div>
        </div>
      )}

      {/* ONGLET 5 : IMPORT CSV / EXCEL AVEC MAPPAGE DES COLONNES */}
      {tab === 'import' && (
        <Carte
          title={bq.importTitre}
          subtitle={bq.importSousTitre}
        >
          <div className="space-y-4">
            <label className="block border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 rounded-xl p-6 text-center cursor-pointer">
              <input
                type="file"
                accept=".csv,.xlsx,.xls"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileImport(f);
                }}
              />
              <FileSpreadsheet className="w-7 h-7 mx-auto text-emerald-600 mb-2" />
              <div className="text-sm font-semibold">{bq.selectionnerFichier}</div>
              <div className="text-xs text-slate-500 mt-1">
                {bq.colonnesAttendues}
              </div>
            </label>

            {importRows.length > 0 && (
              <div className="space-y-3 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="text-xs font-bold">{t('banque.lignesDetectees', undefined, { count: importRows.length })}</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-semibold mb-1">{bq.colonneDate}</label>
                    <select value={colDate} onChange={(e) => setColDate(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                      {importHeaders.map((h) => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">{bq.colonneLibelle}</label>
                    <select value={colDesc} onChange={(e) => setColDesc(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                      {importHeaders.map((h) => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">{bq.colonneMontant}</label>
                    <select value={colAmount} onChange={(e) => setColAmount(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                      {importHeaders.map((h) => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                </div>
                <div className="flex justify-end">
                  <BoutonPrincipal onClick={handleConfirmImport}>
                    <Plus className="w-4 h-4" /> {t('banque.importerDans', undefined, { banque: selectedBank.name })}
                  </BoutonPrincipal>
                </div>
              </div>
            )}
          </div>
        </Carte>
      )}

      {/* Modale de rapprochement avec facture client ou fournisseur */}
      {matchTx && (
        <Modale
          open={true}
          onClose={() => setMatchTx(null)}
          title={bq.rapprocherModaleTitre}
          subtitle={`${matchTx.description} · ${formaterMontant(matchTx.amountCents, matchTx.currency)}`}
          maxWidthClass="max-w-xl"
        >
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {matchTx.amountCents > 0
              ? company.salesDocuments
                  .filter((d) => d.type === 'facture' && d.status !== 'payée' && d.status !== 'annulée' && d.status !== 'brouillon')
                  .map((inv) => {
                    const cust = company.customers.find((c) => c.id === inv.customerId);
                    const open = Math.max(0, inv.totalCents - (inv.withholdingCents || 0) - inv.paidCents);
                    return (
                      <div key={inv.id} className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
                        <div>
                          <div className="font-mono font-bold">{inv.number} — {cust?.name}</div>
                          <div className="text-slate-500">{t('banque.resteDu', undefined, { montant: formaterMontant(open, inv.currency) })}</div>
                        </div>
                        <BoutonPrincipal
                          onClick={async () => {
                            const res = await rapprocherTransactionAvecDocument(matchTx.id, 'facture', inv.id);
                            if (res.ok) setMatchTx(null);
                          }}
                        >
                          {bq.rapprocherBtn}
                        </BoutonPrincipal>
                      </div>
                    );
                  })
              : company.purchaseDocuments
                  .filter(
                    (b) =>
                      b.type === 'facture_fournisseur' &&
                      b.status !== 'payée' &&
                      b.status !== 'annulée' &&
                      b.status !== 'à_approuver' &&
                      b.status !== 'brouillon'
                  )
                  .map((bill) => {
                    const vend = company.vendors.find((v) => v.id === bill.vendorId);
                    const open = Math.max(0, bill.totalCents - (bill.withholdingCents || 0) - bill.paidCents);
                    return (
                      <div key={bill.id} className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
                        <div>
                          <div className="font-mono font-bold">{bill.number} — {vend?.name}</div>
                          <div className="text-slate-500">{t('banque.resteAPayer', undefined, { montant: formaterMontant(open, bill.currency) })}</div>
                        </div>
                        <BoutonPrincipal
                          onClick={async () => {
                            const res = await rapprocherTransactionAvecDocument(matchTx.id, 'facture_fournisseur', bill.id);
                            if (res.ok) setMatchTx(null);
                          }}
                        >
                          {bq.rapprocherBtn}
                        </BoutonPrincipal>
                      </div>
                    );
                  })}
          </div>
        </Modale>
      )}

      {/* Modale de ventilation multi-lignes (Split bancaire) */}
      {splitTx && (() => {
        const targetAbsCents = Math.abs(splitTx.amountCents);
        const allocatedCents = splitLines.reduce((s, l) => s + versCentimes(parseFloat(l.amount) || 0, splitTx.currency), 0);
        const remainingCents = targetAbsCents - allocatedCents;
        const splitStep = obtenirDecimalesDevise(splitTx.currency) === 0 ? '1' : '0.01';

        return (
          <Modale
            open={true}
            onClose={() => setSplitTx(null)}
            title={bq.ventilerModaleTitre}
            subtitle={t('banque.ventilerSousTitre', undefined, {
              desc: splitTx.description,
              montant: formaterMontant(targetAbsCents, splitTx.currency),
            })}
            maxWidthClass="max-w-3xl"
          >
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const res = await ventilerTransactionBancaire({
                  txId: splitTx.id,
                  splits: splitLines.map((l) => ({
                    accountId: l.accountId,
                    description: l.description,
                    amountCents: versCentimes(parseFloat(l.amount) || 0, splitTx.currency),
                    taxRateId: l.taxRateId,
                  })),
                });
                if (res.ok) setSplitTx(null);
              }}
              className="space-y-3 text-xs"
            >
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <table className="w-full">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="px-2 py-2 text-left">{bq.colCompte}</th>
                      <th className="px-2 py-2 text-left">{bq.colLibelle}</th>
                      <th className="px-2 py-2 text-left">{bq.colTaxe}</th>
                      <th className="px-2 py-2 text-right">{bq.colMontant}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {splitLines.map((sp) => (
                      <tr key={sp.id}>
                        <td className="p-1.5">
                          <select
                            value={sp.accountId}
                            onChange={(e) =>
                              setSplitLines((prev) => prev.map((x) => (x.id === sp.id ? { ...x, accountId: e.target.value } : x)))
                            }
                            className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            {company.accounts
                              .filter((a) => a.nature === 'charges' || a.nature === 'produits' || a.nature === 'actif')
                              .map((a) => (
                                <option key={a.id} value={a.id}>{a.code} {a.name}</option>
                              ))}
                          </select>
                        </td>
                        <td className="p-1.5">
                          <input
                            value={sp.description}
                            onChange={(e) =>
                              setSplitLines((prev) => prev.map((x) => (x.id === sp.id ? { ...x, description: e.target.value } : x)))
                            }
                            className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </td>
                        <td className="p-1.5">
                          <select
                            value={sp.taxRateId}
                            onChange={(e) =>
                              setSplitLines((prev) => prev.map((x) => (x.id === sp.id ? { ...x, taxRateId: e.target.value } : x)))
                            }
                            className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            {company.taxRates.map((t) => (
                              <option key={t.id} value={t.id}>{t.code}</option>
                            ))}
                          </select>
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            step={splitStep}
                            value={sp.amount}
                            onChange={(e) =>
                              setSplitLines((prev) => prev.map((x) => (x.id === sp.id ? { ...x, amount: e.target.value } : x)))
                            }
                            className="w-28 px-2 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <BoutonSecondaire
                  onClick={() =>
                    setSplitLines((prev) => [
                      ...prev,
                      {
                        id: identifiantSuivantMoteur('sp'),
                        accountId: 'acc_6140',
                        description: splitTx.description,
                        amount: String(depuisCentimes(Math.max(0, remainingCents), splitTx.currency)),
                        taxRateId: 'tax_exonere',
                      },
                    ])
                  }
                >
                  <Plus className="w-3.5 h-3.5" /> {bq.ajouterLigne}
                </BoutonSecondaire>

                <div className={`font-mono font-bold ${remainingCents === 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                  {t('banque.resteARepartir', undefined, { montant: formaterMontant(remainingCents, splitTx.currency) })}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <BoutonSecondaire onClick={() => setSplitTx(null)}>{bq.annuler}</BoutonSecondaire>
                <BoutonPrincipal type="submit" disabled={remainingCents !== 0}>
                  {bq.comptabiliserVentilation}
                </BoutonPrincipal>
              </div>
            </form>
          </Modale>
        );
      })()}

      {/* Modale nouveau rapprochement bancaire */}
      {newRecOpen && (
        <Modale open={true} onClose={() => setNewRecOpen(false)} title={t('banque.nouveauRecTitre', undefined, { banque: selectedBank.name })} maxWidthClass="max-w-md">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await creerRapprochementBancaire({
                bankAccountId: selectedBank.id,
                statementDate: newRecDate,
                endingBalanceCents: versCentimes(parseFloat(newRecEnding) || 0, bankCurrency),
              });
              if (res.ok) setNewRecOpen(false);
            }}
            className="space-y-3 text-xs"
          >
            <div>
              <label className="block font-semibold mb-1">{bq.dateClotureReleve}</label>
              <input type="date" required value={newRecDate} onChange={(e) => setNewRecDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div>
              <label className="block font-semibold mb-1">{t('banque.soldeFinalReleveDevise', undefined, { devise: bankCurrency })}</label>
              <input type="number" step={bankStep} required value={newRecEnding} onChange={(e) => setNewRecEnding(e.target.value)} className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setNewRecOpen(false)}>{bq.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit">{bq.ouvrirSession}</BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}
      {newBankOpen && (
        <Modale
          open={true}
          onClose={() => setNewBankOpen(false)}
          title={bq.ajouterCompteBancaire}
          maxWidthClass="max-w-md"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const compte: Omit<CompteBancaire, 'id' | 'lastSyncedAt'> = {
                name: bankAccountName.trim(),
                bankName: bankInstitutionName.trim(),
                accountNumberMasked: bankAccountNumber.trim(),
                type: bankAccountType,
                currency: bankAccountCurrency,
                glAccountId: bankLedgerAccountId,
                openingBalanceCents: versCentimes(
                  Number.parseFloat(bankOpeningBalance) || 0,
                  bankAccountCurrency
                ),
                isSimulatedConnected: false,
              };
              const resultat = await clientApi.creerCompteBancaireServeur(compte);
              if (!resultat.ok) {
                afficherNotification({
                  title: dict.notifications.enregistrementRefuse,
                  description: resultat.error || dict.notifications.erreurGenerique,
                  variant: 'erreur',
                });
                return;
              }
              await initialiserDepuisApi();
              if (resultat.id) setSelectedBankId(resultat.id);
              setNewBankOpen(false);
              setBankAccountName('');
              setBankInstitutionName('');
              setBankAccountNumber('');
              setBankOpeningBalance('0');
              afficherNotification({
                title: bq.compteBancaireEnregistre,
                variant: 'succes',
              });
            }}
            className="space-y-3 text-xs"
          >
            <div>
              <label className="block font-semibold mb-1">{bq.nomCompteBancaire}</label>
              <input
                required
                value={bankAccountName}
                onChange={(e) => setBankAccountName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">{bq.nomBanque}</label>
              <input
                required
                value={bankInstitutionName}
                onChange={(e) => setBankInstitutionName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">{bq.numeroCompteMasque}</label>
                <input
                  required
                  value={bankAccountNumber}
                  onChange={(e) => setBankAccountNumber(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{bq.typeCompteBancaire}</label>
                <select
                  value={bankAccountType}
                  onChange={(e) => setBankAccountType(e.target.value as CompteBancaire['type'])}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="courant">{bq.compteCourant}</option>
                  <option value="epargne">{bq.compteEpargne}</option>
                  <option value="caisse">{bq.caisse}</option>
                  <option value="mobile_money">{bq.portefeuilleMobile}</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">{bq.deviseCompte}</label>
                <input
                  required
                  value={bankAccountCurrency}
                  onChange={(e) => setBankAccountCurrency(e.target.value.trim().toUpperCase())}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{bq.compteGrandLivre}</label>
                <select
                  required
                  value={bankLedgerAccountId}
                  onChange={(e) => setBankLedgerAccountId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">{bq.selectionnerCompte}</option>
                  {company.accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.code} — {account.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">{bq.soldeInitial}</label>
              <input
                type="number"
                step={obtenirDecimalesDevise(bankAccountCurrency) === 0 ? '1' : '0.01'}
                value={bankOpeningBalance}
                onChange={(e) => setBankOpeningBalance(e.target.value)}
                className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setNewBankOpen(false)}>{bq.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit">{bq.creerCompteBancaire}</BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}
    </div>
  );
}
