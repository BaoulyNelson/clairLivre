// ============================================================================
// PARCOURS DE DÉMONSTRATION VÉRIFIÉS — CLAIRLIVRE (5 PARCOURS COMPLETS)
// Vérifie bout en bout avec montants exacts en centimes et réconciliation croisée :
//   1. Devis -> Facture -> Envoi -> Paiement partiel -> Solde -> Rapprochement
//      bancaire -> Déclaration de taxe -> Bilan & Compte de résultat
//   2. Facture fournisseur en devise étrangère (USD) -> Paiement -> Écart de change
//   3. Paie d'un employé (Brut -> Retenues -> Net) -> Écritures -> Paiement
//   4. Clôture d'un mois -> Tentative de modification / écriture / extourne refusée
//   5. Bon de commande -> Réception 3-voies -> Facture -> Kit -> Note de frais -> PCA
//
// Exécution : npx tsx src/moteur/parcoursDemo.test.ts
// ============================================================================

import assert from 'node:assert/strict';
import { creerEntrepriseDepuisModele } from '../donnees/modelesSectoriels';
import { construirePlanComptableParDefaut } from '../donnees/planComptableEtTaxes';
import type {
  BonCommandeAchat,
  CompteBancaire,
  DocumentAchat,
  DocumentVente,
  DossierEntreprise,
  EncaissementClient,
  NoteFraisEmploye,
  PaiementFournisseur,
  PeriodeFiscale,
  Produit,
  RapprochementBancaire,
  ReceptionMarchandise,
  TauxTaxe,
  TransactionBancaire,
  CyclePaie,
} from '../types/comptabilite';
import { calculerLigneDocument, versCentimes } from '../utilitaires/monnaie';
import {
  ajouterEcritureScellee,
  ajouterJournalAuditScelle,
  calculerBilan,
  calculerCompteResultat,
  calculerEcartRapprochement,
  calculerMontantsBulletinPaie,
  calculerSyntheseTaxes,
  comptabiliserCyclePaie,
  comptabiliserDocumentAchat,
  comptabiliserDocumentVente,
  comptabiliserEncaissementClient,
  comptabiliserPaiementFournisseur,
  construireEcritureValidee,
  creerEcritureExtourne,
  scellerChaineAudit,
  scellerChaineEcritures,
  verifierReconciliationCroisee,
} from './moteurComptable';
import {
  comptabiliserAssemblageKit,
  comptabiliserEcheanceEtalement,
  comptabiliserFactureDepuisBonCommande,
  comptabiliserProvisionNoteFrais,
  comptabiliserReceptionCommande,
  comptabiliserRemboursementNoteFrais,
  construireCalendrierEtalement,
} from './moteurAvance';

const accounts = construirePlanComptableParDefaut();

const taxRates: TauxTaxe[] = [
  {
    id: 'tca10',
    code: 'TCA10',
    name: 'TCA 10 %',
    ratePercent: 10,
    scope: 'les_deux',
    category: 'tca',
    isCompound: false,
    isWithholding: false,
    collectedAccountId: '2410',
    deductibleAccountId: '1410',
    isActive: true,
  },
  {
    id: 'exo',
    code: 'EXO',
    name: 'Exonéré 0 %',
    ratePercent: 0,
    scope: 'les_deux',
    category: 'exonere',
    isCompound: false,
    isWithholding: false,
    collectedAccountId: '2410',
    deductibleAccountId: '1410',
    isActive: true,
  },
];

const periods: PeriodeFiscale[] = [
  { id: 'oct_2026', name: 'Octobre 2026', startDate: '2026-10-01', endDate: '2026-10-31', isLocked: false },
  { id: 'nov_2026', name: 'Novembre 2026', startDate: '2026-11-01', endDate: '2026-11-30', isLocked: false },
];

const bankHtg: CompteBancaire = {
  id: 'bq_1',
  name: 'Unibank HTG',
  bankName: 'Unibank',
  accountNumberMasked: '****8801',
  type: 'courant',
  currency: 'HTG',
  glAccountId: 'acc_1110',
  openingBalanceCents: 0,
  lastSyncedAt: '2026-11-22',
  isSimulatedConnected: true,
};

