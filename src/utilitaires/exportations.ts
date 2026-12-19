// ============================================================================
// UTILITAIRES D'EXPORTATION & IMPORTATION RÉELS (PDF A4, EXCEL .XLSX, CSV)
// ============================================================================

import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import type {
  DonneesBilan,
  DonneesCompteResultat,
  DonneesFluxTresorerie,
} from '../moteur/moteurComptable';
import { obtenirDictionnaire, traduire } from '../traductions';
import type {
  BulletinPaie,
  Client,
  CodeDevise,
  DocumentVente,
  EncaissementClient,
  ParametresEntreprise,
} from '../types/comptabilite';
import {
  calculerNombreArticlesTicket,
  calculerNumeroCommandeTicket,
  construireStatutClotureTicket,
  formaterDateHeureTicketPos,
  formaterNombreArticlesTicket,
  genererDataUrlCodeBarreTicket,
  obtenirConditionsRetourTicket,
  obtenirValeurCodeBarreTicket,
  type LargeurPapierThermique,
  type LibellesTicketThermique,
  type TicketPosDonnees,
} from '../services/servicePosHorsLigne';
import {
  genererLignesModeleImportMassePaie,
  type TypeImportMassePaie,
} from './importMassePaie';
import { formaterDateFr, formaterMontant } from './monnaie';

function normaliserTexteExport(texte: unknown): string {
  if (texte === null || texte === undefined) return '';
  return String(texte)
    .replace(/[\u202F\u00A0\u2009\u2007]/g, ' ')
    .replace(/\u2212/g, '-');
}

function normaliserTextePdf(texte: unknown): string {
  return normaliserTexteExport(texte)
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->');
}

function ecrireTextePdf(
  pdf: jsPDF,
  texte: unknown,
  x: number,
  y: number,
  options?: Parameters<jsPDF['text']>[3]
): void {
  pdf.text(normaliserTextePdf(texte), x, y, options);
}

/** Exporte un tableau d'objets vers un fichier Excel (.xlsx). */
export function exporterVersExcel(
  nomFichier: string,
  nomFeuille: string,
  lignes: Record<string, unknown>[]
): void {
  const lignesPropres = lignes.map((ligne) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(ligne)) {
      out[k] = typeof v === 'string' ? normaliserTexteExport(v) : v;
    }
    return out;
  });
  const feuille = XLSX.utils.json_to_sheet(lignesPropres);
  const classeur = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(classeur, feuille, nomFeuille.slice(0, 31));
  XLSX.writeFile(classeur, nomFichier.endsWith('.xlsx') ? nomFichier : `${nomFichier}.xlsx`);
}

