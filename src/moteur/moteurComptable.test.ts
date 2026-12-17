// ============================================================================
// SUITE COMPLÈTE DE TESTS DU MOTEUR COMPTABLE — CLAIRLIVRE (81 TESTS)
// Couvre :
// - Arrondis difficiles en centimes & multi-taxes / taxes composées
// - Ventes (factures, reçus, notes de crédit, remises, retenues, acomptes, encaissements groupés)
// - Achats, dépenses, avoirs fournisseurs, paiements par lots & avances
// - Multi-devises (gains/pertes réalisés & latents)
// - Immobilisations (amortissements linéaires/dégressifs & cessions / rebuts)
// - Paie (brut -> ONA -> IRI progressif -> net & coût employeur -> écritures)
// - Extournes, périodes verrouillées, écritures manuelles invalides
// - Rapprochement bancaire, déclaration TCA, bilan, résultat, trésorerie
// - Chaînes de hachage SHA-256, détection d'altération, sauvegardes & migration v1/v2 -> v3
// - Test de propriété : 1 000 opérations aléatoires valides avec réconciliation croisée après chaque opération
// - Extensions QuickBooks Plus / Advanced (3-voies, kits, ventilation, notes de frais, étalements, projets)
//
// Exécution : npx tsx src/moteur/moteurComptable.test.ts
// ============================================================================

import assert from 'node:assert/strict';
import {
  AVERTISSEMENT_FISCAL_GLOBAL,
  listerParametresFiscauxPourAudit,
  REGLES_FISCALES_HT,
} from '../configuration/regles_fiscales_ht';
import { construireEntrepriseDemoPrincipale } from '../donnees/donneesDemo';
import { creerEntrepriseDepuisModele } from '../donnees/modelesSectoriels';
import { construirePlanComptableParDefaut } from '../donnees/planComptableEtTaxes';
import {
  migrerInstantaneEspace,
  serviceDonnees,
  type InstantaneEspace,
} from '../services/serviceDonnees';
import type {
  BonCommandeAchat,
  CompteBancaire,
  CompteComptable,
  CyclePaie,
  DocumentAchat,
  DocumentVente,
  DossierEntreprise,
  Employe,
  EncaissementClient,
  Fournisseur,
  Immobilisation,
  JournalAudit,
  NoteFraisEmploye,
  PaiementFournisseur,
  PeriodeFiscale,
  Produit,
  Projet,
  RapprochementBancaire,
  ReceptionMarchandise,
  RegleAutomatisation,
  SaisieTemps,
  TauxTaxe,
  TransactionBancaire,
} from '../types/comptabilite';
import {
  calculerLigneDocument,
  calculerLigneDocumentComposee,
  estLigneDocumentValide,
  convertirCentimesVersBase,
  depuisCentimes,
  versCentimes,
} from '../utilitaires/monnaie';
import {
  annualiserMontantFiscalYtd,
  avancerDateRecurrente,
  calculerEtatRapprochementDetaille,
  calculerPrevisionTresorerie90Jours,
  calculerRentabiliteProjet,
  calculerSynthesePrestataires,
  comptabiliserAjustementStockMultiLignes,
  comptabiliserAssemblageKit,
  comptabiliserEcheanceEtalement,
  comptabiliserFactureDepuisBonCommande,
  comptabiliserImputationAcompte,
  comptabiliserProvisionNoteFrais,
  comptabiliserReceptionCommande,
  comptabiliserRemboursementNoteFrais,
  comptabiliserVentilationBancaire,
  construireCalendrierEtalement,
  evaluerReglesAutomatisation,
} from './moteurAvance';
import {
  ajouterEcritureScellee,
  ajouterJournalAuditScelle,
  calculerBalanceAgee,
  calculerBalanceGenerale,
  calculerBilan,
  calculerCompteResultat,
  calculerEcartChangeLatent,
  calculerEcartRapprochement,
  calculerFluxTresorerie,
  calculerIriMensuelCentimes,
  calculerEmpreinteEcritureDjangoV1,
  calculerMontantsBulletinPaie,
  calculerSoldeBancaireGrandLivreCentimes,
  calculerSyntheseTaxes,
  comptabiliserAmortissement,
  comptabiliserCessionImmobilisation,
  comptabiliserCyclePaie,
  comptabiliserDocumentAchat,
  comptabiliserDocumentVente,
  comptabiliserEncaissementClient,
  comptabiliserPaiementFournisseur,
  comptabiliserVirementBancaire,
  construireEcritureValidee,
  creerEcritureExtourne,
  estDateDansPeriodeVerrouillee,
  scellerChaineAudit,
  scellerChaineEcritures,
  verifierChaineAudit,
  verifierChaineEcritures,
  verifierEquilibreEcriture,
  verifierReconciliationCroisee,
} from './moteurComptable';

interface CasDeTest {
  name: string;
  fn: () => void;
}

const tests: CasDeTest[] = [];
function test(name: string, fn: () => void) {
  tests.push({ name, fn });
}

// ============================================================================
// JEUX DE DONNÉES DE RÉFÉRENCE POUR TESTS UNITAIRES
// ============================================================================
const baseAccounts: CompteComptable[] = construirePlanComptableParDefaut();