function creerEntrepriseVierge(): DossierEntreprise {
  const tpl = creerEntrepriseDepuisModele({
    id: 'comp_journey',
    name: 'Maison Kreyòl Commerce S.A.',
    sector: 'services',
    city: 'Port-au-Prince',
    primaryCurrency: 'HTG',
    nif: '004-888-777-1',
  });
  // Capital d'ouverture de 1 000 000,00 HTG en banque
  const opening = construireEcritureValidee({
    entryNumber: 'AN-001',
    date: '2026-10-01',
    journal: 'AN',
    reference: 'CAP-INIT',
    memo: 'Capital initial en banque',
    lines: [
      { id: 'op1', accountId: 'acc_1110', accountCode: '1110', accountName: 'Unibank HTG', description: 'Banque', debitCents: versCentimes(1_000_000), creditCents: 0, currency: 'HTG' },
      { id: 'op2', accountId: 'acc_3100', accountCode: '3100', accountName: 'Capital social', description: 'Capital', debitCents: 0, creditCents: versCentimes(1_000_000), currency: 'HTG' },
    ],
    sourceType: 'ecriture_manuelle',
    createdBy: 'Admin',
    periods,
  });

  return {
    ...tpl,
    accounts,
    taxRates,
    fiscalPeriods: periods.map((p) => ({ ...p })),
    bankAccounts: [bankHtg],
    products: [],
    fixedAssets: [],
    salesDocuments: [],
    customerPayments: [],
    purchaseDocuments: [],
    vendorPayments: [],
    bankTransactions: [],
    bankReconciliations: [],
    taxDeclarations: [],
    payRuns: [],
    journalEntries: scellerChaineEcritures([opening]).reverse(),
    auditLogs: scellerChaineAudit([]),
  };
}

