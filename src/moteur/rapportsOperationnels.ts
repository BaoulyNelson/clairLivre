// ============================================================================
// MOTEUR DE RAPPORTS OPÉRATIONNELS — VENTES & ACHATS
// Agrège en devise de base (via taux de change) :
//   - Total des ventes par article, par catégorie, par client (factures + POS - avoirs)
//   - Total des achats par article, par catégorie, par fournisseur (factures + dépenses - avoirs)
// ============================================================================

import type {
  Client,
  CompteComptable,
  DocumentAchat,
  DocumentVente,
  Fournisseur,
  LigneDocument,
  Produit,
  SessionCaissePOS,
} from '../types/comptabilite';

export interface OptionsRapportsOperationnels {
  startDate?: string;
  endDate?: string;
  locationId?: string;
  costCenterId?: string;
  includePos?: boolean;
  uncategorizedLabel?: string;
  walkInCustomerLabel?: string;
  unknownVendorLabel?: string;
  shippingItemLabel?: string;
}

export interface ResumeFluxOperationnel {
  documentCount: number;
  invoiceCount: number;
  posCount: number;
  creditNoteCount: number;
  quantityTotal: number;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
}

export interface LigneRapportArticle {
  key: string;
  productId?: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  quantity: number;
  documentCount: number;
  averageUnitPriceCents: number;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  sharePercent: number;
}

export interface LigneRapportCategorie {
  key: string;
  category: string;
  itemCount: number;
  documentCount: number;
  quantity: number;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  sharePercent: number;
}

export interface LigneRapportTiers {
  key: string;
  partyId: string;
  code: string;
  name: string;
  documentCount: number;
  invoiceCount: number;
  posCount: number;
  creditNoteCount: number;
  quantity: number;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  sharePercent: number;
}

export interface BlocRapportOperationnel {
  summary: ResumeFluxOperationnel;
  byItem: LigneRapportArticle[];
  byCategory: LigneRapportCategorie[];
  byParty: LigneRapportTiers[];
}

export interface ResultatRapportsOperationnels {
  sales: BlocRapportOperationnel;
  purchases: BlocRapportOperationnel;
}

interface AccumulateurArticle {
  key: string;
  productId?: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  quantity: number;
  docIds: Set<string>;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
}

interface AccumulateurCategorie {
  key: string;
  category: string;
  itemKeys: Set<string>;
  docIds: Set<string>;
  quantity: number;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
}

interface AccumulateurTiers {
  key: string;
  partyId: string;
  code: string;
  name: string;
  docIds: Set<string>;
  invoiceCount: number;
  posCount: number;
  creditNoteCount: number;
  quantity: number;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
}

function convertirVersBase(centimes: number, taux: number): number {
  const r = Number.isFinite(taux) && taux > 0 ? taux : 1;
  return Math.round(Number(centimes || 0) * r);
}

function arrondirQuantite(qte: number): number {
  return Math.round(qte * 1000) / 1000;
}

function dansPlageDates(date: string, startDate?: string, endDate?: string): boolean {
  if (startDate && date < startDate) return false;
  if (endDate && date > endDate) return false;
  return true;
}

function ligneCorrespondFiltres(
  ligne: Pick<LigneDocument, 'locationId' | 'costCenterId'>,
  docLocationId?: string,
  docCostCenterId?: string,
  filterLocationId?: string,
  filterCostCenterId?: string
): boolean {
  if (filterLocationId) {
    const loc = ligne.locationId || docLocationId || '';
    if (loc !== filterLocationId) return false;
  }
  if (filterCostCenterId) {
    const cc = ligne.costCenterId || docCostCenterId || '';
    if (cc !== filterCostCenterId) return false;
  }
  return true;
}

function nettoyerNomCompte(compte?: CompteComptable): string {
  if (!compte?.name) return '';
  return compte.name.trim();
}

function finaliserPourcentages<T extends { subtotalCents: number; sharePercent: number }>(
  lignes: T[]
): T[] {
  const totalBase = lignes.reduce((s, r) => s + r.subtotalCents, 0);
  if (totalBase === 0) {
    return lignes.map((r) => ({ ...r, sharePercent: 0 }));
  }
  return lignes.map((r) => ({
    ...r,
    sharePercent: Math.round((r.subtotalCents / totalBase) * 1000) / 10,
  }));
}

