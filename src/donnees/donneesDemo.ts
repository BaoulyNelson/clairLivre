// ============================================================================
// GÉNÉRATEUR DE DONNÉES DE DÉMONSTRATION RICHES ET COHÉRENTES (18 MOIS)
// Toutes les écritures comptables passent par le moteur en partie double.
// ============================================================================

import { construireCalendrierEtalement } from '../moteur/moteurAvance';
import {
  calculerMontantsBulletinPaie,
  comptabiliserAmortissement,
  comptabiliserCyclePaie,
  comptabiliserDocumentAchat,
  comptabiliserDocumentVente,
  comptabiliserEncaissementClient,
  comptabiliserPaiementFournisseur,
  construireEcritureValidee,
  scellerChaineAudit,
  scellerChaineEcritures,
} from '../moteur/moteurComptable';
import {
  ajouterMoisIso,
  construirePlansAbonnementParDefaut,
  trouverPlanParCode,
} from '../services/serviceAbonnement';
import type {
  AbonnementEntreprise,
  BonCommandeAchat,
  BulletinPaie,
  CalendrierEtalement,
  CentreCout,
  ChequeEmis,
  Client,
  CodeDevise,
  CommentaireComptable,
  CompteBancaire,
  CompteUtilisateur,
  CyclePaie,
  DeclarationTaxe,
  DefinitionChampPersonnalise,
  DemandeConge,
  DocumentAchat,
  DocumentVente,
  DossierEntreprise,
  EcritureComptable,
  Employe,
  EncaissementClient,
  Entrepot,
  Etablissement,
  Fournisseur,
  Immobilisation,
  IntegrationExterne,
  InvitationUtilisateur,
  JournalAudit,
  LigneBudget,
  ModeleRecurrent,
  MouvementStock,
  NoteFraisEmploye,
  PaiementFournisseur,
  ParametresEntreprise,
  PeriodeFiscale,
  PieceJointe,
  Produit,
  Projet,
  RapprochementBancaire,
  ReceptionMarchandise,
  RegleAutomatisation,
  RegleBancaire,
  SaisieTemps,
  StatutDocumentVente,
  TacheRevisionComptable,
  TransactionBancaire,
  VueRapportEnregistree,
} from '../types/comptabilite';
import {
  calculerLigneDocument,
  pourcentageDeCentimes,
  versCentimes,
} from '../utilitaires/monnaie';
import {
  construirePlanComptableParDefaut,
  construireTaxesParDefaut,
} from './planComptableEtTaxes';

