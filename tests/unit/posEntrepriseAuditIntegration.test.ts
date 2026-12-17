import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  MODES_PAIEMENT_POS_DEFAUT,
  PREFERENCES_NOTIFICATIONS_DEFAUT,
  calculerPrixGroupeAvecPourcentage,
  calculerValorisationStocksEtFefo,
  normaliserModesPaiementPOS,
  normaliserPreferencesNotifications,
  peutReconcilierSessionZ,
} from '../../src/utilitaires/posEnterprise';
import type { LotStock, Produit, SessionCaissePOS } from '../../src/types/comptabilite';

describe('Intégration POS-ENTERPRISE (Audit global) — Modes de paiement, Z, Catalogue, Préférences & Stocks/FEFO', () => {
  it('normalise les modes de paiement POS et garde Espèces toujours activé', () => {
    const defaut = normaliserModesPaiementPOS(undefined);
    assert.equal(defaut.length, MODES_PAIEMENT_POS_DEFAUT.length);
    assert.equal(defaut.find((m) => m.method === 'especes')?.isEnabled, true);
    assert.equal(defaut.find((m) => m.method === 'virement')?.requiresReference, true);

    const custom = normaliserModesPaiementPOS([
      {
        method: 'especes',
        label: 'Cash Caisse',
        isEnabled: false,
        requiresReference: false,
        feePercent: 0,
      },
      {
        method: 'carte',
        label: 'Carte TPE',
        isEnabled: false,
        requiresReference: true,
        feePercent: 2.5,
      },
      {
        method: 'credit_client',
        label: 'Compte client',
        isEnabled: true,
        requiresReference: true,
        feePercent: 0,
      },
    ]);

    // Espèces ne peut jamais être désactivé
    assert.equal(custom.find((m) => m.method === 'especes')?.isEnabled, true);
    assert.equal(custom.find((m) => m.method === 'especes')?.label, 'Cash Caisse');
    assert.equal(custom.find((m) => m.method === 'carte')?.isEnabled, false);
    assert.equal(custom.find((m) => m.method === 'carte')?.requiresReference, true);
    assert.equal(custom.find((m) => m.method === 'carte')?.feePercent, 2.5);
    assert.equal(custom.find((m) => m.method === 'credit_client')?.requiresReference, true);
  });

  it('normalise les préférences de notifications opérationnelles avec valeurs par défaut actives', () => {
    assert.deepEqual(normaliserPreferencesNotifications(undefined), PREFERENCES_NOTIFICATIONS_DEFAUT);
    assert.deepEqual(
      normaliserPreferencesNotifications({ stockAlerts: false, bankAlerts: false }),
      {
        stockAlerts: false,
        cashDiscrepancyAlerts: true,
        purchasingAlerts: true,
        overdueAlerts: true,
        bankAlerts: false,
        hrTaxAlerts: true,
      }
    );
  });

  it('calcule correctement l’ajustement groupé de prix en pourcentage avec bornes sûres', () => {
    assert.equal(calculerPrixGroupeAvecPourcentage(10_000, 10), 11_000);
    assert.equal(calculerPrixGroupeAvecPourcentage(10_000, -15), 8_500);
    assert.equal(calculerPrixGroupeAvecPourcentage(1_000, -95), 100); // plafonné à -90 %
    assert.equal(calculerPrixGroupeAvecPourcentage(1_000, Number.NaN), 1_000);
  });

  it('applique la gouvernance RBAC sur la réconciliation superviseur des clôtures Z', () => {
    const fermeeNonReconciliee: Pick<SessionCaissePOS, 'status' | 'reconciledAt'> = {
      status: 'fermee',
      reconciledAt: null,
    };
    const ouverte: Pick<SessionCaissePOS, 'status' | 'reconciledAt'> = {
      status: 'ouverte',
      reconciledAt: null,
    };
    const dejaReconciliee: Pick<SessionCaissePOS, 'status' | 'reconciledAt'> = {
      status: 'fermee',
      reconciledAt: '2026-12-15T18:10:00Z',
    };

    assert.equal(peutReconcilierSessionZ(fermeeNonReconciliee, 'Caissier', false), false);
    assert.equal(peutReconcilierSessionZ(fermeeNonReconciliee, 'Lecture seule', false), false);
    assert.equal(peutReconcilierSessionZ(fermeeNonReconciliee, 'Gestionnaire de ventes', false), true);
    assert.equal(peutReconcilierSessionZ(fermeeNonReconciliee, 'Comptable', false), true);
    assert.equal(peutReconcilierSessionZ(fermeeNonReconciliee, 'Administrateur', false), true);
    assert.equal(peutReconcilierSessionZ(fermeeNonReconciliee, 'Caissier', true), true);
    assert.equal(peutReconcilierSessionZ(ouverte, 'Administrateur', false), false);
    assert.equal(peutReconcilierSessionZ(dejaReconciliee, 'Administrateur', false), false);
  });

  it('calcule la valorisation CMUP des stocks, ruptures, réserves et alertes FEFO d’expiration', () => {
    const produits: Produit[] = [
      {
        id: 'p_ok',
        sku: 'CAF-01',
        name: 'Café Arabica 1kg',
        description: '',
        type: 'produit',
        category: 'Boissons',
        brand: 'Kiskeya',
        salePriceCents: 2_500,
        purchaseCostCents: 1_200,
        taxRateId: 't0',
        salesAccountId: 'acc_7010',
        cogsAccountId: 'acc_5010',
        inventoryAccountId: 'acc_3110',
        trackInventory: true,
        stockQty: 20,
        reservedQty: 4,
        reorderPoint: 5,
        unit: 'Sac',
        isActive: true,
      },
      {
        id: 'p_bas',
        sku: 'HUI-01',
        name: 'Huile Olive 1L',
        description: '',
        type: 'produit',
        category: 'Épicerie',
        brand: 'Kiskeya',
        salePriceCents: 1_800,
        purchaseCostCents: 1_000,
        taxRateId: 't0',
        salesAccountId: 'acc_7010',
        cogsAccountId: 'acc_5010',
        inventoryAccountId: 'acc_3110',
        trackInventory: true,
        stockQty: 3,
        reservedQty: 0,
        reorderPoint: 5,
        unit: 'Btl',
        isActive: true,
      },
      {
        id: 'p_rupt',
        sku: 'SUCR-01',
        name: 'Sucre Brun 500g',
        description: '',
        type: 'produit',
        category: 'Épicerie',
        brand: '',
        salePriceCents: 500,
        purchaseCostCents: 300,
        taxRateId: 't0',
        salesAccountId: 'acc_7010',
        cogsAccountId: 'acc_5010',
        inventoryAccountId: 'acc_3110',
        trackInventory: true,
        stockQty: 2,
        reservedQty: 2, // disponible = 0 => rupture
        reorderPoint: 4,
        unit: 'Paquet',
        isActive: true,
      },
      {
        id: 'p_inactif',
        sku: 'OLD-01',
        name: 'Ancien produit archivé',
        description: '',
        type: 'produit',
        category: 'Archive',
        salePriceCents: 999,
        purchaseCostCents: 500,
        taxRateId: 't0',
        salesAccountId: 'acc_7010',
        cogsAccountId: 'acc_5010',
        inventoryAccountId: 'acc_3110',
        trackInventory: true,
        stockQty: 50,
        reorderPoint: 0,
        unit: 'Pièce',
        isActive: false,
      },
      {
        id: 'p_srv',
        sku: 'SRV-01',
        name: 'Livraison express',
        description: '',
        type: 'service',
        category: 'Services',
        salePriceCents: 1_000,
        purchaseCostCents: 0,
        taxRateId: 't0',
        salesAccountId: 'acc_7060',
        cogsAccountId: 'acc_5010',
        inventoryAccountId: 'acc_3110',
        trackInventory: false,
        stockQty: 0,
        reorderPoint: 0,
        unit: 'Forfait',
        isActive: true,
      },
    ];

    const lots: LotStock[] = [
      {
        id: 'lot_exp',
        productId: 'p_ok',
        batchNumber: 'LOT-EXP',
        qty: 2,
        unitCostCents: 1_200,
        expiryDate: '2026-12-10',
        createdAt: '2026-10-01T00:00:00Z',
      },
      {
        id: 'lot_soon',
        productId: 'p_bas',
        batchNumber: 'LOT-SOON',
        qty: 3,
        unitCostCents: 1_000,
        expiryDate: '2026-12-30',
        createdAt: '2026-11-01T00:00:00Z',
      },
      {
        id: 'lot_far',
        productId: 'p_ok',
        batchNumber: 'LOT-FAR',
        qty: 10,
        unitCostCents: 1_200,
        expiryDate: '2027-06-01',
        createdAt: '2026-12-01T00:00:00Z',
      },
    ];

    const val = calculerValorisationStocksEtFefo({
      products: produits,
      stockBatches: lots,
      asOfDateIso: '2026-12-15',
      uncategorizedLabel: 'Non catégorisé',
      noBrandLabel: 'Sans marque',
    });

    // Uniquement 3 articles actifs stockables (ni service, ni inactif)
    assert.equal(val.totalTrackedCount, 3);
    assert.equal(val.totalStockUnits, 25);
    assert.equal(val.totalReservedUnits, 6);
    assert.equal(val.totalAvailableUnits, 19);
    // CMUP = 20*1200 + 3*1000 + 2*300 = 24000 + 3000 + 600 = 27600
    assert.equal(val.totalCostValueCents, 27_600);
    // Vente = 20*2500 + 3*1800 + 2*500 = 50000 + 5400 + 1000 = 56400
    assert.equal(val.totalRetailValueCents, 56_400);
    assert.equal(val.lowStockCount, 1);
    assert.equal(val.outOfStockCount, 1);
    assert.equal(val.expiredLotsCount, 1);
    assert.equal(val.expiringSoonLotsCount, 1);
    assert.equal(val.expiringLots.length, 3);
    assert.equal(val.expiringLots[0].batchNumber, 'LOT-EXP');
    assert.equal(val.expiringLots[0].severity, 'expire');
    assert.equal(val.expiringLots[1].batchNumber, 'LOT-SOON');
    assert.equal(val.expiringLots[1].severity, 'bientot');
    assert.equal(val.byCategory[0].category, 'Boissons');
    assert.equal(val.byBrand[0].brand, 'Kiskeya');
    assert.equal(val.byBrand[1].brand, 'Sans marque');
  });
});
