// ============================================================================
// UTILITAIRES CODES-BARRES PRODUITS — CLAIRLIVRE (ZÉRO localStorage / innerHTML)
// Normalisation, validation des clés de contrôle (EAN-13, UPC-A, ISBN-13,
// conversion ISBN-10 -> ISBN-13), variantes de recherche, anti-doublon scan 300ms,
// import tableur Excel/CSV en mode texte strict et impression d'étiquettes.
// ============================================================================

import JsBarcode from 'jsbarcode';
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import type { Produit, SourceCodeBarre, TypeCodeBarre, VarianteProduit } from '../types/comptabilite';

export const TYPES_CODE_BARRE: readonly TypeCodeBarre[] = [
  'EAN13',
  'UPC_A',
  'ISBN13',
  'CODE128',
  'INTERNE',
] as const;

export const SOURCES_CODE_BARRE: readonly SourceCodeBarre[] = ['FABRICANT', 'GENERE'] as const;
export const PREFIXE_EAN13_INTERNE = '20';
export const PREFIXE_UPCA_INTERNE = '4';
export const MAX_LONGUEUR_CODE_BARRE = 64;
export const DELAI_ANTI_DOUBLON_SCAN_MS = 300;
export const MAX_LIGNES_IMPORT_PRODUITS = 2000;

const RE_SEPARATEURS = /[\s\u00A0\u202F\u2009\u2007\-–—\u0000-\u001F\u007F]+/g;
const RE_CHIFFRES = /^\d+$/;
const RE_ISBN10 = /^\d{9}[\dX]$/;
const RE_NOTATION_SCIENTIFIQUE = /^\d+[.,]\d+[eE][+-]?\d+$/;
const RE_DECIMAL_EXCEL = /^\d+\.0+$/;
const RE_CODE128_ASCII = /^[\x21-\x7E]+$/;

export interface ResultatValidationCodeBarre {
  valide: boolean;
  code: string;
  type: TypeCodeBarre | null;
  source: SourceCodeBarre;
  convertiDepuisIsbn10: boolean;
  erreur: string | null;
}

export interface EtatDernierScan {
  code: string;
  timestamp: number;
}

export function verifierNonFloatCodeBarre(valeur: unknown): { ok: true; texte: string } | { ok: false; erreur: string } {
  if (valeur === null || valeur === undefined) return { ok: true, texte: '' };
  if (typeof valeur === 'boolean') {
    return { ok: false, erreur: 'Un code-barres ne peut pas être une valeur booléenne.' };
  }
  if (typeof valeur === 'number') {
    return {
      ok: false,
      erreur:
        'Le code-barres a été reçu comme un nombre. Fournissez-le sous forme de texte pour préserver les zéros initiaux.',
    };
  }
  const texte = String(valeur).trim();
  if (RE_NOTATION_SCIENTIFIQUE.test(texte)) {
    return {
      ok: false,
      erreur: `Le code « ${texte} » semble converti en notation scientifique par Excel. Formatez la colonne en « Texte ».`,
    };
  }
  if (RE_DECIMAL_EXCEL.test(texte)) {
    return {
      ok: false,
      erreur: `Le code « ${texte} » contient un suffixe décimal (.0) issu d'un tableur. Formatez la colonne en « Texte ».`,
    };
  }
  return { ok: true, texte };
}

export function normaliserCodeBarreStrict(
  valeur: unknown,
  typeDemande?: TypeCodeBarre | '' | null
): string {
  const verif = verifierNonFloatCodeBarre(valeur);
  if (!verif.ok || !verif.texte) return '';
  let nettoye = verif.texte.replace(RE_SEPARATEURS, '');
  const t = (typeDemande || '').toUpperCase();
  if (t === 'CODE128' || t === 'INTERNE' || t === 'ISBN13' || t === '' || !RE_CHIFFRES.test(nettoye)) {
    nettoye = nettoye.toUpperCase();
  }
  return nettoye;
}

export function calculerCleEan13(base12: string): string {
  if (base12.length !== 12 || !RE_CHIFFRES.test(base12)) {
    throw new Error("La base d'un code EAN-13 doit contenir exactement 12 chiffres.");
  }
  let somme = 0;
  for (let i = 0; i < 12; i += 1) {
    somme += Number(base12[i]) * (i % 2 === 0 ? 1 : 3);
  }
  return String((10 - (somme % 10)) % 10);
}

export function estEan13Valide(code: string): boolean {
  if (typeof code !== 'string' || code.length !== 13 || !RE_CHIFFRES.test(code)) return false;
  return code[12] === calculerCleEan13(code.slice(0, 12));
}

export function calculerCleUpca(base11: string): string {
  if (base11.length !== 11 || !RE_CHIFFRES.test(base11)) {
    throw new Error("La base d'un code UPC-A doit contenir exactement 11 chiffres.");
  }
  let somme = 0;
  for (let i = 0; i < 11; i += 1) {
    somme += Number(base11[i]) * (i % 2 === 0 ? 3 : 1);
  }
  return String((10 - (somme % 10)) % 10);
}

export function estUpcaValide(code: string): boolean {
  if (typeof code !== 'string' || code.length !== 12 || !RE_CHIFFRES.test(code)) return false;
  return code[11] === calculerCleUpca(code.slice(0, 11));
}

