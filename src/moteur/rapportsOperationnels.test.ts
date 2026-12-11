// ============================================================================
// TESTS UNITAIRES — RAPPORTS OPÉRATIONNELS (VENTES & ACHATS)
// Exécution : npx tsx src/moteur/rapportsOperationnels.test.ts
// ============================================================================

import assert from 'node:assert/strict';
import { calculerRapportsOperationnels } from './rapportsOperationnels';
import type {
  Client,
  CompteComptable,
  DocumentAchat,
  DocumentVente,
  Fournisseur,
  Produit,
} from '../types/comptabilite';

const produits: Produit[] = [
  {
    id: 'p_cafe',
    sku: 'CAF-500',
    name: 'Café Arabica 500g',
    description: '',
    type: 'produit',
    category: 'Boissons',
    unit: 'sac',
    salePriceCents: 1500,
    purchaseCostCents: 900,
    taxRateId: 't1',
    salesAccountId: 'acc_4100',
    cogsAccountId: 'acc_5100',
    inventoryAccountId: 'acc_1300',
    trackInventory: true,
    stockQty: 20,
    reorderPoint: 5,
    isActive: true,
  },
  {
    id: 'p_miel',
    sku: 'MIE-250',
    name: 'Miel artisanal',
    description: '',
    type: 'produit',
    category: 'Épicerie',
    unit: 'pot',
    salePriceCents: 1200,
    purchaseCostCents: 700,
    taxRateId: 't1',
    salesAccountId: 'acc_4100',
    cogsAccountId: 'acc_5100',
    inventoryAccountId: 'acc_1300',
    trackInventory: true,
    stockQty: 15,
    reorderPoint: 3,
    isActive: true,
  },
];

const clients: Client[] = [
  {
    id: 'c1',
    code: 'CLI-001',
    name: 'Maison Kreyòl',
    email: '',
    phone: '',
    address: '',
    city: 'Port-au-Prince',
    currency: 'USD',
    paymentTermsDays: 30,
    defaultTaxId: '',
    category: 'commerce',
    isActive: true,
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'c2',
    code: 'CLI-002',
    name: 'Comptoir Public',
    email: '',
    phone: '',
    address: '',
    city: 'Pétion-Ville',
    currency: 'USD',
    paymentTermsDays: 0,
    defaultTaxId: '',
    category: 'particulier',
    isActive: true,
    createdAt: '2026-01-01T00:00:00Z',
  },
];

const fournisseurs: Fournisseur[] = [
  {
    id: 'v1',
    code: 'FRN-001',
    name: 'Torréfaction Nord',
    email: '',
    phone: '',
    address: '',
    city: 'Cap-Haïtien',
    paymentTermsDays: 30,
    currency: 'USD',
    defaultExpenseAccountId: 'acc_5100',
    defaultTaxId: '',
    subjectToWithholding: false,
    isActive: true,
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'v2',
    code: 'FRN-002',
    name: 'EDH Énergie',
    email: '',
    phone: '',
    address: '',
    city: 'Port-au-Prince',
    paymentTermsDays: 15,
    currency: 'USD',
    defaultExpenseAccountId: 'acc_6140',
    defaultTaxId: '',
    subjectToWithholding: false,
    isActive: true,
    createdAt: '2026-01-01T00:00:00Z',
  },
];

const comptes: CompteComptable[] = [
  {
    id: 'acc_6140',
    code: '6140',
    name: 'Électricité & Services publics',
    nature: 'charges',
    type: 'charges_exploitation',
    normalBalance: 'debit',
    currency: 'USD',
    isSystem: false,
    isActive: true,
  },
];