// ============================================================================
// PARCOURS 1 : Devis -> Facture -> Envoi -> Paiement partiel -> Solde
//              -> Rapprochement bancaire -> Déclaration TCA -> Bilan & Résultat
// ============================================================================
function executerParcours1() {
  const ds = creerEntrepriseVierge();
  const lineCalc = calculerLigneDocument({
    quantity: 1,
    unitPriceCents: versCentimes(100_000),
    discountPercent: 0,
    taxRatePercent: 10,
  });
  assert.equal(lineCalc.subtotalCents, 100_000_00);
  assert.equal(lineCalc.taxCents, 10_000_00);
  assert.equal(lineCalc.totalCents, 110_000_00);

  // 1. Création du devis (aucune écriture comptable générée)
  const quote: DocumentVente = {
    id: 'q_1',
    type: 'devis',
    number: 'DEV-2026-001',
    customerId: 'c_demo',
    date: '2026-11-02',
    dueDate: '2026-11-16',
    currency: 'HTG',
    exchangeRate: 1,
    lines: [
      {
        id: 'ql1',
        description: 'Mission de conseil financier',
        quantity: 1,
        unitPriceCents: 100_000_00,
        discountPercent: 0,
        taxRateId: 'tca10',
        accountId: '4100',
        subtotalCents: 100_000_00,
        taxCents: 10_000_00,
        totalCents: 110_000_00,
      },
    ],
    shippingCents: 0,
    depositAppliedCents: 0,
    subtotalCents: 100_000_00,
    discountTotalCents: 0,
    taxTotalCents: 10_000_00,
    withholdingCents: 0,
    totalCents: 110_000_00,
    paidCents: 0,
    status: 'accepté',
    templateStyle: 'moderne',
    shareToken: 'tok_q1',
    createdAt: '2026-11-02T09:00:00Z',
  };
  ds.salesDocuments.push(quote);
  assert.equal(ds.journalEntries.length, 1);

  // 2. Conversion en facture & Envoi -> Écriture VE-001
  quote.status = 'converti';
  const invoice: DocumentVente = {
    ...quote,
    id: 'inv_1',
    type: 'facture',
    number: 'FAC-2026-001',
    date: '2026-11-03',
    dueDate: '2026-12-03',
    status: 'envoyée',
    convertedFromId: quote.id,
    sentAt: '2026-11-03T10:00:00Z',
    shareToken: 'tok_inv1',
    createdAt: '2026-11-03T10:00:00Z',
  };
  const invEntry = comptabiliserDocumentVente({
    doc: invoice,
    customerName: 'Supermarché Delmas',
    accounts: ds.accounts,
    taxRates: ds.taxRates,
    products: ds.products,
    periods: ds.fiscalPeriods,
    entryNumber: 'VE-001',
    createdBy: 'Comptable',
  });
  invoice.journalEntryId = invEntry.id;
  ds.salesDocuments.push(invoice);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, invEntry);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);

  // 3. Paiement partiel de 40 000,00 HTG
  const pay1: EncaissementClient = {
    id: 'cp_1',
    number: 'ENC-2026-001',
    customerId: 'c_demo',
    date: '2026-11-10',
    bankAccountId: bankHtg.id,
    method: 'virement',
    currency: 'HTG',
    exchangeRate: 1,
    amountCents: 40_000_00,
    allocations: [{ documentId: invoice.id, documentNumber: invoice.number, amountCents: 40_000_00 }],
    reference: 'VIR-PART-01',
    createdAt: '2026-11-10T11:00:00Z',
  };
  const ePay1 = comptabiliserEncaissementClient({
    payment: pay1,
    customerName: 'Supermarché Delmas',
    bankAccount: bankHtg,
    invoices: ds.salesDocuments,
    accounts: ds.accounts,
    periods: ds.fiscalPeriods,
    entryNumber: 'BQ-001',
    createdBy: 'Comptable',
  });
  invoice.paidCents = 40_000_00;
  invoice.status = 'partiellement_payée';
  ds.customerPayments.push(pay1);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, ePay1);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);

  // 4. Solde final de 70 000,00 HTG
  const pay2: EncaissementClient = {
    id: 'cp_2',
    number: 'ENC-2026-002',
    customerId: 'c_demo',
    date: '2026-11-15',
    bankAccountId: bankHtg.id,
    method: 'virement',
    currency: 'HTG',
    exchangeRate: 1,
    amountCents: 70_000_00,
    allocations: [{ documentId: invoice.id, documentNumber: invoice.number, amountCents: 70_000_00 }],
    reference: 'VIR-SOLDE-02',
    createdAt: '2026-11-15T14:00:00Z',
  };
  const ePay2 = comptabiliserEncaissementClient({
    payment: pay2,
    customerName: 'Supermarché Delmas',
    bankAccount: bankHtg,
    invoices: ds.salesDocuments,
    accounts: ds.accounts,
    periods: ds.fiscalPeriods,
    entryNumber: 'BQ-002',
    createdBy: 'Comptable',
  });
  invoice.paidCents = 110_000_00;
  invoice.status = 'payée';
  ds.customerPayments.push(pay2);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, ePay2);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);

  // 5. Rapprochement bancaire du relevé au 2026-11-20
  const bankTxs: TransactionBancaire[] = [
    { id: 'bt1', bankAccountId: bankHtg.id, date: '2026-11-10', description: 'VIR-PART-01', payeeName: 'Delmas', amountCents: 40_000_00, currency: 'HTG', status: 'rapprochée' },
    { id: 'bt2', bankAccountId: bankHtg.id, date: '2026-11-15', description: 'VIR-SOLDE-02', payeeName: 'Delmas', amountCents: 70_000_00, currency: 'HTG', status: 'rapprochée' },
  ];
  const rec: RapprochementBancaire = {
    id: 'rec_1',
    bankAccountId: bankHtg.id,
    statementDate: '2026-11-20',
    openingBalanceCents: 1_000_000_00,
    statementEndingBalanceCents: 1_110_000_00,
    clearedTransactionIds: ['bt1', 'bt2'],
    status: 'clôturé',
  };
  const recDiff = calculerEcartRapprochement({ reconciliation: rec, transactions: bankTxs });
  assert.equal(recDiff.differenceCents, 0);
  assert.equal(recDiff.isReadyToClose, true);

  // 6. Déclaration et paiement de la TCA de novembre 2026 (10 000,00 HTG à reverser)
  const taxSum = calculerSyntheseTaxes({
    salesDocuments: ds.salesDocuments,
    purchaseDocuments: ds.purchaseDocuments,
    startDate: '2026-11-01',
    endDate: '2026-11-30',
  });
  assert.equal(taxSum.tcaCollectedCents, 10_000_00);
  assert.equal(taxSum.netTcaPayableCents, 10_000_00);

  const taxPayEntry = construireEcritureValidee({
    entryNumber: 'BQ-TCA-11',
    date: '2026-11-25',
    journal: 'BQ',
    reference: 'DGI-TCA-NOV26',
    memo: 'Paiement TCA novembre 2026',
    lines: [
      { id: 't1', accountId: 'acc_2410', accountCode: '2410', accountName: 'TCA collectée', description: 'Apurement TCA', debitCents: 10_000_00, creditCents: 0, currency: 'HTG' },
      { id: 't2', accountId: 'acc_1110', accountCode: '1110', accountName: 'Unibank HTG', description: 'Virement DGI', debitCents: 0, creditCents: 10_000_00, currency: 'HTG' },
    ],
    sourceType: 'declaration_taxe',
    createdBy: 'Comptable',
    periods: ds.fiscalPeriods,
  });
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, taxPayEntry);

  // 7. Vérification finale Bilan & Compte de résultat
  const bs = calculerBilan(ds.accounts, ds.journalEntries, '2026-11-30');
  const is = calculerCompteResultat(ds.accounts, ds.journalEntries, '2026-10-01', '2026-11-30');
  assert.equal(is.totalRevenueCents, 100_000_00);
  assert.equal(is.netIncomeCents, 100_000_00);
  assert.equal(bs.totalAssetsCents, 1_100_000_00);
  assert.equal(bs.totalEquityCents, 1_100_000_00);
  assert.equal(bs.isBalanced, true);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);
}

