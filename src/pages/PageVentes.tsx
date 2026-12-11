// ============================================================================
// MODULE 3.3 — VENTES, CLIENTS, PRODUITS, DEVIS, FACTURES & ENCAISSEMENTS
// ============================================================================

import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Download,
  ExternalLink,
  Mail,
  Pencil,
  Plus,
  Printer,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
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
import { ApercuCodeBarre } from '../composants/interface/ApercuCodeBarre';
import {
  ModaleEditeurVente,
  ModaleEncaissementClient,
  ModaleProduit,
} from '../composants/transactions/ModalesTransactions';
import { ModaleImportProduits } from '../composants/ventes/ModaleImportProduits';
import { SectionCrmClients } from '../composants/ventes/SectionCrmClients';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { calculerBalanceAgee } from '../moteur/moteurComptable';
import { clientApi } from '../services/clientApi';
import {
  deduireSourceCodeBarre,
  listerCodesBarresProduit,
  normaliserCodeBarreStrict,
  produitPossedeCodeBarre,
} from '../utilitaires/codesBarres';
import { utiliserTraduction } from '../traductions';
import type { DocumentVente, Produit } from '../types/comptabilite';
import {
  exporterVersCsv,
  exporterVersExcel,
  genererPdfDocumentVente,
  genererPdfReleveClient,
} from '../utilitaires/exportations';
import { obtenirDecimalesDevise } from '../configuration/devises';
import {
  convertirCentimesVersBase,
  dateDuJourDansFuseau,
  depuisCentimes,
  formaterDateFr,
  formaterMontant,
  formaterMontantCompact,
} from '../utilitaires/monnaie';

