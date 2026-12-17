import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  codesBarresEquivalents,
  listerCodesBarresProduit,
  produitPossedeCodeBarre,
  resoudreVarianteParCodeBarre,
} from '../../src/utilitaires/codesBarres';
import {
  calculerDeductionsStockHorsLigne,
  calculerDeductionsStockVariantesHorsLigne,
  calculerNombreArticlesTicket,
  calculerNumeroCommandeTicket,
  genererHtmlTicketThermique,
  type LibellesTicketThermique,
  type VentePosEnAttente,
} from '../../src/services/servicePosHorsLigne';
import type { Produit } from '../../src/types/comptabilite';

function construireProduitAvecVariantes(): Produit {
  return {
    id: 'prod_tshirt',
    sku: 'TSHIRT-01',
    barcode: '2000000000109',
    barcodeType: 'EAN13',
    barcodeSource: 'GENERE',
    name: 'T-Shirt Coton',
    description: 'T-Shirt coton bio',
    type: 'produit',
    category: 'Textile',
    unit: 'Pièce',
    salePriceCents: 10_000,
    purchaseCostCents: 5_000,
    taxRateId: '',
    salesAccountId: 'acc_4100',
    cogsAccountId: 'acc_5100',
    inventoryAccountId: 'acc_1300',
    trackInventory: true,
    stockQty: 15,
    reorderPoint: 3,
    isActive: true,
    variants: [
      {
        id: 'var_m',
        label: 'Taille M / Rouge',
        sku: 'TSHIRT-M-R',
        barcode: '4006381333931',
        barcodeType: 'EAN13',
        salePriceCents: 12_000,
        purchaseCostCents: 6_000,
        stockQty: 8,
        isActive: true,
      },
      {
        id: 'var_l',
        label: 'Taille L / Bleu',
        sku: 'TSHIRT-L-B',
        barcode: '036000291452', // UPC-A équivalent EAN-13 0036000291452
        barcodeType: 'UPC_A',
        salePriceCents: 13_000,
        purchaseCostCents: 6_500,
        stockQty: 7,
        isActive: true,
      },
    ],
  };
}