export function estIsbn10Valide(code: string): boolean {
  if (typeof code !== 'string') return false;
  const c = code.toUpperCase();
  if (!RE_ISBN10.test(c)) return false;
  let somme = 0;
  for (let i = 0; i < 9; i += 1) {
    somme += Number(c[i]) * (10 - i);
  }
  somme += c[9] === 'X' ? 10 : Number(c[9]);
  return somme % 11 === 0;
}

export function convertirIsbn10EnIsbn13(valeur: string): string | null {
  const code = normaliserCodeBarreStrict(valeur, 'ISBN13');
  if (!estIsbn10Valide(code)) return null;
  const base12 = `978${code.slice(0, 9)}`;
  return `${base12}${calculerCleEan13(base12)}`;
}

export function estIsbn13Valide(code: string): boolean {
  return (
    typeof code === 'string' &&
    code.length === 13 &&
    (code.startsWith('978') || code.startsWith('979')) &&
    estEan13Valide(code)
  );
}

export function construireEan13Interne(compteur: number): string {
  if (!Number.isInteger(compteur) || compteur <= 0 || compteur > 9_999_999_999) {
    throw new Error('Le compteur interne doit être un entier strictement positif.');
  }
  const base12 = `${PREFIXE_EAN13_INTERNE}${String(compteur).padStart(10, '0')}`;
  return `${base12}${calculerCleEan13(base12)}`;
}

export function construireUpcaInterne(compteur: number): string {
  if (!Number.isInteger(compteur) || compteur <= 0 || compteur > 9_999_999_999) {
    throw new Error('Le compteur interne doit être un entier strictement positif.');
  }
  const base11 = `${PREFIXE_UPCA_INTERNE}${String(compteur).padStart(10, '0')}`;
  return `${base11}${calculerCleUpca(base11)}`;
}

export function construireCode128Interne(compteur: number): string {
  if (!Number.isInteger(compteur) || compteur <= 0 || compteur > 9_999_999_999) {
    throw new Error('Le compteur interne doit être un entier strictement positif.');
  }
  return `CL${String(compteur).padStart(6, '0')}`;
}

export function construireCodeLibreInterne(compteur: number): string {
  if (!Number.isInteger(compteur) || compteur <= 0 || compteur > 9_999_999_999) {
    throw new Error('Le compteur interne doit être un entier strictement positif.');
  }
  return `INT${String(compteur).padStart(6, '0')}`;
}

export function construireCodeBarreParFormat(
  compteur: number,
  typeDemande?: TypeCodeBarre | '' | null
): { code: string; type: TypeCodeBarre } {
  const fmt = (typeDemande || '').trim().toUpperCase();
  if (!fmt || fmt === 'EAN13') {
    return { code: construireEan13Interne(compteur), type: 'EAN13' };
  }
  if (fmt === 'UPC_A') {
    return { code: construireUpcaInterne(compteur), type: 'UPC_A' };
  }
  if (fmt === 'CODE128') {
    return { code: construireCode128Interne(compteur), type: 'CODE128' };
  }
  if (fmt === 'INTERNE') {
    return { code: construireCodeLibreInterne(compteur), type: 'INTERNE' };
  }
  if (fmt === 'ISBN13') {
    throw new Error(
      "Un code ISBN-13 / ISBN-10 officiel est attribué par l'éditeur et ne peut pas être généré automatiquement."
    );
  }
  throw new Error(`Format de code-barres non pris en charge pour la génération : ${typeDemande}.`);
}