export function calculerRapportsOperationnels(parametres: {
  salesDocuments: DocumentVente[];
  purchaseDocuments: DocumentAchat[];
  products: Produit[];
  customers: Client[];
  vendors: Fournisseur[];
  accounts?: CompteComptable[];
  options?: OptionsRapportsOperationnels;
}): ResultatRapportsOperationnels {
  const {
    salesDocuments,
    purchaseDocuments,
    products,
    customers,
    vendors,
    accounts = [],
    options = {},
  } = parametres;

  const {
    startDate,
    endDate,
    locationId,
    costCenterId,
    includePos = true,
    uncategorizedLabel = 'Non catégorisé',
    walkInCustomerLabel = 'Client comptoir',
    unknownVendorLabel = 'Fournisseur inconnu',
    shippingItemLabel = 'Frais de livraison',
  } = options;

  const produitsParId = new Map<string, Produit>();
  for (const p of products || []) {
    produitsParId.set(p.id, p);
  }
  const clientsParId = new Map<string, Client>();
  for (const c of customers || []) {
    clientsParId.set(c.id, c);
  }
  const fournisseursParId = new Map<string, Fournisseur>();
  for (const v of vendors || []) {
    fournisseursParId.set(v.id, v);
  }
  const comptesParId = new Map<string, CompteComptable>();
  for (const a of accounts || []) {
    comptesParId.set(a.id, a);
  }

  // --------------------------------------------------------------------------
  // 1. VENTES (Factures + Tickets POS - Avoirs)
  // --------------------------------------------------------------------------
  const ventesArticles = new Map<string, AccumulateurArticle>();
  const ventesCategories = new Map<string, AccumulateurCategorie>();
  const ventesClients = new Map<string, AccumulateurTiers>();
  const ventesDocIds = new Set<string>();
  let ventesInvoiceCount = 0;
  let ventesPosCount = 0;
  let ventesCreditCount = 0;
  let ventesQteTotale = 0;
  let ventesSubtotalTotal = 0;
  let ventesTaxTotal = 0;
  let ventesTtcTotal = 0;

  for (const doc of salesDocuments || []) {
    if (doc.status === 'brouillon' || doc.status === 'annulée') continue;
    if (doc.type !== 'facture' && doc.type !== 'recu_vente' && doc.type !== 'note_credit') {
      continue;
    }
    if (doc.type === 'recu_vente' && !includePos) continue;
    if (!dansPlageDates(doc.date, startDate, endDate)) continue;

    const signe = doc.type === 'note_credit' ? -1 : 1;
    const taux = doc.exchangeRate || 1;
    const lignesFiltrees = (doc.lines || []).filter((l) =>
      ligneCorrespondFiltres(l, doc.locationId, doc.costCenterId, locationId, costCenterId)
    );

    const aFiltreAnalytique = Boolean(locationId || costCenterId);
    const docCorrespondSansLignes =
      (!doc.lines || doc.lines.length === 0) &&
      ligneCorrespondFiltres({}, doc.locationId, doc.costCenterId, locationId, costCenterId);

    if (lignesFiltrees.length === 0 && !docCorrespondSansLignes) {
      continue;
    }

    ventesDocIds.add(doc.id);
    if (doc.type === 'facture') ventesInvoiceCount += 1;
    else if (doc.type === 'recu_vente') ventesPosCount += 1;
    else ventesCreditCount += 1;

    const clientObj = doc.customerId ? clientsParId.get(doc.customerId) : undefined;
    const partyId = doc.customerId || '__walkin__';
    const partyName = clientObj?.name || walkInCustomerLabel;
    const partyCode = clientObj?.code || '—';

    let accClient = ventesClients.get(partyId);
    if (!accClient) {
      accClient = {
        key: partyId,
        partyId,
        code: partyCode,
        name: partyName,
        docIds: new Set<string>(),
        invoiceCount: 0,
        posCount: 0,
        creditNoteCount: 0,
        quantity: 0,
        subtotalCents: 0,
        taxCents: 0,
        totalCents: 0,
      };
      ventesClients.set(partyId, accClient);
    }
    accClient.docIds.add(doc.id);
    if (doc.type === 'facture') accClient.invoiceCount += 1;
    else if (doc.type === 'recu_vente') accClient.posCount += 1;
    else accClient.creditNoteCount += 1;

    if (docCorrespondSansLignes) {
      const subBase = signe * convertirVersBase(doc.subtotalCents + (doc.shippingCents || 0), taux);
      const taxBase = signe * convertirVersBase(doc.taxTotalCents, taux);
      const totBase = signe * convertirVersBase(doc.totalCents, taux);

      accClient.subtotalCents += subBase;
      accClient.taxCents += taxBase;
      accClient.totalCents += totBase;
      ventesSubtotalTotal += subBase;
      ventesTaxTotal += taxBase;
      ventesTtcTotal += totBase;
      continue;
    }

    for (const ligne of lignesFiltrees) {
      const prod = ligne.productId ? produitsParId.get(ligne.productId) : undefined;
      const qteLigne = signe * Number(ligne.quantity || 0);
      const subBase = signe * convertirVersBase(ligne.subtotalCents, taux);
      const taxBase = signe * convertirVersBase(ligne.taxCents, taux);
      const totBase = signe * convertirVersBase(ligne.totalCents || ligne.subtotalCents + ligne.taxCents, taux);

      const nomArticle = prod?.name || ligne.description?.trim() || uncategorizedLabel;
      const cleArticle = prod ? `prod:${prod.id}` : `libre:${nomArticle.toLowerCase()}`;
      const skuArticle = prod?.sku || '—';
      const uniteArticle = prod?.unit || 'unité';
      const categorie = (prod?.category || '').trim() || uncategorizedLabel;
      const cleCategorie = categorie.toLowerCase();

      let accArt = ventesArticles.get(cleArticle);
      if (!accArt) {
        accArt = {
          key: cleArticle,
          productId: prod?.id,
          sku: skuArticle,
          name: nomArticle,
          category: categorie,
          unit: uniteArticle,
          quantity: 0,
          docIds: new Set<string>(),
          subtotalCents: 0,
          taxCents: 0,
          totalCents: 0,
        };
        ventesArticles.set(cleArticle, accArt);
      }
      accArt.quantity += qteLigne;
      accArt.docIds.add(doc.id);
      accArt.subtotalCents += subBase;
      accArt.taxCents += taxBase;
      accArt.totalCents += totBase;

      let accCat = ventesCategories.get(cleCategorie);
      if (!accCat) {
        accCat = {
          key: cleCategorie,
          category: categorie,
          itemKeys: new Set<string>(),
          docIds: new Set<string>(),
          quantity: 0,
          subtotalCents: 0,
          taxCents: 0,
          totalCents: 0,
        };
        ventesCategories.set(cleCategorie, accCat);
      }
      accCat.itemKeys.add(cleArticle);
      accCat.docIds.add(doc.id);
      accCat.quantity += qteLigne;
      accCat.subtotalCents += subBase;
      accCat.taxCents += taxBase;
      accCat.totalCents += totBase;

      accClient.quantity += qteLigne;
      accClient.subtotalCents += subBase;
      accClient.taxCents += taxBase;
      accClient.totalCents += totBase;

      ventesQteTotale += qteLigne;
      ventesSubtotalTotal += subBase;
      ventesTaxTotal += taxBase;
      ventesTtcTotal += totBase;
    }

    // Frais de port éventuels au niveau document (si non filtrés par ligne analytique ou si le doc correspond)
    if (
      (doc.shippingCents || 0) > 0 &&
      (!aFiltreAnalytique ||
        ligneCorrespondFiltres({}, doc.locationId, doc.costCenterId, locationId, costCenterId))
    ) {
      const shipBase = signe * convertirVersBase(doc.shippingCents, taux);
      const cleShip = '__shipping__';
      const catShip = shippingItemLabel;
      const cleCatShip = catShip.toLowerCase();

      let accShip = ventesArticles.get(cleShip);
      if (!accShip) {
        accShip = {
          key: cleShip,
          sku: 'PORT',
          name: shippingItemLabel,
          category: catShip,
          unit: 'service',
          quantity: 0,
          docIds: new Set<string>(),
          subtotalCents: 0,
          taxCents: 0,
          totalCents: 0,
        };
        ventesArticles.set(cleShip, accShip);
      }
      accShip.quantity += signe;
      accShip.docIds.add(doc.id);
      accShip.subtotalCents += shipBase;
      accShip.totalCents += shipBase;

      let accCatShip = ventesCategories.get(cleCatShip);
      if (!accCatShip) {
        accCatShip = {
          key: cleCatShip,
          category: catShip,
          itemKeys: new Set<string>(),
          docIds: new Set<string>(),
          quantity: 0,
          subtotalCents: 0,
          taxCents: 0,
          totalCents: 0,
        };
        ventesCategories.set(cleCatShip, accCatShip);
      }
      accCatShip.itemKeys.add(cleShip);
      accCatShip.docIds.add(doc.id);
      accCatShip.quantity += signe;
      accCatShip.subtotalCents += shipBase;
      accCatShip.totalCents += shipBase;

      accClient.subtotalCents += shipBase;
      accClient.totalCents += shipBase;
      ventesSubtotalTotal += shipBase;
      ventesTtcTotal += shipBase;
    }
  }

  // --------------------------------------------------------------------------
  // 2. ACHATS (Factures fournisseurs + Dépenses - Avoirs fournisseurs)
  // --------------------------------------------------------------------------
  const achatsArticles = new Map<string, AccumulateurArticle>();
  const achatsCategories = new Map<string, AccumulateurCategorie>();
  const achatsFournisseurs = new Map<string, AccumulateurTiers>();
  const achatsDocIds = new Set<string>();
  let achatsInvoiceCount = 0;
  let achatsExpenseCount = 0;
  let achatsCreditCount = 0;
  let achatsQteTotale = 0;
  let achatsSubtotalTotal = 0;
  let achatsTaxTotal = 0;
  let achatsTtcTotal = 0;

  for (const doc of purchaseDocuments || []) {
    if (doc.status === 'brouillon' || doc.status === 'annulée') continue;
    if (
      doc.type !== 'facture_fournisseur' &&
      doc.type !== 'depense' &&
      doc.type !== 'avoir_fournisseur'
    ) {
      continue;
    }
    if (!dansPlageDates(doc.date, startDate, endDate)) continue;

    const signe = doc.type === 'avoir_fournisseur' ? -1 : 1;
    const taux = doc.exchangeRate || 1;
    const lignesFiltrees = (doc.lines || []).filter((l) =>
      ligneCorrespondFiltres(l, doc.locationId, doc.costCenterId, locationId, costCenterId)
    );

    const docCorrespondSansLignes =
      (!doc.lines || doc.lines.length === 0) &&
      ligneCorrespondFiltres({}, doc.locationId, doc.costCenterId, locationId, costCenterId);

    if (lignesFiltrees.length === 0 && !docCorrespondSansLignes) {
      continue;
    }

    achatsDocIds.add(doc.id);
    if (doc.type === 'facture_fournisseur') achatsInvoiceCount += 1;
    else if (doc.type === 'depense') achatsExpenseCount += 1;
    else achatsCreditCount += 1;

    const fournObj = doc.vendorId ? fournisseursParId.get(doc.vendorId) : undefined;
    const partyId = doc.vendorId || '__unknown_vendor__';
    const partyName = fournObj?.name || unknownVendorLabel;
    const partyCode = fournObj?.code || '—';

    let accFourn = achatsFournisseurs.get(partyId);
    if (!accFourn) {
      accFourn = {
        key: partyId,
        partyId,
        code: partyCode,
        name: partyName,
        docIds: new Set<string>(),
        invoiceCount: 0,
        posCount: 0,
        creditNoteCount: 0,
        quantity: 0,
        subtotalCents: 0,
        taxCents: 0,
        totalCents: 0,
      };
      achatsFournisseurs.set(partyId, accFourn);
    }
    accFourn.docIds.add(doc.id);
    if (doc.type === 'facture_fournisseur') accFourn.invoiceCount += 1;
    else if (doc.type === 'depense') accFourn.posCount += 1;
    else accFourn.creditNoteCount += 1;

    if (docCorrespondSansLignes) {
      const subBase = signe * convertirVersBase(doc.subtotalCents, taux);
      const taxBase = signe * convertirVersBase(doc.taxTotalCents, taux);
      const totBase = signe * convertirVersBase(doc.totalCents, taux);

      accFourn.subtotalCents += subBase;
      accFourn.taxCents += taxBase;
      accFourn.totalCents += totBase;
      achatsSubtotalTotal += subBase;
      achatsTaxTotal += taxBase;
      achatsTtcTotal += totBase;
      continue;
    }

    for (const ligne of lignesFiltrees) {
      const prod = ligne.productId ? produitsParId.get(ligne.productId) : undefined;
      const compte = ligne.accountId ? comptesParId.get(ligne.accountId) : undefined;
      const qteLigne = signe * Number(ligne.quantity || 0);
      const subBase = signe * convertirVersBase(ligne.subtotalCents, taux);
      const taxBase = signe * convertirVersBase(ligne.taxCents, taux);
      const totBase = signe * convertirVersBase(ligne.totalCents || ligne.subtotalCents + ligne.taxCents, taux);

      const nomArticle = prod?.name || ligne.description?.trim() || nettoyerNomCompte(compte) || uncategorizedLabel;
      const cleArticle = prod
        ? `prod:${prod.id}`
        : `achat:${(ligne.accountId || '').toLowerCase()}:${nomArticle.toLowerCase()}`;
      const skuArticle = prod?.sku || compte?.code || '—';
      const uniteArticle = prod?.unit || 'unité';
      const categorie =
        (prod?.category || '').trim() || nettoyerNomCompte(compte) || uncategorizedLabel;
      const cleCategorie = categorie.toLowerCase();

      let accArt = achatsArticles.get(cleArticle);
      if (!accArt) {
        accArt = {
          key: cleArticle,
          productId: prod?.id,
          sku: skuArticle,
          name: nomArticle,
          category: categorie,
          unit: uniteArticle,
          quantity: 0,
          docIds: new Set<string>(),
          subtotalCents: 0,
          taxCents: 0,
          totalCents: 0,
        };
        achatsArticles.set(cleArticle, accArt);
      }
      accArt.quantity += qteLigne;
      accArt.docIds.add(doc.id);
      accArt.subtotalCents += subBase;
      accArt.taxCents += taxBase;
      accArt.totalCents += totBase;

      let accCat = achatsCategories.get(cleCategorie);
      if (!accCat) {
        accCat = {
          key: cleCategorie,
          category: categorie,
          itemKeys: new Set<string>(),
          docIds: new Set<string>(),
          quantity: 0,
          subtotalCents: 0,
          taxCents: 0,
          totalCents: 0,
        };
        achatsCategories.set(cleCategorie, accCat);
      }
      accCat.itemKeys.add(cleArticle);
      accCat.docIds.add(doc.id);
      accCat.quantity += qteLigne;
      accCat.subtotalCents += subBase;
      accCat.taxCents += taxBase;
      accCat.totalCents += totBase;

      accFourn.quantity += qteLigne;
      accFourn.subtotalCents += subBase;
      accFourn.taxCents += taxBase;
      accFourn.totalCents += totBase;

      achatsQteTotale += qteLigne;
      achatsSubtotalTotal += subBase;
      achatsTaxTotal += taxBase;
      achatsTtcTotal += totBase;
    }
  }

  const convertirArticles = (map: Map<string, AccumulateurArticle>): LigneRapportArticle[] =>
    finaliserPourcentages(
      Array.from(map.values())
        .map((a) => {
          const qte = arrondirQuantite(a.quantity);
          return {
            key: a.key,
            productId: a.productId,
            sku: a.sku,
            name: a.name,
            category: a.category,
            unit: a.unit,
            quantity: qte,
            documentCount: a.docIds.size,
            averageUnitPriceCents: qte !== 0 ? Math.round(a.subtotalCents / qte) : 0,
            subtotalCents: a.subtotalCents,
            taxCents: a.taxCents,
            totalCents: a.totalCents,
            sharePercent: 0,
          };
        })
        .sort((a, b) => b.subtotalCents - a.subtotalCents || b.totalCents - a.totalCents)
    );

  const convertirCategories = (map: Map<string, AccumulateurCategorie>): LigneRapportCategorie[] =>
    finaliserPourcentages(
      Array.from(map.values())
        .map((c) => ({
          key: c.key,
          category: c.category,
          itemCount: c.itemKeys.size,
          documentCount: c.docIds.size,
          quantity: arrondirQuantite(c.quantity),
          subtotalCents: c.subtotalCents,
          taxCents: c.taxCents,
          totalCents: c.totalCents,
          sharePercent: 0,
        }))
        .sort((a, b) => b.subtotalCents - a.subtotalCents || b.totalCents - a.totalCents)
    );

  const convertirTiers = (map: Map<string, AccumulateurTiers>): LigneRapportTiers[] =>
    finaliserPourcentages(
      Array.from(map.values())
        .map((t) => ({
          key: t.key,
          partyId: t.partyId,
          code: t.code,
          name: t.name,
          documentCount: t.docIds.size,
          invoiceCount: t.invoiceCount,
          posCount: t.posCount,
          creditNoteCount: t.creditNoteCount,
          quantity: arrondirQuantite(t.quantity),
          subtotalCents: t.subtotalCents,
          taxCents: t.taxCents,
          totalCents: t.totalCents,
          sharePercent: 0,
        }))
        .sort((a, b) => b.subtotalCents - a.subtotalCents || b.totalCents - a.totalCents)
    );

  return {
    sales: {
      summary: {
        documentCount: ventesDocIds.size,
        invoiceCount: ventesInvoiceCount,
        posCount: ventesPosCount,
        creditNoteCount: ventesCreditCount,
        quantityTotal: arrondirQuantite(ventesQteTotale),
        subtotalCents: ventesSubtotalTotal,
        taxCents: ventesTaxTotal,
        totalCents: ventesTtcTotal,
      },
      byItem: convertirArticles(ventesArticles),
      byCategory: convertirCategories(ventesCategories),
      byParty: convertirTiers(ventesClients),
    },
    purchases: {
      summary: {
        documentCount: achatsDocIds.size,
        invoiceCount: achatsInvoiceCount,
        posCount: achatsExpenseCount,
        creditNoteCount: achatsCreditCount,
        quantityTotal: arrondirQuantite(achatsQteTotale),
        subtotalCents: achatsSubtotalTotal,
        taxCents: achatsTaxTotal,
        totalCents: achatsTtcTotal,
      },
      byItem: convertirArticles(achatsArticles),
      byCategory: convertirCategories(achatsCategories),
      byParty: convertirTiers(achatsFournisseurs),
    },
  };
}

