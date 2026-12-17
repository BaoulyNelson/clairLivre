import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ajouterVentePosEnAttente,
  genererHtmlRapportZ,
  genererHtmlTicketThermique,
  hydraterStockagePosHorsLigne,
  listerPaniersPosEnAttente,
  marquerErreurVentePos,
  mettreAJourPayloadVentePos,
  sauvegarderPanierPosEnAttente,
  supprimerPanierPosEnAttente,
  type LibellesTicketThermique,
  type PanierEnAttentePOS,
  type VentePosEnAttente,
} from '../../src/services/servicePosHorsLigne';
import { calculerAnalytiquePos } from '../../src/moteur/rapportsOperationnels';
import {
  appliquerDeltaBalanceDevise,
  calculerEcartClotureZ,
  calculerFidelitePOS,
  calculerPrixLignePOS,
  calculerRemboursementFidelite,
  estUrlImageProduitValide,
  nettoyerUrlImageProduit,
  selectionnerLotsFEFO,
  trouverGrilleTarifaireActive,
} from '../../src/utilitaires/posEnterprise';
import type {
  DocumentVente,
  GrilleTarifairePOS,
  LotStock,
  SessionCaissePOS,
} from '../../src/types/comptabilite';

const LIBELLES_TEST: LibellesTicketThermique = {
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
  promoLabel: 'Promo',
  taxe: 'Taxes',
  netAPayer: 'TOTAL GÉNÉRAL',
  paiement: 'Paiement',
  remis: 'Montant reçu',
  rendu: 'Monnaie rendue',
  soldeCredit: 'Solde crédit client',
  refLabel: 'Réf.',
  horsLigneNote: 'HORS-LIGNE',
  politiqueRetourDelai: 'Retour sous 3 jours.',
  politiqueRetourNote: 'Produits périssables exclus.',
  codeBarresPrefix: 'Facture :',
  merci: 'Merci !',
  nbTickets: 'Nombre de tickets',
  totalBrut: 'Total encaissé',
  ventilation: 'Ventilation par mode',
  entreesCaisse: 'Entrées caisse',
  sortiesCaisse: 'Sorties coffre',
  transfertsCaisse: 'Transferts',
  especeAttendu: 'Espèces attendues',
  nif: 'NIF',
};

function creerMockLocalStorage() {
  const store = new Map<string, string>();
  return {
    getItem(k: string) {
      return store.has(k) ? store.get(k)! : null;
    },
    setItem(k: string, v: string) {
      store.set(k, String(v));
    },
    removeItem(k: string) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
  };
}