const baseTaxRates: TauxTaxe[] = [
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

const basePeriods: PeriodeFiscale[] = [
  { id: 'p_locked', name: 'Exercice 2024-2025', startDate: '2024-10-01', endDate: '2025-09-30', isLocked: true },
  { id: 'p_open1', name: 'Exercice 2025-2026', startDate: '2025-10-01', endDate: '2026-09-30', isLocked: false },
  { id: 'p_open2', name: 'Exercice 2026-2027', startDate: '2026-10-01', endDate: '2027-09-30', isLocked: false },
];

const bankHtg: CompteBancaire = {
  id: 'bq_htg',
  name: 'Unibank HTG',
  bankName: 'Unibank',
  accountNumberMasked: '****1001',
  type: 'courant',
  currency: 'HTG',
  glAccountId: 'acc_1110',
  openingBalanceCents: 0,
  lastSyncedAt: '2026-11-22',
  isSimulatedConnected: true,
};

const bankCaisse: CompteBancaire = {
  id: 'bq_caisse',
  name: 'Caisse Principale HTG',
  bankName: 'Caisse interne',
  accountNumberMasked: 'CAISSE-01',
  type: 'caisse',
  currency: 'HTG',
  glAccountId: 'acc_1130',
  openingBalanceCents: 0,
  lastSyncedAt: '2026-11-22',
  isSimulatedConnected: false,
};

function creerJeuDonneesVierge(): DossierEntreprise {
  const tpl = creerEntrepriseDepuisModele({
    id: 'comp_prop',
    name: 'Société Propriété Test S.A.',
    sector: 'commerce',
    city: 'Port-au-Prince',
    primaryCurrency: 'HTG',
    nif: '001-234-567-8',
  });
  const capitalCents = 10_000_000_00;
  const invCents = 1_500_000_00;
  const assetCostCents = 800_000_00;

  const e1 = construireEcritureValidee({
    entryNumber: 'AN-0001',
    date: '2026-10-01',
    journal: 'AN',
    reference: 'CAP-01',
    memo: 'Apport initial en banque',
    lines: [
      { id: 'jl1', accountId: 'acc_1110', accountCode: '1110', accountName: 'Unibank HTG', description: 'Banque', debitCents: capitalCents, creditCents: 0, currency: 'HTG' },
      { id: 'jl2', accountId: 'acc_3100', accountCode: '3100', accountName: 'Capital social', description: 'Capital', debitCents: 0, creditCents: capitalCents, currency: 'HTG' },
    ],
    sourceType: 'ecriture_manuelle',
    createdBy: 'Test',
    periods: basePeriods,
  });

  const e2 = construireEcritureValidee({
    entryNumber: 'AN-0002',
    date: '2026-10-01',
    journal: 'AN',
    reference: 'STK-01',
    memo: 'Stock initial',
    lines: [
      { id: 'jl3', accountId: 'acc_1300', accountCode: '1300', accountName: 'Stocks', description: 'Stock initial', debitCents: invCents, creditCents: 0, currency: 'HTG' },
      { id: 'jl4', accountId: 'acc_1110', accountCode: '1110', accountName: 'Unibank HTG', description: 'Achat stock initial', debitCents: 0, creditCents: invCents, currency: 'HTG' },
    ],
    sourceType: 'ecriture_manuelle',
    createdBy: 'Test',
    periods: basePeriods,
  });

  const e3 = construireEcritureValidee({
    entryNumber: 'AN-0003',
    date: '2026-10-01',
    journal: 'AN',
    reference: 'IMMO-01',
    memo: 'Matériel initial',
    lines: [
      { id: 'jl5', accountId: 'acc_1810', accountCode: '1810', accountName: 'Matériel', description: 'Matériel', debitCents: assetCostCents, creditCents: 0, currency: 'HTG' },
      { id: 'jl6', accountId: 'acc_1110', accountCode: '1110', accountName: 'Unibank HTG', description: 'Paiement matériel', debitCents: 0, creditCents: assetCostCents, currency: 'HTG' },
    ],
    sourceType: 'ecriture_manuelle',
    createdBy: 'Test',
    periods: basePeriods,
  });

  const prodStock: Produit = {
    id: 'prod_1',
    sku: 'SKU-01',
    name: 'Ordinateur Pro',
    description: 'Poste de travail',
    type: 'produit',
    category: 'Matériel',
    unit: 'unité',
    salePriceCents: 85_000_00,
    purchaseCostCents: 50_000_00,
    taxRateId: 'tca10',
    salesAccountId: '4100',
    cogsAccountId: '5100',
    inventoryAccountId: '1300',
    trackInventory: true,
    stockQty: 30,
    reorderPoint: 5,
    isActive: true,
  };

  const prodService: Produit = {
    id: 'prod_srv',
    sku: 'SRV-01',
    name: 'Conseil technique',
    description: 'Prestation horaire',
    type: 'service',
    category: 'Services',
    unit: 'heure',
    salePriceCents: 15_000_00,
    purchaseCostCents: 0,
    taxRateId: 'tca10',
    salesAccountId: '4100',
    cogsAccountId: '5100',
    inventoryAccountId: '1300',
    trackInventory: false,
    stockQty: 0,
    reorderPoint: 0,
    isActive: true,
  };

  const asset1: Immobilisation = {
    id: 'fa_1',
    code: 'IMM-01',
    name: 'Véhicule utilitaire',
    category: 'Matériel roulant',
    acquisitionDate: '2026-10-01',
    acquisitionCostCents: assetCostCents,
    residualValueCents: 100_000_00,
    usefulLifeYears: 5,
    method: 'lineaire',
    assetAccountId: '1810',
    accumulatedDepAccountId: '1890',
    expenseDepAccountId: '6610',
    accumulatedDepCents: 0,
    status: 'en_service',
  };

  return {
    ...tpl,
    accounts: baseAccounts,
    fiscalPeriods: basePeriods,
    taxRates: baseTaxRates,
    bankAccounts: [bankHtg, bankCaisse],
    products: [prodStock, prodService],
    fixedAssets: [asset1],
    salesDocuments: [],
    customerPayments: [],
    purchaseDocuments: [],
    vendorPayments: [],
    bankTransactions: [],
    bankReconciliations: [],
    taxDeclarations: [],
    payRuns: [],
    inventoryMovements: [],
    journalEntries: scellerChaineEcritures([e1, e2, e3]).reverse(),
    auditLogs: scellerChaineAudit([]),
  };
}

// ============================================================================
// A. ARITHMÉTIQUE & ARRONDIS DIFFICILES (TESTS 1 À 8)
// ============================================================================
test('01. Conversion versCentimes / depuisCentimes sur décimales critiques', () => {
  assert.equal(versCentimes(0.01), 1);
  assert.equal(versCentimes(19.99), 1999);
  assert.equal(versCentimes(1.005), 101);
  assert.equal(versCentimes(123456.78), 12345678);
  assert.equal(versCentimes(Number.NaN), 0);
  assert.equal(depuisCentimes(12345678), 123456.78);
});

test('01b. Ligne de vente : quantité stricte positive et montants non négatifs', () => {
  assert.equal(estLigneDocumentValide({ quantity: 1, unitPriceCents: 10000, discountPercent: 0 }), true);
  assert.equal(estLigneDocumentValide({ quantity: 0, unitPriceCents: 10000, discountPercent: 0 }), false);
  assert.equal(estLigneDocumentValide({ quantity: -1, unitPriceCents: 10000, discountPercent: 0 }), false);
  assert.equal(estLigneDocumentValide({ quantity: 1, unitPriceCents: -10000, discountPercent: 0 }), false);
  assert.equal(estLigneDocumentValide({ quantity: 1, unitPriceCents: 10000, discountPercent: -1 }), false);
  assert.equal(estLigneDocumentValide({ quantity: 1, unitPriceCents: 10000, discountPercent: 101 }), false);
});

test('02. Arrondi calculerLigneDocument avec quantité, remise 5% et TCA 10%', () => {
  const calc = calculerLigneDocument({
    quantity: 3,
    unitPriceCents: versCentimes(333.33),
    discountPercent: 5,
    taxRatePercent: 10,
  });
  assert.equal(calc.grossCents, 99999);
  assert.equal(calc.discountCents, 5000);
  assert.equal(calc.subtotalCents, 94999);
  assert.equal(calc.taxCents, 9500);
  assert.equal(calc.totalCents, 104499);
});

test('03. Arrondis sur très petits montants (0,01 HTG et 0,05 HTG à 10%)', () => {
  const min1 = calculerLigneDocument({ quantity: 1, unitPriceCents: 1, discountPercent: 0, taxRatePercent: 10 });
  assert.equal(min1.taxCents, 0);
  assert.equal(min1.totalCents, 1);

  const min5 = calculerLigneDocument({ quantity: 1, unitPriceCents: 5, discountPercent: 0, taxRatePercent: 10 });
  assert.equal(min5.taxCents, 1);
  assert.equal(min5.totalCents, 6);
});

test('04. Division en tiers et gestion des centimes résiduels', () => {
  const oneThird = Math.round(100_00 / 3);
  assert.equal(oneThird, 3333);
  assert.equal(100_00 - oneThird * 3, 1);
  const line = calculerLigneDocument({ quantity: 3, unitPriceCents: oneThird, discountPercent: 0, taxRatePercent: 10 });
  assert.equal(line.subtotalCents, 9999);
  assert.equal(line.taxCents, 1000);
  assert.equal(line.totalCents, 10999);
});

test('05. Taxes composées et retenue à la source simultanées (calculerLigneDocumentComposee)', () => {
  const res = calculerLigneDocumentComposee({
    quantity: 2,
    unitPriceCents: 500_00,
    discountPercent: 0,
    taxes: [
      { ratePercent: 10, isCompound: false, isWithholding: false },
      { ratePercent: 2, isCompound: true, isWithholding: false },
      { ratePercent: 2, isCompound: false, isWithholding: true },
    ],
  });
  assert.equal(res.subtotalCents, 1000_00);
  assert.equal(res.taxCents, 122_00);
  assert.equal(res.withholdingCents, 20_00);
  assert.equal(res.totalCents, 1122_00);
  assert.equal(res.netPayableCents, 1102_00);
});

test('06. Remise fractionnaire 7,5 % avec taxe composée et retenue 10 % non-résident', () => {
  const res = calculerLigneDocumentComposee({
    quantity: 1,
    unitPriceCents: 133_33,
    discountPercent: 7.5,
    taxes: [
      { ratePercent: 10, isCompound: false, isWithholding: false },
      { ratePercent: 10, isCompound: false, isWithholding: true },
    ],
  });
  assert.equal(res.discountCents, 1000);
  assert.equal(res.subtotalCents, 12333);
  assert.equal(res.taxCents, 1233);
  assert.equal(res.withholdingCents, 1233);
  assert.equal(res.totalCents, 13566);
  assert.equal(res.netPayableCents, 12333);
});

test('07. Facture vente USD multi-lignes à taux fractionnaire 131,45 -> équilibre exact via ajustement d’arrondi', () => {
  const doc: DocumentVente = {
    id: 'inv_fx_round',
    type: 'facture',
    number: 'FAC-ROUND-01',
    customerId: 'c1',
    date: '2026-11-10',
    dueDate: '2026-12-10',
    currency: 'USD',
    exchangeRate: 131.45,
    lines: [
      { id: 'l1', description: 'A', quantity: 1, unitPriceCents: 3333, discountPercent: 0, taxRateId: 'tca10', accountId: '4100', subtotalCents: 3333, taxCents: 333, totalCents: 3666 },
      { id: 'l2', description: 'B', quantity: 1, unitPriceCents: 6667, discountPercent: 0, taxRateId: 'tca10', accountId: '4100', subtotalCents: 6667, taxCents: 667, totalCents: 7334 },
    ],
    shippingCents: 17,
    depositAppliedCents: 0,
    subtotalCents: 10000,
    discountTotalCents: 0,
    taxTotalCents: 1000,
    withholdingCents: 0,
    totalCents: 11017,
    paidCents: 0,
    status: 'envoyée',
    templateStyle: 'moderne',
    shareToken: 't',
    createdAt: '2026-11-10T10:00:00Z',
  };
  const je = comptabiliserDocumentVente({
    doc,
    customerName: 'Client FX',
    accounts: baseAccounts,
    taxRates: baseTaxRates,
    products: [],
    periods: basePeriods,
    entryNumber: 'VE-RND-1',
    createdBy: 'Test',
  });
  const check = verifierEquilibreEcriture(je.lines);
  assert.equal(check.balanced, true);
  assert.equal(check.totalDebitCents, convertirCentimesVersBase(11017, 131.45));
});

test('08. Facture fournisseur EUR avec taxe, retenue et taux 142,37 -> équilibre exact', () => {
  const bill: DocumentAchat = {
    id: 'bill_eur_round',
    type: 'facture_fournisseur',
    number: 'FFR-EUR-01',
    vendorId: 'v1',
    date: '2026-11-12',
    dueDate: '2026-12-12',
    currency: 'EUR',
    exchangeRate: 142.37,
    lines: [
      { id: 'l1', description: 'Licence', quantity: 1, unitPriceCents: 3333, discountPercent: 0, taxRateId: 'tca10', accountId: '6140', subtotalCents: 3333, taxCents: 333, totalCents: 3666 },
      { id: 'l2', description: 'Support', quantity: 1, unitPriceCents: 4444, discountPercent: 0, taxRateId: 'tca10', accountId: '6140', subtotalCents: 4444, taxCents: 444, totalCents: 4888 },
    ],
    subtotalCents: 7777,
    taxTotalCents: 777,
    withholdingCents: 156,
    totalCents: 8554,
    paidCents: 0,
    status: 'approuvée',
    createdAt: '2026-11-12T10:00:00Z',
  };
  const je = comptabiliserDocumentAchat({
    doc: bill,
    vendorName: 'Fournisseur EUR',
    accounts: baseAccounts,
    taxRates: baseTaxRates,
    periods: basePeriods,
    entryNumber: 'AC-RND-1',
    createdBy: 'Test',
  });
  assert.equal(verifierEquilibreEcriture(je.lines).balanced, true);
});

// ============================================================================
// B. VENTES, AVOIRS, ACOMPTES, REMISES & ENCAISSEMENTS (TESTS 9 À 18)
// ============================================================================
test('09. Facture vente HTG standard : Débit 1200 / Crédits 4100 et 2410', () => {
  const doc: DocumentVente = {
    id: 'inv_1',
    type: 'facture',
    number: 'FAC-001',
    customerId: 'c1',
    date: '2026-11-01',
    dueDate: '2026-12-01',
    currency: 'HTG',
    exchangeRate: 1,
    lines: [
      { id: 'l1', description: 'Audit', quantity: 1, unitPriceCents: 10_000_00, discountPercent: 0, taxRateId: 'tca10', accountId: '4100', subtotalCents: 10_000_00, taxCents: 1_000_00, totalCents: 11_000_00 },
    ],
    shippingCents: 0,
    depositAppliedCents: 0,
    subtotalCents: 10_000_00,
    discountTotalCents: 0,
    taxTotalCents: 1_000_00,
    withholdingCents: 0,
    totalCents: 11_000_00,
    paidCents: 0,
    status: 'envoyée',
    templateStyle: 'moderne',
    shareToken: 's1',
    createdAt: '2026-11-01T10:00:00Z',
  };
  const je = comptabiliserDocumentVente({ doc, customerName: 'Client A', accounts: baseAccounts, taxRates: baseTaxRates, products: [], periods: basePeriods, entryNumber: 'VE-1', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '1200')?.debitCents, 11_000_00);
  assert.equal(je.lines.find((l) => l.accountCode === '4100')?.creditCents, 10_000_00);
  assert.equal(je.lines.find((l) => l.accountCode === '2410')?.creditCents, 1_000_00);
});

test('10. Facture avec frais de livraison créditant le compte 4150', () => {
  const doc: DocumentVente = {
    id: 'inv_ship',
    type: 'facture',
    number: 'FAC-SHIP',
    customerId: 'c1',
    date: '2026-11-02',
    dueDate: '2026-12-02',
    currency: 'HTG',
    exchangeRate: 1,
    lines: [{ id: 'l1', description: 'Service', quantity: 1, unitPriceCents: 5_000_00, discountPercent: 0, taxRateId: 'exo', accountId: '4100', subtotalCents: 5_000_00, taxCents: 0, totalCents: 5_000_00 }],
    shippingCents: 500_00,
    depositAppliedCents: 0,
    subtotalCents: 5_000_00,
    discountTotalCents: 0,
    taxTotalCents: 0,
    withholdingCents: 0,
    totalCents: 5_500_00,
    paidCents: 0,
    status: 'envoyée',
    templateStyle: 'moderne',
    shareToken: 's2',
    createdAt: '2026-11-02T10:00:00Z',
  };
  const je = comptabiliserDocumentVente({ doc, customerName: 'Client A', accounts: baseAccounts, taxRates: baseTaxRates, products: [], periods: basePeriods, entryNumber: 'VE-2', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '4150')?.creditCents, 500_00);
  assert.equal(je.lines.find((l) => l.accountCode === '1200')?.debitCents, 5_500_00);
});

test('11. Vente d’un produit stocké génère sortie de stock 5100/1300 au coût d’achat', () => {
  const ds = creerJeuDonneesVierge();
  const prod = ds.products[0];
  const doc: DocumentVente = {
    id: 'inv_stk',
    type: 'facture',
    number: 'FAC-STK',
    customerId: 'c1',
    date: '2026-11-03',
    dueDate: '2026-12-03',
    currency: 'HTG',
    exchangeRate: 1,
    lines: [{ id: 'l1', productId: prod.id, description: prod.name, quantity: 2, unitPriceCents: 85_000_00, discountPercent: 0, taxRateId: 'tca10', accountId: '4100', subtotalCents: 170_000_00, taxCents: 17_000_00, totalCents: 187_000_00 }],
    shippingCents: 0,
    depositAppliedCents: 0,
    subtotalCents: 170_000_00,
    discountTotalCents: 0,
    taxTotalCents: 17_000_00,
    withholdingCents: 0,
    totalCents: 187_000_00,
    paidCents: 0,
    status: 'envoyée',
    templateStyle: 'moderne',
    shareToken: 's3',
    createdAt: '2026-11-03T10:00:00Z',
  };
  const je = comptabiliserDocumentVente({ doc, customerName: 'Client Stock', accounts: ds.accounts, taxRates: ds.taxRates, products: ds.products, periods: ds.fiscalPeriods, entryNumber: 'VE-STK', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '5100')?.debitCents, 100_000_00);
  assert.equal(je.lines.find((l) => l.accountCode === '1300')?.creditCents, 100_000_00);
});

test('12. Reçu de vente comptabilisé avec sourceType recu_vente', () => {
  const doc: DocumentVente = {
    id: 'rc_1',
    type: 'recu_vente',
    number: 'RCV-001',
    customerId: 'c1',
    date: '2026-11-04',
    dueDate: '2026-11-04',
    currency: 'HTG',
    exchangeRate: 1,
    lines: [{ id: 'l1', description: 'Comptoir', quantity: 1, unitPriceCents: 2_000_00, discountPercent: 0, taxRateId: 'tca10', accountId: '4100', subtotalCents: 2_000_00, taxCents: 200_00, totalCents: 2_200_00 }],
    shippingCents: 0,
    depositAppliedCents: 0,
    subtotalCents: 2_000_00,
    discountTotalCents: 0,
    taxTotalCents: 200_00,
    withholdingCents: 0,
    totalCents: 2_200_00,
    paidCents: 0,
    status: 'envoyée',
    templateStyle: 'minimal',
    shareToken: 's4',
    createdAt: '2026-11-04T10:00:00Z',
  };
  const je = comptabiliserDocumentVente({ doc, customerName: 'Comptoir', accounts: baseAccounts, taxRates: baseTaxRates, products: [], periods: basePeriods, entryNumber: 'VE-RCV', createdBy: 'Test' });
  assert.equal(je.sourceType, 'recu_vente');
  assert.equal(verifierEquilibreEcriture(je.lines).balanced, true);
});

test('13. Note de crédit inverse strictement Débit et Crédit d’une facture', () => {
  const nc: DocumentVente = {
    id: 'nc_1',
    type: 'note_credit',
    number: 'AV-001',
    customerId: 'c1',
    date: '2026-11-05',
    dueDate: '2026-11-05',
    currency: 'HTG',
    exchangeRate: 1,
    lines: [{ id: 'l1', description: 'Ristourne', quantity: 1, unitPriceCents: 1_000_00, discountPercent: 0, taxRateId: 'tca10', accountId: '4100', subtotalCents: 1_000_00, taxCents: 100_00, totalCents: 1_100_00 }],
    shippingCents: 0,
    depositAppliedCents: 0,
    subtotalCents: 1_000_00,
    discountTotalCents: 0,
    taxTotalCents: 100_00,
    withholdingCents: 0,
    totalCents: 1_100_00,
    paidCents: 0,
    status: 'envoyée',
    templateStyle: 'moderne',
    shareToken: 's5',
    createdAt: '2026-11-05T10:00:00Z',
  };
  const je = comptabiliserDocumentVente({ doc: nc, customerName: 'Client A', accounts: baseAccounts, taxRates: baseTaxRates, products: [], periods: basePeriods, entryNumber: 'VE-NC', createdBy: 'Test' });
  assert.equal(je.sourceType, 'note_credit');
  assert.equal(je.lines.find((l) => l.accountCode === '1200')?.creditCents, 1_100_00);
  assert.equal(je.lines.find((l) => l.accountCode === '4100')?.debitCents, 1_000_00);
  assert.equal(je.lines.find((l) => l.accountCode === '2410')?.debitCents, 100_00);
});

test('14. Facture client avec retenue à la source subie (1420) et créance nette (1200)', () => {
  const doc: DocumentVente = {
    id: 'inv_wh',
    type: 'facture',
    number: 'FAC-WH',
    customerId: 'c1',
    date: '2026-11-06',
    dueDate: '2026-12-06',
    currency: 'HTG',
    exchangeRate: 1,
    lines: [{ id: 'l1', description: 'Conseil', quantity: 1, unitPriceCents: 10_000_00, discountPercent: 0, taxRateId: 'tca10', accountId: '4100', subtotalCents: 10_000_00, taxCents: 1_000_00, totalCents: 11_000_00 }],
    shippingCents: 0,
    depositAppliedCents: 0,
    subtotalCents: 10_000_00,
    discountTotalCents: 0,
    taxTotalCents: 1_000_00,
    withholdingCents: 200_00,
    totalCents: 11_000_00,
    paidCents: 0,
    status: 'envoyée',
    templateStyle: 'moderne',
    shareToken: 's6',
    createdAt: '2026-11-06T10:00:00Z',
  };
  const je = comptabiliserDocumentVente({ doc, customerName: 'Client État', accounts: baseAccounts, taxRates: baseTaxRates, products: [], periods: basePeriods, entryNumber: 'VE-WH', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '1200')?.debitCents, 10_800_00);
  assert.equal(je.lines.find((l) => l.accountCode === '1420')?.debitCents, 200_00);
  assert.equal(verifierEquilibreEcriture(je.lines).balanced, true);
});

test('15. Acompte client reçu (isDeposit: true) crédite le compte 2190 (pas 1200)', () => {
  const dep: EncaissementClient = {
    id: 'pay_dep',
    number: 'ACO-001',
    customerId: 'c1',
    date: '2026-11-07',
    bankAccountId: bankHtg.id,
    method: 'virement',
    currency: 'HTG',
    exchangeRate: 1,
    amountCents: 25_000_00,
    isDeposit: true,
    allocations: [],
    reference: 'AVANCE-CLIENT',
    createdAt: '2026-11-07T10:00:00Z',
  };
  const je = comptabiliserEncaissementClient({ payment: dep, customerName: 'Client A', bankAccount: bankHtg, invoices: [], accounts: baseAccounts, periods: basePeriods, entryNumber: 'BQ-DEP', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '1110')?.debitCents, 25_000_00);
  assert.equal(je.lines.find((l) => l.accountCode === '2190')?.creditCents, 25_000_00);
  assert.equal(je.lines.some((l) => l.accountCode === '1200'), false);
});

test('16. Encaissement partiel puis solde sur une facture HTG', () => {
  const inv: DocumentVente = {
    id: 'inv_p',
    type: 'facture',
    number: 'FAC-PART',
    customerId: 'c1',
    date: '2026-11-01',
    dueDate: '2026-12-01',
    currency: 'HTG',
    exchangeRate: 1,
    lines: [{ id: 'l1', description: 'Lot', quantity: 1, unitPriceCents: 10_000_00, discountPercent: 0, taxRateId: 'exo', accountId: '4100', subtotalCents: 10_000_00, taxCents: 0, totalCents: 10_000_00 }],
    shippingCents: 0,
    depositAppliedCents: 0,
    subtotalCents: 10_000_00,
    discountTotalCents: 0,
    taxTotalCents: 0,
    withholdingCents: 0,
    totalCents: 10_000_00,
    paidCents: 0,
    status: 'envoyée',
    templateStyle: 'moderne',
    shareToken: 'sp',
    createdAt: '2026-11-01T10:00:00Z',
  };
  const p1: EncaissementClient = {
    id: 'p1', number: 'ENC-P1', customerId: 'c1', date: '2026-11-05', bankAccountId: bankHtg.id, method: 'virement',
    currency: 'HTG', exchangeRate: 1, amountCents: 4_000_00,
    allocations: [{ documentId: inv.id, documentNumber: inv.number, amountCents: 4_000_00 }],
    reference: 'P1', createdAt: '2026-11-05T10:00:00Z',
  };
  const p2: EncaissementClient = {
    id: 'p2', number: 'ENC-P2', customerId: 'c1', date: '2026-11-10', bankAccountId: bankHtg.id, method: 'virement',
    currency: 'HTG', exchangeRate: 1, amountCents: 6_000_00,
    allocations: [{ documentId: inv.id, documentNumber: inv.number, amountCents: 6_000_00 }],
    reference: 'P2', createdAt: '2026-11-10T10:00:00Z',
  };
  const eInv = comptabiliserDocumentVente({ doc: inv, customerName: 'C1', accounts: baseAccounts, taxRates: baseTaxRates, products: [], periods: basePeriods, entryNumber: 'VE-P', createdBy: 'Test' });
  const eP1 = comptabiliserEncaissementClient({ payment: p1, customerName: 'C1', bankAccount: bankHtg, invoices: [inv], accounts: baseAccounts, periods: basePeriods, entryNumber: 'BQ-P1', createdBy: 'Test' });
  const eP2 = comptabiliserEncaissementClient({ payment: p2, customerName: 'C1', bankAccount: bankHtg, invoices: [inv], accounts: baseAccounts, periods: basePeriods, entryNumber: 'BQ-P2', createdBy: 'Test' });
  const tb = calculerBalanceGenerale(baseAccounts, [eInv, eP1, eP2]);
  assert.equal(tb.rows.find((r) => r.code === '1200')?.netBalanceCents ?? 0, 0);
  assert.equal(tb.rows.find((r) => r.code === '1110')?.netBalanceCents, 10_000_00);
});

test('17. Encaissement groupé couvrant deux factures distinctes', () => {
  const inv1: DocumentVente = {
    id: 'inv_g1', type: 'facture', number: 'FAC-G1', customerId: 'c1', date: '2026-11-01', dueDate: '2026-12-01',
    currency: 'HTG', exchangeRate: 1, lines: [{ id: 'l1', description: 'A', quantity: 1, unitPriceCents: 3_000_00, discountPercent: 0, taxRateId: 'exo', accountId: '4100', subtotalCents: 3_000_00, taxCents: 0, totalCents: 3_000_00 }],
    shippingCents: 0, depositAppliedCents: 0, subtotalCents: 3_000_00, discountTotalCents: 0, taxTotalCents: 0, withholdingCents: 0, totalCents: 3_000_00, paidCents: 0, status: 'envoyée', templateStyle: 'moderne', shareToken: 'g1', createdAt: '2026-11-01',
  };
  const inv2: DocumentVente = { ...inv1, id: 'inv_g2', number: 'FAC-G2', totalCents: 7_000_00, subtotalCents: 7_000_00, lines: [{ ...inv1.lines[0], unitPriceCents: 7_000_00, subtotalCents: 7_000_00, totalCents: 7_000_00 }] };
  const grpPay: EncaissementClient = {
    id: 'pg', number: 'ENC-GRP', customerId: 'c1', date: '2026-11-12', bankAccountId: bankHtg.id, method: 'cheque',
    currency: 'HTG', exchangeRate: 1, amountCents: 10_000_00,
    allocations: [
      { documentId: 'inv_g1', documentNumber: 'FAC-G1', amountCents: 3_000_00 },
      { documentId: 'inv_g2', documentNumber: 'FAC-G2', amountCents: 7_000_00 },
    ],
    reference: 'CHQ-GRP', createdAt: '2026-11-12',
  };
  const je = comptabiliserEncaissementClient({ payment: grpPay, customerName: 'C1', bankAccount: bankHtg, invoices: [inv1, inv2], accounts: baseAccounts, periods: basePeriods, entryNumber: 'BQ-GRP', createdBy: 'Test' });
  const arCredits = je.lines.filter((l) => l.accountCode === '1200').reduce((s, l) => s + l.creditCents, 0);
  assert.equal(arCredits, 10_000_00);
  assert.equal(verifierEquilibreEcriture(je.lines).balanced, true);
});

test('18. Solde net exact d’une facture avec retenue à la source (1200 soldé à 0)', () => {
  const inv: DocumentVente = {
    id: 'inv_net_wh', type: 'facture', number: 'FAC-NET', customerId: 'c1', date: '2026-11-01', dueDate: '2026-12-01',
    currency: 'HTG', exchangeRate: 1, lines: [{ id: 'l1', description: 'S', quantity: 1, unitPriceCents: 10_000_00, discountPercent: 0, taxRateId: 'tca10', accountId: '4100', subtotalCents: 10_000_00, taxCents: 1_000_00, totalCents: 11_000_00 }],
    shippingCents: 0, depositAppliedCents: 0, subtotalCents: 10_000_00, discountTotalCents: 0, taxTotalCents: 1_000_00, withholdingCents: 200_00, totalCents: 11_000_00, paidCents: 0, status: 'envoyée', templateStyle: 'moderne', shareToken: 'nw', createdAt: '2026-11-01',
  };
  const pay: EncaissementClient = {
    id: 'p_wh', number: 'ENC-WH', customerId: 'c1', date: '2026-11-15', bankAccountId: bankHtg.id, method: 'virement',
    currency: 'HTG', exchangeRate: 1, amountCents: 10_800_00,
    allocations: [{ documentId: inv.id, documentNumber: inv.number, amountCents: 10_800_00 }],
    reference: 'NET-WH', createdAt: '2026-11-15',
  };
  const e1 = comptabiliserDocumentVente({ doc: inv, customerName: 'C1', accounts: baseAccounts, taxRates: baseTaxRates, products: [], periods: basePeriods, entryNumber: 'VE-NW', createdBy: 'Test' });
  const e2 = comptabiliserEncaissementClient({ payment: pay, customerName: 'C1', bankAccount: bankHtg, invoices: [inv], accounts: baseAccounts, periods: basePeriods, entryNumber: 'BQ-NW', createdBy: 'Test' });
  const tb = calculerBalanceGenerale(baseAccounts, [e1, e2]);
  assert.equal(tb.rows.find((r) => r.code === '1200')?.netBalanceCents ?? 0, 0);
  assert.equal(tb.rows.find((r) => r.code === '1420')?.netBalanceCents, 200_00);
});

// ============================================================================
// C. ACHATS, DÉPENSES, AVOIRS FOURNISSEURS & PAIEMENTS PAR LOTS (TESTS 19 À 25)
// ============================================================================
test('19. Facture fournisseur HTG avec TCA déductible (1410) et dette 2100', () => {
  const bill: DocumentAchat = {
    id: 'b1', type: 'facture_fournisseur', number: 'FFR-001', vendorId: 'v1', date: '2026-11-02', dueDate: '2026-12-02',
    currency: 'HTG', exchangeRate: 1,
    lines: [{ id: 'l1', description: 'Fournitures', quantity: 1, unitPriceCents: 20_000_00, discountPercent: 0, taxRateId: 'tca10', accountId: '6140', subtotalCents: 20_000_00, taxCents: 2_000_00, totalCents: 22_000_00 }],
    subtotalCents: 20_000_00, taxTotalCents: 2_000_00, withholdingCents: 0, totalCents: 22_000_00, paidCents: 0, status: 'approuvée', createdAt: '2026-11-02',
  };
  const je = comptabiliserDocumentAchat({ doc: bill, vendorName: 'Fournisseur A', accounts: baseAccounts, taxRates: baseTaxRates, periods: basePeriods, entryNumber: 'AC-1', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '6140')?.debitCents, 20_000_00);
  assert.equal(je.lines.find((l) => l.accountCode === '1410')?.debitCents, 2_000_00);
  assert.equal(je.lines.find((l) => l.accountCode === '2100')?.creditCents, 22_000_00);
});

test('20. Facture fournisseur avec retenue à la source à reverser (2420)', () => {
  const bill: DocumentAchat = {
    id: 'b_wh', type: 'facture_fournisseur', number: 'FFR-WH', vendorId: 'v1', date: '2026-11-02', dueDate: '2026-12-02',
    currency: 'HTG', exchangeRate: 1,
    lines: [{ id: 'l1', description: 'Honoraires', quantity: 1, unitPriceCents: 50_000_00, discountPercent: 0, taxRateId: 'exo', accountId: '6140', subtotalCents: 50_000_00, taxCents: 0, totalCents: 50_000_00 }],
    subtotalCents: 50_000_00, taxTotalCents: 0, withholdingCents: 1_000_00, totalCents: 50_000_00, paidCents: 0, status: 'approuvée', createdAt: '2026-11-02',
  };
  const je = comptabiliserDocumentAchat({ doc: bill, vendorName: 'Consultant', accounts: baseAccounts, taxRates: baseTaxRates, periods: basePeriods, entryNumber: 'AC-WH', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '2420')?.creditCents, 1_000_00);
  assert.equal(je.lines.find((l) => l.accountCode === '2100')?.creditCents, 49_000_00);
});

test('21. Dépense directe payée comptant crédite la banque directement sans compte 2100', () => {
  const exp: DocumentAchat = {
    id: 'exp_1', type: 'depense', number: 'DEP-001', vendorId: 'v1', date: '2026-11-03', dueDate: '2026-11-03',
    currency: 'HTG', exchangeRate: 1, bankAccountId: bankHtg.id,
    lines: [{ id: 'l1', description: 'Carburant', quantity: 1, unitPriceCents: 4_000_00, discountPercent: 0, taxRateId: 'exo', accountId: '6140', subtotalCents: 4_000_00, taxCents: 0, totalCents: 4_000_00 }],
    subtotalCents: 4_000_00, taxTotalCents: 0, withholdingCents: 0, totalCents: 4_000_00, paidCents: 4_000_00, status: 'payée', createdAt: '2026-11-03',
  };
  const je = comptabiliserDocumentAchat({ doc: exp, vendorName: 'Station', bankAccount: bankHtg, accounts: baseAccounts, taxRates: baseTaxRates, periods: basePeriods, entryNumber: 'BQ-DEP', createdBy: 'Test' });
  assert.equal(je.journal, 'BQ');
  assert.equal(je.lines.find((l) => l.accountCode === '1110')?.creditCents, 4_000_00);
  assert.equal(je.lines.some((l) => l.accountCode === '2100'), false);
});

test('22. Avoir fournisseur diminue la dette 2100 au débit et crédite charge + TCA déductible', () => {
  const av: DocumentAchat = {
    id: 'av_f1', type: 'avoir_fournisseur', number: 'AVF-001', vendorId: 'v1', date: '2026-11-04', dueDate: '2026-11-04',
    currency: 'HTG', exchangeRate: 1,
    lines: [{ id: 'l1', description: 'Retour marchandise', quantity: 1, unitPriceCents: 5_000_00, discountPercent: 0, taxRateId: 'tca10', accountId: '6140', subtotalCents: 5_000_00, taxCents: 500_00, totalCents: 5_500_00 }],
    subtotalCents: 5_000_00, taxTotalCents: 500_00, withholdingCents: 0, totalCents: 5_500_00, paidCents: 0, status: 'approuvée', createdAt: '2026-11-04',
  };
  const je = comptabiliserDocumentAchat({ doc: av, vendorName: 'Fournisseur A', accounts: baseAccounts, taxRates: baseTaxRates, periods: basePeriods, entryNumber: 'AC-AV', createdBy: 'Test' });
  assert.equal(je.sourceType, 'avoir_fournisseur');
  assert.equal(je.lines.find((l) => l.accountCode === '2100')?.debitCents, 5_500_00);
  assert.equal(je.lines.find((l) => l.accountCode === '6140')?.creditCents, 5_000_00);
  assert.equal(je.lines.find((l) => l.accountCode === '1410')?.creditCents, 500_00);
});

test('23. Paiement fournisseur simple solde le compte 2100', () => {
  const bill: DocumentAchat = {
    id: 'bs1', type: 'facture_fournisseur', number: 'FFR-S1', vendorId: 'v1', date: '2026-11-01', dueDate: '2026-11-30',
    currency: 'HTG', exchangeRate: 1, lines: [{ id: 'l1', description: 'X', quantity: 1, unitPriceCents: 8_000_00, discountPercent: 0, taxRateId: 'exo', accountId: '6140', subtotalCents: 8_000_00, taxCents: 0, totalCents: 8_000_00 }],
    subtotalCents: 8_000_00, taxTotalCents: 0, withholdingCents: 0, totalCents: 8_000_00, paidCents: 0, status: 'approuvée', createdAt: '2026-11-01',
  };
  const vp: PaiementFournisseur = {
    id: 'vp1', number: 'PFR-1', vendorId: 'v1', date: '2026-11-10', bankAccountId: bankHtg.id, method: 'virement',
    currency: 'HTG', exchangeRate: 1, amountCents: 8_000_00, allocations: [{ documentId: bill.id, documentNumber: bill.number, amountCents: 8_000_00 }],
    reference: 'VIR-1', createdAt: '2026-11-10',
  };
  const e1 = comptabiliserDocumentAchat({ doc: bill, vendorName: 'V1', accounts: baseAccounts, taxRates: baseTaxRates, periods: basePeriods, entryNumber: 'AC-S1', createdBy: 'Test' });
  const e2 = comptabiliserPaiementFournisseur({ payment: vp, vendorName: 'V1', bankAccount: bankHtg, bills: [bill], accounts: baseAccounts, periods: basePeriods, entryNumber: 'BQ-S1', createdBy: 'Test' });
  const tb = calculerBalanceGenerale(baseAccounts, [e1, e2]);
  assert.equal(tb.rows.find((r) => r.code === '2100')?.netBalanceCents ?? 0, 0);
});

test('24. Paiement fournisseur par lot couvrant 3 factures distinctes', () => {
  const mkBill = (id: string, num: string, amt: number): DocumentAchat => ({
    id, type: 'facture_fournisseur', number: num, vendorId: 'v1', date: '2026-11-01', dueDate: '2026-11-30',
    currency: 'HTG', exchangeRate: 1, lines: [{ id: 'l', description: num, quantity: 1, unitPriceCents: amt, discountPercent: 0, taxRateId: 'exo', accountId: '6140', subtotalCents: amt, taxCents: 0, totalCents: amt }],
    subtotalCents: amt, taxTotalCents: 0, withholdingCents: 0, totalCents: amt, paidCents: 0, status: 'approuvée', createdAt: '2026-11-01',
  });
  const bills = [mkBill('b1', 'FFR-1', 1_000_00), mkBill('b2', 'FFR-2', 2_500_00), mkBill('b3', 'FFR-3', 4_500_00)];
  const batchPay: PaiementFournisseur = {
    id: 'vp_lot', number: 'PFR-LOT-1', vendorId: 'v1', date: '2026-11-20', bankAccountId: bankHtg.id, method: 'virement',
    currency: 'HTG', exchangeRate: 1, amountCents: 8_000_00,
    allocations: [
      { documentId: 'b1', documentNumber: 'FFR-1', amountCents: 1_000_00 },
      { documentId: 'b2', documentNumber: 'FFR-2', amountCents: 2_500_00 },
      { documentId: 'b3', documentNumber: 'FFR-3', amountCents: 4_500_00 },
    ],
    reference: 'LOT-NOV', createdAt: '2026-11-20',
  };
  const je = comptabiliserPaiementFournisseur({ payment: batchPay, vendorName: 'V1', bankAccount: bankHtg, bills, accounts: baseAccounts, periods: basePeriods, entryNumber: 'BQ-LOT', createdBy: 'Test' });
  const apDebitSum = je.lines.filter((l) => l.accountCode === '2100').reduce((s, l) => s + l.debitCents, 0);
  assert.equal(apDebitSum, 8_000_00);
  assert.equal(je.lines.find((l) => l.accountCode === '1110')?.creditCents, 8_000_00);
});

test('25. Avance fournisseur sans facture affectée est réconciliée entre 2100 et auxiliaire ap_subledger', () => {
  const ds = creerJeuDonneesVierge();
  const vp: PaiementFournisseur = {
    id: 'vp_adv', number: 'PFR-ADV', vendorId: 'v1', date: '2026-11-18', bankAccountId: bankHtg.id, method: 'virement',
    currency: 'HTG', exchangeRate: 1, amountCents: 15_000_00, allocations: [], reference: 'AVANCE-F', createdAt: '2026-11-18',
  };
  const je = comptabiliserPaiementFournisseur({ payment: vp, vendorName: 'V1', bankAccount: bankHtg, bills: [], accounts: ds.accounts, periods: ds.fiscalPeriods, entryNumber: 'BQ-ADV', createdBy: 'Test' });
  ds.vendorPayments.push(vp);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, je);
  const report = verifierReconciliationCroisee(ds);
  assert.equal(report.checks.find((c) => c.code === 'ap_subledger')?.passed, true);
});