export function extraireNumeroCompteurInterne(code: string): number | null {
  if (
    typeof code === 'string' &&
    code.length === 13 &&
    code.startsWith(PREFIXE_EAN13_INTERNE) &&
    RE_CHIFFRES.test(code)
  ) {
    const n = Number.parseInt(code.slice(2, 12), 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

export function deduireSourceCodeBarre(code: string, sourceExplicite?: SourceCodeBarre | null): SourceCodeBarre {
  if (sourceExplicite === 'GENERE' || sourceExplicite === 'FABRICANT') return sourceExplicite;
  const norm = normaliserCodeBarreStrict(code);
  if (norm.length === 13 && norm.startsWith(PREFIXE_EAN13_INTERNE) && RE_CHIFFRES.test(norm)) {
    return 'GENERE';
  }
  return 'FABRICANT';
}

export function validerEtNormaliserCodeBarre(
  valeur: unknown,
  typeDemande?: TypeCodeBarre | '' | null,
  sourceExplicite?: SourceCodeBarre | null
): ResultatValidationCodeBarre {
  const verif = verifierNonFloatCodeBarre(valeur);
  if (!verif.ok) {
    return {
      valide: false,
      code: '',
      type: typeDemande || null,
      source: sourceExplicite || 'FABRICANT',
      convertiDepuisIsbn10: false,
      erreur: verif.erreur,
    };
  }
  const code = normaliserCodeBarreStrict(verif.texte, typeDemande);
  const source = deduireSourceCodeBarre(code, sourceExplicite);

  if (!code) {
    return {
      valide: true,
      code: '',
      type: null,
      source,
      convertiDepuisIsbn10: false,
      erreur: null,
    };
  }
  if (code.length > MAX_LONGUEUR_CODE_BARRE) {
    return {
      valide: false,
      code,
      type: typeDemande || null,
      source,
      convertiDepuisIsbn10: false,
      erreur: `Le code-barres est trop long (${code.length} caractères, maximum ${MAX_LONGUEUR_CODE_BARRE}).`,
    };
  }

  // Contournement explicite INTERNE / CODE128
  if (typeDemande === 'INTERNE' || typeDemande === 'CODE128') {
    if (!RE_CODE128_ASCII.test(code)) {
      return {
        valide: false,
        code,
        type: typeDemande,
        source,
        convertiDepuisIsbn10: false,
        erreur:
          'Un code-barres CODE128 ou INTERNE ne doit contenir que des caractères ASCII imprimables sans accents.',
      };
    }
    return {
      valide: true,
      code: code.toUpperCase(),
      type: typeDemande,
      source,
      convertiDepuisIsbn10: false,
      erreur: null,
    };
  }

  if (typeDemande === 'ISBN13') {
    if (RE_ISBN10.test(code)) {
      const isbn13 = convertirIsbn10EnIsbn13(code);
      if (!isbn13) {
        return {
          valide: false,
          code,
          type: 'ISBN13',
          source,
          convertiDepuisIsbn10: false,
          erreur: `Le code ISBN-10 « ${code} » a une clé de contrôle invalide. Vérifiez les chiffres ou choisissez INTERNE / CODE128.`,
        };
      }
      return {
        valide: true,
        code: isbn13,
        type: 'ISBN13',
        source,
        convertiDepuisIsbn10: true,
        erreur: null,
      };
    }
    if (code.length !== 13 || !RE_CHIFFRES.test(code) || !(code.startsWith('978') || code.startsWith('979'))) {
      return {
        valide: false,
        code,
        type: 'ISBN13',
        source,
        convertiDepuisIsbn10: false,
        erreur:
          'Un ISBN-13 doit contenir 13 chiffres commençant par 978 ou 979 (ou un ISBN-10 valide de 10 caractères).',
      };
    }
    const attendue = calculerCleEan13(code.slice(0, 12));
    if (code[12] !== attendue) {
      return {
        valide: false,
        code,
        type: 'ISBN13',
        source,
        convertiDepuisIsbn10: false,
        erreur: `Clé de contrôle ISBN-13 invalide pour « ${code} » (attendue : ${attendue}, reçue : ${code[12]}). Choisissez INTERNE / CODE128 pour un code libre.`,
      };
    }
    return { valide: true, code, type: 'ISBN13', source, convertiDepuisIsbn10: false, erreur: null };
  }

  if (typeDemande === 'EAN13') {
    if (code.length !== 13 || !RE_CHIFFRES.test(code)) {
      return {
        valide: false,
        code,
        type: 'EAN13',
        source,
        convertiDepuisIsbn10: false,
        erreur: `Un code EAN-13 doit contenir exactement 13 chiffres (reçu : ${code.length}).`,
      };
    }
    const attendue = calculerCleEan13(code.slice(0, 12));
    if (code[12] !== attendue) {
      return {
        valide: false,
        code,
        type: 'EAN13',
        source,
        convertiDepuisIsbn10: false,
        erreur: `Clé de contrôle EAN-13 invalide pour « ${code} » (attendue : ${attendue}, reçue : ${code[12]}). Choisissez INTERNE / CODE128 pour un code libre.`,
      };
    }
    const typeFinal: TypeCodeBarre =
      code.startsWith('978') || code.startsWith('979') ? 'ISBN13' : 'EAN13';
    return { valide: true, code, type: typeFinal, source, convertiDepuisIsbn10: false, erreur: null };
  }

  if (typeDemande === 'UPC_A') {
    if (code.length !== 12 || !RE_CHIFFRES.test(code)) {
      return {
        valide: false,
        code,
        type: 'UPC_A',
        source,
        convertiDepuisIsbn10: false,
        erreur: `Un code UPC-A doit contenir exactement 12 chiffres (reçu : ${code.length}).`,
      };
    }
    const attendue = calculerCleUpca(code.slice(0, 11));
    if (code[11] !== attendue) {
      return {
        valide: false,
        code,
        type: 'UPC_A',
        source,
        convertiDepuisIsbn10: false,
        erreur: `Clé de contrôle UPC-A invalide pour « ${code} » (attendue : ${attendue}, reçue : ${code[11]}). Choisissez INTERNE / CODE128 pour un code libre.`,
      };
    }
    return { valide: true, code, type: 'UPC_A', source, convertiDepuisIsbn10: false, erreur: null };
  }

  // Détection automatique
  if (RE_CHIFFRES.test(code)) {
    if (code.length === 13) {
      const attendue = calculerCleEan13(code.slice(0, 12));
      const estIsbn = code.startsWith('978') || code.startsWith('979');
      const nomFmt = estIsbn ? 'ISBN-13' : 'EAN-13';
      if (code[12] !== attendue) {
        return {
          valide: false,
          code,
          type: estIsbn ? 'ISBN13' : 'EAN13',
          source,
          convertiDepuisIsbn10: false,
          erreur: `Clé de contrôle ${nomFmt} invalide pour « ${code} » (attendue : ${attendue}, reçue : ${code[12]}). Vérifiez les chiffres ou sélectionnez INTERNE / CODE128.`,
        };
      }
      return {
        valide: true,
        code,
        type: estIsbn ? 'ISBN13' : 'EAN13',
        source,
        convertiDepuisIsbn10: false,
        erreur: null,
      };
    }
    if (code.length === 12) {
      const attendue = calculerCleUpca(code.slice(0, 11));
      if (code[11] !== attendue) {
        return {
          valide: false,
          code,
          type: 'UPC_A',
          source,
          convertiDepuisIsbn10: false,
          erreur: `Clé de contrôle UPC-A invalide pour « ${code} » (attendue : ${attendue}, reçue : ${code[11]}). Vérifiez les chiffres ou sélectionnez INTERNE / CODE128.`,
        };
      }
      return { valide: true, code, type: 'UPC_A', source, convertiDepuisIsbn10: false, erreur: null };
    }
    if (code.length === 10 && estIsbn10Valide(code)) {
      const isbn13 = convertirIsbn10EnIsbn13(code)!;
      return { valide: true, code: isbn13, type: 'ISBN13', source, convertiDepuisIsbn10: true, erreur: null };
    }
    if (code.length < 3) {
      return {
        valide: false,
        code,
        type: null,
        source,
        convertiDepuisIsbn10: false,
        erreur: 'Le code-barres doit contenir au moins 3 caractères.',
      };
    }
    return { valide: true, code, type: 'CODE128', source, convertiDepuisIsbn10: false, erreur: null };
  }

  if (RE_ISBN10.test(code)) {
    const isbn13 = convertirIsbn10EnIsbn13(code);
    if (!isbn13) {
      return {
        valide: false,
        code,
        type: 'ISBN13',
        source,
        convertiDepuisIsbn10: false,
        erreur: `Le code ISBN-10 « ${code} » a une clé de contrôle invalide. Vérifiez ou sélectionnez INTERNE / CODE128.`,
      };
    }
    return { valide: true, code: isbn13, type: 'ISBN13', source, convertiDepuisIsbn10: true, erreur: null };
  }

  if (code.length < 3) {
    return {
      valide: false,
      code,
      type: null,
      source,
      convertiDepuisIsbn10: false,
      erreur: 'Le code-barres doit contenir au moins 3 caractères.',
    };
  }
  if (!RE_CODE128_ASCII.test(code)) {
    return {
      valide: false,
      code,
      type: null,
      source,
      convertiDepuisIsbn10: false,
      erreur: 'Caractères non pris en charge (utilisez des chiffres ou caractères ASCII sans accents).',
    };
  }
  return { valide: true, code: code.toUpperCase(), type: 'CODE128', source, convertiDepuisIsbn10: false, erreur: null };
}

export function variantesRechercheCodeBarre(valeur: unknown): string[] {
  const code = normaliserCodeBarreStrict(valeur);
  if (!code) return [];
  const variantes: string[] = [code];
  if (RE_CHIFFRES.test(code)) {
    if (code.length === 12) {
      const ean = `0${code}`;
      if (!variantes.includes(ean)) variantes.push(ean);
    } else if (code.length === 13 && code.startsWith('0')) {
      const upc = code.slice(1);
      if (!variantes.includes(upc)) variantes.push(upc);
    }
  }
  if (RE_ISBN10.test(code) && estIsbn10Valide(code)) {
    const isbn13 = convertirIsbn10EnIsbn13(code);
    if (isbn13 && !variantes.includes(isbn13)) variantes.unshift(isbn13);
  }
  return variantes;
}

export function codesBarresEquivalents(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const va = variantesRechercheCodeBarre(a);
  if (va.length === 0) return false;
  const setB = new Set(variantesRechercheCodeBarre(b));
  return va.some((v) => setB.has(v));
}

export function listerCodesBarresProduit(produit: Produit): string[] {
  const set = new Set<string>();
  if (produit.barcode && produit.barcode.trim()) {
    set.add(normaliserCodeBarreStrict(produit.barcode));
  }
  if (Array.isArray(produit.barcodes)) {
    for (const item of produit.barcodes) {
      if (item?.code && item.code.trim()) {
        set.add(normaliserCodeBarreStrict(item.code, item.type));
      }
    }
  }
  if (Array.isArray(produit.variants)) {
    for (const v of produit.variants) {
      if (v?.barcode && v.barcode.trim()) {
        set.add(normaliserCodeBarreStrict(v.barcode, v.barcodeType));
      }
    }
  }
  return Array.from(set).filter(Boolean);
}

export function resoudreVarianteParCodeBarre(
  produit: Produit,
  rawCode: string
): VarianteProduit | null {
  if (!Array.isArray(produit.variants) || produit.variants.length === 0) return null;
  const active = produit.variants.find(
    (v) => v.isActive !== false && v.barcode && codesBarresEquivalents(v.barcode, rawCode)
  );
  if (active) return active;
  return (
    produit.variants.find((v) => v.barcode && codesBarresEquivalents(v.barcode, rawCode)) || null
  );
}

export function produitPossedeCodeBarre(produit: Produit, rawCode: string): boolean {
  const codes = listerCodesBarresProduit(produit);
  return codes.some((c) => codesBarresEquivalents(c, rawCode));
}

export function estScanDoublonRapide(
  dernier: EtatDernierScan | null,
  rawCode: string,
  maintenant: number = Date.now(),
  fenetreMs: number = DELAI_ANTI_DOUBLON_SCAN_MS
): boolean {
  if (!dernier) return false;
  const norm = normaliserCodeBarreStrict(rawCode);
  if (!norm) return false;
  return codesBarresEquivalents(dernier.code, norm) && maintenant - dernier.timestamp < fenetreMs;
}

export function detecterFormatJsBarcode(
  code: string,
  type?: TypeCodeBarre | null
): 'EAN13' | 'UPC' | 'CODE128' {
  const norm = normaliserCodeBarreStrict(code, type);
  if ((type === 'EAN13' || type === 'ISBN13' || !type) && estEan13Valide(norm)) {
    return 'EAN13';
  }
  if ((type === 'UPC_A' || !type) && estUpcaValide(norm)) {
    return 'UPC';
  }
  return 'CODE128';
}

export function libelleTypeCodeBarre(type?: TypeCodeBarre | null): string {
  switch (type) {
    case 'EAN13':
      return 'EAN-13';
    case 'UPC_A':
      return 'UPC-A';
    case 'ISBN13':
      return 'ISBN-13';
    case 'CODE128':
      return 'Code-128';
    case 'INTERNE':
      return 'Interne';
    default:
      return 'Auto';
  }
}

export function libelleSourceCodeBarre(source?: SourceCodeBarre | null): string {
  return source === 'GENERE' ? 'Généré' : 'Fabricant';
}

// ============================================================================
// IMPRESSION & PDF D'ÉTIQUETTES (SANS innerHTML / document.write / window.open)
// ============================================================================

export interface OptionsImpressionEtiquette {
  code: string;
  type?: TypeCodeBarre | null;
  nomProduit: string;
  sku?: string;
  prixFormate: string;
  nomEntreprise?: string;
  quantite: number;
}

const STYLE_PRINT_ETIQUETTE_ID = 'clairlivre-barcode-label-print-style';
const CONTENEUR_PRINT_ETIQUETTE_ID = 'clairlivre-barcode-label-print-root';

function construireNoeudEtiquette(opts: OptionsImpressionEtiquette): HTMLDivElement {
  const carte = document.createElement('div');
  carte.className = 'cl-etiquette-cb';

  if (opts.nomEntreprise) {
    const ent = document.createElement('div');
    ent.className = 'cl-etiquette-ent';
    ent.textContent = opts.nomEntreprise;
    carte.appendChild(ent);
  }

  const titre = document.createElement('div');
  titre.className = 'cl-etiquette-nom';
  titre.textContent = opts.nomProduit || 'Produit';
  carte.appendChild(titre);

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'cl-etiquette-svg');
  const format = detecterFormatJsBarcode(opts.code, opts.type);
  try {
    JsBarcode(svg, opts.code, {
      format,
      width: 1.5,
      height: 38,
      displayValue: true,
      fontSize: 11,
      margin: 2,
      background: '#ffffff',
      lineColor: '#000000',
    });
  } catch {
    JsBarcode(svg, opts.code, {
      format: 'CODE128',
      width: 1.4,
      height: 38,
      displayValue: true,
      fontSize: 11,
      margin: 2,
      background: '#ffffff',
      lineColor: '#000000',
    });
  }
  carte.appendChild(svg);

  const pied = document.createElement('div');
  pied.className = 'cl-etiquette-pied';
  if (opts.sku) {
    const refSpan = document.createElement('span');
    refSpan.className = 'cl-etiquette-sku';
    refSpan.textContent = opts.sku;
    pied.appendChild(refSpan);
  }
  const prixSpan = document.createElement('span');
  prixSpan.className = 'cl-etiquette-prix';
  prixSpan.textContent = opts.prixFormate;
  pied.appendChild(prixSpan);
  carte.appendChild(pied);

  return carte;
}

export function imprimerEtiquettesCodeBarre(opts: OptionsImpressionEtiquette): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  const norm = normaliserCodeBarreStrict(opts.code, opts.type);
  if (!norm) return false;
  const qte = Math.max(1, Math.min(100, Math.round(Number(opts.quantite) || 1)));

  document.getElementById(STYLE_PRINT_ETIQUETTE_ID)?.remove();
  document.getElementById(CONTENEUR_PRINT_ETIQUETTE_ID)?.remove();

  const style = document.createElement('style');
  style.id = STYLE_PRINT_ETIQUETTE_ID;
  style.textContent = `
    #${CONTENEUR_PRINT_ETIQUETTE_ID} { display: none; }
    @media print {
      body > *:not(#${CONTENEUR_PRINT_ETIQUETTE_ID}) { display: none !important; }
      #${CONTENEUR_PRINT_ETIQUETTE_ID} {
        display: flex !important;
        flex-wrap: wrap;
        gap: 6mm;
        padding: 4mm;
        background: #ffffff;
        color: #000000;
        font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
      }
      .cl-etiquette-cb {
        width: 58mm;
        border: 0.3mm dashed #94a3b8;
        padding: 2.5mm 3mm;
        box-sizing: border-box;
        break-inside: avoid;
        page-break-inside: avoid;
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
      }
      .cl-etiquette-ent { font-size: 7pt; text-transform: uppercase; letter-spacing: 0.04em; color: #334155; }
      .cl-etiquette-nom { font-size: 8.5pt; font-weight: 700; margin: 1mm 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .cl-etiquette-svg { width: 100%; max-height: 20mm; height: auto; }
      .cl-etiquette-pied { width: 100%; display: flex; justify-content: space-between; align-items: baseline; margin-top: 1mm; }
      .cl-etiquette-sku { font-size: 7pt; font-family: ui-monospace, monospace; color: #475569; }
      .cl-etiquette-prix { font-size: 10pt; font-weight: 800; font-family: ui-monospace, monospace; margin-left: auto; }
    }
  `;

  const racine = document.createElement('div');
  racine.id = CONTENEUR_PRINT_ETIQUETTE_ID;
  const optsPropre = { ...opts, code: norm };
  for (let i = 0; i < qte; i += 1) {
    racine.appendChild(construireNoeudEtiquette(optsPropre));
  }

  document.head.appendChild(style);
  document.body.appendChild(racine);

  const nettoyer = () => {
    window.removeEventListener('afterprint', nettoyer);
    document.getElementById(STYLE_PRINT_ETIQUETTE_ID)?.remove();
    document.getElementById(CONTENEUR_PRINT_ETIQUETTE_ID)?.remove();
  };
  window.addEventListener('afterprint', nettoyer);
  window.print();
  window.setTimeout(nettoyer, 60_000);
  return true;
}

export function telechargerPdfEtiquettesCodeBarre(opts: OptionsImpressionEtiquette): boolean {
  if (typeof document === 'undefined') return false;
  const norm = normaliserCodeBarreStrict(opts.code, opts.type);
  if (!norm) return false;
  const qte = Math.max(1, Math.min(100, Math.round(Number(opts.quantite) || 1)));

  const canvas = document.createElement('canvas');
  const format = detecterFormatJsBarcode(norm, opts.type);
  try {
    JsBarcode(canvas, norm, {
      format,
      width: 2,
      height: 54,
      displayValue: true,
      fontSize: 14,
      margin: 4,
      background: '#ffffff',
      lineColor: '#000000',
    });
  } catch {
    JsBarcode(canvas, norm, {
      format: 'CODE128',
      width: 1.8,
      height: 54,
      displayValue: true,
      fontSize: 14,
      margin: 4,
      background: '#ffffff',
      lineColor: '#000000',
    });
  }
  const dataUrl = canvas.toDataURL('image/png');

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const cols = 3;
  const rows = 7;
  const margeX = 10;
  const margeY = 10;
  const gapX = 5;
  const gapY = 4;
  const larg = (210 - margeX * 2 - gapX * (cols - 1)) / cols; // ~60mm
  const haut = (297 - margeY * 2 - gapY * (rows - 1)) / rows; // ~36mm

  for (let i = 0; i < qte; i += 1) {
    const indexPage = i % (cols * rows);
    if (i > 0 && indexPage === 0) doc.addPage();
    const col = indexPage % cols;
    const row = Math.floor(indexPage / cols);
    const x = margeX + col * (larg + gapX);
    const y = margeY + row * (haut + gapY);

    doc.setDrawColor(203, 213, 225);
    doc.setLineDashPattern([1, 1], 0);
    doc.rect(x, y, larg, haut);
    doc.setLineDashPattern([], 0);

    let cursorY = y + 4;
    if (opts.nomEntreprise) {
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text(opts.nomEntreprise.slice(0, 32).toUpperCase(), x + larg / 2, cursorY, { align: 'center' });
      cursorY += 3.2;
    }

    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    const nomCourt = (opts.nomProduit || 'Produit').slice(0, 30);
    doc.text(nomCourt, x + larg / 2, cursorY, { align: 'center' });
    cursorY += 1.8;

    const imgW = larg - 6;
    const imgH = 18.5;
    doc.addImage(dataUrl, 'PNG', x + 3, cursorY, imgW, imgH);

    doc.setFontSize(6.5);
    doc.setFont('courier', 'normal');
    doc.setTextColor(71, 85, 105);
    if (opts.sku) {
      doc.text(opts.sku.slice(0, 18), x + 3, y + haut - 2.6);
    }
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(0, 0, 0);
    doc.text(opts.prixFormate, x + larg - 3, y + haut - 2.4, { align: 'right' });
  }

  const nomFichier = `etiquettes-${norm.replace(/[^A-Za-z0-9_-]/g, '')}.pdf`;
  doc.save(nomFichier);
  return true;
}

// ============================================================================
// IMPORT EXCEL / CSV EN MODE TEXTE STRICT (ZÉROS INITIAUX PRÉSERVÉS)
// ============================================================================

export interface LigneImportProduitBrute {
  _ligne: number;
  name: string;
  sku: string;
  barcode: string;
  barcode_type: string;
  type: string;
  category: string;
  unit: string;
  sale_price: string;
  purchase_cost: string;
  stock_qty: string;
  description: string;
}

export interface LigneImportProduitApercu extends LigneImportProduitBrute {
  statut: 'valide' | 'a_generer' | 'sans_code' | 'erreur';
  codeNormalise: string;
  typeDetecte: TypeCodeBarre | null;
  convertiDepuisIsbn10: boolean;
  erreurs: string[];
}

const ALIAS_COLONNES: Record<keyof Omit<LigneImportProduitBrute, '_ligne'>, string[]> = {
  name: ['nom', 'name', 'designation', 'produit', 'article', 'libelle', 'title'],
  sku: ['sku', 'ref', 'reference', 'code_systeme', 'code_interne', 'code_article'],
  barcode: [
    'code_barre',
    'code_barres',
    'codebarre',
    'codebarres',
    'barcode',
    'ean',
    'ean13',
    'ean_13',
    'upc',
    'upca',
    'upc_a',
    'isbn',
    'isbn13',
    'isbn_13',
    'gtin',
  ],
  barcode_type: ['type_code_barre', 'type_code_barres', 'barcode_type', 'format_code_barre'],
  type: ['type', 'type_produit', 'nature'],
  category: ['categorie', 'category', 'famille', 'rayon'],
  unit: ['unite', 'unit'],
  sale_price: ['prix_vente', 'prix_vente_ht', 'prix', 'sale_price', 'price', 'tarif'],
  purchase_cost: ['cout_achat', 'prix_achat', 'cout', 'purchase_cost', 'cost'],
  stock_qty: ['stock', 'stock_initial', 'stock_qty', 'quantite', 'qte', 'qty'],
  description: ['description', 'details', 'note', 'notes'],
};

function normaliserEnteteTableur(texte: string): string {
  return String(texte || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function resoudreCleColonne(entete: string): keyof Omit<LigneImportProduitBrute, '_ligne'> | null {
  const norm = normaliserEnteteTableur(entete);
  for (const [cle, aliases] of Object.entries(ALIAS_COLONNES)) {
    if (aliases.includes(norm)) return cle as keyof Omit<LigneImportProduitBrute, '_ligne'>;
  }
  return null;
}

function decouperLigneCsv(ligne: string, delimiteur: string): string[] {
  const res: string[] = [];
  let courant = '';
  let dansGuillemets = false;
  for (let i = 0; i < ligne.length; i += 1) {
    const ch = ligne[i];
    if (ch === '"') {
      if (dansGuillemets && ligne[i + 1] === '"') {
        courant += '"';
        i += 1;
      } else {
        dansGuillemets = !dansGuillemets;
      }
    } else if (ch === delimiteur && !dansGuillemets) {
      res.push(courant.trim());
      courant = '';
    } else {
      courant += ch;
    }
  }
  res.push(courant.trim());
  return res;
}

export function analyserCsvProduitsTexte(contenu: string): LigneImportProduitBrute[] {
  const propre = contenu.replace(/^\uFEFF/, '');
  const lignesBrutes = propre
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== '');
  if (lignesBrutes.length < 2) return [];
  const delim =
    (lignesBrutes[0].match(/;/g) || []).length >= (lignesBrutes[0].match(/,/g) || []).length
      ? ';'
      : ',';
  const entetes = decouperLigneCsv(lignesBrutes[0], delim);
  const mapping: Array<{ idx: number; cle: keyof Omit<LigneImportProduitBrute, '_ligne'> }> = [];
  entetes.forEach((h, idx) => {
    const cle = resoudreCleColonne(h);
    if (cle) mapping.push({ idx, cle });
  });

  const out: LigneImportProduitBrute[] = [];
  for (let r = 1; r < lignesBrutes.length && out.length < MAX_LIGNES_IMPORT_PRODUITS; r += 1) {
    const cols = decouperLigneCsv(lignesBrutes[r], delim);
    if (!cols.some((c) => c !== '')) continue;
    const item: LigneImportProduitBrute = {
      _ligne: r + 1,
      name: '',
      sku: '',
      barcode: '',
      barcode_type: '',
      type: 'produit',
      category: '',
      unit: '',
      sale_price: '',
      purchase_cost: '',
      stock_qty: '',
      description: '',
    };
    for (const { idx, cle } of mapping) {
      const v = cols[idx] ?? '';
      if (!item[cle] && v !== '') item[cle] = v;
    }
    out.push(item);
  }
  return out;
}

export async function analyserTableurProduits(fichier: File): Promise<LigneImportProduitBrute[]> {
  const nom = (fichier.name || '').toLowerCase();
  if (fichier.size > 5 * 1024 * 1024) {
    throw new Error('Fichier trop volumineux (limite : 5 Mo).');
  }
  if (nom.endsWith('.csv') || nom.endsWith('.txt')) {
    const texte = await fichier.text();
    return analyserCsvProduitsTexte(texte);
  }
  if (!nom.endsWith('.xlsx') && !nom.endsWith('.xls')) {
    throw new Error('Format non pris en charge. Choisissez un fichier .xlsx ou .csv.');
  }

  const buffer = await fichier.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', raw: false, cellText: true, cellNF: true });
  const premierNom = wb.SheetNames[0];
  if (!premierNom) return [];
  const ws = wb.Sheets[premierNom];
  const ref = ws['!ref'];
  if (!ref) return [];
  const plage = XLSX.utils.decode_range(ref);

  const lireTexteCellule = (r: number, c: number): string => {
    const addr = XLSX.utils.encode_cell({ r, c });
    const cell = ws[addr] as XLSX.CellObject | undefined;
    if (!cell) return '';
    if (cell.t === 's') return String(cell.v ?? '').trim();
    if (typeof cell.w === 'string' && cell.w.trim() !== '') return cell.w.trim();
    if (cell.v === null || cell.v === undefined) return '';
    return String(cell.v).trim();
  };

  const mapping: Array<{ c: number; cle: keyof Omit<LigneImportProduitBrute, '_ligne'> }> = [];
  for (let c = plage.s.c; c <= plage.e.c; c += 1) {
    const cle = resoudreCleColonne(lireTexteCellule(plage.s.r, c));
    if (cle) mapping.push({ c, cle });
  }

  const out: LigneImportProduitBrute[] = [];
  for (let r = plage.s.r + 1; r <= plage.e.r && out.length < MAX_LIGNES_IMPORT_PRODUITS; r += 1) {
    const item: LigneImportProduitBrute = {
      _ligne: r + 1,
      name: '',
      sku: '',
      barcode: '',
      barcode_type: '',
      type: 'produit',
      category: '',
      unit: '',
      sale_price: '',
      purchase_cost: '',
      stock_qty: '',
      description: '',
    };
    let nonVide = false;
    for (const { c, cle } of mapping) {
      const val = lireTexteCellule(r, c);
      if (val !== '') {
        nonVide = true;
        if (!item[cle]) item[cle] = val;
      }
    }
    if (nonVide) out.push(item);
  }
  return out;
}

export function validerLignesImportClient(
  lignes: LigneImportProduitBrute[],
  produitsExistants: Produit[],
  genererManquants: boolean
): LigneImportProduitApercu[] {
  const indexCodesBase = new Map<string, Produit>();
  const skusBase = new Set<string>();
  for (const p of produitsExistants) {
    if (p.sku) skusBase.add(p.sku.trim().toUpperCase());
    for (const cb of listerCodesBarresProduit(p)) {
      for (const v of variantesRechercheCodeBarre(cb)) {
        indexCodesBase.set(v, p);
      }
    }
  }
  const codesFichier = new Map<string, number>();
  const skusFichier = new Map<string, number>();

  return lignes.map((l) => {
    const erreurs: string[] = [];
    if (!l.name.trim()) erreurs.push('Le nom du produit est obligatoire.');

    const skuClean = l.sku.trim();
    if (skuClean) {
      const skuKey = skuClean.toUpperCase();
      if (skusBase.has(skuKey)) {
        erreurs.push(`Référence SKU « ${skuClean} » déjà utilisée dans le catalogue.`);
      } else if (skusFichier.has(skuKey)) {
        erreurs.push(`SKU « ${skuClean} » en doublon dans le fichier (ligne ${skusFichier.get(skuKey)}).`);
      } else {
        skusFichier.set(skuKey, l._ligne);
      }
    }

    let codeNormalise = '';
    let typeDetecte: TypeCodeBarre | null = null;
    let convertiDepuisIsbn10 = false;
    const brut = (l.barcode || '').trim();
    const typeDemande = ((l.barcode_type || '').trim().toUpperCase() || null) as TypeCodeBarre | null;

    if (brut) {
      const res = validerEtNormaliserCodeBarre(brut, typeDemande, 'FABRICANT');
      if (!res.valide) {
        erreurs.push(res.erreur || 'Code-barres invalide.');
      } else {
        codeNormalise = res.code;
        typeDetecte = res.type;
        convertiDepuisIsbn10 = res.convertiDepuisIsbn10;
        const vars = variantesRechercheCodeBarre(res.code);
        const conflitBase = vars.map((v) => indexCodesBase.get(v)).find(Boolean);
        if (conflitBase) {
          erreurs.push(
            `Code-barres « ${res.code} » déjà attribué à « ${conflitBase.name} » (${conflitBase.sku}).`
          );
        } else {
          const dupLigne = vars.map((v) => codesFichier.get(v)).find((x) => x !== undefined);
          if (dupLigne !== undefined) {
            erreurs.push(`Code-barres « ${res.code} » en doublon dans le fichier (ligne ${dupLigne}).`);
          } else {
            vars.forEach((v) => codesFichier.set(v, l._ligne));
          }
        }
      }
    }

    for (const [label, champ] of [
      ['Prix de vente', l.sale_price],
      ["Coût d'achat", l.purchase_cost],
    ] as const) {
      const txt = champ.trim().replace(/\s+/g, '').replace(',', '.');
      if (txt) {
        const n = Number(txt);
        if (!Number.isFinite(n) || n < 0) {
          erreurs.push(`${label} invalide (« ${champ} »).`);
        }
      }
    }

    const statut: LigneImportProduitApercu['statut'] =
      erreurs.length > 0
        ? 'erreur'
        : codeNormalise
          ? 'valide'
          : genererManquants
            ? 'a_generer'
            : 'sans_code';

    return {
      ...l,
      statut,
      codeNormalise,
      typeDetecte,
      convertiDepuisIsbn10,
      erreurs,
    };
  });
}

export function telechargerModeleImportProduits(format: 'xlsx' | 'csv'): void {
  const entetes = [
    'Nom',
    'Code-barres',
    'Type code-barres',
    'SKU',
    'Type',
    'Catégorie',
    'Unité',
    'Prix vente',
    'Coût achat',
    'Stock',
  ];
  const exemples = [
    ['Eau minérale 50cl (zéro initial)', '0012345678905', '', '', 'produit', 'Boissons', 'Bouteille', '75.00', '45.00', '48'],
    ['Gel Olive Oil (UPC-A)', '748378001112', '', '', 'produit', 'Cosmétiques', 'Pièce', '450.00', '290.00', '20'],
    ['Manuel comptabilité (ISBN-10)', '0-306-40615-2', '', '', 'produit', 'Livres', 'Pièce', '1500.00', '950.00', '10'],
    ['Confiture maison (à générer)', '', '', '', 'produit', 'Alimentation', 'Pot', '350.00', '180.00', '15'],
  ];

  if (format === 'csv') {
    const lignes = [entetes, ...exemples].map((r) =>
      r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')
    );
    const blob = new Blob([`\uFEFF${lignes.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modele-import-produits-clairlivre.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return;
  }

  const ws = XLSX.utils.aoa_to_sheet([entetes, ...exemples]);
  // Force la colonne Code-barres (B) en format Texte (@) pour préserver les zéros initiaux dans Excel
  for (let r = 0; r <= exemples.length; r += 1) {
    const addr = XLSX.utils.encode_cell({ r, c: 1 });
    if (ws[addr]) {
      ws[addr].t = 's';
      ws[addr].z = '@';
    }
  }
  ws['!cols'] = [
    { wch: 30 },
    { wch: 18 },
    { wch: 16 },
    { wch: 12 },
    { wch: 10 },
    { wch: 16 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 10 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Produits');
  XLSX.writeFile(wb, 'modele-import-produits-clairlivre.xlsx');
}
