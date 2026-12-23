// ============================================================================
// UTILITAIRES TÉLÉPHONE INTERNATIONAL (E.164) & DÉTECTION PAYS — CLAIRLIVRE
// Catalogue complet de tous les pays ISO reconnus par libphonenumber-js.
// ============================================================================

import {
  AsYouType,
  Metadata,
  getCountries,
  getCountryCallingCode,
  getExampleNumber,
  isSupportedCountry,
  parsePhoneNumberFromString,
  type CountryCode,
} from 'libphonenumber-js';
import examples from 'libphonenumber-js/mobile/examples';

export interface PaysTelephone {
  code: CountryCode;
  nom: string;
  indicatif: string;
  drapeau: string;
  exempleLocal: string;
}

export interface LimitesChiffresTelephone {
  minDigits: number;
  maxDigits: number;
  trunkPrefix: string;
}

const FUSEAU_VERS_PAYS: Record<string, CountryCode> = {
  'America/Port-au-Prince': 'HT',
  'America/New_York': 'US',
  'America/Chicago': 'US',
  'America/Denver': 'US',
  'America/Los_Angeles': 'US',
  'America/Toronto': 'CA',
  'America/Montreal': 'CA',
  'America/Vancouver': 'CA',
  'America/Santo_Domingo': 'DO',
  'Europe/Paris': 'FR',
  'Europe/Brussels': 'BE',
  'Europe/Zurich': 'CH',
  'Europe/London': 'GB',
  'Europe/Berlin': 'DE',
  'Europe/Madrid': 'ES',
  'Africa/Dakar': 'SN',
  'Africa/Abidjan': 'CI',
  'Africa/Douala': 'CM',
  'Africa/Casablanca': 'MA',
  'Africa/Tunis': 'TN',
  'America/Sao_Paulo': 'BR',
  'America/Mexico_City': 'MX',
  'America/Santiago': 'CL',
};

const PAYS_FAVORIS_TRI: CountryCode[] = ['HT', 'FR', 'US', 'CA', 'DO', 'SN', 'CI', 'BE', 'CH', 'GB', 'ES', 'DE'];

function drapeauEmojiDepuisIso(code: string): string {
  const upper = code.toUpperCase();
  if (upper.length !== 2) return '';
  return String.fromCodePoint(...[...upper].map((c) => 127397 + c.charCodeAt(0)));
}

function obtenirNomPaysLocalise(code: string, langue = 'fr'): string {
  try {
    const display = new Intl.DisplayNames([langue, 'en'], { type: 'region' });
    return display.of(code) || code;
  } catch {
    return code;
  }
}

function obtenirExempleLocal(code: CountryCode): string {
  try {
    const ex = getExampleNumber(code, examples);
    if (ex) return ex.formatNational();
  } catch {
    // ignore
  }
  return '000 000 000';
}

export function construireCataloguePaysTelephone(langue = 'fr'): PaysTelephone[] {
  const liste = getCountries().map((code) => ({
    code,
    nom: obtenirNomPaysLocalise(code, langue),
    indicatif: `+${getCountryCallingCode(code)}`,
    drapeau: drapeauEmojiDepuisIso(code),
    exempleLocal: obtenirExempleLocal(code),
  }));

  const indexFavoris = new Map<string, number>(PAYS_FAVORIS_TRI.map((c, idx) => [c, idx]));
  return liste.sort((a, b) => {
    const fa = indexFavoris.get(a.code);
    const fb = indexFavoris.get(b.code);
    if (fa !== undefined && fb !== undefined) return fa - fb;
    if (fa !== undefined) return -1;
    if (fb !== undefined) return 1;
    return a.nom.localeCompare(b.nom, langue);
  });
}

export const PAYS_TELEPHONE: PaysTelephone[] = construireCataloguePaysTelephone('fr');