// ============================================================================
// MOTEUR ANALYTIQUE POS — CA, PANIER MOYEN, REMISES, CAISSIERS, MODES & Z
// ============================================================================

export interface OptionsAnalytiquePos {
  startDate?: string;
  endDate?: string;
  locationId?: string;
  costCenterId?: string;
  defaultCashierLabel?: string;
  methodLabels?: Record<string, string>;
}

export interface KpisAnalytiquePos {
  netSalesCents: number;
  grossSalesCents: number;
  ticketsCount: number;
  averageBasketCents: number;
  totalDiscountsCents: number;
  promoDiscountsCents: number;
  returnsCount: number;
  returnsCents: number;
  voidsCount: number;
  voidsCents: number;
  closedSessionsCount: number;
  cumulativeVarianceCents: number;
}

export interface LigneAnalytiqueCaissierPos {
  key: string;
  cashierName: string;
  ticketsCount: number;
  returnsCount: number;
  netSalesCents: number;
  averageBasketCents: number;
  discountsCents: number;
  returnsCents: number;
}

export interface LigneAnalytiqueModePaiementPos {
  method: string;
  label: string;
  count: number;
  totalCents: number;
  sharePct: number;
}

export interface ResultatAnalytiquePos {
  kpis: KpisAnalytiquePos;
  byCashier: LigneAnalytiqueCaissierPos[];
  byPaymentMethod: LigneAnalytiqueModePaiementPos[];
  zSessions: SessionCaissePOS[];
}

