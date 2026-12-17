// ============================================================================
// UTILITAIRES MÉTIER POS ENTERPRISE — LOTS 1 À 4
// Fonctions pures (arithmétique en centimes entiers) partagées entre l'UI,
// le cache hors-ligne et les tests unitaires.
// ============================================================================

import type {
  BalanceDeviseCaisse,
  ClientSegment,
  ConfigModePaiementPOS,
  GrilleTarifairePOS,
  LotStock,
  PreferencesNotifications,
  Produit,
  SessionCaissePOS,
} from '../types/comptabilite';

export const TAILLE_MAX_DATA_IMAGE_OCTETS = 700 * 1024;
const DATA_IMAGE_RASTER_RE =
  /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i;

/**
 * Valide et assainit une URL d'image produit (Lot 3).
 * Autorise uniquement `https://`, `http://` (sans identifiants intégrés) ou
 * `data:image/(png|jpeg|jpg|webp|gif);base64,...` (<= 700 Ko). Rejette SVG, scripts, etc.
 */
export function nettoyerUrlImageProduit(rawUrl?: string | null): string {
  const s = String(rawUrl ?? '').trim();
  if (!s) return '';
  if (/^data:/i.test(s)) {
    const m = DATA_IMAGE_RASTER_RE.exec(s);
    if (!m) return '';
    const octetsEstimes = Math.floor((m[2].length * 3) / 4);
    if (octetsEstimes > TAILLE_MAX_DATA_IMAGE_OCTETS) return '';
    return s;
  }
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    if (parsed.username || parsed.password) return '';
    if (!parsed.hostname) return '';
    return parsed.toString().slice(0, 2000);
  } catch {
    return '';
  }
}

export function estUrlImageProduitValide(rawUrl?: string | null): boolean {
  const s = String(rawUrl ?? '').trim();
  if (!s) return true;
  return nettoyerUrlImageProduit(s) !== '';
}

export function arrondirCentimes(valeur: number): number {
  if (!Number.isFinite(valeur)) return 0;
  return Math.round(valeur);
}

/**
 * Sélectionne automatiquement la grille tarifaire la plus pertinente pour un client
 * et une devise de ticket donnés.
 */
export function trouverGrilleTarifaireActive(params: {
  priceLists: GrilleTarifairePOS[];
  customerSegment?: ClientSegment | string | null;
  currency: string;
  dateIso?: string;
}): GrilleTarifairePOS | null {
  const { priceLists, customerSegment, currency, dateIso } = params;
  const seg = String(customerSegment || 'RETAIL').trim().toUpperCase();
  const cur = String(currency || 'USD').trim().toUpperCase();
  const refDate = (dateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);

  const eligibles = (priceLists || []).filter((pl) => {
    if (!pl || !pl.isActive) return false;
    if (pl.validFrom && refDate < pl.validFrom.slice(0, 10)) return false;
    if (pl.validTo && refDate > pl.validTo.slice(0, 10)) return false;
    const plSeg = String(pl.customerSegment || '').trim().toUpperCase();
    if (plSeg && plSeg !== seg) return false;
    return true;
  });

  if (eligibles.length === 0) return null;

  // Priorité : segment exact + devise exacte > segment exact > devise exacte > générique
  eligibles.sort((a, b) => {
    const score = (g: GrilleTarifairePOS) => {
      const gSeg = String(g.customerSegment || '').trim().toUpperCase();
      const gCur = String(g.currency || '').trim().toUpperCase();
      return (gSeg === seg ? 4 : gSeg === '' ? 1 : 0) + (gCur === cur ? 2 : 0);
    };
    return score(b) - score(a);
  });

  return eligibles[0] || null;
}

/**
 * Calcule le prix unitaire d'un article POS en devise de transaction (Lots 1 & 2) :
 * - Priorité 1 : tarif spécifique `itemPrices[productId]` de la grille (converti vers `txCurrency`).
 * - Priorité 2 : prix catalogue converti vers `txCurrency`, puis remise % de la grille.
 */