// ============================================================================
// PARCOURS 2 : Facture fournisseur en devise étrangère (USD) -> Paiement -> Écart de change
// ============================================================================
function executerParcours2() {
  const ds = creerEntrepriseVierge();

  const usdBill: DocumentAchat = {
    id: 'bill_usd_1',
    type: 'facture_fournisseur',
    number: 'FFR-USD-001',
    vendorId: 'v_cloud',
    date: '2026-11-05',
    dueDate: '2026-12-05',
    currency: 'USD',
    exchangeRate: 130,
    lines: [
      {
        id: 'bl1',
        description: 'Serveurs & infrastructure cloud annuelle',
        quantity: 1,
        unitPriceCents: 2_000_00,
        discountPercent: 0,
        taxRateId: 'exo',
        accountId: '6140',
        subtotalCents: 2_000_00,
        taxCents: 0,
        totalCents: 2_000_00,
      },
    ],
    subtotalCents: 2_000_00,
    taxTotalCents: 0,
    withholdingCents: 0,
    totalCents: 2_000_00,
    paidCents: 0,
    status: 'approuvée',
    createdAt: '2026-11-05T10:00:00Z',
  };
  const billEntry = comptabiliserDocumentAchat({
    doc: usdBill,
    vendorName: 'Cloud Global LLC',
    accounts: ds.accounts,
    taxRates: ds.taxRates,
    periods: ds.fiscalPeriods,
    entryNumber: 'AC-USD-1',
    createdBy: 'Comptable',
  });
  usdBill.journalEntryId = billEntry.id;
  ds.purchaseDocuments.push(usdBill);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, billEntry);

  const vp: PaiementFournisseur = {
    id: 'vp_usd_1',
    number: 'PFR-USD-001',
    vendorId: 'v_cloud',
    date: '2026-11-18',
    bankAccountId: bankHtg.id,
    method: 'virement',
    currency: 'USD',
    exchangeRate: 134,
    amountCents: 2_000_00,
    allocations: [{ documentId: usdBill.id, documentNumber: usdBill.number, amountCents: 2_000_00 }],
    reference: 'SWIFT-USD-01',
    createdAt: '2026-11-18T14:00:00Z',
  };
  const payEntry = comptabiliserPaiementFournisseur({
    payment: vp,
    vendorName: 'Cloud Global LLC',
    bankAccount: bankHtg,
    bills: ds.purchaseDocuments,
    accounts: ds.accounts,
    periods: ds.fiscalPeriods,
    entryNumber: 'BQ-USD-1',
    createdBy: 'Comptable',
  });
  usdBill.paidCents = 2_000_00;
  usdBill.status = 'payée';
  ds.vendorPayments.push(vp);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, payEntry);

  assert.equal(payEntry.lines.find((l) => l.accountCode === '2100')?.debitCents, 260_000_00);
  assert.equal(payEntry.lines.find((l) => l.accountCode === '6810')?.debitCents, 8_000_00);
  assert.equal(payEntry.lines.find((l) => l.accountCode === '1110')?.creditCents, 268_000_00);

  const is = calculerCompteResultat(ds.accounts, ds.journalEntries, '2026-10-01', '2026-11-30');
  assert.equal(is.totalExpensesCents, 268_000_00);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);
}