// ============================================================================
// D. MULTI-DEVISES, GAINS/PERTES RÉALISÉS & LATENTS (TESTS 26 À 31)
// ============================================================================
test('26. Facture vente USD convertie en HTG au taux historique dans le grand livre', () => {
  const usdInv: DocumentVente = {
    id: 'inv_u1', type: 'facture', number: 'FAC-U1', customerId: 'c1', date: '2026-11-01', dueDate: '2026-12-01',
    currency: 'USD', exchangeRate: 130,
    lines: [{ id: 'l1', description: 'Licences', quantity: 1, unitPriceCents: 1_000_00, discountPercent: 0, taxRateId: 'tca10', accountId: '4100', subtotalCents: 1_000_00, taxCents: 100_00, totalCents: 1_100_00 }],
    shippingCents: 0, depositAppliedCents: 0, subtotalCents: 1_000_00, discountTotalCents: 0, taxTotalCents: 100_00, withholdingCents: 0, totalCents: 1_100_00, paidCents: 0, status: 'envoyée', templateStyle: 'moderne', shareToken: 'u1', createdAt: '2026-11-01',
  };
  const je = comptabiliserDocumentVente({ doc: usdInv, customerName: 'USD Co', accounts: baseAccounts, taxRates: baseTaxRates, products: [], periods: basePeriods, entryNumber: 'VE-U1', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '1200')?.debitCents, 143_000_00);
});

test('27. Encaissement client USD à taux plus élevé (132 vs 130) -> Gain de change 4810', () => {
  const inv: DocumentVente = {
    id: 'iu2', type: 'facture', number: 'FAC-U2', customerId: 'c1', date: '2026-11-01', dueDate: '2026-12-01',
    currency: 'USD', exchangeRate: 130,
    lines: [{ id: 'l1', description: 'S', quantity: 1, unitPriceCents: 1_000_00, discountPercent: 0, taxRateId: 'exo', accountId: '4100', subtotalCents: 1_000_00, taxCents: 0, totalCents: 1_000_00 }],
    shippingCents: 0, depositAppliedCents: 0, subtotalCents: 1_000_00, discountTotalCents: 0, taxTotalCents: 0, withholdingCents: 0, totalCents: 1_000_00, paidCents: 0, status: 'envoyée', templateStyle: 'moderne', shareToken: 'u2', createdAt: '2026-11-01',
  };
  const pay: EncaissementClient = {
    id: 'pu2', number: 'ENC-U2', customerId: 'c1', date: '2026-11-15', bankAccountId: bankHtg.id, method: 'virement',
    currency: 'USD', exchangeRate: 132, amountCents: 1_000_00, allocations: [{ documentId: inv.id, documentNumber: inv.number, amountCents: 1_000_00 }],
    reference: 'VIR', createdAt: '2026-11-15',
  };
  const je = comptabiliserEncaissementClient({ payment: pay, customerName: 'USD Co', bankAccount: bankHtg, invoices: [inv], accounts: baseAccounts, periods: basePeriods, entryNumber: 'BQ-U2', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '4810')?.creditCents, 2_000_00);
});

test('28. Encaissement client USD à taux plus bas (127 vs 130) -> Perte de change 6810', () => {
  const inv: DocumentVente = {
    id: 'iu3', type: 'facture', number: 'FAC-U3', customerId: 'c1', date: '2026-11-01', dueDate: '2026-12-01',
    currency: 'USD', exchangeRate: 130,
    lines: [{ id: 'l1', description: 'S', quantity: 1, unitPriceCents: 1_000_00, discountPercent: 0, taxRateId: 'exo', accountId: '4100', subtotalCents: 1_000_00, taxCents: 0, totalCents: 1_000_00 }],
    shippingCents: 0, depositAppliedCents: 0, subtotalCents: 1_000_00, discountTotalCents: 0, taxTotalCents: 0, withholdingCents: 0, totalCents: 1_000_00, paidCents: 0, status: 'envoyée', templateStyle: 'moderne', shareToken: 'u3', createdAt: '2026-11-01',
  };
  const pay: EncaissementClient = {
    id: 'pu3', number: 'ENC-U3', customerId: 'c1', date: '2026-11-15', bankAccountId: bankHtg.id, method: 'virement',
    currency: 'USD', exchangeRate: 127, amountCents: 1_000_00, allocations: [{ documentId: inv.id, documentNumber: inv.number, amountCents: 1_000_00 }],
    reference: 'VIR', createdAt: '2026-11-15',
  };
  const je = comptabiliserEncaissementClient({ payment: pay, customerName: 'USD Co', bankAccount: bankHtg, invoices: [inv], accounts: baseAccounts, periods: basePeriods, entryNumber: 'BQ-U3', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '6810')?.debitCents, 3_000_00);
});

test('29. Paiement fournisseur USD à taux inférieur (128 vs 130) -> Gain de change fournisseur 4810', () => {
  const bill: DocumentAchat = {
    id: 'bu1', type: 'facture_fournisseur', number: 'FFR-U1', vendorId: 'v1', date: '2026-11-01', dueDate: '2026-11-30',
    currency: 'USD', exchangeRate: 130, lines: [{ id: 'l1', description: 'Serveur', quantity: 1, unitPriceCents: 500_00, discountPercent: 0, taxRateId: 'exo', accountId: '6140', subtotalCents: 500_00, taxCents: 0, totalCents: 500_00 }],
    subtotalCents: 500_00, taxTotalCents: 0, withholdingCents: 0, totalCents: 500_00, paidCents: 0, status: 'approuvée', createdAt: '2026-11-01',
  };
  const vp: PaiementFournisseur = {
    id: 'vpu1', number: 'PFR-U1', vendorId: 'v1', date: '2026-11-20', bankAccountId: bankHtg.id, method: 'virement',
    currency: 'USD', exchangeRate: 128, amountCents: 500_00, allocations: [{ documentId: bill.id, documentNumber: bill.number, amountCents: 500_00 }],
    reference: 'VIR-F1', createdAt: '2026-11-20',
  };
  const je = comptabiliserPaiementFournisseur({ payment: vp, vendorName: 'Cloud Inc', bankAccount: bankHtg, bills: [bill], accounts: baseAccounts, periods: basePeriods, entryNumber: 'BQ-V1', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '4810')?.creditCents, 1_000_00);
});

test('30. Paiement fournisseur USD à taux supérieur (135 vs 130) -> Perte de change fournisseur 6810', () => {
  const bill: DocumentAchat = {
    id: 'bu2', type: 'facture_fournisseur', number: 'FFR-U2', vendorId: 'v1', date: '2026-11-01', dueDate: '2026-11-30',
    currency: 'USD', exchangeRate: 130, lines: [{ id: 'l1', description: 'Serveur', quantity: 1, unitPriceCents: 500_00, discountPercent: 0, taxRateId: 'exo', accountId: '6140', subtotalCents: 500_00, taxCents: 0, totalCents: 500_00 }],
    subtotalCents: 500_00, taxTotalCents: 0, withholdingCents: 0, totalCents: 500_00, paidCents: 0, status: 'approuvée', createdAt: '2026-11-01',
  };
  const vp: PaiementFournisseur = {
    id: 'vpu2', number: 'PFR-U2', vendorId: 'v1', date: '2026-11-20', bankAccountId: bankHtg.id, method: 'virement',
    currency: 'USD', exchangeRate: 135, amountCents: 500_00, allocations: [{ documentId: bill.id, documentNumber: bill.number, amountCents: 500_00 }],
    reference: 'VIR-F2', createdAt: '2026-11-20',
  };
  const je = comptabiliserPaiementFournisseur({ payment: vp, vendorName: 'Cloud Inc', bankAccount: bankHtg, bills: [bill], accounts: baseAccounts, periods: basePeriods, entryNumber: 'BQ-V2', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '6810')?.debitCents, 2_500_00);
});