export function PageVentes() {
  const {
    obtenirEntrepriseActive,
    activeSubTab,
    definirSousOnglet,
    definirModaleRapide,
    mettreAJourStatutDocumentVente,
    convertirDevisEnFacture,
    imputerAvoirSurFacture,
    imputerAcompteSurFacture,
    radierCreanceIrrecouvrable,
    definirJetonFacturePublique,
    afficherNotification,
    initialiserDepuisApi,
    currentUserRole,
  } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const vt = dict.ventes;

  const company = obtenirEntrepriseActive();
  const baseCurrency = company.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(company.settings.timezone);
  const tab = activeSubTab || 'factures';

  const [statusFilter, setStatusFilter] = useState<string>('tous');
  const [editingDoc, setEditingDoc] = useState<DocumentVente | null>(null);
  const [editingProduct, setEditingProduct] = useState<Produit | null>(null);
  const [labelProduct, setLabelProduct] = useState<Produit | null>(null);
  const [importProduitsOuvert, setImportProduitsOuvert] = useState(false);
  const [generationManquantsEnCours, setGenerationManquantsEnCours] = useState(false);
  const [payTarget, setPayTarget] = useState<{ customerId: string; invoiceId: string } | null>(null);
  const [emailPreviewDoc, setEmailPreviewDoc] = useState<DocumentVente | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [applyTargetInvoiceBySource, setApplyTargetInvoiceBySource] = useState<Record<string, string>>({});

  const peutGererProduits =
    !currentUserRole ||
    ['Propriétaire', 'Administrateur', 'Comptable', 'Gestionnaire de ventes'].includes(
      currentUserRole
    );
  const nbProduitsSansCodeBarre = useMemo(
    () => company.products.filter((p) => listerCodesBarresProduit(p).length === 0).length,
    [company.products]
  );

  const genererCodesManquantsCatalogue = async () => {
    if (generationManquantsEnCours || nbProduitsSansCodeBarre === 0) return;
    setGenerationManquantsEnCours(true);
    try {
      const res = await clientApi.genererCodesBarresManquants(false);
      if (!res.ok) {
        afficherNotification({
          title: res.error || 'Impossible de générer les codes-barres manquants.',
          variant: 'erreur',
        });
        return;
      }
      await initialiserDepuisApi();
      afficherNotification({
        title: `${res.count} code(s)-barres EAN-13 interne(s) généré(s).`,
        variant: 'succes',
      });
    } finally {
      setGenerationManquantsEnCours(false);
    }
  };

  const invoices = useMemo(
    () =>
      company.salesDocuments
        .filter((d) => d.type === 'facture' || d.type === 'note_credit' || d.type === 'recu_vente')
        .filter((d) => (statusFilter === 'tous' ? true : d.status === statusFilter))
        .sort((a, b) => b.date.localeCompare(a.date)),
    [company.salesDocuments, statusFilter]
  );

  const quotes = useMemo(
    () =>
      company.salesDocuments
        .filter((d) => d.type === 'devis' || d.type === 'prefacture' || d.type === 'commande')
        .sort((a, b) => b.date.localeCompare(a.date)),
    [company.salesDocuments]
  );

  const aging = useMemo(() => {
    const open = company.salesDocuments
      .filter((d) => d.type === 'facture' && d.status !== 'payée' && d.status !== 'annulée' && d.status !== 'brouillon')
      .map((d) => ({
        contactId: d.customerId,
        contactName: company.customers.find((c) => c.id === d.customerId)?.name || vt.clientFallback,
        dueDate: d.dueDate,
        openAmountBaseCents: convertirCentimesVersBase(
          Math.max(0, d.totalCents - (d.withholdingCents || 0) - d.paidCents),
          d.exchangeRate || 1
        ),
      }));
    return calculerBalanceAgee(open, todayIso);
  }, [company.salesDocuments, company.customers, todayIso, vt.clientFallback]);

  const unappliedCreditsCents = useMemo(
    () =>
      company.salesDocuments
        .filter((d) => d.type === 'note_credit' && d.status !== 'annulée' && d.status !== 'brouillon')
        .reduce(
          (s, d) =>
            s +
            convertirCentimesVersBase(
              Math.max(0, d.totalCents - (d.withholdingCents || 0) - d.paidCents),
              d.exchangeRate || 1
            ),
          0
        ),
    [company.salesDocuments]
  );

  const totalOpenCents = aging.totals.totalCents;
  const overdueCents = company.salesDocuments
    .filter((d) => d.type === 'facture' && d.status === 'en_retard')
    .reduce(
      (s, d) =>
        s +
        convertirCentimesVersBase(
          Math.max(0, d.totalCents - (d.withholdingCents || 0) - d.paidCents),
          d.exchangeRate || 1
        ),
      0
    );

  const getCustomerName = (id: string) => company.customers.find((c) => c.id === id)?.name || '—';

  const handleExportInvoices = (format: 'excel' | 'csv') => {
    const rows = invoices.map((d) => {
      const dec = obtenirDecimalesDevise(d.currency);
      return {
        [vt.expNumero]: d.number,
        [vt.expType]: d.type,
        [vt.expDate]: formaterDateFr(d.date),
        [vt.expEcheance]: formaterDateFr(d.dueDate),
        [vt.expClient]: getCustomerName(d.customerId),
        [vt.expDevise]: d.currency,
        [vt.expTotalTtc]: depuisCentimes(d.totalCents, d.currency).toFixed(dec),
        [vt.expPaye]: depuisCentimes(d.paidCents, d.currency).toFixed(dec),
        [vt.expStatut]: dict.statuts[d.status as keyof typeof dict.statuts] || d.status,
      };
    });
    if (format === 'excel') exporterVersExcel('factures_ventes.xlsx', vt.expSheet, rows);
    else exporterVersCsv('factures_ventes.csv', rows);
  };

  const handleExportCustomers = (format: 'excel' | 'csv') => {
    const customFieldNames = Array.from(
      new Set(company.customers.flatMap((customer) => Object.keys(customer.customFields || {})))
    ).sort((a, b) => a.localeCompare(b));
    const rows = company.customers.map((customer) => ({
      [vt.colCode]: customer.code,
      [vt.colRaisonSociale]: customer.name,
      [vt.expClientCompany]: customer.companyName || '',
      [vt.expClientEmail]: customer.email,
      [vt.expClientPhone]: customer.phone,
      [vt.expClientAddress]: customer.address,
      [vt.colVille]: customer.city,
      [vt.expClientNif]: customer.nif || '',
      [vt.expClientPaymentTerms]: customer.paymentTermsDays,
      [vt.colDevise]: customer.currency,
      [vt.expClientCategory]: customer.category,
      [vt.expClientNotes]: customer.notes || '',
      [vt.expClientActive]: customer.isActive,
      [vt.expClientCreatedAt]: customer.createdAt ? formaterDateFr(customer.createdAt) : '',
      ...Object.fromEntries(
        customFieldNames.map((fieldName) => [
          `${vt.expClientCustomField} - ${fieldName}`,
          customer.customFields?.[fieldName] || '',
        ])
      ),
    }));
    if (format === 'excel') exporterVersExcel('clients.xlsx', vt.expClientsSheet, rows);
    else exporterVersCsv('clients.csv', rows);
  };

  return (
    <div className="space-y-6">
      <EntetePage
        title={vt.titre}
        subtitle={vt.sousTitre}
        actions={
          <>
            <BoutonSecondaire onClick={() => definirModaleRapide('sales_receipt')}>
              <Plus className="w-4 h-4" /> {vt.recuComptoir}
            </BoutonSecondaire>
            <BoutonSecondaire onClick={() => definirModaleRapide('batch_entry')}>
              {vt.saisieLots}
            </BoutonSecondaire>
            <BoutonSecondaire onClick={() => definirModaleRapide('quote')}>
              <Plus className="w-4 h-4" /> {vt.nouveauDevis}
            </BoutonSecondaire>
            <BoutonSecondaire onClick={() => definirModaleRapide('payment_in')}>
              {vt.encaissement}
            </BoutonSecondaire>
            <BoutonPrincipal onClick={() => definirModaleRapide('invoice')}>
              <Plus className="w-4 h-4" /> {vt.nouvelleFacture}
            </BoutonPrincipal>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <CarteStatistique
          label={vt.creancesOuvertes}
          value={formaterMontantCompact(totalOpenCents, baseCurrency)}
          valueTitle={formaterMontant(totalOpenCents, baseCurrency)}
          meta={t('ventes.clientsAvecSolde', undefined, { count: aging.rows.length })}
        />
        <CarteStatistique
          label={vt.facturesEnRetard}
          value={formaterMontantCompact(overdueCents, baseCurrency)}
          valueTitle={formaterMontant(overdueCents, baseCurrency)}
          tone={overdueCents > 0 ? 'danger' : 'positive'}
          meta={vt.relancesRecommandees}
        />
        <CarteStatistique
          label={vt.devisEnCours}
          value={String(quotes.filter((q) => q.status !== 'converti').length)}
          meta={vt.convertibles1Clic}
        />
        <CarteStatistique
          label={vt.catalogueActif}
          value={t('ventes.articlesCount', undefined, { count: company.products.length })}
          meta={t('ventes.sousSeuilAlerte', undefined, {
            count: company.products.filter((p) => p.trackInventory && p.stockQty <= p.reorderPoint).length,
          })}
        />
      </div>

      <OngletsSegmentes
        activeTab={tab}
        onChange={(id) => definirSousOnglet(id)}
        tabs={[
          { id: 'factures', label: vt.tabFactures, count: invoices.length },
          { id: 'devis', label: vt.tabDevis, count: quotes.length },
          { id: 'avoirs', label: vt.tabAvoirs },
          { id: 'clients', label: vt.tabClients, count: company.customers.length },
          { id: 'crm', label: vt.tabCrm },
          { id: 'produits', label: vt.tabProduits, count: company.products.length },
          { id: 'encaissements', label: vt.tabEncaissements, count: company.customerPayments.length },
          { id: 'agee', label: vt.tabAgee },
        ]}
      />

      {/* ONGLET 1 : FACTURES */}
      {tab === 'factures' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['tous', 'brouillon', 'envoyée', 'vue', 'partiellement_payée', 'en_retard', 'payée', 'annulée'] as const).map(
                (st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer ${
                      statusFilter === st
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border-transparent'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {st === 'tous' ? vt.toutes : dict.statuts[st]}
                  </button>
                )
              )}
            </div>
            <div className="flex items-center gap-2">
              <BoutonSecondaire onClick={() => handleExportInvoices('csv')}>
                <Download className="w-3.5 h-3.5" /> {vt.csv}
              </BoutonSecondaire>
              <BoutonSecondaire onClick={() => handleExportInvoices('excel')}>
                <Download className="w-3.5 h-3.5" /> {vt.excel}
              </BoutonSecondaire>
            </div>
          </div>

          <TableauDonnees
            data={invoices}
            selectable
            bulkActions={(ids, clear) => (
              <div className="flex items-center gap-2">
                <BoutonSecondaire
                  onClick={() => {
                    ids.forEach((id) => mettreAJourStatutDocumentVente(id, 'envoyée'));
                    clear();
                  }}
                >
                  <Mail className="w-3.5 h-3.5" /> {vt.envoyerSelection}
                </BoutonSecondaire>
              </div>
            )}
            searchPlaceholder={vt.searchFactures}
            searchFilter={(r, q) =>
              r.number.toLowerCase().includes(q) ||
              getCustomerName(r.customerId).toLowerCase().includes(q) ||
              (r.lines || []).some((l) => (l.description || '').toLowerCase().includes(q))
            }
            columns={[
              {
                key: 'num',
                header: vt.colNumDoc,
                sortValue: (r) => r.number,
                render: (r) => (
                  <div>
                    <button
                      type="button"
                      onClick={() => setEditingDoc(r)}
                      className="font-mono font-semibold text-xs text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      {r.number}
                    </button>
                    {r.isRecurring && <span className="ml-1.5 text-[10px] text-slate-400">{vt.recurrente}</span>}
                  </div>
                ),
              },
              {
                key: 'date',
                header: vt.colDateEcheance,
                sortValue: (r) => r.date,
                render: (r) => (
                  <div className="text-xs">
                    <div className="font-mono">{formaterDateFr(r.date)}</div>
                    <div className="text-[11px] text-slate-400 font-mono">
                      {vt.echPrefix} {formaterDateFr(r.dueDate)}
                    </div>
                  </div>
                ),
              },
              {
                key: 'client',
                header: vt.colClient,
                sortValue: (r) => getCustomerName(r.customerId),
                render: (r) => <span className="text-xs font-medium">{getCustomerName(r.customerId)}</span>,
              },
              {
                key: 'articles',
                header: vt.colArticles,
                sortValue: (r) => r.lines?.[0]?.description || '',
                render: (r) => {
                  const lignes = (r.lines || []).filter((l) => (l.description || '').trim().length > 0);
                  if (lignes.length === 0) {
                    return <span className="text-xs text-slate-400">—</span>;
                  }
                  const premier = lignes[0].description.trim();
                  const autres = lignes.length - 1;
                  const infoBulle = lignes
                    .map((l) => `${l.quantity} × ${l.description.trim()}`)
                    .join('\n');
                  return (
                    <div
                      className="flex items-center gap-1.5 min-w-0 max-w-[240px]"
                      title={infoBulle}
                    >
                      <span className="text-xs text-slate-700 dark:text-slate-200 truncate">
                        {premier}
                      </span>
                      {autres > 0 && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono font-semibold text-slate-600 dark:text-slate-300">
                          +{autres}
                        </span>
                      )}
                    </div>
                  );
                },
              },
              {
                key: 'total',
                header: vt.colTotalTtc,
                align: 'right',
                sortValue: (r) => r.totalCents,
                render: (r) => <span className="text-xs font-semibold">{formaterMontant(r.totalCents, r.currency)}</span>,
                footerSum: () =>
                  formaterMontant(
                    invoices.reduce((s, d) => s + convertirCentimesVersBase(d.totalCents, d.exchangeRate || 1), 0),
                    baseCurrency
                  ),
              },
              {
                key: 'open',
                header: vt.colResteDu,
                align: 'right',
                sortValue: (r) => Math.max(0, r.totalCents - (r.withholdingCents || 0) - r.paidCents),
                render: (r) => {
                  const open = Math.max(0, r.totalCents - (r.withholdingCents || 0) - r.paidCents);
                  return (
                    <span className={`text-xs ${open > 0 ? 'font-semibold text-amber-700 dark:text-amber-400' : 'text-slate-400'}`}>
                      {formaterMontant(open, r.currency)}
                    </span>
                  );
                },
              },
              {
                key: 'status',
                header: vt.colStatut,
                sortValue: (r) => r.status,
                render: (r) => <BadgeStatut status={r.status} />,
              },
              {
                key: 'actions',
                header: vt.colActions,
                align: 'right',
                render: (r) => {
                  const cust = company.customers.find((c) => c.id === r.customerId);
                  const open = Math.max(0, r.totalCents - (r.withholdingCents || 0) - r.paidCents);
                  return (
                    <div className="flex items-center justify-end gap-1">
                      {open > 0 && r.type === 'facture' && r.status !== 'annulée' && r.status !== 'brouillon' && (
                        <button
                          type="button"
                          onClick={() => setPayTarget({ customerId: r.customerId, invoiceId: r.id })}
                          className="px-2 py-1 text-[11px] font-semibold rounded bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                        >
                          {vt.encaisser}
                        </button>
                      )}
                      {r.status === 'brouillon' && (
                        <button
                          type="button"
                          onClick={() => setEmailPreviewDoc(r)}
                          className="px-2 py-1 text-[11px] font-semibold rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {vt.envoyer}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => definirJetonFacturePublique(r.shareToken)}
                        className="p-1.5 text-slate-400 hover:text-emerald-600 cursor-pointer"
                        title={vt.lienPublicClient}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => cust && genererPdfDocumentVente({ doc: r, customer: cust, company: company.settings })}
                        className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        title={vt.telechargerPdf}
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                      {r.status !== 'annulée' && (
                        <button
                          type="button"
                          onClick={() => mettreAJourStatutDocumentVente(r.id, 'annulée')}
                          className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                          title={vt.annulerExtourne}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                },
              },
            ]}
          />
        </div>
      )}

      {/* ONGLET 2 : DEVIS, PRÉFACTURES & COMMANDES */}
      {tab === 'devis' && (
        <div className="space-y-3">
          <div className="flex flex-wrap justify-end gap-2">
            <BoutonSecondaire onClick={() => definirModaleRapide('prefacture')}>
              <Plus className="w-3.5 h-3.5" /> {vt.nouvellePrefacture}
            </BoutonSecondaire>
            <BoutonSecondaire onClick={() => definirModaleRapide('customer_order')}>
              <Plus className="w-3.5 h-3.5" /> {vt.bonCommandeClient}
            </BoutonSecondaire>
          </div>
          <TableauDonnees
            data={quotes}
            searchPlaceholder={vt.searchDevis}
            searchFilter={(r, q) => r.number.toLowerCase().includes(q) || getCustomerName(r.customerId).toLowerCase().includes(q)}
            columns={[
              {
                key: 'num',
                header: vt.colNumDoc,
                render: (r) => (
                  <div>
                    <span className="font-mono font-semibold text-xs">{r.number}</span>
                    <div className="text-[10px] text-slate-400">
                      {r.type === 'prefacture' ? vt.typePrefacture : r.type === 'commande' ? vt.typeCommande : vt.typeDevis}
                    </div>
                  </div>
                ),
              },
              { key: 'date', header: vt.colDate, render: (r) => <span className="font-mono text-xs">{formaterDateFr(r.date)}</span> },
              { key: 'client', header: vt.colClient, render: (r) => <span className="text-xs font-medium">{getCustomerName(r.customerId)}</span> },
              { key: 'tot', header: vt.colTotalTtc, align: 'right', render: (r) => <span className="text-xs font-semibold">{formaterMontant(r.totalCents, r.currency)}</span> },
              { key: 'st', header: vt.colStatut, render: (r) => <BadgeStatut status={r.status} /> },
              {
                key: 'act',
                header: vt.colActions,
                align: 'right',
                render: (r) => {
                  const cust = company.customers.find((c) => c.id === r.customerId);
                  return (
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => cust && genererPdfDocumentVente({ doc: r, customer: cust, company: company.settings })}
                        className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        title={vt.telechargerPdf}
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                      {r.status !== 'converti' ? (
                        <BoutonPrincipal
                          onClick={async () => {
                            const inv = await convertirDevisEnFacture(r.id);
                            if (inv) definirSousOnglet('factures');
                          }}
                        >
                          <ArrowRight className="w-3.5 h-3.5" /> {vt.convertirFacture}
                        </BoutonPrincipal>
                      ) : (
                        <span className="text-xs text-slate-400">{vt.factureTag}</span>
                      )}
                    </div>
                  );
                },
              },
            ]}
          />
        </div>
      )}

      {/* ONGLET 2B : AVOIRS & ACOMPTES À IMPUTER */}
      {tab === 'avoirs' && (() => {
        const openCredits = company.salesDocuments.filter(
          (d) =>
            d.type === 'note_credit' &&
            d.status !== 'annulée' &&
            d.status !== 'brouillon' &&
            d.totalCents - (d.withholdingCents || 0) - d.paidCents > 0
        );
        const openDeposits = company.customerPayments.filter((p) => {
          const allocated = p.allocations.reduce((s, a) => s + a.amountCents, 0);
          return p.amountCents - allocated > 0;
        });

        return (
          <div className="space-y-3">
            <div className="flex justify-end">
              <BoutonSecondaire onClick={() => definirModaleRapide('customer_refund')}>
                <Plus className="w-3.5 h-3.5" /> {vt.emettreRemboursement}
              </BoutonSecondaire>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Carte title={vt.avoirsDisponibles} subtitle={vt.avoirsSousTitre}>
                {openCredits.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">{vt.aucunAvoir}</div>
                ) : (
                  <div className="space-y-2.5 text-xs">
                    {openCredits.map((cn) => {
                      const available = Math.max(0, cn.totalCents - (cn.withholdingCents || 0) - cn.paidCents);
                      const custInvs = company.salesDocuments.filter(
                        (i) =>
                          i.customerId === cn.customerId &&
                          i.type === 'facture' &&
                          i.status !== 'payée' &&
                          i.status !== 'annulée' &&
                          i.status !== 'brouillon' &&
                          i.totalCents - (i.withholdingCents || 0) - i.paidCents > 0
                      );
                      const targetId = applyTargetInvoiceBySource[cn.id] || custInvs[0]?.id || '';
                      return (
                        <div key={cn.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
                          <div className="flex justify-between">
                            <span className="font-mono font-bold">{cn.number} · {getCustomerName(cn.customerId)}</span>
                            <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                              {formaterMontant(available, cn.currency)}
                            </span>
                          </div>
                          {custInvs.length === 0 ? (
                            <div className="text-[11px] text-slate-400">{vt.aucuneFactureOuverte}</div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <select
                                value={targetId}
                                onChange={(e) => setApplyTargetInvoiceBySource((prev) => ({ ...prev, [cn.id]: e.target.value }))}
                                className="flex-1 px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                              >
                                {custInvs.map((inv) => (
                                  <option key={inv.id} value={inv.id}>
                                    {inv.number} ({t('ventes.resteOption', undefined, {
                                      montant: formaterMontant(inv.totalCents - (inv.withholdingCents || 0) - inv.paidCents, inv.currency),
                                    })})
                                  </option>
                                ))}
                              </select>
                              <BoutonPrincipal
                                onClick={() =>
                                  imputerAvoirSurFacture({
                                    creditNoteId: cn.id,
                                    invoiceId: targetId,
                                    amountForeignCents: available,
                                  })
                                }
                              >
                                {vt.imputer}
                              </BoutonPrincipal>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Carte>

              <Carte title={vt.acomptesRecus} subtitle={vt.acomptesSousTitre}>
                {openDeposits.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">{vt.aucunAcompte}</div>
                ) : (
                  <div className="space-y-2.5 text-xs">
                    {openDeposits.map((dep) => {
                      const allocated = dep.allocations.reduce((s, a) => s + a.amountCents, 0);
                      const available = dep.amountCents - allocated;
                      const custInvs = company.salesDocuments.filter(
                        (i) =>
                          i.customerId === dep.customerId &&
                          i.type === 'facture' &&
                          i.status !== 'payée' &&
                          i.status !== 'annulée' &&
                          i.status !== 'brouillon' &&
                          i.totalCents - (i.withholdingCents || 0) - i.paidCents > 0
                      );
                      const targetId = applyTargetInvoiceBySource[dep.id] || custInvs[0]?.id || '';
                      return (
                        <div key={dep.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
                          <div className="flex justify-between">
                            <span className="font-mono font-bold">{dep.number} · {getCustomerName(dep.customerId)}</span>
                            <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                              {formaterMontant(available, dep.currency)}
                            </span>
                          </div>
                          {custInvs.length === 0 ? (
                            <div className="text-[11px] text-slate-400">{vt.aucuneFactureOuverte}</div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <select
                                value={targetId}
                                onChange={(e) => setApplyTargetInvoiceBySource((prev) => ({ ...prev, [dep.id]: e.target.value }))}
                                className="flex-1 px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                              >
                                {custInvs.map((inv) => (
                                  <option key={inv.id} value={inv.id}>
                                    {inv.number} ({t('ventes.resteOption', undefined, {
                                      montant: formaterMontant(inv.totalCents - (inv.withholdingCents || 0) - inv.paidCents, inv.currency),
                                    })})
                                  </option>
                                ))}
                              </select>
                              <BoutonPrincipal
                                onClick={() =>
                                  imputerAcompteSurFacture({
                                    depositPaymentId: dep.id,
                                    invoiceId: targetId,
                                    amountForeignCents: available,
                                    date: todayIso,
                                  })
                                }
                              >
                                {vt.imputer}
                              </BoutonPrincipal>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Carte>
            </div>
          </div>
        );
      })()}

      {/* ONGLET 3 : CLIENTS */}
      {tab === 'clients' && (
        <div className="space-y-4">
          <div className="flex flex-wrap justify-end gap-2">
            <BoutonSecondaire
              onClick={() => handleExportCustomers('csv')}
              disabled={company.customers.length === 0}
            >
              <Download className="w-3.5 h-3.5" /> {vt.exporterTousLesClients} · {vt.csv}
            </BoutonSecondaire>
            <BoutonSecondaire
              onClick={() => handleExportCustomers('excel')}
              disabled={company.customers.length === 0}
            >
              <Download className="w-3.5 h-3.5" /> {vt.exporterTousLesClients} · {vt.excel}
            </BoutonSecondaire>
            <BoutonSecondaire onClick={() => definirModaleRapide('customer')}>
              <Plus className="w-4 h-4" /> {vt.nouveauClient}
            </BoutonSecondaire>
          </div>
          <TableauDonnees
            data={company.customers}
            onRowClick={(c) => setSelectedCustomerId(c.id)}
            searchPlaceholder={vt.searchClients}
            searchFilter={(r, q) =>
              r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q) || r.city.toLowerCase().includes(q)
            }
            columns={[
              { key: 'code', header: vt.colCode, render: (c) => <span className="font-mono text-xs">{c.code}</span> },
              {
                key: 'name',
                header: vt.colRaisonSociale,
                sortValue: (c) => c.name,
                render: (c) => (
                  <div>
                    <div className="font-semibold text-xs">{c.name}</div>
                    <div className="text-[11px] text-slate-400">{c.email} · {c.phone}</div>
                  </div>
                ),
              },
              { key: 'city', header: vt.colVille, render: (c) => <span className="text-xs">{c.city}</span> },
              { key: 'curr', header: vt.colDevise, render: (c) => <span className="font-mono text-xs">{c.currency}</span> },
              {
                key: 'bal',
                header: vt.colSoldeEncaisser,
                align: 'right',
                render: (c) => {
                  const bal = company.salesDocuments
                    .filter((d) => d.customerId === c.id && d.type === 'facture' && d.status !== 'annulée' && d.status !== 'brouillon')
                    .reduce((s, d) => s + Math.max(0, d.totalCents - (d.withholdingCents || 0) - d.paidCents), 0);
                  return <span className="font-semibold text-xs">{formaterMontant(bal, c.currency)}</span>;
                },
              },
              {
                key: 'stmt',
                header: vt.colReleve,
                align: 'right',
                render: (c) => (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      genererPdfReleveClient({
                        customer: c,
                        company: company.settings,
                        documents: company.salesDocuments,
                        payments: company.customerPayments,
                      });
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Printer className="w-3 h-3" /> {vt.relevePdf}
                  </button>
                ),
              },
            ]}
          />
        </div>
      )}

      {/* ONGLET 3B : CRM, OFFRES, CONTRATS & AVIS */}
      {tab === 'crm' && <SectionCrmClients />}

      {/* ONGLET 4 : PRODUITS & SERVICES */}
      {tab === 'produits' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-end gap-2">
            {peutGererProduits && nbProduitsSansCodeBarre > 0 && (
              <BoutonSecondaire
                onClick={genererCodesManquantsCatalogue}
                disabled={generationManquantsEnCours}
              >
                <Sparkles className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                {generationManquantsEnCours
                  ? 'Génération…'
                  : `Générer les codes manquants (${nbProduitsSansCodeBarre})`}
              </BoutonSecondaire>
            )}
            {peutGererProduits && (
              <BoutonSecondaire onClick={() => setImportProduitsOuvert(true)}>
                <Upload className="w-4 h-4" />
                Importer Excel / CSV
              </BoutonSecondaire>
            )}
            {peutGererProduits && (
              <BoutonPrincipal onClick={() => definirModaleRapide('product')}>
                <Plus className="w-4 h-4" /> {vt.nouveauProduit}
              </BoutonPrincipal>
            )}
          </div>
          <TableauDonnees
            data={company.products}
            searchPlaceholder={vt.searchProduits}
            searchFilter={(r, q) => {
              const qCode = normaliserCodeBarreStrict(q).toLowerCase();
              const codes = listerCodesBarresProduit(r);
              return (
                r.name.toLowerCase().includes(q) ||
                r.sku.toLowerCase().includes(q) ||
                r.category.toLowerCase().includes(q) ||
                (Boolean(qCode) &&
                  (codes.some((c) => c.toLowerCase().includes(qCode)) ||
                    produitPossedeCodeBarre(r, qCode)))
              );
            }}
            columns={[
              { key: 'sku', header: vt.colRef, render: (p) => <span className="font-mono text-xs">{p.sku}</span> },
              {
                key: 'barcode',
                header: vt.colCodeBarres,
                sortValue: (p) => p.barcode || '',
                render: (p) => {
                  const codes = listerCodesBarresProduit(p);
                  const principal = p.barcode || codes[0] || '';
                  if (!principal) return <span className="text-xs text-slate-400">—</span>;
                  const src = deduireSourceCodeBarre(principal, p.barcodeSource);
                  const nbSup = Math.max(0, codes.length - 1);
                  return (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-200">
                        {principal}
                      </span>
                      <span
                        className={`text-[10px] px-1 py-0.5 rounded font-medium ${
                          src === 'GENERE'
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {src === 'GENERE' ? 'Généré' : 'Fabricant'}
                      </span>
                      {nbSup > 0 && (
                        <span className="text-[10px] font-mono text-slate-500">+{nbSup}</span>
                      )}
                    </div>
                  );
                },
              },
              {
                key: 'name',
                header: vt.colProduitService,
                sortValue: (p) => p.name,
                render: (p) => (
                  <div>
                    <div className="font-semibold text-xs">{p.name}</div>
                    <div className="text-[11px] text-slate-400">{p.category} · {p.type}</div>
                  </div>
                ),
              },
              { key: 'price', header: vt.colPrixVenteHt, align: 'right', sortValue: (p) => p.salePriceCents, render: (p) => <span className="text-xs">{formaterMontant(p.salePriceCents, baseCurrency)}</span> },
              { key: 'cost', header: vt.colCoutCmup, align: 'right', render: (p) => <span className="text-xs text-slate-500">{p.trackInventory ? formaterMontant(p.purchaseCostCents, baseCurrency) : '—'}</span> },
              {
                key: 'stock',
                header: vt.colStock,
                align: 'right',
                sortValue: (p) => p.stockQty,
                render: (p) =>
                  p.trackInventory ? (
                    <span className={`font-mono text-xs font-semibold ${p.stockQty <= p.reorderPoint ? 'text-amber-600' : ''}`}>
                      {p.stockQty} {p.unit}
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">{vt.serviceLabel}</span>
                  ),
              },
              {
                key: 'actions',
                header: vt.colActions,
                align: 'right',
                render: (p) => (
                  <div className="inline-flex items-center gap-1">
                    {Boolean(p.barcode || (p.barcodes && p.barcodes.length > 0)) && (
                      <button
                        type="button"
                        onClick={() => setLabelProduct(p)}
                        className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        title="Imprimer l'étiquette code-barres"
                        aria-label={`Imprimer l'étiquette de ${p.name}`}
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {peutGererProduits && (
                      <button
                        type="button"
                        onClick={() => setEditingProduct(p)}
                        className="p-1.5 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer"
                        title={vt.modifierProduit}
                        aria-label={vt.modifierProduit}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      {/* ONGLET 5 : ENCAISSEMENTS */}
      {tab === 'encaissements' && (
        <TableauDonnees
          data={company.customerPayments}
          searchPlaceholder={vt.searchEncaissements}
          searchFilter={(r, q) => r.number.toLowerCase().includes(q) || getCustomerName(r.customerId).toLowerCase().includes(q)}
          columns={[
            { key: 'num', header: vt.colNumRecu, render: (p) => <span className="font-mono font-semibold text-xs">{p.number}</span> },
            { key: 'date', header: vt.colDate, sortValue: (p) => p.date, render: (p) => <span className="font-mono text-xs">{formaterDateFr(p.date)}</span> },
            { key: 'cust', header: vt.colClient, render: (p) => <span className="text-xs font-medium">{getCustomerName(p.customerId)}</span> },
            { key: 'mode', header: vt.colMode, render: (p) => <span className="text-xs capitalize">{p.method.replace('_', ' ')}</span> },
            { key: 'amt', header: vt.colMontant, align: 'right', sortValue: (p) => p.amountCents, render: (p) => <span className="text-xs font-semibold text-emerald-600">{formaterMontant(p.amountCents, p.currency)}</span> },
          ]}
        />
      )}

      {/* ONGLET 6 : BALANCE ÂGÉE CLIENTS */}
      {tab === 'agee' && (
        <Carte
          title={t('ventes.ageeTitre', undefined, { devise: baseCurrency })}
          subtitle={`${t('ventes.auDate', undefined, { date: formaterDateFr(todayIso) })}${
            unappliedCreditsCents > 0
              ? t('ventes.avoirsNonImputes', undefined, {
                  avoirs: formaterMontant(unappliedCreditsCents, baseCurrency),
                  net: formaterMontant(totalOpenCents - unappliedCreditsCents, baseCurrency),
                })
              : ''
          }`}
        >
          {aging.rows.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              {vt.aucuneCreance}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2.5 text-left">{vt.colClient}</th>
                    <th className="py-2.5 text-right">{vt.j0_30}</th>
                    <th className="py-2.5 text-right">{vt.j31_60}</th>
                    <th className="py-2.5 text-right">{vt.j61_90}</th>
                    <th className="py-2.5 text-right">{vt.j90Plus}</th>
                    <th className="py-2.5 text-right">{vt.colTotalDu}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {aging.rows.map((r) => (
                    <tr key={r.contactId}>
                      <td className="py-2.5 font-medium">{r.contactName}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(r.currentCents, baseCurrency, false)}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(r.days31_60Cents, baseCurrency, false)}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-amber-600">{formaterMontant(r.days61_90Cents, baseCurrency, false)}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-red-600 font-semibold">{formaterMontant(r.days90PlusCents, baseCurrency, false)}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums font-bold">{formaterMontant(r.totalCents, baseCurrency)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-300 dark:border-slate-700 font-bold">
                    <td className="py-2.5">{vt.totalCreances}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(aging.totals.currentCents, baseCurrency, false)}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(aging.totals.days31_60Cents, baseCurrency, false)}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(aging.totals.days61_90Cents, baseCurrency, false)}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-red-600">{formaterMontant(aging.totals.days90PlusCents, baseCurrency, false)}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(aging.totals.totalCents, baseCurrency)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </Carte>
      )}

      {/* Modales contextuelles */}
      {editingDoc && (
        <ModaleEditeurVente
          docType={editingDoc.type}
          initialDoc={editingDoc}
          onClose={() => setEditingDoc(null)}
        />
      )}

      {editingProduct && (
        <ModaleProduit
          produitInitial={editingProduct}
          onClose={() => setEditingProduct(null)}
        />
      )}

      {payTarget && (
        <ModaleEncaissementClient
          initialCustomerId={payTarget.customerId}
          initialInvoiceId={payTarget.invoiceId}
          onClose={() => setPayTarget(null)}
        />
      )}

      {emailPreviewDoc && (
        <Modale
          open={true}
          onClose={() => setEmailPreviewDoc(null)}
          title={t('ventes.emailTitre', undefined, { numero: emailPreviewDoc.number })}
          maxWidthClass="max-w-lg"
        >
          <div className="space-y-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
              <div><strong>{vt.destinataire}</strong> {company.customers.find((c) => c.id === emailPreviewDoc.customerId)?.email}</div>
              <div><strong>{vt.objet}</strong> {t('ventes.factureObjet', undefined, { numero: emailPreviewDoc.number, entreprise: company.settings.name })}</div>
              <div><strong>{vt.montantLabel}</strong> {formaterMontant(emailPreviewDoc.totalCents, emailPreviewDoc.currency)}</div>
            </div>
            <p className="text-slate-600 dark:text-slate-400">
              {t('ventes.emailCorps', undefined, {
                numero: emailPreviewDoc.number,
                echeance: formaterDateFr(emailPreviewDoc.dueDate),
              })}
            </p>
            <div className="flex justify-end gap-2">
              <BoutonSecondaire onClick={() => setEmailPreviewDoc(null)}>{vt.fermer}</BoutonSecondaire>
              <BoutonPrincipal
                onClick={() => {
                  mettreAJourStatutDocumentVente(emailPreviewDoc.id, 'envoyée');
                  afficherNotification({ title: vt.emailSucces, variant: 'succes' });
                  setEmailPreviewDoc(null);
                }}
              >
                <Mail className="w-3.5 h-3.5" /> {vt.envoyerComptabiliser}
              </BoutonPrincipal>
            </div>
          </div>
        </Modale>
      )}

      {selectedCustomerId && (() => {
        const custObj = company.customers.find((c) => c.id === selectedCustomerId);
        return (
          <Modale
            open={true}
            onClose={() => setSelectedCustomerId(null)}
            title={t('ventes.ficheClientTitre', undefined, { nom: getCustomerName(selectedCustomerId) })}
            maxWidthClass="max-w-2xl"
          >
            <div className="space-y-3">
              {custObj && (
                <div className="flex justify-end">
                  <BoutonSecondaire
                    onClick={() =>
                      genererPdfReleveClient({
                        customer: custObj,
                        company: company.settings,
                        documents: company.salesDocuments,
                        payments: company.customerPayments,
                      })
                    }
                  >
                    <Printer className="w-3.5 h-3.5" /> {vt.telechargerRelevePdf}
                  </BoutonSecondaire>
                </div>
              )}
              {company.salesDocuments
                .filter((d) => d.customerId === selectedCustomerId)
                .slice(0, 12)
                .map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between p-2.5 rounded border border-slate-200 dark:border-slate-800 text-xs">
                    <div>
                      <span className="font-mono font-bold">{inv.number}</span> · {formaterDateFr(inv.date)}
                    </div>
                    <div className="flex items-center gap-3">
                      <BadgeStatut status={inv.status} />
                      <span className="font-mono font-semibold">{formaterMontant(inv.totalCents, inv.currency)}</span>
                      {inv.status === 'en_retard' && (
                        <button
                          type="button"
                          onClick={() => radierCreanceIrrecouvrable(inv.id)}
                          className="text-[11px] text-red-600 hover:underline cursor-pointer"
                        >
                          {vt.radier}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
            </div>
          </Modale>
        );
      })()}

      <ModaleImportProduits
        open={importProduitsOuvert}
        onClose={() => setImportProduitsOuvert(false)}
      />

      {labelProduct && (
        <Modale
          open={true}
          onClose={() => setLabelProduct(null)}
          title={`Étiquette code-barres — ${labelProduct.name}`}
          maxWidthClass="max-w-md"
        >
          <ApercuCodeBarre
            code={labelProduct.barcode || labelProduct.barcodes?.[0]?.code || ''}
            type={labelProduct.barcodeType || labelProduct.barcodes?.[0]?.type}
            source={deduireSourceCodeBarre(
              labelProduct.barcode || labelProduct.barcodes?.[0]?.code || '',
              labelProduct.barcodeSource || labelProduct.barcodes?.[0]?.source
            )}
            nomProduit={labelProduct.name}
            sku={labelProduct.sku}
            prixFormate={formaterMontant(labelProduct.salePriceCents, baseCurrency)}
            nomEntreprise={company.settings.name}
          />
        </Modale>
      )}
    </div>
  );
}