// ============================================================================
// PARCOURS 3 : Paie d'un employé -> Écritures -> Paiement
// ============================================================================
function executerParcours3() {
  const ds = creerEntrepriseVierge();
  const payslip = calculerMontantsBulletinPaie({
    payRunId: 'pr_nov',
    employeeId: 'emp_1',
    employeeName: 'Jean-Baptiste Moïse',
    periodLabel: 'Novembre 2026',
    baseSalaryCents: 50_000_00,
    allowanceCents: 5_000_00,
  });

  assert.equal(payslip.grossSalaryCents, 55_000_00);
  assert.equal(payslip.onaEmployeeCents, 3_000_00);
  assert.equal(payslip.iriTaxCents, 7_500_00);
  assert.equal(payslip.netPayableCents, 44_500_00);
  assert.equal(payslip.onaEmployerCents, 3_000_00);
  assert.equal(payslip.ofatmaEmployerCents, 1_000_00);
  assert.equal(payslip.totalEmployerCostCents, 59_000_00);

  const payRun: CyclePaie = {
    id: 'pr_nov',
    periodLabel: 'Novembre 2026',
    payDate: '2026-11-28',
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    payslips: [payslip],
    totalGrossCents: payslip.grossSalaryCents,
    totalNetCents: payslip.netPayableCents,
    totalEmployerCostCents: payslip.totalEmployerCostCents,
    status: 'validé',
  };
  const payrollEntry = comptabiliserCyclePaie({
    payRun,
    accounts: ds.accounts,
    periods: ds.fiscalPeriods,
    entryNumber: 'PA-001',
    createdBy: 'RH',
  });
  ds.payRuns.push(payRun);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, payrollEntry);

  const salaryPayEntry = construireEcritureValidee({
    entryNumber: 'BQ-PAIE-01',
    date: '2026-11-30',
    journal: 'BQ',
    reference: 'VIR-PAIE-NOV26',
    memo: 'Virement salaire net Novembre 2026',
    lines: [
      { id: 'sp1', accountId: 'acc_2310', accountCode: '2310', accountName: 'Rémunérations dues', description: 'Solde salaire net', debitCents: 44_500_00, creditCents: 0, currency: 'HTG' },
      { id: 'sp2', accountId: 'acc_1110', accountCode: '1110', accountName: 'Unibank HTG', description: 'Virement employé', debitCents: 0, creditCents: 44_500_00, currency: 'HTG' },
    ],
    sourceType: 'paie',
    sourceId: payRun.id,
    createdBy: 'Comptable',
    periods: ds.fiscalPeriods,
  });
  payRun.status = 'payé';
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, salaryPayEntry);

  const bs = calculerBilan(ds.accounts, ds.journalEntries, '2026-11-30');
  assert.equal(bs.isBalanced, true);
  assert.equal(bs.currentNetIncomeCents, -59_000_00);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);
}