const docsVente: DocumentVente[] = [
  {
    id: 'inv1',
    type: 'facture',
    number: 'FAC-001',
    customerId: 'c1',
    date: '2026-12-01',
    dueDate: '2026-12-31',
    currency: 'USD',
    exchangeRate: 1,
    locationId: 'loc_1',
    lines: [
      {
        id: 'l1',
        productId: 'p_cafe',
        description: 'Café Arabica 500g',
        quantity: 10,
        unitPriceCents: 1500,
        discountPercent: 0,
        taxRateId: 't1',
        accountId: 'acc_4100',
        subtotalCents: 15000,
        taxCents: 1500,
        totalCents: 16500,
      },
      {
        id: 'l2',
        productId: 'p_miel',
        description: 'Miel artisanal',
        quantity: 5,
        unitPriceCents: 1200,
        discountPercent: 0,
        taxRateId: 't1',
        accountId: 'acc_4100',
        subtotalCents: 6000,
        taxCents: 600,
        totalCents: 6600,
      },
    ],
    shippingCents: 0,
    depositAppliedCents: 0,
    subtotalCents: 21000,
    discountTotalCents: 0,
    taxTotalCents: 2100,
    withholdingCents: 0,
    totalCents: 23100,
    paidCents: 23100,
    status: 'payée',
    templateStyle: 'moderne',
    shareToken: 's1',
    createdAt: '2026-12-01T10:00:00Z',
  },
  {
    id: 'pos1',
    type: 'recu_vente',
    number: 'POS-001',
    customerId: 'c2',
    date: '2026-12-05',
    dueDate: '2026-12-05',
    currency: 'EUR',
    exchangeRate: 1.1, // Conversion multi-devise -> 1.1 USD
    locationId: 'loc_2',
    lines: [
      {
        id: 'l3',
        productId: 'p_cafe',
        description: 'Café Arabica 500g',
        quantity: 2,
        unitPriceCents: 1000,
        discountPercent: 0,
        taxRateId: '',
        accountId: 'acc_4100',
        subtotalCents: 2000,
        taxCents: 0,
        totalCents: 2000,
      },
    ],
    shippingCents: 0,
    depositAppliedCents: 0,
    subtotalCents: 2000,
    discountTotalCents: 0,
    taxTotalCents: 0,
    withholdingCents: 0,
    totalCents: 2000,
    paidCents: 2000,
    status: 'payée',
    templateStyle: 'moderne',
    shareToken: 's2',
    createdAt: '2026-12-05T14:00:00Z',
  },
  {
    id: 'nc1',
    type: 'note_credit',
    number: 'NCR-001',
    customerId: 'c1',
    date: '2026-12-06',
    dueDate: '2026-12-06',
    currency: 'USD',
    exchangeRate: 1,
    locationId: 'loc_1',
    lines: [
      {
        id: 'l4',
        productId: 'p_miel',
        description: 'Miel artisanal',
        quantity: 1,
        unitPriceCents: 1200,
        discountPercent: 0,
        taxRateId: 't1',
        accountId: 'acc_4100',
        subtotalCents: 1200,
        taxCents: 120,
        totalCents: 1320,
      },
    ],
    shippingCents: 0,
    depositAppliedCents: 0,
    subtotalCents: 1200,
    discountTotalCents: 0,
    taxTotalCents: 120,
    withholdingCents: 0,
    totalCents: 1320,
    paidCents: 0,
    status: 'envoyée',
    templateStyle: 'moderne',
    shareToken: 's3',
    createdAt: '2026-12-06T09:00:00Z',
  },
  {
    // Doit être exclu (devis + annulée + brouillon)
    id: 'dev1',
    type: 'devis',
    number: 'DEV-001',
    customerId: 'c1',
    date: '2026-12-06',
    dueDate: '2026-12-20',
    currency: 'USD',
    exchangeRate: 1,
    lines: [
      {
        id: 'l5',
        productId: 'p_cafe',
        description: 'Café Arabica 500g',
        quantity: 50,
        unitPriceCents: 1500,
        discountPercent: 0,
        taxRateId: '',
        accountId: 'acc_4100',
        subtotalCents: 75000,
        taxCents: 0,
        totalCents: 75000,
      },
    ],
    shippingCents: 0,
    depositAppliedCents: 0,
    subtotalCents: 75000,
    discountTotalCents: 0,
    taxTotalCents: 0,
    withholdingCents: 0,
    totalCents: 75000,
    paidCents: 0,
    status: 'envoyée',
    templateStyle: 'moderne',
    shareToken: 's4',
    createdAt: '2026-12-06T09:00:00Z',
  },
  {
    id: 'inv_ann',
    type: 'facture',
    number: 'FAC-ANN',
    customerId: 'c1',
    date: '2026-12-06',
    dueDate: '2026-12-20',
    currency: 'USD',
    exchangeRate: 1,
    lines: [
      {
        id: 'l6',
        productId: 'p_cafe',
        description: 'Café',
        quantity: 5,
        unitPriceCents: 1500,
        discountPercent: 0,
        taxRateId: '',
        accountId: 'acc_4100',
        subtotalCents: 7500,
        taxCents: 0,
        totalCents: 7500,
      },
    ],
    shippingCents: 0,
    depositAppliedCents: 0,
    subtotalCents: 7500,
    discountTotalCents: 0,
    taxTotalCents: 0,
    withholdingCents: 0,
    totalCents: 7500,
    paidCents: 0,
    status: 'annulée',
    templateStyle: 'moderne',
    shareToken: 's5',
    createdAt: '2026-12-06T09:00:00Z',
  },
];