export function detecterPaysParDefautNavigateur(): CountryCode {
  // ClairLivre est conçu en priorité pour Haïti; Haïti reste le choix initial.
  if (isSupportedCountry('HT')) return 'HT';
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && FUSEAU_VERS_PAYS[tz] && isSupportedCountry(FUSEAU_VERS_PAYS[tz])) {
      return FUSEAU_VERS_PAYS[tz];
    }
  } catch {
    // ignore
  }
  if (typeof navigator !== 'undefined') {
    const langues = navigator.languages && navigator.languages.length > 0 ? navigator.languages : [navigator.language];
    for (const loc of langues) {
      if (!loc) continue;
      const parties = loc.split(/[-_]/);
      if (parties.length >= 2) {
        const region = parties[parties.length - 1].toUpperCase();
        if (isSupportedCountry(region)) return region;
      }
      const l = parties[0].toLowerCase();
      if (l === 'en') return 'US';
      if (l === 'es') return 'ES';
      if (l === 'fr') return 'FR';
      if (l === 'ht') return 'HT';
    }
  }
  return 'US';
}

export function obtenirPaysParCode(code?: string, langue = 'fr'): PaysTelephone {
  const norm = (code || '').trim().toUpperCase();
  const cible = isSupportedCountry(norm) ? (norm as CountryCode) : detecterPaysParDefautNavigateur();
  const catalogue = langue === 'fr' ? PAYS_TELEPHONE : construireCataloguePaysTelephone(langue);
  return (
    catalogue.find((p) => p.code === cible) ||
    catalogue[0] || {
      code: 'HT',
      nom: 'Haïti',
      indicatif: '+509',
      drapeau: '🇭🇹',
      exempleLocal: '34 10 1234',
    }
  );
}

export function extraireChiffresTelephone(brut: string): string {
  return (brut || '').replace(/\D+/g, '');
}

const cacheLimitesBase = new Map<
  CountryCode,
  { minBase: number; maxBase: number; trunkPrefix: string; exFmtLen: number }
>();

function obtenirMetriquesPays(pays: CountryCode) {
  const enCache = cacheLimitesBase.get(pays);
  if (enCache) return enCache;

  let minBase = 4;
  let maxBase = 15;
  try {
    const meta = new Metadata();
    meta.selectNumberingPlan(pays);
    const lengths = meta.numberingPlan?.possibleLengths() || [];
    if (lengths.length > 0) {
      minBase = Math.min(...lengths);
      maxBase = Math.max(...lengths);
    }
  } catch {
    // repli E.164
  }

  let trunkPrefix = '';
  let exFmtLen = 0;
  try {
    const ex = getExampleNumber(pays, examples);
    if (ex) {
      const exNat = extraireChiffresTelephone(ex.nationalNumber);
      const exFmtDigits = extraireChiffresTelephone(ex.formatNational());
      exFmtLen = exFmtDigits.length;
      if (exFmtDigits.length > exNat.length) {
        trunkPrefix = exFmtDigits.slice(0, exFmtDigits.length - exNat.length);
      }
    }
  } catch {
    // ignore
  }

  const res = { minBase, maxBase, trunkPrefix, exFmtLen };
  cacheLimitesBase.set(pays, res);
  return res;
}

export function obtenirLimitesChiffresTelephone(
  countryCode?: CountryCode | string,
  currentDigits = ''
): LimitesChiffresTelephone {
  const norm = (countryCode || '').trim().toUpperCase();
  const pays = isSupportedCountry(norm) ? (norm as CountryCode) : detecterPaysParDefautNavigateur();
  const { minBase, maxBase, trunkPrefix, exFmtLen } = obtenirMetriquesPays(pays);
  const chiffres = extraireChiffresTelephone(currentDigits);
  const aPrefixeNational = Boolean(trunkPrefix) && chiffres.startsWith(trunkPrefix);
  const maxDigits = Math.min(
    15,
    aPrefixeNational ? Math.max(maxBase + trunkPrefix.length, exFmtLen) : maxBase
  );
  return {
    minDigits: minBase,
    maxDigits,
    trunkPrefix,
  };
}

export function limiterChiffresTelephone(
  brut: string,
  countryCode?: CountryCode | string
): string {
  const chiffres = extraireChiffresTelephone(brut);
  if (!chiffres) return '';
  const { maxDigits } = obtenirLimitesChiffresTelephone(countryCode, chiffres);
  return chiffres.slice(0, maxDigits);
}