// ============================================================================
// PARCOURS 4 : Clôture d'un mois -> Tentative de modification refusée
// ============================================================================
function executerParcours4() {
  const ds = creerEntrepriseVierge();
  const octInv: DocumentVente = {
    id: 'inv_oct',
    type: 'facture',
    number: 'FAC-OCT-01',
    customerId: 'c1',
    date: '2026-10-15',
    dueDate: '2026-11-15',
    currency: 'HTG',
    exchangeRate: 1,
    lines: [{ id: 'l1', description: 'Prestation octobre', quantity: 1, unitPriceCents: 20_000_00, discountPercent: 0, taxRateId: 'exo', accountId: '4100', subtotalCents: 20_000_00, taxCents: 0, totalCents: 20_000_00 }],
    shippingCents: 0,
    depositAppliedCents: 0,
    subtotalCents: 20_000_00,
    discountTotalCents: 0,
    taxTotalCents: 0,
    withholdingCents: 0,
    totalCents: 20_000_00,
    paidCents: 0,
    status: 'envoyée',
    templateStyle: 'moderne',
    shareToken: 'oct1',
    createdAt: '2026-10-15T10:00:00Z',
  };
  const octEntry = comptabiliserDocumentVente({
    doc: octInv,
    customerName: 'Client Octobre',
    accounts: ds.accounts,
    taxRates: ds.taxRates,
    products: ds.products,
    periods: ds.fiscalPeriods,
    entryNumber: 'VE-OCT-01',
    createdBy: 'Comptable',
  });
  ds.salesDocuments.push(octInv);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, octEntry);

  ds.fiscalPeriods[0].isLocked = true;
  ds.fiscalPeriods[0].lockedAt = '2026-11-05T18:00:00Z';
  ds.fiscalPeriods[0].lockedBy = 'Expert-Comptable';
  ds.auditLogs = ajouterJournalAuditScelle(ds.auditLogs, {
    id: 'aud_lock_oct',
    timestamp: '2026-11-05T18:00:00Z',
    userId: 'u_cpa',
    userName: 'Expert-Comptable',
    userRole: 'Comptable externe',
    action: 'verrouillage',
    entityType: 'Période comptable',
    entityId: 'oct_2026',
    entityLabel: 'Octobre 2026',
    afterSummary: 'Période clôturée et verrouillée',
  });

  // Tentative 1 : Écriture manuelle sur Octobre 2026 -> REFUSÉE
  assert.throws(() => {
    construireEcritureValidee({
      entryNumber: 'OD-ILL-1',
      date: '2026-10-20',
      journal: 'OD',
      reference: 'MODIF-OCT',
      memo: 'Tentative sur mois clos',
      lines: [
        { id: '1', accountId: 'acc_6140', accountCode: '6140', accountName: 'Charges', description: 'X', debitCents: 1_000_00, creditCents: 0, currency: 'HTG' },
        { id: '2', accountId: 'acc_1110', accountCode: '1110', accountName: 'Banque', description: 'X', debitCents: 0, creditCents: 1_000_00, currency: 'HTG' },
      ],
      sourceType: 'ecriture_manuelle',
      createdBy: 'Utilisateur',
      periods: ds.fiscalPeriods,
    });
  }, /période verrouillée « Octobre 2026 »/);

  // Tentative 2 : Facture de vente antidatée en Octobre 2026 -> REFUSÉE
  assert.throws(() => {
    comptabiliserDocumentVente({
      doc: { ...octInv, id: 'inv_oct_ill', number: 'FAC-ILL', date: '2026-10-25' },
      customerName: 'Client Octobre',
      accounts: ds.accounts,
      taxRates: ds.taxRates,
      products: ds.products,
      periods: ds.fiscalPeriods,
      entryNumber: 'VE-ILL',
      createdBy: 'Utilisateur',
    });
  }, /période verrouillée « Octobre 2026 »/);

  // Tentative 3 : Extourne antidatée en Octobre 2026 -> REFUSÉE
  assert.throws(() => {
    creerEcritureExtourne({
      original: octEntry,
      reversalDate: '2026-10-31',
      entryNumber: 'OD-REV-ILL',
      reason: 'Tentative antidatée',
      createdBy: 'Utilisateur',
      periods: ds.fiscalPeriods,
    });
  }, /période verrouillée « Octobre 2026 »/);

  // Procédure légale autorisée : extourne datée en Novembre 2026 -> ACCEPTÉE
  const legalReversal = creerEcritureExtourne({
    original: octEntry,
    reversalDate: '2026-11-06',
    entryNumber: 'OD-REV-NOV',
    reason: 'Régularisation sur période ouverte',
    createdBy: 'Comptable',
    periods: ds.fiscalPeriods,
  });
  octEntry.status = 'extournée';
  octEntry.reversedById = legalReversal.id;
  octInv.status = 'annulée';
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, legalReversal);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);
}