const docsAchat: DocumentAchat[] = [
  {
    id: 'bill1',
    type: 'facture_fournisseur',
    number: 'FFR-001',
    vendorId: 'v1',
    date: '2026-12-02',
    dueDate: '2026-12-20',
    currency: 'USD',
    exchangeRate: 1,
    locationId: 'loc_1',
    lines: [
      {
        id: 'pl1',
        productId: 'p_cafe',
        description: 'Café Arabica 500g',
        quantity: 20,
        unitPriceCents: 900,
        discountPercent: 0,
        taxRateId: '',
        accountId: 'acc_5100',
        subtotalCents: 18000,
        taxCents: 1800,
        totalCents: 19800,
      },
    ],
    subtotalCents: 18000,
    taxTotalCents: 1800,
    withholdingCents: 0,
    totalCents: 19800,
    paidCents: 19800,
    status: 'payée',
    createdAt: '2026-12-02T10:00:00Z',
  },
  {
    id: 'dep1',
    type: 'depense',
    number: 'DEP-001',
    vendorId: 'v2',
    date: '2026-12-04',
    dueDate: '2026-12-04',
    currency: 'USD',
    exchangeRate: 1,
    locationId: 'loc_1',
    lines: [
      {
        id: 'pl2',
        description: 'Facture courant décembre',
        quantity: 1,
        unitPriceCents: 4500,
        discountPercent: 0,
        taxRateId: '',
        accountId: 'acc_6140',
        subtotalCents: 4500,
        taxCents: 0,
        totalCents: 4500,
      },
    ],
    subtotalCents: 4500,
    taxTotalCents: 0,
    withholdingCents: 0,
    totalCents: 4500,
    paidCents: 4500,
    status: 'payée',
    createdAt: '2026-12-04T12:00:00Z',
  },
  {
    id: 'avf1',
    type: 'avoir_fournisseur',
    number: 'AVF-001',
    vendorId: 'v1',
    date: '2026-12-07',
    dueDate: '2026-12-07',
    currency: 'USD',
    exchangeRate: 1,
    locationId: 'loc_1',
    lines: [
      {
        id: 'pl3',
        productId: 'p_cafe',
        description: 'Café Arabica 500g',
        quantity: 2,
        unitPriceCents: 900,
        discountPercent: 0,
        taxRateId: '',
        accountId: 'acc_5100',
        subtotalCents: 1800,
        taxCents: 180,
        totalCents: 1980,
      },
    ],
    subtotalCents: 1800,
    taxTotalCents: 180,
    withholdingCents: 0,
    totalCents: 1980,
    paidCents: 0,
    status: 'approuvée',
    createdAt: '2026-12-07T12:00:00Z',
  },
];

