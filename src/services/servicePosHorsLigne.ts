// ============================================================================
// SERVICE CAISSE (POS) HORS-LIGNE, IMPRESSION THERMIQUE (58/80mm) & BIP USB
// ============================================================================
// NOTE: Aucun window.open / window.alert / document.write / innerHTML.
// L'impression thermique utilise un conteneur DOM @media print synchrone.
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
  companyLogoDataUrl?: string;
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
  .logo { display: block; max-width: 34mm; max-height: 14mm; object-fit: contain; margin: 0 auto 3px; }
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
    ${logo ? `<img class="logo" src="${echapperHtml(logo)}" alt="${echapperHtml(ticket.companyName)}" />` : ''}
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
      ticket.paymentMethod === 'especes' || ticket.changeDueCents > 0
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
    const tailleGrand = largeurMm === 58 ? '12px' : '13.5px';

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
        #${ID_HOTE_IMPRESSION} .cl-sep-solid { border-top: 1.5px solid #000; margin: 5px 0; }
        #${ID_HOTE_IMPRESSION} table { width: 100%; border-collapse: collapse; }
        #${ID_HOTE_IMPRESSION} td { padding: 1px 0; vertical-align: top; }
        #${ID_HOTE_IMPRESSION} .cl-num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
        #${ID_HOTE_IMPRESSION} .cl-item-name { font-weight: 700; padding-top: 3px; word-break: break-word; }
        #${ID_HOTE_IMPRESSION} .cl-item-sub td { font-size: ${tailleMuted}; padding-bottom: 2px; }
        #${ID_HOTE_IMPRESSION} .cl-grand td { font-size: ${tailleGrand}; font-weight: 700; padding: 3px 0; }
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
  const dateAff = (() => {
    const d = new Date(ticket.occurredAt);
    if (Number.isNaN(d.getTime())) return ticket.date;
    return `${ticket.date} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  })();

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
  if (ticket.companyNif) {
    entete.appendChild(creerEl('div', 'cl-muted', `${libelles.nif}: ${ticket.companyNif}`));
  }
  racine.appendChild(entete);
  racine.appendChild(creerEl('div', 'cl-sep-solid'));
  racine.appendChild(creerEl('div', 'cl-center cl-bold', libelles.recuVente));
  racine.appendChild(creerEl('div', 'cl-sep'));

  const tableMeta = creerEl('table');
  const tbodyMeta = creerEl('tbody');
  ajouterLigneTable(tbodyMeta, `${libelles.numero}:`, ticket.receiptNumber, { tdDroiteClass: 'cl-bold' });
  ajouterLigneTable(tbodyMeta, `${libelles.date}:`, dateAff);
  ajouterLigneTable(tbodyMeta, `${libelles.caissier}:`, ticket.cashierName);
  ajouterLigneTable(tbodyMeta, `${libelles.client}:`, ticket.customerName);
  tableMeta.appendChild(tbodyMeta);
  racine.appendChild(tableMeta);
  racine.appendChild(creerEl('div', 'cl-sep'));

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
  }
  tableArticles.appendChild(tbodyArticles);
  racine.appendChild(tableArticles);
  racine.appendChild(creerEl('div', 'cl-sep'));

  const tableTotaux = creerEl('table');
  const tbodyTotaux = creerEl('tbody');
  ajouterLigneTable(tbodyTotaux, libelles.sousTotal, formaterMontant(ticket.subtotalCents, devise));
  if (ticket.discountTotalCents > 0) {
    ajouterLigneTable(tbodyTotaux, libelles.remise, `-${formaterMontant(ticket.discountTotalCents, devise)}`);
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
  ajouterLigneTable(tbodyPaiement, libelles.paiement, ticket.paymentChannelLabel, {
    tdDroiteClass: 'cl-bold',
  });
  if (ticket.paymentMethod === 'especes' || ticket.changeDueCents > 0) {
    ajouterLigneTable(tbodyPaiement, libelles.remis, formaterMontant(ticket.amountTenderedCents, devise));
    ajouterLigneTable(tbodyPaiement, libelles.rendu, formaterMontant(ticket.changeDueCents, devise), {
      trClass: 'cl-bold',
    });
  }
  tablePaiement.appendChild(tbodyPaiement);
  racine.appendChild(tablePaiement);

  if (ticket.isOfflinePending) {
    racine.appendChild(creerEl('div', 'cl-offline-box', libelles.horsLigneNote));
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
  currency: CodeDevise | string;
  count: number;
  totalCents: number;
  byMethod: Array<{ label: string; count: number; totalCents: number }>;
  pendingCount: number;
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
  racine.appendChild(creerEl('div', 'cl-sep'));

  const tableMeta = creerEl('table');
  const tbodyMeta = creerEl('tbody');
  ajouterLigneTable(tbodyMeta, `${libelles.date}:`, params.date);
  ajouterLigneTable(tbodyMeta, `${libelles.caissier}:`, params.cashierName);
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
