// ============================================================================
// ARITHMÉTIQUE FINANCIÈRE EXACTE EN UNITÉS MINEURES (ENTIERS UNIQUEMENT)
// ET FORMATAGE RÉGIONAL DYNAMIQUE MULTI-DEVISES / MULTI-FUSEAUX HORAIRES
// ============================================================================

import { obtenirDecimalesDevise, obtenirSymboleDevise } from '../configuration/devises';
import type { FormatDatePreference } from '../configuration/packsPays';
import type { CodeDevise } from '../types/comptabilite';

export interface ContexteFormatageActif {
  primaryCurrency: CodeDevise;
  locale: string;
  timeZone: string;
  dateFormat: FormatDatePreference;
}

let contexteFormatageActif: ContexteFormatageActif = {
  primaryCurrency: 'USD',
  locale: typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'fr-FR',
  timeZone:
    typeof Intl !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
      : 'UTC',
  dateFormat: 'DD/MM/YYYY',
};

export function definirContexteFormatageActif(
  partiel: Partial<ContexteFormatageActif>
): void {
  contexteFormatageActif = {
    primaryCurrency: (partiel.primaryCurrency || contexteFormatageActif.primaryCurrency || 'USD').toUpperCase(),
    locale: partiel.locale || contexteFormatageActif.locale || 'fr-FR',
    timeZone: partiel.timeZone || contexteFormatageActif.timeZone || 'UTC',
    dateFormat: partiel.dateFormat || contexteFormatageActif.dateFormat || 'DD/MM/YYYY',
  };
}

export function obtenirContexteFormatageActif(): ContexteFormatageActif {
  return contexteFormatageActif;
}

function facteurUniteMineure(devise?: CodeDevise): number {
  const decimales = devise ? obtenirDecimalesDevise(devise) : 2;
  return 10 ** decimales;
}

/** Convertit un montant décimal saisi (ex: 1250.50) en unité mineure entière selon la devise. */
export function versCentimes(montant: number, devise?: CodeDevise): number {
  if (!Number.isFinite(montant)) return 0;
  const facteur = facteurUniteMineure(devise);
  return Math.round((montant + Number.EPSILON) * facteur);
}

/** Convertit des unités mineures entières en nombre décimal pour affichage/saisie. */
export function depuisCentimes(centimes: number, devise?: CodeDevise): number {
  const facteur = facteurUniteMineure(devise);
  return Math.round(centimes) / facteur;
}

/** Multiplie des unités mineures par un facteur (quantité, taux) avec arrondi standard. */
export function multiplierCentimes(centimes: number, facteur: number): number {
  return Math.round(centimes * facteur);
}

/** Calcule un pourcentage exact sur des unités mineures. */
export function pourcentageDeCentimes(centimes: number, pourcent: number): number {
  return Math.round((centimes * pourcent) / 100);
}

/** Convertit des montants d'une devise étrangère vers la devise de base de l'entreprise. */
export function convertirCentimesVersBase(centimesDevise: number, tauxChange: number): number {
  return Math.round(centimesDevise * tauxChange);
}

/** Calcule les montants exacts d'une ligne de document (sous-total, remise, taxe, TTC). */
export function estLigneDocumentValide(parametres: {
  quantity: number;
  unitPriceCents: number;
  discountPercent: number;
}): boolean {
  return (
    Number.isFinite(parametres.quantity) &&
    parametres.quantity > 0 &&
    Number.isFinite(parametres.unitPriceCents) &&
    parametres.unitPriceCents >= 0 &&
    Number.isFinite(parametres.discountPercent) &&
    parametres.discountPercent >= 0 &&
    parametres.discountPercent <= 100
  );
}

export function calculerLigneDocument(parametres: {
  quantity: number;
  unitPriceCents: number;
  discountPercent: number;
  taxRatePercent: number;
  isWithholding?: boolean;
}): {
  grossCents: number;
  discountCents: number;
  subtotalCents: number;
  taxCents: number;
  withholdingCents: number;
  totalCents: number;
} {
  const grossCents = multiplierCentimes(parametres.unitPriceCents, parametres.quantity);
  const discountCents = pourcentageDeCentimes(grossCents, parametres.discountPercent || 0);
  const subtotalCents = grossCents - discountCents;
  const taxeBruteCentimes = pourcentageDeCentimes(subtotalCents, parametres.taxRatePercent || 0);
  const taxCents = parametres.isWithholding ? 0 : taxeBruteCentimes;
  const withholdingCents = parametres.isWithholding ? taxeBruteCentimes : 0;
  const totalCents = subtotalCents + taxCents;
  return {
    grossCents,
    discountCents,
    subtotalCents,
    taxCents,
    withholdingCents,
    totalCents,
  };
}