test('31. Calcul gain/perte de change latent (calculerEcartChangeLatent) sur créances et dettes ouvertes', () => {
  const invUsd: DocumentVente = {
    id: 'iu_lat', type: 'facture', number: 'FAC-LAT', customerId: 'c1', date: '2026-11-01', dueDate: '2026-12-01',
    currency: 'USD', exchangeRate: 130, lines: [], shippingCents: 0, depositAppliedCents: 0, subtotalCents: 1_000_00, discountTotalCents: 0, taxTotalCents: 0, withholdingCents: 0, totalCents: 1_000_00, paidCents: 200_00, status: 'partiellement_payée', templateStyle: 'moderne', shareToken: 'lat', createdAt: '2026-11-01',
  };
  const billEur: DocumentAchat = {
    id: 'be_lat', type: 'facture_fournisseur', number: 'FFR-LAT', vendorId: 'v1', date: '2026-11-01', dueDate: '2026-12-01',
    currency: 'EUR', exchangeRate: 140, lines: [], subtotalCents: 500_00, taxTotalCents: 0, withholdingCents: 0, totalCents: 500_00, paidCents: 0, status: 'approuvée', createdAt: '2026-11-01',
  };
  const lat = calculerEcartChangeLatent({
    salesDocuments: [invUsd],
    purchaseDocuments: [billEur],
    currentRates: { HTG: 1, USD: 133, EUR: 145, CAD: 96 },
  });
  assert.equal(lat.receivablesUnrealizedCents, 2_400_00);
  assert.equal(lat.payablesUnrealizedCents, -2_500_00);
  assert.equal(lat.totalUnrealizedCents, -100_00);
});

// ============================================================================
// E. IMMOBILISATIONS, AMORTISSEMENTS & CESSIONS (TESTS 32 À 36)
// ============================================================================
test('32. Dotation aux amortissements : Débit 6610 / Crédit 1890', () => {
  const asset: Immobilisation = {
    id: 'a1', code: 'IMM-1', name: 'Serveur', category: 'IT', acquisitionDate: '2026-01-01',
    acquisitionCostCents: 500_000_00, residualValueCents: 0, usefulLifeYears: 5, method: 'lineaire',
    assetAccountId: '1810', accumulatedDepAccountId: '1890', expenseDepAccountId: '6610', accumulatedDepCents: 0, status: 'en_service',
  };
  const je = comptabiliserAmortissement({ asset, amountCents: 100_000_00, date: '2026-11-20', accounts: baseAccounts, periods: basePeriods, entryNumber: 'IM-1', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '6610')?.debitCents, 100_000_00);
  assert.equal(je.lines.find((l) => l.accountCode === '1890')?.creditCents, 100_000_00);
});

test('33. Cession d’immobilisation avec plus-value (prix cession > VNC) -> compte 4820', () => {
  const asset: Immobilisation = {
    id: 'a2', code: 'IMM-2', name: 'Fourgon', category: 'Transport', acquisitionDate: '2025-10-01',
    acquisitionCostCents: 1_000_000_00, residualValueCents: 0, usefulLifeYears: 5, method: 'lineaire',
    assetAccountId: '1810', accumulatedDepAccountId: '1890', expenseDepAccountId: '6610', accumulatedDepCents: 400_000_00, status: 'en_service',
  };
  const je = comptabiliserCessionImmobilisation({
    asset, disposalDate: '2026-11-21', disposalAmountCents: 720_000_00, bankAccount: bankHtg,
    accounts: baseAccounts, periods: basePeriods, entryNumber: 'IM-C1', createdBy: 'Test',
  });
  assert.equal(je.sourceType, 'cession_immobilisation');
  assert.equal(je.lines.find((l) => l.accountCode === '1110')?.debitCents, 720_000_00);
  assert.equal(je.lines.find((l) => l.accountCode === '1890')?.debitCents, 400_000_00);
  assert.equal(je.lines.find((l) => l.accountCode === '1810')?.creditCents, 1_000_000_00);
  assert.equal(je.lines.find((l) => l.accountCode === '4820')?.creditCents, 120_000_00);
  assert.equal(verifierEquilibreEcriture(je.lines).balanced, true);
});

test('34. Cession d’immobilisation avec moins-value (prix cession < VNC) -> compte 6820', () => {
  const asset: Immobilisation = {
    id: 'a3', code: 'IMM-3', name: 'Copieur', category: 'Bureau', acquisitionDate: '2025-10-01',
    acquisitionCostCents: 300_000_00, residualValueCents: 0, usefulLifeYears: 3, method: 'lineaire',
    assetAccountId: '1810', accumulatedDepAccountId: '1890', expenseDepAccountId: '6610', accumulatedDepCents: 100_000_00, status: 'en_service',
  };
  const je = comptabiliserCessionImmobilisation({
    asset, disposalDate: '2026-11-21', disposalAmountCents: 150_000_00, bankAccount: bankHtg,
    accounts: baseAccounts, periods: basePeriods, entryNumber: 'IM-C2', createdBy: 'Test',
  });
  assert.equal(je.lines.find((l) => l.accountCode === '6820')?.debitCents, 50_000_00);
  assert.equal(verifierEquilibreEcriture(je.lines).balanced, true);
});

test('35. Mise au rebut d’immobilisation (prix = 0 HTG) sans ligne banque', () => {
  const asset: Immobilisation = {
    id: 'a4', code: 'IMM-4', name: 'Imprimante HS', category: 'IT', acquisitionDate: '2025-10-01',
    acquisitionCostCents: 50_000_00, residualValueCents: 0, usefulLifeYears: 3, method: 'lineaire',
    assetAccountId: '1810', accumulatedDepAccountId: '1890', expenseDepAccountId: '6610', accumulatedDepCents: 40_000_00, status: 'en_service',
  };
  const je = comptabiliserCessionImmobilisation({
    asset, disposalDate: '2026-11-21', disposalAmountCents: 0, bankAccount: bankHtg,
    accounts: baseAccounts, periods: basePeriods, entryNumber: 'IM-REBUT', createdBy: 'Test',
  });
  assert.equal(je.lines.some((l) => l.accountCode === '1110'), false);
  assert.equal(je.lines.find((l) => l.accountCode === '6820')?.debitCents, 10_000_00);
  assert.equal(verifierEquilibreEcriture(je.lines).balanced, true);
});

test('36. Refus de céder une immobilisation dont le statut est déjà « cédée »', () => {
  const asset: Immobilisation = {
    id: 'a5', code: 'IMM-5', name: 'Déjà cédée', category: 'IT', acquisitionDate: '2025-10-01',
    acquisitionCostCents: 50_000_00, residualValueCents: 0, usefulLifeYears: 3, method: 'lineaire',
    assetAccountId: '1810', accumulatedDepAccountId: '1890', expenseDepAccountId: '6610', accumulatedDepCents: 50_000_00, status: 'cédée',
  };
  assert.throws(() => {
    comptabiliserCessionImmobilisation({
      asset, disposalDate: '2026-11-21', disposalAmountCents: 0, bankAccount: bankHtg,
      accounts: baseAccounts, periods: basePeriods, entryNumber: 'IM-ERR', createdBy: 'Test',
    });
  }, /déjà cédée/);
});

// ============================================================================
// F. PAIE : BRUT -> RETENUES -> NET -> ÉCRITURES (TESTS 37 À 41)
// ============================================================================
test('37. Calcul bulletin calculerMontantsBulletinPaie (ONA 6%, OFATMA 2%, IRI, net & coût employeur)', () => {
  const ps = calculerMontantsBulletinPaie({
    payRunId: 'pr_1',
    employeeId: 'e1',
    employeeName: 'Marc-Antoine Pierre',
    periodLabel: 'Novembre 2026',
    baseSalaryCents: 50_000_00,
    overtimeCents: 5_000_00,
    bonusCents: 0,
    allowanceCents: 5_000_00,
  });
  assert.equal(ps.grossSalaryCents, 60_000_00);
  assert.equal(ps.onaEmployeeCents, 3_000_00);
  assert.equal(ps.onaEmployerCents, 3_000_00);
  assert.equal(ps.ofatmaEmployerCents, 1_000_00);
  assert.equal(ps.netPayableCents, ps.grossSalaryCents - ps.onaEmployeeCents - ps.iriTaxCents);
  assert.equal(ps.totalEmployerCostCents, 64_000_00);
});

test('38. Barème IRI progressif : salaire annuel sous le seuil de 60 000 HTG exonéré (IRI = 0)', () => {
  const iri = calculerIriMensuelCentimes(4_500_00);
  assert.equal(iri, 0);
});

test('39. Barème IRI progressif : calcul exact multi-tranches pour 100 000 HTG / mois (1 200 000 / an)', () => {
  const iri = calculerIriMensuelCentimes(100_000_00);
  assert.equal(iri, 2_033_333);
});

test('40. Écriture de paie sans décaissement immédiat crédite 2310, 2430 et 2440', () => {
  const ps = calculerMontantsBulletinPaie({
    payRunId: 'pr_2',
    employeeId: 'e1',
    employeeName: 'Salarié 1',
    periodLabel: 'Novembre 2026',
    baseSalaryCents: 60_000_00,
  });
  const pr: CyclePaie = {
    id: 'pr_2',
    periodLabel: 'Novembre 2026',
    payDate: '2026-11-30',
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    payslips: [ps],
    totalGrossCents: ps.grossSalaryCents,
    totalNetCents: ps.netPayableCents,
    totalEmployerCostCents: ps.totalEmployerCostCents,
    status: 'validé',
  };
  const je = comptabiliserCyclePaie({ payRun: pr, accounts: baseAccounts, periods: basePeriods, entryNumber: 'PA-1', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '6410')?.debitCents, ps.grossSalaryCents);
  assert.equal(je.lines.find((l) => l.accountCode === '6420')?.debitCents, ps.onaEmployerCents + ps.ofatmaEmployerCents);
  assert.equal(je.lines.find((l) => l.accountCode === '2310')?.creditCents, ps.netPayableCents);
  assert.equal(je.lines.find((l) => l.accountCode === '2430')?.creditCents, ps.iriTaxCents);
  assert.equal(verifierEquilibreEcriture(je.lines).balanced, true);
});

test('41. Écriture de paie payée par banque crédite directement 1110 pour le net', () => {
  const ps = calculerMontantsBulletinPaie({
    payRunId: 'pr_3',
    employeeId: 'e2',
    employeeName: 'Salarié 2',
    periodLabel: 'Novembre 2026',
    baseSalaryCents: 80_000_00,
    otherDeductionsCents: 2_000_00,
  });
  const pr: CyclePaie = {
    id: 'pr_3',
    periodLabel: 'Novembre 2026',
    payDate: '2026-11-30',
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    payslips: [ps],
    totalGrossCents: ps.grossSalaryCents,
    totalNetCents: ps.netPayableCents,
    totalEmployerCostCents: ps.totalEmployerCostCents,
    status: 'payé',
    bankAccountId: bankHtg.id,
  };
  const je = comptabiliserCyclePaie({ payRun: pr, bankAccount: bankHtg, accounts: baseAccounts, periods: basePeriods, entryNumber: 'PA-2', createdBy: 'Test' });
  assert.equal(je.lines.find((l) => l.accountCode === '1110')?.creditCents, ps.netPayableCents);
  assert.equal(verifierEquilibreEcriture(je.lines).balanced, true);
});

// ============================================================================
// G. EXTOURNES, PÉRIODES VERROUILLÉES & ÉCRITURES INVALIDES (TESTS 42 À 49)
// ============================================================================
test('42. verifierEquilibreEcriture rejette écriture mono-ligne, montant nul ou écart de 1 centime', () => {
  assert.equal(verifierEquilibreEcriture([]).balanced, false);
  assert.equal(
    verifierEquilibreEcriture([{ id: '1', accountId: '1110', accountCode: '1110', accountName: 'B', description: 'D', debitCents: 100, creditCents: 100, currency: 'HTG' }]).balanced,
    false
  );
  assert.equal(
    verifierEquilibreEcriture([
      { id: '1', accountId: '1110', accountCode: '1110', accountName: 'B', description: 'D', debitCents: 0, creditCents: 0, currency: 'HTG' },
      { id: '2', accountId: '4100', accountCode: '4100', accountName: 'V', description: 'C', debitCents: 0, creditCents: 0, currency: 'HTG' },
    ]).balanced,
    false
  );
  assert.equal(
    verifierEquilibreEcriture([
      { id: '1', accountId: '1110', accountCode: '1110', accountName: 'B', description: 'D', debitCents: 1000, creditCents: 0, currency: 'HTG' },
      { id: '2', accountId: '4100', accountCode: '4100', accountName: 'V', description: 'C', debitCents: 0, creditCents: 999, currency: 'HTG' },
    ]).balanced,
    false
  );
});

test('43. construireEcritureValidee lève une erreur sur écriture déséquilibrée', () => {
  assert.throws(() => {
    construireEcritureValidee({
      entryNumber: 'OD-BAD',
      date: '2026-11-10',
      journal: 'OD',
      reference: 'BAD',
      memo: 'Déséquilibre',
      lines: [
        { id: '1', accountId: '1110', accountCode: '1110', accountName: 'B', description: 'D', debitCents: 5000, creditCents: 0, currency: 'HTG' },
        { id: '2', accountId: '4100', accountCode: '4100', accountName: 'V', description: 'C', debitCents: 0, creditCents: 4999, currency: 'HTG' },
      ],
      sourceType: 'ecriture_manuelle',
      createdBy: 'Test',
      periods: basePeriods,
    });
  }, /Écriture déséquilibrée/);
});

test('44. construireEcritureValidee supprime les lignes nulles (0/0) et rejette si < 2 lignes restantes', () => {
  assert.throws(() => {
    construireEcritureValidee({
      entryNumber: 'OD-EMPTY',
      date: '2026-11-10',
      journal: 'OD',
      reference: 'EMPTY',
      memo: 'Lignes nulles',
      lines: [
        { id: '1', accountId: '1110', accountCode: '1110', accountName: 'B', description: 'D', debitCents: 0, creditCents: 0, currency: 'HTG' },
        { id: '2', accountId: '4100', accountCode: '4100', accountName: 'V', description: 'C', debitCents: 0, creditCents: 0, currency: 'HTG' },
      ],
      sourceType: 'ecriture_manuelle',
      createdBy: 'Test',
      periods: basePeriods,
    });
  }, /Écriture déséquilibrée/);
});

test('45. construireEcritureValidee bloque toute écriture dans une période verrouillée', () => {
  assert.throws(() => {
    construireEcritureValidee({
      entryNumber: 'OD-LOCK',
      date: '2025-03-15',
      journal: 'OD',
      reference: 'LOCK',
      memo: 'Sur exercice clos',
      lines: [
        { id: '1', accountId: '1110', accountCode: '1110', accountName: 'B', description: 'D', debitCents: 1000, creditCents: 0, currency: 'HTG' },
        { id: '2', accountId: '4100', accountCode: '4100', accountName: 'V', description: 'C', debitCents: 0, creditCents: 1000, currency: 'HTG' },
      ],
      sourceType: 'ecriture_manuelle',
      createdBy: 'Test',
      periods: basePeriods,
    });
  }, /période verrouillée/);
});

test('46. estDateDansPeriodeVerrouillee vérifie exactement les bornes startDate et endDate inclusives', () => {
  assert.ok(estDateDansPeriodeVerrouillee('2024-10-01', basePeriods));
  assert.ok(estDateDansPeriodeVerrouillee('2025-09-30', basePeriods));
  assert.equal(estDateDansPeriodeVerrouillee('2025-10-01', basePeriods), undefined);
});

test('47. creerEcritureExtourne génère une écriture strictement inverse annulant l’impact comptable', () => {
  const orig = construireEcritureValidee({
    entryNumber: 'OD-10',
    date: '2026-11-05',
    journal: 'OD',
    reference: 'REF-10',
    memo: 'Charge à régulariser',
    lines: [
      { id: '1', accountId: 'acc_6140', accountCode: '6140', accountName: 'Charges', description: 'C', debitCents: 12_500_00, creditCents: 0, currency: 'HTG' },
      { id: '2', accountId: 'acc_1110', accountCode: '1110', accountName: 'Banque', description: 'B', debitCents: 0, creditCents: 12_500_00, currency: 'HTG' },
    ],
    sourceType: 'ecriture_manuelle',
    createdBy: 'Test',
    periods: basePeriods,
  });
  const rev = creerEcritureExtourne({
    original: orig,
    reversalDate: '2026-11-08',
    entryNumber: 'OD-REV-10',
    reason: 'Doublon',
    createdBy: 'Test',
    periods: basePeriods,
  });
  assert.equal(rev.reversesEntryId, orig.id);
  const tb = calculerBalanceGenerale(baseAccounts, [orig, rev]);
  assert.equal(tb.rows.every((r) => r.netBalanceCents === 0), true);
});

test('48. creerEcritureExtourne échoue si la date d’extourne appartient à une période verrouillée', () => {
  const orig = construireEcritureValidee({
    entryNumber: 'OD-11',
    date: '2026-11-05',
    journal: 'OD',
    reference: 'REF-11',
    memo: 'Test',
    lines: [
      { id: '1', accountId: '6140', accountCode: '6140', accountName: 'Charges', description: 'C', debitCents: 1_000_00, creditCents: 0, currency: 'HTG' },
      { id: '2', accountId: '1110', accountCode: '1110', accountName: 'Banque', description: 'B', debitCents: 0, creditCents: 1_000_00, currency: 'HTG' },
    ],
    sourceType: 'ecriture_manuelle',
    createdBy: 'Test',
    periods: basePeriods,
  });
  assert.throws(() => {
    creerEcritureExtourne({
      original: orig,
      reversalDate: '2025-08-01',
      entryNumber: 'OD-REV-LOCK',
      reason: 'Interdit',
      createdBy: 'Test',
      periods: basePeriods,
    });
  }, /période verrouillée/);
});