describe('POS Enterprise — Paniers en attente, Split FX, Promo & Sécurité HTML', () => {
  const origWindow = (globalThis as Record<string, unknown>).window;

  beforeEach(() => {
    const ls = creerMockLocalStorage();
    (globalThis as Record<string, unknown>).window = { localStorage: ls };
  });

  afterEach(() => {
    if (origWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = origWindow;
    }
  });

  it('sauvegarde, liste, isole par entreprise et supprime les paniers en attente (plafonné à 25)', () => {
    const base: Omit<PanierEnAttentePOS, 'id' | 'companyId' | 'label'> = {
      createdAt: '2026-12-15T10:00:00.000Z',
      customerId: 'cust_1',
      customerName: 'Jean Dupont',
      cartDiscountPercent: 5,
      promoCode: 'VIP10',
      lines: [
        {
          id: 'l_1',
          productId: 'prod_1',
          description: 'Café Arabica',
          quantity: 2,
          unitPriceCents: 15_000,
          baseUnitPriceCents: 18_000,
          priceOverridden: true,
          discountPercent: 0,
          taxRateId: '',
          taxRatePercent: 0,
          trackInventory: true,
          availableStock: 10,
        },
      ],
    };

    for (let i = 1; i <= 28; i++) {
      sauvegarderPanierPosEnAttente('comp_A', {
        ...base,
        id: `held_${i}`,
        companyId: 'comp_A',
        label: `Panier #${i}`,
      });
    }
    sauvegarderPanierPosEnAttente('comp_B', {
      ...base,
      id: 'held_B1',
      companyId: 'comp_B',
      label: 'Panier Entreprise B',
    });

    const listeA = listerPaniersPosEnAttente('comp_A');
    const listeB = listerPaniersPosEnAttente('comp_B');
    assert.equal(listeA.length, 25);
    assert.equal(listeA[0].id, 'held_28');
    assert.equal(listeA[0].lines[0].priceOverridden, true);
    assert.equal(listeB.length, 1);
    assert.equal(listeB[0].label, 'Panier Entreprise B');

    const apresSuppr = supprimerPanierPosEnAttente('comp_A', 'held_28');
    assert.equal(apresSuppr.length, 24);
    assert.equal(listerPaniersPosEnAttente('comp_B').length, 1);
  });

  it('rend le ticket thermique avec paiements fractionnés multi-devises, promo non doublée, crédit et échappement XSS strict', () => {
    const html = genererHtmlTicketThermique(
      {
        posTxId: 'pos_split_01',
        receiptNumber: 'POS-2026-0105',
        occurredAt: '2026-12-15T11:30:00.000Z',
        date: '2026-12-15',
        companyName: 'Boutique <Test> & Cie',
        cashierName: '<script>alert(1)</script>',
        customerName: 'Marie "Clair"',
        currency: 'HTG',
        lines: [
          {
            description: 'Eau Minérale 500ml',
            quantity: 2,
            unitPriceCents: 10_000,
            discountPercent: 0,
            subtotalCents: 18_000,
            taxCents: 0,
            totalCents: 18_000,
          },
        ],
        subtotalCents: 20_000,
        discountTotalCents: 2_000, // uniquement la promo (remise hors promo = 0)
        promoCode: 'NOEL10<img src=x>',
        promoDiscountCents: 2_000,
        taxTotalCents: 0,
        totalCents: 18_000,
        creditBalanceCents: 3_000,
        paymentMethod: 'especes',
        paymentChannelLabel: 'Espèces + Carte',
        payments: [
          {
            method: 'especes',
            channelLabel: 'Espèces USD',
            currency: 'USD',
            exchangeRate: 130,
            originalAmountCents: 100, // 1.00 USD -> 130.00 HTG
            amountCents: 13_000,
          },
          {
            method: 'carte',
            channelLabel: 'Carte',
            currency: 'HTG',
            exchangeRate: 1,
            originalAmountCents: 2_000,
            amountCents: 2_000,
            reference: 'AUTH-4242<script>',
          },
          {
            method: 'credit_client',
            channelLabel: 'Crédit client',
            currency: 'HTG',
            exchangeRate: 1,
            originalAmountCents: 3_000,
            amountCents: 3_000,
          },
        ],
        amountTenderedCents: 18_000,
        changeDueCents: 0,
      },
      80,
      LIBELLES_TEST
    );

    assert.equal(html.includes('<script>'), false);
    assert.equal(html.includes('<img src=x>'), false);
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(html.includes('Promo (NOEL10&lt;img src=x&gt;)'));
    assert.ok(html.includes('AUTH-4242&lt;script&gt;'));
    assert.ok(html.includes('Solde crédit client'));
    // Vérifie qu'aucune ligne Remise doublon n'est affichée quand discountTotalCents == promoDiscountCents
    assert.equal(html.includes('<td>Remise</td>'), false);
  });

  it('inclut les entrées, sorties, transferts et espèces attendues dans le rapport Z HTML', () => {
    const htmlZ = genererHtmlRapportZ({
      companyName: 'ClairLivre Store',
      date: '2026-12-15',
      cashierName: 'Admin',
      currency: 'HTG',
      count: 4,
      totalCents: 120_000,
      byMethod: [{ label: 'Espèces', count: 4, totalCents: 120_000 }],
      pendingCount: 0,
      cashInCents: 25_000,
      cashOutCents: 10_000,
      cashTransfersCents: 5_000,
      expectedCashCents: 130_000,
      largeurMm: 80,
      libelles: LIBELLES_TEST,
    });

    assert.ok(htmlZ.includes('Entrées caisse'));
    assert.ok(htmlZ.includes('Sorties coffre'));
    assert.ok(htmlZ.includes('Transferts'));
    assert.ok(htmlZ.includes('Espèces attendues'));
  });

  it('gère le marquage de conflit hors-ligne, la résolution de payload et le fallback localStorage lors de l’hydratation', async () => {
    const entree: VentePosEnAttente = {
      posTxId: 'pos_conflict_1',
      companyId: 'comp_C',
      localReceiptNumber: 'POS-OFF-900001',
      createdAt: '2026-12-15T12:00:00.000Z',
      payload: {
        posTxId: 'pos_conflict_1',
        occurredAt: '2026-12-15T12:00:00.000Z',
        date: '2026-12-15',
        customerId: 'cust_credit_max',
        customerName: 'Client Plafond Dépassé',
        paymentMethod: 'credit_client',
        paymentChannelLabel: 'Crédit client',
        cartDiscountPercent: 0,
        amountTenderedCents: 5_000,
        lines: [
          {
            productId: 'prod_1',
            description: 'Café',
            quantity: 1,
            unitPriceCents: 5_000,
            discountPercent: 0,
            subtotalCents: 5_000,
            taxCents: 0,
            totalCents: 5_000,
          },
        ],
      },
      ticket: {
        posTxId: 'pos_conflict_1',
        receiptNumber: 'POS-OFF-900001',
        occurredAt: '2026-12-15T12:00:00.000Z',
        date: '2026-12-15',
        companyName: 'Test Store',
        cashierName: 'Alice',
        customerName: 'Client Plafond Dépassé',
        currency: 'USD',
        lines: [],
        subtotalCents: 5_000,
        discountTotalCents: 0,
        taxTotalCents: 0,
        totalCents: 5_000,
        paymentMethod: 'credit_client',
        paymentChannelLabel: 'Crédit client',
        amountTenderedCents: 5_000,
        changeDueCents: 0,
      },
      retryCount: 0,
    };

    ajouterVentePosEnAttente('comp_C', entree);
    const apresErreur = marquerErreurVentePos('comp_C', 'pos_conflict_1', 'Plafond crédit dépassé', {
      isConflict: true,
      conflictCode: 'HTTP_409',
    });
    assert.equal(apresErreur[0].conflictStatus, 'CONFLICT');
    assert.equal(apresErreur[0].conflictCode, 'HTTP_409');
    assert.equal(apresErreur[0].retryCount, 1);

    const hydrate = await hydraterStockagePosHorsLigne('comp_C');
    assert.equal(hydrate.storageBackend, 'localstorage');
    assert.equal(hydrate.queue.length, 1);
    assert.equal(hydrate.queue[0].conflictStatus, 'CONFLICT');

    const apresResolution = mettreAJourPayloadVentePos('comp_C', 'pos_conflict_1', (cur) => ({
      ...cur,
      conflictStatus: 'RESOLVED',
      conflictCode: undefined,
      lastError: undefined,
      payload: {
        ...cur.payload,
        customerId: undefined,
        customerName: 'Client comptoir',
        paymentMethod: 'especes',
        paymentChannelLabel: 'Espèces',
      },
    }));
    assert.equal(apresResolution[0].conflictStatus, 'RESOLVED');
    assert.equal(apresResolution[0].payload.paymentMethod, 'especes');
    assert.equal(apresResolution[0].payload.customerId, undefined);
  });
});