function ajouterJours(dateIso: string, jours: number): string {
  const d = new Date(`${dateIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + jours);
  return d.toISOString().slice(0, 10);
}

export function construireEntrepriseDemoPrincipale(): DossierEntreprise {
  const accounts = construirePlanComptableParDefaut({
    primaryCurrency: 'HTG',
    secondaryCurrency: 'USD',
    packCode: 'HT_PCGH',
  });
  const taxRates = construireTaxesParDefaut('HT_PCGH');

  const settings: ParametresEntreprise = {
    id: 'comp_caraibe',
    name: 'Caraïbe Distribution & Services S.A.',
    sector: 'commerce',
    country: 'Haïti',
    countryCode: 'HT',
    city: 'Port-au-Prince',
    address: '42, Rue Panaméricaine, Pétion-Ville, HT6140',
    phone: '+509 2813-4500',
    email: 'comptabilite@caraibedist.ht',
    nif: '004-812-394-1',
    taxIdLabel: 'NIF',
    registreCommerce: 'RC-PAP-2019-B-4418',
    primaryCurrency: 'HTG',
    secondaryCurrencies: ['USD', 'EUR', 'CAD'],
    locale: 'fr-HT',
    language: 'fr',
    timezone: 'America/Port-au-Prince',
    dateFormat: 'DD/MM/YYYY',
    countryPackCode: 'HT_PCGH',
    accountingStandard: 'PCGH',
    indirectTaxLabel: 'TCA',
    taxAuthorityName: 'DGI',
    fiscalYearStartMonth: 10,
    fiscalYearLabel: '1er octobre au 30 septembre',
    costingMethod: 'CMUP',
    invoicePrefix: 'FAC',
    quotePrefix: 'DEV',
    billPrefix: 'FFR',
    defaultInvoiceTerms:
      "Paiement exigible sous 30 jours par virement Unibank, Sogebank ou chèque à l'ordre de Caraïbe Distribution & Services S.A.",
    defaultLegalMentions:
      'NIF : 004-812-394-1 · Patente à jour · En cas de retard de paiement, des pénalités mensuelles de 1,5 % peuvent être appliquées.',
    expenseApprovalThresholdCents: versCentimes(50_000),
    brandColor: '#059669',
    onboardingCompleted: true,
    onboardingSteps: {
      identity: true,
      taxes: true,
      bank: true,
      firstInvoice: true,
      firstExpense: true,
    },
  };

  // Périodes fiscales (toutes ouvertes pendant l'initialisation, puis 2024-2025 verrouillée en fin de génération)
  const fiscalPeriods: PeriodeFiscale[] = [
    {
      id: 'fp_2425',
      name: 'Exercice 2024-2025 (Clôturé)',
      startDate: '2024-10-01',
      endDate: '2025-09-30',
      isLocked: false,
    },
    {
      id: 'fp_2526',
      name: 'Exercice 2025-2026',
      startDate: '2025-10-01',
      endDate: '2026-09-30',
      isLocked: false,
    },
    {
      id: 'fp_2627',
      name: 'Exercice 2026-2027 (En cours)',
      startDate: '2026-10-01',
      endDate: '2027-09-30',
      isLocked: false,
    },
  ];

  const costCenters: CentreCout[] = [
    { id: 'cc_pv', code: 'CC-PV', name: 'Siège & Boutique Pétion-Ville', type: 'boutique', isActive: true },
    { id: 'cc_delmas', code: 'CC-DEL', name: 'Entrepôt Delmas 33', type: 'boutique', isActive: true },
    { id: 'cc_serv', code: 'CC-SRV', name: 'Département Services & Projets', type: 'departement', isActive: true },
    { id: 'cc_cap', code: 'CC-CAP', name: 'Succursale Cap-Haïtien', type: 'boutique', isActive: true },
  ];

  const exchangeRates = [
    { currency: 'HTG' as CodeDevise, rateToBase: 1, updatedAt: '2026-11-22' },
    { currency: 'USD' as CodeDevise, rateToBase: 131.5, updatedAt: '2026-11-22' },
    { currency: 'EUR' as CodeDevise, rateToBase: 141.2, updatedAt: '2026-11-22' },
    { currency: 'CAD' as CodeDevise, rateToBase: 94.8, updatedAt: '2026-11-22' },
  ];

  const bankAccounts: CompteBancaire[] = [
    {
      id: 'ba_unibank',
      name: 'Unibank — Compte Courant HTG',
      bankName: 'Unibank S.A.',
      accountNumberMasked: '•••• 4821',
      type: 'courant',
      currency: 'HTG',
      glAccountId: 'acc_1110',
      openingBalanceCents: versCentimes(2_850_000),
      lastSyncedAt: '2026-11-22T09:15:00Z',
      isSimulatedConnected: true,
    },
    {
      id: 'ba_sogebank_usd',
      name: 'Sogebank — Compte USD',
      bankName: 'Sogebank S.A.',
      accountNumberMasked: '•••• 9034',
      type: 'epargne',
      currency: 'USD',
      glAccountId: 'acc_1120',
      openingBalanceCents: versCentimes(18_500),
      lastSyncedAt: '2026-11-22T09:15:00Z',
      isSimulatedConnected: true,
    },
    {
      id: 'ba_caisse',
      name: 'Caisse Principale Pétion-Ville',
      bankName: 'Caisse interne',
      accountNumberMasked: 'Caisse #01',
      type: 'caisse',
      currency: 'HTG',
      glAccountId: 'acc_1130',
      openingBalanceCents: versCentimes(220_000),
      lastSyncedAt: '2026-11-22T17:00:00Z',
      isSimulatedConnected: false,
    },
  ];

  // 30 Clients réalistes
  const donneesClients: [string, Client['category'], string, CodeDevise][] = [
    ['Hôtel Kinam Pétion-Ville', 'services', 'Pétion-Ville', 'HTG'],
    ['Collège Saint-Louis de Gonzague', 'ecole', 'Port-au-Prince', 'HTG'],
    ['Fondation Espoir Caraïbe (ONG)', 'ong', 'Delmas', 'USD'],
    ['Supermarché Delimart', 'commerce', 'Delmas', 'HTG'],
    ['Bâtiments & Génie Kreyòl S.A.', 'construction', 'Tabarre', 'HTG'],
    ['Clinique Sainte-Marie', 'services', 'Pétion-Ville', 'HTG'],
    ['Université Quisqueya', 'ecole', 'Port-au-Prince', 'HTG'],
    ['Action Solidarité Nord (ONG)', 'ong', 'Cap-Haïtien', 'USD'],
    ['Quincaillerie du Progrès', 'commerce', 'Carrefour', 'HTG'],
    ['Groupe Logistique Antillais', 'services', 'Port-au-Prince', 'USD'],
    ['Restaurant Le Bouquet', 'commerce', 'Pétion-Ville', 'HTG'],
    ['Entreprise Électrique Tropiques', 'construction', 'Tabarre', 'HTG'],
    ['Institut Technique National', 'ecole', 'Delmas', 'HTG'],
    ['Pharmacie Centrale Haïtienne', 'commerce', 'Port-au-Prince', 'HTG'],
    ['Mission Santé Rurale (ONG)', 'ong', 'Jacmel', 'USD'],
    ['Atelier Architecture Modèle', 'services', 'Pétion-Ville', 'HTG'],
    ['Boulangerie Étoile du Matin', 'commerce', 'Delmas', 'HTG'],
    ['Société Béton & Granulats', 'construction', 'Croix-des-Bouquets', 'HTG'],
    ['Centre Médical Espérance', 'services', 'Cap-Haïtien', 'HTG'],
    ["Librairie La Plume d'Or", 'commerce', 'Port-au-Prince', 'HTG'],
    ['Coopérative Caféière du Sud', 'commerce', 'Les Cayes', 'HTG'],
    ['Cabinet Juridique Moreau & Associés', 'services', 'Pétion-Ville', 'USD'],
    ['École Professionnelle Lumière', 'ecole', 'Carrefour', 'HTG'],
    ['Fondation Éducation pour Tous', 'ong', 'Port-au-Prince', 'HTG'],
    ['Transport Rapide National', 'services', 'Tabarre', 'HTG'],
    ["Chantiers Maritimes de l'Ouest", 'construction', 'Port-au-Prince', 'USD'],
    ['Hôtel Royal Oasis', 'services', 'Pétion-Ville', 'HTG'],
    ['Distribution Alimentaire Soleil', 'commerce', 'Delmas', 'HTG'],
    ['Laboratoire BioAnalyse', 'services', 'Pétion-Ville', 'HTG'],
    ['Pâtisserie Royale', 'commerce', 'Pétion-Ville', 'HTG'],
  ];

  const customers: Client[] = donneesClients.map(([name, cat, city, curr], idx) => ({
    id: `cust_${idx + 1}`,
    code: `CLI-${String(idx + 1).padStart(3, '0')}`,
    name,
    companyName: name,
    email: `facturation@${name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12)}.ht`,
    phone: `+509 3${700 + idx}-${1100 + idx * 17}`,
    address: `${12 + idx * 3}, Avenue Principale`,
    city,
    nif: `00${(idx % 9) + 1}-${310 + idx}-${500 + idx * 3}-0`,
    paymentTermsDays: idx % 3 === 0 ? 15 : 30,
    currency: curr,
    defaultTaxId: cat === 'ong' || cat === 'ecole' ? 'tax_exo' : 'tax_tca10',
    category: cat,
    notes: cat === 'ong' ? "Organisation exonérée sur présentation d'attestation DGI." : undefined,
    isActive: true,
    createdAt: '2025-05-01',
  }));

  // 20 Fournisseurs réalistes
  const donneesFournisseurs: [string, string, string, CodeDevise, boolean][] = [
    ["Électricité d'Haïti (EDH)", 'acc_6120', 'Port-au-Prince', 'HTG', false],
    ['Digicel Business Haïti', 'acc_6130', 'Port-au-Prince', 'HTG', false],
    ['Natcom S.A.', 'acc_6130', 'Port-au-Prince', 'HTG', false],
    ['TotalEnergies Haïti', 'acc_6120', 'Tabarre', 'HTG', false],
    ['Immobilière Pétion-Ville S.A.', 'acc_6110', 'Pétion-Ville', 'USD', true],
    ['Importadora Caribeña LLC', 'acc_5100', 'Miami / Import', 'USD', false],
    ['Papeterie Centrale PAP', 'acc_6140', 'Port-au-Prince', 'HTG', false],
    ['TransFret Douane & Transit', 'acc_6150', 'Port-au-Prince', 'HTG', true],
    ['Garage Mécanique Delmas', 'acc_6160', 'Delmas', 'HTG', true],
    ['Sécurité Vigile Plus S.A.', 'acc_6160', 'Pétion-Ville', 'HTG', false],
    ['Cabinet Audit & Fiscalité Haïti', 'acc_6170', 'Pétion-Ville', 'HTG', true],
    ['CloudNet Hébergement Pro', 'acc_6170', 'Montréal', 'USD', true],
    ['Agence Créative Kreyòl', 'acc_6180', 'Pétion-Ville', 'HTG', true],
    ['DINEPA Eau Potable', 'acc_6120', 'Port-au-Prince', 'HTG', false],
    ['Grossiste Matériel & Quincaillerie', 'acc_5100', 'Delmas', 'HTG', false],
    ['TechSupply Bureau', 'acc_6140', 'Pétion-Ville', 'HTG', false],
    ['Express Courrier Haïti', 'acc_6150', 'Delmas', 'HTG', false],
    ['Assurance Nationale Caraïbe', 'acc_6160', 'Port-au-Prince', 'HTG', false],
    ['Solaires & Onduleurs Pro', 'acc_6120', 'Tabarre', 'USD', false],
    ['Fournisseur Emballages Plus', 'acc_6140', 'Carrefour', 'HTG', false],
  ];

  const vendors: Fournisseur[] = donneesFournisseurs.map(([name, expAcc, city, curr, wh], idx) => ({
    id: `vend_${idx + 1}`,
    code: `FRN-${String(idx + 1).padStart(3, '0')}`,
    name,
    email: `comptes@${name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12)}.ht`,
    phone: `+509 2${810 + idx}-${2200 + idx * 13}`,
    address: `${5 + idx * 4}, Zone Commerciale`,
    city,
    nif: `002-${410 + idx}-${710 + idx}-2`,
    paymentTermsDays: idx % 2 === 0 ? 30 : 15,
    currency: curr,
    defaultExpenseAccountId: expAcc,
    defaultTaxId: curr === 'USD' ? 'tax_exo' : 'tax_tca10',
    subjectToWithholding: wh,
    isContractor: idx === 10 || idx === 11 || idx === 12,
    isActive: true,
    createdAt: '2025-05-01',
  }));

  // 60 Produits et Services
  const categoriesProduits = [
    'Équipements informatiques',
    'Énergie solaire & onduleurs',
    'Fournitures de bureau',
    'Matériaux & outillage',
    'Services de conseil & maintenance',
    'Kits & solutions complètes',
  ];

  const nomsProduits = [
    'Ordinateur portable Pro 15"',
    'Onduleur hybride 5 kVA',
    'Batterie Lithium 48V 100Ah',
    'Panneau solaire monocristallin 550W',
    'Imprimante laser multifonction',
    'Ramette papier A4 80g (carton)',
    'Routeur entreprise double WAN',
    'Disque SSD NVMe 1 To',
    'Écran IPS 27 pouces FHD',
    'Câble réseau Cat6 (bobine 305m)',
    'Régulateur de tension 3000VA',
    'Cartouche toner noir haute capacité',
    'Switch PoE 24 ports géré',
    'Caméra IP surveillance extérieure',
    'Enregistreur NVR 16 canaux',
    'Climatiseur Inverter 18 000 BTU',
    'Groupe électrogène portable 6,5 kW',
    'Coffret électrique modulaire IP65',
    'Projecteur LED industriel 150W',
    'Perceuse sans fil professionnelle 20V',
    'Chaise ergonomique de direction',
    'Bureau modulaire 160x80 cm',
    'Armoire métallique sécurisée',
    'Caisse enregistreuse tactile',
    'Lecteur code-barres sans fil',
    'Terminal de point de vente thermique',
    "Point d'accès Wi-Fi 6 mural",
    'Serveur tour Xeon 32 Go RAM',
    "Système de filtration d'eau UV",
    'Pompe solaire immergée 1 HP',
    'Kit câblage solaire MC4 10mm²',
    'Contrôleur de charge MPPT 60A',
    'Extincteur poudre ABC 6 kg',
    'Coffre-fort numérique Ignifuge',
    'Destructeur de documents coupe croisée',
    'Tableau blanc magnétique 180x120',
    'Trousse premiers secours entreprise',
    'Balance électronique commerciale 30kg',
    'Éclairage secours LED autonome',
    'Lot fournitures papeterie annuel',
    'Kit maintenance réseau complet',
    'Piles alcalines industrielles (boîte)',
    // Services (42..54)
    'Audit comptable & organisationnel',
    'Installation système solaire complet',
    'Maintenance informatique mensuelle',
    'Formation gestion & comptabilité (jour)',
    'Déploiement réseau Wi-Fi entreprise',
    'Support technique sur site (heure)',
    'Paramétrage logiciel de caisse',
    'Étude de dimensionnement énergétique',
    'Câblage structuré poste de travail',
    'Audit sécurité des systèmes',
    'Assistance déclaration fiscale mensuelle',
    'Réparation onduleur & électronique',
    'Livraison & mise en service express',
    // Kits / Lots (55..59)
    'Pack Bureau Connecté (PC + Écran + Onduleur)',
    'Kit Solaire PME 5 kW + 2 Batteries',
    'Pack Sécurité 4 Caméras + NVR',
    'Kit Point de Vente Complet',
    'Pack Démarrage Startup 5 Postes',
  ];

  const products: Produit[] = Array.from({ length: 60 }, (_, idx) => {
    const estService = idx >= 42 && idx < 55;
    const estLot = idx >= 55;
    const cat = categoriesProduits[Math.floor(idx / 10) % categoriesProduits.length];
    const prixVenteHtg = estService
      ? 12_000 + (idx % 8) * 6_500
      : estLot
        ? 95_000 + (idx % 5) * 25_000
        : 3_500 + (idx % 15) * 4_200;
    const coutAchatHtg = estService ? 0 : Math.round(prixVenteHtg * 0.58);

    return {
      id: `prod_${idx + 1}`,
      sku: `${estService ? 'SRV' : estLot ? 'KIT' : 'ART'}-${String(idx + 101)}`,
      name: nomsProduits[idx] || `Article ${idx + 1}`,
      description: `${cat} — Référence standard garantie 12 mois.`,
      type: estService ? 'service' : estLot ? 'lot' : 'produit',
      category: cat,
      unit: estService ? 'prestation' : estLot ? 'kit' : 'unité',
      salePriceCents: versCentimes(prixVenteHtg),
      purchaseCostCents: versCentimes(coutAchatHtg),
      taxRateId: 'tax_tca10',
      salesAccountId: estService ? 'acc_4120' : 'acc_4100',
      cogsAccountId: 'acc_5100',
      inventoryAccountId: 'acc_1300',
      trackInventory: !estService,
      stockQty: estService ? 0 : 12 + (idx % 35),
      reorderPoint: estService ? 0 : 8,
      kitItems: estLot
        ? [
            { productId: 'prod_1', qty: 1 },
            { productId: 'prod_2', qty: 1 },
          ]
        : undefined,
      isActive: true,
    };
  });

  const journalEntries: EcritureComptable[] = [];
  let compteurEcriture = 1;
  const prochainNumero = (j: string) => `${j}-2025-${String(compteurEcriture++).padStart(4, '0')}`;
  const numeroOuverture = prochainNumero('AN');

  const tresorerieOuvertureHtg =
    bankAccounts[0].openingBalanceCents + bankAccounts[2].openingBalanceCents;
  const banqueOuvertureUsdBase = Math.round(bankAccounts[1].openingBalanceCents * 130);
  const empruntInitial = versCentimes(1_800_000);
  const reservesInitiales = versCentimes(1_500_000);
  const quantitesVenduesParProduit = new Map<string, number>();
  const inventoryMovements: MouvementStock[] = [];

  // Immobilisations & amortissements
  const fixedAssets: Immobilisation[] = [
    {
      id: 'fa_1',
      code: 'IMM-001',
      name: 'Camionnette livraison Toyota Hilux',
      category: 'Matériel de transport',
      acquisitionDate: '2025-05-15',
      acquisitionCostCents: versCentimes(3_200_000),
      residualValueCents: versCentimes(320_000),
      usefulLifeYears: 5,
      method: 'lineaire',
      assetAccountId: 'acc_1810',
      accumulatedDepAccountId: 'acc_1890',
      expenseDepAccountId: 'acc_6610',
      accumulatedDepCents: 0,
      status: 'en_service',
    },
    {
      id: 'fa_2',
      code: 'IMM-002',
      name: 'Parc informatique & Serveur Dell',
      category: 'Matériel informatique',
      acquisitionDate: '2025-06-10',
      acquisitionCostCents: versCentimes(850_000),
      residualValueCents: versCentimes(50_000),
      usefulLifeYears: 3,
      method: 'degressif',
      assetAccountId: 'acc_1820',
      accumulatedDepAccountId: 'acc_1890',
      expenseDepAccountId: 'acc_6610',
      accumulatedDepCents: 0,
      status: 'en_service',
    },
    {
      id: 'fa_3',
      code: 'IMM-003',
      name: 'Génératrice Caterpillar 45 kVA',
      category: 'Équipements industriels',
      acquisitionDate: '2025-07-01',
      acquisitionCostCents: versCentimes(1_450_000),
      residualValueCents: versCentimes(150_000),
      usefulLifeYears: 8,
      method: 'lineaire',
      assetAccountId: 'acc_1830',
      accumulatedDepAccountId: 'acc_1890',
      expenseDepAccountId: 'acc_6610',
      accumulatedDepCents: 0,
      status: 'en_service',
    },
    {
      id: 'fa_4',
      code: 'IMM-004',
      name: 'Mobilier & Rayonnages Entrepôt',
      category: 'Mobilier et agencements',
      acquisitionDate: '2025-08-12',
      acquisitionCostCents: versCentimes(420_000),
      residualValueCents: versCentimes(0),
      usefulLifeYears: 10,
      method: 'lineaire',
      assetAccountId: 'acc_1840',
      accumulatedDepAccountId: 'acc_1890',
      expenseDepAccountId: 'acc_6610',
      accumulatedDepCents: 0,
      status: 'en_service',
    },
  ];

  for (const fa of fixedAssets) {
    journalEntries.push(
      construireEcritureValidee({
        entryNumber: prochainNumero('IM'),
        date: fa.acquisitionDate,
        journal: 'IM',
        reference: fa.code,
        memo: `Acquisition immobilisation : ${fa.name}`,
        lines: [
          {
            id: `acq_${fa.id}_1`,
            accountId: fa.assetAccountId,
            accountCode: fa.assetAccountId.replace('acc_', ''),
            accountName: fa.name,
            description: `Acquisition ${fa.name}`,
            debitCents: fa.acquisitionCostCents,
            creditCents: 0,
            currency: 'HTG',
          },
          {
            id: `acq_${fa.id}_2`,
            accountId: 'acc_1110',
            accountCode: '1110',
            accountName: 'Unibank HTG',
            description: `Règlement ${fa.code}`,
            debitCents: 0,
            creditCents: fa.acquisitionCostCents,
            currency: 'HTG',
          },
        ],
        sourceType: 'ecriture_manuelle',
        sourceId: fa.id,
        createdBy: 'Nadège Jean-Louis',
        periods: fiscalPeriods,
      })
    );
    const amortAnnuel = Math.round(
      (fa.acquisitionCostCents - fa.residualValueCents) / fa.usefulLifeYears
    );
    fa.accumulatedDepCents = amortAnnuel;
    journalEntries.push(
      comptabiliserAmortissement({
        asset: fa,
        amountCents: amortAnnuel,
        date: '2026-09-30',
        accounts,
        periods: fiscalPeriods,
        entryNumber: prochainNumero('IM'),
        createdBy: 'Nadège Jean-Louis',
      })
    );
  }

  // 150 Factures de ventes (sur 18 mois: 2025-05-05 -> 2026-11-22) + Devis + Notes de crédit
  const salesDocuments: DocumentVente[] = [];
  const customerPayments: EncaissementClient[] = [];
  const bankTransactions: TransactionBancaire[] = [];

  const debutMs = new Date('2025-05-05T12:00:00Z').getTime();
  const finMs = new Date('2026-11-21T12:00:00Z').getTime();
  const dureeJours = Math.round((finMs - debutMs) / (1000 * 60 * 60 * 24));

  for (let i = 0; i < 150; i++) {
    const decalageJours = Math.floor((i / 150) * dureeJours);
    const dateFacture = ajouterJours('2025-05-05', decalageJours);
    const client = customers[i % customers.length];
    const echeance = ajouterJours(dateFacture, client.paymentTermsDays);
    const estDevise = client.currency === 'USD';
    const tauxFacture = estDevise ? Number((129.5 + (i % 6) * 0.4).toFixed(2)) : 1;

    const nbLignes = 1 + (i % 3);
    const lines = Array.from({ length: nbLignes }, (_, li) => {
      const prod = products[(i * 3 + li * 7) % products.length];
      const qte = 1 + ((i + li) % 5);
      const prixBase = estDevise ? Math.round(prod.salePriceCents / tauxFacture) : prod.salePriceCents;
      const tax = taxRates.find((t) => t.id === client.defaultTaxId) || taxRates[0];
      const remisePct = i % 9 === 0 ? 5 : 0;
      const calc = calculerLigneDocument({
        quantity: qte,
        unitPriceCents: prixBase,
        discountPercent: remisePct,
        taxRatePercent: tax.ratePercent,
        isWithholding: tax.isWithholding,
      });
      return {
        id: `sl_${i}_${li}`,
        productId: prod.id,
        description: prod.name,
        quantity: qte,
        unitPriceCents: prixBase,
        discountPercent: remisePct,
        taxRateId: tax.id,
        accountId: prod.salesAccountId,
        costCenterId: costCenters[i % costCenters.length].id,
        projectId: i % 12 === 0 ? `proj_${(i % 5) + 1}` : undefined,
        subtotalCents: calc.subtotalCents,
        taxCents: calc.taxCents,
        totalCents: calc.totalCents,
      };
    });

    const subtotalCents = lines.reduce((s, l) => s + l.subtotalCents, 0);
    const taxTotalCents = lines.reduce((s, l) => s + l.taxCents, 0);
    const totalCents = subtotalCents + taxTotalCents;

    let status: StatutDocumentVente = 'payée';
    let paidCents = totalCents;

    if (i >= 145) {
      status = 'brouillon';
      paidCents = 0;
    } else if (i === 142 || i === 143 || i === 144) {
      status = 'envoyée';
      paidCents = 0;
    } else if (i === 140 || i === 141) {
      status = 'vue';
      paidCents = 0;
    } else if (i >= 134 && i < 140) {
      status = 'partiellement_payée';
      paidCents = Math.round(totalCents * 0.45);
    } else if (i >= 122 && i < 134) {
      status = 'en_retard';
      paidCents = i % 2 === 0 ? 0 : Math.round(totalCents * 0.25);
    } else if (i === 18 || i === 74) {
      status = 'annulée';
      paidCents = 0;
    }

    const doc: DocumentVente = {
      id: `inv_${i + 1}`,
      type: 'facture',
      number: `FAC-${dateFacture.slice(0, 4)}-${String(i + 1).padStart(4, '0')}`,
      customerId: client.id,
      date: dateFacture,
      dueDate: echeance,
      currency: client.currency,
      exchangeRate: tauxFacture,
      lines,
      shippingCents: 0,
      depositAppliedCents: 0,
      subtotalCents,
      discountTotalCents: 0,
      taxTotalCents,
      withholdingCents: 0,
      totalCents,
      paidCents,
      status,
      templateStyle: 'moderne',
      isRecurring: i % 35 === 0,
      recurringInterval: i % 35 === 0 ? 'mensuel' : undefined,
      nextRecurringDate: i % 35 === 0 ? ajouterJours(dateFacture, 30) : undefined,
      shareToken: `pub_inv_${i + 1}_${(i * 7919) % 99999}`,
      sentAt: status !== 'brouillon' ? `${dateFacture}T14:00:00Z` : undefined,
      viewedAt:
        status === 'vue' || status === 'payée'
          ? `${ajouterJours(dateFacture, 1)}T09:30:00Z`
          : undefined,
      createdAt: `${dateFacture}T10:00:00Z`,
    };

    if (status !== 'brouillon' && status !== 'annulée') {
      const je = comptabiliserDocumentVente({
        doc,
        customerName: client.name,
        accounts,
        taxRates,
        products,
        periods: fiscalPeriods,
        entryNumber: prochainNumero('VE'),
        createdBy: 'Jean-Baptiste Pierre',
      });
      doc.journalEntryId = je.id;
      journalEntries.push(je);

      for (const l of doc.lines) {
        if (!l.productId) continue;
        const prod = products.find((p) => p.id === l.productId);
        if (prod && prod.trackInventory && prod.purchaseCostCents > 0) {
          quantitesVenduesParProduit.set(
            prod.id,
            (quantitesVenduesParProduit.get(prod.id) || 0) + l.quantity
          );
          if (i >= 120) {
            inventoryMovements.push({
              id: `im_${doc.id}_${l.id}`,
              date: doc.date,
              productId: prod.id,
              type: 'sortie',
              qty: l.quantity,
              unitCostCents: prod.purchaseCostCents,
              totalCostCents: Math.round(prod.purchaseCostCents * l.quantity),
              reference: doc.number,
              reason: `Sortie sur vente — ${client.name}`,
              journalEntryId: je.id,
            });
          }
        }
      }

      if (paidCents > 0) {
        const datePaiement = ajouterJours(dateFacture, 5 + (i % 18));
        const datePaiementSure = datePaiement > '2026-11-22' ? '2026-11-21' : datePaiement;
        const tauxPaiement = estDevise
          ? Number((tauxFacture + (i % 2 === 0 ? 1.1 : -0.6)).toFixed(2))
          : 1;
        const compteBq = estDevise
          ? bankAccounts[1]
          : i % 6 === 0
            ? bankAccounts[2]
            : bankAccounts[0];

        const paiement: EncaissementClient = {
          id: `cpay_${i + 1}`,
          number: `ENC-${datePaiementSure.slice(0, 4)}-${String(i + 1).padStart(4, '0')}`,
          customerId: client.id,
          date: datePaiementSure,
          bankAccountId: compteBq.id,
          method: compteBq.type === 'caisse' ? 'especes' : i % 3 === 0 ? 'cheque' : 'virement',
          currency: client.currency,
          exchangeRate: tauxPaiement,
          amountCents: paidCents,
          allocations: [{ documentId: doc.id, documentNumber: doc.number, amountCents: paidCents }],
          reference: `VIR-${client.code}-${i + 1}`,
          createdAt: `${datePaiementSure}T15:00:00Z`,
        };

        const payJe = comptabiliserEncaissementClient({
          payment: paiement,
          customerName: client.name,
          bankAccount: compteBq,
          invoices: [{ ...doc, paidCents: 0 }],
          accounts,
          periods: fiscalPeriods,
          entryNumber: prochainNumero('BQ'),
          createdBy: 'Jean-Baptiste Pierre',
        });
        paiement.journalEntryId = payJe.id;
        journalEntries.push(payJe);
        customerPayments.push(paiement);

        bankTransactions.push({
          id: `bt_in_${i + 1}`,
          bankAccountId: compteBq.id,
          date: datePaiementSure,
          description: `Virement reçu ${client.name} (${doc.number})`,
          payeeName: client.name,
          amountCents: paidCents,
          currency: compteBq.currency,
          status: datePaiementSure <= '2026-09-30' ? 'rapprochée' : 'catégorisée',
          matchedDocId: doc.id,
          matchedDocType: 'facture',
          categoryAccountId: 'acc_1200',
          journalEntryId: payJe.id,
          reference: paiement.reference,
        });
      }
    }
    salesDocuments.push(doc);
  }

  // 8 Devis + 3 Notes de crédit
  for (let q = 0; q < 8; q++) {
    const cust = customers[(q * 3) % customers.length];
    const prod = products[(q * 5) % 40];
    const calc = calculerLigneDocument({
      quantity: 3 + q,
      unitPriceCents: prod.salePriceCents,
      discountPercent: 0,
      taxRatePercent: 10,
    });
    salesDocuments.push({
      id: `quote_${q + 1}`,
      type: 'devis',
      number: `DEV-2026-${String(q + 1).padStart(4, '0')}`,
      customerId: cust.id,
      date: ajouterJours('2026-10-15', q * 4),
      dueDate: ajouterJours('2026-11-15', q * 4),
      currency: 'HTG',
      exchangeRate: 1,
      lines: [
        {
          id: `ql_${q}`,
          productId: prod.id,
          description: prod.name,
          quantity: 3 + q,
          unitPriceCents: prod.salePriceCents,
          discountPercent: 0,
          taxRateId: 'tax_tca10',
          accountId: prod.salesAccountId,
          subtotalCents: calc.subtotalCents,
          taxCents: calc.taxCents,
          totalCents: calc.totalCents,
        },
      ],
      shippingCents: 0,
      depositAppliedCents: 0,
      subtotalCents: calc.subtotalCents,
      discountTotalCents: 0,
      taxTotalCents: calc.taxCents,
      withholdingCents: 0,
      totalCents: calc.totalCents,
      paidCents: 0,
      status: q < 3 ? 'envoyée' : q < 6 ? 'accepté' : 'brouillon',
      templateStyle: 'moderne',
      shareToken: `pub_quote_${q + 1}`,
      createdAt: '2026-10-15T10:00:00Z',
    });
  }

  for (let nc = 0; nc < 3; nc++) {
    const cust = customers[nc];
    const prod = products[nc];
    const calc = calculerLigneDocument({
      quantity: 1,
      unitPriceCents: prod.salePriceCents,
      discountPercent: 0,
      taxRatePercent: 10,
    });
    const estRembourse = nc < 2;
    const noteDoc: DocumentVente = {
      id: `nc_${nc + 1}`,
      type: 'note_credit',
      number: `NCR-2026-${String(nc + 1).padStart(4, '0')}`,
      customerId: cust.id,
      date: ajouterJours('2026-09-10', nc * 18),
      dueDate: ajouterJours('2026-09-10', nc * 18),
      currency: 'HTG',
      exchangeRate: 1,
      lines: [
        {
          id: `ncl_${nc}`,
          productId: prod.id,
          description: `Avoir commercial sur ${prod.name}`,
          quantity: 1,
          unitPriceCents: prod.salePriceCents,
          discountPercent: 0,
          taxRateId: 'tax_tca10',
          accountId: prod.salesAccountId,
          subtotalCents: calc.subtotalCents,
          taxCents: calc.taxCents,
          totalCents: calc.totalCents,
        },
      ],
      shippingCents: 0,
      depositAppliedCents: 0,
      subtotalCents: calc.subtotalCents,
      discountTotalCents: 0,
      taxTotalCents: calc.taxCents,
      withholdingCents: 0,
      totalCents: calc.totalCents,
      paidCents: estRembourse ? calc.totalCents : 0,
      status: estRembourse ? 'payée' : 'envoyée',
      templateStyle: 'moderne',
      shareToken: `pub_nc_${nc + 1}`,
      createdAt: '2026-09-10T10:00:00Z',
    };
    const ncJe = comptabiliserDocumentVente({
      doc: noteDoc,
      customerName: cust.name,
      accounts,
      taxRates,
      products: [],
      periods: fiscalPeriods,
      entryNumber: prochainNumero('VE'),
      createdBy: 'Nadège Jean-Louis',
    });
    noteDoc.journalEntryId = ncJe.id;
    journalEntries.push(ncJe);
    if (estRembourse) {
      const refDate = ajouterJours('2026-09-12', nc * 18);
      journalEntries.push(
        construireEcritureValidee({
          entryNumber: prochainNumero('BQ'),
          date: refDate,
          journal: 'BQ',
          reference: `RMB-${noteDoc.number}`,
          memo: `Remboursement avoir client ${noteDoc.number} (${cust.name})`,
          lines: [
            {
              id: `nc_ref_${nc}_1`,
              accountId: 'acc_1200',
              accountCode: '1200',
              accountName: 'Clients — Créances commerciales',
              description: `Remboursement ${noteDoc.number}`,
              debitCents: calc.totalCents,
              creditCents: 0,
              currency: 'HTG',
              contactId: cust.id,
            },
            {
              id: `nc_ref_${nc}_2`,
              accountId: 'acc_1110',
              accountCode: '1110',
              accountName: 'Unibank — Compte Courant HTG',
              description: `Décaissement remboursement ${noteDoc.number}`,
              debitCents: 0,
              creditCents: calc.totalCents,
              currency: 'HTG',
            },
          ],
          sourceType: 'note_credit',
          sourceId: noteDoc.id,
          createdBy: 'Nadège Jean-Louis',
          periods: fiscalPeriods,
        })
      );
    }
    salesDocuments.push(noteDoc);
  }

  // 100 Factures fournisseurs + 300 Dépenses directes
  const purchaseDocuments: DocumentAchat[] = [];
  const vendorPayments: PaiementFournisseur[] = [];

  for (let b = 0; b < 100; b++) {
    const decalageJours = Math.floor((b / 100) * dureeJours);
    const dateFactureFourn = ajouterJours('2025-05-06', decalageJours);
    const fournisseur = vendors[b % vendors.length];
    const echeance = ajouterJours(dateFactureFourn, fournisseur.paymentTermsDays);
    const estDevise = fournisseur.currency === 'USD';
    const taux = estDevise ? 130.5 : 1;

    const montantUnitaire = estDevise
      ? versCentimes(350 + (b % 10) * 140)
      : versCentimes(18_000 + (b % 12) * 14_500);
    const tax = taxRates.find((t) => t.id === fournisseur.defaultTaxId) || taxRates[0];
    const calc = calculerLigneDocument({
      quantity: 1,
      unitPriceCents: montantUnitaire,
      discountPercent: 0,
      taxRatePercent: tax.ratePercent,
      isWithholding: tax.isWithholding,
    });
    const withholdingCents = fournisseur.subjectToWithholding
      ? pourcentageDeCentimes(calc.subtotalCents, 2)
      : 0;

    let status: DocumentAchat['status'] = 'payée';
    let paidCents = calc.totalCents - withholdingCents;

    if (b >= 92) {
      status = 'en_retard';
      paidCents = 0;
    } else if (b >= 85) {
      status = 'approuvée';
      paidCents = 0;
    } else if (b >= 82) {
      status = 'à_approuver';
      paidCents = 0;
    }

    const bill: DocumentAchat = {
      id: `bill_${b + 1}`,
      type: 'facture_fournisseur',
      number: `FFR-${dateFactureFourn.slice(0, 4)}-${String(b + 1).padStart(4, '0')}`,
      vendorId: fournisseur.id,
      date: dateFactureFourn,
      dueDate: echeance,
      currency: fournisseur.currency,
      exchangeRate: taux,
      lines: [
        {
          id: `bl_${b}`,
          description: `Prestation / approvisionnement — ${fournisseur.name}`,
          quantity: 1,
          unitPriceCents: montantUnitaire,
          discountPercent: 0,
          taxRateId: tax.id,
          accountId: fournisseur.defaultExpenseAccountId,
          costCenterId: costCenters[b % costCenters.length].id,
          subtotalCents: calc.subtotalCents,
          taxCents: calc.taxCents,
          totalCents: calc.totalCents,
        },
      ],
      subtotalCents: calc.subtotalCents,
      taxTotalCents: calc.taxCents,
      withholdingCents,
      totalCents: calc.totalCents,
      paidCents,
      status,
      createdAt: `${dateFactureFourn}T11:00:00Z`,
    };

    if (status !== 'à_approuver') {
      const billJe = comptabiliserDocumentAchat({
        doc: bill,
        vendorName: fournisseur.name,
        accounts,
        taxRates,
        periods: fiscalPeriods,
        entryNumber: prochainNumero('AC'),
        createdBy: 'Marie-Claire Desir',
      });
      bill.journalEntryId = billJe.id;
      journalEntries.push(billJe);
    }

    if (paidCents > 0) {
      const pDate = ajouterJours(dateFactureFourn, 8 + (b % 14));
      const safePDate = pDate > '2026-11-22' ? '2026-11-21' : pDate;
      const bankAcc = estDevise ? bankAccounts[1] : bankAccounts[0];
      const vPay: PaiementFournisseur = {
        id: `vpay_${b + 1}`,
        number: `PFR-${safePDate.slice(0, 4)}-${String(b + 1).padStart(4, '0')}`,
        vendorId: fournisseur.id,
        date: safePDate,
        bankAccountId: bankAcc.id,
        method: b % 4 === 0 ? 'cheque' : 'virement',
        currency: fournisseur.currency,
        exchangeRate: taux,
        amountCents: paidCents,
        allocations: [{ documentId: bill.id, documentNumber: bill.number, amountCents: paidCents }],
        reference: `CHQ-${3000 + b}`,
        createdAt: `${safePDate}T16:00:00Z`,
      };
      const vpJe = comptabiliserPaiementFournisseur({
        payment: vPay,
        vendorName: fournisseur.name,
        bankAccount: bankAcc,
        bills: [{ ...bill, paidCents: 0 }],
        accounts,
        periods: fiscalPeriods,
        entryNumber: prochainNumero('BQ'),
        createdBy: 'Marie-Claire Desir',
      });
      vPay.journalEntryId = vpJe.id;
      journalEntries.push(vpJe);
      vendorPayments.push(vPay);

      bankTransactions.push({
        id: `bt_out_bill_${b + 1}`,
        bankAccountId: bankAcc.id,
        date: safePDate,
        description: `Règlement ${fournisseur.name} (${bill.number})`,
        payeeName: fournisseur.name,
        amountCents: -paidCents,
        currency: bankAcc.currency,
        status: safePDate <= '2026-09-30' ? 'rapprochée' : 'catégorisée',
        matchedDocId: bill.id,
        matchedDocType: 'facture_fournisseur',
        categoryAccountId: 'acc_2100',
        journalEntryId: vpJe.id,
        reference: vPay.reference,
      });
    }

    purchaseDocuments.push(bill);
  }

  // 300 Dépenses directes
  const libellesDepenses = [
    ['Carburant flotte livraison — TotalEnergies', 'acc_6120', 4],
    ['Recharge Internet & Fibre Digicel', 'acc_6130', 2],
    ['Fournitures papeterie & encre', 'acc_6140', 7],
    ['Frais de livraison courrier express', 'acc_6150', 17],
    ['Entretien génératrice & climatisation', 'acc_6160', 9],
    ['Abonnement logiciel Cloud & sauvegarde', 'acc_6170', 12],
    ['Campagne promotionnelle locale', 'acc_6180', 13],
    ['Frais bancaires & commissions mensuelles', 'acc_6710', 1],
  ] as const;

  for (let e = 0; e < 300; e++) {
    const decalageJours = Math.floor((e / 300) * dureeJours);
    const expDate = ajouterJours('2025-05-04', decalageJours);
    const [label, accId, vIdx] = libellesDepenses[e % libellesDepenses.length];
    const fournisseur = vendors[(vIdx - 1) % vendors.length];
    const estDevise = fournisseur.currency === 'USD' && e % 5 === 0;
    const taux = estDevise ? 131 : 1;
    const montantBase = estDevise
      ? versCentimes(45 + (e % 6) * 25)
      : versCentimes(2_200 + (e % 15) * 1_850);
    const tax = estDevise || accId === 'acc_6710' ? taxRates[4] : taxRates[0];
    const calc = calculerLigneDocument({
      quantity: 1,
      unitPriceCents: montantBase,
      discountPercent: 0,
      taxRatePercent: tax.ratePercent,
    });
    const bankAcc = estDevise ? bankAccounts[1] : e % 3 === 0 ? bankAccounts[2] : bankAccounts[0];

    const expDoc: DocumentAchat = {
      id: `exp_${e + 1}`,
      type: 'depense',
      number: `DEP-${expDate.slice(0, 4)}-${String(e + 1).padStart(4, '0')}`,
      vendorId: fournisseur.id,
      date: expDate,
      dueDate: expDate,
      currency: estDevise ? 'USD' : 'HTG',
      exchangeRate: taux,
      paymentMethod: bankAcc.type === 'caisse' ? 'especes' : 'carte',
      bankAccountId: bankAcc.id,
      lines: [
        {
          id: `el_${e}`,
          description: label,
          quantity: 1,
          unitPriceCents: montantBase,
          discountPercent: 0,
          taxRateId: tax.id,
          accountId: accId,
          costCenterId: costCenters[e % costCenters.length].id,
          projectId: e % 15 === 0 ? `proj_${(e % 5) + 1}` : undefined,
          subtotalCents: calc.subtotalCents,
          taxCents: calc.taxCents,
          totalCents: calc.totalCents,
        },
      ],
      subtotalCents: calc.subtotalCents,
      taxTotalCents: calc.taxCents,
      withholdingCents: 0,
      totalCents: calc.totalCents,
      paidCents: calc.totalCents,
      status: 'payée',
      isBillableToCustomer: e % 20 === 0,
      billableCustomerId: e % 20 === 0 ? customers[e % 10].id : undefined,
      isRecurring: e % 40 === 0,
      recurringInterval: e % 40 === 0 ? 'mensuel' : undefined,
      createdAt: `${expDate}T13:00:00Z`,
    };

    const expJe = comptabiliserDocumentAchat({
      doc: expDoc,
      vendorName: fournisseur.name,
      bankAccount: bankAcc,
      accounts,
      taxRates,
      periods: fiscalPeriods,
      entryNumber: prochainNumero('BQ'),
      createdBy: 'Marie-Claire Desir',
    });
    expDoc.journalEntryId = expJe.id;
    journalEntries.push(expJe);
    purchaseDocuments.push(expDoc);

    if (bankTransactions.length < 340) {
      bankTransactions.push({
        id: `bt_exp_${e + 1}`,
        bankAccountId: bankAcc.id,
        date: expDate,
        description: `${label}`,
        payeeName: fournisseur.name,
        amountCents: -calc.totalCents,
        currency: bankAcc.currency,
        status: expDate <= '2026-09-30' ? 'rapprochée' : 'catégorisée',
        matchedDocId: expDoc.id,
        matchedDocType: 'depense',
        categoryAccountId: accId,
        taxRateId: tax.id,
        journalEntryId: expJe.id,
      });
    }
  }

  // Compléter exactement à 400 transactions bancaires avec 60 transactions "à_catégoriser" récentes
  const echantillonsAttente: [string, string, number, string, string][] = [
    ['DIGICEL HAITI FACTURE FIBRE', 'Digicel Business Haïti', -18_500_00, 'acc_6130', 'vend_2'],
    ['TOTALENERGIES STATION PETION-VILLE', 'TotalEnergies Haïti', -12_400_00, 'acc_6120', 'vend_4'],
    ['VIREMENT RECU HOTEL KINAM', 'Hôtel Kinam Pétion-Ville', 64_500_00, 'acc_4120', 'cust_1'],
    ['EDH PAIEMENT COMPTEUR #4892', "Électricité d'Haïti (EDH)", -32_800_00, 'acc_6120', 'vend_1'],
    ['PAPETERIE CENTRALE ACHATS', 'Papeterie Centrale PAP', -7_650_00, 'acc_6140', 'vend_7'],
    ['COMMISSION BANCAIRE MENSUELLE', 'Unibank S.A.', -2_450_00, 'acc_6710', 'vend_1'],
    ['TRANSFRET DOUANE DEDOUANEMENT', 'TransFret Douane & Transit', -48_000_00, 'acc_6150', 'vend_8'],
    ['DEPOT ESPECES CLIENT DELIMART', 'Supermarché Delimart', 85_000_00, 'acc_4100', 'cust_4'],
    ['GARAGE DELMAS REPARATION HILUX', 'Garage Mécanique Delmas', -24_300_00, 'acc_6160', 'vend_9'],
    ['NATCOM RECHARGE TELEPHONIE', 'Natcom S.A.', -9_800_00, 'acc_6130', 'vend_3'],
  ];

  let idxAttente = 0;
  while (bankTransactions.length < 400) {
    const [desc, payee, amt, sugAcc, sugContact] =
      echantillonsAttente[idxAttente % echantillonsAttente.length];
    const txDate = ajouterJours('2026-10-05', idxAttente % 47);
    const variance = (idxAttente % 5) * 450_00 * (amt < 0 ? -1 : 1);
    bankTransactions.push({
      id: `bt_pend_${idxAttente + 1}`,
      bankAccountId: idxAttente % 7 === 0 ? 'ba_sogebank_usd' : 'ba_unibank',
      date: txDate,
      description: `${desc} #${100 + idxAttente}`,
      payeeName: payee,
      amountCents: idxAttente % 7 === 0 ? Math.round((amt + variance) / 131) : amt + variance,
      currency: idxAttente % 7 === 0 ? 'USD' : 'HTG',
      status: 'à_catégoriser',
      suggestedAccountId: sugAcc,
      suggestedContactId: sugContact,
      suggestedTaxRateId: sugAcc === 'acc_6710' ? 'tax_exo' : 'tax_tca10',
    });
    idxAttente += 1;
  }

  // Règles bancaires automatiques
  const bankRules: RegleBancaire[] = [
    {
      id: 'br_1',
      name: 'Télécoms Digicel & Natcom',
      priority: 1,
      direction: 'sortie',
      matchField: 'description',
      matchOperator: 'contient',
      matchValue: 'DIGICEL',
      assignAccountId: 'acc_6130',
      assignTaxRateId: 'tax_tca10',
      assignContactId: 'vend_2',
      autoApply: false,
      isActive: true,
    },
    {
      id: 'br_2',
      name: 'Carburant TotalEnergies',
      priority: 2,
      direction: 'sortie',
      matchField: 'description',
      matchOperator: 'contient',
      matchValue: 'TOTALENERGIES',
      assignAccountId: 'acc_6120',
      assignTaxRateId: 'tax_tca10',
      assignContactId: 'vend_4',
      autoApply: false,
      isActive: true,
    },
    {
      id: 'br_3',
      name: 'Frais & commissions bancaires',
      priority: 3,
      direction: 'sortie',
      matchField: 'description',
      matchOperator: 'contient',
      matchValue: 'COMMISSION BANCAIRE',
      assignAccountId: 'acc_6710',
      assignTaxRateId: 'tax_exo',
      autoApply: true,
      isActive: true,
    },
  ];

  // Rapprochements bancaires : 1 clôturé (Sept 2026) + 1 ouvert en cours (Nov 2026)
  const sepReconciledIds = bankTransactions
    .filter(
      (t) =>
        t.bankAccountId === 'ba_unibank' && t.date <= '2026-09-30' && t.status === 'rapprochée'
    )
    .map((t) => t.id);
  const sepClearedSum = bankTransactions
    .filter((t) => sepReconciledIds.includes(t.id))
    .reduce((s, t) => s + t.amountCents, 0);

  const novCandidates = bankTransactions
    .filter(
      (t) =>
        t.bankAccountId === 'ba_unibank' && t.date > '2026-09-30' && t.status === 'catégorisée'
    )
    .slice(0, 6);
  const novStartBal = bankAccounts[0].openingBalanceCents + sepClearedSum;
  const novClearedSum = novCandidates.reduce((s, t) => s + t.amountCents, 0);

  const bankReconciliations: RapprochementBancaire[] = [
    {
      id: 'rec_closed_sep',
      bankAccountId: 'ba_unibank',
      statementDate: '2026-09-30',
      openingBalanceCents: bankAccounts[0].openingBalanceCents,
      statementEndingBalanceCents: novStartBal,
      clearedTransactionIds: sepReconciledIds,
      status: 'clôturé',
      closedAt: '2026-10-04T16:20:00Z',
      closedBy: 'Nadège Jean-Louis',
    },
    {
      id: 'rec_open_nov',
      bankAccountId: 'ba_unibank',
      statementDate: '2026-11-22',
      openingBalanceCents: novStartBal,
      statementEndingBalanceCents: novStartBal + novClearedSum + versCentimes(15_000),
      clearedTransactionIds: novCandidates.map((t) => t.id),
      status: 'en_cours',
    },
  ];

  const checks: ChequeEmis[] = [
    {
      id: 'chk_1',
      checkNumber: '00412',
      bankAccountId: 'ba_unibank',
      date: '2026-10-18',
      payeeName: 'Immobilière Pétion-Ville S.A.',
      vendorId: 'vend_5',
      amountCents: versCentimes(185_000),
      memo: 'Loyer entrepôt Octobre',
      status: 'encaissé',
    },
    {
      id: 'chk_2',
      checkNumber: '00413',
      bankAccountId: 'ba_unibank',
      date: '2026-11-08',
      payeeName: 'Cabinet Audit & Fiscalité Haïti',
      vendorId: 'vend_11',
      amountCents: versCentimes(75_000),
      memo: 'Honoraires clôture annuelle',
      status: 'émis',
    },
    {
      id: 'chk_3',
      checkNumber: '00414',
      bankAccountId: 'ba_unibank',
      date: '2026-11-19',
      payeeName: 'Sécurité Vigile Plus S.A.',
      vendorId: 'vend_10',
      amountCents: versCentimes(48_000),
      memo: 'Gardiennage Novembre',
      status: 'émis',
    },
  ];

  // 6 Employés & 6 cycles de paie (Juin -> Novembre 2026)
  const employees: Employe[] = [
    {
      id: 'emp_1',
      code: 'EMP-01',
      firstName: 'Nadège',
      lastName: 'Jean-Louis',
      roleTitle: 'Directrice Financière & Comptable',
      department: 'Finance',
      email: 'nadege@caraibedist.ht',
      phone: '+509 3710-1122',
      nif: '004-112-881-0',
      hireDate: '2020-02-01',
      contractType: 'CDI',
      baseSalaryCents: versCentimes(135_000),
      transportAllowanceCents: versCentimes(12_000),
      paymentMethod: 'virement',
      bankAccountInfo: 'Unibank •••• 7741',
      leaveBalanceDays: 14,
      isActive: true,
    },
    {
      id: 'emp_2',
      code: 'EMP-02',
      firstName: 'Jean-Baptiste',
      lastName: 'Pierre',
      roleTitle: 'Responsable Commercial',
      department: 'Ventes',
      email: 'jb.pierre@caraibedist.ht',
      phone: '+509 3722-3344',
      nif: '005-224-990-3',
      hireDate: '2021-06-15',
      contractType: 'CDI',
      baseSalaryCents: versCentimes(95_000),
      transportAllowanceCents: versCentimes(10_000),
      paymentMethod: 'virement',
      bankAccountInfo: 'Unibank •••• 3319',
      leaveBalanceDays: 11,
      isActive: true,
    },
    {
      id: 'emp_3',
      code: 'EMP-03',
      firstName: 'Marie-Claire',
      lastName: 'Desir',
      roleTitle: 'Gestionnaire Achats & Stocks',
      department: 'Logistique',
      email: 'mc.desir@caraibedist.ht',
      phone: '+509 3841-5566',
      nif: '006-331-772-8',
      hireDate: '2022-03-01',
      contractType: 'CDI',
      baseSalaryCents: versCentimes(78_000),
      transportAllowanceCents: versCentimes(8_000),
      paymentMethod: 'virement',
      bankAccountInfo: 'Sogebank •••• 1204',
      leaveBalanceDays: 16,
      isActive: true,
    },
    {
      id: 'emp_4',
      code: 'EMP-04',
      firstName: 'Wilkens',
      lastName: 'Toussaint',
      roleTitle: 'Technicien Solaire & Réseau',
      department: 'Services',
      email: 'wilkens@caraibedist.ht',
      phone: '+509 3615-7788',
      nif: '007-441-120-5',
      hireDate: '2023-01-10',
      contractType: 'CDI',
      baseSalaryCents: versCentimes(68_000),
      transportAllowanceCents: versCentimes(8_000),
      paymentMethod: 'virement',
      bankAccountInfo: 'Unibank •••• 9912',
      leaveBalanceDays: 9,
      isActive: true,
    },
    {
      id: 'emp_5',
      code: 'EMP-05',
      firstName: 'Fabiola',
      lastName: 'Joseph',
      roleTitle: 'Caissière & Accueil Boutique',
      department: 'Ventes',
      email: 'fabiola@caraibedist.ht',
      phone: '+509 3490-8899',
      nif: '008-551-664-1',
      hireDate: '2024-04-01',
      contractType: 'CDI',
      baseSalaryCents: versCentimes(45_000),
      transportAllowanceCents: versCentimes(6_000),
      paymentMethod: 'especes',
      leaveBalanceDays: 12,
      isActive: true,
    },
    {
      id: 'emp_6',
      code: 'EMP-06',
      firstName: 'Roody',
      lastName: 'Alexandre',
      roleTitle: 'Chauffeur Livreur',
      department: 'Logistique',
      email: 'roody@caraibedist.ht',
      phone: '+509 3901-4455',
      nif: '009-662-331-7',
      hireDate: '2024-09-01',
      contractType: 'CDD',
      baseSalaryCents: versCentimes(42_000),
      transportAllowanceCents: versCentimes(6_000),
      paymentMethod: 'especes',
      leaveBalanceDays: 8,
      isActive: true,
    },
  ];

  const payRuns: CyclePaie[] = [];
  const moisPaie = [
    ['Juin 2026', '2026-06-30', '2026-06-01', '2026-06-30'],
    ['Juillet 2026', '2026-07-31', '2026-07-01', '2026-07-31'],
    ['Août 2026', '2026-08-31', '2026-08-01', '2026-08-31'],
    ['Septembre 2026', '2026-09-30', '2026-09-01', '2026-09-30'],
    ['Octobre 2026', '2026-10-31', '2026-10-01', '2026-10-31'],
    ['Novembre 2026', '2026-11-22', '2026-11-01', '2026-11-30'],
  ];

  moisPaie.forEach(([label, payDate, sDate, eDate], pmIdx) => {
    const runId = `pr_${pmIdx + 1}`;
    const payslips: BulletinPaie[] = employees.map((emp, eIdx) => {
      const overtime = eIdx >= 3 && pmIdx % 2 === 0 ? versCentimes(4_500) : 0;
      const bonus = pmIdx === 3 && eIdx === 1 ? versCentimes(15_000) : 0;
      const computed = calculerMontantsBulletinPaie({
        payRunId: runId,
        employeeId: emp.id,
        employeeName: `${emp.firstName} ${emp.lastName}`,
        periodLabel: label,
        baseSalaryCents: emp.baseSalaryCents,
        overtimeCents: overtime,
        bonusCents: bonus,
        allowanceCents: emp.transportAllowanceCents,
        status: pmIdx < 5 ? 'payé' : 'calculé',
      });
      return {
        ...computed,
        id: `ps_${pmIdx}_${eIdx}`,
      };
    });

    const isPaid = pmIdx < 5;
    const pr: CyclePaie = {
      id: runId,
      periodLabel: label,
      payDate,
      startDate: sDate,
      endDate: eDate,
      payslips,
      totalGrossCents: payslips.reduce((s, p) => s + p.grossSalaryCents, 0),
      totalNetCents: payslips.reduce((s, p) => s + p.netPayableCents, 0),
      totalEmployerCostCents: payslips.reduce((s, p) => s + p.totalEmployerCostCents, 0),
      status: isPaid ? 'payé' : 'validé',
      bankAccountId: isPaid ? 'ba_unibank' : undefined,
    };

    const prJe = comptabiliserCyclePaie({
      payRun: pr,
      bankAccount: isPaid ? bankAccounts[0] : undefined,
      accounts,
      periods: fiscalPeriods,
      entryNumber: prochainNumero('PA'),
      createdBy: 'Nadège Jean-Louis',
    });
    pr.journalEntryId = prJe.id;
    journalEntries.push(prJe);
    payRuns.push(pr);
  });

  const leaveRequests: DemandeConge[] = [
    {
      id: 'lv_1',
      employeeId: 'emp_4',
      type: 'annuel',
      startDate: '2026-12-14',
      endDate: '2026-12-18',
      daysCount: 5,
      reason: "Congés de fin d'année en famille",
      status: 'en_attente',
    },
    {
      id: 'lv_2',
      employeeId: 'emp_2',
      type: 'annuel',
      startDate: '2026-10-12',
      endDate: '2026-10-14',
      daysCount: 3,
      reason: 'Déplacement personnel Cap-Haïtien',
      status: 'approuvé',
    },
    {
      id: 'lv_3',
      employeeId: 'emp_5',
      type: 'maladie',
      startDate: '2026-11-04',
      endDate: '2026-11-05',
      daysCount: 2,
      reason: 'Consultation médicale',
      status: 'approuvé',
    },
  ];

  // 5 Projets + Feuilles de temps
  const projects: Projet[] = [
    {
      id: 'proj_1',
      code: 'PRJ-SOL-01',
      name: 'Centrale Solaire Hôtel Kinam (30 kW)',
      customerId: 'cust_1',
      startDate: '2026-07-01',
      endDate: '2026-12-15',
      budgetRevenueCents: versCentimes(1_850_000),
      budgetCostCents: versCentimes(1_120_000),
      hourlyRateCents: versCentimes(3_500),
      status: 'actif',
      progressPercent: 78,
      tasks: [
        { id: 'pt_1', title: 'Audit énergétique & schémas', assigneeName: 'Wilkens Toussaint', estimatedHours: 24, loggedHours: 22, status: 'terminée' },
        { id: 'pt_2', title: 'Installation panneaux & onduleurs', assigneeName: 'Wilkens Toussaint', estimatedHours: 60, loggedHours: 48, status: 'en_cours' },
        { id: 'pt_3', title: 'Tests de charge & mise en service', assigneeName: 'Jean-Baptiste Pierre', estimatedHours: 16, loggedHours: 4, status: 'à_faire' },
      ],
    },
    {
      id: 'proj_2',
      code: 'PRJ-RES-02',
      name: 'Déploiement Réseau & Wi-Fi Collège Saint-Louis',
      customerId: 'cust_2',
      startDate: '2026-08-15',
      endDate: '2026-11-30',
      budgetRevenueCents: versCentimes(620_000),
      budgetCostCents: versCentimes(340_000),
      hourlyRateCents: versCentimes(2_800),
      status: 'actif',
      progressPercent: 90,
      tasks: [
        { id: 'pt_4', title: 'Câblage Cat6 bâtiments A & B', assigneeName: 'Wilkens Toussaint', estimatedHours: 40, loggedHours: 38, status: 'terminée' },
        { id: 'pt_5', title: 'Configuration bornes Wi-Fi 6', assigneeName: 'Wilkens Toussaint', estimatedHours: 20, loggedHours: 16, status: 'en_cours' },
      ],
    },
    {
      id: 'proj_3',
      code: 'PRJ-ONG-03',
      name: 'Équipement Bureaux Fondation Espoir',
      customerId: 'cust_3',
      startDate: '2026-09-01',
      endDate: '2026-12-20',
      budgetRevenueCents: versCentimes(1_150_000),
      budgetCostCents: versCentimes(740_000),
      hourlyRateCents: versCentimes(3_200),
      status: 'actif',
      progressPercent: 55,
      tasks: [
        { id: 'pt_6', title: 'Livraison postes informatiques', assigneeName: 'Roody Alexandre', estimatedHours: 12, loggedHours: 12, status: 'terminée' },
        { id: 'pt_7', title: 'Paramétrage serveurs & sauvegardes', assigneeName: 'Wilkens Toussaint', estimatedHours: 30, loggedHours: 14, status: 'en_cours' },
      ],
    },
    {
      id: 'proj_4',
      code: 'PRJ-POS-04',
      name: 'Caisse & Inventaire Supermarché Delimart',
      customerId: 'cust_4',
      startDate: '2026-05-10',
      endDate: '2026-08-30',
      budgetRevenueCents: versCentimes(480_000),
      budgetCostCents: versCentimes(265_000),
      hourlyRateCents: versCentimes(3_000),
      status: 'terminé',
      progressPercent: 100,
      tasks: [
        { id: 'pt_8', title: 'Installation 6 caisses tactiles', assigneeName: 'Wilkens Toussaint', estimatedHours: 35, loggedHours: 34, status: 'terminée' },
      ],
    },
    {
      id: 'proj_5',
      code: 'PRJ-SEC-05',
      name: 'Vidéosurveillance Clinique Sainte-Marie',
      customerId: 'cust_6',
      startDate: '2026-10-15',
      endDate: '2027-01-15',
      budgetRevenueCents: versCentimes(540_000),
      budgetCostCents: versCentimes(310_000),
      hourlyRateCents: versCentimes(3_200),
      status: 'actif',
      progressPercent: 35,
      tasks: [
        { id: 'pt_9', title: 'Pose 12 caméras IP & NVR', assigneeName: 'Wilkens Toussaint', estimatedHours: 36, loggedHours: 14, status: 'en_cours' },
      ],
    },
  ];

  const timeEntries: SaisieTemps[] = [
    { id: 'te_1', projectId: 'proj_1', taskId: 'pt_2', employeeId: 'emp_4', date: '2026-11-18', hours: 7.5, hourlyRateCents: versCentimes(3_500), description: 'Raccordement armoire onduleurs 30 kW', isBillable: true, isBilled: false },
    { id: 'te_2', projectId: 'proj_1', taskId: 'pt_2', employeeId: 'emp_4', date: '2026-11-19', hours: 8, hourlyRateCents: versCentimes(3_500), description: 'Pose des batteries Lithium et mise à la terre', isBillable: true, isBilled: false },
    { id: 'te_3', projectId: 'proj_2', taskId: 'pt_5', employeeId: 'emp_4', date: '2026-11-20', hours: 6, hourlyRateCents: versCentimes(2_800), description: 'Paramétrage VLAN enseignants et élèves', isBillable: true, isBilled: false },
    { id: 'te_4', projectId: 'proj_3', taskId: 'pt_7', employeeId: 'emp_2', date: '2026-11-21', hours: 4, hourlyRateCents: versCentimes(3_200), description: 'Suivi recette et formation utilisateurs', isBillable: true, isBilled: false },
    { id: 'te_5', projectId: 'proj_5', taskId: 'pt_9', employeeId: 'emp_4', date: '2026-11-21', hours: 5.5, hourlyRateCents: versCentimes(3_200), description: 'Tirage câbles aile pédiatrie', isBillable: true, isBilled: false },
  ];

  const budgets: LigneBudget[] = [
    { id: 'bdg_1', fiscalYear: '2026-2027', accountId: 'acc_4100', monthlyAmountsCents: Array(12).fill(versCentimes(1_450_000)) },
    { id: 'bdg_2', fiscalYear: '2026-2027', accountId: 'acc_4120', monthlyAmountsCents: Array(12).fill(versCentimes(580_000)) },
    { id: 'bdg_3', fiscalYear: '2026-2027', accountId: 'acc_5100', monthlyAmountsCents: Array(12).fill(versCentimes(820_000)) },
    { id: 'bdg_4', fiscalYear: '2026-2027', accountId: 'acc_6110', monthlyAmountsCents: Array(12).fill(versCentimes(185_000)) },
    { id: 'bdg_5', fiscalYear: '2026-2027', accountId: 'acc_6120', monthlyAmountsCents: Array(12).fill(versCentimes(95_000)) },
    { id: 'bdg_6', fiscalYear: '2026-2027', accountId: 'acc_6410', monthlyAmountsCents: Array(12).fill(versCentimes(525_000)) },
  ];

  const taxDeclarations: DeclarationTaxe[] = [
    {
      id: 'td_1',
      periodLabel: 'Août 2026',
      startDate: '2026-08-01',
      endDate: '2026-08-31',
      dueDate: '2026-09-15',
      taxableSalesCents: versCentimes(1_620_000),
      tcaCollectedCents: versCentimes(162_000),
      taxablePurchasesCents: versCentimes(710_000),
      tcaDeductibleCents: versCentimes(71_000),
      withholdingCents: versCentimes(11_400),
      acomptesVersesCents: 0,
      netPayableCents: versCentimes(102_400),
      status: 'payée',
      filedAt: '2026-09-12',
      paidAt: '2026-09-14',
    },
    {
      id: 'td_2',
      periodLabel: 'Septembre 2026',
      startDate: '2026-09-01',
      endDate: '2026-09-30',
      dueDate: '2026-10-15',
      taxableSalesCents: versCentimes(1_790_000),
      tcaCollectedCents: versCentimes(179_000),
      taxablePurchasesCents: versCentimes(820_000),
      tcaDeductibleCents: versCentimes(82_000),
      withholdingCents: versCentimes(9_800),
      acomptesVersesCents: 0,
      netPayableCents: versCentimes(106_800),
      status: 'payée',
      filedAt: '2026-10-11',
      paidAt: '2026-10-13',
    },
    {
      id: 'td_3',
      periodLabel: 'Octobre 2026',
      startDate: '2026-10-01',
      endDate: '2026-10-31',
      dueDate: '2026-11-15',
      taxableSalesCents: versCentimes(1_540_000),
      tcaCollectedCents: versCentimes(154_000),
      taxablePurchasesCents: versCentimes(690_000),
      tcaDeductibleCents: versCentimes(69_000),
      withholdingCents: versCentimes(8_500),
      acomptesVersesCents: 0,
      netPayableCents: versCentimes(93_500),
      status: 'préparée',
    },
  ];

  // Reconstituer le stock initial exact (stock final souhaité + quantités vendues)
  const stockOuvertureCentimes = products.reduce(
    (s, p) =>
      s +
      (p.trackInventory
        ? (p.stockQty + (quantitesVenduesParProduit.get(p.id) || 0)) * p.purchaseCostCents
        : 0),
    0
  );
  const totalActifsOuverture =
    tresorerieOuvertureHtg + banqueOuvertureUsdBase + stockOuvertureCentimes;
  const capitalInitial = totalActifsOuverture - empruntInitial - reservesInitiales;

  const ecritureOuverture = construireEcritureValidee({
    entryNumber: numeroOuverture,
    date: '2025-05-01',
    journal: 'AN',
    reference: 'OUV-2025',
    memo: "Bilan d'ouverture — Reprise des soldes initiaux",
    lines: [
      { id: 'ov1', accountId: 'acc_1110', accountCode: '1110', accountName: 'Unibank HTG', description: 'Solde initial Unibank', debitCents: bankAccounts[0].openingBalanceCents, creditCents: 0, currency: 'HTG' },
      { id: 'ov2', accountId: 'acc_1120', accountCode: '1120', accountName: 'Sogebank USD', description: 'Solde initial Sogebank USD (18 500 $ @ 130)', debitCents: banqueOuvertureUsdBase, creditCents: 0, currency: 'USD', foreignAmountCents: bankAccounts[1].openingBalanceCents, exchangeRate: 130 },
      { id: 'ov3', accountId: 'acc_1130', accountCode: '1130', accountName: 'Caisse Principale', description: 'Solde initial caisse', debitCents: bankAccounts[2].openingBalanceCents, creditCents: 0, currency: 'HTG' },
      { id: 'ov4', accountId: 'acc_1300', accountCode: '1300', accountName: 'Stocks de marchandises', description: 'Valorisation stock initial', debitCents: stockOuvertureCentimes, creditCents: 0, currency: 'HTG' },
      { id: 'ov5', accountId: 'acc_2510', accountCode: '2510', accountName: 'Emprunts bancaires LT', description: "Emprunt d'équipement", debitCents: 0, creditCents: empruntInitial, currency: 'HTG' },
      { id: 'ov6', accountId: 'acc_3200', accountCode: '3200', accountName: 'Réserves & report à nouveau', description: 'Réserves antérieures', debitCents: 0, creditCents: reservesInitiales, currency: 'HTG' },
      { id: 'ov7', accountId: 'acc_3100', accountCode: '3100', accountName: 'Capital social libéré', description: 'Capital social', debitCents: 0, creditCents: capitalInitial, currency: 'HTG' },
    ],
    sourceType: 'ecriture_manuelle',
    createdBy: 'Direction Financière',
    periods: fiscalPeriods,
  });
  journalEntries.unshift(ecritureOuverture);

  inventoryMovements.unshift({
    id: 'im_ouv_1',
    date: '2025-05-01',
    productId: 'prod_1',
    type: 'entrée',
    qty: products[0].stockQty + (quantitesVenduesParProduit.get(products[0].id) || 0),
    unitCostCents: products[0].purchaseCostCents,
    totalCostCents:
      (products[0].stockQty + (quantitesVenduesParProduit.get(products[0].id) || 0)) *
      products[0].purchaseCostCents,
    reference: 'OUV-2025',
    reason: "Stock d'ouverture initial",
    journalEntryId: ecritureOuverture.id,
  });

  const attachments: PieceJointe[] = [
    { id: 'att_1', fileName: 'Facture_EDH_Nov2026.pdf', fileType: 'application/pdf', sizeBytes: 248_900, fiscalYear: '2026-2027', uploadedAt: '2026-11-12T10:15:00Z', uploadedBy: 'Marie-Claire Desir', linkedType: 'depense', linkedId: 'exp_290', linkedLabel: 'DEP-2026-0290', extractedVendor: "Électricité d'Haïti (EDH)", extractedDate: '2026-11-12', extractedAmountCents: versCentimes(32_800), extractedTaxCents: versCentimes(3_280) },
    { id: 'att_2', fileName: 'Recu_TotalEnergies_Carburant.jpg', fileType: 'image/jpeg', sizeBytes: 412_300, fiscalYear: '2026-2027', uploadedAt: '2026-11-16T14:30:00Z', uploadedBy: 'Roody Alexandre', linkedType: 'depense', linkedId: 'exp_295', linkedLabel: 'DEP-2026-0295', extractedVendor: 'TotalEnergies Haïti', extractedDate: '2026-11-16', extractedAmountCents: versCentimes(12_400), extractedTaxCents: versCentimes(1_127) },
    { id: 'att_3', fileName: 'Contrat_Bail_Entrepot_Delmas.pdf', fileType: 'application/pdf', sizeBytes: 1_120_000, fiscalYear: '2025-2026', uploadedAt: '2025-10-05T09:00:00Z', uploadedBy: 'Nadège Jean-Louis', linkedType: 'facture_fournisseur', linkedId: 'bill_90', linkedLabel: 'FFR-2026-0090' },
    { id: 'att_4', fileName: 'Attestation_Quitus_Fiscal_DGI_2026.pdf', fileType: 'application/pdf', sizeBytes: 385_000, fiscalYear: '2026-2027', uploadedAt: '2026-10-18T11:45:00Z', uploadedBy: 'Nadège Jean-Louis' },
  ];

  const integrations: IntegrationExterne[] = [
    { id: 'int_unibank', name: 'Unibank Direct Entreprise (Simulé)', category: 'banque', description: 'Synchronisation quotidienne des relevés HTG/USD et virements.', status: 'connectée', lastSyncAt: '2026-11-22T09:15:00Z', syncLogs: [{ date: '2026-11-22T09:15:00Z', message: '14 nouvelles lignes importées sans erreur (simulation).', status: 'succès' }] },
    { id: 'int_moncash', name: 'MonCash Business API (Simulé)', category: 'paiement_mobile', description: 'Encaissement des factures par lien MonCash et rapprochement automatique.', status: 'connectée', lastSyncAt: '2026-11-22T08:40:00Z', syncLogs: [{ date: '2026-11-22T08:40:00Z', message: '3 règlements clients vérifiés.', status: 'succès' }] },
    { id: 'int_natcash', name: 'NatCash Pro (Simulé)', category: 'paiement_mobile', description: 'Paiements mobiles Natcom pour ventes au comptoir.', status: 'déconnectée', syncLogs: [] },
    { id: 'int_stripe', name: 'Passerelle Carte Internationale USD (Simulé)', category: 'passerelle', description: 'Règlement en ligne Visa/Mastercard sur liens de facture partagés.', status: 'connectée', lastSyncAt: '2026-11-21T18:00:00Z', syncLogs: [{ date: '2026-11-21T18:00:00Z', message: 'Passerelle active en mode démonstration.', status: 'info' }] },
    { id: 'int_shopify', name: 'Boutique en ligne & Catalogue Web (Simulé)', category: 'ecommerce', description: 'Import automatique des commandes et mise à jour des stocks.', status: 'déconnectée', syncLogs: [] },
    { id: 'int_mailer', name: 'Serveur Courriel Facturation (Simulé)', category: 'courriel', description: "Envoi des factures, devis et relances avec suivi d'ouverture.", status: 'connectée', lastSyncAt: '2026-11-22T09:00:00Z', syncLogs: [{ date: '2026-11-22T09:00:00Z', message: '5 relances automatiques programmées.', status: 'info' }] },
    { id: 'int_expert', name: 'Portail Expert-Comptable & DGI (Simulé)', category: 'comptable', description: 'Export FEC / Grand livre certifié et annexes fiscales TCA.', status: 'connectée', lastSyncAt: '2026-11-20T16:10:00Z', syncLogs: [{ date: '2026-11-20T16:10:00Z', message: 'Dossier de révision partagé avec Cabinet Audit & Fiscalité.', status: 'succès' }] },
  ];

  const users: CompteUtilisateur[] = [
    { id: 'usr_1', name: 'Nadège Jean-Louis', username: 'nadege', email: 'nadege@caraibedist.ht', role: 'Propriétaire', twoFactorEnabled: true, lastLoginAt: '2026-11-22T08:30:00Z', isActive: true, approvalLimitCents: versCentimes(10_000_000) },
    { id: 'usr_2', name: 'Jean-Baptiste Pierre', username: 'jb.pierre', email: 'jb.pierre@caraibedist.ht', role: 'Gestionnaire de ventes', twoFactorEnabled: true, lastLoginAt: '2026-11-22T09:05:00Z', isActive: true, approvalLimitCents: versCentimes(100_000) },
    { id: 'usr_3', name: 'Marie-Claire Desir', username: 'mc.desir', email: 'mc.desir@caraibedist.ht', role: "Gestionnaire d'achats", twoFactorEnabled: false, lastLoginAt: '2026-11-21T17:45:00Z', isActive: true, approvalLimitCents: versCentimes(50_000) },
    { id: 'usr_4', name: 'Fabiola Joseph', username: 'fabiola', email: 'fabiola@caraibedist.ht', role: 'Caissier', twoFactorEnabled: false, lastLoginAt: '2026-11-22T08:15:00Z', isActive: true, approvalLimitCents: versCentimes(25_000) },
    { id: 'usr_5', name: 'Me Réginald Saint-Cyr (CPA)', username: 'r.saintcyr', email: 'r.saintcyr@auditfiscal.ht', role: 'Comptable externe', twoFactorEnabled: true, lastLoginAt: '2026-11-20T15:20:00Z', isActive: true },
  ];

  const invitations: InvitationUtilisateur[] = [
    {
      id: 'inv_demo_1',
      code: 'INV-CARAIBE-2026',
      email: 's.toussaint@cabinet-ht.com',
      recipientName: 'Sébastien Toussaint',
      role: 'Comptable',
      companyId: settings.id,
      companyName: settings.name,
      invitedByName: 'Nadège Jean-Louis',
      createdAt: '2026-11-20T10:00:00Z',
      expiresAt: '2026-12-20T23:59:59Z',
      status: 'en_attente',
    },
  ];

  const auditLogs: JournalAudit[] = Array.from({ length: 48 }, (_, idx) => {
    const u = users[idx % users.length];
    const actions: JournalAudit['action'][] = [
      'création',
      'validation',
      'modification',
      'connexion',
      'verrouillage',
    ];
    const act = actions[idx % actions.length];
    return {
      id: `aud_${idx + 1}`,
      timestamp: `2026-11-${String(Math.max(1, 22 - (idx % 20))).padStart(2, '0')}T${String(9 + (idx % 8)).padStart(2, '0')}:${String((idx * 13) % 60).padStart(2, '0')}:00Z`,
      userId: u.id,
      userName: u.name,
      userRole: u.role,
      action: act,
      entityType:
        idx % 3 === 0 ? 'Facture client' : idx % 3 === 1 ? 'Écriture comptable' : 'Dépense',
      entityId: `ent_${idx + 1}`,
      entityLabel:
        idx % 3 === 0 ? `FAC-2026-${String(120 + idx).padStart(4, '0')}` : `JE-${100 + idx}`,
      beforeSummary: act === 'modification' ? 'Statut : Brouillon' : undefined,
      afterSummary:
        act === 'modification'
          ? 'Statut : Envoyée et comptabilisée'
          : 'Opération validée en partie double',
    };
  });

  const accountantChecklist: TacheRevisionComptable[] = [
    { id: 'ac_1', category: 'Trésorerie', title: 'Clôturer le rapprochement Unibank HTG de Novembre 2026', isCompleted: false, assignedTo: 'Nadège Jean-Louis', dueDate: '2026-11-30' },
    { id: 'ac_2', category: 'Fiscalité', title: "Valider et déposer la déclaration TCA d'Octobre 2026", isCompleted: false, assignedTo: 'Me Réginald Saint-Cyr (CPA)', dueDate: '2026-11-25' },
    { id: 'ac_3', category: 'Immobilisations', title: 'Vérifier le tableau des dotations aux amortissements 2025-2026', isCompleted: true, assignedTo: 'Me Réginald Saint-Cyr (CPA)', dueDate: '2026-10-15' },
    { id: 'ac_4', category: 'Clients', title: 'Relancer les factures en retard > 60 jours et évaluer provisions', isCompleted: false, assignedTo: 'Jean-Baptiste Pierre', dueDate: '2026-11-28' },
    { id: 'ac_5', category: 'Clôture', title: "Verrouiller l'exercice 2025-2026 après écritures de régularisation", isCompleted: false, assignedTo: 'Me Réginald Saint-Cyr (CPA)', dueDate: '2026-12-15' },
  ];

  const accountantComments: CommentaireComptable[] = [
    {
      id: 'acm_1',
      targetType: 'Facture fournisseur',
      targetId: 'bill_94',
      targetLabel: 'FFR-2026-0094',
      authorName: 'Me Réginald Saint-Cyr (CPA)',
      createdAt: '2026-11-20T15:40:00Z',
      message: "Merci de joindre l'attestation de retenue à la source de 2 % sur cette prestation.",
      isResolved: false,
    },
    {
      id: 'acm_2',
      targetType: 'Compte comptable',
      targetId: 'acc_1120',
      targetLabel: '1120 — Sogebank USD',
      authorName: 'Me Réginald Saint-Cyr (CPA)',
      createdAt: '2026-11-19T11:10:00Z',
      message: 'Penser à lancer la réévaluation de fin de mois au taux BRH du 30 novembre.',
      isResolved: true,
    },
  ];

  // Verrouiller l'exercice passé 2024-2025 après génération des écritures historiques
  fiscalPeriods[0].isLocked = true;
  fiscalPeriods[0].lockedAt = '2025-11-15T17:00:00Z';
  fiscalPeriods[0].lockedBy = 'Me Réginald Saint-Cyr (CPA)';

  // Sceller les chaînes de hachage SHA-256 (écritures & piste d'audit)
  const ecrituresScellees = scellerChaineEcritures(journalEntries);
  const auditScelle = scellerChaineAudit(
    [...auditLogs].sort((a, b) => a.timestamp.localeCompare(b.timestamp))
  ).reverse();

  const locations: Etablissement[] = [
    { id: 'loc_pap', code: 'SUC-PAP', name: 'Siège Pétion-Ville', city: 'Port-au-Prince', address: '42, Rue Panaméricaine', isDefault: true, isActive: true },
    { id: 'loc_cap', code: 'SUC-CAP', name: 'Succursale Cap-Haïtien', city: 'Cap-Haïtien', address: 'Boulevard du Cap', isDefault: false, isActive: true },
  ];

  const warehouses: Entrepot[] = [
    { id: 'wh_delmas', code: 'ENT-DEL', name: 'Entrepôt Central Delmas 33', locationId: 'loc_pap', city: 'Delmas', isDefault: true, isActive: true },
    { id: 'wh_cap', code: 'ENT-CAP', name: 'Dépôt Nord Cap-Haïtien', locationId: 'loc_cap', city: 'Cap-Haïtien', isDefault: false, isActive: true },
  ];

  const customFieldDefs: DefinitionChampPersonnalise[] = [
    { id: 'cf_1', key: 'bon_livraison_ref', label: 'N° Bordereau / Chauffeur', entityScope: 'facture', fieldType: 'texte', isActive: true },
    { id: 'cf_2', key: 'numero_marche', label: 'Référence Marché / Contrat', entityScope: 'tous', fieldType: 'texte', isActive: true },
    { id: 'cf_3', key: 'mode_expedition', label: "Canal d'expédition", entityScope: 'facture', fieldType: 'liste', options: ['Retrait comptoir', 'Livraison Port-au-Prince', 'Fret province'], isActive: true },
  ];

  const creerLigneRecurrente = (p: {
    id: string;
    description: string;
    quantity: number;
    unitPriceCents: number;
    taxRatePercent: number;
    taxRateId: string;
    accountId: string;
  }) => {
    const calc = calculerLigneDocument({
      quantity: p.quantity,
      unitPriceCents: p.unitPriceCents,
      discountPercent: 0,
      taxRatePercent: p.taxRatePercent,
    });
    return {
      id: p.id,
      description: p.description,
      quantity: p.quantity,
      unitPriceCents: p.unitPriceCents,
      discountPercent: 0,
      taxRateId: p.taxRateId,
      accountId: p.accountId,
      subtotalCents: calc.subtotalCents,
      taxCents: calc.taxCents,
      totalCents: calc.totalCents,
    };
  };

  const recurringTemplates: ModeleRecurrent[] = [
    {
      id: 'rec_1',
      name: 'Maintenance mensuelle — Hôtel Kinam',
      docCategory: 'facture',
      frequency: 'mensuel',
      nextRunDate: '2026-11-22',
      autoPost: false,
      status: 'actif',
      contactId: customers[0]?.id,
      contactName: customers[0]?.name,
      currency: 'HTG',
      exchangeRate: 1,
      lines: [
        creerLigneRecurrente({
          id: 'rl_1',
          description: 'Contrat mensuel infogérance & maintenance onduleurs',
          quantity: 1,
          unitPriceCents: versCentimes(45_000),
          taxRatePercent: 10,
          taxRateId: 'tax_tca10',
          accountId: 'acc_4120',
        }),
      ],
      memo: 'Facturation mensuelle contrat infogérance',
      occurrencesGenerated: 4,
      lastRunAt: '2026-10-22',
    },
    {
      id: 'rec_2',
      name: 'Loyer mensuel entrepôt Delmas',
      docCategory: 'facture_fournisseur',
      frequency: 'mensuel',
      nextRunDate: '2026-12-01',
      autoPost: false,
      status: 'actif',
      contactId: vendors[4]?.id,
      contactName: vendors[4]?.name,
      currency: 'USD',
      exchangeRate: 131.5,
      lines: [
        creerLigneRecurrente({
          id: 'rl_2',
          description: 'Loyer mensuel entrepôt Delmas',
          quantity: 1,
          unitPriceCents: versCentimes(1_450),
          taxRatePercent: 0,
          taxRateId: 'tax_exo',
          accountId: 'acc_6110',
        }),
      ],
      memo: 'Loyer mensuel contractuel USD',
      occurrencesGenerated: 6,
      lastRunAt: '2026-11-01',
    },
    {
      id: 'rec_3',
      name: 'Abonnement Fibre Digicel Business',
      docCategory: 'depense',
      frequency: 'mensuel',
      nextRunDate: '2026-11-22',
      autoPost: true,
      status: 'actif',
      contactId: vendors[1]?.id,
      contactName: vendors[1]?.name,
      currency: 'HTG',
      exchangeRate: 1,
      bankAccountId: bankAccounts[0].id,
      lines: [
        creerLigneRecurrente({
          id: 'rl_3',
          description: 'Fibre optique professionnelle',
          quantity: 1,
          unitPriceCents: versCentimes(18_500),
          taxRatePercent: 10,
          taxRateId: 'tax_tca10',
          accountId: 'acc_6130',
        }),
      ],
      memo: 'Prélèvement mensuel fibre optique',
      occurrencesGenerated: 11,
      lastRunAt: '2026-10-22',
    },
  ];

  const purchaseOrders: BonCommandeAchat[] = [
    {
      id: 'po_1',
      number: 'BC-2026-0018',
      vendorId: vendors[5].id,
      warehouseId: 'wh_delmas',
      locationId: 'loc_pap',
      date: '2026-11-18',
      expectedDate: '2026-11-28',
      currency: 'HTG',
      exchangeRate: 1,
      lines: [
        {
          id: 'pol_1',
          productId: products[0].id,
          description: products[0].name,
          qtyOrdered: 6,
          qtyReceived: 0,
          unitCostCents: products[0].purchaseCostCents,
          taxRateId: 'tax_tca10',
          accountId: 'acc_1300',
        },
        {
          id: 'pol_2',
          productId: products[1].id,
          description: products[1].name,
          qtyOrdered: 4,
          qtyReceived: 0,
          unitCostCents: products[1].purchaseCostCents,
          taxRateId: 'tax_tca10',
          accountId: 'acc_1300',
        },
      ],
      subtotalCents: 6 * products[0].purchaseCostCents + 4 * products[1].purchaseCostCents,
      taxTotalCents: Math.round(
        (6 * products[0].purchaseCostCents + 4 * products[1].purchaseCostCents) * 0.1
      ),
      totalCents: Math.round(
        (6 * products[0].purchaseCostCents + 4 * products[1].purchaseCostCents) * 1.1
      ),
      status: 'envoyé',
      notes: 'Réapprovisionnement informatique & solaire Q1.',
      createdAt: '2026-11-18T10:00:00Z',
    },
  ];

  const goodsReceipts: ReceptionMarchandise[] = [];

  const deferredSchedules: CalendrierEtalement[] = [
    construireCalendrierEtalement({
      code: 'ETA-PCA-01',
      kind: 'produit_constate_avance',
      label: 'Contrat maintenance annuel ONG Santé Nord (12 mois)',
      sourceDocNumber: 'FAC-2026-0148',
      totalAmountCents: versCentimes(240_000),
      startDate: '2026-11-01',
      monthsCount: 12,
      balanceAccountId: 'acc_4870',
      recognitionAccountId: 'acc_4120',
    }),
    construireCalendrierEtalement({
      code: 'ETA-CCA-02',
      kind: 'charge_constatee_avance',
      label: 'Prime assurance flotte & entrepôt (12 mois)',
      sourceDocNumber: 'FFR-2026-0092',
      totalAmountCents: versCentimes(180_000),
      startDate: '2026-11-01',
      monthsCount: 12,
      balanceAccountId: 'acc_4860',
      recognitionAccountId: 'acc_6160',
    }),
  ];

  const workflowRules: RegleAutomatisation[] = [
    {
      id: 'wf_1',
      name: 'Relance factures échues depuis 7+ jours',
      trigger: 'facture_retard_jours',
      thresholdValue: 7,
      actionLabel: 'Préparer relance courriel client',
      notifyEmail: 'recouvrement@caraibedist.ht',
      isActive: true,
    },
    {
      id: 'wf_2',
      name: 'Alerte stock critique sous seuil de réapprovisionnement',
      trigger: 'stock_sous_seuil',
      thresholdValue: 1,
      actionLabel: 'Générer bon de commande fournisseur',
      notifyEmail: 'achats@caraibedist.ht',
      isActive: true,
    },
    {
      id: 'wf_3',
      name: 'Approbation direction pour factures fournisseurs ≥ 50 000 HTG',
      trigger: 'depense_seuil_approbation',
      thresholdValue: versCentimes(50_000),
      actionLabel: 'Exiger validation Direction Financière',
      notifyEmail: 'nadege@caraibedist.ht',
      isActive: true,
    },
    {
      id: 'wf_4',
      name: 'Échéances de transactions récurrentes prêtes à générer',
      trigger: 'echeance_recurrente',
      thresholdValue: 0,
      actionLabel: 'Générer les écritures / factures dues',
      isActive: true,
    },
  ];

  const expenseClaims: NoteFraisEmploye[] = [
    {
      id: 'ec_1',
      number: 'NDF-2026-014',
      employeeId: employees[0].id,
      employeeName: `${employees[0].firstName} ${employees[0].lastName}`,
      date: '2026-11-19',
      categoryAccountId: 'acc_6150',
      taxRateId: 'tax_tca10',
      projectId: projects[0]?.id,
      description: 'Déplacement client Cap-Haïtien & carburant mission',
      subtotalCents: versCentimes(14_000),
      taxCents: versCentimes(1_400),
      totalCents: versCentimes(15_400),
      status: 'soumise',
    },
    {
      id: 'ec_2',
      number: 'NDF-2026-015',
      employeeId: employees[1].id,
      employeeName: `${employees[1].firstName} ${employees[1].lastName}`,
      date: '2026-11-21',
      categoryAccountId: 'acc_6140',
      taxRateId: 'tax_exo',
      description: "Outillage d'intervention urgence site Pétion-Ville",
      subtotalCents: versCentimes(6_800),
      taxCents: 0,
      totalCents: versCentimes(6_800),
      status: 'soumise',
    },
  ];

  const savedReports: VueRapportEnregistree[] = [
    {
      id: 'rep_1',
      name: 'Résultat exercice 2026-2027 vs N-1 (% CA)',
      reportTab: 'resultat',
      startDate: '2026-10-01',
      endDate: '2026-11-22',
      comparePrior: true,
      showPercentOfRevenue: true,
      createdAt: '2026-11-15T09:00:00Z',
    },
    {
      id: 'rep_2',
      name: 'Bilan synthétique au 22 novembre 2026',
      reportTab: 'bilan',
      startDate: '2025-10-01',
      endDate: '2026-11-22',
      comparePrior: false,
      createdAt: '2026-11-20T14:30:00Z',
    },
  ];

  const nowDemoIso = new Date().toISOString();
  const planProDemo = trouverPlanParCode(construirePlansAbonnementParDefaut(nowDemoIso), 'pro')!;
  const finDemoIso = ajouterMoisIso(nowDemoIso, 1);
  const subscriptionDemo: AbonnementEntreprise = {
    id: 'sub_comp_caraibe',
    companyId: 'comp_caraibe',
    planCode: planProDemo.code,
    planNameSnapshot: planProDemo.name,
    status: 'actif',
    modality: 'achat',
    billingCycle: 'mensuel',
    unitPriceCentsSnapshot: planProDemo.monthlyPriceCents,
    currencySnapshot: planProDemo.currency,
    trialDaysSnapshot: 0,
    startedAt: '2026-10-01T08:00:00.000Z',
    trialStartAt: null,
    trialEndAt: null,
    currentPeriodStart: nowDemoIso,
    currentPeriodEnd: finDemoIso,
    nextBillingAt: finDemoIso,
    autoRenew: true,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    expirationNotifiedAt: null,
    updatedAt: nowDemoIso,
  };

  return {
    settings,
    subscription: subscriptionDemo,
    payments: [],
    subscriptionHistory: [
      {
        id: 'subh_demo_1',
        companyId: 'comp_caraibe',
        subscriptionId: 'sub_comp_caraibe',
        action: 'creation',
        newPlanCode: planProDemo.code,
        newStatus: 'actif',
        newCycle: 'mensuel',
        amountCents: planProDemo.monthlyPriceCents,
        currency: planProDemo.currency,
        actorName: 'Nadège Jean-Louis',
        reason: 'Dossier de démonstration principal initialisé en Pro PME',
        createdAt: '2026-10-01T08:00:00.000Z',
      },
    ],
    accounts,
    journalEntries: ecrituresScellees,
    fiscalPeriods,
    taxRates,
    taxDeclarations,
    customers,
    vendors,
    products,
    inventoryMovements: [...inventoryMovements].reverse().slice(0, 40),
    salesDocuments,
    customerPayments,
    purchaseDocuments,
    vendorPayments,
    bankAccounts,
    bankTransactions,
    bankRules,
    bankReconciliations,
    checks,
    employees,
    payRuns,
    leaveRequests,
    projects,
    timeEntries,
    fixedAssets,
    budgets,
    costCenters,
    locations,
    warehouses,
    customFieldDefs,
    recurringTemplates,
    purchaseOrders,
    goodsReceipts,
    deferredSchedules,
    workflowRules,
    expenseClaims,
    savedReports,
    attachments,
    integrations,
    users,
    invitations,
    auditLogs: auditScelle,
    exchangeRates,
    accountantChecklist,
    accountantComments,
    crmOpportunities: [
      {
        id: 'opp_demo_1',
        code: 'OPP-2026-001',
        title: 'Renouvellement annuel fournitures & équipement',
        customerId: customers[0]?.id,
        prospectName: customers[0]?.name || 'Hôtel Montana',
        prospectEmail: customers[0]?.email,
        prospectPhone: customers[0]?.phone,
        stage: 'negociation',
        estimatedAmountCents: 48500000,
        currency: 'HTG',
        probabilityPercent: 75,
        expectedCloseDate: '2026-12-10',
        notes: 'Proposition commerciale validée par le service achats.',
        createdAt: '2026-11-10T09:00:00Z',
      },
      {
        id: 'opp_demo_2',
        code: 'OPP-2026-002',
        title: 'Contrat cadre logistique Q1 2027',
        prospectName: 'Clinique Espoir Delmas',
        prospectEmail: 'achats@cliniqueespoir.ht',
        prospectPhone: '+509 3712-4400',
        stage: 'offre_envoyee',
        estimatedAmountCents: 32000000,
        currency: 'HTG',
        probabilityPercent: 55,
        expectedCloseDate: '2026-12-20',
        notes: 'Offre tarifaire envoyée suite à démonstration.',
        createdAt: '2026-11-18T14:00:00Z',
      },
    ],
    crmContracts: [
      {
        id: 'ctr_demo_1',
        number: 'CTR-2026-001',
        title: 'Contrat d’approvisionnement mensuel',
        customerId: customers[0]?.id || 'cust_1',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        valueCents: 120000000,
        currency: 'HTG',
        billingFrequency: 'mensuel',
        autoRenew: true,
        status: 'a_renouveler',
        notes: 'Révision annuelle prévue avant le 15 décembre.',
        createdAt: '2026-01-02T08:00:00Z',
      },
    ],
    customerReviews: [
      {
        id: 'rev_demo_1',
        customerId: customers[0]?.id || 'cust_1',
        customerName: customers[0]?.name || 'Client Référence',
        rating: 5,
        comment: 'Livraisons ponctuelles et facturation claire avec suivi TCA conforme.',
        source: 'portail',
        date: '2026-11-15',
        isPublished: true,
      },
    ],
    internalTasks: [
      {
        id: 'tsk_demo_1',
        title: 'Relancer les factures échues > 30 jours',
        description: 'Envoyer les relevés de situation PDF aux clients concernés.',
        priority: 'haute',
        dueDate: '2026-11-28',
        assigneeName: 'Nadège Jean-Louis',
        linkedType: 'client',
        linkedLabel: 'Balance âgée clients',
        status: 'à_faire',
        createdAt: '2026-11-20T09:00:00Z',
      },
      {
        id: 'tsk_demo_2',
        title: 'Préparer la remise de chèques en banque',
        description: 'Regrouper les chèques reçus au comptoir pour dépôt BNC.',
        priority: 'normale',
        dueDate: '2026-11-25',
        assigneeName: 'Jean-Baptiste Pierre',
        linkedType: 'general',
        linkedLabel: 'Trésorerie',
        status: 'en_cours',
        createdAt: '2026-11-21T10:30:00Z',
      },
    ],
  };
}
