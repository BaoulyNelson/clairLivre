import { jsPDF } from 'jspdf';
import { obtenirDictionnaire, obtenirLangueActive, traduire } from '../traductions';
import type { CodeLangue } from '../types/comptabilite';

// ============================================================================
// CATALOGUE OFFICIEL DES 7 MOYENS DE PAIEMENT, CONVERSION & REÇUS — CLAIRLIVRE
// Logos attendus dans backend_django/static/images/ (servis sous /static/images/)
// ============================================================================

export type CodeMoyenPaiement =
  | 'carte_en_ligne'
  | 'paypal'
  | 'moncash'
  | 'natcash_agent'
  | 'sogebank_gds'
  | 'sogebank_usd'
  | 'unibank_usd'
  | 'unibank_gds'
  | 'zelle_usd';

export type MarquePaiementEnLigne =
  | 'visa'
  | 'mastercard'
  | 'amex'
  | 'apple_pay'
  | 'google_pay'
  | 'paypal';

export type TypeFluxMoyenPaiement = 'manual_proof' | 'stripe_element' | 'paypal_checkout';

export interface ChampCoordonneeCopiable {
  id: string;
  label: string;
  value: string;
  mono?: boolean;
  copyable?: boolean;
}

export interface MoyenPaiementDefinition {
  code: CodeMoyenPaiement;
  name: string;
  shortTag: string;
  actionLabel: string;
  flowType: TypeFluxMoyenPaiement;
  acceptedBrands?: MarquePaiementEnLigne[];
  currency: 'HTG' | 'USD';
  ratePerUsd: number;
  rateDisplay: string;
  logoFilename: string;
  logoUrl: string;
  brandBg: string;
  brandBorder: string;
  brandText: string;
  brandAccentHex: string;
  brandBgHex: string;
  accountLabel: string;
  accountValue: string;
  holderName: string;
  city?: string;
  phone?: string;
  email?: string;
  accountNote?: string;
  requiresAgentApproval: boolean;
  instructions: string;
  coordonnees: ChampCoordonneeCopiable[];
}

export const MOYENS_PAIEMENT_EN_LIGNE: MoyenPaiementDefinition[] = [
  {
    code: 'carte_en_ligne',
    name: 'Carte bancaire, Apple Pay & Google Pay',
    shortTag: 'CB',
    actionLabel: 'Paiement instantané',
    flowType: 'stripe_element',
    acceptedBrands: ['visa', 'mastercard', 'amex', 'apple_pay', 'google_pay'],
    currency: 'USD',
    ratePerUsd: 1.0,
    rateDisplay: '1 USD = 1,00 USD',
    logoFilename: 'carte-en-ligne.svg',
    logoUrl: '/static/images/carte-en-ligne.svg',
    brandBg: 'bg-slate-900',
    brandBorder: 'border-slate-300 dark:border-slate-700',
    brandText: 'text-white',
    brandAccentHex: '#0F172A',
    brandBgHex: '#F8FAFC',
    accountLabel: 'Checkout sécurisé Stripe',
    accountValue: 'Visa · Mastercard · Amex · Apple Pay · Google Pay',
    holderName: 'ClairLivre Billing',
    requiresAgentApproval: false,
    instructions:
      'Réglez instantanément par Visa, Mastercard, American Express, Apple Pay ou Google Pay via le formulaire chiffré Stripe. Aucun numéro de carte ni CVV ne transite par ClairLivre.',
    coordonnees: [],
  },
  {
    code: 'paypal',
    name: 'PayPal',
    shortTag: 'PP',
    actionLabel: 'Paiement instantané',
    flowType: 'paypal_checkout',
    acceptedBrands: ['paypal'],
    currency: 'USD',
    ratePerUsd: 1.0,
    rateDisplay: '1 USD = 1,00 USD',
    logoFilename: 'paypal.svg',
    logoUrl: '/static/images/paypal.svg',
    brandBg: 'bg-[#003087]',
    brandBorder: 'border-blue-200 dark:border-blue-800',
    brandText: 'text-white',
    brandAccentHex: '#003087',
    brandBgHex: '#EFF6FF',
    accountLabel: 'Portefeuille PayPal',
    accountValue: 'PayPal Checkout (USD)',
    holderName: 'ClairLivre Billing',
    requiresAgentApproval: false,
    instructions:
      "Autorisez votre paiement en un clic depuis votre compte PayPal en USD. L'abonnement est activé automatiquement dès la confirmation serveur.",
    coordonnees: [],
  },
];