test('49. Transparence regles_fiscales_ht : mentions À VALIDER PAR UN COMPTABLE et sources obligatoires', () => {
  const params = listerParametresFiscauxPourAudit();
  assert.ok(params.length >= 10);
  for (const p of params) {
    assert.equal(p.mention, 'À VALIDER PAR UN COMPTABLE');
    assert.ok(p.sourceAVerifier.length > 5);
    assert.ok(p.dateEffet.length > 0);
  }
  assert.equal(REGLES_FISCALES_HT.paie.plafondCotisationOnaCents.valeur, null);
  assert.equal(REGLES_FISCALES_HT.paie.abattementForfaitaireAnnuelCents.valeur, 0);
  assert.ok(AVERTISSEMENT_FISCAL_GLOBAL.includes('à valider avec votre comptable'));
});

// ============================================================================
// H. RAPPROCHEMENT BANCAIRE, TAXES, RAPPORTS & VIREMENTS (TESTS 50 À 56)
// ============================================================================
test('50. Virement interne entre deux comptes bancaires préserve le total de trésorerie', () => {
  const je = comptabiliserVirementBancaire({
    fromAccount: bankHtg,
    toAccount: bankCaisse,
    amountBaseCents: 50_000_00,
    date: '2026-11-12',
    reference: 'VIR-INT-1',
    memo: 'Alimentation caisse',
    accounts: baseAccounts,
    periods: basePeriods,
    entryNumber: 'BQ-TR',
    createdBy: 'Test',
  });
  const totalCash =
    calculerSoldeBancaireGrandLivreCentimes(bankHtg, [je]) +
    calculerSoldeBancaireGrandLivreCentimes(bankCaisse, [je]);
  assert.equal(totalCash, 0);
  assert.equal(calculerSoldeBancaireGrandLivreCentimes(bankCaisse, [je]), 50_000_00);
});

test('51. Rapprochement bancaire : détection d’écart et clôture exacte à 0,00', () => {
  const txs: TransactionBancaire[] = [
    { id: 't1', bankAccountId: bankHtg.id, date: '2026-11-05', description: 'Vente', payeeName: 'Client', amountCents: 45_000_00, currency: 'HTG', status: 'catégorisée' },
    { id: 't2', bankAccountId: bankHtg.id, date: '2026-11-07', description: 'Loyer', payeeName: 'Bailleur', amountCents: -12_000_00, currency: 'HTG', status: 'catégorisée' },
    { id: 't3', bankAccountId: bankHtg.id, date: '2026-11-09', description: 'Frais', payeeName: 'Banque', amountCents: -500_00, currency: 'HTG', status: 'catégorisée' },
  ];
  const recPartial: RapprochementBancaire = {
    id: 'r1',
    bankAccountId: bankHtg.id,
    statementDate: '2026-11-10',
    openingBalanceCents: 100_000_00,
    statementEndingBalanceCents: 132_500_00,
    clearedTransactionIds: ['t1', 't2'],
    status: 'en_cours',
  };
  const diff1 = calculerEcartRapprochement({ reconciliation: recPartial, transactions: txs });
  assert.equal(diff1.differenceCents, -500_00);
  assert.equal(diff1.isReadyToClose, false);

  const recOk: RapprochementBancaire = { ...recPartial, clearedTransactionIds: ['t1', 't2', 't3'] };
  const diff2 = calculerEcartRapprochement({ reconciliation: recOk, transactions: txs });
  assert.equal(diff2.differenceCents, 0);
  assert.equal(diff2.isReadyToClose, true);
});

test('52. calculerSyntheseTaxes consolide TCA collectée, déductible, notes de crédit, avoirs et retenues', () => {
  const sales: DocumentVente[] = [
    { id: 's1', type: 'facture', number: 'F1', customerId: 'c', date: '2026-11-05', dueDate: '2026-12-05', currency: 'HTG', exchangeRate: 1, lines: [], shippingCents: 0, depositAppliedCents: 0, subtotalCents: 100_000_00, discountTotalCents: 0, taxTotalCents: 10_000_00, withholdingCents: 2_000_00, totalCents: 110_000_00, paidCents: 0, status: 'envoyée', templateStyle: 'moderne', shareToken: 'a', createdAt: '2026-11-05' },
    { id: 's2', type: 'note_credit', number: 'NC1', customerId: 'c', date: '2026-11-08', dueDate: '2026-11-08', currency: 'HTG', exchangeRate: 1, lines: [], shippingCents: 0, depositAppliedCents: 0, subtotalCents: 20_000_00, discountTotalCents: 0, taxTotalCents: 2_000_00, withholdingCents: 0, totalCents: 22_000_00, paidCents: 0, status: 'envoyée', templateStyle: 'moderne', shareToken: 'b', createdAt: '2026-11-08' },
  ];
  const purchases: DocumentAchat[] = [
    { id: 'p1', type: 'facture_fournisseur', number: 'B1', vendorId: 'v', date: '2026-11-10', dueDate: '2026-12-10', currency: 'HTG', exchangeRate: 1, lines: [], subtotalCents: 30_000_00, taxTotalCents: 3_000_00, withholdingCents: 600_00, totalCents: 33_000_00, paidCents: 0, status: 'approuvée', createdAt: '2026-11-10' },
  ];
  const sum = calculerSyntheseTaxes({ salesDocuments: sales, purchaseDocuments: purchases, startDate: '2026-11-01', endDate: '2026-11-30' });
  assert.equal(sum.taxableSalesCents, 80_000_00);
  assert.equal(sum.tcaCollectedCents, 8_000_00);
  assert.equal(sum.tcaDeductibleCents, 3_000_00);
  assert.equal(sum.withholdingCollectedCents, 600_00);
  assert.equal(sum.withholdingPaidCents, 2_000_00);
  assert.equal(sum.netTcaPayableCents, 8_000_00 - 3_000_00 + 600_00 - 2_000_00);
});

test('53. Balance âgée (calculerBalanceAgee) classe dans les 4 tranches d’ancienneté exactes', () => {
  const aging = calculerBalanceAgee(
    [
      { contactId: 'c1', contactName: 'A', dueDate: '2026-11-10', openAmountBaseCents: 100_00 },
      { contactId: 'c1', contactName: 'A', dueDate: '2026-10-10', openAmountBaseCents: 200_00 },
      { contactId: 'c2', contactName: 'B', dueDate: '2026-09-10', openAmountBaseCents: 300_00 },
      { contactId: 'c2', contactName: 'B', dueDate: '2026-07-01', openAmountBaseCents: 400_00 },
    ],
    '2026-11-22'
  );
  assert.equal(aging.totals.currentCents, 100_00);
  assert.equal(aging.totals.days31_60Cents, 200_00);
  assert.equal(aging.totals.days61_90Cents, 300_00);
  assert.equal(aging.totals.days90PlusCents, 400_00);
  assert.equal(aging.totals.totalCents, 1000_00);
});

test('54. Identité Bilan et Compte de résultat : Actif === Passif + Capitaux + Résultat net', () => {
  const ds = creerJeuDonneesVierge();
  const inv: DocumentVente = {
    id: 'inv_bs', type: 'facture', number: 'FAC-BS', customerId: 'c1', date: '2026-11-10', dueDate: '2026-12-10',
    currency: 'HTG', exchangeRate: 1,
    lines: [{ id: 'l1', description: 'Service', quantity: 1, unitPriceCents: 250_000_00, discountPercent: 0, taxRateId: 'tca10', accountId: '4100', subtotalCents: 250_000_00, taxCents: 25_000_00, totalCents: 275_000_00 }],
    shippingCents: 0, depositAppliedCents: 0, subtotalCents: 250_000_00, discountTotalCents: 0, taxTotalCents: 25_000_00, withholdingCents: 0, totalCents: 275_000_00, paidCents: 0, status: 'envoyée', templateStyle: 'moderne', shareToken: 'bs', createdAt: '2026-11-10',
  };
  const je = comptabiliserDocumentVente({ doc: inv, customerName: 'C1', accounts: ds.accounts, taxRates: ds.taxRates, products: ds.products, periods: ds.fiscalPeriods, entryNumber: 'VE-BS', createdBy: 'Test' });
  const entries = [...ds.journalEntries, je];
  const bs = calculerBilan(ds.accounts, entries, '2026-11-30');
  const is = calculerCompteResultat(ds.accounts, entries, '2026-10-01', '2026-11-30');
  assert.equal(bs.isBalanced, true);
  assert.equal(bs.discrepancyCents, 0);
  assert.equal(bs.currentNetIncomeCents, is.netIncomeCents);
});

test('Les rapports reconnaissent les comptes standard créés avec des types génériques', () => {
  const comptes = baseAccounts.map((compte) => {
    if (compte.code === '5100') return { ...compte, type: 'charges_exploitation' as const };
    if (compte.code === '1200' || compte.code === '1300') return { ...compte, type: 'actif_courant' as const };
    return compte;
  });
  const ecriture = construireEcritureValidee({
    entryNumber: 'VE-CMV-UI',
    date: '2026-11-10',
    journal: 'VE',
    reference: 'FAC-CMV-UI',
    memo: 'Vente avec compte CMV créé depuis le plan comptable',
    lines: [
      { id: '1', accountId: 'acc_1200', accountCode: '1200', accountName: 'Clients', description: 'Créance', debitCents: 200_000, creditCents: 0, currency: 'HTG' },
      { id: '2', accountId: 'acc_4100', accountCode: '4100', accountName: 'Ventes', description: 'Vente', debitCents: 0, creditCents: 200_000, currency: 'HTG' },
      { id: '3', accountId: 'acc_5100', accountCode: '5100', accountName: 'CMV', description: 'Coût', debitCents: 120_000, creditCents: 0, currency: 'HTG' },
      { id: '4', accountId: 'acc_1300', accountCode: '1300', accountName: 'Stocks', description: 'Sortie', debitCents: 0, creditCents: 120_000, currency: 'HTG' },
    ],
    sourceType: 'facture_vente',
    createdBy: 'Test',
    periods: basePeriods,
  });

  const resultat = calculerCompteResultat(comptes, [ecriture], '2026-10-01', '2026-11-30');

  assert.equal(resultat.totalRevenueCents, 200_000);
  assert.equal(resultat.totalCogsCents, 120_000);
  assert.equal(resultat.grossProfitCents, 80_000);
  assert.equal(resultat.totalExpensesCents, 0);
  assert.equal(resultat.netIncomeCents, 80_000);
  assert.ok(resultat.cogsRows.some((compte) => compte.code === '5100'));
  assert.equal(resultat.expenseRows.some((compte) => compte.code === '5100'), false);

  const flux = calculerFluxTresorerie(comptes, [ecriture], '2026-11-01', '2026-11-30');

  assert.equal(flux.arChangeCents, -200_000);
  assert.equal(flux.inventoryChangeCents, 120_000);
  assert.equal(flux.operatingCashFlowCents, 0);
  assert.equal(flux.netCashChangeCents, 0);
});

test('55. Tableau des flux de trésorerie : opening + netCashChange === endingCash', () => {
  const ds = construireEntrepriseDemoPrincipale();
  const cf = calculerFluxTresorerie(ds.accounts, ds.journalEntries, '2026-10-01', '2026-11-30');
  assert.equal(cf.openingCashCents + cf.netCashChangeCents, cf.endingCashCents);
});

test('56. Balance générale filtrée par centre de coûts et projet', () => {
  const e1 = construireEcritureValidee({
    entryNumber: 'OD-CC1', date: '2026-11-10', journal: 'OD', reference: 'CC1', memo: 'Projet A',
    lines: [
      { id: '1', accountId: 'acc_6140', accountCode: '6140', accountName: 'Charges', description: 'A', debitCents: 12_000_00, creditCents: 0, currency: 'HTG', costCenterId: 'cc_1', projectId: 'prj_1' },
      { id: '2', accountId: 'acc_1110', accountCode: '1110', accountName: 'Banque', description: 'A', debitCents: 0, creditCents: 12_000_00, currency: 'HTG', costCenterId: 'cc_1', projectId: 'prj_1' },
    ],
    sourceType: 'ecriture_manuelle', createdBy: 'Test', periods: basePeriods,
  });
  const e2 = construireEcritureValidee({
    entryNumber: 'OD-CC2', date: '2026-11-11', journal: 'OD', reference: 'CC2', memo: 'Projet B',
    lines: [
      { id: '3', accountId: 'acc_6140', accountCode: '6140', accountName: 'Charges', description: 'B', debitCents: 8_000_00, creditCents: 0, currency: 'HTG', costCenterId: 'cc_2', projectId: 'prj_2' },
      { id: '4', accountId: 'acc_1110', accountCode: '1110', accountName: 'Banque', description: 'B', debitCents: 0, creditCents: 8_000_00, currency: 'HTG', costCenterId: 'cc_2', projectId: 'prj_2' },
    ],
    sourceType: 'ecriture_manuelle', createdBy: 'Test', periods: basePeriods,
  });
  const tbPrj1 = calculerBalanceGenerale(baseAccounts, [e1, e2], { projectId: 'prj_1' });
  assert.equal(tbPrj1.isBalanced, true);
  assert.equal(tbPrj1.totalDebitCents, 12_000_00);
});

// ============================================================================
// I. CHAÎNES DE HACHAGE, ALTÉRATION, SAUVEGARDES & RÉCONCILIATION CROISÉE (57-64)
// ============================================================================
test('57. Réconciliation croisée complète (7/7 + 2 chaînes SHA-256) sur l’entreprise de démo principale', () => {
  const demo = construireEntrepriseDemoPrincipale();
  const report = verifierReconciliationCroisee(demo);
  for (const c of report.checks) {
    assert.equal(c.passed, true, `Échec contrôle ${c.code}: diff=${c.diffCents} (${c.details})`);
  }
  assert.equal(report.journalChain.valid, true, report.journalChain.reason);
  assert.equal(report.auditChain.valid, true, report.auditChain.reason);
  assert.equal(report.allPassed, true);
});

test('58. Réconciliation croisée complète sur l’entreprise secondaire (BTP)', () => {
  const btp = creerEntrepriseDepuisModele({
    id: 'comp_kreyol_btp',
    name: 'Atelier Kreyòl Construction S.A.',
    sector: 'construction',
    city: 'Cap-Haïtien',
    primaryCurrency: 'HTG',
    nif: '007-921-114-5',
  });
  const report = verifierReconciliationCroisee(btp);
  assert.equal(report.allPassed, true);
});

test('58a. La réconciliation valorise le stock comme le rapport et signale les quantités négatives', () => {
  const ds = creerJeuDonneesVierge();
  const produit = ds.products.find((p) => p.trackInventory)!;
  produit.stockQty = -9;

  const check = verifierReconciliationCroisee(ds).checks.find((c) => c.code === 'inventory_subledger')!;
  const valeurRapport = ds.products
    .filter((p) => p.trackInventory && p.type !== 'service' && p.isActive !== false)
    .reduce(
      (s, p) =>
        s +
        Math.round(
          p.stockQty * Math.max(0, Math.round(Number(p.purchaseCostCents || 0)))
        ),
      0
    );

  assert.equal(check.leftCents, valeurRapport);
  assert.equal(check.passed, false);
  assert.match(check.details, /1 avec stock négatif/);
});

test('59. Chaîne SHA-256 des écritures détecte une altération d’1 centime sur une ligne historique', () => {
  const demo = construireEntrepriseDemoPrincipale();
  const tampered = JSON.parse(JSON.stringify(demo)) as DossierEntreprise;
  tampered.journalEntries[tampered.journalEntries.length - 1].lines[0].debitCents += 1;
  const chain = verifierChaineEcritures(tampered.journalEntries);
  assert.equal(chain.valid, false);
});

test('60. Chaîne SHA-256 détecte une rupture d’index ou un maillon supprimé', () => {
  const demo = construireEntrepriseDemoPrincipale();
  const tampered = JSON.parse(JSON.stringify(demo)) as DossierEntreprise;
  if (tampered.journalEntries.length > 3) {
    tampered.journalEntries.splice(2, 1);
  }
  const chain = verifierChaineEcritures(tampered.journalEntries);
  assert.equal(chain.valid, false);
});

test('60a. La chaîne Django vérifie les liens sans déclarer recalculables ses empreintes de lignes', () => {
  const demo = construireEntrepriseDemoPrincipale();
  const first = JSON.parse(JSON.stringify(demo.journalEntries[0])) as typeof demo.journalEntries[number];
  const second = JSON.parse(JSON.stringify(first)) as typeof demo.journalEntries[number];
  first.chainIndex = 0;
  first.previousHash = 'GENESIS';
  first.hash = 'a'.repeat(64);
  first.hashAlgorithm = 'django-v1';
  second.id = `${first.id}-second`;
  second.entryNumber = `${first.entryNumber}-second`;
  second.chainIndex = 1;
  second.previousHash = first.hash;
  second.hash = 'b'.repeat(64);
  second.hashAlgorithm = 'django-v1';

  const chain = verifierChaineEcritures([first, second]);
  assert.equal(chain.valid, true);
  assert.equal(chain.contentHashesVerified, 0);
  assert.equal(chain.contentHashesUnverifiable, 2);

  second.previousHash = 'GENESIS';
  const broken = verifierChaineEcritures([first, second]);
  assert.equal(broken.valid, false);
  assert.match(broken.reason ?? '', /Chaînage précédent rompu/);
});

test('60b. La chaîne Django recalcule une empreinte lorsque l’ordre des lignes est enregistré', () => {
  const demo = construireEntrepriseDemoPrincipale();
  const entry = JSON.parse(JSON.stringify(demo.journalEntries[0])) as typeof demo.journalEntries[number];
  entry.chainIndex = 0;
  entry.previousHash = 'GENESIS';
  entry.hashAlgorithm = 'django-v1';
  entry.lines.forEach((line, index) => {
    line.lineIndex = index;
  });
  entry.hash = calculerEmpreinteEcritureDjangoV1(entry);

  const chain = verifierChaineEcritures([entry]);
  assert.equal(chain.valid, true);
  assert.equal(chain.contentHashesVerified, 1);
  assert.equal(chain.contentHashesUnverifiable, 0);

  entry.lines[0].accountCode = '9999';
  const broken = verifierChaineEcritures([entry]);
  assert.equal(broken.valid, false);
  assert.match(broken.reason ?? '', /Empreinte SHA-256 invalide/);
});

test('61. Chaîne SHA-256 de la piste d’audit détecte toute modification d’un libellé', () => {
  const demo = construireEntrepriseDemoPrincipale();
  const tampered = JSON.parse(JSON.stringify(demo)) as DossierEntreprise;
  tampered.auditLogs[0].afterSummary = `${tampered.auditLogs[0].afterSummary || ''} [FALSIFIÉ]`;
  const chain = verifierChaineAudit(tampered.auditLogs);
  assert.equal(chain.valid, false);
});