/** Exporte un tableau d'objets vers un fichier CSV UTF-8 avec séparateur point-virgule (standard Excel FR). */
export function exporterVersCsv(nomFichier: string, lignes: Record<string, unknown>[]): void {
  if (lignes.length === 0) return;
  const entetes = Object.keys(lignes[0]);
  const echapperCellule = (val: unknown) => {
    const texte = normaliserTexteExport(val);
    return `"${texte.replace(/"/g, '""')}"`;
  };
  const lignesCsv = [
    entetes.map(echapperCellule).join(';'),
    ...lignes.map((ligne) => entetes.map((h) => echapperCellule(ligne[h])).join(';')),
  ];
  const blob = new Blob(['\uFEFF' + lignesCsv.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  telechargerBlob(blob, nomFichier.endsWith('.csv') ? nomFichier : `${nomFichier}.csv`);
}

/** Lit un fichier Excel ou CSV importé par l'utilisateur et retourne ses colonnes et lignes. */
export async function analyserTableurImporte(fichier: File): Promise<{
  headers: string[];
  rows: Record<string, string>[];
}> {
  const tampon = await fichier.arrayBuffer();
  const nom = fichier.name.toLowerCase();
  if (/\.(xlsx|xls)$/.test(nom)) {
    const bytes = new Uint8Array(tampon);
    if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) {
      throw new Error('Format invalide : le fichier portant l’extension Excel n’est pas un classeur XLSX/XLS valide.');
    }
  }
  let classeur;
  try {
    classeur = XLSX.read(tampon, { type: 'array' });
  } catch {
    throw new Error('Format invalide : impossible de lire ce fichier comme un tableur Excel ou CSV.');
  }
  const premiereFeuille = classeur.SheetNames?.[0];
  if (!premiereFeuille) throw new Error('Format invalide : aucune feuille tableur n’a été trouvée.');
  const feuille = classeur.Sheets[premiereFeuille];
  const lignesBrutes = XLSX.utils.sheet_to_json<Record<string, unknown>>(feuille, { defval: '' });
  const headers = lignesBrutes.length > 0 ? Object.keys(lignesBrutes[0]) : [];
  const rows = lignesBrutes.map((r) => {
    const propre: Record<string, string> = {};
    for (const h of headers) {
      propre[h] = String(r[h] ?? '').trim();
    }
    return propre;
  });
  return { headers, rows };
}

/** Génère et télécharge un modèle Excel (.xlsx) ou CSV pour l'import massif Paie / Prestataires / Notes de frais. */
export function telechargerModeleImportMassePaie(
  type: TypeImportMassePaie,
  format: 'xlsx' | 'csv',
  currency: CodeDevise,
  options?: { sampleEmployeeRef?: string; sampleAccountCode?: string; todayIso?: string }
): void {
  const lignes = genererLignesModeleImportMassePaie(type, currency, options);
  const nomsFichier: Record<TypeImportMassePaie, string> = {
    employes: 'modele_import_employes',
    prestataires: 'modele_import_prestataires',
    notes_frais: 'modele_import_notes_frais',
  };
  const feuilles: Record<TypeImportMassePaie, string> = {
    employes: 'Employes',
    prestataires: 'Prestataires',
    notes_frais: 'NotesFrais',
  };
  const base = nomsFichier[type];
  if (format === 'csv') {
    exporterVersCsv(`${base}.csv`, lignes);
  } else {
    exporterVersExcel(`${base}.xlsx`, feuilles[type], lignes);
  }
}

export function telechargerBlob(blob: Blob, nomFichier: string): void {
  const url = URL.createObjectURL(blob);
  const lien = document.createElement('a');
  lien.href = url;
  lien.download = nomFichier;
  document.body.appendChild(lien);
  lien.click();
  document.body.removeChild(lien);
  URL.revokeObjectURL(url);
}

/** Génère un PDF A4 professionnel pour une facture, un devis ou un avoir. */
export function genererPdfDocumentVente(parametres: {
  doc: DocumentVente;
  customer: Client;
  company: ParametresEntreprise;
}): void {
  const { doc, customer, company } = parametres;
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const largeurPage = 210;

  // En-tête couleur marque
  pdf.setFillColor(5, 150, 105);
  pdf.rect(0, 0, largeurPage, 6, 'F');

  let decalageLogoX = 16;
  if (company.logoDataUrl) {
    try {
      const format = company.logoDataUrl.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG';
      pdf.addImage(company.logoDataUrl, format, 16, 13, 18, 18);
      decalageLogoX = 38;
    } catch {
      decalageLogoX = 16;
    }
  }

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(18);
  pdf.setTextColor(15, 23, 42);
  ecrireTextePdf(pdf, company.name, decalageLogoX, 22);

  const d = obtenirDictionnaire().exportsPdf;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(71, 85, 105);
  ecrireTextePdf(pdf, `${company.address} · ${company.city}, ${company.country}`, decalageLogoX, 28);
  const libelleIdFiscal = company.taxIdLabel || d.idFiscalDefaut;
  const libelleTaxe = company.indirectTaxLabel || d.taxeDefaut;
  const coordonneesEntreprise = [
    company.phone?.trim() ? `${d.telCourt} ${company.phone.trim()}` : '',
    company.email?.trim() ? `${d.courrielCourt} ${company.email.trim()}` : '',
    company.nif?.trim() ? `${libelleIdFiscal} : ${company.nif.trim()}` : '',
  ].filter(Boolean);
  if (coordonneesEntreprise.length > 0) {
    ecrireTextePdf(pdf, coordonneesEntreprise.join(' · '), decalageLogoX, 33);
  }

  const libellesType: Record<DocumentVente['type'], string> = {
    facture: d.typesVente.facture,
    prefacture: d.typesVente.prefacture,
    devis: d.typesVente.devis,
    commande: d.typesVente.commande,
    note_credit: d.typesVente.note_credit,
    recu_vente: d.typesVente.recu_vente,
    bon_livraison: d.typesVente.bon_livraison,
  };

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(16);
  pdf.setTextColor(5, 150, 105);
  ecrireTextePdf(pdf, libellesType[doc.type] || d.typesVente.document, 194, 22, { align: 'right' });

  pdf.setFontSize(10);
  pdf.setTextColor(15, 23, 42);
  ecrireTextePdf(pdf, traduire('exportsPdf.numDoc', { num: doc.number }), 194, 28, { align: 'right' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(71, 85, 105);
  ecrireTextePdf(pdf, traduire('exportsPdf.dateColon', { date: formaterDateFr(doc.date) }), 194, 33, { align: 'right' });
  ecrireTextePdf(pdf, traduire('exportsPdf.echeanceColon', { date: formaterDateFr(doc.dueDate) }), 194, 38, { align: 'right' });

  // Bloc Client
  pdf.setDrawColor(226, 232, 240);
  pdf.setFillColor(248, 250, 252);
  pdf.roundedRect(16, 46, 178, 24, 2, 2, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(100, 116, 139);
  ecrireTextePdf(pdf, d.destinataireClient, 20, 52);
  pdf.setFontSize(11);
  pdf.setTextColor(15, 23, 42);
  ecrireTextePdf(pdf, customer.name, 20, 58);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(71, 85, 105);
  ecrireTextePdf(
    pdf,
    `${customer.address}, ${customer.city} · ${libelleIdFiscal} : ${customer.nif || '—'}`,
    20,
    64
  );

  // Tableau des lignes
  let y = 80;
  pdf.setFillColor(241, 245, 249);
  pdf.rect(16, y, 178, 8, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(51, 65, 85);
  ecrireTextePdf(pdf, d.colDescription, 19, y + 5.5);
  ecrireTextePdf(pdf, d.colQte, 112, y + 5.5, { align: 'right' });
  ecrireTextePdf(pdf, d.colPuHt, 142, y + 5.5, { align: 'right' });
  ecrireTextePdf(pdf, libelleTaxe, 164, y + 5.5, { align: 'right' });
  ecrireTextePdf(pdf, d.colTotalTtc, 191, y + 5.5, { align: 'right' });

  y += 11;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);

  for (const ligne of doc.lines) {
    const lignesDescription = pdf.splitTextToSize(normaliserTextePdf(ligne.description), 88);
    const hauteurLigne = Math.max(7, Math.max(1, lignesDescription.length) * 5);
    if (y + hauteurLigne > 245) {
      pdf.addPage();
      y = 20;
    }
    pdf.setTextColor(15, 23, 42);
    pdf.text(lignesDescription, 19, y);
    ecrireTextePdf(pdf, String(ligne.quantity), 112, y, { align: 'right' });
    ecrireTextePdf(pdf, formaterMontant(ligne.unitPriceCents, doc.currency, false), 142, y, { align: 'right' });
    ecrireTextePdf(pdf, formaterMontant(ligne.taxCents, doc.currency, false), 164, y, { align: 'right' });
    ecrireTextePdf(pdf, formaterMontant(ligne.totalCents, doc.currency, false), 191, y, { align: 'right' });
    y += hauteurLigne;
    pdf.setDrawColor(241, 245, 249);
    pdf.line(16, y - 3, 194, y - 3);
  }

  // Totaux & informations de règlement (incluant rendu monnaie POS)
  const cf = doc.customFields || {};
  const paymentMethod = String(cf.paymentMethod || '').trim().toLowerCase();
  const paymentChannelLabel = String(cf.paymentChannelLabel || '').trim();
  const parsedTendered =
    cf.amountTenderedCents !== undefined && cf.amountTenderedCents !== ''
      ? Number(cf.amountTenderedCents)
      : NaN;
  const parsedChange =
    cf.changeDueCents !== undefined && cf.changeDueCents !== ''
      ? Number(cf.changeDueCents)
      : NaN;
  const hasAmountTendered = Number.isFinite(parsedTendered) && parsedTendered > 0;
  const changeDueCents = Number.isFinite(parsedChange) ? Math.max(0, Math.round(parsedChange)) : 0;
  const showCashChange = hasAmountTendered && (paymentMethod === 'especes' || changeDueCents > 0);
  const discountTotalCents = Math.max(0, Math.round(Number(doc.discountTotalCents || 0)));

  const hauteurBlocTotaux =
    38 +
    (discountTotalCents > 0 ? 6 : 0) +
    (paymentChannelLabel ? 6 : 0) +
    (showCashChange ? 12 : 0);
  if (y + hauteurBlocTotaux > 264) {
    pdf.addPage();
    y = 20;
  }

  y += 6;
  const xLibelle = 148;
  const xVal = 191;
  pdf.setFontSize(9.5);
  pdf.setTextColor(71, 85, 105);
  ecrireTextePdf(pdf, d.sousTotalHtColon, xLibelle, y, { align: 'right' });
  ecrireTextePdf(pdf, formaterMontant(doc.subtotalCents, doc.currency), xVal, y, { align: 'right' });
  y += 6;
  if (discountTotalCents > 0) {
    ecrireTextePdf(pdf, d.remiseColon, xLibelle, y, { align: 'right' });
    ecrireTextePdf(pdf, `-${formaterMontant(discountTotalCents, doc.currency)}`, xVal, y, {
      align: 'right',
    });
    y += 6;
  }
  ecrireTextePdf(pdf, traduire('exportsPdf.taxesColon', { label: libelleTaxe }), xLibelle, y, { align: 'right' });
  ecrireTextePdf(pdf, formaterMontant(doc.taxTotalCents, doc.currency), xVal, y, { align: 'right' });
  y += 7;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11);
  pdf.setTextColor(5, 150, 105);
  ecrireTextePdf(pdf, d.totalTtcColon, xLibelle, y, { align: 'right' });
  ecrireTextePdf(pdf, formaterMontant(doc.totalCents, doc.currency), xVal, y, { align: 'right' });
  y += 6;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(71, 85, 105);
  ecrireTextePdf(pdf, d.dejaRegleColon, xLibelle, y, { align: 'right' });
  ecrireTextePdf(pdf, formaterMontant(doc.paidCents, doc.currency), xVal, y, { align: 'right' });
  y += 6;
  if (paymentChannelLabel) {
    ecrireTextePdf(pdf, d.modePaiementColon, xLibelle, y, { align: 'right' });
    ecrireTextePdf(pdf, paymentChannelLabel, xVal, y, { align: 'right' });
    y += 6;
  }
  if (showCashChange) {
    ecrireTextePdf(pdf, d.montantRemisColon, xLibelle, y, { align: 'right' });
    ecrireTextePdf(pdf, formaterMontant(Math.round(parsedTendered), doc.currency), xVal, y, {
      align: 'right',
    });
    y += 6;
    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(5, 150, 105);
    ecrireTextePdf(pdf, d.monnaieRendueColon, xLibelle, y, { align: 'right' });
    ecrireTextePdf(pdf, formaterMontant(changeDueCents, doc.currency), xVal, y, { align: 'right' });
    y += 6;
  }
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(15, 23, 42);
  ecrireTextePdf(pdf, d.netAPayerColon, xLibelle, y, { align: 'right' });
  ecrireTextePdf(
    pdf,
    formaterMontant(Math.max(0, doc.totalCents - (doc.withholdingCents || 0) - doc.paidCents), doc.currency),
    xVal,
    y,
    { align: 'right' }
  );

  // Pied de page légal
  const notesNettoyees = (doc.notes || '').replace(/\s*\[POS:[^\]]+\]\s*/g, ' ').trim();
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(100, 116, 139);
  ecrireTextePdf(pdf, notesNettoyees || company.defaultInvoiceTerms, 16, 272, { maxWidth: 178 });
  ecrireTextePdf(pdf, doc.legalMentions || company.defaultLegalMentions, 16, 282, { maxWidth: 178 });

  pdf.save(`${doc.number}.pdf`);
}

/** Génère un PDF au format ticket thermique (58 mm ou 80 mm) incluant le montant reçu, les conditions de retour et le code-barres. */
export function genererPdfTicketThermique(
  ticket: TicketPosDonnees,
  largeurMm: LargeurPapierThermique,
  libelles: LibellesTicketThermique
): void {
  const marge = largeurMm === 58 ? 3 : 4;
  const largeurUtile = largeurMm - marge * 2;
  const xCentre = largeurMm / 2;
  const xDroite = largeurMm - marge;
  const devise = ticket.currency as CodeDevise;
  const paiementsTicket =
    Array.isArray(ticket.payments) && ticket.payments.length > 0 ? ticket.payments : null;
  const afficherRendu =
    ticket.paymentMethod === 'especes' ||
    Boolean(paiementsTicket?.some((p) => p.method === 'especes')) ||
    ticket.changeDueCents > 0;
  const fontBase = largeurMm === 58 ? 7.2 : 8.2;
  const fontSmall = largeurMm === 58 ? 6.4 : 7.2;
  const fontPolicy = largeurMm === 58 ? 5.9 : 6.7;
  const fontTitle = largeurMm === 58 ? 9.5 : 10.8;
  const fontGrand = largeurMm === 58 ? 9.8 : 11.2;
  const pasLigne = largeurMm === 58 ? 3.5 : 3.9;
  const logo = ticket.companyLogoDataUrl?.startsWith('data:image/')
    ? ticket.companyLogoDataUrl
    : '';

  const dateAff = formaterDateHeureTicketPos(ticket.occurredAt, ticket.date);
  const orderNumber =
    ticket.orderNumber || calculerNumeroCommandeTicket(ticket.posTxId, ticket.receiptNumber);
  const stationCode = ticket.stationCode || '01';
  const statutCloture = construireStatutClotureTicket(ticket, libelles);
  const nbArticles = formaterNombreArticlesTicket(
    ticket.itemCount ?? calculerNombreArticlesTicket(ticket.lines)
  );
  const conditionsRetour = obtenirConditionsRetourTicket(ticket, libelles);
  const codeBarreVal = obtenirValeurCodeBarreTicket(ticket);
  const codeBarreDataUrl = codeBarreVal ? genererDataUrlCodeBarreTicket(codeBarreVal) : null;

  // Calcul préalable de la hauteur nécessaire pour éviter toute coupure
  const mesure = new jsPDF({ unit: 'mm', orientation: 'portrait', format: [largeurMm, 250] });
  mesure.setFont('courier', 'bold');
  mesure.setFontSize(fontBase);
  let lignesArticles = 0;
  for (const l of ticket.lines) {
    const wrapped = mesure.splitTextToSize(normaliserTextePdf(l.description), largeurUtile) as string[];
    lignesArticles += Math.max(1, wrapped.length) + 1.25;
  }
  mesure.setFont('courier', 'normal');
  mesure.setFontSize(fontSmall);
  const adrLignesMesure = ticket.companyAddress
    ? (mesure.splitTextToSize(normaliserTextePdf(ticket.companyAddress), largeurUtile) as string[]).length
    : 0;
  mesure.setFontSize(fontPolicy);
  let lignesPolicyMesure = 0;
  for (const pol of conditionsRetour) {
    const wrappedPol = mesure.splitTextToSize(normaliserTextePdf(pol), largeurUtile) as string[];
    lignesPolicyMesure += wrappedPol.length + 0.35;
  }

  const lignesEntete =
    2.5 +
    (logo ? 4 : 0) +
    adrLignesMesure +
    (ticket.companyPhone ? 1 : 0) +
    (ticket.companyEmail ? 1 : 0) +
    (ticket.companyNif ? 1 : 0);
  const promoPdfCents =
    ticket.promoCode && (ticket.promoDiscountCents || 0) > 0
      ? Number(ticket.promoDiscountCents || 0)
      : 0;
  const remiseHorsPromoPdfCents = Math.max(0, ticket.discountTotalCents - promoPdfCents);
  const lignesTotaux =
    3.5 +
    (remiseHorsPromoPdfCents > 0 ? 1 : 0) +
    (promoPdfCents > 0 ? 1 : 0) +
    (ticket.taxTotalCents > 0 ? 1 : 0) +
    (paiementsTicket ? Math.max(1, paiementsTicket.length) : 1) +
    ((ticket.creditBalanceCents || 0) > 0 ? 1 : 0) +
    (afficherRendu ? 2.5 : 0) +
    (ticket.isOfflinePending ? 2.5 : 0);
  const hauteurCodeBarreMm = codeBarreVal ? (codeBarreDataUrl ? 17 : 5) : 0;
  const hauteurMm = Math.max(
    110,
    Math.ceil(
      34 +
        hauteurCodeBarreMm +
        (lignesEntete + 9.5 + lignesArticles + lignesTotaux + lignesPolicyMesure + 3) * pasLigne
    )
  );

  const pdf = new jsPDF({ unit: 'mm', orientation: 'portrait', format: [largeurMm, hauteurMm] });
  pdf.setTextColor(0, 0, 0);
  let y = 7;

  const tracerLigne = (epaisseur = 0.25, pointille = true) => {
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineWidth(epaisseur);
    if (pointille) {
      pdf.setLineDashPattern([1, 1], 0);
    } else {
      pdf.setLineDashPattern([], 0);
    }
    pdf.line(marge, y, xDroite, y);
    pdf.setLineDashPattern([], 0);
    y += 3.2;
  };

  const tracerDoubleLigne = () => {
    pdf.setDrawColor(0, 0, 0);
    pdf.setLineDashPattern([], 0);
    pdf.setLineWidth(0.25);
    pdf.line(marge, y, xDroite, y);
    pdf.line(marge, y + 0.75, xDroite, y + 0.75);
    y += 3.6;
  };

  // En-tête entreprise
  if (logo) {
    try {
      const format = logo.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG';
      const proprietes = pdf.getImageProperties(logo);
      const largeurMax = largeurMm === 58 ? 20 : 26;
      const hauteurMax = 12;
      const ratio = Math.min(largeurMax / proprietes.width, hauteurMax / proprietes.height);
      const largeurLogo = proprietes.width * ratio;
      const hauteurLogo = proprietes.height * ratio;
      pdf.addImage(logo, format, xCentre - largeurLogo / 2, y, largeurLogo, hauteurLogo);
      y += hauteurLogo + 1.5;
    } catch {
      // An absent or invalid optional logo must not prevent the receipt from being downloaded.
    }
  }
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(fontTitle);
  const nomLignes = pdf.splitTextToSize(normaliserTextePdf(ticket.companyName), largeurUtile) as string[];
  for (const nl of nomLignes) {
    pdf.text(nl, xCentre, y, { align: 'center' });
    y += pasLigne + 0.4;
  }
  pdf.setFont('courier', 'normal');
  pdf.setFontSize(fontSmall);
  if (ticket.companyAddress) {
    const adrLignes = pdf.splitTextToSize(normaliserTextePdf(ticket.companyAddress), largeurUtile) as string[];
    for (const al of adrLignes) {
      pdf.text(al, xCentre, y, { align: 'center' });
      y += pasLigne - 0.5;
    }
  }
  if (ticket.companyPhone) {
    ecrireTextePdf(pdf, ticket.companyPhone, xCentre, y, { align: 'center' });
    y += pasLigne - 0.5;
  }
  if (ticket.companyEmail) {
    ecrireTextePdf(pdf, ticket.companyEmail, xCentre, y, { align: 'center' });
    y += pasLigne - 0.5;
  }
  if (ticket.companyNif) {
    ecrireTextePdf(pdf, `${libelles.nif}: ${ticket.companyNif}`, xCentre, y, { align: 'center' });
    y += pasLigne - 0.5;
  }

  y += 0.8;
  tracerLigne(0.45, false);

  pdf.setFont('courier', 'bold');
  pdf.setFontSize(fontBase + 0.4);
  ecrireTextePdf(pdf, libelles.recuVente, xCentre, y, { align: 'center' });
  y += pasLigne;
  tracerLigne(0.25, true);

  // Références commande/facture + statut clôture
  const ligneMeta = (label: string, val: string, boldVal = false) => {
    pdf.setFont('courier', 'normal');
    pdf.setFontSize(fontSmall);
    ecrireTextePdf(pdf, label, marge, y);
    pdf.setFont('courier', boldVal ? 'bold' : 'normal');
    ecrireTextePdf(pdf, val, xDroite, y, { align: 'right' });
    y += pasLigne - 0.3;
  };
  ligneMeta(libelles.commande, orderNumber);
  ligneMeta(libelles.numero, ticket.receiptNumber, true);
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(fontSmall);
  ecrireTextePdf(pdf, statutCloture, marge, y);
  y += pasLigne;
  tracerLigne(0.25, true);

  // Date/heure, caissier, poste, client
  ligneMeta(`${libelles.date}:`, dateAff);
  ligneMeta(`${libelles.caissier}:`, ticket.cashierName.slice(0, largeurMm === 58 ? 20 : 28));
  ligneMeta(`${libelles.station}:`, stationCode);
  ligneMeta(`${libelles.client}:`, ticket.customerName.slice(0, largeurMm === 58 ? 20 : 28));

  tracerLigne(0.25, true);

  // Nombre d'articles + séparateur double
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(fontSmall + 0.3);
  ecrireTextePdf(pdf, `${libelles.nbArticles}: ${nbArticles}`, marge, y);
  y += pasLigne - 0.4;
  tracerDoubleLigne();

  // En-tête articles
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(fontSmall);
  ecrireTextePdf(pdf, `${libelles.article} / ${libelles.qte}`, marge, y);
  ecrireTextePdf(pdf, libelles.total, xDroite, y, { align: 'right' });
  y += pasLigne;

  // Lignes d'articles
  for (const l of ticket.lines) {
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(fontBase);
    const wrapped = pdf.splitTextToSize(normaliserTextePdf(l.description), largeurUtile) as string[];
    for (const wl of wrapped) {
      pdf.text(wl, marge, y);
      y += pasLigne - 0.3;
    }
    const rem = l.discountPercent > 0 ? ` (-${Number(l.discountPercent).toFixed(0)}%)` : '';
    const detail = `${l.quantity} x ${formaterMontant(l.unitPriceCents, devise)}${rem}`;
    pdf.setFont('courier', 'normal');
    pdf.setFontSize(fontSmall);
    ecrireTextePdf(pdf, detail, marge, y);
    ecrireTextePdf(pdf, formaterMontant(l.totalCents, devise), xDroite, y, { align: 'right' });
    y += pasLigne + 0.3;
  }

  tracerDoubleLigne();

  // Totaux
  const ligneTotal = (label: string, val: string, bold = false, size = fontBase) => {
    pdf.setFont('courier', bold ? 'bold' : 'normal');
    pdf.setFontSize(size);
    ecrireTextePdf(pdf, label, marge, y);
    ecrireTextePdf(pdf, val, xDroite, y, { align: 'right' });
    y += pasLigne + (bold ? 0.6 : -0.1);
  };
  ligneTotal(libelles.sousTotal, formaterMontant(ticket.subtotalCents, devise));
  if (remiseHorsPromoPdfCents > 0) {
    ligneTotal(libelles.remise, `-${formaterMontant(remiseHorsPromoPdfCents, devise)}`);
  }
  if (promoPdfCents > 0) {
    ligneTotal(
      `${libelles.promoLabel || 'Promo'} (${ticket.promoCode})`,
      `-${formaterMontant(promoPdfCents, devise)}`
    );
  }
  if (ticket.taxTotalCents > 0) {
    ligneTotal(libelles.taxe, formaterMontant(ticket.taxTotalCents, devise));
  }
  y += 0.6;
  ligneTotal(libelles.netAPayer, formaterMontant(ticket.totalCents, devise), true, fontGrand);

  tracerLigne(0.25, true);

  // Règlement & monnaie rendue
  let resteMonnaiePdf = Math.max(0, ticket.changeDueCents || 0);
  const totalEspecesRecuPdf = paiementsTicket
    ? paiementsTicket
        .filter((pm) => pm.method === 'especes')
        .reduce((acc, pm) => acc + Math.max(0, pm.amountCents || 0), 0)
    : ticket.amountTenderedCents || 0;
  if (paiementsTicket) {
    for (const p of paiementsTicket) {
      const etiquette = p.channelLabel || p.method;
      const devP = String(p.currency || devise).toUpperCase();
      const detailDevise =
        devP !== String(devise).toUpperCase() && p.originalAmountCents > 0
          ? ` (${formaterMontant(p.originalAmountCents, devP as CodeDevise)})`
          : '';
      ligneTotal(
        `${etiquette}${detailDevise}`.slice(0, largeurMm === 58 ? 24 : 34),
        formaterMontant(p.amountCents, devise),
        true,
        fontSmall + 0.2
      );
      if (p.reference) {
        pdf.setFont('courier', 'normal');
        pdf.setFontSize(Math.max(5.5, fontSmall - 0.5));
        const refLignes = pdf.splitTextToSize(
          normaliserTextePdf(`  ${libelles.refLabel || 'Réf.'}: ${p.reference}`),
          largeurUtile
        ) as string[];
        for (const rl of refLignes) {
          pdf.text(rl, marge, y);
          y += pasLigne - 0.7;
        }
      }
      if (p.method === 'especes') {
        const recuLigne = Math.max(0, p.amountCents || 0);
        const monnaieLigne = Math.min(recuLigne, resteMonnaiePdf);
        resteMonnaiePdf = Math.max(0, resteMonnaiePdf - monnaieLigne);
        ligneTotal(
          '  Montant reçu',
          formaterMontant(recuLigne, devise),
          false,
          Math.max(5.5, fontSmall - 0.3)
        );
        ligneTotal(
          '  Monnaie rendue',
          formaterMontant(monnaieLigne, devise),
          false,
          Math.max(5.5, fontSmall - 0.3)
        );
      }
    }
  } else {
    ligneTotal(
      ticket.paymentChannelLabel,
      formaterMontant(ticket.totalCents, devise),
      true,
      fontSmall + 0.3
    );
    if (ticket.paymentMethod === 'especes') {
      ligneTotal(
        '  Montant reçu',
        formaterMontant(ticket.amountTenderedCents, devise),
        false,
        Math.max(5.5, fontSmall - 0.3)
      );
      ligneTotal(
        '  Monnaie rendue',
        formaterMontant(ticket.changeDueCents, devise),
        false,
        Math.max(5.5, fontSmall - 0.3)
      );
    }
  }
  if (afficherRendu) {
    ligneTotal('Total montant reçu', formaterMontant(totalEspecesRecuPdf, devise), true, fontSmall + 0.3);
    ligneTotal('Total monnaie rendue', formaterMontant(ticket.changeDueCents, devise), true, fontBase + 0.1);
  }
  if ((ticket.creditBalanceCents || 0) > 0) {
    ligneTotal(
      libelles.soldeCredit || 'Solde crédit client',
      formaterMontant(ticket.creditBalanceCents || 0, devise),
      true,
      fontSmall + 0.3
    );
  }

  if (ticket.isOfflinePending) {
    y += 1;
    pdf.setLineDashPattern([1, 1], 0);
    pdf.setLineWidth(0.25);
    const noteLignes = pdf.splitTextToSize(normaliserTextePdf(libelles.horsLigneNote), largeurUtile - 3) as string[];
    const hBox = Math.max(6, noteLignes.length * (pasLigne - 0.5) + 3);
    pdf.rect(marge, y - 1.5, largeurUtile, hBox);
    pdf.setLineDashPattern([], 0);
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(fontSmall - 0.5);
    let yBox = y + 2;
    for (const nl of noteLignes) {
      pdf.text(nl, xCentre, yBox, { align: 'center' });
      yBox += pasLigne - 0.5;
    }
    y += hBox + 1.5;
  }

  if (conditionsRetour.length > 0) {
    tracerLigne(0.25, true);
    pdf.setFont('courier', 'normal');
    pdf.setFontSize(fontPolicy);
    for (const pol of conditionsRetour) {
      const wrappedPol = pdf.splitTextToSize(normaliserTextePdf(pol), largeurUtile) as string[];
      for (const pl of wrappedPol) {
        pdf.text(pl, xCentre, y, { align: 'center' });
        y += pasLigne - 0.7;
      }
      y += 0.9;
    }
  }

  if (codeBarreVal) {
    y += 1;
    if (codeBarreDataUrl) {
      try {
        const props = pdf.getImageProperties(codeBarreDataUrl);
        const wMax = largeurUtile * 0.88;
        const hBar = 10.5;
        const wBar = Math.min(wMax, (props.width / Math.max(1, props.height)) * hBar);
        pdf.addImage(codeBarreDataUrl, 'PNG', xCentre - wBar / 2, y, wBar, hBar);
        y += hBar + 2.8;
      } catch {
        // Fallback texte seul si image indisponible
      }
    }
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(fontSmall);
    ecrireTextePdf(pdf, `${libelles.codeBarresPrefix} ${codeBarreVal}`, xCentre, y, { align: 'center' });
    y += pasLigne;
  }

  tracerLigne(0.25, true);
  pdf.setFont('courier', 'normal');
  pdf.setFontSize(fontSmall);
  const merciLignes = pdf.splitTextToSize(normaliserTextePdf(libelles.merci), largeurUtile) as string[];
  for (const ml of merciLignes) {
    pdf.text(ml, xCentre, y, { align: 'center' });
    y += pasLigne - 0.4;
  }

  const nomPropre = (ticket.receiptNumber || 'ticket_pos').replace(/[^A-Za-z0-9._-]/g, '_');
  pdf.save(`${nomPropre}.pdf`);
}

/** Génère un bulletin de paie individuel PDF A4. */
export function genererPdfBulletinPaie(parametres: {
  payslip: BulletinPaie;
  company: ParametresEntreprise;
  employeeRole: string;
  employeeCode: string;
}): void {
  const { payslip, company, employeeRole, employeeCode } = parametres;
  const d = obtenirDictionnaire().exportsPdf;
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  pdf.setFillColor(5, 150, 105);
  pdf.rect(0, 0, 210, 6, 'F');

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(16);
  ecrireTextePdf(pdf, d.bulletinTitre, 16, 20);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  ecrireTextePdf(pdf, traduire('exportsPdf.periodeColon', { periode: payslip.periodLabel }), 194, 20, { align: 'right' });

  const devise = company.primaryCurrency;
  const libelleIdFiscal = company.taxIdLabel || d.idFiscalDefaut;
  pdf.setFontSize(9.5);
  ecrireTextePdf(pdf, `${company.name} · ${libelleIdFiscal} : ${company.nif}`, 16, 28);
  ecrireTextePdf(pdf, `${company.address}, ${company.city}`, 16, 33);

  pdf.setDrawColor(226, 232, 240);
  pdf.setFillColor(248, 250, 252);
  pdf.roundedRect(16, 40, 178, 22, 2, 2, 'FD');
  pdf.setFont('helvetica', 'bold');
  ecrireTextePdf(pdf, traduire('exportsPdf.employeColon', { nom: payslip.employeeName, code: employeeCode }), 20, 48);
  pdf.setFont('helvetica', 'normal');
  ecrireTextePdf(pdf, traduire('exportsPdf.posteColon', { role: employeeRole }), 20, 55);

  const lignes: [string, string][] = [
    [d.paieSalaireBase, formaterMontant(payslip.baseSalaryCents, devise)],
    [d.paieIndemniteTransport, formaterMontant(payslip.allowanceCents, devise)],
    [d.paieHeuresSup, formaterMontant(payslip.overtimeCents, devise)],
    [d.paiePrimes, formaterMontant(payslip.bonusCents, devise)],
    [d.paieSalaireBrutTotal, formaterMontant(payslip.grossSalaryCents, devise)],
    [
      payslip.employeeSocialLabel || d.paieCotisSalarieDefaut,
      `- ${formaterMontant(payslip.onaEmployeeCents, devise)}`,
    ],
    [
      payslip.incomeTaxLabel || d.paieImpotRevenuDefaut,
      `- ${formaterMontant(payslip.iriTaxCents, devise)}`,
    ],
    [d.paieAutresRetenues, `- ${formaterMontant(payslip.otherDeductionsCents, devise)}`],
    [d.paieNetAPayer, formaterMontant(payslip.netPayableCents, devise)],
    [
      payslip.employerPensionLabel || d.paieCotisPatronaleRetraiteDefaut,
      formaterMontant(payslip.onaEmployerCents, devise),
    ],
    [
      payslip.employerHealthLabel || d.paieCotisPatronaleSanteDefaut,
      formaterMontant(payslip.ofatmaEmployerCents, devise),
    ],
    [d.paieCoutTotalEmployeur, formaterMontant(payslip.totalEmployerCostCents, devise)],
  ];

  let y = 74;
  for (const [libelle, val] of lignes) {
    const estTotal = libelle === d.paieSalaireBrutTotal || libelle === d.paieNetAPayer;
    pdf.setFont('helvetica', estTotal ? 'bold' : 'normal');
    pdf.setFontSize(estTotal ? 10.5 : 9.5);
    ecrireTextePdf(pdf, libelle, 20, y);
    ecrireTextePdf(pdf, val, 190, y, { align: 'right' });
    y += estTotal ? 10 : 7;
  }

  pdf.save(
    `${d.bulletinFichierPrefix}_${payslip.employeeName.replace(/\s+/g, '_')}_${payslip.periodLabel.replace(/\s+/g, '_')}.pdf`
  );
}

/** Exporte un rapport financier structuré en PDF A4. */
export function genererPdfRapportSimple(parametres: {
  title: string;
  subtitle: string;
  companyName: string;
  columns: string[];
  rows: string[][];
}): void {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  pdf.setFillColor(5, 150, 105);
  pdf.rect(0, 0, 210, 5, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14);
  ecrireTextePdf(pdf, parametres.title, 15, 18);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(100, 116, 139);
  ecrireTextePdf(pdf, `${parametres.companyName} · ${parametres.subtitle}`, 15, 24);

  let y = 34;
  const largeurCol = 180 / Math.max(1, parametres.columns.length);
  pdf.setFillColor(241, 245, 249);
  pdf.rect(15, y - 5, 180, 7, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(15, 23, 42);
  parametres.columns.forEach((c, idx) => {
    ecrireTextePdf(pdf, c.slice(0, 24), 16 + idx * largeurCol, y);
  });

  y += 6;
  pdf.setFont('helvetica', 'normal');
  for (const ligne of parametres.rows) {
    if (y > 280) {
      pdf.addPage();
      y = 20;
    }
    ligne.forEach((cellule, idx) => {
      ecrireTextePdf(pdf, String(cellule).slice(0, 28), 16 + idx * largeurCol, y);
    });
    y += 5.5;
  }

  pdf.save(`${parametres.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.pdf`);
}

/** Génère un relevé de situation client complet en PDF A4. */
export function genererPdfReleveClient(parametres: {
  customer: Client;
  company: ParametresEntreprise;
  documents: DocumentVente[];
  payments: EncaissementClient[];
  asOfDate?: string;
}): void {
  const { customer, company, documents, payments } = parametres;
  const d = obtenirDictionnaire().exportsPdf;
  const dateRef = parametres.asOfDate || '2026-11-22';
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });

  pdf.setFillColor(5, 150, 105);
  pdf.rect(0, 0, 210, 6, 'F');

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(17);
  pdf.setTextColor(15, 23, 42);
  ecrireTextePdf(pdf, d.releveTitre, 16, 22);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(71, 85, 105);
  ecrireTextePdf(pdf, `${company.name} · ${company.taxIdLabel || d.idFiscalDefaut} : ${company.nif}`, 16, 28);
  ecrireTextePdf(pdf, `${company.address}, ${company.city} · ${company.phone}`, 16, 33);
  ecrireTextePdf(pdf, traduire('exportsPdf.arreteAu', { date: formaterDateFr(dateRef) }), 194, 22, { align: 'right' });

  pdf.setDrawColor(226, 232, 240);
  pdf.setFillColor(248, 250, 252);
  pdf.roundedRect(16, 40, 178, 22, 2, 2, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.setTextColor(15, 23, 42);
  ecrireTextePdf(pdf, `${customer.name} (${customer.code})`, 20, 48);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(71, 85, 105);
  ecrireTextePdf(
    pdf,
    `${customer.address}, ${customer.city} · ${customer.email} · ${traduire('exportsPdf.deviseColon', { devise: customer.currency })}`,
    20,
    55
  );

  interface MouvementReleve {
    date: string;
    ref: string;
    libelle: string;
    debitCents: number;
    creditCents: number;
  }

  const mouvements: MouvementReleve[] = [];
  documents
    .filter(
      (docItem) =>
        docItem.customerId === customer.id &&
        docItem.status !== 'brouillon' &&
        docItem.status !== 'annulée' &&
        (docItem.type === 'facture' || docItem.type === 'note_credit' || docItem.type === 'recu_vente')
    )
    .forEach((docItem) => {
      const net = Math.max(0, docItem.totalCents - (docItem.withholdingCents || 0));
      if (docItem.type === 'note_credit') {
        mouvements.push({
          date: docItem.date,
          ref: docItem.number,
          libelle: d.releveNoteCredit,
          debitCents: 0,
          creditCents: net,
        });
      } else {
        mouvements.push({
          date: docItem.date,
          ref: docItem.number,
          libelle:
            docItem.type === 'recu_vente'
              ? d.releveRecuComptoir
              : traduire('exportsPdf.releveFactureEch', { date: formaterDateFr(docItem.dueDate) }),
          debitCents: net,
          creditCents: 0,
        });
      }
    });

  payments
    .filter((p) => p.customerId === customer.id)
    .forEach((p) => {
      mouvements.push({
        date: p.date,
        ref: p.number,
        libelle: traduire('exportsPdf.releveEncaissement', { methode: p.method.replace('_', ' ') }),
        debitCents: 0,
        creditCents: p.amountCents,
      });
    });

  mouvements.sort((a, b) => a.date.localeCompare(b.date));

  let y = 72;
  pdf.setFillColor(241, 245, 249);
  pdf.rect(16, y, 178, 8, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(51, 65, 85);
  ecrireTextePdf(pdf, d.colDate, 19, y + 5.5);
  ecrireTextePdf(pdf, d.colPiece, 42, y + 5.5);
  ecrireTextePdf(pdf, d.colLibelle, 72, y + 5.5);
  ecrireTextePdf(pdf, d.colDebit, 142, y + 5.5, { align: 'right' });
  ecrireTextePdf(pdf, d.colCredit, 167, y + 5.5, { align: 'right' });
  ecrireTextePdf(pdf, d.colSoldeCumule, 191, y + 5.5, { align: 'right' });

  y += 12;
  let soldeCumule = 0;
  let totalDebit = 0;
  let totalCredit = 0;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);

  for (const m of mouvements) {
    if (y > 258) {
      pdf.addPage();
      y = 20;
    }
    totalDebit += m.debitCents;
    totalCredit += m.creditCents;
    soldeCumule += m.debitCents - m.creditCents;

    pdf.setTextColor(15, 23, 42);
    ecrireTextePdf(pdf, formaterDateFr(m.date), 19, y);
    ecrireTextePdf(pdf, m.ref, 42, y);
    ecrireTextePdf(pdf, m.libelle.slice(0, 34), 72, y);
    ecrireTextePdf(
      pdf,
      m.debitCents > 0 ? formaterMontant(m.debitCents, customer.currency, false) : '—',
      142,
      y,
      { align: 'right' }
    );
    ecrireTextePdf(
      pdf,
      m.creditCents > 0 ? formaterMontant(m.creditCents, customer.currency, false) : '—',
      167,
      y,
      { align: 'right' }
    );
    ecrireTextePdf(pdf, formaterMontant(soldeCumule, customer.currency, false), 191, y, {
      align: 'right',
    });
    y += 6.5;
    pdf.setDrawColor(241, 245, 249);
    pdf.line(16, y - 2.5, 194, y - 2.5);
  }

  y += 6;
  pdf.setFillColor(248, 250, 252);
  pdf.roundedRect(110, y, 84, 24, 2, 2, 'FD');
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  ecrireTextePdf(pdf, d.totalFactureColon, 148, y + 7, { align: 'right' });
  ecrireTextePdf(pdf, formaterMontant(totalDebit, customer.currency), 190, y + 7, { align: 'right' });
  ecrireTextePdf(pdf, d.totalEncaisseColon, 148, y + 13, { align: 'right' });
  ecrireTextePdf(pdf, formaterMontant(totalCredit, customer.currency), 190, y + 13, { align: 'right' });
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.setTextColor(5, 150, 105);
  ecrireTextePdf(pdf, d.soldeNetDuColon, 148, y + 20, { align: 'right' });
  ecrireTextePdf(pdf, formaterMontant(soldeCumule, customer.currency), 190, y + 20, { align: 'right' });

  pdf.save(`${d.releveFichierPrefix}_${customer.code}_${dateRef}.pdf`);
}

/** Génère un dossier complet Rapport de gestion PDF A4 multi-pages (Couverture + Synthèse + Résultat + Bilan + Flux). */
export function genererPdfRapportGestion(parametres: {
  company: ParametresEntreprise;
  authorName: string;
  startDate: string;
  endDate: string;
  pnl: DonneesCompteResultat;
  balanceSheet: DonneesBilan;
  cashFlow: DonneesFluxTresorerie;
}): void {
  const { company, authorName, startDate, endDate, pnl, balanceSheet, cashFlow } = parametres;
  const d = obtenirDictionnaire().exportsPdf;
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const devise = company.primaryCurrency;

  // PAGE 1 : COUVERTURE & SYNTHÈSE EXÉCUTIVE
  pdf.setFillColor(5, 150, 105);
  pdf.rect(0, 0, 210, 42, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(22);
  pdf.setTextColor(255, 255, 255);
  ecrireTextePdf(pdf, d.rapportGestionTitre, 18, 22);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(11);
  ecrireTextePdf(
    pdf,
    traduire('exportsPdf.exerciceLabel', { nom: company.name, exercice: company.fiscalYearLabel }),
    18,
    32
  );

  pdf.setTextColor(15, 23, 42);
  pdf.setFontSize(10);
  ecrireTextePdf(
    pdf,
    traduire('exportsPdf.periodeCouverte', {
      debut: formaterDateFr(startDate),
      fin: formaterDateFr(endDate),
    }),
    18,
    56
  );
  ecrireTextePdf(
    pdf,
    traduire('exportsPdf.preparePar', {
      auteur: authorName,
      idLabel: company.taxIdLabel || d.idFiscalDefaut,
      nif: company.nif,
    }),
    18,
    62
  );
  ecrireTextePdf(
    pdf,
    traduire('exportsPdf.dateEdition', { date: formaterDateFr(new Date().toISOString().slice(0, 10)) }),
    18,
    68
  );

  // Cartes KPI exécutives
  const kpis: [string, string][] = [
    [d.kpiChiffreAffaires, formaterMontant(pnl.totalRevenueCents, devise)],
    [d.kpiMargeBrute, formaterMontant(pnl.grossProfitCents, devise)],
    [d.kpiResultatNet, formaterMontant(pnl.netIncomeCents, devise)],
    [d.kpiTotalActif, formaterMontant(balanceSheet.totalAssetsCents, devise)],
    [d.kpiCapitauxPropres, formaterMontant(balanceSheet.totalEquityCents, devise)],
    [d.kpiTresorerieCloture, formaterMontant(cashFlow.endingCashCents, devise)],
  ];

  let ky = 84;
  kpis.forEach(([label, val], idx) => {
    const colX = idx % 2 === 0 ? 18 : 110;
    if (idx > 0 && idx % 2 === 0) ky += 26;
    pdf.setDrawColor(226, 232, 240);
    pdf.setFillColor(248, 250, 252);
    pdf.roundedRect(colX, ky, 82, 21, 2, 2, 'FD');
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(100, 116, 139);
    ecrireTextePdf(pdf, label, colX + 4, ky + 7);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(12);
    pdf.setTextColor(5, 150, 105);
    ecrireTextePdf(pdf, val, colX + 4, ky + 16);
  });

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(71, 85, 105);
  ecrireTextePdf(pdf, d.sommaireDossier, 18, 180, { maxWidth: 174 });

  // PAGE 2 : COMPTE DE RÉSULTAT
  pdf.addPage();
  pdf.setFillColor(5, 150, 105);
  pdf.rect(0, 0, 210, 5, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14);
  pdf.setTextColor(15, 23, 42);
  ecrireTextePdf(pdf, d.secCompteResultat, 16, 18);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(100, 116, 139);
  ecrireTextePdf(
    pdf,
    traduire('exportsPdf.duAu', { debut: formaterDateFr(startDate), fin: formaterDateFr(endDate) }),
    16,
    24
  );

  let y = 34;
  const ecrireLigneEtat = (libelle: string, montantCents: number, gras = false) => {
    if (y > 276) {
      pdf.addPage();
      y = 20;
    }
    pdf.setFont('helvetica', gras ? 'bold' : 'normal');
    pdf.setFontSize(gras ? 9.5 : 8.5);
    pdf.setTextColor(15, 23, 42);
    ecrireTextePdf(pdf, libelle.slice(0, 68), 18, y);
    ecrireTextePdf(pdf, formaterMontant(montantCents, devise), 192, y, { align: 'right' });
    y += gras ? 7.5 : 5.5;
  };

  pnl.revenueRows.forEach((r) => ecrireLigneEtat(`${r.code} ${r.name}`, r.netBalanceCents));
  ecrireLigneEtat(d.totalProduitsExploitation, pnl.totalRevenueCents, true);
  y += 2;
  pnl.cogsRows.forEach((r) => ecrireLigneEtat(`${r.code} ${r.name}`, r.netBalanceCents));
  ecrireLigneEtat(d.margeBruteMaj, pnl.grossProfitCents, true);
  y += 2;
  pnl.expenseRows.forEach((r) => ecrireLigneEtat(`${r.code} ${r.name}`, r.netBalanceCents));
  ecrireLigneEtat(d.totalChargesExploitation, pnl.totalExpensesCents, true);
  y += 2;
  ecrireLigneEtat(d.resultatNetPeriodeMaj, pnl.netIncomeCents, true);

  // PAGE 3 : BILAN COMPTABLE
  pdf.addPage();
  pdf.setFillColor(5, 150, 105);
  pdf.rect(0, 0, 210, 5, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14);
  pdf.setTextColor(15, 23, 42);
  ecrireTextePdf(pdf, d.secBilanComptable, 16, 18);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(100, 116, 139);
  ecrireTextePdf(
    pdf,
    traduire('exportsPdf.situationArreteeAu', { date: formaterDateFr(endDate) }),
    16,
    24
  );

  y = 34;
  balanceSheet.currentAssets.forEach((r) => ecrireLigneEtat(`${r.code} ${r.name}`, r.netBalanceCents));
  balanceSheet.fixedAssets.forEach((r) => ecrireLigneEtat(`${r.code} ${r.name}`, r.netBalanceCents));
  ecrireLigneEtat(d.totalActifMaj, balanceSheet.totalAssetsCents, true);
  y += 3;
  balanceSheet.currentLiabilities.forEach((r) => ecrireLigneEtat(`${r.code} ${r.name}`, r.netBalanceCents));
  balanceSheet.nonCurrentLiabilities.forEach((r) => ecrireLigneEtat(`${r.code} ${r.name}`, r.netBalanceCents));
  ecrireLigneEtat(d.totalPassifExterneMaj, balanceSheet.totalLiabilitiesCents, true);
  y += 2;
  balanceSheet.equityRows.forEach((r) => ecrireLigneEtat(`${r.code} ${r.name}`, r.netBalanceCents));
  ecrireLigneEtat(d.resultatNetCumule, balanceSheet.currentNetIncomeCents);
  ecrireLigneEtat(d.totalPassifCapitauxMaj, balanceSheet.totalLiabilitiesAndEquityCents, true);

  // PAGE 4 : TABLEAU DES FLUX DE TRÉSORERIE
  pdf.addPage();
  pdf.setFillColor(5, 150, 105);
  pdf.rect(0, 0, 210, 5, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14);
  pdf.setTextColor(15, 23, 42);
  ecrireTextePdf(pdf, d.secFluxTresorerie, 16, 18);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(100, 116, 139);
  ecrireTextePdf(
    pdf,
    traduire('exportsPdf.duAu', { debut: formaterDateFr(startDate), fin: formaterDateFr(endDate) }),
    16,
    24
  );

  y = 34;
  ecrireLigneEtat(d.tresorerieOuverture, cashFlow.openingCashCents);
  ecrireLigneEtat(d.resultatNet, cashFlow.netIncomeCents);
  ecrireLigneEtat(d.dotationsAmortissements, cashFlow.depreciationAddBackCents);
  ecrireLigneEtat(d.variationCreances, cashFlow.arChangeCents);
  ecrireLigneEtat(d.variationStocks, cashFlow.inventoryChangeCents);
  ecrireLigneEtat(d.variationDettes, cashFlow.apAndTaxChangeCents);
  ecrireLigneEtat(d.fluxNetExploitation, cashFlow.operatingCashFlowCents, true);
  y += 2;
  ecrireLigneEtat(d.fluxInvestissement, cashFlow.investingCashFlowCents);
  ecrireLigneEtat(d.fluxFinancement, cashFlow.financingCashFlowCents);
  ecrireLigneEtat(d.variationNetteTresorerie, cashFlow.netCashChangeCents, true);
  ecrireLigneEtat(d.tresorerieClotureMaj, cashFlow.endingCashCents, true);

  pdf.save(`${d.rapportFichierPrefix}_${company.name.replace(/\s+/g, '_')}_${endDate}.pdf`);
}