describe('Variantes de produits & résolution code-barres POS', () => {
  it('liste les codes-barres du produit et de toutes ses variantes', () => {
    const produit = construireProduitAvecVariantes();
    const codes = listerCodesBarresProduit(produit);
    assert.deepEqual(codes.sort(), ['036000291452', '2000000000109', '4006381333931']);
    assert.equal(produitPossedeCodeBarre(produit, '4006381333931'), true);
    assert.equal(produitPossedeCodeBarre(produit, '0036000291452'), true);
  });

  it('résout exactement la variante scannée (y compris équivalence UPC-A <-> EAN-13)', () => {
    const produit = construireProduitAvecVariantes();
    const v1 = resoudreVarianteParCodeBarre(produit, '4006381333931');
    assert.equal(v1?.id, 'var_m');
    assert.equal(v1?.salePriceCents, 12_000);

    const v2 = resoudreVarianteParCodeBarre(produit, '0036000291452');
    assert.equal(v2?.id, 'var_l');
    assert.equal(codesBarresEquivalents('036000291452', '0036000291452'), true);

    assert.equal(resoudreVarianteParCodeBarre(produit, '2000000000109'), null);
  });

  it('calcule séparément les déductions de stock hors-ligne par produit et par variante', () => {
    const file: VentePosEnAttente[] = [
      {
        posTxId: 'pos_1',
        companyId: 'ent_1',
        localReceiptNumber: 'POS-OFF-1',
        createdAt: '2026-11-15T10:00:00.000Z',
        retryCount: 0,
        payload: {
          posTxId: 'pos_1',
          occurredAt: '2026-11-15T10:00:00.000Z',
          date: '2026-11-15',
          customerName: 'Client comptoir',
          paymentMethod: 'especes',
          paymentChannelLabel: 'Espèces',
          cartDiscountPercent: 0,
          amountTenderedCents: 24_000,
          lines: [
            {
              productId: 'prod_tshirt',
              variantId: 'var_m',
              variantLabel: 'Taille M / Rouge',
              description: 'T-Shirt Coton — Taille M / Rouge',
              quantity: 2,
              unitPriceCents: 12_000,
              discountPercent: 0,
              subtotalCents: 24_000,
              taxCents: 0,
              totalCents: 24_000,
            },
            {
              productId: 'prod_tshirt',
              variantId: 'var_l',
              variantLabel: 'Taille L / Bleu',
              description: 'T-Shirt Coton — Taille L / Bleu',
              quantity: 1,
              unitPriceCents: 13_000,
              discountPercent: 0,
              subtotalCents: 13_000,
              taxCents: 0,
              totalCents: 13_000,
            },
          ],
        },
        ticket: {
          posTxId: 'pos_1',
          receiptNumber: 'POS-OFF-1',
          occurredAt: '2026-11-15T10:00:00.000Z',
          date: '2026-11-15',
          companyName: 'Boutique QA',
          cashierName: 'Caissier',
          customerName: 'Client comptoir',
          currency: 'HTG',
          lines: [],
          subtotalCents: 37_000,
          discountTotalCents: 0,
          taxTotalCents: 0,
          totalCents: 37_000,
          paymentMethod: 'especes',
          paymentChannelLabel: 'Espèces',
          amountTenderedCents: 40_000,
          changeDueCents: 3_000,
          isOfflinePending: true,
        },
      },
    ];

    const parProduit = calculerDeductionsStockHorsLigne(file);
    assert.deepEqual(parProduit, { prod_tshirt: 3 });

    const parVariante = calculerDeductionsStockVariantesHorsLigne(file);
    assert.deepEqual(parVariante, {
      'prod_tshirt::var_m': 2,
      'prod_tshirt::var_l': 1,
    });
  });

  it('rend tous les éléments détaillés du reçu thermique POS (e-mail, commande, poste, nb articles, retour, code-barres)', () => {
    const libelles: LibellesTicketThermique = {
      recuVente: 'REÇU DE CAISSE',
      rapportZ: 'RAPPORT Z',
      numero: 'Facture #',
      commande: 'Commande #',
      statutCloture: 'Clôturé — Règlement {{mode}}',
      date: 'Date / Heure',
      caissier: 'Caissier',
      station: 'Poste',
      client: 'Client',
      nbArticles: "Nombre d'articles",
      article: 'Article',
      qte: 'Qté',
      total: 'Total',
      sousTotal: 'Sous-total',
      remise: 'Remise',
      taxe: 'Taxes',
      netAPayer: 'TOTAL GÉNÉRAL',
      paiement: 'Paiement',
      remis: 'Montant reçu',
      rendu: 'Monnaie rendue',
      horsLigneNote: 'HORS-LIGNE',
      politiqueRetourDelai: 'Le ticket original est requis pour tout retour sous 3 jours.',
      politiqueRetourNote: 'À NOTER : Aucun retour sur produits réfrigérés.',
      codeBarresPrefix: 'Facture :',
      merci: 'Merci !',
      nbTickets: 'Tickets',
      totalBrut: 'Total',
      ventilation: 'Ventilation',
      nif: 'NIF',
    };

    const html = genererHtmlTicketThermique(
      {
        posTxId: 'pos_abc123xyz',
        orderNumber: calculerNumeroCommandeTicket('pos_abc123xyz', 'POS-2026-0042'),
        receiptNumber: 'POS-2026-0042',
        occurredAt: '2026-12-14T15:27:06.000Z',
        date: '2026-12-14',
        companyName: 'Supermarché Horizon S.A.',
        companyAddress: '15, Rue Darguin, Pétion-Ville',
        companyPhone: '(509) 2819-3030',
        companyEmail: 'contact@horizon.ht',
        cashierName: 'Christina Chamblain',
        stationCode: '04',
        customerName: 'Client au comptoir',
        currency: 'HTG',
        lines: [
          {
            description: 'Pain Hamburger',
            quantity: 1,
            unitPriceCents: 20_000,
            discountPercent: 0,
            subtotalCents: 20_000,
            taxCents: 0,
            totalCents: 20_000,
          },
          {
            description: 'Insecticide 400ml',
            quantity: 2,
            unitPriceCents: 19_000,
            discountPercent: 0,
            subtotalCents: 38_000,
            taxCents: 0,
            totalCents: 38_000,
          },
        ],
        subtotalCents: 58_000,
        discountTotalCents: 0,
        taxTotalCents: 0,
        totalCents: 58_000,
        paymentMethod: 'especes',
        paymentChannelLabel: 'Espèces',
        amountTenderedCents: 60_000,
        changeDueCents: 2_000,
      },
      80,
      libelles
    );

    assert.equal(calculerNombreArticlesTicket([
      { description: 'A', quantity: 1, unitPriceCents: 100, discountPercent: 0, subtotalCents: 100, taxCents: 0, totalCents: 100 },
      { description: 'B', quantity: 2, unitPriceCents: 100, discountPercent: 0, subtotalCents: 200, taxCents: 0, totalCents: 200 },
    ]), 3);
    assert.ok(html.includes('contact@horizon.ht'));
    assert.ok(html.includes('CMD-123XYZ'));
    assert.ok(html.includes('POS-2026-0042'));
    assert.ok(html.includes('Clôturé — Règlement Espèces'));
    assert.ok(html.includes('04'));
    assert.ok(html.includes("Nombre d&#39;articles: 3"));
    assert.ok(html.includes('Le ticket original est requis pour tout retour sous 3 jours.'));
    assert.ok(html.includes('Facture : POS-2026-0042'));
  });
});