export const MOYENS_PAIEMENT_OFFICIELS: MoyenPaiementDefinition[] = [
  {
    code: 'moncash',
    name: 'Moncash',
    shortTag: 'MC',
    actionLabel: 'Paiement',
    flowType: 'manual_proof',
    currency: 'HTG',
    ratePerUsd: 133.5,
    rateDisplay: '1 USD = 133,50 HTG',
    logoFilename: 'moncash.png',
    logoUrl: '/static/images/moncash.png',
    brandBg: 'bg-rose-600',
    brandBorder: 'border-rose-200 dark:border-rose-800',
    brandText: 'text-white',
    brandAccentHex: '#E11D48',
    brandBgHex: '#FFF1F2',
    accountLabel: 'Numéro Moncash',
    accountValue: '+509 44521822',
    holderName: 'Baouly NELSON',
    city: 'Port-au-Prince',
    phone: '+509 44521822',
    requiresAgentApproval: false,
    instructions:
      'Envoyez le montant exact en HTG sur le numéro Moncash +509 44521822 (Titulaire : Baouly NELSON), puis saisissez votre référence de transaction reçue par SMS.',
    coordonnees: [
      { id: 'num', label: 'Numéro Moncash', value: '+509 44521822', mono: true, copyable: true },
      { id: 'titulaire', label: 'Titulaire', value: 'Baouly NELSON', copyable: true },
    ],
  },
  {
    code: 'natcash_agent',
    name: 'Agent Natcash',
    shortTag: 'NC',
    actionLabel: "Approbation de l'agent",
    flowType: 'manual_proof',
    currency: 'HTG',
    ratePerUsd: 135.0,
    rateDisplay: '1 USD = 135,00 HTG',
    logoFilename: 'natcash.png',
    logoUrl: '/static/images/natcash.png',
    brandBg: 'bg-amber-500',
    brandBorder: 'border-amber-200 dark:border-amber-800',
    brandText: 'text-slate-950',
    brandAccentHex: '#D97706',
    brandBgHex: '#FFFBEB',
    accountLabel: 'Numéro Natcash',
    accountValue: '+509 55270304',
    holderName: 'Clavensky JOSEPH',
    city: 'Port-au-Prince',
    phone: '+509 55270304',
    requiresAgentApproval: true,
    instructions:
      "Effectuez le transfert Natcash vers le +509 55270304 (Titulaire : Clavensky JOSEPH) puis transmettez votre référence pour approbation de l'agent.",
    coordonnees: [
      { id: 'num', label: 'Numéro Natcash', value: '+509 55270304', mono: true, copyable: true },
      { id: 'titulaire', label: 'Titulaire', value: 'Clavensky JOSEPH', copyable: true },
    ],
  },
  {
    code: 'sogebank_gds',
    name: 'Sogebank GDS',
    shortTag: 'SG·G',
    actionLabel: 'Paiement',
    flowType: 'manual_proof',
    currency: 'HTG',
    ratePerUsd: 133.0,
    rateDisplay: '1 USD = 133,00 HTG',
    logoFilename: 'sogebank-gds.png',
    logoUrl: '/static/images/sogebank-gds.png',
    brandBg: 'bg-blue-700',
    brandBorder: 'border-blue-200 dark:border-blue-800',
    brandText: 'text-white',
    brandAccentHex: '#1D4ED8',
    brandBgHex: '#EFF6FF',
    accountLabel: 'Compte Sogebank (HTG)',
    accountValue: '210-129-05-97',
    holderName: 'Baouly NELSON',
    city: 'Port-au-Prince',
    phone: '+509 44521822',
    requiresAgentApproval: false,
    instructions:
      'Effectuez un dépôt ou virement en gourdes (HTG) sur le compte Sogebank 210-129-05-97 (Baouly NELSON, Port-au-Prince), puis indiquez votre numéro de bordereau ou de référence.',
    coordonnees: [
      { id: 'compte', label: 'Compte Sogebank (HTG)', value: '210-129-05-97', mono: true, copyable: true },
      { id: 'titulaire', label: 'Titulaire', value: 'Baouly NELSON', copyable: true },
      { id: 'ville', label: 'Ville', value: 'Port-au-Prince' },
      { id: 'tel', label: 'Téléphone', value: '+509 44521822', mono: true, copyable: true },
    ],
  },
  {
    code: 'sogebank_usd',
    name: 'Sogebank US',
    shortTag: 'SG·$',
    actionLabel: 'Paiement',
    flowType: 'manual_proof',
    currency: 'USD',
    ratePerUsd: 1.0,
    rateDisplay: '1 USD = 1,00 USD',
    logoFilename: 'sogebank-usd.png',
    logoUrl: '/static/images/sogebank-usd.png',
    brandBg: 'bg-indigo-900',
    brandBorder: 'border-indigo-200 dark:border-indigo-800',
    brandText: 'text-white',
    brandAccentHex: '#312E81',
    brandBgHex: '#EEF2FF',
    accountLabel: 'Compte Sogebank (USD)',
    accountValue: '211-1151-565',
    holderName: 'Baouly NELSON',
    city: 'Port-au-Prince',
    phone: '+509 44521822',
    requiresAgentApproval: false,
    instructions:
      'Effectuez un dépôt ou virement en dollars (USD) sur le compte Sogebank 211-1151-565 (Baouly NELSON, Port-au-Prince), puis saisissez votre référence de virement.',
    coordonnees: [
      { id: 'compte', label: 'Compte Sogebank (USD)', value: '211-1151-565', mono: true, copyable: true },
      { id: 'titulaire', label: 'Titulaire', value: 'Baouly NELSON', copyable: true },
      { id: 'ville', label: 'Ville', value: 'Port-au-Prince' },
      { id: 'tel', label: 'Téléphone', value: '+509 44521822', mono: true, copyable: true },
    ],
  },
  {
    code: 'unibank_usd',
    name: 'Unibank USD',
    shortTag: 'UB·$',
    actionLabel: 'Paiement',
    flowType: 'manual_proof',
    currency: 'USD',
    ratePerUsd: 1.0,
    rateDisplay: '1 USD = 1,00 USD',
    logoFilename: 'unibank-usd.png',
    logoUrl: '/static/images/unibank-usd.png',
    brandBg: 'bg-red-800',
    brandBorder: 'border-red-200 dark:border-red-800',
    brandText: 'text-white',
    brandAccentHex: '#991B1B',
    brandBgHex: '#FEF2F2',
    accountLabel: 'Compte Unibank (USD)',
    accountValue: '000-2316-2648-5345',
    holderName: 'Baouly NELSON',
    city: 'Port-au-Prince',
    phone: '+509 44521822',
    requiresAgentApproval: false,
    instructions:
      'Effectuez un dépôt ou virement en dollars (USD) sur le compte Unibank 000-2316-2648-5345 (Baouly NELSON, Port-au-Prince), puis saisissez la référence de transaction.',
    coordonnees: [
      { id: 'compte', label: 'Compte Unibank USD', value: '000-2316-2648-5345', mono: true, copyable: true },
      { id: 'titulaire', label: 'Titulaire', value: 'Baouly NELSON', copyable: true },
      { id: 'ville', label: 'Ville', value: 'Port-au-Prince' },
      { id: 'tel', label: 'Téléphone', value: '+509 44521822', mono: true, copyable: true },
    ],
  },
  {
    code: 'unibank_gds',
    name: 'Unibank GDS',
    shortTag: 'UB·G',
    actionLabel: 'Paiement',
    flowType: 'manual_proof',
    currency: 'HTG',
    ratePerUsd: 133.0,
    rateDisplay: '1 USD = 133,00 HTG',
    logoFilename: 'unibank-gds.png',
    logoUrl: '/static/images/unibank-gds.png',
    brandBg: 'bg-teal-700',
    brandBorder: 'border-teal-200 dark:border-teal-800',
    brandText: 'text-white',
    brandAccentHex: '#0F766E',
    brandBgHex: '#F0FDFA',
    accountLabel: 'Contact Unibank (HTG)',
    accountValue: '+509 44521822',
    holderName: 'Baouly NELSON',
    city: 'Port-au-Prince',
    phone: '+509 44521822',
    accountNote:
      'Appelez ou écrivez au +509 44521822 pour confirmer le numéro de dépôt Unibank HTG avant votre transfert.',
    requiresAgentApproval: false,
    instructions:
      'Confirmez les coordonnées du dépôt Unibank en gourdes (HTG) auprès de Baouly NELSON au +509 44521822 (Port-au-Prince), puis renseignez le numéro de bordereau.',
    coordonnees: [
      { id: 'titulaire', label: 'Titulaire', value: 'Baouly NELSON', copyable: true },
      { id: 'ville', label: 'Ville', value: 'Port-au-Prince' },
      { id: 'tel', label: 'Tél / Confirmation HTG', value: '+509 44521822', mono: true, copyable: true },
    ],
  },
  {
    code: 'zelle_usd',
    name: 'ZELLE USD',
    shortTag: 'Z$',
    actionLabel: 'Paiement',
    flowType: 'manual_proof',
    currency: 'USD',
    ratePerUsd: 1.0,
    rateDisplay: '1 USD = 1,00 USD',
    logoFilename: 'zelle-usd.png',
    logoUrl: '/static/images/zelle-usd.png',
    brandBg: 'bg-purple-700',
    brandBorder: 'border-purple-200 dark:border-purple-800',
    brandText: 'text-white',
    brandAccentHex: '#7E22CE',
    brandBgHex: '#FAF5FF',
    accountLabel: 'Courriel ZELLE USD',
    accountValue: 'elconquistadorbaoulyn@gmail.com',
    holderName: 'Baouly',
    email: 'elconquistadorbaoulyn@gmail.com',
    requiresAgentApproval: false,
    instructions:
      'Envoyez le montant exact en USD via Zelle à elconquistadorbaoulyn@gmail.com (Titulaire : Baouly), en indiquant votre référence dans le mémo.',
    coordonnees: [
      {
        id: 'email',
        label: 'Courriel ZELLE USD',
        value: 'elconquistadorbaoulyn@gmail.com',
        mono: true,
        copyable: true,
      },
      { id: 'titulaire', label: 'Titulaire', value: 'Baouly', copyable: true },
    ],
  },
];

