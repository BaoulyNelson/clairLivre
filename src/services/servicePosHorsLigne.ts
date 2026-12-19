// ============================================================================
// SERVICE CAISSE (POS) HORS-LIGNE, IMPRESSION THERMIQUE (58/80mm) & BIP USB
// ============================================================================
// NOTE: Aucun window.open / window.alert / document.write / innerHTML.
// L'impression thermique utilise un conteneur DOM @media print synchrone.
// ============================================================================

import JsBarcode from 'jsbarcode';
import type {
  BalanceDeviseCaisse,
  Client,
  CodeDevise,
  CompteBancaire,
  Entrepot,
  GrilleTarifairePOS,
  LotStock,
  PosteCaissePOS,
  Produit,
  PromotionPOS,
  TauxChange,
  TauxTaxe,
} from '../types/comptabilite';
import { formaterMontant } from '../utilitaires/monnaie';

export type MethodePaiementPos =
  | 'especes'
  | 'carte'
  | 'mobile_money'
  | 'virement'
  | 'cheque'
  | 'credit_client';
export type LargeurPapierThermique = 58 | 80;

export interface LigneVentePosPayload {
  productId?: string;
  variantId?: string;
  variantLabel?: string;
  batchNumber?: string;
  serialNumbers?: string[];
  sku?: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  originalUnitPriceCents?: number;
  priceOverridden?: boolean;
  discountPercent: number;
  taxRateId?: string;
  taxRatePercent?: number;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
}

export interface LignePaiementPosPayload {
  method: MethodePaiementPos;
  channelLabel?: string;
  currency: CodeDevise | string;
  exchangeRate?: number;
  originalAmountCents: number;
  amountCents: number;
  reference?: string;
  bankAccountId?: string;
}

export interface VentePosPayload {
  posTxId: string;
  occurredAt: string;
  date: string;
  txCurrency?: CodeDevise | string;
  exchangeRate?: number;
  customerId?: string;
  customerName: string;
  priceListId?: string;
  loyaltyPointsRedeemed?: number;
  paymentMethod: MethodePaiementPos;
  paymentChannelLabel: string;
  bankAccountId?: string;
  sessionId?: string;
  cartDiscountPercent: number;
  promoCode?: string;
  promoDiscountCents?: number;
  amountTenderedCents: number;
  payments?: LignePaiementPosPayload[];
  notes?: string;
  lines: LigneVentePosPayload[];
}

export interface TicketPosDonnees {
  documentId?: string;
  posTxId: string;
  orderNumber?: string;
  receiptNumber: string;
  occurredAt: string;
  date: string;
  companyName: string;
  companyLogoDataUrl?: string;
  companyAddress?: string;
  companyPhone?: string;
  companyEmail?: string;
  companyNif?: string;
  cashierName: string;
  stationCode?: string;
  registerName?: string;
  customerName: string;
  priceListName?: string;
  transactionStatusLabel?: string;
  currency: CodeDevise | string;
  lines: LigneVentePosPayload[];
  itemCount?: number;
  subtotalCents: number;
  discountTotalCents: number;
  promoCode?: string;
  promoDiscountCents?: number;
  loyaltyPointsRedeemed?: number;
  loyaltyDiscountCents?: number;
  loyaltyPointsEarned?: number;
  taxTotalCents: number;
  totalCents: number;
  paidCents?: number;
  creditBalanceCents?: number;
  paymentMethod: MethodePaiementPos;
  paymentChannelLabel: string;
  payments?: LignePaiementPosPayload[];
  amountTenderedCents: number;
  changeDueCents: number;
  returnPolicyLines?: string[];
  barcodeValue?: string;
  isOfflinePending?: boolean;
}

export interface ConflictDetailPOS {
  serverMessage: string;
  code?: string;
  capturedAt: string;
  localState: {
    totalCents: number;
    currency: string;
    customerName: string;
    itemsCount: number;
    paymentMethod: string;
  };
  serverState?: Record<string, unknown>;
}

export interface VentePosEnAttente {
  posTxId: string;
  companyId: string;
  localReceiptNumber: string;
  createdAt: string;
  payload: VentePosPayload;
  ticket: TicketPosDonnees;
  retryCount: number;
  lastError?: string;
  conflictStatus?: 'PENDING' | 'CONFLICT' | 'RESOLVED';
  conflictCode?: string;
  conflictDetail?: ConflictDetailPOS;
}

export interface LignePanierEnAttentePOS {
  id: string;
  productId?: string;
  variantId?: string;
  variantLabel?: string;
  batchNumber?: string;
  serialNumbers?: string[];
  sku?: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  baseUnitPriceCents?: number;
  priceOverridden?: boolean;
  discountPercent: number;
  taxRateId: string;
  taxRatePercent: number;
  trackInventory: boolean;
  availableStock: number;
}

export interface PanierEnAttentePOS {
  id: string;
  companyId: string;
  label: string;
  createdAt: string;
  customerId: string;
  customerName?: string;
  txCurrency?: string;
  priceListId?: string;
  loyaltyPointsRedeemed?: number;
  cartDiscountPercent: number;
  promoCode?: string;
  notes?: string;
  lines: LignePanierEnAttentePOS[];
}

export interface SnapshotOperationnelPOS {
  companyId: string;
  currency: CodeDevise | string;
  products: Produit[];
  customers: Client[];
  priceLists: GrilleTarifairePOS[];
  promotions: PromotionPOS[];
  exchangeRates: TauxChange[];
  registers: PosteCaissePOS[];
  stockBatches: LotStock[];
  warehouses: Entrepot[];
  bankAccounts: CompteBancaire[];
  taxRates: TauxTaxe[];
  updatedAt: string;
}

export interface LibellesTicketThermique {
  recuVente: string;
  rapportZ: string;
  numero: string;
  commande: string;
  statutCloture: string;
  date: string;
  caissier: string;
  station: string;
  client: string;
  nbArticles: string;
  article: string;
  qte: string;
  total: string;
  sousTotal: string;
  remise: string;
  promoLabel?: string;
  taxe: string;
  netAPayer: string;
  paiement: string;
  remis: string;
  rendu: string;
  soldeCredit?: string;
  refLabel?: string;
  horsLigneNote: string;
  politiqueRetourDelai: string;
  politiqueRetourNote: string;
  codeBarresPrefix: string;
  merci: string;
  nbTickets: string;
  totalBrut: string;
  ventilation: string;
  entreesCaisse?: string;
  sortiesCaisse?: string;
  transfertsCaisse?: string;
  especeAttendu?: string;
  nif: string;
  loyaltyRedeemedLabel?: string;
  loyaltyEarnedLabel?: string;
  priceListLabel?: string;
  batchLabel?: string;
  serialsLabel?: string;
  registerLabel?: string;
  blindCloseZNotice?: string;
  countedCashLabel?: string;
  varianceLabel?: string;
  multiCurrencyDrawerLabel?: string;
}

const PREFIXE_FILE_POS = 'clairlivre_pos_queue_v1_';
const PREFIXE_PANIERS_ATTENTE_POS = 'clairlivre_pos_held_carts_v1_';
const CLE_PREFS_POS = 'clairlivre_pos_prefs_v1';

export interface PreferencesPos {
  paperWidth: LargeurPapierThermique;
  beepEnabled: boolean;
}

export function lirePreferencesPos(): PreferencesPos {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { paperWidth: 80, beepEnabled: true };
    }
    const brut = window.localStorage.getItem(CLE_PREFS_POS);
    if (!brut) return { paperWidth: 80, beepEnabled: true };
    const parsed = JSON.parse(brut) as Partial<PreferencesPos>;
    return {
      paperWidth: parsed.paperWidth === 58 ? 58 : 80,
      beepEnabled: parsed.beepEnabled !== false,
    };
  } catch {
    return { paperWidth: 80, beepEnabled: true };
  }
}

export function sauvegarderPreferencesPos(prefs: PreferencesPos): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(CLE_PREFS_POS, JSON.stringify(prefs));
  } catch {
    // Quota plein ou mode navigation privée : ignorer silencieusement
  }
}

export function genererIdTransactionPos(): string {
  const horo = Date.now().toString(36);
  const alea = Math.random().toString(36).slice(2, 8);
  return `pos_${horo}_${alea}`;
}

export function genererNumeroTicketHorsLigne(): string {
  const suffixe = String(Date.now()).slice(-6);
  return `POS-OFF-${suffixe}`;
}

const PREFIXE_CACHE_OP_POS = 'clairlivre_pos_opcache_v2_';
const IDB_NOM_BASE_POS = 'clairlivre_pos_offline_v1';
const IDB_VERSION_POS = 2;
const IDB_STORE_QUEUE = 'queue';
const IDB_STORE_HELD_CARTS = 'heldCarts';
const IDB_STORE_OPERATIONAL_CACHE = 'operationalCache';

const cacheQueuePosMemoire = new Map<string, VentePosEnAttente[]>();
const cacheHeldCartsMemoire = new Map<string, PanierEnAttentePOS[]>();
const cacheOpPosMemoire = new Map<string, SnapshotOperationnelPOS>();