test('62. Export et import JSON v3 valident l’empreinte SHA-256 et restaurent le snapshot exact', () => {
  const demo = construireEntrepriseDemoPrincipale();
  const snap: InstantaneEspace = {
    version: 3,
    schemaVersion: 3,
    activeCompanyId: demo.settings.id,
    darkMode: false,
    companies: { [demo.settings.id]: demo },
  };
  const json = serviceDonnees.exporterSauvegardeJson(snap);
  const parsed = serviceDonnees.analyserSauvegardeJson(json);
  assert.equal(parsed.checksumVerified, true);
  assert.equal(parsed.migratedFrom, null);
  assert.equal(parsed.snapshot.companies[demo.settings.id].journalEntries.length, demo.journalEntries.length);
});

test('63. analyserSauvegardeJson refuse toute sauvegarde JSON dont un montant ou nom a été modifié manuellement', () => {
  const demo = construireEntrepriseDemoPrincipale();
  const snap: InstantaneEspace = {
    version: 3,
    schemaVersion: 3,
    activeCompanyId: demo.settings.id,
    darkMode: false,
    companies: { [demo.settings.id]: demo },
  };
  const json = serviceDonnees.exporterSauvegardeJson(snap);
  const tamperedJson = json.replace(demo.settings.name, 'Entreprise Modifiée Frauduleusement');
  assert.throws(() => serviceDonnees.analyserSauvegardeJson(tamperedJson), /Contrôle d’intégrité échoué/);
});

test('64. Migration automatique d’une sauvegarde historique v1 (sans enveloppe ni empreintes) vers v3', () => {
  const demo = construireEntrepriseDemoPrincipale();
  const v1Company: DossierEntreprise = {
    ...demo,
    accounts: demo.accounts.filter((a) => a.code !== '4820' && a.code !== '6820'),
    journalEntries: demo.journalEntries.map(({ chainIndex: _ci, previousHash: _ph, hash: _h, ...rest }) => rest),
    auditLogs: demo.auditLogs.map(({ chainIndex: _ci, previousHash: _ph, hash: _h, ...rest }) => rest),
  };
  const v1Snapshot: InstantaneEspace = {
    version: 1,
    activeCompanyId: v1Company.settings.id,
    darkMode: false,
    companies: { [v1Company.settings.id]: v1Company },
  };
  const migrated = serviceDonnees.analyserSauvegardeJson(JSON.stringify(v1Snapshot));
  assert.equal(migrated.migratedFrom, 1);
  assert.equal(migrated.checksumVerified, false);
  const compAfter = migrated.snapshot.companies[v1Company.settings.id];
  assert.ok(compAfter.accounts.some((a) => a.code === '4820'));
  assert.ok(compAfter.accounts.some((a) => a.code === '6820'));
  assert.equal(verifierReconciliationCroisee(compAfter).allPassed, true);

  const direct = migrerInstantaneEspace(v1Snapshot);
  assert.equal(direct.migratedFrom, 1);
  assert.equal(direct.snapshot.schemaVersion, 3);
});

test('Initialise le plan comptable vide uniquement pour le dossier actif', () => {
  const demo = construireEntrepriseDemoPrincipale();
  const entrepriseActive: DossierEntreprise = {
    ...demo,
    settings: {
      ...demo.settings,
      id: 'entreprise-active-vide',
      primaryCurrency: 'HTG',
      countryPackCode: 'HT_PCGH',
    },
    accounts: [],
  };
  const entrepriseNonActive: DossierEntreprise = {
    ...demo,
    settings: { ...demo.settings, id: 'entreprise-non-active-vide' },
    accounts: [],
  };
  const instantane: InstantaneEspace = {
    version: 3,
    schemaVersion: 3,
    activeCompanyId: entrepriseActive.settings.id,
    darkMode: false,
    companies: {
      [entrepriseActive.settings.id]: entrepriseActive,
      [entrepriseNonActive.settings.id]: entrepriseNonActive,
    },
  };

  const resultat = migrerInstantaneEspace(instantane, {
    initialiserPlanComptableEntrepriseId: entrepriseActive.settings.id,
  });

  assert.equal(resultat.initialisedAccountPlanCompanyId, entrepriseActive.settings.id);
  assert.ok(resultat.snapshot.companies[entrepriseActive.settings.id].accounts.length > 0);
  assert.ok(
    resultat.snapshot.companies[entrepriseActive.settings.id].accounts.some(
      (compte) => compte.code === '1110' && compte.currency === 'HTG'
    )
  );
  assert.deepEqual(
    resultat.snapshot.companies[entrepriseNonActive.settings.id].accounts,
    []
  );
});

test('Le chargement API ne complète pas les comptes absents de la base', () => {
  const demo = construireEntrepriseDemoPrincipale();
  const entreprise: DossierEntreprise = {
    ...demo,
    settings: { ...demo.settings, id: 'entreprise-sql' },
    accounts: demo.accounts.filter((account) => account.code !== '6820'),
  };
  const instantane: InstantaneEspace = {
    version: 3,
    schemaVersion: 3,
    activeCompanyId: entreprise.settings.id,
    darkMode: false,
    companies: { [entreprise.settings.id]: entreprise },
  };

  const resultat = migrerInstantaneEspace(instantane, {
    ajouterComptesParDefautManquants: false,
  });

  assert.deepEqual(
    resultat.snapshot.companies[entreprise.settings.id].accounts,
    entreprise.accounts
  );
});

test('Annualise les montants YTD sans inventer de plancher et sans dépasser l’exercice', () => {
  const debut = '2026-10-01';
  const fin = '2027-09-30';

  assert.equal(annualiserMontantFiscalYtd(0, debut, fin, '2026-12-05'), 0);
  assert.equal(annualiserMontantFiscalYtd(6600, debut, fin, '2026-12-05'), 36500);
  assert.equal(annualiserMontantFiscalYtd(6600, debut, fin, '2027-10-01'), 6600);
});

// ============================================================================
// J. TEST DE PROPRIÉTÉ : 1 000 OPÉRATIONS ALÉATOIRES VALIDES (TEST 65)
// ============================================================================
function creerPrng(seed: number) {
  let a = seed >>> 0;
  return function next(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('65. Test de propriété : 1 000 opérations aléatoires valides conservent 100 % des réconciliations croisées et chaînes SHA-256 après CHAQUE opération', () => {
  const ds = creerJeuDonneesVierge();
  const rand = creerPrng(20261122);
  const randInt = (min: number, max: number) => Math.floor(rand() * (max - min + 1)) + min;

  let seq = 1;
  const openDates = ['2026-10-12', '2026-10-25', '2026-11-04', '2026-11-14', '2026-11-22'];
  const pickDate = () => openDates[randInt(0, openDates.length - 1)];

  const appendAudit = (action: JournalAudit['action'], entityType: string, entityId: string, entityLabel: string, afterSummary: string) => {
    const log: JournalAudit = {
      id: `aud_prop_${seq}`,
      timestamp: `2026-11-22T10:${String(seq % 60).padStart(2, '0')}:00Z`,
      userId: 'u_prop',
      userName: 'Automate Propriété',
      userRole: 'Comptable',
      action,
      entityType,
      entityId,
      entityLabel,
      afterSummary,
    };
    ds.auditLogs = ajouterJournalAuditScelle(ds.auditLogs, log);
  };

  for (let step = 1; step <= 1000; step++) {
    seq += 1;
    const opRoll = randInt(1, 100);
    const date = pickDate();

    const openInvoices = ds.salesDocuments.filter(
      (d) => d.type === 'facture' && d.status !== 'brouillon' && d.status !== 'annulée' && d.totalCents - (d.withholdingCents || 0) - d.paidCents > 0
    );
    const openBills = ds.purchaseDocuments.filter(
      (b) => b.type === 'facture_fournisseur' && b.status === 'approuvée' && b.totalCents - (b.withholdingCents || 0) - b.paidCents > 0
    );
    const activeAssets = ds.fixedAssets.filter((a) => a.status === 'en_service' && a.acquisitionCostCents - a.accumulatedDepCents > 5_000_00);
    const stockProduct = ds.products.find((p) => p.trackInventory)!;

    if (opRoll <= 20) {
      const isUsd = randInt(1, 4) === 1;
      const rate = isUsd ? randInt(128, 136) : 1;
      const useStock = stockProduct.stockQty >= 2 && randInt(1, 3) === 1 && !isUsd;
      const qty = useStock ? 1 : randInt(1, 5);
      const unitCents = useStock ? stockProduct.salePriceCents : randInt(2_000, 35_000) * 100;
      const discPct = randInt(0, 1) === 1 ? randInt(0, 10) : 0;
      const taxPct = randInt(0, 1) === 1 ? 10 : 0;
      const calc = calculerLigneDocument({ quantity: qty, unitPriceCents: unitCents, discountPercent: discPct, taxRatePercent: taxPct });
      const whCents = randInt(1, 5) === 1 ? Math.round(calc.subtotalCents * 0.02) : 0;

      const inv: DocumentVente = {
        id: `inv_p_${step}`,
        type: 'facture',
        number: `FAC-P-${step}`,
        customerId: ds.customers[0]?.id || 'cust_1',
        date,
        dueDate: '2026-12-20',
        currency: isUsd ? 'USD' : 'HTG',
        exchangeRate: rate,
        lines: [
          {
            id: `l_${step}`,
            productId: useStock ? stockProduct.id : undefined,
            description: useStock ? stockProduct.name : `Prestation #${step}`,
            quantity: qty,
            unitPriceCents: unitCents,
            discountPercent: discPct,
            taxRateId: taxPct === 10 ? 'tca10' : 'exo',
            accountId: '4100',
            subtotalCents: calc.subtotalCents,
            taxCents: calc.taxCents,
            totalCents: calc.totalCents,
          },
        ],
        shippingCents: 0,
        depositAppliedCents: 0,
        subtotalCents: calc.subtotalCents,
        discountTotalCents: calc.discountCents,
        taxTotalCents: calc.taxCents,
        withholdingCents: whCents,
        totalCents: calc.totalCents,
        paidCents: 0,
        status: 'envoyée',
        templateStyle: 'moderne',
        shareToken: `tok_${step}`,
        createdAt: `${date}T10:00:00Z`,
      };
      const je = comptabiliserDocumentVente({
        doc: inv,
        customerName: ds.customers[0]?.name || 'Client',
        accounts: ds.accounts,
        taxRates: ds.taxRates,
        products: ds.products,
        periods: ds.fiscalPeriods,
        entryNumber: `VE-P-${step}`,
        createdBy: 'Automate',
      });
      if (useStock) stockProduct.stockQty -= qty;
      ds.salesDocuments.push(inv);
      ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, je);
      appendAudit('création', 'Facture', inv.id, inv.number, `Total ${inv.totalCents} cts`);
    } else if (opRoll <= 38 && openInvoices.length > 0) {
      const inv = openInvoices[randInt(0, openInvoices.length - 1)];
      const netOpen = inv.totalCents - (inv.withholdingCents || 0) - inv.paidCents;
      const payFull = randInt(1, 2) === 1 || netOpen < 1000;
      const payAmt = payFull ? netOpen : Math.max(100, Math.floor(netOpen / 2));
      const payRate = inv.currency === 'HTG' ? 1 : inv.exchangeRate + randInt(-3, 4);
      const bank = randInt(1, 4) === 1 ? bankCaisse : bankHtg;

      const pay: EncaissementClient = {
        id: `cp_p_${step}`,
        number: `ENC-P-${step}`,
        customerId: inv.customerId,
        date,
        bankAccountId: bank.id,
        method: 'virement',
        currency: inv.currency,
        exchangeRate: payRate,
        amountCents: payAmt,
        allocations: [{ documentId: inv.id, documentNumber: inv.number, amountCents: payAmt }],
        reference: `VIR-${step}`,
        createdAt: `${date}T11:00:00Z`,
      };
      const je = comptabiliserEncaissementClient({
        payment: pay,
        customerName: ds.customers[0]?.name || 'Client',
        bankAccount: bank,
        invoices: ds.salesDocuments,
        accounts: ds.accounts,
        periods: ds.fiscalPeriods,
        entryNumber: `BQ-P-${step}`,
        createdBy: 'Automate',
      });
      inv.paidCents += payAmt;
      inv.status = inv.paidCents >= inv.totalCents - (inv.withholdingCents || 0) ? 'payée' : 'partiellement_payée';
      ds.customerPayments.push(pay);
      ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, je);
      appendAudit('création', 'Encaissement', pay.id, pay.number, `${payAmt} cts`);
    } else if (opRoll <= 44) {
      const amt = randInt(500, 4_000) * 100;
      const nc: DocumentVente = {
        id: `nc_p_${step}`,
        type: 'note_credit',
        number: `AV-P-${step}`,
        customerId: ds.customers[0]?.id || 'cust_1',
        date,
        dueDate: date,
        currency: 'HTG',
        exchangeRate: 1,
        lines: [{ id: `lnc_${step}`, description: `Avoir #${step}`, quantity: 1, unitPriceCents: amt, discountPercent: 0, taxRateId: 'tca10', accountId: '4100', subtotalCents: amt, taxCents: Math.round(amt * 0.1), totalCents: amt + Math.round(amt * 0.1) }],
        shippingCents: 0,
        depositAppliedCents: 0,
        subtotalCents: amt,
        discountTotalCents: 0,
        taxTotalCents: Math.round(amt * 0.1),
        withholdingCents: 0,
        totalCents: amt + Math.round(amt * 0.1),
        paidCents: 0,
        status: 'envoyée',
        templateStyle: 'moderne',
        shareToken: `nc_${step}`,
        createdAt: `${date}T12:00:00Z`,
      };
      const je = comptabiliserDocumentVente({
        doc: nc,
        customerName: ds.customers[0]?.name || 'Client',
        accounts: ds.accounts,
        taxRates: ds.taxRates,
        products: ds.products,
        periods: ds.fiscalPeriods,
        entryNumber: `VE-NC-${step}`,
        createdBy: 'Automate',
      });
      ds.salesDocuments.push(nc);
      ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, je);
      appendAudit('création', 'Note de crédit', nc.id, nc.number, `${nc.totalCents} cts`);
    } else if (opRoll <= 62) {
      const isUsd = randInt(1, 5) === 1;
      const rate = isUsd ? randInt(128, 135) : 1;
      const amt = randInt(1_000, 20_000) * 100;
      const hasTax = randInt(0, 1) === 1;
      const tax = hasTax ? Math.round(amt * 0.1) : 0;
      const wh = randInt(1, 6) === 1 ? Math.round(amt * 0.02) : 0;
      const bill: DocumentAchat = {
        id: `bill_p_${step}`,
        type: 'facture_fournisseur',
        number: `FFR-P-${step}`,
        vendorId: ds.vendors[0]?.id || 'vend_1',
        date,
        dueDate: '2026-12-25',
        currency: isUsd ? 'USD' : 'HTG',
        exchangeRate: rate,
        lines: [{ id: `lb_${step}`, description: `Achat #${step}`, quantity: 1, unitPriceCents: amt, discountPercent: 0, taxRateId: hasTax ? 'tca10' : 'exo', accountId: '6140', subtotalCents: amt, taxCents: tax, totalCents: amt + tax }],
        subtotalCents: amt,
        taxTotalCents: tax,
        withholdingCents: wh,
        totalCents: amt + tax,
        paidCents: 0,
        status: 'approuvée',
        createdAt: `${date}T13:00:00Z`,
      };
      const je = comptabiliserDocumentAchat({
        doc: bill,
        vendorName: ds.vendors[0]?.name || 'Fournisseur',
        accounts: ds.accounts,
        taxRates: ds.taxRates,
        periods: ds.fiscalPeriods,
        entryNumber: `AC-P-${step}`,
        createdBy: 'Automate',
      });
      ds.purchaseDocuments.push(bill);
      ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, je);
      appendAudit('création', 'Facture fournisseur', bill.id, bill.number, `${bill.totalCents} cts`);
    } else if (opRoll <= 76 && openBills.length > 0) {
      const bill = openBills[randInt(0, openBills.length - 1)];
      const netOpen = bill.totalCents - (bill.withholdingCents || 0) - bill.paidCents;
      const payAmt = randInt(1, 2) === 1 ? netOpen : Math.max(100, Math.floor(netOpen / 2));
      const payRate = bill.currency === 'HTG' ? 1 : bill.exchangeRate + randInt(-3, 3);
      const vp: PaiementFournisseur = {
        id: `vp_p_${step}`,
        number: `PFR-P-${step}`,
        vendorId: bill.vendorId,
        date,
        bankAccountId: bankHtg.id,
        method: 'virement',
        currency: bill.currency,
        exchangeRate: payRate,
        amountCents: payAmt,
        allocations: [{ documentId: bill.id, documentNumber: bill.number, amountCents: payAmt }],
        reference: `PFR-${step}`,
        createdAt: `${date}T14:00:00Z`,
      };
      const je = comptabiliserPaiementFournisseur({
        payment: vp,
        vendorName: ds.vendors[0]?.name || 'Fournisseur',
        bankAccount: bankHtg,
        bills: ds.purchaseDocuments,
        accounts: ds.accounts,
        periods: ds.fiscalPeriods,
        entryNumber: `BQ-VP-${step}`,
        createdBy: 'Automate',
      });
      bill.paidCents += payAmt;
      bill.status = bill.paidCents >= bill.totalCents - (bill.withholdingCents || 0) ? 'payée' : 'partiellement_payée';
      ds.vendorPayments.push(vp);
      ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, je);
      appendAudit('création', 'Paiement fournisseur', vp.id, vp.number, `${payAmt} cts`);
    } else if (opRoll <= 84) {
      const amt = randInt(500, 6_000) * 100;
      const tax = Math.round(amt * 0.1);
      const bank = randInt(1, 2) === 1 ? bankHtg : bankCaisse;
      const exp: DocumentAchat = {
        id: `exp_p_${step}`,
        type: 'depense',
        number: `DEP-P-${step}`,
        vendorId: ds.vendors[0]?.id || 'vend_1',
        date,
        dueDate: date,
        currency: 'HTG',
        exchangeRate: 1,
        bankAccountId: bank.id,
        lines: [{ id: `le_${step}`, description: `Frais généraux #${step}`, quantity: 1, unitPriceCents: amt, discountPercent: 0, taxRateId: 'tca10', accountId: '6140', subtotalCents: amt, taxCents: tax, totalCents: amt + tax }],
        subtotalCents: amt,
        taxTotalCents: tax,
        withholdingCents: 0,
        totalCents: amt + tax,
        paidCents: amt + tax,
        status: 'payée',
        createdAt: `${date}T15:00:00Z`,
      };
      const je = comptabiliserDocumentAchat({
        doc: exp,
        vendorName: ds.vendors[0]?.name || 'Fournisseur',
        bankAccount: bank,
        accounts: ds.accounts,
        taxRates: ds.taxRates,
        periods: ds.fiscalPeriods,
        entryNumber: `BQ-EXP-${step}`,
        createdBy: 'Automate',
      });
      ds.purchaseDocuments.push(exp);
      ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, je);
      appendAudit('création', 'Dépense', exp.id, exp.number, `${exp.totalCents} cts`);
    } else if (opRoll <= 89) {
      const amt = randInt(500, 3_000) * 100;
      const av: DocumentAchat = {
        id: `avf_p_${step}`,
        type: 'avoir_fournisseur',
        number: `AVF-P-${step}`,
        vendorId: ds.vendors[0]?.id || 'vend_1',
        date,
        dueDate: date,
        currency: 'HTG',
        exchangeRate: 1,
        lines: [{ id: `lav_${step}`, description: `Avoir #${step}`, quantity: 1, unitPriceCents: amt, discountPercent: 0, taxRateId: 'exo', accountId: '6140', subtotalCents: amt, taxCents: 0, totalCents: amt }],
        subtotalCents: amt,
        taxTotalCents: 0,
        withholdingCents: 0,
        totalCents: amt,
        paidCents: 0,
        status: 'approuvée',
        createdAt: `${date}T15:30:00Z`,
      };
      const je = comptabiliserDocumentAchat({
        doc: av,
        vendorName: ds.vendors[0]?.name || 'Fournisseur',
        accounts: ds.accounts,
        taxRates: ds.taxRates,
        periods: ds.fiscalPeriods,
        entryNumber: `AC-AV-${step}`,
        createdBy: 'Automate',
      });
      ds.purchaseDocuments.push(av);
      ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, je);
      appendAudit('création', 'Avoir fournisseur', av.id, av.number, `${amt} cts`);
    } else if (opRoll <= 94) {
      const amt = randInt(1_000, 15_000) * 100;
      const toCaisse = randInt(0, 1) === 1;
      const je = comptabiliserVirementBancaire({
        fromAccount: toCaisse ? bankHtg : bankCaisse,
        toAccount: toCaisse ? bankCaisse : bankHtg,
        amountBaseCents: amt,
        date,
        reference: `TR-${step}`,
        memo: `Virement #${step}`,
        accounts: ds.accounts,
        periods: ds.fiscalPeriods,
        entryNumber: `BQ-TR-${step}`,
        createdBy: 'Automate',
      });
      ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, je);
      appendAudit('création', 'Virement', je.id, je.reference, `${amt} cts`);
    } else if (opRoll <= 97 && activeAssets.length > 0) {
      const asset = activeAssets[0];
      const depAmt = 2_500_00;
      if (step > 950 && activeAssets.length > 0) {
        const je = comptabiliserCessionImmobilisation({
          asset,
          disposalDate: date,
          disposalAmountCents: 450_000_00,
          bankAccount: bankHtg,
          accounts: ds.accounts,
          periods: ds.fiscalPeriods,
          entryNumber: `IM-CESS-${step}`,
          createdBy: 'Automate',
        });
        asset.status = 'cédée';
        asset.disposalDate = date;
        asset.disposalAmountCents = 450_000_00;
        ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, je);
        appendAudit('création', 'Cession immobilisation', asset.id, asset.code, 'Cédée');
      } else {
        const je = comptabiliserAmortissement({
          asset,
          amountCents: depAmt,
          date,
          accounts: ds.accounts,
          periods: ds.fiscalPeriods,
          entryNumber: `IM-DEP-${step}`,
          createdBy: 'Automate',
        });
        asset.accumulatedDepCents += depAmt;
        ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, je);
        appendAudit('création', 'Amortissement', asset.id, asset.code, `${depAmt} cts`);
      }
    } else {
      if (randInt(0, 1) === 0) {
        const ps = calculerMontantsBulletinPaie({
          payRunId: `pr_p_${step}`,
          employeeId: 'emp_1',
          employeeName: 'Employé Test',
          periodLabel: `Cycle ${step}`,
          baseSalaryCents: randInt(25_000, 90_000) * 100,
        });
        const pr: CyclePaie = {
          id: `pr_p_${step}`,
          periodLabel: `Cycle ${step}`,
          payDate: date,
          startDate: '2026-11-01',
          endDate: '2026-11-30',
          payslips: [ps],
          totalGrossCents: ps.grossSalaryCents,
          totalNetCents: ps.netPayableCents,
          totalEmployerCostCents: ps.totalEmployerCostCents,
          status: 'payé',
          bankAccountId: bankHtg.id,
        };
        const je = comptabiliserCyclePaie({
          payRun: pr,
          bankAccount: bankHtg,
          accounts: ds.accounts,
          periods: ds.fiscalPeriods,
          entryNumber: `PA-P-${step}`,
          createdBy: 'Automate',
        });
        ds.payRuns.push(pr);
        ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, je);
        appendAudit('création', 'Paie', pr.id, pr.periodLabel, `${pr.totalNetCents} cts`);
      } else {
        const amt = randInt(500, 5_000) * 100;
        const je = construireEcritureValidee({
          entryNumber: `OD-P-${step}`,
          date,
          journal: 'OD',
          reference: `OD-${step}`,
          memo: `Régularisation #${step}`,
          lines: [
            { id: `j1_${step}`, accountId: 'acc_6140', accountCode: '6140', accountName: 'Charges', description: 'OD D', debitCents: amt, creditCents: 0, currency: 'HTG' },
            { id: `j2_${step}`, accountId: 'acc_1110', accountCode: '1110', accountName: 'Banque', description: 'OD C', debitCents: 0, creditCents: amt, currency: 'HTG' },
          ],
          sourceType: 'ecriture_manuelle',
          createdBy: 'Automate',
          periods: ds.fiscalPeriods,
        });
        ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, je);
        appendAudit('création', 'Écriture OD', je.id, je.entryNumber, `${amt} cts`);
      }
    }

    const report = verifierReconciliationCroisee(ds);
    if (!report.allPassed) {
      const failed = report.checks.filter((c) => !c.passed).map((c) => `${c.code} (écart ${c.diffCents})`).join(', ');
      assert.fail(
        `Invariant rompu à l'opération #${step}/1000 : checks=[${failed}], journalChain=${report.journalChain.valid} (${report.journalChain.reason || 'ok'}), auditChain=${report.auditChain.valid} (${report.auditChain.reason || 'ok'})`
      );
    }
  }

  assert.equal(ds.journalEntries.length, 1003);
  assert.equal(ds.auditLogs.length, 1000);
});