describe('Analytique POS — KPIs, caissiers, paiements fractionnés, retours, annulations et sessions Z', () => {
  it('agrège correctement les tickets POS, paiements fractionnés avec rendu, retours, annulations et écarts Z', () => {
    const docs: DocumentVente[] = [
      {
        id: 'pos_1',
        type: 'recu_vente',
        number: 'POS-2026-0001',
        customerId: '',
        date: '2026-12-15',
        dueDate: '2026-12-15',
        currency: 'HTG',
        exchangeRate: 1,
        lines: [],
        shippingCents: 0,
        depositAppliedCents: 0,
        subtotalCents: 10_000,
        discountTotalCents: 1_000,
        taxTotalCents: 0,
        withholdingCents: 0,
        totalCents: 9_000,
        paidCents: 9_000,
        status: 'payée',
        templateStyle: 'minimal',
        customFields: {
          isPos: 'true',
          cashierName: 'Alice',
          paymentMethod: 'especes',
          changeDueCents: '1000',
          promoCode: 'NOEL10',
          promoDiscountCents: '1000',
          payments: JSON.stringify([
            { method: 'especes', channelLabel: 'Espèces', amountCents: 6_000 },
            { method: 'carte', channelLabel: 'Carte', amountCents: 4_000 },
          ]),
        },
        shareToken: 'tok_1',
        createdAt: '2026-12-15T10:00:00Z',
      },
      {
        id: 'pos_2',
        type: 'recu_vente',
        number: 'POS-2026-0002',
        customerId: 'cust_1',
        date: '2026-12-15',
        dueDate: '2026-12-15',
        currency: 'HTG',
        exchangeRate: 1,
        lines: [],
        shippingCents: 0,
        depositAppliedCents: 0,
        subtotalCents: 6_000,
        discountTotalCents: 0,
        taxTotalCents: 0,
        withholdingCents: 0,
        totalCents: 6_000,
        paidCents: 0,
        status: 'envoyée',
        templateStyle: 'minimal',
        customFields: {
          isPos: 'true',
          cashierName: 'Bob',
          paymentMethod: 'credit_client',
        },
        shareToken: 'tok_2',
        createdAt: '2026-12-15T11:00:00Z',
      },
      {
        id: 'pos_void',
        type: 'recu_vente',
        number: 'POS-2026-0003',
        customerId: '',
        date: '2026-12-15',
        dueDate: '2026-12-15',
        currency: 'HTG',
        exchangeRate: 1,
        lines: [],
        shippingCents: 0,
        depositAppliedCents: 0,
        subtotalCents: 3_000,
        discountTotalCents: 0,
        taxTotalCents: 0,
        withholdingCents: 0,
        totalCents: 3_000,
        paidCents: 3_000,
        status: 'annulée',
        templateStyle: 'minimal',
        customFields: { isPos: 'true', cashierName: 'Alice' },
        shareToken: 'tok_3',
        createdAt: '2026-12-15T12:00:00Z',
      },
      {
        id: 'ret_1',
        type: 'note_credit',
        number: 'AV-POS-0001',
        customerId: '',
        date: '2026-12-15',
        dueDate: '2026-12-15',
        currency: 'HTG',
        exchangeRate: 1,
        lines: [],
        shippingCents: 0,
        depositAppliedCents: 0,
        subtotalCents: 2_000,
        discountTotalCents: 0,
        taxTotalCents: 0,
        withholdingCents: 0,
        totalCents: 2_000,
        paidCents: 2_000,
        status: 'payée',
        convertedFromId: 'pos_1',
        templateStyle: 'minimal',
        customFields: { isPosReturn: 'true', cashierName: 'Alice', paymentMethod: 'especes' },
        shareToken: 'tok_4',
        createdAt: '2026-12-15T13:00:00Z',
      },
      // Facture B2B standard (ne doit PAS être incluse dans l'analytique POS)
      {
        id: 'inv_b2b',
        type: 'facture',
        number: 'FAC-2026-0001',
        customerId: 'cust_1',
        date: '2026-12-15',
        dueDate: '2026-12-30',
        currency: 'HTG',
        exchangeRate: 1,
        lines: [],
        shippingCents: 0,
        depositAppliedCents: 0,
        subtotalCents: 50_000,
        discountTotalCents: 0,
        taxTotalCents: 0,
        withholdingCents: 0,
        totalCents: 50_000,
        paidCents: 0,
        status: 'envoyée',
        templateStyle: 'classique',
        shareToken: 'tok_5',
        createdAt: '2026-12-15T14:00:00Z',
      },
    ];

    const sessions: SessionCaissePOS[] = [
      {
        id: 'ses_1',
        cashierId: 'u_1',
        cashierName: 'Alice',
        status: 'fermee',
        openedAt: '2026-12-15T08:00:00Z',
        closedAt: '2026-12-15T18:00:00Z',
        openingFloatCents: 10_000,
        expectedCashCents: 13_000,
        countedCashCents: 12_500,
        varianceCents: -500,
        cashSalesCents: 5_000,
        otherSalesCents: 4_000,
        refundsCashCents: 2_000,
        ticketsCount: 2,
      },
    ];

    const res = calculerAnalytiquePos({
      salesDocuments: docs,
      posSessions: sessions,
      options: { startDate: '2026-12-01', endDate: '2026-12-31' },
    });

    assert.equal(res.kpis.ticketsCount, 2);
    assert.equal(res.kpis.grossSalesCents, 15_000);
    assert.equal(res.kpis.returnsCount, 1);
    assert.equal(res.kpis.returnsCents, 2_000);
    assert.equal(res.kpis.netSalesCents, 13_000);
    assert.equal(res.kpis.averageBasketCents, 7_500);
    assert.equal(res.kpis.totalDiscountsCents, 1_000);
    assert.equal(res.kpis.promoDiscountsCents, 1_000);
    assert.equal(res.kpis.voidsCount, 1);
    assert.equal(res.kpis.closedSessionsCount, 1);
    assert.equal(res.kpis.cumulativeVarianceCents, -500);

    // Ventilation par caissier : Alice (9000 - 2000 = 7000), Bob (6000)
    assert.equal(res.byCashier.length, 2);
    assert.equal(res.byCashier[0].cashierName, 'Alice');
    assert.equal(res.byCashier[0].netSalesCents, 7_000);
    assert.equal(res.byCashier[1].cashierName, 'Bob');
    assert.equal(res.byCashier[1].netSalesCents, 6_000);

    // Modes de paiement : crédit 6000, espèces net (6000 - 1000 rendu) = 5000, carte 4000
    const parMode = new Map(res.byPaymentMethod.map((m) => [m.method, m]));
    assert.equal(parMode.get('credit_client')?.totalCents, 6_000);
    assert.equal(parMode.get('especes')?.totalCents, 5_000);
    assert.equal(parMode.get('carte')?.totalCents, 4_000);
    assert.equal(res.zSessions.length, 1);
  });
});

