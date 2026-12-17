// ============================================================================
// RÉFÉRENTIEL ISO 4217 DES DEVISES & PRÉCISION DÉCIMALE — CLAIRLIVRE
// Prend en charge les devises à 0, 2 ou 3 décimales (unitée mineure).
// ============================================================================

export interface InfoDeviseIso {
  code: string;
  symbol: string;
  minorUnitDigits: number;
  nameFr: string;
  nameEn: string;
  nameHt: string;
  nameEs: string;
}

export const DEVISES_ISO: InfoDeviseIso[] = [
  { code: 'HTG', symbol: 'HTG', minorUnitDigits: 2, nameFr: 'Gourde haïtienne', nameEn: 'Haitian Gourde', nameHt: 'Goud ayisyen', nameEs: 'Gourde haitiano' },
  { code: 'USD', symbol: '$ USD', minorUnitDigits: 2, nameFr: 'Dollar américain', nameEn: 'US Dollar', nameHt: 'Dola ameriken', nameEs: 'Dólar estadounidense' },
  { code: 'EUR', symbol: '€', minorUnitDigits: 2, nameFr: 'Euro', nameEn: 'Euro', nameHt: 'Ewo', nameEs: 'Euro' },
  { code: 'CAD', symbol: '$ CAD', minorUnitDigits: 2, nameFr: 'Dollar canadien', nameEn: 'Canadian Dollar', nameHt: 'Dola kanadyen', nameEs: 'Dólar canadiense' },
  { code: 'DOP', symbol: 'RD$', minorUnitDigits: 2, nameFr: 'Peso dominicain', nameEn: 'Dominican Peso', nameHt: 'Peso dominiken', nameEs: 'Peso dominicano' },
  { code: 'XOF', symbol: 'FCFA', minorUnitDigits: 0, nameFr: 'Franc CFA (UEMOA)', nameEn: 'West African CFA Franc', nameHt: 'Fran CFA (UEMOA)', nameEs: 'Franco CFA (UEMOA)' },
  { code: 'XAF', symbol: 'FCFA', minorUnitDigits: 0, nameFr: 'Franc CFA (CEMAC)', nameEn: 'Central African CFA Franc', nameHt: 'Fran CFA (CEMAC)', nameEs: 'Franco CFA (CEMAC)' },
  { code: 'GBP', symbol: '£', minorUnitDigits: 2, nameFr: 'Livre sterling', nameEn: 'British Pound', nameHt: 'Liv estèlin', nameEs: 'Libra esterlina' },
  { code: 'CHF', symbol: 'CHF', minorUnitDigits: 2, nameFr: 'Franc suisse', nameEn: 'Swiss Franc', nameHt: 'Fran swis', nameEs: 'Franco suizo' },
  { code: 'BRL', symbol: 'R$', minorUnitDigits: 2, nameFr: 'Réal brésilien', nameEn: 'Brazilian Real', nameHt: 'Reyal brezilyen', nameEs: 'Real brasileño' },
  { code: 'MXN', symbol: 'MX$', minorUnitDigits: 2, nameFr: 'Peso mexicain', nameEn: 'Mexican Peso', nameHt: 'Peso meksiken', nameEs: 'Peso mexicano' },
  { code: 'CLP', symbol: 'CLP$', minorUnitDigits: 0, nameFr: 'Peso chilien', nameEn: 'Chilean Peso', nameHt: 'Peso chilyen', nameEs: 'Peso chileno' },
  { code: 'COP', symbol: 'COP$', minorUnitDigits: 2, nameFr: 'Peso colombien', nameEn: 'Colombian Peso', nameHt: 'Peso kolonbyen', nameEs: 'Peso colombiano' },
  { code: 'MAD', symbol: 'MAD', minorUnitDigits: 2, nameFr: 'Dirham marocain', nameEn: 'Moroccan Dirham', nameHt: 'Diram mawoken', nameEs: 'Dírham marroquí' },
  { code: 'TND', symbol: 'TND', minorUnitDigits: 3, nameFr: 'Dinar tunisien', nameEn: 'Tunisian Dinar', nameHt: 'Dina tinizyen', nameEs: 'Dinar tunecino' },
  { code: 'DZD', symbol: 'DZD', minorUnitDigits: 2, nameFr: 'Dinar algérien', nameEn: 'Algerian Dinar', nameHt: 'Dina aljeryen', nameEs: 'Dinar argelino' },
  { code: 'NGN', symbol: '₦', minorUnitDigits: 2, nameFr: 'Naira nigérian', nameEn: 'Nigerian Naira', nameHt: 'Nayra nijeryan', nameEs: 'Naira nigeriano' },
  { code: 'GHS', symbol: 'GH₵', minorUnitDigits: 2, nameFr: 'Cedi ghanéen', nameEn: 'Ghanaian Cedi', nameHt: 'Sedi ganeyen', nameEs: 'Cedi ghanés' },
  { code: 'KES', symbol: 'KES', minorUnitDigits: 2, nameFr: 'Shilling kényan', nameEn: 'Kenyan Shilling', nameHt: 'Chiling kenyen', nameEs: 'Chelín keniano' },
  { code: 'JPY', symbol: '¥', minorUnitDigits: 0, nameFr: 'Yen japonais', nameEn: 'Japanese Yen', nameHt: 'Yèn japonè', nameEs: 'Yen japonés' },
];

const CARTE_DEVISES = new Map<string, InfoDeviseIso>(
  DEVISES_ISO.map((d) => [d.code.toUpperCase(), d])
);

const DEVISES_SANS_DECIMALE = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF',
]);

const DEVISES_TROIS_DECIMALES = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);

export function normaliserCodeDevise(code?: string, repli = 'USD'): string {
  const propre = (code || '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(propre) ? propre : repli;
}

export function estDeviseValideIso(code?: string): boolean {
  const propre = (code || '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(propre);
}

export function obtenirInfoDevise(code?: string): InfoDeviseIso {
  const norm = normaliserCodeDevise(code, 'USD');
  const connue = CARTE_DEVISES.get(norm);
  if (connue) return connue;
  const minorUnitDigits = DEVISES_SANS_DECIMALE.has(norm)
    ? 0
    : DEVISES_TROIS_DECIMALES.has(norm)
      ? 3
      : 2;
  return {
    code: norm,
    symbol: norm,
    minorUnitDigits,
    nameFr: norm,
    nameEn: norm,
    nameHt: norm,
    nameEs: norm,
  };
}

export function obtenirDecimalesDevise(code?: string): number {
  if (!code) return 2;
  return obtenirInfoDevise(code).minorUnitDigits;
}

export function obtenirSymboleDevise(code?: string): string {
  if (!code) return '';
  return obtenirInfoDevise(code).symbol;
}

export function libelleDeviseSelonLangue(
  code: string,
  langue: 'fr' | 'en' | 'ht' | 'es' = 'fr'
): string {
  const info = obtenirInfoDevise(code);
  if (langue === 'en') return `${info.code} — ${info.nameEn}`;
  if (langue === 'ht') return `${info.code} — ${info.nameHt}`;
  if (langue === 'es') return `${info.code} — ${info.nameEs}`;
  return `${info.code} — ${info.nameFr}`;
}

export function listerDevises(): InfoDeviseIso[] {
  return DEVISES_ISO;
}
