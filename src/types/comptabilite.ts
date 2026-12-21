// ============================================================================
// TYPES CENTRAUX — CLAIRLIVRE (COMPTABILITÉ EN PARTIE DOUBLE & GESTION PME)
// NOTE : Les clés d'objets sérialisées dans le stockage local et les exports JSON
// restent stables afin de préserver la rétrocompatibilité des sauvegardes.
// ============================================================================

export type CodeDevise = string;
export type CodeLangue = 'fr' | 'en' | 'ht' | 'es';
export type FormatDatePreference = 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD';

export type TypeCompte =
  | 'actif_courant'
  | 'actif_immobilise'
  | 'banque_caisse'
  | 'creances_clients'
  | 'stocks'
  | 'passif_courant'
  | 'dettes_fournisseurs'
  | 'dettes_fiscales_sociales'
  | 'passif_non_courant'
  | 'capitaux_propres'
  | 'produits'
  | 'cout_ventes'
  | 'charges_exploitation'
  | 'charges_financieres'
  | 'autres_produits_charges';

export type NatureCompte = 'actif' | 'passif' | 'capitaux' | 'produits' | 'charges';

export interface CompteComptable {
  id: string;
  code: string;
  name: string;
  type: TypeCompte;
  nature: NatureCompte;
  normalBalance: 'debit' | 'credit';
  parentCode?: string;
  currency: CodeDevise;
  isActive: boolean;
  isSystem?: boolean;
  description?: string;
}

export type CodeJournal = 'VE' | 'AC' | 'BQ' | 'OD' | 'PA' | 'IM' | 'AN';

export type TypeSourceEcriture =
  | 'facture_vente'
  | 'note_credit'
  | 'recu_vente'
  | 'encaissement'
  | 'facture_fournisseur'
  | 'depense'
  | 'avoir_fournisseur'
  | 'paiement_fournisseur'
  | 'reception_commande'
  | 'ventilation_bancaire'
  | 'virement'
  | 'paie'
  | 'note_frais_employe'
  | 'remboursement_employe'
  | 'amortissement'
  | 'cession_immobilisation'
  | 'ajustement_stock'
  | 'assemblage_kit'
  | 'etalement_differe'
  | 'declaration_taxe'
  | 'ecriture_manuelle'
  | 'reevaluation_change'
  | 'extourne'
  | 'remboursement_client'
  | 'remboursement_fournisseur'
  | 'depot_bancaire';

export interface LigneEcriture {
  id: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  description: string;
  debitCents: number; // Montant exact en unité mineure dans la devise de base de l'entreprise
  creditCents: number;
  currency: CodeDevise;
  foreignAmountCents?: number;
  exchangeRate?: number;
  contactId?: string;
  contactName?: string;
  costCenterId?: string;
  locationId?: string;
  projectId?: string;
  taxRateId?: string;
}

export interface EcritureComptable {
  id: string;
  entryNumber: string;
  date: string; // AAAA-MM-JJ
  journal: CodeJournal;
  reference: string;
  memo: string;
  lines: LigneEcriture[];
  status: 'validée' | 'extournée';
  reversedById?: string;
  reversesEntryId?: string;
  sourceType: TypeSourceEcriture;
  sourceId?: string;
  isRecurring?: boolean;
  recurringFrequency?: 'mensuelle' | 'trimestrielle' | 'annuelle';
  createdBy: string;
  createdAt: string;
  chainIndex?: number;
  previousHash?: string;
  hash?: string;
  hashAlgorithm?: 'django-v1';
}

export interface PeriodeFiscale {
  id: string;
  name: string; // Ex: "Exercice 2025-2026" ou "Octobre 2026"
  startDate: string;
  endDate: string;
  isLocked: boolean;
  lockedAt?: string;
  lockedBy?: string;
}

export interface TauxTaxe {
  id: string;
  code: string;
  name: string;
  ratePercent: number; // ex: 10 pour 10 %
  scope: 'ventes' | 'achats' | 'les_deux';
  category: 'tva' | 'tca' | 'taxe_vente' | 'retenue_source' | 'acompte' | 'exonere';
  isCompound: boolean;
  isWithholding: boolean; // Retenue à la source (diminue le net à encaisser/payer)
  collectedAccountId: string;
  deductibleAccountId: string;
  isActive: boolean;
}

export interface DeclarationTaxe {
  id: string;
  periodLabel: string;
  startDate: string;
  endDate: string;
  dueDate: string;
  taxableSalesCents: number;
  tcaCollectedCents: number;
  taxablePurchasesCents: number;
  tcaDeductibleCents: number;
  withholdingCents: number;
  acomptesVersesCents: number;
  netPayableCents: number;
  status: 'préparée' | 'déclarée' | 'payée';
  filedAt?: string;
  paidAt?: string;
  journalEntryId?: string;
}

export type ClientSegment = 'RETAIL' | 'B2B' | 'VIP';

export interface Client {
  id: string;
  code: string;
  name: string;
  companyName?: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  nif?: string; // Numéro d'Identification Fiscale
  paymentTermsDays: number;
  currency: CodeDevise;
  defaultTaxId: string;
  category: 'commerce' | 'services' | 'ong' | 'ecole' | 'construction' | 'particulier';
  segment?: ClientSegment;
  loyaltyPoints?: number;
  creditLimitCents?: number;
  notes?: string;
  customFields?: Record<string, string>;
  isActive: boolean;
  createdAt: string;
}

export interface Fournisseur {
  id: string;
  code: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  nif?: string;
  paymentTermsDays: number;
  currency: CodeDevise;
  defaultExpenseAccountId: string;
  defaultTaxId: string;
  subjectToWithholding: boolean;
  isContractor?: boolean; // Prestataire indépendant suivi pour relevé annuel
  notes?: string;
  customFields?: Record<string, string>;
  isActive: boolean;
  createdAt: string;
}

export type MethodeValorisationStock = 'CMUP' | 'FIFO';

export type TypeCodeBarre = 'EAN13' | 'UPC_A' | 'ISBN13' | 'CODE128' | 'INTERNE';
export type SourceCodeBarre = 'FABRICANT' | 'GENERE';

export interface CodeBarreProduitItem {
  id?: string;
  code: string;
  type: TypeCodeBarre;
  source: SourceCodeBarre;
  principal: boolean;
  createdAt?: string;
}

export interface VarianteProduit {
  id: string;
  sku: string;
  label: string;
  attributes?: Record<string, string>;
  barcode?: string;
  barcodeType?: TypeCodeBarre;
  barcodeSource?: SourceCodeBarre;
  salePriceCents?: number;
  purchaseCostCents?: number;
  stockQty: number;
  isActive?: boolean;
}