export function calculerPrixLignePOS(params: {
  catalogPriceCents: number;
  priceList?: GrilleTarifairePOS | null;
  productId?: string;
  fxTxToBase: number;
  fxPriceListToBase?: number;
}): { unitPriceCents: number; fromPriceList: boolean } {
  const fxTx = params.fxTxToBase > 0 ? params.fxTxToBase : 1;
  const catalogTx = Math.max(0, arrondirCentimes(params.catalogPriceCents / fxTx));
  const pl = params.priceList;
  if (!pl || !pl.isActive) {
    return { unitPriceCents: catalogTx, fromPriceList: false };
  }

  const fxPl =
    params.fxPriceListToBase && params.fxPriceListToBase > 0
      ? params.fxPriceListToBase
      : fxTx;
  const pid = String(params.productId || '').trim();
  const prixSpecifique =
    pid && pl.itemPrices && typeof pl.itemPrices[pid] === 'number'
      ? pl.itemPrices[pid]
      : undefined;

  if (typeof prixSpecifique === 'number' && prixSpecifique >= 0) {
    const conv = arrondirCentimes((prixSpecifique * fxPl) / fxTx);
    return { unitPriceCents: Math.max(0, conv), fromPriceList: true };
  }

  const discPct = Math.min(100, Math.max(0, Number(pl.discountPercent || 0)));
  if (discPct > 0) {
    const remise = arrondirCentimes((catalogTx * discPct) / 100);
    return { unitPriceCents: Math.max(0, catalogTx - remise), fromPriceList: true };
  }

  return { unitPriceCents: catalogTx, fromPriceList: false };
}

/**
 * Calcule l'utilisation et l'acquisition des points de fidélité (Lot 2).
 * - 1 point utilisé = 1,00 unité en devise de base (= 100 centimes base).
 * - 1 point gagné par tranche de 100,00 unités en devise de base payées (= 10 000 cts base).
 * - Le client comptoir générique (`CPT-POS`) est toujours exclu.
 */
export function calculerFidelitePOS(params: {
  netRemainingTxCents: number;
  requestedPoints: number;
  availablePoints: number;
  fxTxToBase: number;
  paidTxCents: number;
  isWalkIn: boolean;
}): {
  pointsUsed: number;
  discountTxCents: number;
  pointsEarned: number;
} {
  if (params.isWalkIn) {
    return { pointsUsed: 0, discountTxCents: 0, pointsEarned: 0 };
  }
  const fx = params.fxTxToBase > 0 ? params.fxTxToBase : 1;
  const resteNetTx = Math.max(0, arrondirCentimes(params.netRemainingTxCents));
  const resteNetBase = arrondirCentimes(resteNetTx * fx);
  const maxPointsParPanier = Math.floor(resteNetBase / 100);
  const req = Math.max(0, Math.floor(Number(params.requestedPoints || 0)));
  const dispo = Math.max(0, Math.floor(Number(params.availablePoints || 0)));
  const pointsUsed = Math.min(req, dispo, maxPointsParPanier);
  const discountTxCents =
    pointsUsed > 0 ? Math.min(resteNetTx, arrondirCentimes((pointsUsed * 100) / fx)) : 0;

  const paidBase = Math.max(0, arrondirCentimes(Math.max(0, params.paidTxCents) * fx));
  const pointsEarned = Math.floor(paidBase / 10_000);
  return { pointsUsed, discountTxCents, pointsEarned };
}

/**
 * Calcule l'ajustement proportionnel des points de fidélité lors d'un retour ou d'une annulation.
 */
export function calculerRemboursementFidelite(params: {
  origEarned: number;
  origRedeemed: number;
  alreadyReversed?: number;
  alreadyRestored?: number;
  returnTotalCents: number;
  origTotalCents: number;
}): {
  pointsReversed: number;
  pointsRestored: number;
} {
  const origEarned = Math.max(0, Math.floor(params.origEarned || 0));
  const origRedeemed = Math.max(0, Math.floor(params.origRedeemed || 0));
  const alreadyReversed = Math.max(0, Math.floor(params.alreadyReversed || 0));
  const alreadyRestored = Math.max(0, Math.floor(params.alreadyRestored || 0));
  if (params.origTotalCents <= 0 || params.returnTotalCents <= 0) {
    return { pointsReversed: 0, pointsRestored: 0 };
  }
  const ratio = Math.min(1, params.returnTotalCents / params.origTotalCents);
  const targetRev = Math.min(origEarned - alreadyReversed, Math.round(origEarned * ratio));
  const targetRest = Math.min(origRedeemed - alreadyRestored, Math.round(origRedeemed * ratio));
  return {
    pointsReversed: Math.max(0, targetRev),
    pointsRestored: Math.max(0, targetRest),
  };
}