function cleEntreprise(companyId: string): string {
  return `${PREFIXE_FILE_POS}${companyId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

function clePaniersAttente(companyId: string): string {
  return `${PREFIXE_PANIERS_ATTENTE_POS}${companyId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

function cleCacheOperationnel(companyId: string): string {
  return `${PREFIXE_CACHE_OP_POS}${companyId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

function obtenirIndexedDb(): IDBFactory | null {
  try {
    if (typeof window !== 'undefined' && window.indexedDB) {
      return window.indexedDB;
    }
    if (typeof globalThis !== 'undefined' && (globalThis as { indexedDB?: IDBFactory }).indexedDB) {
      return (globalThis as { indexedDB?: IDBFactory }).indexedDB || null;
    }
    return null;
  } catch {
    return null;
  }
}

function ouvrirBasePosIdb(): Promise<IDBDatabase | null> {
  const idb = obtenirIndexedDb();
  if (!idb) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = idb.open(IDB_NOM_BASE_POS, IDB_VERSION_POS);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE_QUEUE)) {
          db.createObjectStore(IDB_STORE_QUEUE);
        }
        if (!db.objectStoreNames.contains(IDB_STORE_HELD_CARTS)) {
          db.createObjectStore(IDB_STORE_HELD_CARTS);
        }
        if (!db.objectStoreNames.contains(IDB_STORE_OPERATIONAL_CACHE)) {
          db.createObjectStore(IDB_STORE_OPERATIONAL_CACHE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function lireStorePosIdb<T>(storeName: string, companyId: string): Promise<T[] | null> {
  const db = await ouvrirBasePosIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.get(companyId);
      req.onsuccess = () => {
        db.close();
        resolve(Array.isArray(req.result) ? (req.result as T[]) : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function ecrireStorePosIdb<T>(storeName: string, companyId: string, valeur: T[]): Promise<boolean> {
  const db = await ouvrirBasePosIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      if (valeur.length === 0) {
        store.delete(companyId);
      } else {
        store.put(valeur, companyId);
      }
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

function lireLocalStorageVentes(companyId: string): VentePosEnAttente[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const brut = window.localStorage.getItem(cleEntreprise(companyId));
    if (!brut) return [];
    const parsed = JSON.parse(brut);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is VentePosEnAttente =>
        Boolean(item && typeof item === 'object' && typeof item.posTxId === 'string' && item.payload)
    );
  } catch {
    return [];
  }
}

function lireLocalStoragePaniers(companyId: string): PanierEnAttentePOS[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const brut = window.localStorage.getItem(clePaniersAttente(companyId));
    if (!brut) return [];
    const parsed = JSON.parse(brut);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PanierEnAttentePOS =>
        Boolean(item && typeof item === 'object' && typeof item.id === 'string' && Array.isArray(item.lines))
    );
  } catch {
    return [];
  }
}

export async function hydraterStockagePosHorsLigne(companyId: string): Promise<{
  queue: VentePosEnAttente[];
  heldCarts: PanierEnAttentePOS[];
  storageBackend: 'indexeddb' | 'localstorage';
}> {
  if (!companyId) {
    return { queue: [], heldCarts: [], storageBackend: 'localstorage' };
  }
  const lsQueue = lireLocalStorageVentes(companyId);
  const lsCarts = lireLocalStoragePaniers(companyId);
  const idbQueue = await lireStorePosIdb<VentePosEnAttente>(IDB_STORE_QUEUE, companyId);
  const idbCarts = await lireStorePosIdb<PanierEnAttentePOS>(IDB_STORE_HELD_CARTS, companyId);

  const hasIdb = Boolean(obtenirIndexedDb());
  let queueFinal = idbQueue ?? lsQueue;
  let cartsFinal = idbCarts ?? lsCarts;

  // Fusion / migration transparente depuis localStorage vers IndexedDB lors du premier passage
  if (hasIdb) {
    if (lsQueue.length > 0 && (!idbQueue || idbQueue.length === 0)) {
      queueFinal = lsQueue;
      await ecrireStorePosIdb(IDB_STORE_QUEUE, companyId, queueFinal);
    }
    if (lsCarts.length > 0 && (!idbCarts || idbCarts.length === 0)) {
      cartsFinal = lsCarts;
      await ecrireStorePosIdb(IDB_STORE_HELD_CARTS, companyId, cartsFinal);
    }
  }

  cacheQueuePosMemoire.set(companyId, queueFinal);
  cacheHeldCartsMemoire.set(companyId, cartsFinal);
  ecrireVentesPosEnAttente(companyId, queueFinal, false);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (cartsFinal.length === 0) window.localStorage.removeItem(clePaniersAttente(companyId));
      else window.localStorage.setItem(clePaniersAttente(companyId), JSON.stringify(cartsFinal));
    }
  } catch {
    // Ignorer
  }

  return {
    queue: queueFinal,
    heldCarts: cartsFinal,
    storageBackend: hasIdb ? 'indexeddb' : 'localstorage',
  };
}

export function listerVentesPosEnAttente(companyId: string): VentePosEnAttente[] {
  if (!companyId) return [];
  const ls = lireLocalStorageVentes(companyId);
  if (ls.length > 0) {
    cacheQueuePosMemoire.set(companyId, ls);
    return ls;
  }
  return cacheQueuePosMemoire.get(companyId) || [];
}

function ecrireVentesPosEnAttente(
  companyId: string,
  liste: VentePosEnAttente[],
  syncIdb = true
): boolean {
  if (!companyId) return false;
  cacheQueuePosMemoire.set(companyId, liste);
  if (syncIdb) {
    void ecrireStorePosIdb(IDB_STORE_QUEUE, companyId, liste);
  }
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    if (liste.length === 0) {
      window.localStorage.removeItem(cleEntreprise(companyId));
    } else {
      window.localStorage.setItem(cleEntreprise(companyId), JSON.stringify(liste));
    }
    return true;
  } catch {
    return cacheQueuePosMemoire.has(companyId);
  }
}

export function ajouterVentePosEnAttente(companyId: string, entree: VentePosEnAttente): VentePosEnAttente[] {
  const normalisee: VentePosEnAttente = {
    ...entree,
    conflictStatus: entree.conflictStatus || 'PENDING',
  };
  const courante = listerVentesPosEnAttente(companyId).filter((v) => v.posTxId !== entree.posTxId);
  const maj = [normalisee, ...courante];
  ecrireVentesPosEnAttente(companyId, maj);
  return maj;
}

export function listerPaniersPosEnAttente(companyId: string): PanierEnAttentePOS[] {
  if (!companyId) return [];
  const ls = lireLocalStoragePaniers(companyId);
  if (ls.length > 0) {
    cacheHeldCartsMemoire.set(companyId, ls);
    return ls;
  }
  return cacheHeldCartsMemoire.get(companyId) || [];
}

export function sauvegarderPanierPosEnAttente(
  companyId: string,
  panier: PanierEnAttentePOS
): PanierEnAttentePOS[] {
  if (!companyId) return [];
  const existants = listerPaniersPosEnAttente(companyId).filter((p) => p.id !== panier.id);
  const maj = [panier, ...existants].slice(0, 25);
  cacheHeldCartsMemoire.set(companyId, maj);
  void ecrireStorePosIdb(IDB_STORE_HELD_CARTS, companyId, maj);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(clePaniersAttente(companyId), JSON.stringify(maj));
    }
  } catch {
    // Ignorer si quota localStorage saturé
  }
  return maj;
}

export function supprimerPanierPosEnAttente(companyId: string, panierId: string): PanierEnAttentePOS[] {
  if (!companyId) return [];
  const maj = listerPaniersPosEnAttente(companyId).filter((p) => p.id !== panierId);
  cacheHeldCartsMemoire.set(companyId, maj);
  void ecrireStorePosIdb(IDB_STORE_HELD_CARTS, companyId, maj);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (maj.length === 0) {
        window.localStorage.removeItem(clePaniersAttente(companyId));
      } else {
        window.localStorage.setItem(clePaniersAttente(companyId), JSON.stringify(maj));
      }
    }
  } catch {
    // Ignorer
  }
  return maj;
}

export function retirerVentePosEnAttente(companyId: string, posTxId: string): VentePosEnAttente[] {
  const maj = listerVentesPosEnAttente(companyId).filter((v) => v.posTxId !== posTxId);
  ecrireVentesPosEnAttente(companyId, maj);
  return maj;
}

export async function sauvegarderCacheOperationnelPOS(
  companyId: string,
  snapshot: SnapshotOperationnelPOS
): Promise<boolean> {
  if (!companyId) return false;
  cacheOpPosMemoire.set(companyId, snapshot);
  const db = await ouvrirBasePosIdb();
  let savedIdb = false;
  if (db) {
    savedIdb = await new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE_OPERATIONAL_CACHE, 'readwrite');
        tx.objectStore(IDB_STORE_OPERATIONAL_CACHE).put(snapshot, companyId);
        tx.oncomplete = () => {
          db.close();
          resolve(true);
        };
        tx.onerror = () => {
          db.close();
          resolve(false);
        };
      } catch {
        db.close();
        resolve(false);
      }
    });
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(cleCacheOperationnel(companyId), JSON.stringify(snapshot));
    }
  } catch {
    // Quota localStorage dépassé : IndexedDB reste prioritaire
  }
  return savedIdb || cacheOpPosMemoire.has(companyId);
}

export async function chargerCacheOperationnelPOS(
  companyId: string
): Promise<SnapshotOperationnelPOS | null> {
  if (!companyId) return null;
  const db = await ouvrirBasePosIdb();
  if (db) {
    const idbSnap = await new Promise<SnapshotOperationnelPOS | null>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE_OPERATIONAL_CACHE, 'readonly');
        const req = tx.objectStore(IDB_STORE_OPERATIONAL_CACHE).get(companyId);
        req.onsuccess = () => {
          db.close();
          const val = req.result as SnapshotOperationnelPOS | undefined;
          resolve(val && typeof val === 'object' && val.companyId ? val : null);
        };
        req.onerror = () => {
          db.close();
          resolve(null);
        };
      } catch {
        db.close();
        resolve(null);
      }
    });
    if (idbSnap) {
      cacheOpPosMemoire.set(companyId, idbSnap);
      return idbSnap;
    }
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const brut = window.localStorage.getItem(cleCacheOperationnel(companyId));
      if (brut) {
        const parsed = JSON.parse(brut) as SnapshotOperationnelPOS;
        if (parsed && typeof parsed === 'object' && parsed.companyId) {
          cacheOpPosMemoire.set(companyId, parsed);
          return parsed;
        }
      }
    }
  } catch {
    // Ignorer
  }
  return cacheOpPosMemoire.get(companyId) || null;
}

export function marquerErreurVentePos(
  companyId: string,
  posTxId: string,
  messageErreur: string,
  options?: {
    isConflict?: boolean;
    conflictCode?: string;
    serverState?: Record<string, unknown>;
  }
): VentePosEnAttente[] {
  const maj = listerVentesPosEnAttente(companyId).map((v) => {
    if (v.posTxId !== posTxId) return v;
    const isConflict = Boolean(options?.isConflict);
    const conflictDetail: ConflictDetailPOS | undefined = isConflict
      ? {
          serverMessage: messageErreur.slice(0, 320),
          code: options?.conflictCode ?? v.conflictCode,
          capturedAt: new Date().toISOString(),
          localState: {
            totalCents: v.ticket?.totalCents ?? 0,
            currency: String(v.payload?.txCurrency || v.ticket?.currency || 'USD'),
            customerName: String(v.payload?.customerName || v.ticket?.customerName || ''),
            itemsCount: (v.payload?.lines || []).reduce((s, l) => s + Number(l.quantity || 0), 0),
            paymentMethod: String(v.payload?.paymentChannelLabel || v.payload?.paymentMethod || ''),
          },
          serverState: options?.serverState,
        }
      : v.conflictDetail;
    return {
      ...v,
      retryCount: (v.retryCount || 0) + 1,
      lastError: messageErreur.slice(0, 240),
      conflictStatus: isConflict ? ('CONFLICT' as const) : v.conflictStatus || ('PENDING' as const),
      conflictCode: options?.conflictCode ?? v.conflictCode,
      conflictDetail,
    };
  });
  ecrireVentesPosEnAttente(companyId, maj);
  return maj;
}

export function mettreAJourPayloadVentePos(
  companyId: string,
  posTxId: string,
  updater: (courant: VentePosEnAttente) => VentePosEnAttente
): VentePosEnAttente[] {
  const maj = listerVentesPosEnAttente(companyId).map((v) => (v.posTxId === posTxId ? updater(v) : v));
  ecrireVentesPosEnAttente(companyId, maj);
  return maj;
}

/**
 * Calcule la quantité totale déjà vendue hors-ligne (non encore synchronisée) par produit.
 */
export function calculerDeductionsStockHorsLigne(
  fileAttente: VentePosEnAttente[]
): Record<string, number> {
  const deductions: Record<string, number> = {};
  for (const vente of fileAttente) {
    for (const ligne of vente.payload.lines || []) {
      if (!ligne.productId) continue;
      deductions[ligne.productId] = (deductions[ligne.productId] || 0) + Number(ligne.quantity || 0);
    }
  }
  return deductions;
}

export function calculerDeductionsStockVariantesHorsLigne(
  fileAttente: VentePosEnAttente[]
): Record<string, number> {
  const deductions: Record<string, number> = {};
  for (const vente of fileAttente) {
    for (const ligne of vente.payload.lines || []) {
      if (!ligne.productId || !ligne.variantId) continue;
      const cle = `${ligne.productId}::${ligne.variantId}`;
      deductions[cle] = (deductions[cle] || 0) + Number(ligne.quantity || 0);
    }
  }
  return deductions;
}

/** Normalise un code-barres (supprime espaces et caractères de contrôle, max 64 car.). */
export function normaliserCodeBarres(raw: string): string {
  return String(raw ?? '')
    .replace(/[\s\u0000-\u001F\u007F]+/g, '')
    .trim()
    .slice(0, 64);
}

/**
 * Compare deux codes-barres de façon tolérante :
 * - insensible aux espaces et à la casse
 * - équivalence UPC-A (12 chiffres) ↔ EAN-13 commençant par '0' (13 chiffres)
 */
export function codesBarresCorrespondent(a?: string, b?: string): boolean {
  const na = normaliserCodeBarres(a || '').toLowerCase();
  const nb = normaliserCodeBarres(b || '').toLowerCase();
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (/^\d+$/.test(na) && /^\d+$/.test(nb)) {
    if (na.length === 12 && nb.length === 13 && nb === `0${na}`) return true;
    if (nb.length === 12 && na.length === 13 && na === `0${nb}`) return true;
  }
  return false;
}

/** Échappement strict HTML pour prévenir toute injection dans les tickets thermiques imprimés. */
export function echapperHtml(texte: unknown): string {
  return String(texte ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formaterDateHeureTicketPos(occurredAt: string, fallbackDate: string): string {
  const d = new Date(occurredAt);
  if (Number.isNaN(d.getTime())) return fallbackDate;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${fallbackDate} ${hh}:${mm}:${ss}`;
}

export function calculerNombreArticlesTicket(lines: LigneVentePosPayload[]): number {
  let total = 0;
  for (const l of lines || []) {
    total += Math.max(0, Number(l.quantity || 0));
  }
  return Number(total.toFixed(3));
}

export function formaterNombreArticlesTicket(count: number): string {
  const n = Number(count || 0);
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(3)));
}