// ============================================================================
// K. EXTENSIONS QUICKBOOKS PLUS / ADVANCED (TESTS 66 À 81)
// ============================================================================
test('66. Réception 3-voies bon de commande (Dr 1300 / Cr 2180) puis conversion en facture (Dr 2180 + 1410 / Cr 2100)', () => {
  const ds = creerJeuDonneesVierge();
  const prod = ds.products.find((p) => p.trackInventory)!;
  const initQty = prod.stockQty;
  const initCost = prod.purchaseCostCents;
  const po: BonCommandeAchat = {
    id: 'po_test_1',
    number: 'BC-2026-001',
    vendorId: ds.vendors[0].id,
    warehouseId: ds.warehouses[0]?.id,
    date: '2026-11-05',
    expectedDate: '2026-11-12',
    currency: 'HTG',
    exchangeRate: 1,
    lines: [
      {
        id: 'pol1',
        productId: prod.id,
        description: prod.name,
        qtyOrdered: 10,
        qtyReceived: 10,
        unitCostCents: initCost,
        taxRateId: 'tca10',
        accountId: prod.cogsAccountId,
      },
    ],
    subtotalCents: 10 * initCost,
    taxTotalCents: Math.round(10 * initCost * 0.1),
    totalCents: 10 * initCost + Math.round(10 * initCost * 0.1),
    status: 'reçu',
    createdAt: '2026-11-05',
  };
  const receipt: ReceptionMarchandise = {
    id: 'gr_test_1',
    number: 'BR-2026-001',
    purchaseOrderId: po.id,
    purchaseOrderNumber: po.number,
    vendorId: po.vendorId,
    date: '2026-11-08',
    items: [{ productId: prod.id, description: prod.name, qtyReceived: 10, unitCostCents: initCost }],
    totalValueBaseCents: 10 * initCost,
    createdAt: '2026-11-08',
  };
  const jeRcpt = comptabiliserReceptionCommande({
    receipt,
    po,
    vendorName: ds.vendors[0].name,
    products: ds.products,
    accounts: ds.accounts,
    periods: ds.fiscalPeriods,
    entryNumber: 'AC-RC-1',
    createdBy: 'Test',
  });
  prod.stockQty = initQty + 10;
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, jeRcpt);
  assert.equal(jeRcpt.lines.find((l) => l.accountCode === '1300')?.debitCents, 10 * initCost);
  assert.equal(jeRcpt.lines.find((l) => l.accountCode === '2180')?.creditCents, 10 * initCost);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);

  const bill: DocumentAchat = {
    id: 'bill_po_1',
    type: 'facture_fournisseur',
    number: 'FFR-BC-001',
    vendorId: po.vendorId,
    date: '2026-11-10',
    dueDate: '2026-12-10',
    currency: 'HTG',
    exchangeRate: 1,
    lines: [
      {
        id: 'bl_po1',
        productId: prod.id,
        description: prod.name,
        quantity: 10,
        unitPriceCents: initCost,
        discountPercent: 0,
        taxRateId: 'tca10',
        accountId: prod.cogsAccountId,
        subtotalCents: 10 * initCost,
        taxCents: Math.round(10 * initCost * 0.1),
        totalCents: 10 * initCost + Math.round(10 * initCost * 0.1),
      },
    ],
    subtotalCents: 10 * initCost,
    taxTotalCents: Math.round(10 * initCost * 0.1),
    withholdingCents: 0,
    totalCents: 10 * initCost + Math.round(10 * initCost * 0.1),
    paidCents: 0,
    status: 'approuvée',
    createdAt: '2026-11-10',
  };
  const jeBill = comptabiliserFactureDepuisBonCommande({
    bill,
    po,
    vendorName: ds.vendors[0].name,
    accounts: ds.accounts,
    taxRates: ds.taxRates,
    periods: ds.fiscalPeriods,
    entryNumber: 'AC-BILL-PO1',
    createdBy: 'Test',
  });
  ds.purchaseDocuments.push(bill);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, jeBill);
  assert.equal(jeBill.lines.find((l) => l.accountCode === '2180')?.debitCents, 10 * initCost);
  assert.equal(jeBill.lines.find((l) => l.accountCode === '1410')?.debitCents, Math.round(10 * initCost * 0.1));
  assert.equal(jeBill.lines.find((l) => l.accountCode === '2100')?.creditCents, bill.totalCents);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);
});

test('67. Ajustement d’inventaire multi-lignes conserve la réconciliation 1300 === stock valorisé', () => {
  const ds = creerJeuDonneesVierge();
  const p1 = ds.products.find((p) => p.trackInventory)!;
  const p2: Produit = {
    ...p1,
    id: 'prod_extra_inv',
    sku: 'SKU-EX',
    name: 'Carton export',
    stockQty: 20,
    purchaseCostCents: 1_500_00,
    salePriceCents: 2_500_00,
  };
  ds.products.push(p2);
  const seedInv = construireEcritureValidee({
    entryNumber: 'AN-EX',
    date: '2026-10-01',
    journal: 'AN',
    reference: 'INIT-EX',
    memo: 'Stock initial p2',
    lines: [
      { id: '1', accountId: 'acc_1300', accountCode: '1300', accountName: 'Stocks', description: 'S', debitCents: 20 * 1_500_00, creditCents: 0, currency: 'HTG' },
      { id: '2', accountId: 'acc_3100', accountCode: '3100', accountName: 'Capital', description: 'C', debitCents: 0, creditCents: 20 * 1_500_00, currency: 'HTG' },
    ],
    sourceType: 'ecriture_manuelle',
    createdBy: 'Test',
    periods: ds.fiscalPeriods,
  });
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, seedInv);

  const jeAdj = comptabiliserAjustementStockMultiLignes({
    date: '2026-11-18',
    reference: 'ADJ-MULTI-1',
    reason: 'Inventaire physique',
    items: [
      { product: p1, qtyDelta: 3 },
      { product: p2, qtyDelta: -4 },
    ],
    accounts: ds.accounts,
    periods: ds.fiscalPeriods,
    entryNumber: 'IM-M1',
    createdBy: 'Test',
  });
  p1.stockQty += 3;
  p2.stockQty -= 4;
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, jeAdj);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);
});

test('68. Assemblage de kit (BOM) consomme les composants et préserve GL 1300 === stock valorisé', () => {
  const ds = creerJeuDonneesVierge();
  const compA = ds.products.find((p) => p.trackInventory)!;
  const kit: Produit = {
    id: 'prod_kit_1',
    sku: 'KIT-01',
    name: 'Pack complet bureautique',
    description: 'Pack complet bureautique',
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
    reorderPoint: 2,
    kitItems: [{ productId: compA.id, qty: 2 }],
    isActive: true,
  };
  ds.products.push(kit);
  const res = comptabiliserAssemblageKit({
    kit,
    assembleQty: 3,
    products: ds.products,
    date: '2026-11-19',
    reference: 'KIT-ASS-1',
    accounts: ds.accounts,
    periods: ds.fiscalPeriods,
    entryNumber: 'IM-KIT-1',
    createdBy: 'Test',
  });
  ds.products = res.updatedProducts;
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, res.entry);
  const kitAfter = ds.products.find((p) => p.id === kit.id)!;
  assert.equal(kitAfter.stockQty, 3);
  assert.equal(kitAfter.purchaseCostCents, 2 * compA.purchaseCostCents);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);
});

test('69. Ventilation bancaire multi-lignes (Split) équilibre la banque contre 2 comptes + TCA et rejette tout écart', () => {
  const tx: TransactionBancaire = {
    id: 'bt_sp_1',
    bankAccountId: bankHtg.id,
    date: '2026-11-15',
    description: 'Fournitures + Télécoms',
    payeeName: 'Multi',
    amountCents: -16_500_00,
    currency: 'HTG',
    status: 'à_catégoriser',
  };
  assert.throws(() => {
    comptabiliserVentilationBancaire({
      tx,
      bankAccount: bankHtg,
      splits: [
        { accountId: '6140', description: 'Loyer', amountCents: 10_000_00 },
        { accountId: '6150', description: 'Télécoms', amountCents: 5_000_00 },
      ],
      accounts: baseAccounts,
      taxRates: baseTaxRates,
      exchangeRate: 1,
      periods: basePeriods,
      entryNumber: 'BQ-ERR',
      createdBy: 'Test',
    });
  }, /doit égaler/);

  const je = comptabiliserVentilationBancaire({
    tx,
    bankAccount: bankHtg,
    splits: [
      { accountId: '6140', description: 'Fournitures', amountCents: 11_000_00, taxRateId: 'tca10' },
      { accountId: '6150', description: 'Télécoms', amountCents: 5_500_00, taxRateId: 'tca10' },
    ],
    accounts: baseAccounts,
    taxRates: baseTaxRates,
    exchangeRate: 1,
    periods: basePeriods,
    entryNumber: 'BQ-SP-1',
    createdBy: 'Test',
  });
  assert.equal(je.lines.find((l) => l.accountCode === '1110')?.creditCents, 16_500_00);
  assert.equal(je.lines.filter((l) => l.accountCode === '1410').reduce((s, l) => s + l.debitCents, 0), 1_500_00);
  assert.equal(verifierEquilibreEcriture(je.lines).balanced, true);
});

test('70. État de rapprochement bancaire détaillé : dépôts en transit, retraits non compensés & solde GL', () => {
  const rec: RapprochementBancaire = {
    id: 'rec_det',
    bankAccountId: bankHtg.id,
    statementDate: '2026-11-20',
    openingBalanceCents: 0,
    statementEndingBalanceCents: 50_000_00,
    clearedTransactionIds: ['t_ok'],
    status: 'en_cours',
  };
  const txs: TransactionBancaire[] = [
    { id: 't_ok', bankAccountId: bankHtg.id, date: '2026-11-05', description: 'Virement reçu', payeeName: 'Client', amountCents: 50_000_00, currency: 'HTG', status: 'rapprochée' },
    { id: 't_dep', bankAccountId: bankHtg.id, date: '2026-11-18', description: 'Chèque client en transit', payeeName: 'Client B', amountCents: 20_000_00, currency: 'HTG', status: 'catégorisée' },
    { id: 't_out', bankAccountId: bankHtg.id, date: '2026-11-19', description: 'Chèque émis non encaissé', payeeName: 'Fournisseur', amountCents: -8_000_00, currency: 'HTG', status: 'catégorisée' },
  ];
  const e1 = construireEcritureValidee({
    entryNumber: 'BQ-R1',
    date: '2026-11-19',
    journal: 'BQ',
    reference: 'GL-REC',
    memo: 'Solde GL 62 000 HTG',
    lines: [
      { id: '1', accountId: 'acc_1110', accountCode: '1110', accountName: 'Banque', description: 'D', debitCents: 62_000_00, creditCents: 0, currency: 'HTG' },
      { id: '2', accountId: 'acc_4100', accountCode: '4100', accountName: 'Ventes', description: 'C', debitCents: 0, creditCents: 62_000_00, currency: 'HTG' },
    ],
    sourceType: 'encaissement',
    createdBy: 'Test',
    periods: basePeriods,
  });
  const stmt = calculerEtatRapprochementDetaille({
    reconciliation: rec,
    bankAccount: bankHtg,
    transactions: txs,
    entries: [e1],
  });
  assert.equal(stmt.depositsInTransitCents, 20_000_00);
  assert.equal(stmt.outstandingWithdrawalsCents, 8_000_00);
  assert.equal(stmt.adjustedBankBalanceCents, 62_000_00);
  assert.equal(stmt.bookVarianceCents, 0);
});