/**
 * Sélectionne les lots FEFO (First-Expired, First-Out) non expirés pour une quantité demandée (Lot 4).
 */
export function selectionnerLotsFEFO(
  lots: LotStock[],
  qtyRequested: number,
  options?: { warehouseId?: string | null; batchNumber?: string | null; dateRef?: string }
): {
  allocations: Array<{ lotId: string; batchNumber: string; qty: number; expiryDate?: string | null }>;
  remainingUnallocated: number;
} {
  const reqQty = Math.max(0, Number(qtyRequested || 0));
  if (reqQty <= 0) return { allocations: [], remainingUnallocated: 0 };
  const refDate = (options?.dateRef || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const whId = options?.warehouseId ? String(options.warehouseId) : '';
  const batchReq = options?.batchNumber ? String(options.batchNumber).trim().toLowerCase() : '';

  const candidats = (lots || [])
    .filter((l) => Number(l.qty || 0) > 0)
    .filter((l) => !l.expiryDate || l.expiryDate.slice(0, 10) >= refDate)
    .filter((l) => (!whId ? true : !l.warehouseId || String(l.warehouseId) === whId))
    .filter((l) => (!batchReq ? true : String(l.batchNumber || '').trim().toLowerCase() === batchReq))
    .sort((a, b) => {
      const aWhMatch = whId && String(a.warehouseId || '') === whId ? 0 : 1;
      const bWhMatch = whId && String(b.warehouseId || '') === whId ? 0 : 1;
      if (aWhMatch !== bWhMatch) return aWhMatch - bWhMatch;
      const ea = a.expiryDate ? a.expiryDate.slice(0, 10) : '9999-12-31';
      const eb = b.expiryDate ? b.expiryDate.slice(0, 10) : '9999-12-31';
      if (ea !== eb) return ea.localeCompare(eb);
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });

  let reste = reqQty;
  const allocations: Array<{
    lotId: string;
    batchNumber: string;
    qty: number;
    expiryDate?: string | null;
  }> = [];
  for (const lot of candidats) {
    if (reste <= 0) break;
    const take = Math.min(Number(lot.qty || 0), reste);
    if (take > 0) {
      allocations.push({
        lotId: lot.id,
        batchNumber: lot.batchNumber,
        qty: Number(take.toFixed(4)),
        expiryDate: lot.expiryDate ?? null,
      });
      reste = Number((reste - take).toFixed(4));
    }
  }

  return { allocations, remainingUnallocated: Math.max(0, reste) };
}

/**
 * Met à jour de manière immuable la balance multi-devises d'une session de caisse (Lot 1).
 */
export function appliquerDeltaBalanceDevise(
  balances: Record<string, BalanceDeviseCaisse> | undefined,
  currency: string,
  deltas: Partial<
    Pick<
      BalanceDeviseCaisse,
      | 'openingFloatCents'
      | 'cashSalesCents'
      | 'otherSalesCents'
      | 'refundsCashCents'
      | 'cashInCents'
      | 'cashOutCents'
      | 'cashTransfersInCents'
      | 'cashTransfersOutCents'
    >
  >
): Record<string, BalanceDeviseCaisse> {
  const cur = String(currency || 'USD').trim().toUpperCase().slice(0, 3) || 'USD';
  const baseMap: Record<string, BalanceDeviseCaisse> = { ...(balances || {}) };
  const prev: BalanceDeviseCaisse = baseMap[cur] || {
    openingFloatCents: 0,
    cashSalesCents: 0,
    otherSalesCents: 0,
    refundsCashCents: 0,
    cashInCents: 0,
    cashOutCents: 0,
    cashTransfersInCents: 0,
    cashTransfersOutCents: 0,
    expectedCashCents: 0,
  };

  const next: BalanceDeviseCaisse = {
    ...prev,
    openingFloatCents: prev.openingFloatCents + arrondirCentimes(deltas.openingFloatCents || 0),
    cashSalesCents: prev.cashSalesCents + arrondirCentimes(deltas.cashSalesCents || 0),
    otherSalesCents: prev.otherSalesCents + arrondirCentimes(deltas.otherSalesCents || 0),
    refundsCashCents: prev.refundsCashCents + arrondirCentimes(deltas.refundsCashCents || 0),
    cashInCents: prev.cashInCents + arrondirCentimes(deltas.cashInCents || 0),
    cashOutCents: prev.cashOutCents + arrondirCentimes(deltas.cashOutCents || 0),
    cashTransfersInCents: prev.cashTransfersInCents + arrondirCentimes(deltas.cashTransfersInCents || 0),
    cashTransfersOutCents: prev.cashTransfersOutCents + arrondirCentimes(deltas.cashTransfersOutCents || 0),
    expectedCashCents: 0,
  };
  next.expectedCashCents =
    next.openingFloatCents +
    next.cashSalesCents +
    next.cashInCents +
    next.cashTransfersInCents -
    next.refundsCashCents -
    next.cashOutCents -
    next.cashTransfersOutCents;

  baseMap[cur] = next;
  return baseMap;
}

/**
 * Calcule le masquage/dévoilement de clôture aveugle Z (Lot 4).
 */
export function calculerEcartClotureZ(params: {
  countedCashCents?: number | null;
  expectedCashCents?: number | null;
  blindClose?: boolean;
  status: 'ouverte' | 'fermee';
}): {
  expectedCashHidden: boolean;
  displayedExpectedCashCents: number | null;
  varianceCents: number | null;
} {
  const hidden = Boolean(params.blindClose) && params.status === 'ouverte';
  if (hidden) {
    return {
      expectedCashHidden: true,
      displayedExpectedCashCents: null,
      varianceCents: null,
    };
  }
  const exp = typeof params.expectedCashCents === 'number' ? params.expectedCashCents : 0;
  const variance =
    typeof params.countedCashCents === 'number'
      ? arrondirCentimes(params.countedCashCents - exp)
      : null;
  return {
    expectedCashHidden: false,
    displayedExpectedCashCents: exp,
    varianceCents: variance,
  };
}

export const MODES_PAIEMENT_POS_DEFAUT: ConfigModePaiementPOS[] = [
  { method: 'especes', label: 'Espèces', isEnabled: true, requiresReference: false, feePercent: 0 },
  { method: 'carte', label: 'Carte', isEnabled: true, requiresReference: false, feePercent: 0 },
  { method: 'mobile_money', label: 'Mobile Money', isEnabled: true, requiresReference: false, feePercent: 0 },
  { method: 'virement', label: 'Virement', isEnabled: true, requiresReference: true, feePercent: 0 },
  { method: 'cheque', label: 'Chèque', isEnabled: true, requiresReference: true, feePercent: 0 },
  { method: 'credit_client', label: 'Crédit client', isEnabled: true, requiresReference: false, feePercent: 0 },
];

export function normaliserModesPaiementPOS(
  config?: ConfigModePaiementPOS[] | null
): ConfigModePaiementPOS[] {
  const map = new Map<string, ConfigModePaiementPOS>();
  for (const def of MODES_PAIEMENT_POS_DEFAUT) {
    map.set(def.method, { ...def });
  }
  for (const item of config || []) {
    if (!item || !item.method) continue;
    const method = String(item.method).trim().toLowerCase();
    const prev = map.get(method);
    map.set(method, {
      method,
      label: String(item.label || prev?.label || method).trim() || method,
      isEnabled: method === 'especes' ? true : Boolean(item.isEnabled),
      requiresReference: Boolean(item.requiresReference),
      feePercent: Number.isFinite(Number(item.feePercent))
        ? Math.max(0, Math.min(50, Math.round(Number(item.feePercent) * 100) / 100))
        : prev?.feePercent ?? 0,
    });
  }
  return Array.from(map.values());
}

export const PREFERENCES_NOTIFICATIONS_DEFAUT: PreferencesNotifications = {
  stockAlerts: true,
  cashDiscrepancyAlerts: true,
  purchasingAlerts: true,
  overdueAlerts: true,
  bankAlerts: true,
  hrTaxAlerts: true,
};

export function normaliserPreferencesNotifications(
  prefs?: Partial<PreferencesNotifications> | null
): PreferencesNotifications {
  return {
    stockAlerts: prefs?.stockAlerts !== false,
    cashDiscrepancyAlerts: prefs?.cashDiscrepancyAlerts !== false,
    purchasingAlerts: prefs?.purchasingAlerts !== false,
    overdueAlerts: prefs?.overdueAlerts !== false,
    bankAlerts: prefs?.bankAlerts !== false,
    hrTaxAlerts: prefs?.hrTaxAlerts !== false,
  };
}

export function calculerPrixGroupeAvecPourcentage(
  salePriceCents: number,
  percent: number
): number {
  const base = Math.max(0, Math.round(Number(salePriceCents || 0)));
  if (!Number.isFinite(percent)) return base;
  const pct = Math.max(-90, Math.min(500, percent));
  return Math.max(0, Math.round(base * (1 + pct / 100)));
}

export function peutReconcilierSessionZ(
  session: Pick<SessionCaissePOS, 'status' | 'reconciledAt'>,
  userRole: string,
  isSuperuser = false
): boolean {
  if (!session || session.status !== 'fermee' || Boolean(session.reconciledAt)) {
    return false;
  }
  if (isSuperuser) return true;
  return ['Propriétaire', 'Administrateur', 'Comptable', 'Gestionnaire de ventes'].includes(
    String(userRole || '')
  );
}

export interface LigneValorisationStock {
  productId: string;
  sku: string;
  name: string;
  category: string;
  brand: string;
  unit: string;
  stockQty: number;
  reservedQty: number;
  availableQty: number;
  reorderPoint: number;
  unitCostCents: number;
  totalValueCents: number;
  potentialRevenueCents: number;
  status: 'ok' | 'bas' | 'rupture';
}

export interface LigneLotExpiration {
  lotId: string;
  productId: string;
  productName: string;
  sku: string;
  batchNumber: string;
  qty: number;
  expiryDate: string;
  daysRemaining: number;
  valueCents: number;
  severity: 'expire' | 'bientot' | 'valide';
}

export interface ResumeValorisationStocks {
  totalTrackedCount: number;
  totalStockUnits: number;
  totalReservedUnits: number;
  totalAvailableUnits: number;
  totalCostValueCents: number;
  totalRetailValueCents: number;
  lowStockCount: number;
  outOfStockCount: number;
  expiredLotsCount: number;
  expiringSoonLotsCount: number;
  items: LigneValorisationStock[];
  byCategory: Array<{
    category: string;
    productCount: number;
    stockUnits: number;
    totalValueCents: number;
    sharePercent: number;
  }>;
  byBrand: Array<{
    brand: string;
    productCount: number;
    stockUnits: number;
    totalValueCents: number;
  }>;
  expiringLots: LigneLotExpiration[];
}

export function calculerValorisationStocksEtFefo(params: {
  products: Produit[];
  stockBatches?: LotStock[];
  asOfDateIso?: string;
  uncategorizedLabel?: string;
  noBrandLabel?: string;
}): ResumeValorisationStocks {
  const refIso = (params.asOfDateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const refMs = Date.parse(`${refIso}T00:00:00Z`);
  const catFallback = params.uncategorizedLabel || 'Non catégorisé';
  const brandFallback = params.noBrandLabel || 'Sans marque';

  const suivis = (params.products || []).filter(
    (p) => p && p.trackInventory && p.type !== 'service' && p.isActive !== false
  );

  const items: LigneValorisationStock[] = [];
  let totalStockUnits = 0;
  let totalReservedUnits = 0;
  let totalAvailableUnits = 0;
  let totalCostValueCents = 0;
  let totalRetailValueCents = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;

  const catMap = new Map<string, { productCount: number; stockUnits: number; totalValueCents: number }>();
  const brandMap = new Map<string, { productCount: number; stockUnits: number; totalValueCents: number }>();

  for (const p of suivis) {
    const qty = Number(p.stockQty || 0);
    const reserved = Math.max(0, Number(p.reservedQty || 0));
    const available = Math.max(0, Number((qty - reserved).toFixed(3)));
    const unitCost = Math.max(0, Math.round(Number(p.purchaseCostCents || 0)));
    const salePrice = Math.max(0, Math.round(Number(p.salePriceCents || 0)));
    const valCost = Math.round(Math.max(0, qty) * unitCost);
    const valRetail = Math.round(Math.max(0, qty) * salePrice);
    const reorder = Math.max(0, Number(p.reorderPoint || 0));
    const status: LigneValorisationStock['status'] =
      available <= 0 ? 'rupture' : qty <= reorder ? 'bas' : 'ok';

    if (status === 'rupture') outOfStockCount += 1;
    else if (status === 'bas') lowStockCount += 1;

    totalStockUnits += qty;
    totalReservedUnits += reserved;
    totalAvailableUnits += available;
    totalCostValueCents += valCost;
    totalRetailValueCents += valRetail;

    const cat = String(p.category || '').trim() || catFallback;
    const brand = String(p.brand || '').trim() || brandFallback;

    items.push({
      productId: p.id,
      sku: p.sku,
      name: p.name,
      category: cat,
      brand,
      unit: p.unit || 'Pièce',
      stockQty: qty,
      reservedQty: reserved,
      availableQty: available,
      reorderPoint: reorder,
      unitCostCents: unitCost,
      totalValueCents: valCost,
      potentialRevenueCents: valRetail,
      status,
    });

    const prevCat = catMap.get(cat) || { productCount: 0, stockUnits: 0, totalValueCents: 0 };
    catMap.set(cat, {
      productCount: prevCat.productCount + 1,
      stockUnits: prevCat.stockUnits + qty,
      totalValueCents: prevCat.totalValueCents + valCost,
    });

    const prevBrand = brandMap.get(brand) || { productCount: 0, stockUnits: 0, totalValueCents: 0 };
    brandMap.set(brand, {
      productCount: prevBrand.productCount + 1,
      stockUnits: prevBrand.stockUnits + qty,
      totalValueCents: prevBrand.totalValueCents + valCost,
    });
  }

  items.sort((a, b) => b.totalValueCents - a.totalValueCents);

  const byCategory = Array.from(catMap.entries())
    .map(([category, v]) => ({
      category,
      ...v,
      sharePercent:
        totalCostValueCents > 0 ? Math.round((v.totalValueCents / totalCostValueCents) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.totalValueCents - a.totalValueCents);

  const byBrand = Array.from(brandMap.entries())
    .map(([brand, v]) => ({ brand, ...v }))
    .sort((a, b) => b.totalValueCents - a.totalValueCents);

  const prodById = new Map<string, Produit>();
  for (const p of params.products || []) prodById.set(p.id, p);

  const expiringLots: LigneLotExpiration[] = [];
  let expiredLotsCount = 0;
  let expiringSoonLotsCount = 0;

  for (const lot of params.stockBatches || []) {
    if (!lot || Number(lot.qty || 0) <= 0 || !lot.expiryDate) continue;
    const expIso = String(lot.expiryDate).slice(0, 10);
    const expMs = Date.parse(`${expIso}T00:00:00Z`);
    if (!Number.isFinite(expMs) || !Number.isFinite(refMs)) continue;
    const daysRemaining = Math.round((expMs - refMs) / 86_400_000);
    const severity: LigneLotExpiration['severity'] =
      daysRemaining < 0 ? 'expire' : daysRemaining <= 30 ? 'bientot' : 'valide';
    if (severity === 'expire') expiredLotsCount += 1;
    else if (severity === 'bientot') expiringSoonLotsCount += 1;

    const p = prodById.get(lot.productId);
    const unitCost = Math.max(0, Math.round(Number(lot.unitCostCents || p?.purchaseCostCents || 0)));
    expiringLots.push({
      lotId: lot.id,
      productId: lot.productId,
      productName: p?.name || lot.productId,
      sku: p?.sku || '—',
      batchNumber: lot.batchNumber,
      qty: Number(lot.qty || 0),
      expiryDate: expIso,
      daysRemaining,
      valueCents: Math.round(Number(lot.qty || 0) * unitCost),
      severity,
    });
  }

  expiringLots.sort((a, b) => a.daysRemaining - b.daysRemaining);

  return {
    totalTrackedCount: suivis.length,
    totalStockUnits: Number(totalStockUnits.toFixed(3)),
    totalReservedUnits: Number(totalReservedUnits.toFixed(3)),
    totalAvailableUnits: Number(totalAvailableUnits.toFixed(3)),
    totalCostValueCents,
    totalRetailValueCents,
    lowStockCount,
    outOfStockCount,
    expiredLotsCount,
    expiringSoonLotsCount,
    items,
    byCategory,
    byBrand,
    expiringLots,
  };
}