export function calculerNumeroCommandeTicket(posTxId?: string, receiptNumber?: string): string {
  const tx = String(posTxId || '').trim();
  if (tx) {
    const brut = tx.replace(/^pos_/i, '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (brut.length >= 4) {
      return `CMD-${brut.slice(-6)}`;
    }
  }
  return String(receiptNumber || '').trim() || 'CMD-0001';
}

export function construireStatutClotureTicket(
  ticket: TicketPosDonnees,
  libelles: LibellesTicketThermique
): string {
  if (ticket.transactionStatusLabel?.trim()) return ticket.transactionStatusLabel.trim();
  if (ticket.isOfflinePending) return libelles.horsLigneNote;
  const mode = ticket.paymentChannelLabel || ticket.paymentMethod || '';
  return libelles.statutCloture.replace('{{mode}}', mode);
}

export function obtenirConditionsRetourTicket(
  ticket: TicketPosDonnees,
  libelles: LibellesTicketThermique
): string[] {
  if (Array.isArray(ticket.returnPolicyLines) && ticket.returnPolicyLines.length > 0) {
    return ticket.returnPolicyLines.map((l) => l.trim()).filter(Boolean);
  }
  return [libelles.politiqueRetourDelai, libelles.politiqueRetourNote].filter(Boolean);
}

export function obtenirValeurCodeBarreTicket(ticket: TicketPosDonnees): string {
  const brut = String(ticket.barcodeValue || ticket.receiptNumber || '').trim();
  return brut.replace(/[^\x20-\x7E]/g, '').slice(0, 48);
}

export function creerSvgCodeBarreTicket(
  valeur: string,
  options?: { height?: number; width?: number }
): SVGSVGElement | null {
  if (typeof document === 'undefined') return null;
  const propre = String(valeur || '').trim();
  if (!propre) return null;
  try {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    JsBarcode(svg, propre, {
      format: 'CODE128',
      width: options?.width ?? 1.4,
      height: options?.height ?? 34,
      displayValue: false,
      margin: 2,
      background: '#ffffff',
      lineColor: '#000000',
    });
    svg.setAttribute('class', 'cl-barcode-svg');
    return svg;
  } catch {
    return null;
  }
}

