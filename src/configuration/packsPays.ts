// ============================================================================
// REGISTRE DES PACKS PAYS (COMPTABILITÉ, FISCALITÉ, PAIE & RÉGIONALISATION)
// Permet à ClairLivre d'opérer dans n'importe quel pays tout en conservant Haïti
// comme profil complet de configuration parmi d'autres.
// ============================================================================

import type { TauxChange, TauxTaxe } from '../types/comptabilite';
import { REGLES_FISCALES_HT } from './regles_fiscales_ht';

export type CodeLangue = 'fr' | 'en' | 'ht' | 'es';
export type FormatDatePreference = 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD';

export type CodePackPays =
  | 'HT_PCGH'
  | 'FR_PCG'
  | 'OHADA_SYSCOHADA'
  | 'US_GAAP'
  | 'CA_ASPE'
  | 'DO_NIIF'
  | 'INTL_IFRS';

export interface TrancheImpotRevenu {
  minAnnual: number;
  maxAnnual: number | null;
  ratePercent: number;
}

export interface ReglePaiePack {
  employeeSocialLabel: string;
  employeeSocialRatePercent: number;
  employeeSocialCeilingCents: number | null;
  employerPensionLabel: string;
  employerPensionRatePercent: number;
  employerHealthAccidentLabel: string;
  employerHealthAccidentRatePercent: number;
  incomeTaxLabel: string;
  annualAllowanceCents: number;
  incomeTaxBrackets: TrancheImpotRevenu[];
  taxAuthorityNote: string;
}

export interface PackTaxeDefaut {
  id: string;
  code: string;
  name: string;
  ratePercent: number;
  scope: TauxTaxe['scope'];
  category: TauxTaxe['category'];
  isCompound: boolean;
  isWithholding: boolean;
  collectedAccountId: string;
  deductibleAccountId: string;
}

export interface PackPaysConfig {
  code: CodePackPays;
  label: string;
  countryCode: string;
  countryName: string;
  defaultCity: string;
  defaultLocale: string;
  defaultLanguage: CodeLangue;
  defaultTimezone: string;
  dateFormat: FormatDatePreference;
  primaryCurrency: string;
  secondaryCurrencies: string[];
  fiscalYearStartMonth: number;
  accountingStandard: string;
  taxIdLabel: string;
  taxIdPlaceholder: string;
  indirectTaxName: string;
  taxAuthorityName: string;
  defaultBankName: string;
  utilityExpenseLabel: string;
  mobileMoneyLabel: string;
  defaultTaxRates: PackTaxeDefaut[];
  payrollRules: ReglePaiePack;
  defaultRatesRelative: Record<string, number>;
}