/**
 * Calcule une ligne de document avec une ou plusieurs taxes (dont taxes composées et retenues).
 */
export function calculerLigneDocumentComposee(parametres: {
  quantity: number;
  unitPriceCents: number;
  discountPercent: number;
  taxes: { ratePercent: number; isCompound?: boolean; isWithholding?: boolean }[];
}): {
  grossCents: number;
  discountCents: number;
  subtotalCents: number;
  taxCents: number;
  withholdingCents: number;
  totalCents: number;
  netPayableCents: number;
  breakdown: { ratePercent: number; isCompound: boolean; isWithholding: boolean; amountCents: number }[];
} {
  const grossCents = multiplierCentimes(parametres.unitPriceCents, parametres.quantity);
  const discountCents = pourcentageDeCentimes(grossCents, parametres.discountPercent || 0);
  const subtotalCents = grossCents - discountCents;

  let taxeSimpleCentimes = 0;
  let taxeComposeeCentimes = 0;
  let withholdingCents = 0;
  const breakdown: { ratePercent: number; isCompound: boolean; isWithholding: boolean; amountCents: number }[] = [];

  for (const t of parametres.taxes.filter((x) => !x.isCompound && !x.isWithholding)) {
    const montant = pourcentageDeCentimes(subtotalCents, t.ratePercent || 0);
    taxeSimpleCentimes += montant;
    breakdown.push({ ratePercent: t.ratePercent, isCompound: false, isWithholding: false, amountCents: montant });
  }

  const baseComposeeCentimes = subtotalCents + taxeSimpleCentimes;
  for (const t of parametres.taxes.filter((x) => x.isCompound && !x.isWithholding)) {
    const montant = pourcentageDeCentimes(baseComposeeCentimes, t.ratePercent || 0);
    taxeComposeeCentimes += montant;
    breakdown.push({ ratePercent: t.ratePercent, isCompound: true, isWithholding: false, amountCents: montant });
  }

  for (const t of parametres.taxes.filter((x) => x.isWithholding)) {
    const montant = pourcentageDeCentimes(subtotalCents, t.ratePercent || 0);
    withholdingCents += montant;
    breakdown.push({ ratePercent: t.ratePercent, isCompound: false, isWithholding: true, amountCents: montant });
  }

  const taxCents = taxeSimpleCentimes + taxeComposeeCentimes;
  const totalCents = subtotalCents + taxCents;
  const netPayableCents = totalCents - withholdingCents;

  return {
    grossCents,
    discountCents,
    subtotalCents,
    taxCents,
    withholdingCents,
    totalCents,
    netPayableCents,
    breakdown,
  };
}

/** Formate un nombre selon la locale active (sans U+202F incompatible PDF WinAnsi). */
export function formaterNombre(
  valeur: number,
  minimumFractionDigits = 2,
  maximumFractionDigits = 2,
  locale?: string
): string {
  const loc = locale || contexteFormatageActif.locale || 'fr-FR';
  try {
    return new Intl.NumberFormat(loc, {
      minimumFractionDigits,
      maximumFractionDigits,
    })
      .format(valeur)
      .replace(/[\u202F\u2009\u2007]/g, '\u00A0');
  } catch {
    return new Intl.NumberFormat('fr-FR', {
      minimumFractionDigits,
      maximumFractionDigits,
    })
      .format(valeur)
      .replace(/[\u202F\u2009\u2007]/g, '\u00A0');
  }
}

/** Alias conservé pour rétrocompatibilité, déléguant à la locale active du tenant. */
export function formaterNombreFr(
  valeur: number,
  minimumFractionDigits = 2,
  maximumFractionDigits = 2
): string {
  return formaterNombre(valeur, minimumFractionDigits, maximumFractionDigits);
}