export function genererDataUrlCodeBarreTicket(valeur: string): string | null {
  if (typeof document === 'undefined') return null;
  const propre = String(valeur || '').trim();
  if (!propre) return null;
  try {
    const canvas = document.createElement('canvas');
    JsBarcode(canvas, propre, {
      format: 'CODE128',
      width: 2,
      height: 44,
      displayValue: false,
      margin: 2,
      background: '#ffffff',
      lineColor: '#000000',
    });
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

export function genererHtmlTicketThermique(
  ticket: TicketPosDonnees,
  largeurMm: LargeurPapierThermique,
  libelles: LibellesTicketThermique
): string {
  const largeurContenu = largeurMm === 58 ? '54mm' : '74mm';
  const taillePolice = largeurMm === 58 ? '10px' : '11.5px';
  const logo = ticket.companyLogoDataUrl?.startsWith('data:image/')
    ? ticket.companyLogoDataUrl
    : '';
  const devise = ticket.currency as CodeDevise;
  const dateAff = formaterDateHeureTicketPos(ticket.occurredAt, ticket.date);
  const orderNumber = ticket.orderNumber || calculerNumeroCommandeTicket(ticket.posTxId, ticket.receiptNumber);
  const stationCode = ticket.stationCode || '01';
  const statutCloture = construireStatutClotureTicket(ticket, libelles);
  const nbArticles = formaterNombreArticlesTicket(
    ticket.itemCount ?? calculerNombreArticlesTicket(ticket.lines)
  );
  const conditionsRetour = obtenirConditionsRetourTicket(ticket, libelles);
  const codeBarreVal = obtenirValeurCodeBarreTicket(ticket);
  const codeBarreImg = codeBarreVal ? genererDataUrlCodeBarreTicket(codeBarreVal) : null;

  const lignesHtml = ticket.lines
    .map((l) => {
      const rem = l.discountPercent > 0 ? ` (-${Number(l.discountPercent).toFixed(0)}%)` : '';
      const detailPrix = `${l.quantity} x ${formaterMontant(l.unitPriceCents, devise)}${rem}`;
      const traceParts: string[] = [];
      if (l.batchNumber) {
        traceParts.push((libelles.batchLabel || 'Lot {{batch}}').replace('{{batch}}', l.batchNumber));
      }
      if (Array.isArray(l.serialNumbers) && l.serialNumbers.length > 0) {
        traceParts.push(
          (libelles.serialsLabel || 'Série : {{serials}}').replace(
            '{{serials}}',
            l.serialNumbers.join(', ')
          )
        );
      }
      return `
        <tr>
          <td colspan="2" class="item-name">${echapperHtml(l.description)}</td>
        </tr>
        <tr class="item-sub">
          <td>${echapperHtml(detailPrix)}</td>
          <td class="num">${echapperHtml(formaterMontant(l.totalCents, devise))}</td>
        </tr>
        ${
          traceParts.length > 0
            ? `<tr class="item-sub"><td colspan="2" class="muted">${echapperHtml(traceParts.join(' · '))}</td></tr>`
            : ''
        }
      `;
    })
    .join('');

  const paiementsTicket =
    Array.isArray(ticket.payments) && ticket.payments.length > 0 ? ticket.payments : null;
  const aEspeces =
    ticket.paymentMethod === 'especes' ||
    Boolean(paiementsTicket?.some((p) => p.method === 'especes')) ||
    ticket.changeDueCents > 0;
  let resteMonnaieARepartir = Math.max(0, ticket.changeDueCents || 0);
  const totalEspecesRecuCents = paiementsTicket
    ? paiementsTicket
        .filter((p) => p.method === 'especes')
        .reduce((acc, p) => acc + Math.max(0, p.amountCents || 0), 0)
    : ticket.amountTenderedCents || 0;
  const paiementsHtml = paiementsTicket
    ? paiementsTicket
        .map((p) => {
          const etiquette = p.channelLabel || p.method;
          const devP = String(p.currency || devise).toUpperCase();
          const detailDevise =
            devP !== String(devise).toUpperCase() && p.originalAmountCents > 0
              ? ` (${formaterMontant(p.originalAmountCents, devP as CodeDevise)})`
              : '';
          const refTexte = p.reference ? `${libelles.refLabel || 'Réf.'}: ${p.reference}` : '';
          let detailEspecesHtml = '';
          if (p.method === 'especes') {
            const recuLigne = Math.max(0, p.amountCents || 0);
            const monnaieLigne = Math.min(recuLigne, resteMonnaieARepartir);
            resteMonnaieARepartir = Math.max(0, resteMonnaieARepartir - monnaieLigne);
            detailEspecesHtml = `
              <tr class="item-sub"><td class="muted">&nbsp;&nbsp;Montant reçu</td><td class="num muted">${echapperHtml(formaterMontant(recuLigne, devise))}</td></tr>
              <tr class="item-sub"><td class="muted">&nbsp;&nbsp;Monnaie rendue</td><td class="num muted">${echapperHtml(formaterMontant(monnaieLigne, devise))}</td></tr>
            `;
          }
          const refHtml = refTexte
            ? `<tr class="item-sub"><td colspan="2" class="muted">&nbsp;&nbsp;${echapperHtml(refTexte)}</td></tr>`
            : '';
          return `<tr><td class="bold">${echapperHtml(`${etiquette}${detailDevise}`)}</td><td class="num bold">${echapperHtml(formaterMontant(p.amountCents, devise))}</td></tr>${refHtml}${detailEspecesHtml}`;
        })
        .join('')
    : `<tr><td class="bold">${echapperHtml(ticket.paymentChannelLabel)}</td><td class="num bold">${echapperHtml(formaterMontant(ticket.totalCents, devise))}</td></tr>${
        ticket.paymentMethod === 'especes'
          ? `<tr class="item-sub"><td class="muted">&nbsp;&nbsp;Montant reçu</td><td class="num muted">${echapperHtml(formaterMontant(ticket.amountTenderedCents, devise))}</td></tr>
             <tr class="item-sub"><td class="muted">&nbsp;&nbsp;Monnaie rendue</td><td class="num muted">${echapperHtml(formaterMontant(ticket.changeDueCents, devise))}</td></tr>`
          : ''
      }`;

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>${echapperHtml(ticket.receiptNumber)}</title>
<style>
  @page { size: ${largeurMm}mm auto; margin: 2mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0 auto;
    padding: 3mm 2mm 6mm;
    width: ${largeurContenu};
    font-family: 'Courier New', Courier, ui-monospace, monospace;
    font-size: ${taillePolice};
    line-height: 1.32;
    color: #000;
    background: #fff;
  }
  .center { text-align: center; }
  .bold { font-weight: 700; }
  .title { font-size: ${largeurMm === 58 ? '12.5px' : '14px'}; font-weight: 700; letter-spacing: 0.3px; }
  .logo { display: block; max-width: 34mm; max-height: 14mm; object-fit: contain; margin: 0 auto 3px; }
  .muted { font-size: ${largeurMm === 58 ? '9px' : '10px'}; }
  .sep { border-top: 1px dashed #000; margin: 5px 0; }
  .sep-double { border-top: 3px double #000; margin: 5px 0; }
  .sep-solid { border-top: 1.5px solid #000; margin: 5px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 1px 0; vertical-align: top; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .item-name { font-weight: 600; padding-top: 3px; word-break: break-word; }
  .item-sub td { font-size: ${largeurMm === 58 ? '9px' : '10px'}; padding-bottom: 2px; }
  .grand td { font-size: ${largeurMm === 58 ? '13px' : '15px'}; font-weight: 800; padding: 4px 0; letter-spacing: 0.2px; }
  .status-line { font-size: ${largeurMm === 58 ? '9.5px' : '10.5px'}; font-weight: 700; margin-top: 3px; }
  .policy-box { margin: 6px 0; text-align: center; font-size: ${largeurMm === 58 ? '8.5px' : '9.5px'}; line-height: 1.3; }
  .policy-box p { margin: 3px 0; }
  .barcode-wrap { margin-top: 6px; text-align: center; }
  .barcode-img { display: block; max-width: 100%; height: 11mm; margin: 0 auto 2px; }
  .barcode-cap { font-size: ${largeurMm === 58 ? '9px' : '10px'}; font-weight: 700; }
  .offline-box {
    border: 1px dashed #000;
    padding: 3px 4px;
    margin: 6px 0;
    text-align: center;
    font-size: 9px;
    font-weight: 700;
  }
</style>
</head>
<body>
  <div class="center">
    ${logo ? `<img class="logo" src="${echapperHtml(logo)}" alt="${echapperHtml(ticket.companyName)}" />` : ''}
    <div class="title">${echapperHtml(ticket.companyName)}</div>
    ${ticket.companyAddress ? `<div class="muted">${echapperHtml(ticket.companyAddress)}</div>` : ''}
    ${ticket.companyPhone ? `<div class="muted">${echapperHtml(ticket.companyPhone)}</div>` : ''}
    ${ticket.companyEmail ? `<div class="muted">${echapperHtml(ticket.companyEmail)}</div>` : ''}
    ${ticket.companyNif ? `<div class="muted">${echapperHtml(libelles.nif)}: ${echapperHtml(ticket.companyNif)}</div>` : ''}
  </div>
  <div class="sep-solid"></div>
  <div class="center bold">${echapperHtml(libelles.recuVente)}</div>
  <div class="sep"></div>
  <table>
    <tr><td>${echapperHtml(libelles.commande)}</td><td class="num">${echapperHtml(orderNumber)}</td></tr>
    <tr><td>${echapperHtml(libelles.numero)}</td><td class="num bold">${echapperHtml(ticket.receiptNumber)}</td></tr>
  </table>
  <div class="status-line">${echapperHtml(statutCloture)}</div>
  <div class="sep"></div>
  <table>
    <tr><td>${echapperHtml(libelles.date)}:</td><td class="num">${echapperHtml(dateAff)}</td></tr>
    <tr><td>${echapperHtml(libelles.caissier)}:</td><td class="num">${echapperHtml(ticket.cashierName)}</td></tr>
    <tr><td>${echapperHtml(libelles.station)}:</td><td class="num">${echapperHtml(ticket.registerName ? `${stationCode} · ${ticket.registerName}` : stationCode)}</td></tr>
    <tr><td>${echapperHtml(libelles.client)}:</td><td class="num">${echapperHtml(ticket.customerName)}</td></tr>
    ${
      ticket.priceListName
        ? `<tr><td colspan="2" class="muted">${echapperHtml((libelles.priceListLabel || 'Tarif : {{name}}').replace('{{name}}', ticket.priceListName))}</td></tr>`
        : ''
    }
  </table>
  <div class="sep"></div>
  <div class="bold">${echapperHtml(libelles.nbArticles)}: ${echapperHtml(nbArticles)}</div>
  <div class="sep-double"></div>
  <table>
    <thead>
      <tr class="bold">
        <td>${echapperHtml(libelles.article)} / ${echapperHtml(libelles.qte)}</td>
        <td class="num">${echapperHtml(libelles.total)}</td>
      </tr>
    </thead>
    <tbody>
      ${lignesHtml}
    </tbody>
  </table>
  <div class="sep-double"></div>
  <table>
    <tr><td>${echapperHtml(libelles.sousTotal)}</td><td class="num">${echapperHtml(formaterMontant(ticket.subtotalCents, devise))}</td></tr>
    ${(() => {
      const promoCents =
        ticket.promoCode && (ticket.promoDiscountCents || 0) > 0
          ? Number(ticket.promoDiscountCents || 0)
          : 0;
      const loyaltyCents =
        (ticket.loyaltyDiscountCents || 0) > 0 ? Number(ticket.loyaltyDiscountCents || 0) : 0;
      const remiseHorsPromoCents = Math.max(0, ticket.discountTotalCents - promoCents - loyaltyCents);
      const loyaltyLbl = (libelles.loyaltyRedeemedLabel || 'Fidélité ({{pts}} pts)').replace(
        '{{pts}}',
        String(ticket.loyaltyPointsRedeemed || 0)
      );
      return [
        remiseHorsPromoCents > 0
          ? `<tr><td>${echapperHtml(libelles.remise)}</td><td class="num">-${echapperHtml(formaterMontant(remiseHorsPromoCents, devise))}</td></tr>`
          : '',
        promoCents > 0
          ? `<tr><td>${echapperHtml(libelles.promoLabel || 'Promo')} (${echapperHtml(ticket.promoCode)})</td><td class="num">-${echapperHtml(formaterMontant(promoCents, devise))}</td></tr>`
          : '',
        loyaltyCents > 0
          ? `<tr><td>${echapperHtml(loyaltyLbl)}</td><td class="num">-${echapperHtml(formaterMontant(loyaltyCents, devise))}</td></tr>`
          : '',
      ].join('');
    })()}
    ${
      ticket.taxTotalCents > 0
        ? `<tr><td>${echapperHtml(libelles.taxe)}</td><td class="num">${echapperHtml(formaterMontant(ticket.taxTotalCents, devise))}</td></tr>`
        : ''
    }
    <tr class="grand">
      <td>${echapperHtml(libelles.netAPayer)}</td>
      <td class="num">${echapperHtml(formaterMontant(ticket.totalCents, devise))}</td>
    </tr>
  </table>
  <div class="sep"></div>
  <table>
    ${paiementsHtml}
    ${
      aEspeces
        ? `
      <tr><td class="bold">Total montant reçu</td><td class="num bold">${echapperHtml(formaterMontant(totalEspecesRecuCents, devise))}</td></tr>
      <tr class="bold"><td>Total monnaie rendue</td><td class="num">${echapperHtml(formaterMontant(ticket.changeDueCents, devise))}</td></tr>
    `
        : ''
    }
    ${
      (ticket.creditBalanceCents || 0) > 0
        ? `<tr class="bold"><td>${echapperHtml(libelles.soldeCredit || 'Solde crédit client')}</td><td class="num">${echapperHtml(formaterMontant(ticket.creditBalanceCents || 0, devise))}</td></tr>`
        : ''
    }
  </table>
  ${
    ticket.isOfflinePending
      ? `<div class="offline-box">${echapperHtml(libelles.horsLigneNote)}</div>`
      : ''
  }
  ${
    conditionsRetour.length > 0
      ? `<div class="sep"></div><div class="policy-box">${conditionsRetour.map((pLine) => `<p>${echapperHtml(pLine)}</p>`).join('')}</div>`
      : ''
  }
  ${
    codeBarreVal
      ? `<div class="barcode-wrap">${codeBarreImg ? `<img class="barcode-img" src="${echapperHtml(codeBarreImg)}" alt="${echapperHtml(codeBarreVal)}" />` : ''}<div class="barcode-cap">${echapperHtml(libelles.codeBarresPrefix)} ${echapperHtml(codeBarreVal)}</div></div>`
      : ''
  }
  ${
    (ticket.loyaltyPointsEarned || 0) > 0
      ? `<div class="sep"></div><div class="center bold">${echapperHtml((libelles.loyaltyEarnedLabel || 'Points fidélité gagnés : +{{pts}}').replace('{{pts}}', String(ticket.loyaltyPointsEarned)))}</div>`
      : ''
  }
  <div class="sep"></div>
  <div class="center muted">${echapperHtml(libelles.merci)}</div>
</body>
</html>`;
}

export function genererHtmlRapportZ(params: {
  companyName: string;
  date: string;
  cashierName: string;
  registerName?: string;
  currency: CodeDevise | string;
  count: number;
  totalCents: number;
  byMethod: Array<{ label: string; count: number; totalCents: number }>;
  pendingCount: number;
  cashInCents?: number;
  cashOutCents?: number;
  cashTransfersCents?: number;
  expectedCashCents?: number | null;
  countedCashCents?: number | null;
  varianceCents?: number | null;
  blindClose?: boolean;
  balancesByCurrency?: Record<string, BalanceDeviseCaisse>;
  largeurMm: LargeurPapierThermique;
  libelles: LibellesTicketThermique;
}): string {
  const { largeurMm, libelles } = params;
  const largeurContenu = largeurMm === 58 ? '54mm' : '74mm';
  const devise = params.currency as CodeDevise;
  const rows = params.byMethod
    .map(
      (m) => `
      <tr>
        <td>${echapperHtml(m.label)} (${m.count})</td>
        <td class="num">${echapperHtml(formaterMontant(m.totalCents, devise))}</td>
      </tr>`
    )
    .join('');

  const varianceVal =
    typeof params.varianceCents === 'number' ? params.varianceCents : null;
  const mvtRows = [
    params.cashInCents
      ? `<tr><td>${echapperHtml(libelles.entreesCaisse || 'Entrées caisse')}</td><td class="num">+${echapperHtml(formaterMontant(params.cashInCents, devise))}</td></tr>`
      : '',
    params.cashOutCents
      ? `<tr><td>${echapperHtml(libelles.sortiesCaisse || 'Sorties coffre')}</td><td class="num">-${echapperHtml(formaterMontant(params.cashOutCents, devise))}</td></tr>`
      : '',
    params.cashTransfersCents
      ? `<tr><td>${echapperHtml(libelles.transfertsCaisse || 'Transferts')}</td><td class="num">-${echapperHtml(formaterMontant(params.cashTransfersCents, devise))}</td></tr>`
      : '',
    typeof params.expectedCashCents === 'number'
      ? `<tr class="bold"><td>${echapperHtml(libelles.especeAttendu || 'Espèces attendues')}</td><td class="num">${echapperHtml(formaterMontant(params.expectedCashCents, devise))}</td></tr>`
      : '',
    typeof params.countedCashCents === 'number'
      ? `<tr><td>${echapperHtml(libelles.countedCashLabel || 'Espèces comptées')}</td><td class="num">${echapperHtml(formaterMontant(params.countedCashCents, devise))}</td></tr>`
      : '',
    varianceVal !== null
      ? `<tr class="bold"><td>${echapperHtml(libelles.varianceLabel || 'Écart de caisse')}</td><td class="num">${varianceVal > 0 ? '+' : ''}${echapperHtml(formaterMontant(varianceVal, devise))}</td></tr>`
      : '',
  ]
    .filter(Boolean)
    .join('');

  const curEntries = params.balancesByCurrency
    ? Object.entries(params.balancesByCurrency)
    : [];
  const multiCurHtml =
    curEntries.length > 1
      ? `<div class="sep"></div><div class="bold">${echapperHtml(libelles.multiCurrencyDrawerLabel || 'Tiroir par devise')}</div><table>${curEntries
          .map(([curK, bal]) => {
            const expCur = typeof bal.expectedCashCents === 'number' ? bal.expectedCashCents : null;
            const cntCur = typeof bal.countedCashCents === 'number' ? bal.countedCashCents : null;
            const valAff =
              cntCur !== null
                ? formaterMontant(cntCur, curK as CodeDevise)
                : expCur !== null
                  ? formaterMontant(expCur, curK as CodeDevise)
                  : '—';
            return `<tr><td>${echapperHtml(curK)}</td><td class="num">${echapperHtml(valAff)}</td></tr>`;
          })
          .join('')}</table>`
      : '';

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Z-${echapperHtml(params.date)}</title>
<style>
  @page { size: ${largeurMm}mm auto; margin: 2mm; }
  body {
    margin: 0 auto;
    padding: 3mm 2mm 6mm;
    width: ${largeurContenu};
    font-family: 'Courier New', Courier, ui-monospace, monospace;
    font-size: ${largeurMm === 58 ? '10px' : '11.5px'};
    line-height: 1.35;
    color: #000;
    background: #fff;
  }
  .center { text-align: center; }
  .bold { font-weight: 700; }
  .sep { border-top: 1px dashed #000; margin: 5px 0; }
  .sep-solid { border-top: 1.5px solid #000; margin: 5px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 2px 0; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .grand td { font-size: ${largeurMm === 58 ? '12px' : '13.5px'}; font-weight: 700; }
</style>
</head>
<body>
  <div class="center bold">${echapperHtml(params.companyName)}</div>
  <div class="sep-solid"></div>
  <div class="center bold">${echapperHtml(libelles.rapportZ)}</div>
  ${params.blindClose ? `<div class="center">${echapperHtml(libelles.blindCloseZNotice || 'Clôture aveugle vérifiée')}</div>` : ''}
  <div class="sep"></div>
  <table>
    <tr><td>${echapperHtml(libelles.date)}:</td><td class="num">${echapperHtml(params.date)}</td></tr>
    <tr><td>${echapperHtml(libelles.caissier)}:</td><td class="num">${echapperHtml(params.cashierName)}</td></tr>
    ${params.registerName ? `<tr><td>${echapperHtml(libelles.registerLabel || 'Poste caisse')}:</td><td class="num">${echapperHtml(params.registerName)}</td></tr>` : ''}
    <tr><td>${echapperHtml(libelles.nbTickets)}:</td><td class="num bold">${params.count}</td></tr>
  </table>
  <div class="sep"></div>
  <div class="bold">${echapperHtml(libelles.ventilation)}</div>
  <table>${rows}</table>
  ${mvtRows ? `<div class="sep"></div><table>${mvtRows}</table>` : ''}
  ${multiCurHtml}
  <div class="sep"></div>
  <table>
    <tr class="grand">
      <td>${echapperHtml(libelles.totalBrut)}</td>
      <td class="num">${echapperHtml(formaterMontant(params.totalCents, devise))}</td>
    </tr>
  </table>
  ${
    params.pendingCount > 0
      ? `<div class="sep"></div><div class="center bold">${echapperHtml(libelles.horsLigneNote)} (${params.pendingCount})</div>`
      : ''
  }
</body>
</html>`;
}

const ID_HOTE_IMPRESSION = 'clairlivre-print-host';
const ID_STYLE_IMPRESSION = 'clairlivre-print-style';
const CLASSE_IMPRESSION_BODY = 'clairlivre-printing-ticket';

function creerEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  texte?: string
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (texte !== undefined) el.textContent = texte;
  return el;
}

function ajouterLigneTable(
  parent: HTMLElement,
  gauche: string,
  droite: string,
  options?: { trClass?: string; tdDroiteClass?: string }
): void {
  const tr = creerEl('tr', options?.trClass);
  const tdG = creerEl('td', undefined, gauche);
  const tdD = creerEl('td', `cl-num${options?.tdDroiteClass ? ` ${options.tdDroiteClass}` : ''}`, droite);
  tr.appendChild(tdG);
  tr.appendChild(tdD);
  parent.appendChild(tr);
}

/**
 * Monte un conteneur DOM imprimable et déclenche window.print() de manière synchrone
 * (directement dans le clic utilisateur : compatible Chrome, Edge, Safari, PWA et iFrame).
 * Zéro innerHTML, zéro document.write, zéro window.open.
 * Si un tiroir-caisse RJ11 est branché sur l'imprimante thermique, le pilote l'ouvre automatiquement.
 */
function monterEtImprimerNoeudThermique(
  contenu: HTMLElement,
  largeurMm: LargeurPapierThermique,
  titreDocument: string
): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  try {
    document.getElementById(ID_HOTE_IMPRESSION)?.remove();
    document.getElementById(ID_STYLE_IMPRESSION)?.remove();
    document.body.classList.remove(CLASSE_IMPRESSION_BODY);

    const largeurContenu = largeurMm === 58 ? '54mm' : '74mm';
    const taillePolice = largeurMm === 58 ? '10px' : '11.5px';
    const tailleTitre = largeurMm === 58 ? '12.5px' : '14px';
    const tailleMuted = largeurMm === 58 ? '9px' : '10px';
    const tailleGrand = largeurMm === 58 ? '13px' : '15px';
    const taillePolicy = largeurMm === 58 ? '8.5px' : '9.5px';

    const style = document.createElement('style');
    style.id = ID_STYLE_IMPRESSION;
    style.textContent = `
      #${ID_HOTE_IMPRESSION} { display: none; }
      @media print {
        @page { size: ${largeurMm}mm auto; margin: 2mm; }
        html, body {
          margin: 0 !important;
          padding: 0 !important;
          background: #fff !important;
          color: #000 !important;
          height: auto !important;
          overflow: visible !important;
        }
        body.${CLASSE_IMPRESSION_BODY} > *:not(#${ID_HOTE_IMPRESSION}) {
          display: none !important;
        }
        body.${CLASSE_IMPRESSION_BODY} > #${ID_HOTE_IMPRESSION} {
          display: block !important;
          width: ${largeurContenu};
          margin: 0 auto;
          padding: 2mm 1.5mm 6mm;
          background: #fff !important;
          color: #000 !important;
          font-family: 'Courier New', Courier, ui-monospace, monospace;
          font-size: ${taillePolice};
          line-height: 1.32;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }
        #${ID_HOTE_IMPRESSION} * { box-sizing: border-box; color: #000 !important; }
        #${ID_HOTE_IMPRESSION} .cl-center { text-align: center; }
        #${ID_HOTE_IMPRESSION} .cl-bold { font-weight: 700; }
        #${ID_HOTE_IMPRESSION} .cl-title { font-size: ${tailleTitre}; font-weight: 700; letter-spacing: 0.3px; }
        #${ID_HOTE_IMPRESSION} .cl-logo { display: block; max-width: 34mm; max-height: 14mm; object-fit: contain; margin: 0 auto 3px; }
        #${ID_HOTE_IMPRESSION} .cl-muted { font-size: ${tailleMuted}; }
        #${ID_HOTE_IMPRESSION} .cl-sep { border-top: 1px dashed #000; margin: 5px 0; }
        #${ID_HOTE_IMPRESSION} .cl-sep-double { border-top: 3px double #000; margin: 5px 0; }
        #${ID_HOTE_IMPRESSION} .cl-sep-solid { border-top: 1.5px solid #000; margin: 5px 0; }
        #${ID_HOTE_IMPRESSION} table { width: 100%; border-collapse: collapse; }
        #${ID_HOTE_IMPRESSION} td { padding: 1px 0; vertical-align: top; }
        #${ID_HOTE_IMPRESSION} .cl-num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
        #${ID_HOTE_IMPRESSION} .cl-item-name { font-weight: 700; padding-top: 3px; word-break: break-word; }
        #${ID_HOTE_IMPRESSION} .cl-item-sub td { font-size: ${tailleMuted}; padding-bottom: 2px; }
        #${ID_HOTE_IMPRESSION} .cl-grand td { font-size: ${tailleGrand}; font-weight: 800; padding: 4px 0; letter-spacing: 0.2px; }
        #${ID_HOTE_IMPRESSION} .cl-status-line { font-size: ${tailleMuted}; font-weight: 700; margin-top: 3px; }
        #${ID_HOTE_IMPRESSION} .cl-policy-box { margin: 6px 0; text-align: center; font-size: ${taillePolicy}; line-height: 1.3; }
        #${ID_HOTE_IMPRESSION} .cl-policy-box p { margin: 3px 0; }
        #${ID_HOTE_IMPRESSION} .cl-barcode-wrap { margin-top: 6px; text-align: center; }
        #${ID_HOTE_IMPRESSION} .cl-barcode-svg { display: block; max-width: 100%; height: 11mm; margin: 0 auto 2px; }
        #${ID_HOTE_IMPRESSION} .cl-barcode-cap { font-size: ${tailleMuted}; font-weight: 700; }
        #${ID_HOTE_IMPRESSION} .cl-offline-box {
          border: 1px dashed #000;
          padding: 3px 4px;
          margin: 6px 0;
          text-align: center;
          font-size: 9px;
          font-weight: 700;
        }
      }
    `;

    const host = document.createElement('div');
    host.id = ID_HOTE_IMPRESSION;
    host.setAttribute('aria-hidden', 'true');
    host.appendChild(contenu);

    const ancienTitre = document.title;
    if (titreDocument) document.title = titreDocument;

    document.head.appendChild(style);
    document.body.appendChild(host);
    document.body.classList.add(CLASSE_IMPRESSION_BODY);

    let nettoye = false;
    let timerSecurite = 0;
    const nettoyer = () => {
      if (nettoye) return;
      nettoye = true;
      window.clearTimeout(timerSecurite);
      host.remove();
      style.remove();
      document.body.classList.remove(CLASSE_IMPRESSION_BODY);
      document.title = ancienTitre;
    };

    window.addEventListener('afterprint', nettoyer, { once: true });
    timerSecurite = window.setTimeout(nettoyer, 60_000);

    window.focus();
    window.print();
    return true;
  } catch {
    document.getElementById(ID_HOTE_IMPRESSION)?.remove();
    document.getElementById(ID_STYLE_IMPRESSION)?.remove();
    document.body.classList.remove(CLASSE_IMPRESSION_BODY);
    return false;
  }
}

/** Imprime un reçu de caisse thermique (58 ou 80 mm) directement via @media print synchrone. */
export function imprimerTicketThermique(
  ticket: TicketPosDonnees,
  largeurMm: LargeurPapierThermique,
  libelles: LibellesTicketThermique
): boolean {
  if (typeof document === 'undefined') return false;
  const devise = ticket.currency as CodeDevise;
  const dateAff = formaterDateHeureTicketPos(ticket.occurredAt, ticket.date);
  const orderNumber = ticket.orderNumber || calculerNumeroCommandeTicket(ticket.posTxId, ticket.receiptNumber);
  const stationCode = ticket.stationCode || '01';
  const statutCloture = construireStatutClotureTicket(ticket, libelles);
  const nbArticles = formaterNombreArticlesTicket(
    ticket.itemCount ?? calculerNombreArticlesTicket(ticket.lines)
  );
  const conditionsRetour = obtenirConditionsRetourTicket(ticket, libelles);
  const codeBarreVal = obtenirValeurCodeBarreTicket(ticket);

  const racine = creerEl('div');

  const entete = creerEl('div', 'cl-center');
  if (ticket.companyLogoDataUrl?.startsWith('data:image/')) {
    const logo = creerEl('img', 'cl-logo');
    logo.src = ticket.companyLogoDataUrl;
    logo.alt = ticket.companyName;
    entete.appendChild(logo);
  }
  entete.appendChild(creerEl('div', 'cl-title', ticket.companyName));
  if (ticket.companyAddress) entete.appendChild(creerEl('div', 'cl-muted', ticket.companyAddress));
  if (ticket.companyPhone) entete.appendChild(creerEl('div', 'cl-muted', ticket.companyPhone));
  if (ticket.companyEmail) entete.appendChild(creerEl('div', 'cl-muted', ticket.companyEmail));
  if (ticket.companyNif) {
    entete.appendChild(creerEl('div', 'cl-muted', `${libelles.nif}: ${ticket.companyNif}`));
  }
  racine.appendChild(entete);
  racine.appendChild(creerEl('div', 'cl-sep-solid'));
  racine.appendChild(creerEl('div', 'cl-center cl-bold', libelles.recuVente));
  racine.appendChild(creerEl('div', 'cl-sep'));

  const tableRef = creerEl('table');
  const tbodyRef = creerEl('tbody');
  ajouterLigneTable(tbodyRef, libelles.commande, orderNumber);
  ajouterLigneTable(tbodyRef, libelles.numero, ticket.receiptNumber, { tdDroiteClass: 'cl-bold' });
  tableRef.appendChild(tbodyRef);
  racine.appendChild(tableRef);
  racine.appendChild(creerEl('div', 'cl-status-line', statutCloture));
  racine.appendChild(creerEl('div', 'cl-sep'));

  const tableMeta = creerEl('table');
  const tbodyMeta = creerEl('tbody');
  ajouterLigneTable(tbodyMeta, `${libelles.date}:`, dateAff);
  ajouterLigneTable(tbodyMeta, `${libelles.caissier}:`, ticket.cashierName);
  ajouterLigneTable(
    tbodyMeta,
    `${libelles.station}:`,
    ticket.registerName ? `${stationCode} · ${ticket.registerName}` : stationCode
  );
  ajouterLigneTable(tbodyMeta, `${libelles.client}:`, ticket.customerName);
  tableMeta.appendChild(tbodyMeta);
  racine.appendChild(tableMeta);
  if (ticket.priceListName) {
    racine.appendChild(
      creerEl(
        'div',
        'cl-muted',
        (libelles.priceListLabel || 'Tarif : {{name}}').replace('{{name}}', ticket.priceListName)
      )
    );
  }
  racine.appendChild(creerEl('div', 'cl-sep'));

  racine.appendChild(creerEl('div', 'cl-bold', `${libelles.nbArticles}: ${nbArticles}`));
  racine.appendChild(creerEl('div', 'cl-sep-double'));

  const tableArticles = creerEl('table');
  const theadArticles = creerEl('thead');
  ajouterLigneTable(theadArticles, `${libelles.article} / ${libelles.qte}`, libelles.total, {
    trClass: 'cl-bold',
  });
  tableArticles.appendChild(theadArticles);

  const tbodyArticles = creerEl('tbody');
  for (const l of ticket.lines) {
    const trNom = creerEl('tr');
    const tdNom = creerEl('td', 'cl-item-name', l.description);
    tdNom.colSpan = 2;
    trNom.appendChild(tdNom);
    tbodyArticles.appendChild(trNom);

    const rem = l.discountPercent > 0 ? ` (-${Number(l.discountPercent).toFixed(0)}%)` : '';
    const detailPrix = `${l.quantity} x ${formaterMontant(l.unitPriceCents, devise)}${rem}`;
    ajouterLigneTable(tbodyArticles, detailPrix, formaterMontant(l.totalCents, devise), {
      trClass: 'cl-item-sub',
    });

    const traceParts: string[] = [];
    if (l.batchNumber) {
      traceParts.push((libelles.batchLabel || 'Lot {{batch}}').replace('{{batch}}', l.batchNumber));
    }
    if (Array.isArray(l.serialNumbers) && l.serialNumbers.length > 0) {
      traceParts.push(
        (libelles.serialsLabel || 'Série : {{serials}}').replace(
          '{{serials}}',
          l.serialNumbers.join(', ')
        )
      );
    }
    if (traceParts.length > 0) {
      const trTrace = creerEl('tr', 'cl-item-sub');
      const tdTrace = creerEl('td', 'cl-muted', traceParts.join(' · '));
      tdTrace.colSpan = 2;
      trTrace.appendChild(tdTrace);
      tbodyArticles.appendChild(trTrace);
    }
  }
  tableArticles.appendChild(tbodyArticles);
  racine.appendChild(tableArticles);
  racine.appendChild(creerEl('div', 'cl-sep-double'));

  const tableTotaux = creerEl('table');
  const tbodyTotaux = creerEl('tbody');
  ajouterLigneTable(tbodyTotaux, libelles.sousTotal, formaterMontant(ticket.subtotalCents, devise));
  const promoCentsDom =
    ticket.promoCode && (ticket.promoDiscountCents || 0) > 0
      ? Number(ticket.promoDiscountCents || 0)
      : 0;
  const loyaltyCentsDom =
    (ticket.loyaltyDiscountCents || 0) > 0 ? Number(ticket.loyaltyDiscountCents || 0) : 0;
  const remiseHorsPromoDom = Math.max(
    0,
    ticket.discountTotalCents - promoCentsDom - loyaltyCentsDom
  );
  if (remiseHorsPromoDom > 0) {
    ajouterLigneTable(tbodyTotaux, libelles.remise, `-${formaterMontant(remiseHorsPromoDom, devise)}`);
  }
  if (promoCentsDom > 0) {
    ajouterLigneTable(
      tbodyTotaux,
      `${libelles.promoLabel || 'Promo'} (${ticket.promoCode})`,
      `-${formaterMontant(promoCentsDom, devise)}`
    );
  }
  if (loyaltyCentsDom > 0) {
    ajouterLigneTable(
      tbodyTotaux,
      (libelles.loyaltyRedeemedLabel || 'Fidélité ({{pts}} pts)').replace(
        '{{pts}}',
        String(ticket.loyaltyPointsRedeemed || 0)
      ),
      `-${formaterMontant(loyaltyCentsDom, devise)}`
    );
  }
  if (ticket.taxTotalCents > 0) {
    ajouterLigneTable(tbodyTotaux, libelles.taxe, formaterMontant(ticket.taxTotalCents, devise));
  }
  ajouterLigneTable(tbodyTotaux, libelles.netAPayer, formaterMontant(ticket.totalCents, devise), {
    trClass: 'cl-grand',
  });
  tableTotaux.appendChild(tbodyTotaux);
  racine.appendChild(tableTotaux);
  racine.appendChild(creerEl('div', 'cl-sep'));

  const tablePaiement = creerEl('table');
  const tbodyPaiement = creerEl('tbody');
  const paiementsTicket =
    Array.isArray(ticket.payments) && ticket.payments.length > 0 ? ticket.payments : null;
  if (paiementsTicket) {
    for (const p of paiementsTicket) {
      const etiquette = p.channelLabel || p.method;
      const devP = String(p.currency || devise).toUpperCase();
      const detailDevise =
        devP !== String(devise).toUpperCase() && p.originalAmountCents > 0
          ? ` (${formaterMontant(p.originalAmountCents, devP as CodeDevise)})`
          : '';
      const refTexte = p.reference ? ` · ${libelles.refLabel || 'Réf.'}: ${p.reference}` : '';
      ajouterLigneTable(
        tbodyPaiement,
        `${etiquette}${detailDevise}${refTexte}`,
        formaterMontant(p.amountCents, devise),
        { trClass: 'cl-bold' }
      );
    }
  } else {
    ajouterLigneTable(tbodyPaiement, ticket.paymentChannelLabel, formaterMontant(ticket.totalCents, devise), {
      trClass: 'cl-bold',
    });
  }
  const aEspeces =
    ticket.paymentMethod === 'especes' ||
    Boolean(paiementsTicket?.some((p) => p.method === 'especes')) ||
    ticket.changeDueCents > 0;
  if (aEspeces) {
    ajouterLigneTable(tbodyPaiement, libelles.remis, formaterMontant(ticket.amountTenderedCents, devise));
    ajouterLigneTable(tbodyPaiement, libelles.rendu, formaterMontant(ticket.changeDueCents, devise), {
      trClass: 'cl-bold',
    });
  }
  if ((ticket.creditBalanceCents || 0) > 0) {
    ajouterLigneTable(
      tbodyPaiement,
      libelles.soldeCredit || 'Solde crédit client',
      formaterMontant(ticket.creditBalanceCents || 0, devise),
      { trClass: 'cl-bold' }
    );
  }
  tablePaiement.appendChild(tbodyPaiement);
  racine.appendChild(tablePaiement);

  if (ticket.isOfflinePending) {
    racine.appendChild(creerEl('div', 'cl-offline-box', libelles.horsLigneNote));
  }

  if (conditionsRetour.length > 0) {
    racine.appendChild(creerEl('div', 'cl-sep'));
    const policyBox = creerEl('div', 'cl-policy-box');
    for (const lignePol of conditionsRetour) {
      policyBox.appendChild(creerEl('p', undefined, lignePol));
    }
    racine.appendChild(policyBox);
  }

  if (codeBarreVal) {
    const wrap = creerEl('div', 'cl-barcode-wrap');
    const svg = creerSvgCodeBarreTicket(codeBarreVal);
    if (svg) wrap.appendChild(svg);
    wrap.appendChild(creerEl('div', 'cl-barcode-cap', `${libelles.codeBarresPrefix} ${codeBarreVal}`));
    racine.appendChild(wrap);
  }

  if ((ticket.loyaltyPointsEarned || 0) > 0) {
    racine.appendChild(creerEl('div', 'cl-sep'));
    racine.appendChild(
      creerEl(
        'div',
        'cl-center cl-bold',
        (libelles.loyaltyEarnedLabel || 'Points fidélité gagnés : +{{pts}}').replace(
          '{{pts}}',
          String(ticket.loyaltyPointsEarned)
        )
      )
    );
  }

  racine.appendChild(creerEl('div', 'cl-sep'));
  racine.appendChild(creerEl('div', 'cl-center cl-muted', libelles.merci));

  return monterEtImprimerNoeudThermique(racine, largeurMm, ticket.receiptNumber);
}

/** Imprime un rapport Z journalier thermique (58 ou 80 mm) directement via @media print synchrone. */
export function imprimerRapportZThermique(params: {
  companyName: string;
  date: string;
  cashierName: string;
  registerName?: string;
  currency: CodeDevise | string;
  count: number;
  totalCents: number;
  byMethod: Array<{ label: string; count: number; totalCents: number }>;
  pendingCount: number;
  cashInCents?: number;
  cashOutCents?: number;
  cashTransfersCents?: number;
  expectedCashCents?: number | null;
  countedCashCents?: number | null;
  varianceCents?: number | null;
  blindClose?: boolean;
  balancesByCurrency?: Record<string, BalanceDeviseCaisse>;
  largeurMm: LargeurPapierThermique;
  libelles: LibellesTicketThermique;
}): boolean {
  if (typeof document === 'undefined') return false;
  const { largeurMm, libelles } = params;
  const devise = params.currency as CodeDevise;

  const racine = creerEl('div');
  racine.appendChild(creerEl('div', 'cl-center cl-title', params.companyName));
  racine.appendChild(creerEl('div', 'cl-sep-solid'));
  racine.appendChild(creerEl('div', 'cl-center cl-bold', libelles.rapportZ));
  if (params.blindClose) {
    racine.appendChild(
      creerEl('div', 'cl-center cl-muted', libelles.blindCloseZNotice || 'Clôture aveugle vérifiée')
    );
  }
  racine.appendChild(creerEl('div', 'cl-sep'));

  const tableMeta = creerEl('table');
  const tbodyMeta = creerEl('tbody');
  ajouterLigneTable(tbodyMeta, `${libelles.date}:`, params.date);
  ajouterLigneTable(tbodyMeta, `${libelles.caissier}:`, params.cashierName);
  if (params.registerName) {
    ajouterLigneTable(
      tbodyMeta,
      `${libelles.registerLabel || 'Poste caisse'}:`,
      params.registerName
    );
  }
  ajouterLigneTable(tbodyMeta, `${libelles.nbTickets}:`, String(params.count), {
    tdDroiteClass: 'cl-bold',
  });
  tableMeta.appendChild(tbodyMeta);
  racine.appendChild(tableMeta);
  racine.appendChild(creerEl('div', 'cl-sep'));

  racine.appendChild(creerEl('div', 'cl-bold', libelles.ventilation));
  const tableModes = creerEl('table');
  const tbodyModes = creerEl('tbody');
  for (const m of params.byMethod) {
    ajouterLigneTable(tbodyModes, `${m.label} (${m.count})`, formaterMontant(m.totalCents, devise));
  }
  tableModes.appendChild(tbodyModes);
  racine.appendChild(tableModes);

  if (
    params.cashInCents ||
    params.cashOutCents ||
    params.cashTransfersCents ||
    typeof params.expectedCashCents === 'number' ||
    typeof params.countedCashCents === 'number' ||
    typeof params.varianceCents === 'number'
  ) {
    racine.appendChild(creerEl('div', 'cl-sep'));
    const tableMvts = creerEl('table');
    const tbodyMvts = creerEl('tbody');
    if (params.cashInCents) {
      ajouterLigneTable(
        tbodyMvts,
        libelles.entreesCaisse || 'Entrées caisse',
        `+${formaterMontant(params.cashInCents, devise)}`
      );
    }
    if (params.cashOutCents) {
      ajouterLigneTable(
        tbodyMvts,
        libelles.sortiesCaisse || 'Sorties coffre',
        `-${formaterMontant(params.cashOutCents, devise)}`
      );
    }
    if (params.cashTransfersCents) {
      ajouterLigneTable(
        tbodyMvts,
        libelles.transfertsCaisse || 'Transferts',
        `-${formaterMontant(params.cashTransfersCents, devise)}`
      );
    }
    if (typeof params.expectedCashCents === 'number') {
      ajouterLigneTable(
        tbodyMvts,
        libelles.especeAttendu || 'Espèces attendues',
        formaterMontant(params.expectedCashCents, devise),
        { trClass: 'cl-bold' }
      );
    }
    if (typeof params.countedCashCents === 'number') {
      ajouterLigneTable(
        tbodyMvts,
        libelles.countedCashLabel || 'Espèces comptées',
        formaterMontant(params.countedCashCents, devise)
      );
    }
    if (typeof params.varianceCents === 'number') {
      ajouterLigneTable(
        tbodyMvts,
        libelles.varianceLabel || 'Écart de caisse',
        `${params.varianceCents > 0 ? '+' : ''}${formaterMontant(params.varianceCents, devise)}`,
        { trClass: 'cl-bold' }
      );
    }
    tableMvts.appendChild(tbodyMvts);
    racine.appendChild(tableMvts);
  }

  const curEntries = params.balancesByCurrency
    ? Object.entries(params.balancesByCurrency)
    : [];
  if (curEntries.length > 1) {
    racine.appendChild(creerEl('div', 'cl-sep'));
    racine.appendChild(
      creerEl('div', 'cl-bold', libelles.multiCurrencyDrawerLabel || 'Tiroir par devise')
    );
    const tableCur = creerEl('table');
    const tbodyCur = creerEl('tbody');
    for (const [curK, bal] of curEntries) {
      const expCur = typeof bal.expectedCashCents === 'number' ? bal.expectedCashCents : null;
      const cntCur = typeof bal.countedCashCents === 'number' ? bal.countedCashCents : null;
      const valAff =
        cntCur !== null
          ? formaterMontant(cntCur, curK as CodeDevise)
          : expCur !== null
            ? formaterMontant(expCur, curK as CodeDevise)
            : '—';
      ajouterLigneTable(tbodyCur, curK, valAff);
    }
    tableCur.appendChild(tbodyCur);
    racine.appendChild(tableCur);
  }

  racine.appendChild(creerEl('div', 'cl-sep'));

  const tableTotal = creerEl('table');
  const tbodyTotal = creerEl('tbody');
  ajouterLigneTable(tbodyTotal, libelles.totalBrut, formaterMontant(params.totalCents, devise), {
    trClass: 'cl-grand',
  });
  tableTotal.appendChild(tbodyTotal);
  racine.appendChild(tableTotal);

  if (params.pendingCount > 0) {
    racine.appendChild(creerEl('div', 'cl-sep'));
    racine.appendChild(
      creerEl('div', 'cl-center cl-bold', `${libelles.horsLigneNote} (${params.pendingCount})`)
    );
  }

  return monterEtImprimerNoeudThermique(racine, largeurMm, `Z-${params.date}`);
}

/** Bip sonore discret Web Audio lors d'un scan code-barres USB. */
export function jouerBipScanner(succes = true): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = succes ? 'sine' : 'triangle';
    osc.frequency.value = succes ? 1180 : 320;
    gain.gain.value = 0.06;
    osc.connect(gain);
    gain.connect(ctx.destination);
    const now = ctx.currentTime;
    osc.start(now);
    osc.stop(now + (succes ? 0.075 : 0.16));
    osc.onended = () => {
      void ctx.close().catch(() => undefined);
    };
  } catch {
    // Web Audio indisponible ou bloqué avant interaction utilisateur
  }
}
