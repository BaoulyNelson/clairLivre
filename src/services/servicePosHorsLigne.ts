// ============================================================================
// SERVICE CAISSE (POS) HORS-LIGNE, IMPRESSION THERMIQUE (58/80mm) & BIP USB
// ============================================================================
// NOTE: Aucun window.open / window.alert (impression via <iframe> caché).
// Toutes les chaînes dynamiques sont échappées avant injection dans le ticket.
// ============================================================================

import type { CodeDevise } from '../types/comptabilite';
import { formaterMontant } from '../utilitaires/monnaie';

export type MethodePaiementPos = 'especes' | 'carte' | 'mobile_money' | 'virement' | 'cheque';
export type LargeurPapierThermique = 58 | 80;

export interface LigneVentePosPayload {
  productId?: string;
  sku?: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  discountPercent: number;
  taxRateId?: string;
  taxRatePercent?: number;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
}

export interface VentePosPayload {
  posTxId: string;
  occurredAt: string;
  date: string;
  customerId?: string;
  customerName: string;
  paymentMethod: MethodePaiementPos;
  paymentChannelLabel: string;
  bankAccountId?: string;
  cartDiscountPercent: number;
  amountTenderedCents: number;
  notes?: string;
  lines: LigneVentePosPayload[];
}

export interface TicketPosDonnees {
  posTxId: string;
  receiptNumber: string;
  occurredAt: string;
  date: string;
  companyName: string;
  companyAddress?: string;
  companyPhone?: string;
  companyNif?: string;
  cashierName: string;
  customerName: string;
  currency: CodeDevise | string;
  lines: LigneVentePosPayload[];
  subtotalCents: number;
  discountTotalCents: number;
  taxTotalCents: number;
  totalCents: number;
  paymentMethod: MethodePaiementPos;
  paymentChannelLabel: string;
  amountTenderedCents: number;
  changeDueCents: number;
  isOfflinePending?: boolean;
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
}

export interface LibellesTicketThermique {
  recuVente: string;
  rapportZ: string;
  numero: string;
  date: string;
  caissier: string;
  client: string;
  article: string;
  qte: string;
  total: string;
  sousTotal: string;
  remise: string;
  taxe: string;
  netAPayer: string;
  paiement: string;
  remis: string;
  rendu: string;
  horsLigneNote: string;
  merci: string;
  nbTickets: string;
  totalBrut: string;
  ventilation: string;
  nif: string;
}

const PREFIXE_FILE_POS = 'clairlivre_pos_queue_v1_';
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