export const TOUS_MOYENS_PAIEMENT_OFFICIELS: MoyenPaiementDefinition[] = [
  ...MOYENS_PAIEMENT_EN_LIGNE,
  ...MOYENS_PAIEMENT_OFFICIELS,
];

export const REPERTOIRE_COORDONNEES_RAPIDES: Array<{
  id: string;
  methodCode: CodeMoyenPaiement;
  titre: string;
  principal: string;
  details: string;
  telephone?: string;
}> = [
  {
    id: 'soge_htg',
    methodCode: 'sogebank_gds',
    titre: 'Sogebank (HTG)',
    principal: '210-129-05-97',
    details: 'Titulaire : Baouly NELSON · Port-au-Prince · Tél : +509 44521822',
    telephone: '+509 44521822',
  },
  {
    id: 'soge_usd',
    methodCode: 'sogebank_usd',
    titre: 'Sogebank (USD)',
    principal: '211-1151-565',
    details: 'Titulaire : Baouly NELSON · Port-au-Prince · Tél : +509 44521822',
    telephone: '+509 44521822',
  },
  {
    id: 'uni_usd',
    methodCode: 'unibank_usd',
    titre: 'Unibank USD',
    principal: '000-2316-2648-5345',
    details: 'Titulaire : Baouly NELSON · Port-au-Prince · Tél : +509 44521822',
    telephone: '+509 44521822',
  },
  {
    id: 'zelle',
    methodCode: 'zelle_usd',
    titre: 'ZELLE USD',
    principal: 'elconquistadorbaoulyn@gmail.com',
    details: 'Titulaire : Baouly',
  },
  {
    id: 'mobile_money_moncash',
    methodCode: 'moncash',
    titre: 'MonCash',
    principal: '+509 44521822',
    details: 'Titulaire : Baouly NELSON',
    telephone: '+509 44521822',
  },
  {
    id: 'mobile_money_natcash',
    methodCode: 'natcash_agent',
    titre: 'NatCash',
    principal: '+509 55270304',
    details: 'Titulaire : Clavensky JOSEPH',
    telephone: '+509 55270304',
  },
];