describe('POS Enterprise Lots 1–4 — Grilles tarifaires, Fidélité, FEFO, Images, Multi-devises & Clôture aveugle', () => {
  it('assainit les URLs image produit (autorise HTTPS/HTTP/data raster, rejette SVG/XSS/data volumineux)', () => {
    assert.equal(
      nettoyerUrlImageProduit('https://cdn.example.com/p/cafe.png?v=1'),
      'https://cdn.example.com/p/cafe.png?v=1'
    );
    assert.equal(nettoyerUrlImageProduit('javascript:alert(1)'), '');
    assert.equal(nettoyerUrlImageProduit('data:image/svg+xml;base64,PHN2Zz4='), '');
    assert.equal(nettoyerUrlImageProduit('https://user:pass@cdn.example.com/a.png'), '');
    assert.equal(
      estUrlImageProduitValide('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12NgAAIAAAUAAeImBZsAAAAASUVORK5CYII='),
      true
    );
    assert.equal(estUrlImageProduitValide(''), true);
    assert.equal(estUrlImageProduitValide('ftp://files.example.com/a.png'), false);
  });

  it('sélectionne la grille tarifaire active et applique le prix spécifique ou la remise avec conversion FX', () => {
    const grilles: GrilleTarifairePOS[] = [
      {
        id: 'pl_gen',
        name: 'Remise générale',
        customerSegment: '',
        currency: 'HTG',
        discountPercent: 5,
        itemPrices: {},
        isActive: true,
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'pl_b2b_usd',
        name: 'Tarif Gros B2B USD',
        customerSegment: 'B2B',
        currency: 'USD',
        discountPercent: 10,
        itemPrices: { prod_spec: 4500 }, // 45.00 USD
        validFrom: '2026-12-01',
        validTo: '2026-12-31',
        isActive: true,
        createdAt: '2026-12-01T00:00:00Z',
      },
    ];

    const activeB2B = trouverGrilleTarifaireActive({
      priceLists: grilles,
      customerSegment: 'B2B',
      currency: 'USD',
      dateIso: '2026-12-15',
    });
    assert.equal(activeB2B?.id, 'pl_b2b_usd');

    // Prix spécifique converti USD -> HTG (fxTx = 1/130? convention fxTxToBase = taux devise vers base: 1 USD = 130 HTG)
    const ligneSpec = calculerPrixLignePOS({
      catalogPriceCents: 650_000, // 6500 HTG base
      priceList: activeB2B,
      productId: 'prod_spec',
      fxTxToBase: 1, // ticket en HTG (devise de base)
      fxPriceListToBase: 130, // grille en USD (1 USD = 130 HTG)
    });
    assert.equal(ligneSpec.fromPriceList, true);
    assert.equal(ligneSpec.unitPriceCents, 585_000); // 45.00 USD * 130 = 5850.00 HTG

    const ligneRemise = calculerPrixLignePOS({
      catalogPriceCents: 100_000,
      priceList: activeB2B,
      productId: 'autre_prod',
      fxTxToBase: 1,
      fxPriceListToBase: 130,
    });
    assert.equal(ligneRemise.fromPriceList, true);
    assert.equal(ligneRemise.unitPriceCents, 90_000); // -10%
  });

  it('calcule les points fidélité (rachat, gain, exclusion client comptoir et contrepassation sur retour)', () => {
    const comptoir = calculerFidelitePOS({
      netRemainingTxCents: 50_000,
      requestedPoints: 10,
      availablePoints: 50,
      fxTxToBase: 1,
      paidTxCents: 50_000,
      isWalkIn: true,
    });
    assert.equal(comptoir.pointsUsed, 0);
    assert.equal(comptoir.pointsEarned, 0);

    // Client nommé, ticket en USD (1 USD = 130 HTG base), panier net 20.00 USD (= 2600 HTG = 2600 pts max)
    const fid = calculerFidelitePOS({
      netRemainingTxCents: 2_000, // 20.00 USD
      requestedPoints: 650, // 650 HTG -> 5.00 USD de remise
      availablePoints: 1000,
      fxTxToBase: 130,
      paidTxCents: 1_500, // 15.00 USD payés = 1950 HTG -> floor(195000 / 10000) = 19 pts gagnés
      isWalkIn: false,
    });
    assert.equal(fid.pointsUsed, 650);
    assert.equal(fid.discountTxCents, 500);
    assert.equal(fid.pointsEarned, 19);

    const rev = calculerRemboursementFidelite({
      origEarned: 20,
      origRedeemed: 10,
      returnTotalCents: 5_000,
      origTotalCents: 10_000,
    });
    assert.equal(rev.pointsReversed, 10);
    assert.equal(rev.pointsRestored, 5);
  });

  it('alloue les lots FEFO par date de péremption croissante en excluant les lots expirés', () => {
    const lots: LotStock[] = [
      {
        id: 'lot_exp',
        productId: 'p1',
        batchNumber: 'LOT-EXPIRE',
        qty: 10,
        unitCostCents: 10_000,
        expiryDate: '2026-12-01',
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'lot_2',
        productId: 'p1',
        batchNumber: 'LOT-MARS',
        qty: 5,
        unitCostCents: 10_000,
        expiryDate: '2027-03-01',
        warehouseId: 'wh_1',
        createdAt: '2026-06-01T00:00:00Z',
      },
      {
        id: 'lot_1',
        productId: 'p1',
        batchNumber: 'LOT-JANV',
        qty: 3,
        unitCostCents: 10_000,
        expiryDate: '2027-01-15',
        warehouseId: 'wh_1',
        createdAt: '2026-05-01T00:00:00Z',
      },
    ];

    const alloc = selectionnerLotsFEFO(lots, 6, { warehouseId: 'wh_1', dateRef: '2026-12-15' });
    assert.equal(alloc.remainingUnallocated, 0);
    assert.deepEqual(
      alloc.allocations.map((a) => [a.batchNumber, a.qty]),
      [
        ['LOT-JANV', 3],
        ['LOT-MARS', 3],
      ]
    );
  });

  it('calcule la balance multi-devises du tiroir et masque l’attendu en clôture aveugle avant fermeture', () => {
    let bal = appliquerDeltaBalanceDevise(undefined, 'HTG', {
      openingFloatCents: 100_000,
      cashSalesCents: 45_000,
    });
    bal = appliquerDeltaBalanceDevise(bal, 'USD', {
      openingFloatCents: 5_000,
      cashSalesCents: 2_000,
      cashOutCents: 1_000,
    });
    assert.equal(bal.HTG.expectedCashCents, 145_000);
    assert.equal(bal.USD.expectedCashCents, 6_000);

    const masque = calculerEcartClotureZ({
      expectedCashCents: 145_000,
      countedCashCents: 140_000,
      blindClose: true,
      status: 'ouverte',
    });
    assert.equal(masque.expectedCashHidden, true);
    assert.equal(masque.displayedExpectedCashCents, null);
    assert.equal(masque.varianceCents, null);

    const devoile = calculerEcartClotureZ({
      expectedCashCents: 145_000,
      countedCashCents: 140_000,
      blindClose: true,
      status: 'fermee',
    });
    assert.equal(devoile.expectedCashHidden, false);
    assert.equal(devoile.displayedExpectedCashCents, 145_000);
    assert.equal(devoile.varianceCents, -5_000);

    const htmlTicket = genererHtmlTicketThermique(
      {
        posTxId: 'tx_ent_1',
        receiptNumber: 'POS-2026-0999',
        occurredAt: '2026-12-15T15:00:00Z',
        date: '2026-12-15',
        companyName: 'ClairLivre Market',
        cashierName: 'Alice',
        registerName: 'Comptoir 01',
        customerName: 'Entreprise Alpha',
        priceListName: 'Tarif B2B',
        currency: 'HTG',
        lines: [
          {
            description: 'Routeur Wi-Fi 6',
            quantity: 1,
            unitPriceCents: 50_000,
            discountPercent: 0,
            batchNumber: 'LOT-2026-A',
            serialNumbers: ['SN-001'],
            subtotalCents: 50_000,
            taxCents: 0,
            totalCents: 50_000,
          },
        ],
        subtotalCents: 50_000,
        discountTotalCents: 2_500,
        loyaltyPointsRedeemed: 25,
        loyaltyDiscountCents: 2_500,
        loyaltyPointsEarned: 4,
        taxTotalCents: 0,
        totalCents: 47_500,
        paymentMethod: 'especes',
        paymentChannelLabel: 'Espèces',
        amountTenderedCents: 50_000,
        changeDueCents: 2_500,
      },
      80,
      {
        ...LIBELLES_TEST,
        loyaltyRedeemedLabel: 'Fidélité ({{pts}} pts)',
        loyaltyEarnedLabel: 'Points fidélité gagnés : +{{pts}}',
        priceListLabel: 'Tarif : {{name}}',
        batchLabel: 'Lot {{batch}}',
        serialsLabel: 'Série : {{serials}}',
      }
    );
    assert.ok(htmlTicket.includes('Tarif : Tarif B2B'));
    assert.ok(htmlTicket.includes('Lot LOT-2026-A'));
    assert.ok(htmlTicket.includes('SN-001'));
    assert.ok(htmlTicket.includes('Fidélité (25 pts)'));
    assert.ok(htmlTicket.includes('+4'));
    assert.equal(htmlTicket.includes('<td>Remise</td>'), false);

    const htmlZ = genererHtmlRapportZ({
      companyName: 'ClairLivre Market',
      date: '2026-12-15',
      cashierName: 'Alice',
      registerName: 'Comptoir 01',
      currency: 'HTG',
      count: 1,
      totalCents: 47_500,
      byMethod: [{ label: 'Espèces', count: 1, totalCents: 47_500 }],
      pendingCount: 0,
      expectedCashCents: 145_000,
      countedCashCents: 140_000,
      varianceCents: -5_000,
      blindClose: true,
      balancesByCurrency: bal,
      largeurMm: 80,
      libelles: {
        ...LIBELLES_TEST,
        registerLabel: 'Poste caisse',
        blindCloseZNotice: 'Clôture aveugle vérifiée',
        countedCashLabel: 'Espèces comptées',
        varianceLabel: 'Écart de caisse',
        multiCurrencyDrawerLabel: 'Tiroir par devise',
      },
    });
    assert.ok(htmlZ.includes('Clôture aveugle vérifiée'));
    assert.ok(htmlZ.includes('Comptoir 01'));
    assert.ok(htmlZ.includes('Tiroir par devise'));
    assert.ok(htmlZ.includes('Espèces comptées'));
    assert.ok(htmlZ.includes('Écart de caisse'));
  });
});