const PACKS_PAYS: Record<CodePackPays, PackPaysConfig> = {
  HT_PCGH: {
    code: 'HT_PCGH',
    label: 'Haïti — PCGH (TCA, ONA/OFATMA, IRI)',
    countryCode: 'HT',
    countryName: 'Haïti',
    defaultCity: 'Port-au-Prince',
    defaultLocale: 'fr-HT',
    defaultLanguage: 'fr',
    defaultTimezone: 'America/Port-au-Prince',
    dateFormat: 'DD/MM/YYYY',
    primaryCurrency: 'HTG',
    secondaryCurrencies: ['USD', 'EUR', 'CAD'],
    fiscalYearStartMonth: 10,
    accountingStandard: 'PCGH',
    taxIdLabel: 'NIF',
    taxIdPlaceholder: '000-000-000-0',
    indirectTaxName: 'TCA',
    taxAuthorityName: 'DGI',
    defaultBankName: 'Banque nationale / commerciale',
    utilityExpenseLabel: 'Électricité, eau & énergie (EDH / Groupe)',
    mobileMoneyLabel: 'Mobile Money (MonCash / NatCash)',
    defaultTaxRates: [
      {
        id: 'tax_tca10',
        code: 'TCA10',
        name: 'TCA 10 % (Standard)',
        ratePercent: REGLES_FISCALES_HT.tca.tauxStandardPourcent.valeur,
        scope: 'les_deux',
        category: 'tca',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
      {
        id: 'tax_ret2',
        code: 'RET2',
        name: 'Retenue à la source 2 % (DGI)',
        ratePercent: REGLES_FISCALES_HT.retenuesSource.prestatairesLocauxPourcent.valeur,
        scope: 'les_deux',
        category: 'retenue_source',
        isCompound: false,
        isWithholding: true,
        collectedAccountId: 'acc_2420',
        deductibleAccountId: 'acc_1420',
      },
      {
        id: 'tax_ret10',
        code: 'RET10',
        name: 'Retenue prestataire non-résident 10 %',
        ratePercent: REGLES_FISCALES_HT.retenuesSource.prestatairesNonResidentsPourcent.valeur,
        scope: 'achats',
        category: 'retenue_source',
        isCompound: false,
        isWithholding: true,
        collectedAccountId: 'acc_2420',
        deductibleAccountId: 'acc_1420',
      },
      {
        id: 'tax_acomp1',
        code: 'ACOMP1',
        name: 'Acompte provisionnel 1 %',
        ratePercent: REGLES_FISCALES_HT.retenuesSource.acompteProvisionnelSurImportationOuVentePourcent.valeur,
        scope: 'achats',
        category: 'acompte',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2420',
        deductibleAccountId: 'acc_1420',
      },
      {
        id: 'tax_exo',
        code: 'EXO',
        name: 'Exonéré (0 %)',
        ratePercent: 0,
        scope: 'les_deux',
        category: 'exonere',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
    ],
    payrollRules: {
      employeeSocialLabel: 'Cotisation retraite ONA Salarié (6 %)',
      employeeSocialRatePercent: REGLES_FISCALES_HT.paie.onaSalariePourcent.valeur,
      employeeSocialCeilingCents: REGLES_FISCALES_HT.paie.plafondCotisationOnaCents.valeur,
      employerPensionLabel: 'Cotisation patronale ONA (6 %)',
      employerPensionRatePercent: REGLES_FISCALES_HT.paie.onaPatronalPourcent.valeur,
      employerHealthAccidentLabel: 'Cotisation patronale OFATMA (2 %)',
      employerHealthAccidentRatePercent: REGLES_FISCALES_HT.paie.ofatmaPatronalIndicatifPourcent.valeur,
      incomeTaxLabel: 'Impôt sur le revenu (IRI)',
      annualAllowanceCents: REGLES_FISCALES_HT.paie.abattementForfaitaireAnnuelCents.valeur,
      incomeTaxBrackets: REGLES_FISCALES_HT.paie.baremeIriAnnuel.tranches.map((t) => ({
        minAnnual: t.minHtg,
        maxAnnual: t.maxHtg,
        ratePercent: t.tauxPourcent,
      })),
      taxAuthorityNote: REGLES_FISCALES_HT.avertissement,
    },
    defaultRatesRelative: { HTG: 1, USD: 131.5, EUR: 141.2, CAD: 94.8 },
  },

  FR_PCG: {
    code: 'FR_PCG',
    label: 'France — PCG (TVA, cotisations sociales, PAS)',
    countryCode: 'FR',
    countryName: 'France',
    defaultCity: 'Paris',
    defaultLocale: 'fr-FR',
    defaultLanguage: 'fr',
    defaultTimezone: 'Europe/Paris',
    dateFormat: 'DD/MM/YYYY',
    primaryCurrency: 'EUR',
    secondaryCurrencies: ['USD', 'GBP', 'CHF'],
    fiscalYearStartMonth: 1,
    accountingStandard: 'PCG',
    taxIdLabel: 'SIRET / N° TVA',
    taxIdPlaceholder: '123 456 789 00012',
    indirectTaxName: 'TVA',
    taxAuthorityName: 'DGFiP',
    defaultBankName: 'Banque commerciale EUR',
    utilityExpenseLabel: 'Électricité, eau & énergie',
    mobileMoneyLabel: 'Paiement instantané / Portefeuille',
    defaultTaxRates: [
      {
        id: 'tax_tca10',
        code: 'TVA20',
        name: 'TVA 20 % (Taux normal)',
        ratePercent: 20,
        scope: 'les_deux',
        category: 'tva',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
      {
        id: 'tax_tva10',
        code: 'TVA10',
        name: 'TVA 10 % (Taux intermédiaire)',
        ratePercent: 10,
        scope: 'les_deux',
        category: 'tva',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
      {
        id: 'tax_tva55',
        code: 'TVA55',
        name: 'TVA 5,5 % (Taux réduit)',
        ratePercent: 5.5,
        scope: 'les_deux',
        category: 'tva',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
      {
        id: 'tax_exo',
        code: 'EXO',
        name: 'Exonéré de TVA (0 %)',
        ratePercent: 0,
        scope: 'les_deux',
        category: 'exonere',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
    ],
    payrollRules: {
      employeeSocialLabel: 'Cotisations salariales (URSSAF / Retraite)',
      employeeSocialRatePercent: 21,
      employeeSocialCeilingCents: null,
      employerPensionLabel: 'Cotisations patronales retraite & sécu',
      employerPensionRatePercent: 28,
      employerHealthAccidentLabel: 'AT/MP & prévoyance employeur',
      employerHealthAccidentRatePercent: 4,
      incomeTaxLabel: 'Prélèvement à la source (PAS)',
      annualAllowanceCents: 0,
      incomeTaxBrackets: [
        { minAnnual: 0, maxAnnual: 11_294, ratePercent: 0 },
        { minAnnual: 11_294, maxAnnual: 28_797, ratePercent: 11 },
        { minAnnual: 28_797, maxAnnual: 82_341, ratePercent: 30 },
        { minAnnual: 82_341, maxAnnual: null, ratePercent: 41 },
      ],
      taxAuthorityNote: 'Barème indicatif France — à valider avec votre expert-comptable.',
    },
    defaultRatesRelative: { EUR: 1, USD: 0.93, GBP: 1.18, CHF: 1.05, CAD: 0.67 },
  },

  OHADA_SYSCOHADA: {
    code: 'OHADA_SYSCOHADA',
    label: 'Zone OHADA — SYSCOHADA (TVA 18 %, CNSS/IPRES)',
    countryCode: 'SN',
    countryName: 'Sénégal',
    defaultCity: 'Dakar',
    defaultLocale: 'fr-FR',
    defaultLanguage: 'fr',
    defaultTimezone: 'Africa/Dakar',
    dateFormat: 'DD/MM/YYYY',
    primaryCurrency: 'XOF',
    secondaryCurrencies: ['EUR', 'USD', 'XAF'],
    fiscalYearStartMonth: 1,
    accountingStandard: 'SYSCOHADA',
    taxIdLabel: 'NINEA / IFU',
    taxIdPlaceholder: '004589210-2G3',
    indirectTaxName: 'TVA',
    taxAuthorityName: 'DGID / Impôts',
    defaultBankName: 'Banque UEMOA / CEMAC',
    utilityExpenseLabel: 'Électricité, eau & énergie',
    mobileMoneyLabel: 'Mobile Money (Wave / Orange Money / MTN)',
    defaultTaxRates: [
      {
        id: 'tax_tca10',
        code: 'TVA18',
        name: 'TVA 18 % (Standard SYSCOHADA)',
        ratePercent: 18,
        scope: 'les_deux',
        category: 'tva',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
      {
        id: 'tax_ret5',
        code: 'BRS5',
        name: 'Retenue prestataire BRS 5 %',
        ratePercent: 5,
        scope: 'achats',
        category: 'retenue_source',
        isCompound: false,
        isWithholding: true,
        collectedAccountId: 'acc_2420',
        deductibleAccountId: 'acc_1420',
      },
      {
        id: 'tax_exo',
        code: 'EXO',
        name: 'Exonéré de TVA (0 %)',
        ratePercent: 0,
        scope: 'les_deux',
        category: 'exonere',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
    ],
    payrollRules: {
      employeeSocialLabel: 'Retenue retraite salariale (CNSS / IPRES)',
      employeeSocialRatePercent: 5.6,
      employeeSocialCeilingCents: null,
      employerPensionLabel: 'Cotisation patronale CNSS / IPRES',
      employerPensionRatePercent: 8.4,
      employerHealthAccidentLabel: 'Prestations familiales & AT/MP',
      employerHealthAccidentRatePercent: 7,
      incomeTaxLabel: 'Impôt sur le revenu salarial (ITS / IR)',
      annualAllowanceCents: 0,
      incomeTaxBrackets: [
        { minAnnual: 0, maxAnnual: 630_000, ratePercent: 0 },
        { minAnnual: 630_000, maxAnnual: 1_500_000, ratePercent: 20 },
        { minAnnual: 1_500_000, maxAnnual: 4_000_000, ratePercent: 30 },
        { minAnnual: 4_000_000, maxAnnual: null, ratePercent: 35 },
      ],
      taxAuthorityNote: 'Barème indicatif zone OHADA — à valider selon le pays membre.',
    },
    defaultRatesRelative: { XOF: 1, EUR: 655.957, USD: 610, XAF: 1 },
  },

  US_GAAP: {
    code: 'US_GAAP',
    label: 'United States — US GAAP (Sales Tax, FICA)',
    countryCode: 'US',
    countryName: 'United States',
    defaultCity: 'New York',
    defaultLocale: 'en-US',
    defaultLanguage: 'en',
    defaultTimezone: 'America/New_York',
    dateFormat: 'MM/DD/YYYY',
    primaryCurrency: 'USD',
    secondaryCurrencies: ['EUR', 'CAD', 'GBP'],
    fiscalYearStartMonth: 1,
    accountingStandard: 'US_GAAP',
    taxIdLabel: 'EIN / Tax ID',
    taxIdPlaceholder: '12-3456789',
    indirectTaxName: 'Sales Tax',
    taxAuthorityName: 'IRS / State Tax',
    defaultBankName: 'Business Checking Account',
    utilityExpenseLabel: 'Utilities (Power, Water & Gas)',
    mobileMoneyLabel: 'Digital Wallet / ACH Transfer',
    defaultTaxRates: [
      {
        id: 'tax_tca10',
        code: 'STAX',
        name: 'Sales Tax (Standard State/Local)',
        ratePercent: 8.25,
        scope: 'ventes',
        category: 'taxe_vente',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
      {
        id: 'tax_exo',
        code: 'EXEMPT',
        name: 'Tax Exempt / Resale (0 %)',
        ratePercent: 0,
        scope: 'les_deux',
        category: 'exonere',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
    ],
    payrollRules: {
      employeeSocialLabel: 'Employee FICA (Social Security & Medicare)',
      employeeSocialRatePercent: 7.65,
      employeeSocialCeilingCents: null,
      employerPensionLabel: 'Employer FICA Match',
      employerPensionRatePercent: 7.65,
      employerHealthAccidentLabel: 'FUTA / SUTA & Workers Comp',
      employerHealthAccidentRatePercent: 2.0,
      incomeTaxLabel: 'Federal & State Withholding',
      annualAllowanceCents: 0,
      incomeTaxBrackets: [
        { minAnnual: 0, maxAnnual: 11_600, ratePercent: 10 },
        { minAnnual: 11_600, maxAnnual: 47_150, ratePercent: 12 },
        { minAnnual: 47_150, maxAnnual: 100_525, ratePercent: 22 },
        { minAnnual: 100_525, maxAnnual: null, ratePercent: 24 },
      ],
      taxAuthorityNote: 'Indicative US payroll brackets — validate with your CPA.',
    },
    defaultRatesRelative: { USD: 1, EUR: 1.08, CAD: 0.72, GBP: 1.27, HTG: 0.0076 },
  },

  CA_ASPE: {
    code: 'CA_ASPE',
    label: 'Canada — NCECF / ASPE (TPS / TVQ, RRQ / CPP)',
    countryCode: 'CA',
    countryName: 'Canada',
    defaultCity: 'Montréal',
    defaultLocale: 'fr-CA',
    defaultLanguage: 'fr',
    defaultTimezone: 'America/Toronto',
    dateFormat: 'YYYY-MM-DD',
    primaryCurrency: 'CAD',
    secondaryCurrencies: ['USD', 'EUR'],
    fiscalYearStartMonth: 1,
    accountingStandard: 'CA_ASPE',
    taxIdLabel: 'NE / NEQ',
    taxIdPlaceholder: '123456789 RT0001',
    indirectTaxName: 'TPS / TVQ',
    taxAuthorityName: 'ARC / Revenu Québec',
    defaultBankName: 'Compte chèques entreprise CAD',
    utilityExpenseLabel: 'Électricité, chauffage & eau',
    mobileMoneyLabel: 'Virement Interac / Portefeuille',
    defaultTaxRates: [
      {
        id: 'tax_tca10',
        code: 'TPS5',
        name: 'TPS Fédérale (5 %)',
        ratePercent: 5,
        scope: 'les_deux',
        category: 'tva',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
      {
        id: 'tax_tvq',
        code: 'TVQ9975',
        name: 'TVQ Québec (9,975 %)',
        ratePercent: 9.975,
        scope: 'les_deux',
        category: 'tva',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
      {
        id: 'tax_exo',
        code: 'EXO',
        name: 'Détaxé / Exonéré (0 %)',
        ratePercent: 0,
        scope: 'les_deux',
        category: 'exonere',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
    ],
    payrollRules: {
      employeeSocialLabel: 'Cotisations RRQ / CPP & AE salarié',
      employeeSocialRatePercent: 7.5,
      employeeSocialCeilingCents: null,
      employerPensionLabel: 'Cotisations employeur RRQ / CPP',
      employerPensionRatePercent: 6.4,
      employerHealthAccidentLabel: 'AE / FSS / CNESST employeur',
      employerHealthAccidentRatePercent: 3.5,
      incomeTaxLabel: 'Impôt retenu (Fédéral / Provincial)',
      annualAllowanceCents: 0,
      incomeTaxBrackets: [
        { minAnnual: 0, maxAnnual: 15_705, ratePercent: 0 },
        { minAnnual: 15_705, maxAnnual: 55_867, ratePercent: 15 },
        { minAnnual: 55_867, maxAnnual: 111_733, ratePercent: 20.5 },
        { minAnnual: 111_733, maxAnnual: null, ratePercent: 26 },
      ],
      taxAuthorityNote: 'Taux indicatifs Canada — à valider selon votre province.',
    },
    defaultRatesRelative: { CAD: 1, USD: 1.38, EUR: 1.49 },
  },

  DO_NIIF: {
    code: 'DO_NIIF',
    label: 'República Dominicana — NIIF (ITBIS 18 %, TSS)',
    countryCode: 'DO',
    countryName: 'República Dominicana',
    defaultCity: 'Santo Domingo',
    defaultLocale: 'es-DO',
    defaultLanguage: 'es',
    defaultTimezone: 'America/Santo_Domingo',
    dateFormat: 'DD/MM/YYYY',
    primaryCurrency: 'DOP',
    secondaryCurrencies: ['USD', 'EUR'],
    fiscalYearStartMonth: 1,
    accountingStandard: 'NIIF',
    taxIdLabel: 'RNC',
    taxIdPlaceholder: '1-01-12345-6',
    indirectTaxName: 'ITBIS',
    taxAuthorityName: 'DGII',
    defaultBankName: 'Cuenta corriente comercial DOP',
    utilityExpenseLabel: 'Electricidad, agua y energía',
    mobileMoneyLabel: 'Billetera móvil / Pago instantáneo',
    defaultTaxRates: [
      {
        id: 'tax_tca10',
        code: 'ITBIS18',
        name: 'ITBIS 18 % (Estándar)',
        ratePercent: 18,
        scope: 'les_deux',
        category: 'tva',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
      {
        id: 'tax_ret2',
        code: 'RET2',
        name: 'Retención ISR 2 %',
        ratePercent: 2,
        scope: 'achats',
        category: 'retenue_source',
        isCompound: false,
        isWithholding: true,
        collectedAccountId: 'acc_2420',
        deductibleAccountId: 'acc_1420',
      },
      {
        id: 'tax_exo',
        code: 'EXO',
        name: 'Exento de ITBIS (0 %)',
        ratePercent: 0,
        scope: 'les_deux',
        category: 'exonere',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
    ],
    payrollRules: {
      employeeSocialLabel: 'Seguridad Social TSS (AFP + SFS empleado)',
      employeeSocialRatePercent: 5.91,
      employeeSocialCeilingCents: null,
      employerPensionLabel: 'Aporte patronal AFP + SFS',
      employerPensionRatePercent: 14.19,
      employerHealthAccidentLabel: 'Riesgos Laborales (ARL) / INFOTEP',
      employerHealthAccidentRatePercent: 2.2,
      incomeTaxLabel: 'Impuesto Sobre la Renta (ISR)',
      annualAllowanceCents: 0,
      incomeTaxBrackets: [
        { minAnnual: 0, maxAnnual: 416_220, ratePercent: 0 },
        { minAnnual: 416_220, maxAnnual: 624_329, ratePercent: 15 },
        { minAnnual: 624_329, maxAnnual: 867_123, ratePercent: 20 },
        { minAnnual: 867_123, maxAnnual: null, ratePercent: 25 },
      ],
      taxAuthorityNote: 'Tasas indicativas RD — validar con su contador.',
    },
    defaultRatesRelative: { DOP: 1, USD: 60.2, EUR: 64.8 },
  },

  INTL_IFRS: {
    code: 'INTL_IFRS',
    label: 'International — IFRS PME (TVA/VAT paramétrable)',
    countryCode: 'GB',
    countryName: 'International',
    defaultCity: '',
    defaultLocale: 'en-GB',
    defaultLanguage: 'en',
    defaultTimezone: 'UTC',
    dateFormat: 'YYYY-MM-DD',
    primaryCurrency: 'USD',
    secondaryCurrencies: ['EUR', 'GBP'],
    fiscalYearStartMonth: 1,
    accountingStandard: 'IFRS_SME',
    taxIdLabel: 'Tax ID / VAT',
    taxIdPlaceholder: 'TAX-000000',
    indirectTaxName: 'VAT / Tax',
    taxAuthorityName: 'Tax Authority',
    defaultBankName: 'Main Operating Bank Account',
    utilityExpenseLabel: 'Utilities & Energy',
    mobileMoneyLabel: 'Mobile Money / Digital Wallet',
    defaultTaxRates: [
      {
        id: 'tax_tca10',
        code: 'VAT15',
        name: 'Standard VAT / Tax (15 %)',
        ratePercent: 15,
        scope: 'les_deux',
        category: 'tva',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
      {
        id: 'tax_exo',
        code: 'EXO',
        name: 'Tax Exempt (0 %)',
        ratePercent: 0,
        scope: 'les_deux',
        category: 'exonere',
        isCompound: false,
        isWithholding: false,
        collectedAccountId: 'acc_2410',
        deductibleAccountId: 'acc_1410',
      },
    ],
    payrollRules: {
      employeeSocialLabel: 'Employee Social Security',
      employeeSocialRatePercent: 5,
      employeeSocialCeilingCents: null,
      employerPensionLabel: 'Employer Pension / Social Contribution',
      employerPensionRatePercent: 8,
      employerHealthAccidentLabel: 'Employer Health & Insurance',
      employerHealthAccidentRatePercent: 2,
      incomeTaxLabel: 'Income Tax Withheld',
      annualAllowanceCents: 0,
      incomeTaxBrackets: [
        { minAnnual: 0, maxAnnual: 12_000, ratePercent: 0 },
        { minAnnual: 12_000, maxAnnual: 50_000, ratePercent: 15 },
        { minAnnual: 50_000, maxAnnual: null, ratePercent: 25 },
      ],
      taxAuthorityNote: 'Generic IFRS template — configure rates with your accountant.',
    },
    defaultRatesRelative: { USD: 1, EUR: 1.08, GBP: 1.27, CAD: 0.72 },
  },
};

const PAYS_VERS_PACK: Record<string, CodePackPays> = {
  HT: 'HT_PCGH',
  FR: 'FR_PCG',
  BE: 'FR_PCG',
  LU: 'FR_PCG',
  GP: 'FR_PCG',
  MQ: 'FR_PCG',
  GF: 'FR_PCG',
  RE: 'FR_PCG',
  SN: 'OHADA_SYSCOHADA',
  CI: 'OHADA_SYSCOHADA',
  CM: 'OHADA_SYSCOHADA',
  BJ: 'OHADA_SYSCOHADA',
  TG: 'OHADA_SYSCOHADA',
  ML: 'OHADA_SYSCOHADA',
  BF: 'OHADA_SYSCOHADA',
  NE: 'OHADA_SYSCOHADA',
  GA: 'OHADA_SYSCOHADA',
  CG: 'OHADA_SYSCOHADA',
  CD: 'OHADA_SYSCOHADA',
  US: 'US_GAAP',
  CA: 'CA_ASPE',
  DO: 'DO_NIIF',
};

export const DEVISES_PAR_DEFAUT_PAR_PAYS: Record<string, string> = {
  HT: 'HTG',
  US: 'USD',
  CA: 'CAD',
  DO: 'DOP',
  FR: 'EUR',
  BE: 'EUR',
  DE: 'EUR',
  ES: 'EUR',
  IT: 'EUR',
  PT: 'EUR',
  NL: 'EUR',
  LU: 'EUR',
  GP: 'EUR',
  MQ: 'EUR',
  GF: 'EUR',
  GB: 'GBP',
  CH: 'CHF',
  BR: 'BRL',
  MX: 'MXN',
  CL: 'CLP',
  CO: 'COP',
  MA: 'MAD',
  TN: 'TND',
  DZ: 'DZD',
  NG: 'NGN',
  GH: 'GHS',
  KE: 'KES',
  JP: 'JPY',
  SN: 'XOF',
  CI: 'XOF',
  BJ: 'XOF',
  TG: 'XOF',
  ML: 'XOF',
  BF: 'XOF',
  NE: 'XOF',
  CM: 'XAF',
  GA: 'XAF',
  CG: 'XAF',
};

export const FUSEAUX_PAR_DEFAUT_PAR_PAYS: Record<string, string> = {
  HT: 'America/Port-au-Prince',
  US: 'America/New_York',
  CA: 'America/Toronto',
  DO: 'America/Santo_Domingo',
  FR: 'Europe/Paris',
  BE: 'Europe/Brussels',
  CH: 'Europe/Zurich',
  DE: 'Europe/Berlin',
  ES: 'Europe/Madrid',
  GB: 'Europe/London',
  BR: 'America/Sao_Paulo',
  MX: 'America/Mexico_City',
  CL: 'America/Santiago',
  CO: 'America/Bogota',
  GP: 'America/Guadeloupe',
  MQ: 'America/Martinique',
  GF: 'America/Cayenne',
  SN: 'Africa/Dakar',
  CI: 'Africa/Abidjan',
  CM: 'Africa/Douala',
  MA: 'Africa/Casablanca',
  TN: 'Africa/Tunis',
  DZ: 'Africa/Algiers',
  NG: 'Africa/Lagos',
  GH: 'Africa/Accra',
  KE: 'Africa/Nairobi',
  JP: 'Asia/Tokyo',
};

export function listerPacksPays(): PackPaysConfig[] {
  return Object.values(PACKS_PAYS);
}

export function obtenirPackPays(code?: string, fallbackCountry?: string): PackPaysConfig {
  const norm = (code || '').trim().toUpperCase();
  if (norm && norm in PACKS_PAYS) {
    return PACKS_PAYS[norm as CodePackPays];
  }
  if (norm && norm in PAYS_VERS_PACK) {
    return PACKS_PAYS[PAYS_VERS_PACK[norm]];
  }
  if (fallbackCountry) {
    return resoudrePackPaysPourPays(fallbackCountry);
  }
  return PACKS_PAYS.INTL_IFRS;
}

export function resoudrePackPaysPourPays(countryCodeOrName?: string): PackPaysConfig {
  const brut = (countryCodeOrName || '').trim();
  const upper = brut.toUpperCase();
  if (upper in PACKS_PAYS) return PACKS_PAYS[upper as CodePackPays];
  if (upper in PAYS_VERS_PACK) return PACKS_PAYS[PAYS_VERS_PACK[upper]];
  const lower = brut.toLowerCase();
  if (lower.includes('haïti') || lower.includes('haiti')) return PACKS_PAYS.HT_PCGH;
  if (lower.includes('france')) return PACKS_PAYS.FR_PCG;
  if (lower.includes('canada') || lower.includes('québec') || lower.includes('quebec')) return PACKS_PAYS.CA_ASPE;
  if (lower.includes('états-unis') || lower.includes('united states') || lower === 'usa') return PACKS_PAYS.US_GAAP;
  if (lower.includes('dominic')) return PACKS_PAYS.DO_NIIF;
  if (lower.includes('sénégal') || lower.includes('senegal') || lower.includes('ivoire') || lower.includes('cameroun')) {
    return PACKS_PAYS.OHADA_SYSCOHADA;
  }
  return PACKS_PAYS.INTL_IFRS;
}

export function construireTauxChangeParDefaut(
  primaryCurrency: string,
  packCode?: string
): TauxChange[] {
  const base = (primaryCurrency || 'USD').trim().toUpperCase();
  const pack = obtenirPackPays(packCode);
  const aujourdhui = new Date().toISOString().slice(0, 10);

  // Taux approximatifs par rapport au USD pour calculer tout pivot de façon cohérente
  const usdParUnite: Record<string, number> = {
    USD: 1,
    EUR: 1.08,
    CAD: 0.72,
    GBP: 1.27,
    CHF: 1.13,
    HTG: 1 / 131.5,
    DOP: 1 / 60.2,
    XOF: 1 / 610,
    XAF: 1 / 610,
    BRL: 0.19,
    MXN: 0.055,
    CLP: 0.00105,
    MAD: 0.1,
    TND: 0.32,
  };

  const baseEnUsd = usdParUnite[base] || 1;
  const devisesCibles = Array.from(
    new Set([base, ...pack.secondaryCurrencies, 'USD', 'EUR', 'CAD', 'GBP'].filter(Boolean))
  ).slice(0, 5);

  return devisesCibles.map((dev) => {
    if (dev === base) {
      return { currency: dev, rateToBase: 1, updatedAt: aujourdhui };
    }
    const devEnUsd = usdParUnite[dev] ?? pack.defaultRatesRelative[dev] ?? 1;
    const rate = Number((devEnUsd / baseEnUsd).toFixed(4));
    return {
      currency: dev,
      rateToBase: rate > 0 ? rate : 1,
      updatedAt: aujourdhui,
    };
  });
}
