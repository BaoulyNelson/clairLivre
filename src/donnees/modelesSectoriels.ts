// ============================================================================
// CRÉATION D'ENTREPRISE À PARTIR D'UN MODÈLE SECTORIEL MULTI-PAYS
// ============================================================================

import {
  construireTauxChangeParDefaut,
  obtenirPackPays,
  resoudrePackPaysPourPays,
  type CodeLangue,
  type FormatDatePreference,
} from '../configuration/packsPays';
import {
  construireEcritureValidee,
  scellerChaineAudit,
  scellerChaineEcritures,
} from '../moteur/moteurComptable';
import type {
  AbonnementEntreprise,
  Client,
  CodeDevise,
  CompteBancaire,
  CompteUtilisateur,
  DossierEntreprise,
  HistoriqueAbonnement,
  PaiementAbonnement,
  ParametresEntreprise,
  PeriodeFiscale,
  Produit,
} from '../types/comptabilite';
import {
  ajouterMoisIso,
  construirePlansAbonnementParDefaut,
  trouverPlanParCode,
} from '../services/serviceAbonnement';
import { obtenirPaysParCode } from '../utilitaires/telephone';
import { versCentimes } from '../utilitaires/monnaie';
import { construirePlanComptableParDefaut, construireTaxesParDefaut } from './planComptableEtTaxes';

