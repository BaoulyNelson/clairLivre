// ============================================================================
// MODULE 3.4 — DÉPENSES, ACHATS, FOURNISSEURS & CAPTURE DE REÇUS
// ============================================================================

import React, { useMemo, useState } from 'react';
import { Check, CreditCard, Download, PackageCheck, Plus, RotateCcw } from 'lucide-react';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  CarteStatistique,
  EntetePage,
  Modale,
  OngletsSegmentes,
  TableauDonnees,
} from '../composants/interface/ComposantsCommuns';
import { obtenirDecimalesDevise } from '../configuration/devises';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { calculerBalanceAgee, identifiantSuivantMoteur } from '../moteur/moteurComptable';
import { utiliserTraduction } from '../traductions';
import type { BonCommandeAchat, DocumentAchat } from '../types/comptabilite';
import { exporterVersCsv, exporterVersExcel } from '../utilitaires/exportations';
import { convertirCentimesVersBase, dateDuJourDansFuseau, depuisCentimes, formaterDateFr, formaterMontant, formaterMontantCompact } from '../utilitaires/monnaie';

export function PageDepenses() {
  const {
    obtenirEntrepriseActive,
    activeSubTab,
    definirSousOnglet,
    definirModaleRapide,
    approuverDocumentAchat,
    enregistrerPaiementFournisseur,
    encaisserRemboursementFournisseur,
    receptionnerBonCommande,
    retournerBonCommandeFournisseur,
    convertirBonCommandeEnFacture,
  } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const dp = dict.depenses;

  const company = obtenirEntrepriseActive();
  const baseCurrency = company.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(company.settings.timezone);
  const tab = activeSubTab || 'depenses';
  const [payingBill, setPayingBill] = useState<DocumentAchat | null>(null);
  const [refundingCredit, setRefundingCredit] = useState<DocumentAchat | null>(null);
  const [payBankId, setPayBankId] = useState(company.bankAccounts[0]?.id || '');
  const [receivingPo, setReceivingPo] = useState<BonCommandeAchat | null>(null);
  const [receiveDate, setReceiveDate] = useState(todayIso);
  const [receiveWarehouseId, setReceiveWarehouseId] = useState(company.warehouses?.[0]?.id || '');
  const [receivedQtyMap, setReceivedQtyMap] = useState<Record<string, string>>({});
  const [returningPo, setReturningPo] = useState<BonCommandeAchat | null>(null);
  const [returnLineId, setReturnLineId] = useState('');
  const [returnQty, setReturnQty] = useState('1');
  const [returnDate, setReturnDate] = useState(todayIso);
  const [returnWarehouseId, setReturnWarehouseId] = useState(company.warehouses?.[0]?.id || '');
  const [returnReason, setReturnReason] = useState('');
  const [returnSubmitting, setReturnSubmitting] = useState(false);

  const expenses = useMemo(
    () =>
      company.purchaseDocuments
        .filter((d) => d.type === 'depense')
        .sort((a, b) => b.date.localeCompare(a.date)),
    [company.purchaseDocuments]
  );

  const bills = useMemo(
    () =>
      company.purchaseDocuments
        .filter((d) => d.type === 'facture_fournisseur' || d.type === 'bon_commande' || d.type === 'avoir_fournisseur')
        .sort((a, b) => b.date.localeCompare(a.date)),
    [company.purchaseDocuments]
  );

  const aging = useMemo(() => {
    const open = company.purchaseDocuments
      .filter(
        (d) =>
          d.type === 'facture_fournisseur' &&
          d.status !== 'payée' &&
          d.status !== 'annulée' &&
          d.status !== 'à_approuver' &&
          d.status !== 'brouillon'
      )
      .map((d) => ({
        contactId: d.vendorId,
        contactName: company.vendors.find((v) => v.id === d.vendorId)?.name || dp.fournisseurFallback,
        dueDate: d.dueDate,
        openAmountBaseCents: convertirCentimesVersBase(
          Math.max(0, d.totalCents - (d.withholdingCents || 0) - d.paidCents),
          d.exchangeRate || 1
        ),
      }));
    return calculerBalanceAgee(open, todayIso);
  }, [company.purchaseDocuments, company.vendors, todayIso, dp.fournisseurFallback]);

  const getVendorName = (id: string) => company.vendors.find((v) => v.id === id)?.name || '—';

  const handleBatchPayBills = async (ids: string[], clear: () => void) => {
    const bank = company.bankAccounts[0];
    if (!bank) return;
    const batchTag = Date.now().toString().slice(-4);
    for (const [idx, id] of ids.entries()) {
      const bill = bills.find((b) => b.id === id);
      if (!bill || bill.status === 'à_approuver' || bill.status === 'annulée' || bill.status === 'brouillon') continue;
      const due = Math.max(0, bill.totalCents - (bill.withholdingCents || 0) - bill.paidCents);
      if (due <= 0) continue;
      await enregistrerPaiementFournisseur({
        id: identifiantSuivantMoteur('vpay'),
        number: `PFR-LOT-${batchTag}-${idx + 1}`,
        vendorId: bill.vendorId,
        date: todayIso,
        bankAccountId: bank.id,
        method: 'virement',
        currency: bill.currency,
        exchangeRate: bill.exchangeRate,
        amountCents: due,
        allocations: [{ documentId: bill.id, documentNumber: bill.number, amountCents: due }],
        reference: `LOT-${bill.number}`,
        createdAt: new Date().toISOString(),
      });
    }
    clear();
  };

  return (
    <div className="space-y-6">
      <EntetePage
        title={dp.titre}
        subtitle={dp.sousTitre}
        actions={
          <>
            <BoutonSecondaire onClick={() => definirModaleRapide('purchase_order')}>
              <Plus className="w-4 h-4" /> {dp.bonCommande}
            </BoutonSecondaire>
            <BoutonSecondaire onClick={() => definirModaleRapide('bill')}>
              <Plus className="w-4 h-4" /> {dp.factureFournisseur}
            </BoutonSecondaire>
            <BoutonPrincipal onClick={() => definirModaleRapide('expense')}>
              <Plus className="w-4 h-4" /> {dp.saisirDepense}
            </BoutonPrincipal>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <CarteStatistique
          label={dp.dettesOuvertes}
          value={formaterMontantCompact(aging.totals.totalCents, baseCurrency)}
          valueTitle={formaterMontant(aging.totals.totalCents, baseCurrency)}
          meta={t('depenses.fournisseursARegler', undefined, { count: aging.rows.length })}
        />
        <CarteStatistique
          label={dp.facturesEnRetard}
          value={String(bills.filter((b) => b.status === 'en_retard').length)}
          tone="danger"
          meta={dp.echeanceDepassee}
        />
        <CarteStatistique
          label={dp.aApprouver}
          value={String(bills.filter((b) => b.status === 'à_approuver').length)}
          tone="warning"
          meta={dp.attenteValidation}
        />
        <CarteStatistique
          label={dp.depensesRefacturables}
          value={String(expenses.filter((e) => e.isBillableToCustomer).length)}
          meta={dp.imputablesClients}
        />
      </div>

      <OngletsSegmentes
        activeTab={tab}
        onChange={(id) => definirSousOnglet(id)}
        tabs={[
          { id: 'depenses', label: dp.tabDepenses, count: expenses.length },
          { id: 'factures', label: dp.tabFactures, count: bills.length },
          { id: 'commandes', label: dp.tabCommandes, count: (company.purchaseOrders || []).length },
          { id: 'fournisseurs', label: dp.tabFournisseurs, count: company.vendors.length },
          { id: 'paiements', label: dp.tabPaiements, count: company.vendorPayments.length },
          { id: 'agee', label: dp.tabAgee },
        ]}
      />

      {/* ONGLET 1 : DÉPENSES */}
      {tab === 'depenses' && (
        <div className="space-y-3">
          <div className="flex justify-end gap-2">
            <BoutonSecondaire
              onClick={() =>
                exporterVersCsv(
                  'depenses.csv',
                  expenses.map((e) => ({
                    [dp.expNumero]: e.number,
                    [dp.expDate]: formaterDateFr(e.date),
                    [dp.expFournisseur]: getVendorName(e.vendorId),
                    [dp.expDevise]: e.currency,
                    [dp.expTotalTtc]: depuisCentimes(e.totalCents, e.currency).toFixed(obtenirDecimalesDevise(e.currency)),
                  }))
                )
              }
            >
              <Download className="w-3.5 h-3.5" /> {dp.csv}
            </BoutonSecondaire>
            <BoutonSecondaire
              onClick={() =>
                exporterVersExcel(
                  'depenses.xlsx',
                  dp.expSheet,
                  expenses.map((e) => ({
                    [dp.expNumero]: e.number,
                    [dp.expDate]: formaterDateFr(e.date),
                    [dp.expFournisseur]: getVendorName(e.vendorId),
                    [dp.expDevise]: e.currency,
                    [dp.expTotalTtc]: depuisCentimes(e.totalCents, e.currency).toFixed(obtenirDecimalesDevise(e.currency)),
                  }))
                )
              }
            >
              <Download className="w-3.5 h-3.5" /> {dp.excel}
            </BoutonSecondaire>
          </div>
          <TableauDonnees
            data={expenses}
            searchPlaceholder={dp.searchDepenses}
            searchFilter={(r, q) =>
              r.number.toLowerCase().includes(q) ||
              getVendorName(r.vendorId).toLowerCase().includes(q) ||
              (r.lines[0]?.description || '').toLowerCase().includes(q)
            }
            columns={[
              { key: 'num', header: dp.colNum, render: (e) => <span className="font-mono text-xs font-semibold">{e.number}</span> },
              { key: 'date', header: dp.colDate, sortValue: (e) => e.date, render: (e) => <span className="font-mono text-xs">{formaterDateFr(e.date)}</span> },
              {
                key: 'vend',
                header: dp.colFournisseurLibelle,
                render: (e) => (
                  <div>
                    <div className="text-xs font-semibold">{getVendorName(e.vendorId)}</div>
                    <div className="text-[11px] text-slate-400">
                      {e.lines[0]?.description}
                      {e.isBillableToCustomer && dp.refacturable}
                      {e.isRecurring && dp.recurrente}
                    </div>
                  </div>
                ),
              },
              { key: 'tot', header: dp.colTotalTtc, align: 'right', sortValue: (e) => e.totalCents, render: (e) => <span className="text-xs font-semibold">{formaterMontant(e.totalCents, e.currency)}</span> },
              { key: 'st', header: dp.colStatut, render: (e) => <BadgeStatut status={e.status} /> },
            ]}
          />
        </div>
      )}

      {/* ONGLET 2 : FACTURES FOURNISSEURS */}
      {tab === 'factures' && (
        <TableauDonnees
          data={bills}
          selectable
          bulkActions={(ids, clear) => (
            <BoutonPrincipal onClick={() => handleBatchPayBills(ids, clear)}>
              <CreditCard className="w-3.5 h-3.5" /> {dp.payerLot}
            </BoutonPrincipal>
          )}
          searchPlaceholder={dp.searchFactures}
          searchFilter={(r, q) => r.number.toLowerCase().includes(q) || getVendorName(r.vendorId).toLowerCase().includes(q)}
          columns={[
            { key: 'num', header: dp.colNumFacture, render: (b) => <span className="font-mono text-xs font-semibold">{b.number}</span> },
            { key: 'date', header: dp.colDateEch, sortValue: (b) => b.date, render: (b) => <div className="font-mono text-xs">{formaterDateFr(b.date)} <span className="text-slate-400">· {formaterDateFr(b.dueDate)}</span></div> },
            { key: 'vend', header: dp.colFournisseur, sortValue: (b) => getVendorName(b.vendorId), render: (b) => <span className="text-xs font-medium">{getVendorName(b.vendorId)}</span> },
            { key: 'tot', header: dp.colNetPayer, align: 'right', sortValue: (b) => b.totalCents, render: (b) => <span className="text-xs font-semibold">{formaterMontant(b.totalCents - b.withholdingCents, b.currency)}</span> },
            { key: 'st', header: dp.colStatut, render: (b) => <BadgeStatut status={b.status} /> },
            {
              key: 'act',
              header: dp.colAction,
              align: 'right',
              render: (b) => {
                const open = Math.max(0, b.totalCents - b.withholdingCents - b.paidCents);
                if (b.status === 'à_approuver') {
                  return (
                    <BoutonSecondaire onClick={() => approuverDocumentAchat(b.id)}>
                      <Check className="w-3.5 h-3.5" /> {dp.approuver}
                    </BoutonSecondaire>
                  );
                }
                if (open > 0 && b.status !== 'annulée') {
                  if (b.type === 'avoir_fournisseur') {
                    return (
                      <BoutonSecondaire onClick={() => setRefundingCredit(b)}>
                        {dp.encaisserRemboursement}
                      </BoutonSecondaire>
                    );
                  }
                  return (
                    <BoutonPrincipal onClick={() => setPayingBill(b)}>{dp.payer}</BoutonPrincipal>
                  );
                }
                return <span className="text-xs text-slate-400">{dp.soldee}</span>;
              },
            },
          ]}
        />
      )}

      {/* ONGLET 2B : BONS DE COMMANDE & RÉCEPTIONS (CYCLE 3-WAY MATCH) */}
      {tab === 'commandes' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <BoutonPrincipal onClick={() => definirModaleRapide('purchase_order')}>
              <Plus className="w-4 h-4" /> {dp.nouveauBc}
            </BoutonPrincipal>
          </div>
          <TableauDonnees
            data={company.purchaseOrders || []}
            searchPlaceholder={dp.searchBc}
            searchFilter={(po, q) => po.number.toLowerCase().includes(q) || getVendorName(po.vendorId).toLowerCase().includes(q)}
            columns={[
              { key: 'num', header: dp.colNumBc, render: (po) => <span className="font-mono text-xs font-semibold">{po.number}</span> },
              { key: 'date', header: dp.colDateLivraison, render: (po) => <div className="font-mono text-xs">{formaterDateFr(po.date)} <span className="text-slate-400">· {formaterDateFr(po.expectedDate)}</span></div> },
              { key: 'vend', header: dp.colFournisseur, render: (po) => <span className="text-xs font-medium">{getVendorName(po.vendorId)}</span> },
              { key: 'tot', header: dp.colTotalTtc, align: 'right', render: (po) => <span className="text-xs font-semibold">{formaterMontant(po.totalCents, po.currency)}</span> },
              { key: 'st', header: dp.colStatut, render: (po) => <BadgeStatut status={po.status} /> },
              {
                key: 'act',
                header: dp.colCycle3Way,
                align: 'right',
                render: (po) => (
                  <div className="flex items-center justify-end gap-1.5">
                    {(po.status === 'envoyé' || po.status === 'brouillon' || po.status === 'partiellement_reçu') && (
                      <BoutonSecondaire
                        onClick={() => {
                          const initMap: Record<string, string> = {};
                          po.lines.forEach((l) => {
                            initMap[l.id] = String(Math.max(0, l.qtyOrdered - l.qtyReceived));
                          });
                          setReceivedQtyMap(initMap);
                          setReceivingPo(po);
                        }}
                      >
                        <PackageCheck className="w-3.5 h-3.5" /> {dp.receptionner}
                      </BoutonSecondaire>
                    )}
                    {po.status !== 'annulé' && po.lines.some((l) => l.qtyReceived > 0) && (
                      <BoutonSecondaire
                        onClick={() => {
                          const firstRecLine = po.lines.find((l) => l.qtyReceived > 0) || po.lines[0];
                          setReturnLineId(firstRecLine?.id || '');
                          setReturnQty('1');
                          setReturnDate(todayIso);
                          setReturnWarehouseId(po.warehouseId || company.warehouses?.[0]?.id || '');
                          setReturnReason('');
                          setReturningPo(po);
                        }}
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> {dp.retourFournisseurBtn}
                      </BoutonSecondaire>
                    )}
                    {po.status !== 'facturé' && po.status !== 'annulé' && (
                      <BoutonPrincipal onClick={() => convertirBonCommandeEnFacture(po.id, todayIso)}>
                        {dp.convertirFacture}
                      </BoutonPrincipal>
                    )}
                  </div>
                ),
              },
            ]}
          />

          {(company.goodsReceipts || []).length > 0 && (
            <Carte title={dp.bonsReceptionTitre}>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-1.5 text-left">{dp.colNumReception}</th>
                      <th className="py-1.5 text-left">{dp.colBonCommande}</th>
                      <th className="py-1.5 text-left">{dp.colDate}</th>
                      <th className="py-1.5 text-right">{t('depenses.colValeurEntree', undefined, { devise: baseCurrency })}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(company.goodsReceipts || []).map((gr) => (
                      <tr key={gr.id}>
                        <td className="py-2 font-mono font-semibold">{gr.number}</td>
                        <td className="py-2 font-mono">{gr.purchaseOrderNumber}</td>
                        <td className="py-2 font-mono">{formaterDateFr(gr.date)}</td>
                        <td className="py-2 text-right font-mono font-semibold">{formaterMontant(gr.totalValueBaseCents, baseCurrency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Carte>
          )}
        </div>
      )}

      {/* ONGLET 3 : FOURNISSEURS */}
      {tab === 'fournisseurs' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <BoutonSecondaire onClick={() => definirModaleRapide('vendor')}>
              <Plus className="w-4 h-4" /> {dp.nouveauFournisseur}
            </BoutonSecondaire>
          </div>
          <TableauDonnees
            data={company.vendors}
            searchPlaceholder={dp.searchFournisseurs}
            searchFilter={(r, q) => r.name.toLowerCase().includes(q) || r.city.toLowerCase().includes(q)}
            columns={[
              { key: 'code', header: dp.colCode, render: (v) => <span className="font-mono text-xs">{v.code}</span> },
              {
                key: 'name',
                header: dp.colFournisseur,
                render: (v) => (
                  <div>
                    <div className="text-xs font-semibold">{v.name}</div>
                    <div className="text-[11px] text-slate-400">{v.email} · {v.phone}</div>
                  </div>
                ),
              },
              { key: 'city', header: dp.colVille, render: (v) => <span className="text-xs">{v.city}</span> },
              { key: 'curr', header: dp.colDevise, render: (v) => <span className="font-mono text-xs">{v.currency}</span> },
              { key: 'wh', header: dp.colRetenueSource, render: (v) => <span className="text-xs">{v.subjectToWithholding ? dp.oui : dp.non}</span> },
            ]}
          />
        </div>
      )}

      {/* ONGLET 4 : PAIEMENTS FOURNISSEURS */}
      {tab === 'paiements' && (
        <TableauDonnees
          data={company.vendorPayments}
          columns={[
            { key: 'num', header: dp.colNumPaiement, render: (p) => <span className="font-mono text-xs font-semibold">{p.number}</span> },
            { key: 'date', header: dp.colDate, render: (p) => <span className="font-mono text-xs">{formaterDateFr(p.date)}</span> },
            { key: 'vend', header: dp.colFournisseur, render: (p) => <span className="text-xs font-medium">{getVendorName(p.vendorId)}</span> },
            { key: 'amt', header: dp.colMontant, align: 'right', render: (p) => <span className="text-xs font-semibold">{formaterMontant(p.amountCents, p.currency)}</span> },
          ]}
        />
      )}

      {/* ONGLET 5 : BALANCE ÂGÉE FOURNISSEURS */}
      {tab === 'agee' && (
        <Carte title={t('depenses.ageeTitre', undefined, { devise: baseCurrency })} subtitle={dp.ageeSousTitre}>
          {aging.rows.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              {dp.aucuneDette}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 text-left">{dp.colFournisseur}</th>
                    <th className="py-2 text-right">{dp.j0_30}</th>
                    <th className="py-2 text-right">{dp.j31_60}</th>
                    <th className="py-2 text-right">{dp.j61_90}</th>
                    <th className="py-2 text-right">{dp.j90Plus}</th>
                    <th className="py-2 text-right">{dp.colTotalPayer}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {aging.rows.map((r) => (
                    <tr key={r.contactId}>
                      <td className="py-2 font-medium">{r.contactName}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{formaterMontant(r.currentCents, baseCurrency, false)}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{formaterMontant(r.days31_60Cents, baseCurrency, false)}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{formaterMontant(r.days61_90Cents, baseCurrency, false)}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-red-600">{formaterMontant(r.days90PlusCents, baseCurrency, false)}</td>
                      <td className="py-2 text-right font-mono tabular-nums font-bold">{formaterMontant(r.totalCents, baseCurrency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Carte>
      )}

      {payingBill && (
        <Modale open={true} onClose={() => setPayingBill(null)} title={t('depenses.payerFactureTitre', undefined, { numero: payingBill.number })} maxWidthClass="max-w-md">
          <div className="space-y-4 text-xs">
            <div>
              <strong>{dp.fournisseurLabel}</strong> {getVendorName(payingBill.vendorId)}
            </div>
            <div>
              <strong>{dp.netPayerLabel}</strong>{' '}
              <span className="font-mono font-bold">
                {formaterMontant(payingBill.totalCents - payingBill.withholdingCents - payingBill.paidCents, payingBill.currency)}
              </span>
            </div>
            <div>
              <label className="block font-semibold mb-1">{dp.compteReglement}</label>
              <select value={payBankId} onChange={(e) => setPayBankId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
                {company.bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>{b.name} ({b.currency})</option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <BoutonSecondaire onClick={() => setPayingBill(null)}>{dp.annuler}</BoutonSecondaire>
              <BoutonPrincipal
                onClick={async () => {
                  const due = payingBill.totalCents - payingBill.withholdingCents - payingBill.paidCents;
                  const res = await enregistrerPaiementFournisseur({
                    id: identifiantSuivantMoteur('vpay'),
                    number: `PFR-${todayIso.slice(0, 4)}-${String(company.vendorPayments.length + 1).padStart(4, '0')}`,
                    vendorId: payingBill.vendorId,
                    date: todayIso,
                    bankAccountId: payBankId,
                    method: 'virement',
                    currency: payingBill.currency,
                    exchangeRate: payingBill.exchangeRate,
                    amountCents: due,
                    allocations: [{ documentId: payingBill.id, documentNumber: payingBill.number, amountCents: due }],
                    reference: `REG-${payingBill.number}`,
                    createdAt: new Date().toISOString(),
                  });
                  if (res.ok) setPayingBill(null);
                }}
              >
                {dp.confirmerPaiement}
              </BoutonPrincipal>
            </div>
          </div>
        </Modale>
      )}
      {receivingPo && (
        <Modale
          open={true}
          onClose={() => setReceivingPo(null)}
          title={t('depenses.receptionTitre', undefined, { numero: receivingPo.number })}
          subtitle={dp.receptionSousTitre}
          maxWidthClass="max-w-xl"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const receivedByLine: Record<string, number> = {};
              receivingPo.lines.forEach((l) => {
                receivedByLine[l.id] = parseFloat(receivedQtyMap[l.id] || '0') || 0;
              });
              const res = await receptionnerBonCommande({
                poId: receivingPo.id,
                date: receiveDate,
                warehouseId: receiveWarehouseId || undefined,
                receivedByLine,
              });
              if (res.ok) setReceivingPo(null);
            }}
            className="space-y-3 text-xs"
          >
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">{dp.dateReception}</label>
                <input type="date" value={receiveDate} onChange={(e) => setReceiveDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{dp.entrepot}</label>
                <select value={receiveWarehouseId} onChange={(e) => setReceiveWarehouseId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
                  {(company.warehouses || []).map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <table className="w-full">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="px-2 py-2 text-left">{dp.colArticle}</th>
                    <th className="px-2 py-2 text-right">{dp.colCommandee}</th>
                    <th className="px-2 py-2 text-right">{dp.colDejaRecu}</th>
                    <th className="px-2 py-2 text-right">{dp.colAReceptionner}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {receivingPo.lines.map((l) => (
                    <tr key={l.id}>
                      <td className="px-2 py-2 font-medium">{l.description}</td>
                      <td className="px-2 py-2 text-right font-mono">{l.qtyOrdered}</td>
                      <td className="px-2 py-2 text-right font-mono text-slate-500">{l.qtyReceived}</td>
                      <td className="px-2 py-2 text-right">
                        <input
                          type="number"
                          min="0"
                          max={Math.max(0, l.qtyOrdered - l.qtyReceived)}
                          value={receivedQtyMap[l.id] || '0'}
                          onChange={(e) => setReceivedQtyMap((prev) => ({ ...prev, [l.id]: e.target.value }))}
                          className="w-20 px-2 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setReceivingPo(null)}>{dp.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit">{dp.comptabiliserReception}</BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}
      {refundingCredit && (
        <Modale
          open={true}
          onClose={() => setRefundingCredit(null)}
          title={t('depenses.encaisserCreditTitre', undefined, { numero: refundingCredit.number })}
          maxWidthClass="max-w-md"
        >
          <div className="space-y-4 text-xs">
            <div>
              <strong>{dp.fournisseurLabel}</strong> {getVendorName(refundingCredit.vendorId)}
            </div>
            <div>
              <strong>{dp.montantDisponible}</strong>{' '}
              <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                {formaterMontant(
                  refundingCredit.totalCents - refundingCredit.withholdingCents - refundingCredit.paidCents,
                  refundingCredit.currency
                )}
              </span>
            </div>
            <div>
              <label className="block font-semibold mb-1">{dp.compteDestinataire}</label>
              <select
                value={payBankId}
                onChange={(e) => setPayBankId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {company.bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.currency})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <BoutonSecondaire onClick={() => setRefundingCredit(null)}>{dp.annuler}</BoutonSecondaire>
              <BoutonPrincipal
                onClick={async () => {
                  const due =
                    refundingCredit.totalCents -
                    refundingCredit.withholdingCents -
                    refundingCredit.paidCents;
                  const res = await encaisserRemboursementFournisseur({
                    vendorCreditId: refundingCredit.id,
                    bankAccountId: payBankId,
                    date: todayIso,
                    amountCents: due,
                    reference: `RMB-${refundingCredit.number}`,
                  });
                  if (res.ok) setRefundingCredit(null);
                }}
              >
                {dp.confirmerEncaissement}
              </BoutonPrincipal>
            </div>
          </div>
        </Modale>
      )}
      {returningPo && (
        <Modale
          open={true}
          onClose={() => setReturningPo(null)}
          title={t('depenses.retourFournisseurTitre', undefined, { numero: returningPo.number })}
          subtitle={dp.retourFournisseurSousTitre}
          maxWidthClass="max-w-lg"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const line = returningPo.lines.find((l) => l.id === returnLineId);
              const q = Number(returnQty || 0);
              if (!line || !Number.isFinite(q) || q <= 0 || q > line.qtyReceived) return;
              setReturnSubmitting(true);
              try {
                const res = await retournerBonCommandeFournisseur({
                  poId: returningPo.id,
                  lineId: line.id,
                  productId: line.productId,
                  quantity: q,
                  date: returnDate,
                  warehouseId: returnWarehouseId || undefined,
                  reason: returnReason.trim() || undefined,
                });
                if (res.ok) setReturningPo(null);
              } finally {
                setReturnSubmitting(false);
              }
            }}
            className="space-y-3 text-xs"
          >
            <div>
              <label className="block font-semibold mb-1">{dp.colArticle}</label>
              <select
                value={returnLineId}
                onChange={(e) => setReturnLineId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {returningPo.lines
                  .filter((l) => l.qtyReceived > 0)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.description} ({dp.retourQteRecue}: {l.qtyReceived})
                    </option>
                  ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">{dp.retourQteLabel}</label>
                <input
                  type="number"
                  step="0.001"
                  min="0.001"
                  max={returningPo.lines.find((l) => l.id === returnLineId)?.qtyReceived || 1}
                  required
                  value={returnQty}
                  onChange={(e) => setReturnQty(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{dp.colDate}</label>
                <input
                  type="date"
                  value={returnDate}
                  onChange={(e) => setReturnDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            {(company.warehouses || []).length > 0 && (
              <div>
                <label className="block font-semibold mb-1">{dp.entrepot}</label>
                <select
                  value={returnWarehouseId}
                  onChange={(e) => setReturnWarehouseId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {(company.warehouses || []).map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block font-semibold mb-1">{dp.retourMotifLabel}</label>
              <input
                type="text"
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder={dp.retourMotifPlaceholder}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire type="button" onClick={() => setReturningPo(null)}>
                {dp.annuler}
              </BoutonSecondaire>
              <BoutonPrincipal type="submit" disabled={returnSubmitting}>
                {dp.retourConfirmerBtn}
              </BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}
    </div>
  );
}