export function obtenirLocaleIntlPaiement(langue: CodeLangue = obtenirLangueActive()): string {
  if (langue === 'en') return 'en-US';
  if (langue === 'es') return 'es-ES';
  if (langue === 'ht') return 'fr-HT';
  return 'fr-FR';
}

export function localiserMoyenPaiement(
  moyen: MoyenPaiementDefinition,
  langue: CodeLangue = obtenirLangueActive()
): MoyenPaiementDefinition {
  const pd = obtenirDictionnaire(langue).paiementsEtDons;
  const loc = pd.moyens[moyen.code];
  if (!loc) return moyen;

  const coordonnees = moyen.coordonnees.map((c) => {
    if (c.id === 'titulaire') return { ...c, label: pd.titulaire };
    if (c.id === 'ville') return { ...c, label: pd.ville };
    if (c.id === 'tel') {
      return {
        ...c,
        label: moyen.code === 'unibank_gds' ? pd.moyens.unibank_gds.coordTel : pd.telephone,
      };
    }
    if (c.id === 'num') {
      if (moyen.code === 'moncash') return { ...c, label: pd.moyens.moncash.coordNum };
      if (moyen.code === 'natcash_agent') return { ...c, label: pd.moyens.natcash_agent.coordNum };
    }
    if (c.id === 'compte') {
      if (moyen.code === 'sogebank_gds') return { ...c, label: pd.moyens.sogebank_gds.coordCompte };
      if (moyen.code === 'sogebank_usd') return { ...c, label: pd.moyens.sogebank_usd.coordCompte };
      if (moyen.code === 'unibank_usd') return { ...c, label: pd.moyens.unibank_usd.coordCompte };
    }
    if (c.id === 'email' && moyen.code === 'zelle_usd') {
      return { ...c, label: pd.moyens.zelle_usd.coordEmail };
    }
    return c;
  });

  const rateFormatted = (() => {
    try {
      const num = new Intl.NumberFormat(obtenirLocaleIntlPaiement(langue), {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(moyen.ratePerUsd);
      return `1 USD = ${num} ${moyen.currency}`;
    } catch {
      return moyen.rateDisplay;
    }
  })();

  return {
    ...moyen,
    name: loc.name,
    actionLabel: loc.actionLabel,
    accountLabel: loc.accountLabel,
    instructions: loc.instructions,
    rateDisplay: rateFormatted,
    accountNote:
      moyen.code === 'unibank_gds' ? pd.moyens.unibank_gds.accountNote : moyen.accountNote,
    coordonnees,
  };
}

export function obtenirMoyensPaiementLocalises(
  langue: CodeLangue = obtenirLangueActive(),
  options?: { inclureEnLigne?: boolean }
): MoyenPaiementDefinition[] {
  const base = options?.inclureEnLigne
    ? TOUS_MOYENS_PAIEMENT_OFFICIELS
    : MOYENS_PAIEMENT_OFFICIELS;
  return base.map((m) => localiserMoyenPaiement(m, langue));
}

export function obtenirRepertoireCoordonneesLocalise(
  langue: CodeLangue = obtenirLangueActive()
): Array<{
  id: string;
  methodCode: CodeMoyenPaiement;
  titre: string;
  principal: string;
  details: string;
  telephone?: string;
}> {
  const pd = obtenirDictionnaire(langue).paiementsEtDons;
  return REPERTOIRE_COORDONNEES_RAPIDES.map((item) => {
    const moyen = MOYENS_PAIEMENT_OFFICIELS.find((m) => m.code === item.methodCode);
    if (!moyen) return item;
    const parties = [`${pd.titulaire} : ${moyen.holderName}`];
    if (item.methodCode === 'sogebank_gds' || item.methodCode === 'sogebank_usd' || item.methodCode === 'unibank_usd') {
      if (moyen.city) parties.push(moyen.city);
      if (moyen.phone) parties.push(`${pd.telCourt} : ${moyen.phone}`);
    }
    return {
      ...item,
      details: parties.join(' · '),
    };
  });
}

export function trouverMoyenPaiement(
  code?: string | null,
  langue?: CodeLangue
): MoyenPaiementDefinition | undefined {
  if (!code) return undefined;
  const norm = String(code).trim().toLowerCase();
  const codeAlias = norm === 'stripe' ? 'carte_en_ligne' : norm;
  const base = TOUS_MOYENS_PAIEMENT_OFFICIELS.find(
    (m) => m.code === codeAlias || m.name.toLowerCase() === codeAlias
  );
  if (!base) return undefined;
  return langue ? localiserMoyenPaiement(base, langue) : base;
}

export function calculerConversionPaiement(
  amountCents: number,
  baseCurrency: string,
  moyen: MoyenPaiementDefinition
): {
  convertedAmountCents: number;
  convertedCurrency: 'HTG' | 'USD';
  rateApplied: number;
  rateLabel: string;
} {
  const base = (baseCurrency || 'USD').trim().toUpperCase();
  const baseUnits = Math.max(0, Number(amountCents) || 0) / 100;

  if (base === moyen.currency) {
    return {
      convertedAmountCents: Math.round(baseUnits * 100),
      convertedCurrency: moyen.currency,
      rateApplied: base === 'USD' ? moyen.ratePerUsd : 1,
      rateLabel: moyen.rateDisplay,
    };
  }

  if (base === 'USD' && moyen.currency === 'HTG') {
    const conv = baseUnits * moyen.ratePerUsd;
    return {
      convertedAmountCents: Math.round(conv * 100),
      convertedCurrency: 'HTG',
      rateApplied: moyen.ratePerUsd,
      rateLabel: moyen.rateDisplay,
    };
  }

  if (base === 'HTG' && moyen.currency === 'USD') {
    const tauxRef = 133;
    const conv = baseUnits / tauxRef;
    return {
      convertedAmountCents: Math.round(conv * 100),
      convertedCurrency: 'USD',
      rateApplied: Number((1 / tauxRef).toFixed(6)),
      rateLabel: `1 USD = 133,00 HTG`,
    };
  }

  if (moyen.currency === 'HTG') {
    const conv = baseUnits * moyen.ratePerUsd;
    return {
      convertedAmountCents: Math.round(conv * 100),
      convertedCurrency: 'HTG',
      rateApplied: moyen.ratePerUsd,
      rateLabel: moyen.rateDisplay,
    };
  }

  return {
    convertedAmountCents: Math.round(baseUnits * 100),
    convertedCurrency: moyen.currency,
    rateApplied: 1,
    rateLabel: moyen.rateDisplay,
  };
}

export function formaterMontantDeviseSimple(
  cents: number,
  currency: string,
  langue: CodeLangue = obtenirLangueActive()
): string {
  const dev = (currency || 'USD').trim().toUpperCase();
  const valeur = (Number(cents) || 0) / 100;
  try {
    const fmt = new Intl.NumberFormat(obtenirLocaleIntlPaiement(langue), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(valeur);
    return dev === 'USD' ? (langue === 'en' ? `$${fmt} USD` : `${fmt} $ USD`) : `${fmt} ${dev}`;
  } catch {
    return `${valeur.toFixed(2)} ${dev}`;
  }
}

export async function copierTextePressePapiers(texte: string): Promise<boolean> {
  if (!texte) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(texte);
      return true;
    }
  } catch {
    // Repli textarea ci-dessous
  }
  try {
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = texte;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function echapperHtml(valeur: string): string {
  return String(valeur ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function validerCheminLogo(url: string): string {
  const brut = String(url || '').trim();
  if (/^\/static\/images\/[a-z0-9._-]+\.(?:png|jpg|jpeg|webp|svg)$/i.test(brut)) {
    return brut;
  }
  return '';
}

export interface DonneesRecuPaiement {
  type: 'abonnement' | 'don';
  platformName: string;
  transactionReference: string;
  proofReference?: string;
  statusLabel: string;
  dateIso: string;
  payerName: string;
  companyName?: string;
  planLabel: string;
  baseAmountCents: number;
  baseCurrency: string;
  moyen: MoyenPaiementDefinition;
  convertedAmountCents: number;
  convertedCurrency: string;
  rateDisplay: string;
  note?: string;
}

export function genererHtmlRecuPaiement(
  donnees: DonneesRecuPaiement,
  langue: CodeLangue = obtenirLangueActive()
): string {
  const pd = obtenirDictionnaire(langue).paiementsEtDons;
  const rc = pd.recu;
  const moyenLoc = localiserMoyenPaiement(donnees.moyen, langue);
  const tLoc = (cle: string, vars?: Record<string, string | number>) =>
    traduire(cle, vars, undefined, langue);

  const origine =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://www.clairlivre.com';
  const logoRel = validerCheminLogo(moyenLoc.logoUrl);
  const logoAbs = logoRel ? `${origine}${logoRel}` : '';
  const titreDoc =
    donnees.type === 'don'
      ? tLoc('paiementsEtDons.recu.docTitreDon', { ref: donnees.transactionReference })
      : tLoc('paiementsEtDons.recu.docTitrePaiement', { ref: donnees.transactionReference });

  const dateFormatee = (() => {
    try {
      return new Intl.DateTimeFormat(obtenirLocaleIntlPaiement(langue), {
        dateStyle: 'long',
        timeStyle: 'short',
      }).format(new Date(donnees.dateIso));
    } catch {
      return donnees.dateIso;
    }
  })();

  const lignesCoord = moyenLoc.coordonnees
    .map(
      (c) =>
        `<tr><td style="padding:6px 0;color:#475569;font-size:13px;">${echapperHtml(c.label)}</td>` +
        `<td style="padding:6px 0;text-align:right;font-weight:600;color:#0f172a;font-size:13px;${
          c.mono ? "font-family:'Courier New',monospace;" : ''
        }">${echapperHtml(c.value)}</td></tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="${echapperHtml(langue)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${echapperHtml(titreDoc)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 24px; }
    .card { max-width: 680px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden; box-shadow: 0 6px 24px rgba(15,23,42,0.06); }
    .header { background: #0f172a; color: #ffffff; padding: 24px 28px; display: flex; justify-content: space-between; align-items: center; gap: 16px; }
    .brand { font-size: 20px; font-weight: 800; letter-spacing: -0.02em; }
    .badge { display: inline-block; padding: 5px 10px; border-radius: 6px; font-size: 12px; font-weight: 700; background: #059669; color: #ffffff; }
    .body { padding: 28px; }
    .method-box { display: flex; align-items: center; gap: 14px; padding: 14px 16px; border-radius: 10px; border: 1px solid #e2e8f0; background: ${echapperHtml(moyenLoc.brandBgHex)}; margin-bottom: 20px; }
    .method-logo { width: 48px; height: 48px; border-radius: 10px; object-fit: contain; background: #ffffff; border: 1px solid #e2e8f0; padding: 4px; }
    .method-fallback { width: 48px; height: 48px; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center; font-weight: 800; font-size: 13px; color: #ffffff; background: ${echapperHtml(moyenLoc.brandAccentHex)}; letter-spacing: 0.02em; flex-shrink: 0; }
    table { width: 100%; border-collapse: collapse; }
    .section-title { font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #64748b; font-weight: 700; margin: 20px 0 8px; }
    .total-box { margin-top: 18px; padding: 16px; border-radius: 10px; background: #f1f5f9; border: 1px solid #cbd5e1; }
    .footer { padding: 16px 28px; border-top: 1px solid #e2e8f0; font-size: 11px; color: #64748b; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
    @media print { body { background: #ffffff; padding: 0; } .card { box-shadow: none; border: 1px solid #cbd5e1; } .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div>
        <div class="brand">${echapperHtml(donnees.platformName)}</div>
        <div style="font-size:12px;color:#cbd5e1;margin-top:4px;">${echapperHtml(
          donnees.type === 'don' ? rc.sousTitreDon : rc.sousTitreAbonnement
        )}</div>
      </div>
      <div style="text-align:right;">
        <span class="badge">${echapperHtml(donnees.statusLabel)}</span>
        <div style="font-size:11px;color:#cbd5e1;margin-top:6px;font-family:'Courier New',monospace;">${echapperHtml(donnees.transactionReference)}</div>
      </div>
    </div>
    <div class="body">
      <div class="method-box">
        ${
          logoAbs
            ? `<img src="${echapperHtml(logoAbs)}" alt="${echapperHtml(moyenLoc.name)}" class="method-logo" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex';" /><span class="method-fallback" style="display:none;">${echapperHtml(moyenLoc.shortTag)}</span>`
            : `<span class="method-fallback">${echapperHtml(moyenLoc.shortTag)}</span>`
        }
        <div>
          <div style="font-size:15px;font-weight:700;color:#0f172a;">${echapperHtml(moyenLoc.name)}</div>
          <div style="font-size:12px;color:#334155;">${echapperHtml(moyenLoc.actionLabel)} · ${echapperHtml(pd.tauxApplique)} : <strong>${echapperHtml(moyenLoc.rateDisplay)}</strong></div>
        </div>
      </div>

      <div class="section-title">${echapperHtml(rc.detailsOperation)}</div>
      <table>
        <tr>
          <td style="padding:6px 0;color:#475569;font-size:13px;">${echapperHtml(tLoc('paiementsEtDons.recu.referencePlateforme', { platform: donnees.platformName }))}</td>
          <td style="padding:6px 0;text-align:right;font-weight:700;font-family:'Courier New',monospace;font-size:13px;">${echapperHtml(donnees.transactionReference)}</td>
        </tr>
        ${
          donnees.proofReference
            ? `<tr>
          <td style="padding:6px 0;color:#475569;font-size:13px;">${echapperHtml(rc.referencePreuve)}</td>
          <td style="padding:6px 0;text-align:right;font-weight:700;font-family:'Courier New',monospace;font-size:13px;">${echapperHtml(donnees.proofReference)}</td>
        </tr>`
            : ''
        }
        <tr>
          <td style="padding:6px 0;color:#475569;font-size:13px;">${echapperHtml(rc.date)}</td>
          <td style="padding:6px 0;text-align:right;font-size:13px;">${echapperHtml(dateFormatee)}</td>
        </tr>
        <tr>
          <td style="padding:6px 0;color:#475569;font-size:13px;">${echapperHtml(rc.emetteurPayeur)}</td>
          <td style="padding:6px 0;text-align:right;font-size:13px;font-weight:600;">${echapperHtml(donnees.payerName)}</td>
        </tr>
        ${
          donnees.companyName
            ? `<tr>
          <td style="padding:6px 0;color:#475569;font-size:13px;">${echapperHtml(rc.entreprise)}</td>
          <td style="padding:6px 0;text-align:right;font-size:13px;font-weight:600;">${echapperHtml(donnees.companyName)}</td>
        </tr>`
            : ''
        }
        <tr>
          <td style="padding:6px 0;color:#475569;font-size:13px;">${echapperHtml(rc.objet)}</td>
          <td style="padding:6px 0;text-align:right;font-size:13px;font-weight:600;">${echapperHtml(donnees.planLabel)}</td>
        </tr>
      </table>

      ${
        lignesCoord
          ? `<div class="section-title">${echapperHtml(rc.coordonneesBeneficiaireUtilisees)}</div>
      <table>
        ${lignesCoord}
      </table>`
          : ''
      }

      <div class="total-box">
        <table>
          <tr>
            <td style="padding:4px 0;color:#334155;font-size:13px;">${echapperHtml(tLoc('paiementsEtDons.recu.montantReference', { currency: donnees.baseCurrency }))}</td>
            <td style="padding:4px 0;text-align:right;font-family:'Courier New',monospace;font-weight:700;font-size:14px;">${echapperHtml(formaterMontantDeviseSimple(donnees.baseAmountCents, donnees.baseCurrency, langue))}</td>
          </tr>
          <tr>
            <td style="padding:4px 0;color:#334155;font-size:13px;">${echapperHtml(pd.tauxConversion)}</td>
            <td style="padding:4px 0;text-align:right;font-family:'Courier New',monospace;font-size:13px;">${echapperHtml(moyenLoc.rateDisplay)}</td>
          </tr>
          <tr>
            <td style="padding:8px 0 0;color:#0f172a;font-size:15px;font-weight:800;border-top:1px solid #cbd5e1;">${echapperHtml(rc.montantPayeATransferer)}</td>
            <td style="padding:8px 0 0;text-align:right;font-family:'Courier New',monospace;font-size:18px;font-weight:800;color:#047857;border-top:1px solid #cbd5e1;">${echapperHtml(formaterMontantDeviseSimple(donnees.convertedAmountCents, donnees.convertedCurrency, langue))}</td>
          </tr>
        </table>
      </div>

      ${
        donnees.note
          ? `<div style="margin-top:16px;padding:12px;border-radius:8px;background:#f8fafc;border:1px solid #e2e8f0;font-size:12px;color:#334155;"><strong>${echapperHtml(pd.note)} :</strong> ${echapperHtml(donnees.note)}</div>`
          : ''
      }

      <div class="no-print" style="margin-top:20px;text-align:right;">
        <button onclick="window.print()" style="background:#059669;color:#fff;border:none;padding:9px 16px;border-radius:8px;font-weight:600;font-size:13px;cursor:pointer;">${echapperHtml(pd.imprimerOuPdf)}</button>
      </div>
    </div>
    <div class="footer">
      <span>${echapperHtml(tLoc('paiementsEtDons.recu.piedAuto', { platform: donnees.platformName }))}</span>
      <span>${echapperHtml(tLoc('paiementsEtDons.recu.piedJustificatif', { ref: donnees.transactionReference }))}</span>
    </div>
  </div>
</body>
</html>`;
}

export function telechargerRecuPaiement(
  donnees: DonneesRecuPaiement,
  langue: CodeLangue = obtenirLangueActive()
): void {
  const rc = obtenirDictionnaire(langue).paiementsEtDons.recu;
  const pdf = genererPdfRecuPaiement(donnees, langue);
  const slugRef = donnees.transactionReference.replace(/[^A-Za-z0-9_-]/g, '_');
  const prefixe = donnees.type === 'don' ? rc.fichierPrefixeDon : rc.fichierPrefixeAbonnement;
  pdf.save(`${prefixe}-${slugRef}.pdf`);
}

function normaliserTextePdf(texte: unknown): string {
  if (texte === null || texte === undefined) return '';
  return String(texte)
    .replace(/[\u202F\u00A0\u2009\u2007]/g, ' ')
    .replace(/\u2212/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->');
}

function couleurHexEnRgb(hex: string): [number, number, number] {
  const match = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim());
  return match
    ? [Number.parseInt(match[1], 16), Number.parseInt(match[2], 16), Number.parseInt(match[3], 16)]
    : [15, 23, 42];
}

export function genererPdfRecuPaiement(
  donnees: DonneesRecuPaiement,
  langue: CodeLangue = obtenirLangueActive()
): jsPDF {
  const pd = obtenirDictionnaire(langue).paiementsEtDons;
  const rc = pd.recu;
  const moyenLoc = localiserMoyenPaiement(donnees.moyen, langue);
  const tLoc = (cle: string, vars?: Record<string, string | number>) =>
    traduire(cle, vars, undefined, langue);

  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const largeurPage = pdf.internal.pageSize.getWidth();
  const hauteurPage = pdf.internal.pageSize.getHeight();
  const marge = 16;
  const largeurContenu = largeurPage - marge * 2;
  const limiteBasse = hauteurPage - 22;
  let y = 56;

  const assurerEspace = (hauteur: number) => {
    if (y + hauteur > limiteBasse) {
      pdf.addPage();
      y = marge;
    }
  };

  const ajouterSection = (titre: string) => {
    assurerEspace(12);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10);
    pdf.setTextColor(15, 23, 42);
    pdf.text(normaliserTextePdf(titre), marge, y);
    y += 3;
    pdf.setDrawColor(203, 213, 225);
    pdf.line(marge, y, largeurPage - marge, y);
    y += 6;
  };

  const ajouterLigne = (libelle: string, valeur: string) => {
    const largeurLibelle = 62;
    const largeurValeur = largeurContenu - largeurLibelle - 4;
    const lignesLibelle = pdf.splitTextToSize(normaliserTextePdf(libelle), largeurLibelle);
    const lignesValeur = pdf.splitTextToSize(normaliserTextePdf(valeur), largeurValeur);
    const hauteurLigne = Math.max(lignesLibelle.length, lignesValeur.length) * 4.5;
    assurerEspace(hauteurLigne + 6);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.setTextColor(71, 85, 105);
    pdf.text(lignesLibelle, marge, y);
    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(15, 23, 42);
    pdf.text(lignesValeur, largeurPage - marge, y, { align: 'right' });
    y += hauteurLigne + 3;
    pdf.setDrawColor(241, 245, 249);
    pdf.line(marge, y, largeurPage - marge, y);
    y += 3;
  };

  const dateFormatee = (() => {
    try {
      return new Intl.DateTimeFormat(obtenirLocaleIntlPaiement(langue), {
        dateStyle: 'long',
        timeStyle: 'short',
      }).format(new Date(donnees.dateIso));
    } catch {
      return donnees.dateIso;
    }
  })();

  pdf.setFillColor(15, 23, 42);
  pdf.rect(0, 0, largeurPage, 46, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(18);
  pdf.setTextColor(255, 255, 255);
  pdf.text(normaliserTextePdf(donnees.platformName), marge, 18);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(203, 213, 225);
  pdf.text(
    normaliserTextePdf(donnees.type === 'don' ? rc.sousTitreDon : rc.sousTitreAbonnement),
    marge,
    26
  );
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(255, 255, 255);
  pdf.text(normaliserTextePdf(donnees.statusLabel), largeurPage - marge, 18, { align: 'right' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(203, 213, 225);
  pdf.text(
    normaliserTextePdf(donnees.transactionReference),
    largeurPage - marge,
    26,
    { align: 'right' }
  );

  const couleurFondMoyen = couleurHexEnRgb(moyenLoc.brandBgHex);
  const couleurAccent = couleurHexEnRgb(moyenLoc.brandAccentHex);
  pdf.setFillColor(...couleurFondMoyen);
  pdf.setDrawColor(...couleurAccent);
  pdf.roundedRect(marge, y, largeurContenu, 24, 2, 2, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13);
  pdf.setTextColor(...couleurAccent);
  pdf.text(normaliserTextePdf(moyenLoc.name), marge + 5, y + 9);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(51, 65, 85);
  pdf.text(
    normaliserTextePdf(`${moyenLoc.actionLabel} · ${pd.tauxApplique} : ${moyenLoc.rateDisplay}`),
    marge + 5,
    y + 16
  );
  y += 32;

  ajouterSection(rc.detailsOperation);
  ajouterLigne(
    tLoc('paiementsEtDons.recu.referencePlateforme', { platform: donnees.platformName }),
    donnees.transactionReference
  );
  if (donnees.proofReference) {
    ajouterLigne(rc.referencePreuve, donnees.proofReference);
  }
  ajouterLigne(rc.date, dateFormatee);
  ajouterLigne(rc.emetteurPayeur, donnees.payerName);
  if (donnees.companyName) ajouterLigne(rc.entreprise, donnees.companyName);
  ajouterLigne(rc.objet, donnees.planLabel);

  if (moyenLoc.coordonnees.length > 0) {
    ajouterSection(rc.coordonneesBeneficiaire);
    moyenLoc.coordonnees.forEach((champ) => ajouterLigne(champ.label, champ.value));
  }

  ajouterSection(rc.montantsSection);
  ajouterLigne(
    tLoc('paiementsEtDons.recu.montantReference', { currency: donnees.baseCurrency }),
    formaterMontantDeviseSimple(donnees.baseAmountCents, donnees.baseCurrency, langue)
  );
  ajouterLigne(pd.tauxConversion, moyenLoc.rateDisplay);
  assurerEspace(20);
  pdf.setFillColor(236, 253, 245);
  pdf.roundedRect(marge, y, largeurContenu, 16, 2, 2, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.setTextColor(6, 95, 70);
  pdf.text(normaliserTextePdf(rc.montantAPayerTransferer), marge + 4, y + 10);
  pdf.text(
    normaliserTextePdf(
      formaterMontantDeviseSimple(donnees.convertedAmountCents, donnees.convertedCurrency, langue)
    ),
    largeurPage - marge - 4,
    y + 10,
    { align: 'right' }
  );
  y += 22;

  if (donnees.note) {
    const lignesNote = pdf.splitTextToSize(normaliserTextePdf(donnees.note), largeurContenu - 8);
    const hauteurNote = lignesNote.length * 4.5 + 14;
    assurerEspace(hauteurNote);
    pdf.setFillColor(248, 250, 252);
    pdf.roundedRect(marge, y, largeurContenu, hauteurNote, 2, 2, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9);
    pdf.setTextColor(51, 65, 85);
    pdf.text(normaliserTextePdf(pd.note), marge + 4, y + 6);
    pdf.setFont('helvetica', 'normal');
    pdf.text(lignesNote, marge + 4, y + 12);
    y += hauteurNote + 4;
  }

  const nombrePages = pdf.getNumberOfPages();
  for (let page = 1; page <= nombrePages; page += 1) {
    pdf.setPage(page);
    pdf.setDrawColor(203, 213, 225);
    pdf.line(marge, hauteurPage - 16, largeurPage - marge, hauteurPage - 16);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(100, 116, 139);
    pdf.text(
      normaliserTextePdf(
        tLoc('paiementsEtDons.recu.piedAuto', { platform: donnees.platformName })
      ),
      marge,
      hauteurPage - 10
    );
    pdf.text(`${page} / ${nombrePages}`, largeurPage - marge, hauteurPage - 10, {
      align: 'right',
    });
  }

  pdf.setProperties({
    title: normaliserTextePdf(`${pd.recuCourt} - ${donnees.transactionReference}`),
    subject: normaliserTextePdf(donnees.planLabel),
    creator: donnees.platformName,
  });
  return pdf;
}