/** Crée une nouvelle entreprise (vide ou pré-structurée) adaptée au pays, à la devise et au pack fiscal choisi. */
export function creerEntrepriseDepuisModele(parametres: {
  id: string;
  name: string;
  sector: ParametresEntreprise['sector'];
  countryCode?: string;
  country?: string;
  city: string;
  primaryCurrency: CodeDevise;
  secondaryCurrencies?: CodeDevise[];
  locale?: string;
  language?: CodeLangue;
  timezone?: string;
  dateFormat?: FormatDatePreference;
  countryPackCode?: string;
  accountingStandard?: string;
  taxIdLabel?: string;
  indirectTaxLabel?: string;
  taxAuthorityName?: string;
  nif: string;
  fiscalYearStartMonth?: number;
  subscription?: AbonnementEntreprise;
  payments?: PaiementAbonnement[];
  subscriptionHistory?: HistoriqueAbonnement[];
  owner?: {
    id: string;
    name: string;
    username?: string;
    email: string;
    phone?: string;
    phoneE164?: string;
    phoneVerified?: boolean;
    passwordHash?: string;
    planTier?: CompteUtilisateur['planTier'];
    twoFactorEnabled?: boolean;
    authProvider?: CompteUtilisateur['authProvider'];
    googleSub?: string;
    googleEmail?: string;
    hasUsablePassword?: boolean;
    avatarDataUrl?: string;
    jobTitle?: string;
    bio?: string;
    preferredLanguage?: CodeLangue;
    isSuperuser?: boolean;
    isStaff?: boolean;
  };
}): DossierEntreprise {
  const pack = parametres.countryPackCode
    ? obtenirPackPays(parametres.countryPackCode)
    : resoudrePackPaysPourPays(parametres.countryCode || parametres.country);

  const countryCode = (parametres.countryCode || pack.countryCode || 'US').toUpperCase();
  const pays = parametres.country?.trim() || pack.countryName;
  const ville = parametres.city?.trim() || pack.defaultCity || '';
  const devise = (parametres.primaryCurrency || pack.primaryCurrency || 'USD').toUpperCase();
  const devisesSecondaires =
    parametres.secondaryCurrencies && parametres.secondaryCurrencies.length > 0
      ? parametres.secondaryCurrencies
      : pack.secondaryCurrencies.filter((d) => d !== devise);
  const moisDebut = parametres.fiscalYearStartMonth ?? pack.fiscalYearStartMonth ?? 1;
  const locale = parametres.locale || pack.defaultLocale;
  const language = parametres.language || pack.defaultLanguage;
  const timezone = parametres.timezone || pack.defaultTimezone;
  const dateFormat = parametres.dateFormat || pack.dateFormat;

  const proprietaire: CompteUtilisateur = {
    id: parametres.owner?.id || `usr_owner_${parametres.id}`,
    name: parametres.owner?.name || 'Administrateur',
    username: parametres.owner?.username,
    email: parametres.owner?.email || 'admin@company.com',
    phone: parametres.owner?.phone,
    phoneE164: parametres.owner?.phoneE164,
    phoneVerified: parametres.owner?.phoneVerified ?? false,
    role: 'Propriétaire',
    twoFactorEnabled: Boolean(parametres.owner?.twoFactorEnabled),
    lastLoginAt: new Date().toISOString(),
    isActive: true,
    passwordHash: parametres.owner?.passwordHash,
    planTier: parametres.owner?.planTier || 'essai_30j',
    authProvider: parametres.owner?.authProvider || 'local',
    googleSub: parametres.owner?.googleSub,
    googleEmail: parametres.owner?.googleEmail,
    hasUsablePassword:
      parametres.owner?.hasUsablePassword ?? Boolean(parametres.owner?.passwordHash),
    avatarDataUrl: parametres.owner?.avatarDataUrl,
    jobTitle: parametres.owner?.jobTitle,
    bio: parametres.owner?.bio,
    preferredLanguage: parametres.owner?.preferredLanguage || language,
    ...(parametres.owner?.isSuperuser ? { isSuperuser: true } : {}),
    ...(parametres.owner?.isStaff ? { isStaff: true } : {}),
  };

  const accounts = construirePlanComptableParDefaut({
    primaryCurrency: devise,
    secondaryCurrency: devisesSecondaires[0],
    packCode: pack.code,
  });
  const taxRates = construireTaxesParDefaut(pack.code);
  const defaultTaxId =
    parametres.sector === 'ong' || parametres.sector === 'ecole'
      ? taxRates.find((t) => t.category === 'exonere')?.id || 'tax_exo'
      : taxRates.find((t) => !t.isWithholding && t.ratePercent > 0)?.id || taxRates[0]?.id || 'tax_exo';

  const anneeCourante = new Date().getUTCFullYear();
  const debutExerciceIso = `${anneeCourante}-${String(moisDebut).padStart(2, '0')}-01`;
  const finAnnee = moisDebut === 1 ? anneeCourante : anneeCourante + 1;
  const moisFin = moisDebut === 1 ? 12 : moisDebut - 1;
  const dernierJourFin = new Date(Date.UTC(finAnnee, moisFin, 0)).getUTCDate();
  const finExerciceIso = `${finAnnee}-${String(moisFin).padStart(2, '0')}-${String(dernierJourFin).padStart(2, '0')}`;

  const fiscalPeriods: PeriodeFiscale[] = [
    {
      id: `fp_${parametres.id}_1`,
      name:
        moisDebut === 1
          ? `Exercice ${anneeCourante} (En cours)`
          : `Exercice ${anneeCourante}-${finAnnee} (En cours)`,
      startDate: debutExerciceIso,
      endDate: finExerciceIso,
      isLocked: false,
    },
  ];

  // Montant initial proportionnel à la devise (0 ou 2 décimales)
  const apportBanqueUnite = devise === 'HTG' ? 500_000 : devise === 'XOF' || devise === 'XAF' ? 2_500_000 : 10_000;
  const apportCaisseUnite = devise === 'HTG' ? 50_000 : devise === 'XOF' || devise === 'XAF' ? 250_000 : 1_000;
  const stockCoutUnitaire = devise === 'HTG' ? 14_000 : devise === 'XOF' || devise === 'XAF' ? 50_000 : 250;
  const prixVenteUnitaire = devise === 'HTG' ? 25_000 : devise === 'XOF' || devise === 'XAF' ? 85_000 : 450;

  const bankAccounts: CompteBancaire[] = [
    {
      id: `ba_${parametres.id}_1`,
      name: `Compte Principal (${devise})`,
      bankName: pack.defaultBankName,
      accountNumberMasked: '•••• 1001',
      type: 'courant',
      currency: devise,
      glAccountId: 'acc_1110',
      openingBalanceCents: versCentimes(apportBanqueUnite, devise),
      lastSyncedAt: new Date().toISOString(),
      isSimulatedConnected: true,
    },
    {
      id: `ba_${parametres.id}_2`,
      name: 'Caisse Principale',
      bankName: 'Caisse interne',
      accountNumberMasked: 'Caisse #01',
      type: 'caisse',
      currency: devise,
      glAccountId: 'acc_1130',
      openingBalanceCents: versCentimes(apportCaisseUnite, devise),
      lastSyncedAt: new Date().toISOString(),
      isSimulatedConnected: false,
    },
  ];

  const stockInitialCentimes =
    parametres.sector === 'commerce' ? 25 * versCentimes(stockCoutUnitaire, devise) : 0;
  const lignesOuverture = [
    {
      id: 'new_1',
      accountId: 'acc_1110',
      accountCode: '1110',
      accountName: 'Compte Principal',
      description: 'Apport banque',
      debitCents: versCentimes(apportBanqueUnite, devise),
      creditCents: 0,
      currency: devise,
    },
    {
      id: 'new_2',
      accountId: 'acc_1130',
      accountCode: '1130',
      accountName: 'Caisse Principale',
      description: 'Apport caisse',
      debitCents: versCentimes(apportCaisseUnite, devise),
      creditCents: 0,
      currency: devise,
    },
    ...(stockInitialCentimes > 0
      ? [
          {
            id: 'new_2b',
            accountId: 'acc_1300',
            accountCode: '1300',
            accountName: 'Stocks de marchandises',
            description: 'Stock initial de départ',
            debitCents: stockInitialCentimes,
            creditCents: 0,
            currency: devise,
          },
        ]
      : []),
    {
      id: 'new_3',
      accountId: 'acc_3100',
      accountCode: '3100',
      accountName: 'Capital social libéré',
      description: 'Capital social initial',
      debitCents: 0,
      creditCents:
        versCentimes(apportBanqueUnite, devise) +
        versCentimes(apportCaisseUnite, devise) +
        stockInitialCentimes,
      currency: devise,
    },
  ];

  const ecritureOuverture = construireEcritureValidee({
    entryNumber: `AN-${anneeCourante}-0001`,
    date: debutExerciceIso,
    journal: 'AN',
    reference: 'CAPITAL-OUV',
    memo: `Constitution du capital — ${parametres.name}`,
    lines: lignesOuverture,
    sourceType: 'ecriture_manuelle',
    createdBy: proprietaire.name,
    periods: fiscalPeriods,
  });

  const libellesSecteur: Record<ParametresEntreprise['sector'], string> = {
    commerce: 'Commerce & distribution',
    services: 'Prestation de services',
    ong: 'ONG / Association',
    ecole: 'Établissement scolaire',
    construction: 'Bâtiment & Travaux Publics',
    restaurant: 'Restauration & Hôtellerie',
  };

  const infoTelPays = obtenirPaysParCode(countryCode, language);
  const telExemple = `${infoTelPays.indicatif} ${infoTelPays.exempleLocal}`;

  const clientExemple: Client = {
    id: `cust_${parametres.id}_1`,
    code: 'CLI-001',
    name: `Client Référence (${libellesSecteur[parametres.sector]})`,
    email: 'client@company.example',
    phone: telExemple,
    address: ville || pays,
    city: ville,
    paymentTermsDays: 30,
    currency: devise,
    defaultTaxId,
    category: parametres.sector === 'restaurant' ? 'commerce' : parametres.sector,
    isActive: true,
    createdAt: debutExerciceIso,
  };

  const produitExemple: Produit = {
    id: `prod_${parametres.id}_1`,
    sku: 'ART-001',
    name:
      parametres.sector === 'construction'
        ? 'Lot travaux gros œuvre'
        : parametres.sector === 'ecole'
          ? 'Frais de scolarité trimestriels'
          : 'Prestation standard',
    description: `Article modèle (${libellesSecteur[parametres.sector]})`,
    type: parametres.sector === 'commerce' ? 'produit' : 'service',
    category: libellesSecteur[parametres.sector],
    unit: 'unité',
    salePriceCents: versCentimes(prixVenteUnitaire, devise),
    purchaseCostCents:
      parametres.sector === 'commerce' ? versCentimes(stockCoutUnitaire, devise) : 0,
    taxRateId: defaultTaxId,
    salesAccountId: parametres.sector === 'commerce' ? 'acc_4100' : 'acc_4120',
    cogsAccountId: 'acc_5100',
    inventoryAccountId: 'acc_1300',
    trackInventory: parametres.sector === 'commerce',
    stockQty: parametres.sector === 'commerce' ? 25 : 0,
    reorderPoint: 5,
    isActive: true,
  };

  const ecrituresScellees = scellerChaineEcritures([ecritureOuverture]);
  const auditInitial = scellerChaineAudit([
    {
      id: `aud_${parametres.id}_1`,
      timestamp: new Date().toISOString(),
      userId: proprietaire.id,
      userName: proprietaire.name,
      userRole: 'Propriétaire',
      action: 'création',
      entityType: 'Entreprise',
      entityId: parametres.id,
      entityLabel: parametres.name,
      afterSummary: `Initialisation (${pack.code} · ${devise})`,
    },
  ]);

  const maintenantIso = new Date().toISOString();
  const plansDefaut = construirePlansAbonnementParDefaut(maintenantIso);
  const planPro = trouverPlanParCode(plansDefaut, 'pro')!;
  const finPeriodeDefaut = ajouterMoisIso(maintenantIso, 1);
  const abonnementInitial: AbonnementEntreprise = parametres.subscription || {
    id: `sub_${parametres.id}`,
    companyId: parametres.id,
    planCode: planPro.code,
    planNameSnapshot: planPro.name,
    status: 'actif',
    modality: 'achat',
    billingCycle: 'mensuel',
    unitPriceCentsSnapshot: planPro.monthlyPriceCents,
    currencySnapshot: planPro.currency,
    trialDaysSnapshot: 0,
    startedAt: maintenantIso,
    trialStartAt: null,
    trialEndAt: null,
    currentPeriodStart: maintenantIso,
    currentPeriodEnd: finPeriodeDefaut,
    nextBillingAt: finPeriodeDefaut,
    autoRenew: true,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    expirationNotifiedAt: null,
    updatedAt: maintenantIso,
  };

  return {
    settings: {
      id: parametres.id,
      name: parametres.name,
      sector: parametres.sector,
      countryCode,
      country: pays,
      city: ville,
      address: [ville, pays].filter(Boolean).join(', '),
      phone: proprietaire.phoneE164 || telExemple,
      email: proprietaire.email,
      nif: parametres.nif || '',
      taxIdLabel: parametres.taxIdLabel || pack.taxIdLabel,
      registreCommerce: `RC-${anneeCourante}-001`,
      primaryCurrency: devise,
      secondaryCurrencies: devisesSecondaires,
      locale,
      language,
      timezone,
      dateFormat,
      countryPackCode: pack.code,
      accountingStandard: parametres.accountingStandard || pack.accountingStandard,
      indirectTaxLabel: parametres.indirectTaxLabel || pack.indirectTaxName,
      taxAuthorityName: parametres.taxAuthorityName || pack.taxAuthorityName,
      fiscalYearStartMonth: moisDebut,
      fiscalYearLabel:
        moisDebut === 1
          ? `1er janvier au 31 décembre`
          : `Exercice mois ${moisDebut} (${anneeCourante}-${finAnnee})`,
      costingMethod: 'CMUP',
      invoicePrefix: 'FAC',
      quotePrefix: 'DEV',
      billPrefix: 'FFR',
      defaultInvoiceTerms: 'Paiement à 30 jours.',
      defaultLegalMentions: 'Document généré via ClairLivre.',
      expenseApprovalThresholdCents: versCentimes(
        devise === 'HTG' ? 50_000 : devise === 'XOF' || devise === 'XAF' ? 500_000 : 1_000,
        devise
      ),
      brandColor: '#059669',
      onboardingCompleted: false,
      onboardingSteps: {
        identity: true,
        taxes: true,
        bank: true,
        firstInvoice: false,
        firstExpense: false,
      },
    },
    accounts,
    journalEntries: ecrituresScellees,
    fiscalPeriods,
    taxRates,
    taxDeclarations: [],
    customers: [clientExemple],
    vendors: [
      {
        id: `vend_${parametres.id}_1`,
        code: 'FRN-001',
        name: 'Fournisseur Principal',
        email: 'vendor@company.example',
        phone: telExemple,
        address: ville || pays,
        city: ville,
        paymentTermsDays: 30,
        currency: devise,
        defaultExpenseAccountId: 'acc_6140',
        defaultTaxId,
        subjectToWithholding: false,
        isActive: true,
        createdAt: debutExerciceIso,
      },
    ],
    products: [produitExemple],
    inventoryMovements: [],
    salesDocuments: [],
    customerPayments: [],
    purchaseDocuments: [],
    vendorPayments: [],
    bankAccounts,
    bankTransactions: [],
    bankRules: [],
    bankReconciliations: [],
    checks: [],
    employees: [],
    payRuns: [],
    leaveRequests: [],
    projects: [],
    timeEntries: [],
    fixedAssets: [],
    budgets: [],
    costCenters: [
      {
        id: `cc_${parametres.id}_1`,
        code: 'CC-GEN',
        name: 'Activité Principale',
        type: 'departement',
        isActive: true,
      },
    ],
    locations: [
      {
        id: `loc_${parametres.id}_1`,
        code: 'SUC-01',
        name: 'Siège Principal',
        city: ville,
        isDefault: true,
        isActive: true,
      },
    ],
    warehouses: [
      {
        id: `wh_${parametres.id}_1`,
        code: 'ENT-01',
        name: 'Entrepôt Principal',
        city: ville,
        isDefault: true,
        isActive: true,
      },
    ],
    customFieldDefs: [],
    recurringTemplates: [],
    purchaseOrders: [],
    goodsReceipts: [],
    deferredSchedules: [],
    workflowRules: [],
    expenseClaims: [],
    savedReports: [],
    attachments: [],
    integrations: [],
    users: [proprietaire],
    invitations: [],
    auditLogs: auditInitial,
    exchangeRates: construireTauxChangeParDefaut(devise, pack.code),
    accountantChecklist: [],
    accountantComments: [],
    crmOpportunities: [],
    crmContracts: [],
    customerReviews: [],
    internalTasks: [],
    subscription: abonnementInitial,
    payments: parametres.payments || [],
    subscriptionHistory: parametres.subscriptionHistory || [],
    stockTransfers: [],
    inventoryCounts: [],
  };
}