export interface Produit {
  id: string;
  sku: string;
  barcode?: string;
  barcodeType?: TypeCodeBarre;
  barcodeSource?: SourceCodeBarre;
  barcodes?: CodeBarreProduitItem[];
  name: string;
  description: string;
  type: 'produit' | 'service' | 'lot';
  category: string;
  brand?: string;
  imageUrl?: string;
  unit: string;
  salePriceCents: number;
  purchaseCostCents: number;
  taxRateId: string;
  salesAccountId: string;
  cogsAccountId: string;
  inventoryAccountId: string;
  trackInventory: boolean;
  trackBatches?: boolean;
  trackSerials?: boolean;
  stockQty: number;
  reservedQty?: number;
  reservedByWarehouse?: Record<string, number>;
  reorderPoint: number;
  kitItems?: { productId: string; qty: number }[];
  stockByWarehouse?: Record<string, number>;
  variants?: VarianteProduit[];
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface MouvementStock {
  id: string;
  date: string;
  productId: string;
  warehouseId?: string;
  type: 'entrée' | 'sortie' | 'ajustement' | 'assemblage';
  qty: number;
  unitCostCents: number;
  totalCostCents: number;
  reference: string;
  reason: string;
  journalEntryId?: string;
}

export type TypeDocumentVente =
  | 'devis'
  | 'prefacture'
  | 'commande'
  | 'facture'
  | 'note_credit'
  | 'recu_vente'
  | 'bon_livraison';

export type StatutDocumentVente =
  | 'brouillon'
  | 'envoyée'
  | 'vue'
  | 'partiellement_payée'
  | 'payée'
  | 'en_retard'
  | 'annulée'
  | 'accepté'
  | 'converti';

export interface LigneDocument {
  id: string;
  productId?: string;
  variantId?: string;
  variantLabel?: string;
  batchNumber?: string;
  serialNumbers?: string[];
  description: string;
  quantity: number;
  unitPriceCents: number;
  discountPercent: number;
  taxRateId: string;
  taxRateCode?: string;
  accountId: string;
  costCenterId?: string;
  locationId?: string;
  projectId?: string;
  billableCustomerId?: string;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
}

export interface DocumentVente {
  id: string;
  type: TypeDocumentVente;
  number: string;
  customerId: string;
  date: string;
  dueDate: string;
  currency: CodeDevise;
  exchangeRate: number; // 1 unité devise étrangère = X HTG
  lines: LigneDocument[];
  shippingCents: number;
  depositAppliedCents: number;
  subtotalCents: number;
  discountTotalCents: number;
  taxTotalCents: number;
  withholdingCents: number;
  totalCents: number; // En devise du document
  paidCents: number;
  status: StatutDocumentVente;
  notes?: string;
  legalMentions?: string;
  templateStyle: 'classique' | 'moderne' | 'minimal';
  locationId?: string;
  costCenterId?: string;
  customFields?: Record<string, string>;
  isRecurring?: boolean;
  recurringInterval?: 'hebdomadaire' | 'mensuel' | 'trimestriel' | 'annuel';
  nextRecurringDate?: string;
  convertedFromId?: string;
  shareToken: string;
  sentAt?: string;
  viewedAt?: string;
  journalEntryId?: string;
  createdAt: string;
}

export interface AffectationPaiement {
  documentId: string;
  documentNumber: string;
  amountCents: number;
}

export interface EncaissementClient {
  id: string;
  number: string;
  customerId: string;
  date: string;
  bankAccountId: string;
  method: 'virement' | 'especes' | 'cheque' | 'carte' | 'mobile_money';
  currency: CodeDevise;
  exchangeRate: number;
  amountCents: number;
  isDeposit?: boolean;
  allocations: AffectationPaiement[];
  reference: string;
  notes?: string;
  journalEntryId?: string;
  createdAt: string;
}

export type TypeDocumentAchat =
  | 'bon_commande'
  | 'facture_fournisseur'
  | 'depense'
  | 'avoir_fournisseur';

export type StatutDocumentAchat =
  | 'brouillon'
  | 'à_approuver'
  | 'approuvée'
  | 'partiellement_payée'
  | 'payée'
  | 'en_retard'
  | 'annulée';

export interface DocumentAchat {
  id: string;
  type: TypeDocumentAchat;
  number: string;
  vendorId: string;
  date: string;
  dueDate: string;
  currency: CodeDevise;
  exchangeRate: number;
  paymentMethod?: 'virement' | 'especes' | 'cheque' | 'carte' | 'mobile_money';
  bankAccountId?: string;
  lines: LigneDocument[];
  subtotalCents: number;
  taxTotalCents: number;
  withholdingCents: number;
  totalCents: number;
  paidCents: number;
  status: StatutDocumentAchat;
  isBillableToCustomer?: boolean;
  billableCustomerId?: string;
  purchaseOrderId?: string;
  locationId?: string;
  costCenterId?: string;
  customFields?: Record<string, string>;
  isRecurring?: boolean;
  recurringInterval?: 'mensuel' | 'trimestriel' | 'annuel';
  attachmentId?: string;
  notes?: string;
  journalEntryId?: string;
  createdAt: string;
}

export interface PaiementFournisseur {
  id: string;
  number: string;
  vendorId: string;
  date: string;
  bankAccountId: string;
  method: 'virement' | 'especes' | 'cheque' | 'mobile_money';
  currency: CodeDevise;
  exchangeRate: number;
  amountCents: number;
  allocations: AffectationPaiement[];
  reference: string;
  journalEntryId?: string;
  createdAt: string;
}

export interface CompteBancaire {
  id: string;
  name: string;
  bankName: string;
  accountNumberMasked: string;
  type: 'courant' | 'epargne' | 'caisse' | 'mobile_money';
  currency: CodeDevise;
  glAccountId: string;
  openingBalanceCents: number;
  lastSyncedAt: string;
  isSimulatedConnected: boolean;
}

export interface TransactionBancaire {
  id: string;
  bankAccountId: string;
  date: string;
  description: string;
  payeeName: string;
  amountCents: number; // positif = entrée, négatif = sortie
  currency: CodeDevise;
  status: 'à_catégoriser' | 'catégorisée' | 'rapprochée' | 'exclue';
  suggestedAccountId?: string;
  suggestedContactId?: string;
  suggestedTaxRateId?: string;
  matchedDocId?: string;
  matchedDocType?: 'facture' | 'facture_fournisseur' | 'depense' | 'encaissement';
  categoryAccountId?: string;
  taxRateId?: string;
  journalEntryId?: string;
  reconciliationId?: string;
  reference?: string;
}

export interface RegleBancaire {
  id: string;
  name: string;
  priority: number;
  direction: 'entrée' | 'sortie' | 'les_deux';
  matchField: 'description' | 'payee';
  matchOperator: 'contient' | 'commence_par' | 'egal';
  matchValue: string;
  assignAccountId: string;
  assignTaxRateId?: string;
  assignContactId?: string;
  autoApply: boolean;
  isActive: boolean;
}

export interface RapprochementBancaire {
  id: string;
  bankAccountId: string;
  statementDate: string;
  openingBalanceCents: number;
  statementEndingBalanceCents: number;
  clearedTransactionIds: string[];
  status: 'en_cours' | 'clôturé';
  closedAt?: string;
  closedBy?: string;
}

export interface ChequeEmis {
  id: string;
  checkNumber: string;
  bankAccountId: string;
  date: string;
  payeeName: string;
  vendorId?: string;
  amountCents: number;
  memo: string;
  status: 'émis' | 'encaissé' | 'annulé';
  journalEntryId?: string;
}

export interface Employe {
  id: string;
  code: string;
  firstName: string;
  lastName: string;
  roleTitle: string;
  department: string;
  email: string;
  phone: string;
  nif?: string;
  cin?: string;
  hireDate: string;
  contractType: 'CDI' | 'CDD' | 'Consultant';
  baseSalaryCents: number;
  transportAllowanceCents: number;
  paymentMethod: 'virement' | 'especes' | 'cheque';
  bankAccountInfo?: string;
  leaveBalanceDays: number;
  isActive: boolean;
}

export interface BulletinPaie {
  id: string;
  payRunId: string;
  employeeId: string;
  employeeName: string;
  periodLabel: string;
  baseSalaryCents: number;
  overtimeCents: number;
  bonusCents: number;
  allowanceCents: number;
  grossSalaryCents: number;
  onaEmployeeCents: number; // Cotisation sociale salariale (ex: ONA en Haïti)
  iriTaxCents: number; // Impôt sur le revenu retenu à la source (ex: IRI / PAS)
  otherDeductionsCents: number;
  netPayableCents: number;
  onaEmployerCents: number; // Cotisation patronale retraite / sécurité sociale
  ofatmaEmployerCents: number; // Cotisation patronale santé / accidents du travail
  totalEmployerCostCents: number;
  employeeSocialLabel?: string;
  incomeTaxLabel?: string;
  employerPensionLabel?: string;
  employerHealthLabel?: string;
  status: 'calculé' | 'payé';
}

export interface CyclePaie {
  id: string;
  periodLabel: string;
  payDate: string;
  startDate: string;
  endDate: string;
  payslips: BulletinPaie[];
  totalGrossCents: number;
  totalNetCents: number;
  totalEmployerCostCents: number;
  status: 'brouillon' | 'validé' | 'payé';
  bankAccountId?: string;
  journalEntryId?: string;
}

export interface DemandeConge {
  id: string;
  employeeId: string;
  type: 'annuel' | 'maladie' | 'sans_solde' | 'maternite';
  startDate: string;
  endDate: string;
  daysCount: number;
  reason: string;
  status: 'en_attente' | 'approuvé' | 'refusé';
}

export interface TacheProjet {
  id: string;
  title: string;
  assigneeName: string;
  estimatedHours: number;
  loggedHours: number;
  status: 'à_faire' | 'en_cours' | 'terminée';
}

export interface Projet {
  id: string;
  code: string;
  name: string;
  customerId: string;
  startDate: string;
  endDate: string;
  budgetRevenueCents: number;
  budgetCostCents: number;
  hourlyRateCents: number;
  status: 'actif' | 'en_pause' | 'terminé';
  progressPercent: number;
  tasks: TacheProjet[];
}

export interface SaisieTemps {
  id: string;
  projectId: string;
  taskId?: string;
  employeeId: string;
  date: string;
  hours: number;
  hourlyRateCents: number;
  description: string;
  isBillable: boolean;
  isBilled: boolean;
  invoiceId?: string;
}

export interface Immobilisation {
  id: string;
  code: string;
  name: string;
  category: string;
  acquisitionDate: string;
  acquisitionCostCents: number;
  residualValueCents: number;
  usefulLifeYears: number;
  method: 'lineaire' | 'degressif';
  assetAccountId: string;
  accumulatedDepAccountId: string;
  expenseDepAccountId: string;
  accumulatedDepCents: number;
  status: 'en_service' | 'cédée';
  disposalDate?: string;
  disposalAmountCents?: number;
}

export interface LigneBudget {
  id: string;
  fiscalYear: string;
  accountId: string;
  costCenterId?: string;
  projectId?: string;
  monthlyAmountsCents: number[]; // 12 mois (Oct -> Sep)
}

export interface CentreCout {
  id: string;
  code: string;
  name: string;
  type: 'departement' | 'boutique' | 'projet';
  isActive: boolean;
}

export interface Etablissement {
  id: string;
  code: string;
  name: string;
  city: string;
  address?: string;
  isDefault?: boolean;
  isActive: boolean;
}

export interface Entrepot {
  id: string;
  code: string;
  name: string;
  locationId?: string;
  city: string;
  isDefault?: boolean;
  isActive: boolean;
}

export interface DefinitionChampPersonnalise {
  id: string;
  key: string;
  label: string;
  entityScope: 'facture' | 'depense' | 'tiers' | 'tous';
  fieldType: 'texte' | 'nombre' | 'date' | 'liste';
  options?: string[];
  required?: boolean;
  isActive: boolean;
}

export interface ModeleRecurrent {
  id: string;
  name: string;
  docCategory: 'facture' | 'depense' | 'facture_fournisseur' | 'ecriture';
  frequency: 'hebdomadaire' | 'mensuel' | 'trimestriel' | 'annuel';
  nextRunDate: string;
  endDate?: string;
  autoPost: boolean;
  status: 'actif' | 'en_pause' | 'terminé';
  contactId?: string;
  contactName?: string;
  currency: CodeDevise;
  exchangeRate: number;
  bankAccountId?: string;
  lines: LigneDocument[];
  journalLines?: { accountId: string; description: string; debitCents: number; creditCents: number }[];
  memo: string;
  occurrencesGenerated: number;
  lastRunAt?: string;
}

export interface LigneBonCommande {
  id: string;
  productId?: string;
  description: string;
  qtyOrdered: number;
  qtyReceived: number;
  unitCostCents: number;
  taxRateId: string;
  accountId: string;
}

export interface BonCommandeAchat {
  id: string;
  number: string;
  vendorId: string;
  warehouseId?: string;
  locationId?: string;
  date: string;
  expectedDate: string;
  currency: CodeDevise;
  exchangeRate: number;
  lines: LigneBonCommande[];
  subtotalCents: number;
  taxTotalCents: number;
  totalCents: number;
  status: 'brouillon' | 'envoyé' | 'partiellement_reçu' | 'reçu' | 'facturé' | 'annulé';
  convertedBillId?: string;
  notes?: string;
  createdAt: string;
}

export interface ReceptionMarchandise {
  id: string;
  number: string;
  purchaseOrderId: string;
  purchaseOrderNumber: string;
  vendorId: string;
  warehouseId?: string;
  date: string;
  items: { productId?: string; description: string; qtyReceived: number; unitCostCents: number }[];
  totalValueBaseCents: number;
  journalEntryId?: string;
  createdAt: string;
}

export interface EcheanceEtalement {
  index: number;
  dueDate: string;
  amountCents: number;
  posted: boolean;
  journalEntryId?: string;
}

export interface CalendrierEtalement {
  id: string;
  code: string;
  kind: 'produit_constate_avance' | 'charge_constatee_avance';
  label: string;
  sourceDocNumber?: string;
  totalAmountCents: number;
  startDate: string;
  monthsCount: number;
  balanceAccountId: string; // 4870 PCA ou 4860 CCA
  recognitionAccountId: string; // 41xx ou 61xx
  installments: EcheanceEtalement[];
  status: 'en_cours' | 'terminé';
}

export interface RegleAutomatisation {
  id: string;
  name: string;
  trigger:
    | 'facture_retard_jours'
    | 'depense_seuil_approbation'
    | 'stock_sous_seuil'
    | 'echeance_recurrente'
    | 'ecart_rapprochement';
  thresholdValue: number;
  actionLabel: string;
  notifyEmail?: string;
  isActive: boolean;
  lastTriggeredCount?: number;
}

export interface NoteFraisEmploye {
  id: string;
  number: string;
  employeeId: string;
  employeeName: string;
  date: string;
  categoryAccountId: string;
  taxRateId: string;
  projectId?: string;
  description: string;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  status: 'brouillon' | 'soumise' | 'approuvée' | 'remboursée' | 'refusée';
  accrualEntryId?: string;
  reimbursementEntryId?: string;
  reimbursedBankAccountId?: string;
  reimbursedAt?: string;
}

export interface VueRapportEnregistree {
  id: string;
  name: string;
  reportTab: 'resultat' | 'bilan' | 'tresorerie' | 'constructeur' | 'analytique' | 'ventes_achats' | 'pos';
  startDate: string;
  endDate: string;
  costCenterId?: string;
  locationId?: string;
  comparePrior: boolean;
  showPercentOfRevenue?: boolean;
  createdAt: string;
}

export interface PieceJointe {
  id: string;
  fileName: string;
  fileType: string;
  sizeBytes: number;
  fiscalYear: string;
  uploadedAt: string;
  uploadedBy: string;
  linkedType?: string;
  linkedId?: string;
  linkedLabel?: string;
  extractedVendor?: string;
  extractedDate?: string;
  extractedAmountCents?: number;
  extractedTaxCents?: number;
  previewDataUrl?: string;
}

export interface IntegrationExterne {
  id: string;
  name: string;
  category:
    | 'banque'
    | 'paiement_mobile'
    | 'passerelle'
    | 'ecommerce'
    | 'crm'
    | 'courriel'
    | 'comptable'
    | 'stockage'
    | 'notification';
  description: string;
  status: 'connectée' | 'déconnectée';
  lastSyncAt?: string;
  syncLogs: { date: string; message: string; status: 'succès' | 'info' | 'erreur' }[];
  mode?: 'simulation' | 'api' | 'webhook';
  endpointUrl?: string;
  apiKeyHint?: string;
  hasSecret?: boolean;
  syncFrequency?: 'manuel' | 'horaire' | 'quotidien' | 'temps_reel';
  sandboxMode?: boolean;
  lastTestAt?: string;
  lastTestStatus?: 'ok' | 'erreur' | 'simule';
  lastTestMessage?: string;
}

export type TypeRole =
  | 'Propriétaire'
  | 'Administrateur'
  | 'Comptable'
  | 'Gestionnaire de ventes'
  | 'Gestionnaire d\'achats'
  | 'Caissier'
  | 'Employé'
  | 'Lecture seule'
  | 'Comptable externe';

export interface CompteUtilisateur {
  id: string;
  name: string;
  username?: string;
  email: string;
  role: TypeRole;
  twoFactorEnabled: boolean;
  lastLoginAt: string;
  isActive: boolean;
  approvalLimitCents?: number;
  avatarDataUrl?: string;
  jobTitle?: string;
  phone?: string;
  phoneE164?: string;
  phoneVerified?: boolean;
  phoneVerifiedAt?: string;
  bio?: string;
  passwordHash?: string;
  planTier?: 'essai_30j' | 'gratuit_limite' | 'pro' | 'invitation';
  authProvider?: 'local' | 'google';
  googleSub?: string;
  googleEmail?: string;
  hasUsablePassword?: boolean;
  passwordUpdatedAt?: string;
  mustChangePassword?: boolean;
  preferredLanguage?: CodeLangue;
  customPermissions?: string[];
  isSuperuser?: boolean;
  isStaff?: boolean;
}

export interface InvitationUtilisateur {
  id: string;
  code: string;
  email: string;
  recipientName: string;
  role: TypeRole;
  customPermissions?: string[];
  activationUrl?: string;
  companyId: string;
  companyName: string;
  invitedByName: string;
  createdAt: string;
  expiresAt: string;
  resentAt?: string;
  status: 'en_attente' | 'acceptée' | 'révoquée' | 'refusée' | 'expirée';
  acceptedAt?: string;
  hasActiveMembership?: boolean;
}

export interface JournalAudit {
  id: string;
  timestamp: string;
  userId: string;
  userName: string;
  userRole: TypeRole;
  action: 'création' | 'modification' | 'extourne' | 'suppression' | 'validation' | 'verrouillage' | 'connexion';
  entityType: string;
  entityId: string;
  entityLabel: string;
  beforeSummary?: string;
  afterSummary?: string;
  chainIndex?: number;
  previousHash?: string;
  hash?: string;
}

export interface TacheRevisionComptable {
  id: string;
  category: string;
  title: string;
  isCompleted: boolean;
  assignedTo: string;
  dueDate: string;
}

export interface CommentaireComptable {
  id: string;
  targetType: string;
  targetId: string;
  targetLabel: string;
  authorName: string;
  createdAt: string;
  message: string;
  isResolved: boolean;
}

export interface TauxChange {
  currency: CodeDevise;
  rateToBase: number; // 1 unité de devise -> X unités de la devise de base
  updatedAt: string;
}

export interface ConfigPlateforme {
  platformName: string;
  tagline: string;
  description: string;
  logoDataUrl?: string;
  accentColor: string;
  supportEmail: string;
  senderEmail?: string;
  supportPhone: string;
  cityCountry: string;
  defaultCurrency: CodeDevise;
  defaultCountryCode?: string;
  defaultLocale?: string;
  defaultTimezone?: string;
  defaultLanguage?: CodeLangue;
  defaultTrialDays?: number;
  maintenanceMode?: boolean;
  requirePlatform2fa?: boolean;
  dataRetentionDays?: number;
  copyrightText: string;
  legalNotice: string;
  allowPublicSignup: boolean;
  maintenanceNotice?: string;
}

export interface ConfigModePaiementPOS {
  method: 'especes' | 'carte' | 'mobile_money' | 'virement' | 'cheque' | 'credit_client' | string;
  label: string;
  isEnabled: boolean;
  requiresReference: boolean;
  feePercent?: number;
}

export interface PreferencesNotifications {
  stockAlerts: boolean;
  cashDiscrepancyAlerts: boolean;
  purchasingAlerts: boolean;
  overdueAlerts: boolean;
  bankAlerts: boolean;
  hrTaxAlerts: boolean;
}

export interface ParametresEntreprise {
  id: string;
  name: string;
  sector: 'commerce' | 'services' | 'ong' | 'ecole' | 'construction' | 'restaurant';
  countryCode?: string; // Code ISO 3166-1 alpha-2 (ex: HT, FR, US, CA, SN, DO)
  country: string;
  city: string;
  address: string;
  phone: string;
  email: string;
  nif: string;
  taxIdLabel?: string; // Ex: NIF, SIRET, EIN, NINEA, RNC
  registreCommerce: string;
  primaryCurrency: CodeDevise;
  secondaryCurrencies: CodeDevise[];
  locale?: string; // Ex: fr-HT, fr-FR, en-US, es-DO
  language?: CodeLangue;
  timezone?: string; // Ex: America/Port-au-Prince, Europe/Paris, America/New_York
  dateFormat?: FormatDatePreference;
  countryPackCode?: string; // Ex: HT_PCGH, FR_PCG, OHADA_SYSCOHADA, US_GAAP, CA_ASPE, DO_NIIF, INTL_IFRS
  accountingStandard?: string; // Ex: PCGH, PCG, SYSCOHADA, US_GAAP, CA_ASPE, IFRS_SME
  indirectTaxLabel?: string; // Ex: TCA, TVA, Sales Tax, TPS/TVQ, ITBIS
  taxAuthorityName?: string; // Ex: DGI, DGFiP, IRS, DGII
  fiscalYearStartMonth: number; // 1 = Janvier, 10 = Octobre
  fiscalYearLabel: string;
  costingMethod: MethodeValorisationStock;
  invoicePrefix: string;
  quotePrefix: string;
  billPrefix: string;
  defaultInvoiceTerms: string;
  defaultLegalMentions: string;
  expenseApprovalThresholdCents: number;
  brandColor: string;
  logoDataUrl?: string;
  posPaymentMethodsConfig?: ConfigModePaiementPOS[];
  notificationPreferences?: PreferencesNotifications;
  onboardingCompleted: boolean;
  onboardingSteps: {
    identity: boolean;
    taxes: boolean;
    bank: boolean;
    firstInvoice: boolean;
    firstExpense: boolean;
  };
}

export type CodeForfait = 'gratuit_limite' | 'pro';
export type ModaliteSouscription = 'gratuit' | 'essai' | 'achat';
export type FrequenceFacturation = 'aucun' | 'mensuel' | 'annuel';
export type StatutAbonnement =
  | 'gratuit'
  | 'essai'
  | 'en_attente_paiement'
  | 'actif'
  | 'suspendu'
  | 'expire'
  | 'annule';
export type StatutPaiementAbonnement =
  | 'EN_ATTENTE'
  | 'EN_VERIFICATION'
  | 'REUSSI'
  | 'ECHOUE'
  | 'REMBOURSE';

export interface LimitesForfait {
  maxUsers: number | null;
  maxCompanies: number | null;
  maxInvoicesPerMonth?: number | null;
  maxStorageMb?: number | null;
  multiCurrency: boolean;
  payroll: boolean;
  projects: boolean;
  automation: boolean;
  externalAccountant: boolean;
  bankReconciliation: boolean;
  inventoryAdvanced: boolean;
}

export interface PlanAbonnement {
  code: CodeForfait | string;
  name: string;
  description: string;
  tagline: string;
  currency: CodeDevise;
  monthlyPriceCents: number;
  annualPriceCents: number;
  allowsMonthly: boolean;
  allowsAnnual: boolean;
  trialEligible: boolean;
  trialDurationDays: number;
  isFree: boolean;
  isActive: boolean;
  displayOrder: number;
  features: string[];
  limits: LimitesForfait;
  updatedAt: string;
}

export interface AbonnementEntreprise {
  id: string;
  companyId: string;
  planCode: string;
  planNameSnapshot: string;
  status: StatutAbonnement;
  modality: ModaliteSouscription;
  billingCycle: FrequenceFacturation;
  unitPriceCentsSnapshot: number;
  currencySnapshot: CodeDevise;
  trialDaysSnapshot: number;
  startedAt: string;
  trialStartAt: string | null;
  trialEndAt: string | null;
  hasUsedTrial?: boolean;
  trialUsedAt?: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  nextBillingAt: string | null;
  autoRenew: boolean;
  cancelAtPeriodEnd: boolean;
  cancelledAt: string | null;
  expirationNotifiedAt: string | null;
  expirationEmailSentForDate?: string | null;
  expirationEmailSentAt?: string | null;
  pendingUpgradePlanCode?: string;
  pendingUpgradeCycle?: FrequenceFacturation;
  updatedAt: string;
}

export interface AlerteEcheanceAbonnement {
  isWarning: boolean;
  daysRemaining: number | null;
  message: string | null;
  dueDate?: string | null;
  isDueToday?: boolean;
  isUnder24Hours?: boolean;
  isExpired?: boolean;
  msRemaining?: number | null;
}

export type RaisonEligibiliteEssai =
  | 'eligible'
  | 'company_used'
  | 'history_used'
  | 'owner_account_used'
  | 'paid_subscription'
  | 'tax_id_used'
  | 'plan_ineligible';

export interface EligibiliteEssai {
  eligible: boolean;
  alreadyUsed: boolean;
  reason: RaisonEligibiliteEssai;
  scope: 'company' | 'account' | 'plan' | null;
  usedAt: string | null;
  message: string | null;
}

export interface PaiementAbonnement {
  id: string;
  companyId: string;
  subscriptionId: string;
  planCode: string;
  planName: string;
  planNameSnapshot?: string;
  billingCycle: FrequenceFacturation;
  initiatedByUserId: string;
  initiatedByName: string;
  transactionReference: string;
  provider?: string;
  gatewayCode?: string;
  paymentMethod?: string;
  cardBrand?: string;
  cardLast4?: string;
  walletType?: string;
  exchangeRateApplied?: number | null;
  convertedAmountCents?: number | null;
  convertedCurrency?: string;
  proofReference?: string;
  proofNote?: string;
  proofImageDataUrl?: string;
  proofSubmittedAt?: string | null;
  providerTransactionId?: string;
  companyName?: string;
  reviewedByName?: string;
  reviewedAt?: string | null;
  refundReason?: string;
  refundedAt?: string | null;
  refundedByName?: string;
  duplicateAttemptSameDay?: boolean;
  status: StatutPaiementAbonnement;
  amountCents: number;
  currency: CodeDevise;
  idempotencyKey?: string;
  targetAction: 'creation' | 'upgrade' | 'renewal' | 'cycle_change';
  failureReason?: string;
  paidAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConfigurationPasserellesEnLigne {
  supportedCurrencies: string[];
  currencySupported?: boolean;
  configuredBankAvailable?: boolean;
  stripe: {
    enabled: boolean;
    publishableKey: string;
    wallets: string[];
  };
  paypal: {
    enabled: boolean;
    clientId: string;
    env: 'sandbox' | 'live' | string;
  };
}

export interface ConfigPasserelleFacturesEntreprise {
  stripeEnabled: boolean;
  stripePublishableKey: string;
  hasStripeSecret: boolean;
  stripeSecretHint: string;
  hasStripeWebhookSecret: boolean;
  stripeWebhookHint: string;
  paypalEnabled: boolean;
  paypalEnv: 'sandbox' | 'live';
  paypalClientId: string;
  hasPayPalSecret: boolean;
  paypalSecretHint: string;
  paypalWebhookId: string;
  defaultBankAccountId: string | null;
  supportedCurrencies: string[];
  stripeWebhookUrl: string;
  paypalWebhookUrl: string;
}

export interface PaiementEnLigneFactureResume {
  id?: string;
  transactionReference: string;
  paymentMethod: string;
  gatewayCode: string;
  amountCents: number;
  currency: string;
  status: StatutPaiementAbonnement | string;
  paymentSubBrand?: string;
  paymentLast4?: string;
  walletType?: string;
  paidAt?: string | null;
}

export interface FacturePortailPublic {
  issuer: {
    name: string;
    address: string;
    city: string;
    country: string;
    phone: string;
    email: string;
    website: string;
    logoUrl?: string;
  };
  customer: {
    name: string;
    city: string;
  };
  document: {
    id: string;
    number: string;
    type: string;
    status: string;
    date: string;
    dueDate: string;
    currency: CodeDevise;
    subtotalCents: number;
    discountTotalCents: number;
    taxTotalCents: number;
    withholdingCents: number;
    totalCents: number;
    paidCents: number;
    openBalanceCents: number;
    notes: string;
    legalMentions: string;
    templateStyle: string;
    shareToken: string;
  };
  lines: Array<{
    id: string;
    description: string;
    quantity: number;
    unitPriceCents: number;
    discountPercent: number;
    subtotalCents: number;
    taxCents: number;
    totalCents: number;
  }>;
  onlineGateways: ConfigurationPasserellesEnLigne;
  recentPayments: PaiementEnLigneFactureResume[];
}

export interface HistoriqueAbonnement {
  id: string;
  companyId: string;
  subscriptionId: string;
  action:
    | 'creation'
    | 'essai_demarre'
    | 'essai_expire'
    | 'paiement_initie'
    | 'preuve_paiement_soumise'
    | 'paiement_confirme'
    | 'paiement_reussi'
    | 'paiement_echoue'
    | 'changement_forfait'
    | 'changement_cycle'
    | 'annulation_renouvellement'
    | 'reactivation'
    | 'rembourse'
    | 'annulation_remboursement'
    | 'admin_plateforme'
    | 'suspension_admin'
    | 'reactivation_admin'
    | 'action_groupee_statut'
    | 'extension_essai'
    | string;
  previousPlanCode?: string;
  newPlanCode: string;
  previousStatus?: StatutAbonnement;
  newStatus: StatutAbonnement;
  previousCycle?: FrequenceFacturation;
  newCycle: FrequenceFacturation;
  amountCents: number;
  currency: CodeDevise;
  actorUserId?: string;
  actorName: string;
  reason: string;
  createdAt: string;
}

export interface DevisSouscription {
  planCode: string;
  planName: string;
  isFree: boolean;
  modality: ModaliteSouscription;
  billingCycle: FrequenceFacturation;
  currency: CodeDevise;
  unitPriceCents: number;
  immediateAmountCents: number;
  annualSavingsCents: number;
  annualSavingsPercent: number | null;
  trialDays: number;
  startDate: string;
  trialEndDate: string | null;
  endOrRenewalDate: string | null;
  nextBillingDate: string | null;
  requiresPaymentGateway: boolean;
  pricingConfigured: boolean;
}

export interface DossierEntreprise {
  settings: ParametresEntreprise;
  subscription?: AbonnementEntreprise;
  payments?: PaiementAbonnement[];
  subscriptionHistory?: HistoriqueAbonnement[];
  accounts: CompteComptable[];
  journalEntries: EcritureComptable[];
  fiscalPeriods: PeriodeFiscale[];
  taxRates: TauxTaxe[];
  taxDeclarations: DeclarationTaxe[];
  customers: Client[];
  vendors: Fournisseur[];
  products: Produit[];
  inventoryMovements: MouvementStock[];
  salesDocuments: DocumentVente[];
  customerPayments: EncaissementClient[];
  purchaseDocuments: DocumentAchat[];
  vendorPayments: PaiementFournisseur[];
  bankAccounts: CompteBancaire[];
  bankTransactions: TransactionBancaire[];
  bankRules: RegleBancaire[];
  bankReconciliations: RapprochementBancaire[];
  checks: ChequeEmis[];
  employees: Employe[];
  payRuns: CyclePaie[];
  leaveRequests: DemandeConge[];
  projects: Projet[];
  timeEntries: SaisieTemps[];
  fixedAssets: Immobilisation[];
  budgets: LigneBudget[];
  costCenters: CentreCout[];
  locations: Etablissement[];
  warehouses: Entrepot[];
  customFieldDefs: DefinitionChampPersonnalise[];
  recurringTemplates: ModeleRecurrent[];
  purchaseOrders: BonCommandeAchat[];
  goodsReceipts: ReceptionMarchandise[];
  deferredSchedules: CalendrierEtalement[];
  workflowRules: RegleAutomatisation[];
  expenseClaims: NoteFraisEmploye[];
  savedReports: VueRapportEnregistree[];
  attachments: PieceJointe[];
  integrations: IntegrationExterne[];
  users: CompteUtilisateur[];
  invitations: InvitationUtilisateur[];
  auditLogs: JournalAudit[];
  exchangeRates: TauxChange[];
  accountantChecklist: TacheRevisionComptable[];
  accountantComments: CommentaireComptable[];
  crmOpportunities?: OpportuniteCrm[];
  crmContracts?: ContratClient[];
  customerReviews?: AvisClient[];
  internalTasks?: TacheInterne[];
  posSessions?: SessionCaissePOS[];
  posCashMovements?: MouvementCaissePOS[];
  posPromotions?: PromotionPOS[];
  posPriceLists?: GrilleTarifairePOS[];
  posRegisters?: PosteCaissePOS[];
  stockBatches?: LotStock[];
  stockTransfers?: TransfertStock[];
  inventoryCounts?: CampagneInventaire[];
}

export type TypeMouvementCaissePOS = 'entree' | 'sortie' | 'transfert';

export interface MouvementCaissePOS {
  id: string;
  sessionId: string;
  targetSessionId?: string | null;
  type: TypeMouvementCaissePOS;
  amountCents: number;
  currency: CodeDevise;
  reason: string;
  reference?: string;
  cashierId: string;
  cashierName: string;
  createdAt: string;
}

export interface PromotionPOS {
  id: string;
  code: string;
  name: string;
  type: 'PERCENTAGE' | 'FIXED_AMOUNT';
  value: number;
  currency: CodeDevise;
  minSubtotalCents: number;
  validFrom?: string | null;
  validTo?: string | null;
  isActive: boolean;
  createdAt?: string;
}

export type StatutTransfertStock = 'brouillon' | 'en_transit' | 'recu' | 'annule';

export interface LigneTransfertStock {
  productId: string;
  productName: string;
  sku?: string;
  quantity: number;
  unitCostCents?: number;
}

export interface TransfertStock {
  id: string;
  number: string;
  date: string;
  sourceWarehouseId: string;
  destWarehouseId: string;
  status: StatutTransfertStock;
  lines: LigneTransfertStock[];
  notes?: string;
  createdBy?: string;
  dispatchedAt?: string | null;
  receivedAt?: string | null;
  cancelledAt?: string | null;
  createdAt?: string;
}

export type StatutCampagneInventaire = 'en_cours' | 'reconcilie' | 'annule';

export interface LigneCampagneInventaire {
  productId: string;
  productName: string;
  sku?: string;
  expectedQty: number;
  countedQty: number;
  varianceQty: number;
  unitCostCents?: number;
}

export interface CampagneInventaire {
  id: string;
  number: string;
  date: string;
  warehouseId?: string | null;
  status: StatutCampagneInventaire;
  lines: LigneCampagneInventaire[];
  notes?: string;
  createdBy?: string;
  reconciledAt?: string | null;
  journalEntryId?: string | null;
  createdAt?: string;
}

export interface GrilleTarifairePOS {
  id: string;
  name: string;
  customerSegment?: ClientSegment | '';
  currency: CodeDevise;
  discountPercent: number;
  itemPrices: Record<string, number>;
  validFrom?: string | null;
  validTo?: string | null;
  isActive: boolean;
  createdAt?: string;
}

export interface PosteCaissePOS {
  id: string;
  code: string;
  name: string;
  warehouseId?: string | null;
  bankAccountId?: string | null;
  blindCloseDefault: boolean;
  isActive: boolean;
  createdAt?: string;
}

export interface LotStock {
  id: string;
  productId: string;
  warehouseId?: string | null;
  batchNumber: string;
  expiryDate?: string | null;
  qty: number;
  unitCostCents: number;
  notes?: string;
  createdAt?: string;
}

export interface BalanceDeviseCaisse {
  openingFloatCents: number;
  cashSalesCents: number;
  otherSalesCents: number;
  refundsCashCents: number;
  cashInCents: number;
  cashOutCents: number;
  cashTransfersInCents: number;
  cashTransfersOutCents: number;
  expectedCashCents: number | null;
  countedCashCents?: number | null;
  varianceCents?: number | null;
}

export interface SessionCaissePOS {
  id: string;
  cashierId: string;
  cashierName: string;
  bankAccountId?: string | null;
  warehouseId?: string | null;
  registerId?: string | null;
  registerName?: string | null;
  blindClose?: boolean;
  expectedCashHidden?: boolean;
  status: 'ouverte' | 'fermee';
  openedAt: string;
  closedAt?: string | null;
  openingFloatCents: number;
  expectedCashCents: number | null;
  countedCashCents?: number | null;
  varianceCents: number | null;
  cashSalesCents: number;
  otherSalesCents: number;
  refundsCashCents: number;
  cashInCents?: number;
  cashOutCents?: number;
  cashTransfersOutCents?: number;
  cashTransfersInCents?: number;
  balancesByCurrency?: Record<string, BalanceDeviseCaisse>;
  ticketsCount: number;
  notes?: string;
  varianceJournalEntryId?: string | null;
  reconciledAt?: string | null;
  reconciledByName?: string;
  reconciledNotes?: string;
  createdAt?: string;
}

export interface OpportuniteCrm {
  id: string;
  code: string;
  title: string;
  customerId?: string;
  prospectName: string;
  prospectEmail?: string;
  prospectPhone?: string;
  stage: 'prospect' | 'qualification' | 'offre_envoyee' | 'negociation' | 'gagnee' | 'perdue';
  estimatedAmountCents: number;
  currency: CodeDevise;
  probabilityPercent: number;
  expectedCloseDate: string;
  notes?: string;
  convertedDocId?: string;
  createdAt: string;
}

export interface ContratClient {
  id: string;
  number: string;
  title: string;
  customerId: string;
  startDate: string;
  endDate: string;
  valueCents: number;
  currency: CodeDevise;
  billingFrequency: 'mensuel' | 'trimestriel' | 'annuel' | 'ponctuel';
  autoRenew: boolean;
  status: 'actif' | 'a_renouveler' | 'expire' | 'resilie';
  notes?: string;
  createdAt: string;
}

export interface AvisClient {
  id: string;
  customerId: string;
  customerName: string;
  rating: number;
  comment: string;
  source: 'portail' | 'manuel' | 'courriel';
  date: string;
  isPublished: boolean;
}

export interface TacheInterne {
  id: string;
  title: string;
  description?: string;
  priority: 'basse' | 'normale' | 'haute';
  dueDate: string;
  assigneeName: string;
  linkedType?: 'client' | 'projet' | 'facture' | 'general';
  linkedLabel?: string;
  status: 'à_faire' | 'en_cours' | 'terminée';
  createdAt: string;
}

export type RouteApplication =
  | 'tableau-de-bord'
  | 'banque'
  | 'ventes'
  | 'caisse-pos'
  | 'depenses'
  | 'comptabilite'
  | 'multi-devises'
  | 'taxes'
  | 'paie'
  | 'projets'
  | 'rapports'
  | 'automatisation'
  | 'documents'
  | 'integrations'
  | 'espace-comptable'
  | 'abonnement'
  | 'profil'
  | 'utilisateurs'
  | 'parametres'
  | 'admin-plateforme'
  | 'creer-entreprise'
  | 'aide';

export interface AnomalieEntreprisePlateforme {
  code: string;
  severity: 'error' | 'warning';
  label: string;
  detail: string;
}

export interface EntrepriseResumePlateforme {
  id: string;
  name: string;
  logoDataUrl?: string;
  sector: ParametresEntreprise['sector'] | string;
  countryCode?: string;
  country: string;
  city: string;
  primaryCurrency: CodeDevise | string;
  countryPackCode?: string;
  timezone?: string;
  language?: string;
  nif: string;
  createdAt: string | null;
  lastActivityAt?: string | null;
  isSuspended?: boolean;
  suspendedAt?: string | null;
  suspensionReason?: string;
  isDeleted?: boolean;
  deletedAt?: string | null;
  deletionScheduledPurgeAt?: string | null;
  deletionReason?: string;
  membersCount: number;
  ownerId: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  ownerLastLogin?: string | null;
  pendingPaymentsCount?: number;
  payments?: PaiementAbonnement[];
  history?: HistoriqueAbonnement[];
  onboardingCounters?: {
    profileCompleted: boolean;
    firstCustomerCreated: boolean;
    firstInvoiceIssued: boolean;
    completedCount: number;
    totalSteps: number;
  };
  usageMetrics?: {
    usersCount: number;
    maxUsers: number | null;
    invoicesCount: number;
    maxInvoices: number | null;
    storageBytes: number;
    maxStorageBytes: number;
  };
  anomalies?: AnomalieEntreprisePlateforme[];
  hasAnomaly?: boolean;
  subscription: AbonnementEntreprise | null;
}

export interface UtilisateurResumePlateforme {
  id: string;
  email: string;
  username?: string;
  fullName: string;
  avatarDataUrl?: string;
  googlePictureUrl?: string;
  phoneE164?: string;
  phoneVerified?: boolean;
  isActive: boolean;
  isStaff: boolean;
  isSuperuser: boolean;
  platformRole?: string;
  twoFactorEnabled?: boolean;
  authProvider?: string;
  hasUsablePassword?: boolean;
  mustChangePassword?: boolean;
  createdAt?: string | null;
  lastLogin: string | null;
  companiesCount: number;
  rolesSummary: string;
}

export interface KpisAdminPlateforme {
  totalCompanies: number;
  activeUsers: number;
  activeUsers30d?: number;
  totalUsers: number;
  trialsCount: number;
  activePaidCount: number;
  pendingPaymentsCount: number;
  freeCount: number;
  suspendedCount?: number;
  expiredCount: number;
  anomaliesCount?: number;
  mrrUsdCents?: number;
  mrrHtgCents?: number;
  mrrNativeUsdCents?: number;
  mrrNativeHtgCents?: number;
  arrUsdCents?: number;
  arrHtgCents?: number;
  mrrGrowthPercent?: number;
  trialConversionPercent?: number;
  monthlyChurnPercent?: number;
}

export interface AnalytiqueAdminPlateforme {
  period: 'day' | 'week' | 'month';
  signupSeries: { label: string; count: number }[];
  planDistribution: { planCode: string; count: number }[];
  statusDistribution: { status: string; count: number }[];
  expiringTrials7d: {
    companyId: string;
    companyName: string;
    ownerEmail: string | null;
    ownerName: string | null;
    trialEndAt: string;
    daysRemaining: number;
    planName: string;
  }[];
  expiringSubscriptions14d: {
    companyId: string;
    companyName: string;
    ownerEmail: string | null;
    currentPeriodEnd: string;
    daysRemaining: number;
    planName: string;
  }[];
  unpaidOverdueInvoices: {
    paymentId: string;
    transactionReference: string;
    companyId: string;
    companyName: string;
    ownerEmail: string | null;
    amountCents: number;
    currency: string;
    status: string;
    daysOverdue: number;
    createdAt: string | null;
  }[];
}

export interface EntreeAuditPlateforme {
  id: string;
  actorUserId?: string | null;
  actorEmail: string;
  actorName: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  targetLabel: string;
  companyId?: string;
  companyName?: string;
  reason: string;
  ipAddress: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface CouponPlateforme {
  id: string;
  code: string;
  description: string;
  discountType: 'percent' | 'fixed_cents';
  discountValue: number;
  currency: string;
  applicablePlanCode: string;
  maxRedemptions: number | null;
  redemptionsCount: number;
  isActive: boolean;
  createdAt: string;
}

export interface FeatureFlagPlateforme {
  id: string;
  key: string;
  name: string;
  description: string;
  enabledGlobally: boolean;
  planCodes: string[];
  companyIds: string[];
  updatedAt: string;
}

export interface TicketSupportPlateforme {
  id: string;
  reference: string;
  companyId: string | null;
  companyName: string;
  requesterEmail: string;
  subject: string;
  description: string;
  category: string;
  priority: 'basse' | 'normale' | 'haute' | 'urgente';
  status: 'ouvert' | 'en_cours' | 'en_attente' | 'resolu' | 'ferme';
  assignedToUserId?: string;
  assignedToName?: string;
  resolutionNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AnnonceGlobalePlateforme {
  id: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'maintenance';
  isActive: boolean;
  showBanner: boolean;
  sendEmailToOwners: boolean;
  emailsSentCount: number;
  createdByName: string;
  createdAt: string;
}

export interface DemandeRgpdPlateforme {
  id: string;
  companyId: string;
  companyName: string;
  requestType: 'export' | 'suppression';
  requesterEmail: string;
  status: 'en_attente' | 'terminee' | 'rejetee';
  reason: string;
  processedByName: string;
  processedAt: string | null;
  traceSummary: string;
  createdAt: string;
}

export interface ModeleEmailPlateforme {
  id: string;
  key: string;
  name: string;
  subject: string;
  bodyText: string;
  variablesHelp: string;
  updatedAt: string;
}

export interface AccesSupportExceptionnelPlateforme {
  id: string;
  companyId: string;
  companyName: string;
  grantedById: string;
  grantedByName: string;
  targetStaffId: string;
  targetStaffName: string;
  reason: string;
  isActive: boolean;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface SessionActivePlateforme {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  ipAddress: string;
  userAgent: string;
  isActive: boolean;
  lastSeenAt: string;
  createdAt: string;
}

export interface TentativeConnexionEchoueePlateforme {
  id?: string;
  identifier: string;
  ipAddress: string;
  reason: string;
  createdAt: string;
}

export interface SanteTechniquePlateforme {
  status: string;
  databaseEngine: string;
  failedJobsCount: number;
  unsentEmailsCount: number;
  recentErrorsCount: number;
  totalStorageBytes: number;
  integrations: { name: string; status: string; detail: string }[];
  checkedAt: string;
}

export interface ApercuAdminPlateforme {
  ok: boolean;
  currentActorRole?: string;
  kpis: KpisAdminPlateforme;
  analytics?: AnalytiqueAdminPlateforme;
  platform: ConfigPlateforme;
  plans: PlanAbonnement[];
  companies: EntrepriseResumePlateforme[];
  users: UtilisateurResumePlateforme[];
  paymentQueue?: PaiementAbonnement[];
  auditLogs?: EntreeAuditPlateforme[];
  coupons?: CouponPlateforme[];
  featureFlags?: FeatureFlagPlateforme[];
  tickets?: TicketSupportPlateforme[];
  announcements?: AnnonceGlobalePlateforme[];
  gdprRequests?: DemandeRgpdPlateforme[];
  emailTemplates?: ModeleEmailPlateforme[];
  exceptionalAccesses?: AccesSupportExceptionnelPlateforme[];
  security?: {
    activeSessions: SessionActivePlateforme[];
    failedLogins: TentativeConnexionEchoueePlateforme[];
    requirePlatform2fa: boolean;
  };
  health?: SanteTechniquePlateforme;
}

export interface DonPlateformeResume {
  id: string;
  transactionReference: string;
  donorName: string;
  companyName: string;
  message: string;
  amountCents: number;
  currency: string;
  status: StatutPaiementAbonnement;
  gatewayCode: string;
  paymentMethod: string;
  paymentSubBrand: string;
  paymentLast4: string;
  walletType: string;
  exchangeRateApplied: number | null;
  convertedAmountCents: number | null;
  convertedCurrency: string;
  proofReference: string;
  providerTransactionId: string;
  failureReason: string;
  refundReason: string;
  paidAt: string | null;
  refundedAt: string | null;
  createdAt: string | null;
}