const LIBELLES_METHODES_DEFAUT: Record<string, string> = {
  especes: 'Espèces',
  carte: 'Carte bancaire',
  mobile_money: 'Mobile Money',
  virement: 'Virement',
  cheque: 'Chèque',
  credit_client: 'Crédit client',
};

function resoudreLibelleMethode(
  method: string,
  channelLabel?: string,
  methodLabels?: Record<string, string>
): string {
  const cle = String(method || 'especes').trim().toLowerCase();
  if (methodLabels?.[cle]) return methodLabels[cle];
  if (channelLabel && channelLabel.trim()) return channelLabel.trim();
  return LIBELLES_METHODES_DEFAUT[cle] || cle;
}

export function calculerAnalytiquePos(parametres: {
  salesDocuments: DocumentVente[];
  posSessions?: SessionCaissePOS[];
  options?: OptionsAnalytiquePos;
}): ResultatAnalytiquePos {
  const { salesDocuments = [], posSessions = [], options = {} } = parametres;
  const {
    startDate,
    endDate,
    locationId,
    costCenterId,
    defaultCashierLabel = 'Caissier',
    methodLabels,
  } = options;

  const tousIdsTicketsPos = new Set<string>();
  for (const doc of salesDocuments) {
    if (doc.type === 'recu_vente' || doc.customFields?.isPos === 'true') {
      tousIdsTicketsPos.add(doc.id);
    }
  }

  let grossSalesCents = 0;
  let ticketsCount = 0;
  let totalDiscountsCents = 0;
  let promoDiscountsCents = 0;
  let returnsCount = 0;
  let returnsCents = 0;
  let voidsCount = 0;
  let voidsCents = 0;

  const mapCaissiers = new Map<
    string,
    {
      key: string;
      cashierName: string;
      ticketsCount: number;
      returnsCount: number;
      netSalesCents: number;
      discountsCents: number;
      returnsCents: number;
    }
  >();

  const obtenirAccCaissier = (nomBrut?: string) => {
    const nom = (nomBrut || '').trim() || defaultCashierLabel;
    const key = nom.toLowerCase();
    let acc = mapCaissiers.get(key);
    if (!acc) {
      acc = {
        key,
        cashierName: nom,
        ticketsCount: 0,
        returnsCount: 0,
        netSalesCents: 0,
        discountsCents: 0,
        returnsCents: 0,
      };
      mapCaissiers.set(key, acc);
    }
    return acc;
  };

  const mapPaiements = new Map<
    string,
    { method: string; label: string; count: number; totalCents: number }
  >();

  const ajouterPaiement = (methodRaw: string, amountCents: number, channelLabel?: string) => {
    if (amountCents <= 0) return;
    const method = String(methodRaw || 'especes').trim().toLowerCase() || 'especes';
    const label = resoudreLibelleMethode(method, channelLabel, methodLabels);
    const prev = mapPaiements.get(method);
    if (prev) {
      prev.count += 1;
      prev.totalCents += amountCents;
    } else {
      mapPaiements.set(method, { method, label, count: 1, totalCents: amountCents });
    }
  };

  for (const doc of salesDocuments) {
    if (doc.status === 'brouillon') continue;
    if (!dansPlageDates(doc.date, startDate, endDate)) continue;
    if (locationId && (doc.locationId || '') !== locationId) continue;
    if (costCenterId && (doc.costCenterId || '') !== costCenterId) continue;

    const cf = doc.customFields || {};
    const estTicketPos = doc.type === 'recu_vente' || cf.isPos === 'true';
    const estRetourPos =
      doc.type === 'note_credit' &&
      (cf.isPosReturn === 'true' ||
        Boolean(cf.returnedFromDocId) ||
        Boolean(doc.convertedFromId && tousIdsTicketsPos.has(doc.convertedFromId)));

    if (!estTicketPos && !estRetourPos) continue;

    const taux = doc.exchangeRate || 1;
    const totalBase = convertirVersBase(doc.totalCents, taux);

    if (estTicketPos && doc.status === 'annulée') {
      voidsCount += 1;
      voidsCents += totalBase;
      continue;
    }

    if (estRetourPos) {
      if (doc.status === 'annulée') continue;
      returnsCount += 1;
      returnsCents += totalBase;
      const acc = obtenirAccCaissier(cf.cashierName);
      acc.returnsCount += 1;
      acc.returnsCents += totalBase;
      acc.netSalesCents -= totalBase;
      continue;
    }

    // Ticket POS valide
    ticketsCount += 1;
    grossSalesCents += totalBase;
    const discountBase = convertirVersBase(doc.discountTotalCents || 0, taux);
    const promoRaw = Number(cf.promoDiscountCents || 0);
    const promoBase = convertirVersBase(Number.isFinite(promoRaw) ? promoRaw : 0, taux);
    totalDiscountsCents += discountBase;
    promoDiscountsCents += promoBase;

    const acc = obtenirAccCaissier(cf.cashierName);
    acc.ticketsCount += 1;
    acc.netSalesCents += totalBase;
    acc.discountsCents += discountBase;

    // Ventilation des paiements (paiements fractionnés JSON ou méthode principale)
    let lignesPaiement: Array<{
      method?: string;
      channelLabel?: string;
      amountCents?: number;
      netAmountCents?: number;
    }> = [];
    const brutPayments = (cf as Record<string, unknown>).payments;
    if (Array.isArray(brutPayments)) {
      lignesPaiement = brutPayments as typeof lignesPaiement;
    } else if (typeof brutPayments === 'string' && brutPayments.trim()) {
      try {
        const parsed = JSON.parse(brutPayments);
        if (Array.isArray(parsed)) {
          lignesPaiement = parsed;
        }
      } catch {
        lignesPaiement = [];
      }
    }

    if (lignesPaiement.length > 0) {
      let resteRendu = Math.max(0, Number(cf.changeDueCents || 0));
      let sommeBaseAffectee = 0;
      const lignesNormalisees = lignesPaiement.map((p) => {
        const m = String(p.method || 'especes').trim().toLowerCase() || 'especes';
        let montantDoc = Number(p.netAmountCents ?? p.amountCents ?? 0);
        if (!Number.isFinite(montantDoc) || montantDoc < 0) montantDoc = 0;
        if (p.netAmountCents === undefined && m === 'especes' && resteRendu > 0) {
          const ded = Math.min(montantDoc, resteRendu);
          montantDoc -= ded;
          resteRendu -= ded;
        }
        const montantBase = convertirVersBase(montantDoc, taux);
        sommeBaseAffectee += montantBase;
        return { method: m, channelLabel: p.channelLabel, amountBase: montantBase };
      });
      for (const l of lignesNormalisees) {
        ajouterPaiement(l.method, l.amountBase, l.channelLabel);
      }
      if (totalBase - sommeBaseAffectee > 1) {
        ajouterPaiement('credit_client', totalBase - sommeBaseAffectee);
      }
    } else {
      const mPrincipale = String(cf.paymentMethod || 'especes').trim().toLowerCase() || 'especes';
      ajouterPaiement(mPrincipale, totalBase, cf.paymentChannelLabel);
    }
  }

  const netSalesCents = grossSalesCents - returnsCents;
  const averageBasketCents = ticketsCount > 0 ? Math.round(grossSalesCents / ticketsCount) : 0;

  const zSessions = (posSessions || [])
    .filter((s) => {
      const d = (s.closedAt || s.openedAt || '').slice(0, 10);
      return dansPlageDates(d, startDate, endDate);
    })
    .slice()
    .sort((a, b) => String(b.openedAt || '').localeCompare(String(a.openedAt || '')));

  const sessionsFermees = zSessions.filter((s) => s.status === 'fermee');
  const closedSessionsCount = sessionsFermees.length;
  const cumulativeVarianceCents = sessionsFermees.reduce(
    (sum, s) => sum + Number(s.varianceCents || 0),
    0
  );

  const byCashier: LigneAnalytiqueCaissierPos[] = Array.from(mapCaissiers.values())
    .map((c) => ({
      key: c.key,
      cashierName: c.cashierName,
      ticketsCount: c.ticketsCount,
      returnsCount: c.returnsCount,
      netSalesCents: c.netSalesCents,
      averageBasketCents: c.ticketsCount > 0 ? Math.round(c.netSalesCents / c.ticketsCount) : 0,
      discountsCents: c.discountsCents,
      returnsCents: c.returnsCents,
    }))
    .sort((a, b) => b.netSalesCents - a.netSalesCents || b.ticketsCount - a.ticketsCount);

  const totalPaiements = Array.from(mapPaiements.values()).reduce((s, p) => s + p.totalCents, 0);
  const byPaymentMethod: LigneAnalytiqueModePaiementPos[] = Array.from(mapPaiements.values())
    .map((p) => ({
      method: p.method,
      label: p.label,
      count: p.count,
      totalCents: p.totalCents,
      sharePct: totalPaiements > 0 ? Math.round((p.totalCents / totalPaiements) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.totalCents - a.totalCents);

  return {
    kpis: {
      netSalesCents,
      grossSalesCents,
      ticketsCount,
      averageBasketCents,
      totalDiscountsCents,
      promoDiscountsCents,
      returnsCount,
      returnsCents,
      voidsCount,
      voidsCents,
      closedSessionsCount,
      cumulativeVarianceCents,
    },
    byCashier,
    byPaymentMethod,
    zSessions,
  };
}