/** Formate un montant en unité mineure selon la devise et la locale du tenant actif. */
export function formaterMontant(
  centimes: number,
  devise?: CodeDevise,
  afficherCode = true,
  options?: { locale?: string }
): string {
  const dev = (devise || contexteFormatageActif.primaryCurrency || 'USD').toUpperCase();
  const decimales = obtenirDecimalesDevise(dev);
  const valeur = depuisCentimes(centimes, dev);
  const formate = formaterNombre(valeur, decimales, decimales, options?.locale);

  if (!afficherCode) return formate;
  const symbole = obtenirSymboleDevise(dev) || dev;
  return `${formate}\u00A0${symbole}`;
}

/** Formate un montant compact pour les graphiques et cartes étroites. */
export function formaterMontantCompact(
  centimes: number,
  devise?: CodeDevise,
  options?: { locale?: string }
): string {
  const dev = (devise || contexteFormatageActif.primaryCurrency || 'USD').toUpperCase();
  const valeur = depuisCentimes(centimes, dev);
  const abs = Math.abs(valeur);
  const signe = valeur < 0 ? '-' : '';
  const loc = options?.locale || contexteFormatageActif.locale || 'fr-FR';
  const lang = loc.slice(0, 2).toLowerCase();
  if (abs >= 999_950_000) {
    const md = formaterNombre(abs / 1_000_000_000, 2, 2, loc);
    const suffixeMilliards = lang === 'fr' || lang === 'ht' ? 'Md' : 'B';
    return `${signe}${md}\u00A0${suffixeMilliards}\u00A0${dev}`;
  }
  if (abs >= 999_950) {
    const m = formaterNombre(abs / 1_000_000, 2, 2, loc);
    return `${signe}${m}\u00A0M\u00A0${dev}`;
  }
  if (abs >= 10_000) {
    const k = formaterNombre(abs / 1_000, 1, 1, loc);
    return `${signe}${k}\u00A0k\u00A0${dev}`;
  }
  return formaterMontant(centimes, dev, true, options);
}

/** Formate une date ISO (AAAA-MM-JJ) selon le format préféré du tenant (`DD/MM/YYYY`, `MM/DD/YYYY`, `YYYY-MM-DD`). */
export function formaterDate(
  dateIso: string,
  options?: { format?: FormatDatePreference }
): string {
  if (!dateIso) return '—';
  const propre = dateIso.slice(0, 10);
  const parties = propre.split('-');
  if (parties.length !== 3) return dateIso;
  const [annee, mois, jour] = parties;
  const fmt = options?.format || contexteFormatageActif.dateFormat || 'DD/MM/YYYY';
  if (fmt === 'MM/DD/YYYY') return `${mois}/${jour}/${annee}`;
  if (fmt === 'YYYY-MM-DD') return `${annee}-${mois}-${jour}`;
  return `${jour}/${mois}/${annee}`;
}

/** Alias conservé pour rétrocompatibilité, utilisant le format de date de l'entreprise active. */
export function formaterDateFr(dateIso: string): string {
  return formaterDate(dateIso);
}

/** Formate une date ISO en forme lisible selon la locale et le fuseau horaire IANA du tenant actif. */
export function formaterDateLongue(
  dateIso: string,
  options?: { locale?: string; timeZone?: string }
): string {
  if (!dateIso) return '—';
  const d = new Date(dateIso.length === 10 ? `${dateIso}T12:00:00Z` : dateIso);
  if (Number.isNaN(d.getTime())) return dateIso;
  const loc = options?.locale || contexteFormatageActif.locale || 'fr-FR';
  const tz = options?.timeZone || contexteFormatageActif.timeZone || 'UTC';
  try {
    return new Intl.DateTimeFormat(loc, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: tz,
    }).format(d);
  } catch {
    return new Intl.DateTimeFormat('fr-FR', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(d);
  }
}

/** Alias conservé pour rétrocompatibilité, utilisant la locale et le fuseau actifs. */
export function formaterDateLongueFr(dateIso: string): string {
  return formaterDateLongue(dateIso);
}

/** Retourne la date du jour au format YYYY-MM-DD dans le fuseau horaire du tenant actif. */
export function dateDuJourDansFuseau(timeZone?: string): string {
  const tz = timeZone || contexteFormatageActif.timeZone || 'UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback ISO UTC
  }
  return new Date().toISOString().slice(0, 10);
}

/** Calcule le nombre de jours entre deux dates ISO (fin - debut). */
export function joursEntre(debutIso: string, finIso: string): number {
  const a = new Date(`${debutIso.slice(0, 10)}T00:00:00Z`).getTime();
  const b = new Date(`${finIso.slice(0, 10)}T00:00:00Z`).getTime();
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}