export function decomposerTelephoneInitial(
  brut?: string,
  paysRepli?: string
): { country: CountryCode; digits: string } {
  const normRepli = (paysRepli || '').trim().toUpperCase();
  const repli = (
    isSupportedCountry(normRepli) ? normRepli : detecterPaysParDefautNavigateur()
  ) as CountryCode;
  const texte = (brut || '').trim();
  if (!texte) return { country: repli, digits: '' };
  const normalise = texte.startsWith('00') ? `+${texte.slice(2)}` : texte;
  const parsed = parsePhoneNumberFromString(normalise, normalise.startsWith('+') ? undefined : repli);
  if (parsed && parsed.country && isSupportedCountry(parsed.country)) {
    return {
      country: parsed.country,
      digits: limiterChiffresTelephone(parsed.nationalNumber, parsed.country),
    };
  }
  return {
    country: repli,
    digits: limiterChiffresTelephone(texte, repli),
  };
}

export function formaterSaisieLocale(chiffres: string, countryCode?: CountryCode): string {
  const propre = extraireChiffresTelephone(chiffres);
  if (!propre) return '';
  const pays = countryCode && isSupportedCountry(countryCode) ? countryCode : detecterPaysParDefautNavigateur();
  const formateur = new AsYouType(pays);
  return formateur.input(propre);
}

const MOTIF_CARACTERES_AUTORISES = /^[\d\s+\-().]+$/;

export function normaliserTelephoneE164(
  numeroBrut: string,
  regionParDefaut?: CountryCode | string
): { ok: true; e164: string; country: CountryCode } | { ok: false; error: string } {
  let texte = (numeroBrut || '').trim();
  if (!texte) {
    return { ok: false, error: 'Veuillez saisir un numéro de téléphone.' };
  }
  if (!MOTIF_CARACTERES_AUTORISES.test(texte)) {
    return {
      ok: false,
      error: 'Le numéro de téléphone ne doit contenir que des chiffres et séparateurs standards.',
    };
  }
  if (texte.startsWith('00')) {
    texte = `+${texte.slice(2)}`;
  }

  const brutRegion = (regionParDefaut || '').trim().toUpperCase();
  const region = (isSupportedCountry(brutRegion) ? brutRegion : detecterPaysParDefautNavigateur()) as CountryCode;
  const parsed = parsePhoneNumberFromString(texte, texte.startsWith('+') ? undefined : region);
  if (!parsed || !parsed.isPossible() || !parsed.isValid()) {
    const pays = obtenirPaysParCode(region);
    return {
      ok: false,
      error: `Numéro invalide pour ${pays.nom} (${pays.indicatif}). Exemple attendu : ${pays.exempleLocal}.`,
    };
  }

  return {
    ok: true,
    e164: parsed.number,
    country: (parsed.country || region) as CountryCode,
  };
}

export function masquerTelephoneE164(e164: string): string {
  const net = (e164 || '').trim();
  if (net.length <= 6) return '••••';
  const prefixe = net.startsWith('+') ? net.slice(0, 4) : net.slice(0, 2);
  const suffixe = net.slice(-4);
  return `${prefixe} •••• ${suffixe}`;
}

const MOTIF_USERNAME = /^[a-zA-Z0-9._-]{3,50}$/;

export function validerNomUtilisateur(
  brut: string
): { ok: true; username: string } | { ok: false; error: string } {
  const username = (brut || '').trim();
  if (username.includes('@')) {
    return { ok: false, error: "Le nom d'utilisateur ne peut pas contenir le caractère « @ »." };
  }
  if (!MOTIF_USERNAME.test(username)) {
    return {
      ok: false,
      error: "Le nom d'utilisateur doit comporter 3 à 50 caractères (lettres, chiffres, '.', '_' ou '-').",
    };
  }
  return { ok: true, username };
}

export function normaliserNomUtilisateurDepuisEmail(brut: string): string {
  const local = (brut || '').split('@')[0].trim().toLowerCase();
  const sansAccents = local.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const nettoye = sansAccents.replace(/[^a-zA-Z0-9._-]+/g, '').replace(/^[._-]+|[._-]+$/g, '');
  if (!nettoye) return 'user';
  const complete = nettoye.length < 3 ? nettoye.padEnd(3, '0') : nettoye;
  return complete.slice(0, 50);
}

export function nettoyerNomUtilisateurAffiche(brut?: string | null): string {
  const val = (brut || '').trim();
  if (!val) return '';
  return val.includes('@') ? normaliserNomUtilisateurDepuisEmail(val) : val;
}