test('71. Imputation d’un acompte client (2190 -> 1200) sur une facture ouverte', () => {
  const ds = creerJeuDonneesVierge();
  const depJe = construireEcritureValidee({
    entryNumber: 'BQ-DEP1',
    date: '2026-11-01',
    journal: 'BQ',
    reference: 'AC-C1',
    memo: 'Acompte client reçu',
    lines: [
      { id: '1', accountId: 'acc_1110', accountCode: '1110', accountName: 'Banque', description: 'D', debitCents: 30_000_00, creditCents: 0, currency: 'HTG' },
      { id: '2', accountId: 'acc_2190', accountCode: '2190', accountName: 'Avances clients', description: 'C', debitCents: 0, creditCents: 30_000_00, currency: 'HTG', contactId: ds.customers[0].id },
    ],
    sourceType: 'encaissement',
    createdBy: 'Test',
    periods: ds.fiscalPeriods,
  });
  const inv: DocumentVente = {
    id: 'inv_dep_1',
    type: 'facture',
    number: 'FAC-DEP-1',
    customerId: ds.customers[0].id,
    date: '2026-11-10',
    dueDate: '2026-12-10',
    currency: 'HTG',
    exchangeRate: 1,
    lines: [{ id: 'l1', description: 'Prestation', quantity: 1, unitPriceCents: 50_000_00, discountPercent: 0, taxRateId: 'exo', accountId: '4100', subtotalCents: 50_000_00, taxCents: 0, totalCents: 50_000_00 }],
    shippingCents: 0,
    depositAppliedCents: 0,
    subtotalCents: 50_000_00,
    discountTotalCents: 0,
    taxTotalCents: 0,
    withholdingCents: 0,
    totalCents: 50_000_00,
    paidCents: 0,
    status: 'envoyée',
    templateStyle: 'moderne',
    shareToken: 'tok_d',
    createdAt: '2026-11-10',
  };
  const invJe = comptabiliserDocumentVente({
    doc: inv,
    customerName: ds.customers[0].name,
    accounts: ds.accounts,
    taxRates: ds.taxRates,
    products: ds.products,
    periods: ds.fiscalPeriods,
    entryNumber: 'VE-DEP1',
    createdBy: 'Test',
  });
  const impJe = comptabiliserImputationAcompte({
    customerName: ds.customers[0].name,
    customerId: ds.customers[0].id,
    invoice: inv,
    amountForeignCents: 30_000_00,
    date: '2026-11-12',
    accounts: ds.accounts,
    periods: ds.fiscalPeriods,
    entryNumber: 'OD-IMP1',
    createdBy: 'Test',
  });
  inv.paidCents = 30_000_00;
  inv.depositAppliedCents = 30_000_00;
  inv.status = 'partiellement_payée';
  ds.salesDocuments.push(inv);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, depJe);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, invJe);
  ds.journalEntries = ajouterEcritureScellee(ds.journalEntries, impJe);
  const tb = calculerBalanceGenerale(ds.accounts, ds.journalEntries);
  assert.equal(tb.rows.find((r) => r.code === '2190')?.netBalanceCents ?? 0, 0);
  assert.equal(verifierReconciliationCroisee(ds).allPassed, true);
});

test('72. Notes de frais employé : approbation (Dr 6150+1410 / Cr 4280) puis remboursement (Dr 4280 / Cr 1110)', () => {
  const claim: NoteFraisEmploye = {
    id: 'ec_1',
    number: 'NDF-001',
    employeeId: 'emp_1',
    employeeName: 'Marie Jean',
    date: '2026-11-14',
    categoryAccountId: 'acc_6150',
    taxRateId: 'tca10',
    description: 'Déplacement Cap-Haïtien',
    subtotalCents: 5_000_00,
    taxCents: 500_00,
    totalCents: 5_500_00,
    status: 'soumise',
  };
  const jeAccrual = comptabiliserProvisionNoteFrais({
    claim,
    accounts: baseAccounts,
    taxRates: baseTaxRates,
    periods: basePeriods,
    entryNumber: 'OD-NDF-1',
    createdBy: 'Test',
  });
  const jeReimb = comptabiliserRemboursementNoteFrais({
    claim,
    bankAccount: bankHtg,
    date: '2026-11-20',
    accounts: baseAccounts,
    periods: basePeriods,
    entryNumber: 'BQ-NDF-1',
    createdBy: 'Test',
  });
  const tb = calculerBalanceGenerale(baseAccounts, [jeAccrual, jeReimb]);
  assert.equal(tb.rows.find((r) => r.code === '4280')?.netBalanceCents ?? 0, 0);
  assert.equal(tb.rows.find((r) => r.code === '1110')?.netBalanceCents, -5_500_00);
});

test('73. Étalement PCA (4870) et CCA (4860) : la somme des tranches égale exactement le montant total', () => {
  const sch = construireCalendrierEtalement({
    code: 'PCA-2026-01',
    kind: 'produit_constate_avance',
    label: 'Contrat annuel difficile à diviser',
    totalAmountCents: 100_00,
    startDate: '2026-11-01',
    monthsCount: 3,
    balanceAccountId: '4870',
    recognitionAccountId: '4120',
  });
  assert.equal(sch.installments.length, 3);
  assert.equal(sch.installments.reduce((s, i) => s + i.amountCents, 0), 100_00);

  const je1 = comptabiliserEcheanceEtalement({
    schedule: sch,
    installmentIndex: 1,
    accounts: baseAccounts,
    periods: basePeriods,
    entryNumber: 'OD-PCA-1',
    createdBy: 'Test',
  });
  assert.equal(je1.lines.find((l) => l.accountCode === '4870')?.debitCents, 33_33);
  assert.equal(je1.lines.find((l) => l.accountCode === '4120')?.creditCents, 33_33);
  assert.equal(verifierEquilibreEcriture(je1.lines).balanced, true);
});

test('74. Prévisionnel de trésorerie 30 / 60 / 90 jours intègre créances, dettes, récurrence et paie', () => {
  const demo = construireEntrepriseDemoPrincipale();
  const fc = calculerPrevisionTresorerie90Jours(demo, '2026-11-22');
  assert.equal(fc.buckets.length, 3);
  assert.ok(fc.currentCashCents > 0);
  assert.equal(fc.buckets[0].projectedClosingCashCents, fc.currentCashCents + fc.buckets[0].netChangeCents);
  assert.ok(fc.buckets[2].expectedInflowsCents >= fc.buckets[0].expectedInflowsCents);
});

test('75. Rentabilité réelle par projet (Job Costing) agrège CA facturé, coût horaire chargé, achats et notes de frais', () => {
  const proj: Projet = {
    id: 'prj_jc',
    code: 'PRJ-JC',
    name: 'Audit & Déploiement',
    customerId: 'c1',
    startDate: '2026-11-01',
    endDate: '2026-12-31',
    budgetRevenueCents: 200_000_00,
    budgetCostCents: 80_000_00,
    hourlyRateCents: 3_000_00,
    status: 'actif',
    progressPercent: 50,
    tasks: [],
  };
  const emp: Employe = {
    id: 'e_jc',
    code: 'EMP-JC',
    firstName: 'Luc',
    lastName: 'Dorsainvil',
    roleTitle: 'Consultant',
    department: 'Conseil',
    email: 'l@x.ht',
    phone: '0',
    hireDate: '2025-01-01',
    contractType: 'CDI',
    baseSalaryCents: 60_000_00,
    transportAllowanceCents: 5_000_00,
    paymentMethod: 'virement',
    leaveBalanceDays: 10,
    isActive: true,
  };
  const sales: DocumentVente[] = [
    {
      id: 's_jc',
      type: 'facture',
      number: 'FAC-JC',
      customerId: 'c1',
      date: '2026-11-10',
      dueDate: '2026-12-10',
      currency: 'HTG',
      exchangeRate: 1,
      lines: [{ id: 'l1', description: 'Phase 1', quantity: 1, unitPriceCents: 100_000_00, discountPercent: 0, taxRateId: 'exo', accountId: '4100', projectId: proj.id, subtotalCents: 100_000_00, taxCents: 0, totalCents: 100_000_00 }],
      shippingCents: 0,
      depositAppliedCents: 0,
      subtotalCents: 100_000_00,
      discountTotalCents: 0,
      taxTotalCents: 0,
      withholdingCents: 0,
      totalCents: 100_000_00,
      paidCents: 0,
      status: 'envoyée',
      templateStyle: 'moderne',
      shareToken: 'jc',
      createdAt: '2026-11-10',
    },
  ];
  const purchases: DocumentAchat[] = [
    {
      id: 'p_jc',
      type: 'depense',
      number: 'DEP-JC',
      vendorId: 'v1',
      date: '2026-11-12',
      dueDate: '2026-11-12',
      currency: 'HTG',
      exchangeRate: 1,
      lines: [{ id: 'l1', description: 'Matériel projet', quantity: 1, unitPriceCents: 15_000_00, discountPercent: 0, taxRateId: 'exo', accountId: '6140', projectId: proj.id, subtotalCents: 15_000_00, taxCents: 0, totalCents: 15_000_00 }],
      subtotalCents: 15_000_00,
      taxTotalCents: 0,
      withholdingCents: 0,
      totalCents: 15_000_00,
      paidCents: 15_000_00,
      status: 'payée',
      createdAt: '2026-11-12',
    },
  ];
  const times: SaisieTemps[] = [
    { id: 'te1', projectId: proj.id, employeeId: emp.id, date: '2026-11-11', hours: 10, hourlyRateCents: 3_000_00, description: 'Atelier', isBillable: true, isBilled: false },
  ];
  const claims: NoteFraisEmploye[] = [
    { id: 'cl_jc', number: 'NDF-JC', employeeId: emp.id, employeeName: 'Luc Dorsainvil', date: '2026-11-13', categoryAccountId: '6150', taxRateId: 'exo', projectId: proj.id, description: 'Transport', subtotalCents: 5_000_00, taxCents: 0, totalCents: 5_000_00, status: 'approuvée' },
  ];
  const res = calculerRentabiliteProjet(proj, sales, purchases, times, [emp], claims);
  assert.equal(res.billedRevenueCents, 100_000_00);
  assert.equal(res.directPurchaseCostCents, 20_000_00);
  assert.equal(res.unbilledBillableValueCents, 30_000_00);
  assert.ok(res.laborCostCents > 0);
  assert.equal(res.actualMarginCents, res.billedRevenueCents - res.totalActualCostCents);
});

test('76. Suivi annuel des prestataires indépendants (isContractor) calcule facturé, retenues et payé', () => {
  const vendors: Fournisseur[] = [
    { id: 'v_c1', code: 'FRS-C1', name: 'Cabinet Juridique', email: 'c@x.ht', phone: '0', address: '', city: 'Port-au-Prince', currency: 'HTG', paymentTermsDays: 30, defaultExpenseAccountId: '6140', defaultTaxId: 'exo', subjectToWithholding: true, nif: '009-111', isContractor: true, isActive: true, createdAt: '2026-10-01' },
    { id: 'v_n1', code: 'FRS-N1', name: 'Grossiste Papier', email: 'g@x.ht', phone: '0', address: '', city: 'Port-au-Prince', currency: 'HTG', paymentTermsDays: 30, defaultExpenseAccountId: '6140', defaultTaxId: 'exo', subjectToWithholding: false, isContractor: false, isActive: true, createdAt: '2026-10-01' },
  ];
  const bills: DocumentAchat[] = [
    { id: 'b1', type: 'facture_fournisseur', number: 'FFR-C1', vendorId: 'v_c1', date: '2026-11-05', dueDate: '2026-12-05', currency: 'HTG', exchangeRate: 1, lines: [], subtotalCents: 50_000_00, taxTotalCents: 0, withholdingCents: 1_000_00, totalCents: 50_000_00, paidCents: 49_000_00, status: 'payée', createdAt: '2026-11-05' },
  ];
  const pays: PaiementFournisseur[] = [
    { id: 'vp_c1', number: 'PFR-C1', vendorId: 'v_c1', date: '2026-11-10', bankAccountId: bankHtg.id, method: 'virement', currency: 'HTG', exchangeRate: 1, amountCents: 49_000_00, allocations: [], reference: 'V1', createdAt: '2026-11-10' },
  ];
  const sum = calculerSynthesePrestataires(vendors, bills, pays);
  assert.equal(sum.length, 1);
  assert.equal(sum[0].totalBilledBaseCents, 50_000_00);
  assert.equal(sum[0].totalWithholdingBaseCents, 1_000_00);
  assert.equal(sum[0].paidBaseCents, 49_000_00);
});

test('77. Moteur d’automatisation (Workflows) détecte factures en retard, stocks bas et occurrences dues', () => {
  const demo = construireEntrepriseDemoPrincipale();
  const extraRules: RegleAutomatisation[] = [
    { id: 'wr_t1', name: 'Factures > 1j retard', trigger: 'facture_retard_jours', thresholdValue: 1, actionLabel: 'Relance', isActive: true },
    { id: 'wr_t2', name: 'Stock bas', trigger: 'stock_sous_seuil', thresholdValue: 0, actionLabel: 'PO', isActive: true },
  ];
  const res = evaluerReglesAutomatisation({ ...demo, workflowRules: extraRules }, '2026-12-31');
  assert.ok(res.length >= 1);
});

test('78. Avancement des dates récurrentes (hebdomadaire, mensuel, trimestriel, annuel)', () => {
  assert.equal(avancerDateRecurrente('2026-11-01', 'hebdomadaire'), '2026-11-08');
  assert.equal(avancerDateRecurrente('2026-11-15', 'mensuel'), '2026-12-15');
  assert.equal(avancerDateRecurrente('2026-11-01', 'trimestriel'), '2027-02-01');
  assert.equal(avancerDateRecurrente('2026-11-01', 'annuel'), '2027-11-01');
});

test('79. Balance et Compte de résultat filtrés par succursale (locationId)', () => {
  const eLoc1 = construireEcritureValidee({
    entryNumber: 'VE-L1',
    date: '2026-11-10',
    journal: 'VE',
    reference: 'L1',
    memo: 'Vente Delmas',
    lines: [
      { id: '1', accountId: 'acc_1200', accountCode: '1200', accountName: 'Clients', description: 'D', debitCents: 25_000_00, creditCents: 0, currency: 'HTG', locationId: 'loc_1' },
      { id: '2', accountId: 'acc_4100', accountCode: '4100', accountName: 'Ventes', description: 'C', debitCents: 0, creditCents: 25_000_00, currency: 'HTG', locationId: 'loc_1' },
    ],
    sourceType: 'facture_vente',
    createdBy: 'Test',
    periods: basePeriods,
  });
  const eLoc2 = construireEcritureValidee({
    entryNumber: 'VE-L2',
    date: '2026-11-11',
    journal: 'VE',
    reference: 'L2',
    memo: 'Vente Pétion-Ville',
    lines: [
      { id: '3', accountId: 'acc_1200', accountCode: '1200', accountName: 'Clients', description: 'D', debitCents: 15_000_00, creditCents: 0, currency: 'HTG', locationId: 'loc_2' },
      { id: '4', accountId: 'acc_4100', accountCode: '4100', accountName: 'Ventes', description: 'C', debitCents: 0, creditCents: 15_000_00, currency: 'HTG', locationId: 'loc_2' },
    ],
    sourceType: 'facture_vente',
    createdBy: 'Test',
    periods: basePeriods,
  });
  const pnlL1 = calculerCompteResultat(baseAccounts, [eLoc1, eLoc2], '2026-11-01', '2026-11-30', { locationId: 'loc_1' });
  assert.equal(pnlL1.totalRevenueCents, 25_000_00);
  const tbL2 = calculerBalanceGenerale(baseAccounts, [eLoc1, eLoc2], { locationId: 'loc_2' });
  assert.equal(tbL2.totalDebitCents, 15_000_00);
});

test('80. Migration automatique v2 -> v3 ajoute les comptes 2180/4280/4860/4870/6185/7180 et initialise les modules avancés', () => {
  const demo = construireEntrepriseDemoPrincipale();
  const v2Company: DossierEntreprise = {
    ...demo,
    accounts: demo.accounts.filter((a) => !['2180', '4280', '4860', '4870'].includes(a.code)),
  };
  const v2Snap: InstantaneEspace = {
    version: 2,
    schemaVersion: 2,
    activeCompanyId: v2Company.settings.id,
    darkMode: false,
    companies: { [v2Company.settings.id]: v2Company },
  };
  const res = migrerInstantaneEspace(v2Snap);
  assert.equal(res.migratedFrom, 2);
  assert.equal(res.snapshot.schemaVersion, 3);
  const migratedComp = res.snapshot.companies[v2Company.settings.id];
  assert.ok(migratedComp.accounts.some((a) => a.code === '2180'));
  assert.ok(migratedComp.accounts.some((a) => a.code === '4280'));
  assert.ok(migratedComp.accounts.some((a) => a.code === '4860'));
  assert.ok(migratedComp.accounts.some((a) => a.code === '4870'));
  assert.equal(verifierReconciliationCroisee(migratedComp).allPassed, true);
});

test('81. Réconciliation croisée 100 % sur tous les modèles sectoriels (commerce, ong, ecole, restaurant)', () => {
  for (const sector of ['commerce', 'ong', 'ecole', 'restaurant'] as const) {
    const comp = creerEntrepriseDepuisModele({
      id: `comp_sec_${sector}`,
      name: `Entreprise ${sector}`,
      sector,
      city: 'Port-au-Prince',
      primaryCurrency: 'HTG',
      nif: '001-000-000-1',
    });
    const rep = verifierReconciliationCroisee(comp);
    assert.equal(rep.allPassed, true, `Échec réconciliation secteur ${sector}`);
  }
});

// ============================================================================
// EXÉCUTEUR DE SUITE
// ============================================================================
function main() {
  let passed = 0;
  for (const tc of tests) {
    try {
      tc.fn();
      passed += 1;
    } catch (err) {
      console.error(`ÉCHEC [${tc.name}]:`, err);
      process.exitCode = 1;
      return;
    }
  }
  console.log(
    `Tous les tests du moteur comptable ClairLivre ont réussi : ${passed}/${tests.length} tests exécutés (dont test de propriété sur 1 000 opérations aléatoires).`
  );
}

main();