function cleEntreprise(companyId: string): string {
  return `${PREFIXE_FILE_POS}${companyId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

export function listerVentesPosEnAttente(companyId: string): VentePosEnAttente[] {
  if (!companyId) return [];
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

function ecrireVentesPosEnAttente(companyId: string, liste: VentePosEnAttente[]): boolean {
  if (!companyId) return false;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    if (liste.length === 0) {
      window.localStorage.removeItem(cleEntreprise(companyId));
    } else {
      window.localStorage.setItem(cleEntreprise(companyId), JSON.stringify(liste));
    }
    return true;
  } catch {
    return false;
  }
}

export function ajouterVentePosEnAttente(companyId: string, entree: VentePosEnAttente): VentePosEnAttente[] {
  const courante = listerVentesPosEnAttente(companyId).filter((v) => v.posTxId !== entree.posTxId);
  const maj = [entree, ...courante];
  ecrireVentesPosEnAttente(companyId, maj);
  return maj;
}

export function retirerVentePosEnAttente(companyId: string, posTxId: string): VentePosEnAttente[] {
  const maj = listerVentesPosEnAttente(companyId).filter((v) => v.posTxId !== posTxId);
  ecrireVentesPosEnAttente(companyId, maj);
  return maj;
}

export function marquerErreurVentePos(
  companyId: string,
  posTxId: string,
  messageErreur: string
): VentePosEnAttente[] {
  const maj = listerVentesPosEnAttente(companyId).map((v) =>
    v.posTxId === posTxId
      ? { ...v, retryCount: (v.retryCount || 0) + 1, lastError: messageErreur.slice(0, 240) }
      : v
  );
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

/** Échappement strict HTML pour prévenir toute injection dans les tickets thermiques imprimés. */
export function echapperHtml(texte: unknown): string {
  return String(texte ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function genererHtmlTicketThermique(
  ticket: TicketPosDonnees,
  largeurMm: LargeurPapierThermique,
  libelles: LibellesTicketThermique
): string {
  const largeurContenu = largeurMm === 58 ? '54mm' : '74mm';
  const taillePolice = largeurMm === 58 ? '10px' : '11.5px';
  const devise = ticket.currency as CodeDevise;
  const dateAff = (() => {
    const d = new Date(ticket.occurredAt);
    if (Number.isNaN(d.getTime())) return ticket.date;
    return `${ticket.date} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  })();

  const lignesHtml = ticket.lines
    .map((l) => {
      const rem = l.discountPercent > 0 ? ` (-${Number(l.discountPercent).toFixed(0)}%)` : '';
      const detailPrix = `${l.quantity} x ${formaterMontant(l.unitPriceCents, devise)}${rem}`;
      return `
        <tr>
          <td colspan="2" class="item-name">${echapperHtml(l.description)}</td>
        </tr>
        <tr class="item-sub">
          <td>${echapperHtml(detailPrix)}</td>
          <td class="num">${echapperHtml(formaterMontant(l.totalCents, devise))}</td>
        </tr>
      `;
    })
    .join('');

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
  .muted { font-size: ${largeurMm === 58 ? '9px' : '10px'}; }
  .sep { border-top: 1px dashed #000; margin: 5px 0; }
  .sep-solid { border-top: 1.5px solid #000; margin: 5px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 1px 0; vertical-align: top; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .item-name { font-weight: 600; padding-top: 3px; word-break: break-word; }
  .item-sub td { font-size: ${largeurMm === 58 ? '9px' : '10px'}; padding-bottom: 2px; }
  .grand td { font-size: ${largeurMm === 58 ? '12px' : '13.5px'}; font-weight: 700; padding: 3px 0; }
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
    <div class="title">${echapperHtml(ticket.companyName)}</div>
    ${ticket.companyAddress ? `<div class="muted">${echapperHtml(ticket.companyAddress)}</div>` : ''}
    ${ticket.companyPhone ? `<div class="muted">${echapperHtml(ticket.companyPhone)}</div>` : ''}
    ${ticket.companyNif ? `<div class="muted">${echapperHtml(libelles.nif)}: ${echapperHtml(ticket.companyNif)}</div>` : ''}
  </div>
  <div class="sep-solid"></div>
  <div class="center bold">${echapperHtml(libelles.recuVente)}</div>
  <div class="sep"></div>
  <table>
    <tr><td>${echapperHtml(libelles.numero)}:</td><td class="num bold">${echapperHtml(ticket.receiptNumber)}</td></tr>
    <tr><td>${echapperHtml(libelles.date)}:</td><td class="num">${echapperHtml(dateAff)}</td></tr>
    <tr><td>${echapperHtml(libelles.caissier)}:</td><td class="num">${echapperHtml(ticket.cashierName)}</td></tr>
    <tr><td>${echapperHtml(libelles.client)}:</td><td class="num">${echapperHtml(ticket.customerName)}</td></tr>
  </table>
  <div class="sep"></div>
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
  <div class="sep"></div>
  <table>
    <tr><td>${echapperHtml(libelles.sousTotal)}</td><td class="num">${echapperHtml(formaterMontant(ticket.subtotalCents, devise))}</td></tr>
    ${
      ticket.discountTotalCents > 0
        ? `<tr><td>${echapperHtml(libelles.remise)}</td><td class="num">-${echapperHtml(formaterMontant(ticket.discountTotalCents, devise))}</td></tr>`
        : ''
    }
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
    <tr><td>${echapperHtml(libelles.paiement)}</td><td class="num bold">${echapperHtml(ticket.paymentChannelLabel)}</td></tr>
    ${
      ticket.paymentMethod === 'especes'
        ? `
      <tr><td>${echapperHtml(libelles.remis)}</td><td class="num">${echapperHtml(formaterMontant(ticket.amountTenderedCents, devise))}</td></tr>
      <tr class="bold"><td>${echapperHtml(libelles.rendu)}</td><td class="num">${echapperHtml(formaterMontant(ticket.changeDueCents, devise))}</td></tr>
    `
        : ''
    }
  </table>
  ${
    ticket.isOfflinePending
      ? `<div class="offline-box">${echapperHtml(libelles.horsLigneNote)}</div>`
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
  currency: CodeDevise | string;
  count: number;
  totalCents: number;
  byMethod: Array<{ label: string; count: number; totalCents: number }>;
  pendingCount: number;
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
  <div class="sep"></div>
  <table>
    <tr><td>${echapperHtml(libelles.date)}:</td><td class="num">${echapperHtml(params.date)}</td></tr>
    <tr><td>${echapperHtml(libelles.caissier)}:</td><td class="num">${echapperHtml(params.cashierName)}</td></tr>
    <tr><td>${echapperHtml(libelles.nbTickets)}:</td><td class="num bold">${params.count}</td></tr>
  </table>
  <div class="sep"></div>
  <div class="bold">${echapperHtml(libelles.ventilation)}</div>
  <table>${rows}</table>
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

/**
 * Imprime un ticket HTML via un <iframe> caché (compatible iFrame sandbox, jamais window.open).
 * Si un tiroir-caisse RJ11 est branché sur l'imprimante thermique, le pilote ouvre le tiroir automatiquement.
 */
export function imprimerHtmlViaIframe(html: string): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      iframe.remove();
      return false;
    }
    doc.open();
    doc.write(html);
    doc.close();

    const lancerImpression = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // Ignorer si l'impression est annulée par le navigateur
      } finally {
        window.setTimeout(() => {
          iframe.remove();
        }, 1500);
      }
    };

    window.setTimeout(lancerImpression, 120);
    return true;
  } catch {
    return false;
  }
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