// ============================================================================
// PARCOURS 5 : Bon de commande -> Réception partielle (1300/2180) -> Facture
//              -> Assemblage Kit -> Note de frais (4280) -> Étalement PCA
// ============================================================================
function executerParcours5() {
  const ds = creerEntrepriseVierge();
  const unitProd: Produit = {
    id: 'p_comp_j5',
    sku: 'CMP-5',
    name: 'Module capteur',
    description: 'Module capteur électronique',
    category: 'Matériel',
    type: 'produit',
    unit: 'u',
    salePriceCents: 15_000_00,
    purchaseCostCents: 10_000_00,
    taxRateId: 'tca10',
    salesAccountId: '4100',
    cogsAccountId: '5100',
    inventoryAccountId: '1300',
    trackInventory: true,
    stockQty: 0,
    reorderPoint: 2,
    isActive: true,
  };
  const kitProd: Produit = {
    id: 'p_kit_j5',
    sku: 'KIT-5',
    name: 'Pack station complète',
    description: 'Pack station complète assemblée',
    category: 'Kits',
    type: 'lot',
    unit: 'lot',
    salePriceCents: 40_000_00,
    purchaseCostCents: 0,
    taxRateId: 'tca10',
    salesAccountId: '4100',
    cogsAccountId: '5100',
    inventoryAccountId: '1300',
    trackInventory: true,
    stockQty: 0,
    reorderPoint: 1,
    kitItems: [{ productId: unitProd.id, qty: 2 }],
    isActive: true,
  };
  ds.products.push(unitProd, kitProd);

  const po: BonCommandeAchat = {
    id: 'po_j5',
    number: 'BC-J5-001',
    vendorId: 'v_j5',
    date: '2026-11-02',
    expectedDate: '2026-11-10',
    currency: 'HTG',
    exchangeRate: 1,
    lines: [
      {
        id: 'pol_j5',
        productId: unitProd.id,
        description: unitProd.name,
        qtyOrdered: 6,
        qtyReceived: 6,
        unitCostCents: 10_000_00,
        taxRateId: 'tca10',
        accountId: '5100',
      },
    ],
    subtotalCents: 60_000_00,
    taxTotalCents: 6_000_00,
    totalCents: 66_000_00,
    status: 'reçu',
    createdAt: '2026-11-02',
  };
  const receipt: ReceptionMarchandise = {
    id: 'gr_j5',
    number: 'BR-J5-001',
    purchaseOrderId: po.id,
    purchaseOrderNumber: po.number,
    vendorId: po.vendorId,
    date: '2026-11-05',
    items: [{ productId: unitProd.id, description: unitProd.name, qtyReceived: 6, unitCostCents: 10_000_00 }],
    totalValueBaseCents: 60_000_00,
    createdAt: '2026-11-05',
  };
  const jeRcpt = comptabiliserReceptionCommande({
    receipt,
    po,
    vendorName: 'Tech Fournisseur',
    products: ds.products,
    accounts: ds.accounts,
    periods: ds.fiscalPeriods,
    entryNumber: 'AC-J5-RC',
    createdBy: 'Magasinier',
  });
  unitProd.stockQty = 6;
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, jeRcpt);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);

  const bill: DocumentAchat = {
    id: 'bill_j5',
    type: 'facture_fournisseur',
    number: 'FFR-J5-001',
    vendorId: po.vendorId,
    date: '2026-11-08',
    dueDate: '2026-12-08',
    currency: 'HTG',
    exchangeRate: 1,
    lines: [
      {
        id: 'bl_j5',
        productId: unitProd.id,
        description: unitProd.name,
        quantity: 6,
        unitPriceCents: 10_000_00,
        discountPercent: 0,
        taxRateId: 'tca10',
        accountId: '5100',
        subtotalCents: 60_000_00,
        taxCents: 6_000_00,
        totalCents: 66_000_00,
      },
    ],
    subtotalCents: 60_000_00,
    taxTotalCents: 6_000_00,
    withholdingCents: 0,
    totalCents: 66_000_00,
    paidCents: 0,
    status: 'approuvée',
    createdAt: '2026-11-08',
  };
  const jeBill = comptabiliserFactureDepuisBonCommande({
    bill,
    po,
    vendorName: 'Tech Fournisseur',
    accounts: ds.accounts,
    taxRates: ds.taxRates,
    periods: ds.fiscalPeriods,
    entryNumber: 'AC-J5-BL',
    createdBy: 'Comptable',
  });
  ds.purchaseDocuments.push(bill);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, jeBill);

  const kitRes = comptabiliserAssemblageKit({
    kit: kitProd,
    assembleQty: 2,
    products: ds.products,
    date: '2026-11-10',
    reference: 'ASS-J5',
    accounts: ds.accounts,
    periods: ds.fiscalPeriods,
    entryNumber: 'IM-J5-KIT',
    createdBy: 'Atelier',
  });
  ds.products = kitRes.updatedProducts;
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, kitRes.entry);
  assert.equal(ds.products.find((p) => p.id === unitProd.id)?.stockQty, 2);
  assert.equal(ds.products.find((p) => p.id === kitProd.id)?.stockQty, 2);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);

  const claim: NoteFraisEmploye = {
    id: 'cl_j5',
    number: 'NDF-J5-01',
    employeeId: 'emp_1',
    employeeName: 'Réginald Pierre',
    date: '2026-11-12',
    categoryAccountId: 'acc_6150',
    taxRateId: 'exo',
    description: 'Carburant livraison',
    subtotalCents: 4_500_00,
    taxCents: 0,
    totalCents: 4_500_00,
    status: 'approuvée',
  };
  const jeClaimAcc = comptabiliserProvisionNoteFrais({
    claim,
    accounts: ds.accounts,
    taxRates: ds.taxRates,
    periods: ds.fiscalPeriods,
    entryNumber: 'OD-J5-CL',
    createdBy: 'RH',
  });
  const jeClaimReimb = comptabiliserRemboursementNoteFrais({
    claim,
    bankAccount: bankHtg,
    date: '2026-11-15',
    accounts: ds.accounts,
    periods: ds.fiscalPeriods,
    entryNumber: 'BQ-J5-CL',
    createdBy: 'Comptable',
  });
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, jeClaimAcc);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, jeClaimReimb);

  const jePcaInit = construireEcritureValidee({
    entryNumber: 'VE-J5-PCA',
    date: '2026-11-01',
    journal: 'VE',
    reference: 'ABO-12M',
    memo: 'Contrat annuel constaté d’avance',
    lines: [
      { id: '1', accountId: 'acc_1110', accountCode: '1110', accountName: 'Banque', description: 'Encaissement', debitCents: 120_000_00, creditCents: 0, currency: 'HTG' },
      { id: '2', accountId: 'acc_4870', accountCode: '4870', accountName: 'PCA', description: 'Produit constaté d’avance', debitCents: 0, creditCents: 120_000_00, currency: 'HTG' },
    ],
    sourceType: 'ecriture_manuelle',
    createdBy: 'Comptable',
    periods: ds.fiscalPeriods,
  });
  const pcaSched = construireCalendrierEtalement({
    code: 'PCA-J5',
    kind: 'produit_constate_avance',
    label: 'Contrat annuel maintenance',
    totalAmountCents: 120_000_00,
    startDate: '2026-11-01',
    monthsCount: 12,
    balanceAccountId: '4870',
    recognitionAccountId: '4120',
  });
  const jePcaTr1 = comptabiliserEcheanceEtalement({
    schedule: pcaSched,
    installmentIndex: 1,
    accounts: ds.accounts,
    periods: ds.fiscalPeriods,
    entryNumber: 'OD-J5-PCA1',
    createdBy: 'Comptable',
  });
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, jePcaInit);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, jePcaTr1);

  const bs = calculerBilan(ds.accounts, ds.journalEntries, '2026-11-30');
  assert.equal(bs.isBalanced, true);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);
}

function main() {
  const parcours: [string, () => void][] = [
    ['Parcours 1 : Devis → Facture → Paiement partiel → Solde → Rapprochement → TCA → Bilan & Résultat', executerParcours1],
    ['Parcours 2 : Facture fournisseur USD → Paiement à taux différent → Écart de change', executerParcours2],
    ['Parcours 3 : Paie employé (Brut → ONA/IRI → Net) → Écritures → Paiement', executerParcours3],
    ['Parcours 4 : Clôture d’un mois → Refus de modification & procédure d’extourne sur période ouverte', executerParcours4],
    ['Parcours 5 : Bon de commande → Réception 3-voies → Facture → Assemblage Kit → Note de frais → Étalement PCA', executerParcours5],
  ];

  for (const [label, fn] of parcours) {
    fn();
    console.log(`OK — ${label}`);
  }
  console.log(`Tous les parcours de démonstration vérifiés ont réussi (${parcours.length}/${parcours.length}).`);
}

main();