// Test 1 : Agrégation complète ventes + achats avec multi-devises, POS et avoirs déduits
{
  const res = calculerRapportsOperationnels({
    salesDocuments: docsVente,
    purchaseDocuments: docsAchat,
    products: produits,
    customers: clients,
    vendors: fournisseurs,
    accounts: comptes,
    options: { startDate: '2026-12-01', endDate: '2026-12-31', includePos: true },
  });

  // Ventes : 15000 + 2200 (café EUR*1.1) + 6000 - 1200 (avoir miel) = 22000 HT
  assert.equal(res.sales.summary.documentCount, 3);
  assert.equal(res.sales.summary.invoiceCount, 1);
  assert.equal(res.sales.summary.posCount, 1);
  assert.equal(res.sales.summary.creditNoteCount, 1);
  assert.equal(res.sales.summary.subtotalCents, 22000);
  assert.equal(res.sales.summary.taxCents, 1980); // 1500 + 600 - 120
  assert.equal(res.sales.summary.totalCents, 23980);

  // Par article ventes
  assert.equal(res.sales.byItem.length, 2);
  assert.equal(res.sales.byItem[0].productId, 'p_cafe');
  assert.equal(res.sales.byItem[0].quantity, 12); // 10 + 2
  assert.equal(res.sales.byItem[0].subtotalCents, 17200); // 15000 + 2200
  assert.equal(res.sales.byItem[1].productId, 'p_miel');
  assert.equal(res.sales.byItem[1].quantity, 4); // 5 - 1
  assert.equal(res.sales.byItem[1].subtotalCents, 4800); // 6000 - 1200

  // Par catégorie ventes
  assert.equal(res.sales.byCategory.length, 2);
  assert.equal(res.sales.byCategory[0].category, 'Boissons');
  assert.equal(res.sales.byCategory[0].subtotalCents, 17200);
  assert.equal(res.sales.byCategory[1].category, 'Épicerie');
  assert.equal(res.sales.byCategory[1].subtotalCents, 4800);

  // Par client ventes
  assert.equal(res.sales.byParty.length, 2);
  assert.equal(res.sales.byParty[0].name, 'Maison Kreyòl');
  assert.equal(res.sales.byParty[0].subtotalCents, 19800); // 21000 - 1200
  assert.equal(res.sales.byParty[1].name, 'Comptoir Public');
  assert.equal(res.sales.byParty[1].subtotalCents, 2200);

  // Achats : 18000 (café) + 4500 (EDH) - 1800 (avoir café) = 20700 HT
  assert.equal(res.purchases.summary.documentCount, 3);
  assert.equal(res.purchases.summary.subtotalCents, 20700);
  assert.equal(res.purchases.byItem[0].name, 'Café Arabica 500g');
  assert.equal(res.purchases.byItem[0].quantity, 18); // 20 - 2
  assert.equal(res.purchases.byItem[0].subtotalCents, 16200);
  assert.equal(res.purchases.byCategory[1].category, 'Électricité & Services publics');
  assert.equal(res.purchases.byCategory[1].subtotalCents, 4500);
  assert.equal(res.purchases.byParty[0].name, 'Torréfaction Nord');
  assert.equal(res.purchases.byParty[0].subtotalCents, 16200);
}

// Test 2 : Exclusion POS & filtre succursale
{
  const sansPos = calculerRapportsOperationnels({
    salesDocuments: docsVente,
    purchaseDocuments: docsAchat,
    products: produits,
    customers: clients,
    vendors: fournisseurs,
    accounts: comptes,
    options: { includePos: false, locationId: 'loc_1' },
  });
  assert.equal(sansPos.sales.summary.posCount, 0);
  assert.equal(sansPos.sales.summary.subtotalCents, 19800);
  assert.equal(sansPos.sales.byParty.length, 1);
  assert.equal(sansPos.sales.byParty[0].partyId, 'c1');
}

console.log('Tests rapports opérationnels OK (2/2 suites passées)');
