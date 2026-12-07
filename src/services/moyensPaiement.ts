import { jsPDF } from 'jspdf';

// ============================================================================
// CATALOGUE OFFICIEL DES 7 MOYENS DE PAIEMENT, CONVERSION & REÇUS — CLAIRLIVRE
// Logos attendus dans backend_django/static/images/ (servis sous /static/images/)
// ============================================================================

export type CodeMoyenPaiement =
  | 'moncash'
  | 'natcash_agent'
  | 'sogebank_gds'
  | 'sogebank_usd'
  | 'unibank_usd'
  | 'unibank_gds'
  | 'zelle_usd';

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

export const MOYENS_PAIEMENT_OFFICIELS: MoyenPaiementDefinition[] = [
  {
    code: 'moncash',
    name: 'Moncash',
    shortTag: 'MC',
    actionLabel: 'Paiement',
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

export function trouverMoyenPaiement(code?: string | null): MoyenPaiementDefinition | undefined {
  if (!code) return undefined;
  const norm = String(code).trim().toLowerCase();
  return MOYENS_PAIEMENT_OFFICIELS.find(
    (m) => m.code === norm || m.name.toLowerCase() === norm
  );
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

export function formaterMontantDeviseSimple(cents: number, currency: string): string {
  const dev = (currency || 'USD').trim().toUpperCase();
  const valeur = (Number(cents) || 0) / 100;
  try {
    const fmt = new Intl.NumberFormat('fr-FR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(valeur);
    return dev === 'USD' ? `${fmt} $ USD` : `${fmt} ${dev}`;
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

export function genererHtmlRecuPaiement(donnees: DonneesRecuPaiement): string {
  const origine =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://clairlivre.pythonanywhere.com';
  const logoRel = validerCheminLogo(donnees.moyen.logoUrl);
  const logoAbs = logoRel ? `${origine}${logoRel}` : '';
  const titreDoc =
    donnees.type === 'don'
      ? `Reçu de don — ${donnees.transactionReference}`
      : `Reçu de paiement — ${donnees.transactionReference}`;

  const dateFormatee = (() => {
    try {
      return new Intl.DateTimeFormat('fr-FR', {
        dateStyle: 'long',
        timeStyle: 'short',
      }).format(new Date(donnees.dateIso));
    } catch {
      return donnees.dateIso;
    }
  })();

  const lignesCoord = donnees.moyen.coordonnees
    .map(
      (c) =>
        `<tr><td style="padding:6px 0;color:#475569;font-size:13px;">${echapperHtml(c.label)}</td>` +
        `<td style="padding:6px 0;text-align:right;font-weight:600;color:#0f172a;font-size:13px;${
          c.mono ? "font-family:'Courier New',monospace;" : ''
        }">${echapperHtml(c.value)}</td></tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="fr">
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
    .method-box { display: flex; align-items: center; gap: 14px; padding: 14px 16px; border-radius: 10px; border: 1px solid #e2e8f0; background: ${echapperHtml(donnees.moyen.brandBgHex)}; margin-bottom: 20px; }
    .method-logo { width: 48px; height: 48px; border-radius: 10px; object-fit: contain; background: #ffffff; border: 1px solid #e2e8f0; padding: 4px; }
    .method-fallback { width: 48px; height: 48px; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center; font-weight: 800; font-size: 13px; color: #ffffff; background: ${echapperHtml(donnees.moyen.brandAccentHex)}; letter-spacing: 0.02em; flex-shrink: 0; }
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
        <div style="font-size:12px;color:#cbd5e1;margin-top:4px;">${
          donnees.type === 'don' ? 'Reçu de contribution / don' : "Reçu de paiement d'abonnement"
        }</div>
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
            ? `<img src="${echapperHtml(logoAbs)}" alt="${echapperHtml(donnees.moyen.name)}" class="method-logo" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex';" /><span class="method-fallback" style="display:none;">${echapperHtml(donnees.moyen.shortTag)}</span>`
            : `<span class="method-fallback">${echapperHtml(donnees.moyen.shortTag)}</span>`
        }
        <div>
          <div style="font-size:15px;font-weight:700;color:#0f172a;">${echapperHtml(donnees.moyen.name)}</div>
          <div style="font-size:12px;color:#334155;">${echapperHtml(donnees.moyen.actionLabel)} · Taux appliqué : <strong>${echapperHtml(donnees.rateDisplay)}</strong></div>
        </div>
      </div>

      <div class="section-title">Détails de l'opération</div>
      <table>
        <tr>
          <td style="padding:6px 0;color:#475569;font-size:13px;">Référence ClairLivre</td>
          <td style="padding:6px 0;text-align:right;font-weight:700;font-family:'Courier New',monospace;font-size:13px;">${echapperHtml(donnees.transactionReference)}</td>
        </tr>
        ${
          donnees.proofReference
            ? `<tr>
          <td style="padding:6px 0;color:#475569;font-size:13px;">Référence de transfert / preuve</td>
          <td style="padding:6px 0;text-align:right;font-weight:700;font-family:'Courier New',monospace;font-size:13px;">${echapperHtml(donnees.proofReference)}</td>
        </tr>`
            : ''
        }
        <tr>
          <td style="padding:6px 0;color:#475569;font-size:13px;">Date</td>
          <td style="padding:6px 0;text-align:right;font-size:13px;">${echapperHtml(dateFormatee)}</td>
        </tr>
        <tr>
          <td style="padding:6px 0;color:#475569;font-size:13px;">Émetteur / Payeur</td>
          <td style="padding:6px 0;text-align:right;font-size:13px;font-weight:600;">${echapperHtml(donnees.payerName)}</td>
        </tr>
        ${
          donnees.companyName
            ? `<tr>
          <td style="padding:6px 0;color:#475569;font-size:13px;">Entreprise</td>
          <td style="padding:6px 0;text-align:right;font-size:13px;font-weight:600;">${echapperHtml(donnees.companyName)}</td>
        </tr>`
            : ''
        }
        <tr>
          <td style="padding:6px 0;color:#475569;font-size:13px;">Objet</td>
          <td style="padding:6px 0;text-align:right;font-size:13px;font-weight:600;">${echapperHtml(donnees.planLabel)}</td>
        </tr>
      </table>

      <div class="section-title">Coordonnées bénéficiaire utilisées</div>
      <table>
        ${lignesCoord}
      </table>

      <div class="total-box">
        <table>
          <tr>
            <td style="padding:4px 0;color:#334155;font-size:13px;">Montant de référence (${echapperHtml(donnees.baseCurrency)})</td>
            <td style="padding:4px 0;text-align:right;font-family:'Courier New',monospace;font-weight:700;font-size:14px;">${echapperHtml(formaterMontantDeviseSimple(donnees.baseAmountCents, donnees.baseCurrency))}</td>
          </tr>
          <tr>
            <td style="padding:4px 0;color:#334155;font-size:13px;">Taux de conversion</td>
            <td style="padding:4px 0;text-align:right;font-family:'Courier New',monospace;font-size:13px;">${echapperHtml(donnees.rateDisplay)}</td>
          </tr>
          <tr>
            <td style="padding:8px 0 0;color:#0f172a;font-size:15px;font-weight:800;border-top:1px solid #cbd5e1;">Montant payé / à transférer</td>
            <td style="padding:8px 0 0;text-align:right;font-family:'Courier New',monospace;font-size:18px;font-weight:800;color:#047857;border-top:1px solid #cbd5e1;">${echapperHtml(formaterMontantDeviseSimple(donnees.convertedAmountCents, donnees.convertedCurrency))}</td>
          </tr>
        </table>
      </div>

      ${
        donnees.note
          ? `<div style="margin-top:16px;padding:12px;border-radius:8px;background:#f8fafc;border:1px solid #e2e8f0;font-size:12px;color:#334155;"><strong>Note :</strong> ${echapperHtml(donnees.note)}</div>`
          : ''
      }

      <div class="no-print" style="margin-top:20px;text-align:right;">
        <button onclick="window.print()" style="background:#059669;color:#fff;border:none;padding:9px 16px;border-radius:8px;font-weight:600;font-size:13px;cursor:pointer;">Imprimer / Enregistrer en PDF</button>
      </div>
    </div>
    <div class="footer">
      <span>${echapperHtml(donnees.platformName)} · Reçu généré automatiquement</span>
      <span>Conservez ce document comme justificatif (${echapperHtml(donnees.transactionReference)})</span>
    </div>
  </div>
</body>
</html>`;
}

export function telechargerRecuPaiement(donnees: DonneesRecuPaiement): void {
  const pdf = genererPdfRecuPaiement(donnees);
  const slugRef = donnees.transactionReference.replace(/[^A-Za-z0-9_-]/g, '_');
  pdf.save(`recu-${donnees.type}-${slugRef}.pdf`);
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

export function genererPdfRecuPaiement(donnees: DonneesRecuPaiement): jsPDF {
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
      return new Intl.DateTimeFormat('fr-FR', {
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
    donnees.type === 'don' ? 'Reçu de contribution / don' : "Reçu de paiement d'abonnement",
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

  const couleurFondMoyen = couleurHexEnRgb(donnees.moyen.brandBgHex);
  const couleurAccent = couleurHexEnRgb(donnees.moyen.brandAccentHex);
  pdf.setFillColor(...couleurFondMoyen);
  pdf.setDrawColor(...couleurAccent);
  pdf.roundedRect(marge, y, largeurContenu, 24, 2, 2, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13);
  pdf.setTextColor(...couleurAccent);
  pdf.text(normaliserTextePdf(donnees.moyen.name), marge + 5, y + 9);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(51, 65, 85);
  pdf.text(
    normaliserTextePdf(`${donnees.moyen.actionLabel} · Taux appliqué : ${donnees.rateDisplay}`),
    marge + 5,
    y + 16
  );
  y += 32;

  ajouterSection("Détails de l'opération");
  ajouterLigne('Référence ClairLivre', donnees.transactionReference);
  if (donnees.proofReference) {
    ajouterLigne('Référence de transfert / preuve', donnees.proofReference);
  }
  ajouterLigne('Date', dateFormatee);
  ajouterLigne('Émetteur / Payeur', donnees.payerName);
  if (donnees.companyName) ajouterLigne('Entreprise', donnees.companyName);
  ajouterLigne('Objet', donnees.planLabel);

  ajouterSection('Coordonnées du bénéficiaire');
  donnees.moyen.coordonnees.forEach((champ) => ajouterLigne(champ.label, champ.value));

  ajouterSection('Montants');
  ajouterLigne(
    `Montant de référence (${donnees.baseCurrency})`,
    formaterMontantDeviseSimple(donnees.baseAmountCents, donnees.baseCurrency)
  );
  ajouterLigne('Taux de conversion', donnees.rateDisplay);
  assurerEspace(20);
  pdf.setFillColor(236, 253, 245);
  pdf.roundedRect(marge, y, largeurContenu, 16, 2, 2, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.setTextColor(6, 95, 70);
  pdf.text('Montant à payer / transférer', marge + 4, y + 10);
  pdf.text(
    formaterMontantDeviseSimple(donnees.convertedAmountCents, donnees.convertedCurrency),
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
    pdf.text('Note', marge + 4, y + 6);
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
      normaliserTextePdf(`${donnees.platformName} · Reçu généré automatiquement`),
      marge,
      hauteurPage - 10
    );
    pdf.text(`${page} / ${nombrePages}`, largeurPage - marge, hauteurPage - 10, {
      align: 'right',
    });
  }

  pdf.setProperties({
    title: `Recu - ${donnees.transactionReference}`,
    subject: normaliserTextePdf(donnees.planLabel),
    creator: donnees.platformName,
  });
  return pdf;
}
