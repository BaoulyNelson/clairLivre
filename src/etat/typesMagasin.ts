// ============================================================================
// TYPES DE L'ÉTAT GLOBAL DU MAGASIN (ZUSTAND) — CLAIRLIVRE
// ============================================================================

import type { InstantaneEspace, ResultatSauvegardeApi } from '../services/serviceDonnees';
import type {
  ApercuAdminPlateforme,
  AvisClient,
  BonCommandeAchat,
  CalendrierEtalement,
  CentreCout,
  ChequeEmis,
  CodeDevise,
  CodeJournal,
  CodeLangue,
  CommentaireComptable,
  CompteBancaire,
  CompteComptable,
  CompteUtilisateur,
  ConfigPlateforme,
  ContratClient,
  DefinitionChampPersonnalise,
  DemandeConge,
  DocumentAchat,
  DocumentVente,
  DossierEntreprise,
  Employe,
  EncaissementClient,
  Entrepot,
  Etablissement,
  FormatDatePreference,
  Fournisseur,
  FrequenceFacturation,
  Immobilisation,
  IntegrationExterne,
  InvitationUtilisateur,
  JournalAudit,
  LigneBudget,
  LigneEcriture,
  ModaliteSouscription,
  ModeleRecurrent,
  NoteFraisEmploye,
  OpportuniteCrm,
  PaiementAbonnement,
  PaiementFournisseur,
  ParametresEntreprise,
  PieceJointe,
  PlanAbonnement,
  Produit,
  Projet,
  RegleAutomatisation,
  RegleBancaire,
  RouteApplication,
  SaisieTemps,
  StatutAbonnement,
  StatutDocumentVente,
  TacheInterne,
  TacheProjet,
  TauxTaxe,
  TransactionBancaire,
  TypeRole,
  VueRapportEnregistree,
  Client,
} from '../types/comptabilite';
import type {
  AlertesPaiementsEnAttente,
  ReponseMonAbonnementApi,
} from '../services/clientApi';

export type TypeModaleRapide =
  | null
  | 'invoice'
  | 'prefacture'
  | 'customer_order'
  | 'quote'
  | 'sales_receipt'
  | 'payment_in'
  | 'customer_refund'
  | 'expense'
  | 'bill'
  | 'purchase_order'
  | 'customer'
  | 'vendor'
  | 'product'
  | 'journal'
  | 'transfer'
  | 'bank_deposit'
  | 'batch_entry'
  | 'recurring_tpl'
  | 'internal_task';

export interface MessageNotification {
  id: string;
  title: string;
  description?: string;
  variant: 'succes' | 'erreur' | 'info';
  canUndo?: boolean;
}

export interface DefiOtpTelephone {
  challengeId: string;
  maskedPhone: string;
  expiresAtMs: number;
  resendAvailableAtMs: number;
  expiresInSeconds: number;
  resendCooldownSeconds: number;
}

export interface EtatMagasinApplication {
  workspace: InstantaneEspace;
  activeRoute: RouteApplication;
  activeSubTab: string | null;
  sidebarCollapsed: boolean;
  searchOpen: boolean;
  assistantOpen: boolean;
  onboardingOpen: boolean;
  quickModal: TypeModaleRapide;
  publicInvoiceToken: string | null;
  drillDownAccountId: string | null;
  isAuthenticated: boolean;
  apiReady: boolean;
  viewingPublicLanding: boolean;
  logoutModalOpen: boolean;
  newCompanyModalOpen: boolean;
  pendingPhoneChallenge: DefiOtpTelephone | null;
  currentUserId: string;
  currentUserRole: TypeRole;
  currentUserName: string;
  isSuperuser: boolean;
  isStaff: boolean;
  attachedCompaniesCount: number;
  mustChangePassword: boolean;
  pendingInvitations: InvitationUtilisateur[];
  readNotificationKeys: string[];
  pendingPaymentAlerts: AlertesPaiementsEnAttente;
  companySwitchCount: number;
  platformAdminOverview: ApercuAdminPlateforme | null;
  platformAdminLoading: boolean;
  toasts: MessageNotification[];
  saveError: string | null;
  undoSnapshot: InstantaneEspace | null;
  subscriptionSummary: ReponseMonAbonnementApi | null;
  effacerErreurSauvegarde: () => void;

  // Initialisation & Accès rapide
  initialiserDepuisApi: () => Promise<void>;
  obtenirEntrepriseActive: () => DossierEntreprise;
  obtenirUtilisateurConnecte: () => CompteUtilisateur | undefined;
  obtenirConfigPlateforme: () => ConfigPlateforme;

  // Navigation & Interface
  definirRoute: (route: RouteApplication, sousOnglet?: string | null) => void;
  definirSousOnglet: (onglet: string | null) => void;
  basculerBarreLaterale: () => void;
  basculerModeSombre: () => void;
  definirRechercheOuverte: (ouverte: boolean) => void;
  definirAssistantOuvert: (ouvert: boolean) => void;
  definirDemarrageOuvert: (ouvert: boolean) => void;
  definirModaleRapide: (modale: TypeModaleRapide) => void;
  definirJetonFacturePublique: (jeton: string | null) => void;
  definirCompteDetailId: (compteId: string | null) => void;
  definirLangueInterface: (langue: CodeLangue) => void;
  definirRoleUtilisateurActuel: (role: TypeRole, nom?: string) => void;
  changerUtilisateurConnecte: (utilisateurId: string) => void;
  definirModaleDeconnexionOuverte: (ouverte: boolean) => void;
  definirModaleNouvelleEntrepriseOuverte: (ouverte: boolean) => void;
  connecterParIdentifiants: (parametres: {
    identifier?: string;
    email?: string;
    password: string;
    twoFactorCode?: string;
  }) => Promise<{
    ok: boolean;
    requires2FA?: boolean;
    userPreview?: { name: string; role: TypeRole; companyName: string };
    requiresEmailVerification?: boolean;
    code?: string;
    email?: string;
    error?: string;
    retryAfterSeconds?: number;
  }>;
  demanderConnexionTelephone: (parametres: {
    phone: string;
    countryCode: string;
    password: string;
  }) => Promise<{ ok: boolean; error?: string; retryAfterSeconds?: number }>;
  verifierOtpTelephone: (parametres: {
    code: string;
    challengeId?: string;
  }) => Promise<{ ok: boolean; error?: string; retryAfterSeconds?: number }>;
  renvoyerOtpTelephone: () => Promise<{
    ok: boolean;
    error?: string;
    retryAfterSeconds?: number;
  }>;
  annulerDefiOtpTelephone: () => void;
  demanderVerificationTelephoneProfil: (parametres: {
    phone: string;
    countryCode: string;
  }) => Promise<{
    ok: boolean;
    challengeId?: string;
    maskedPhone?: string;
    phoneE164?: string;
    expiresInSeconds?: number;
    resendCooldownSeconds?: number;
    retryAfterSeconds?: number;
    error?: string;
  }>;
  confirmerVerificationTelephoneProfil: (parametres: {
    challengeId: string;
    code: string;
  }) => Promise<{
    ok: boolean;
    phoneE164?: string;
    phoneVerifiedAt?: string;
    error?: string;
  }>;
  inscrireNouvelEspace: (parametres: {
    fullName: string;
    email: string;
    username?: string;
    phone?: string;
    countryCode?: string;
    password: string;
    companyName: string;
    sector: ParametresEntreprise['sector'];
    country: string;
    companyCountryCode?: string;
    city: string;
    primaryCurrency: CodeDevise;
    nif?: string;
    taxIdLabel?: string;
    locale?: string;
    language?: CodeLangue;
    timezone?: string;
    dateFormat?: FormatDatePreference;
    countryPackCode?: string;
    accountingStandard?: string;
    indirectTaxLabel?: string;
    taxAuthorityName?: string;
    fiscalYearStartMonth?: number;
    planTier?: 'essai_30j' | 'gratuit_limite' | 'pro';
    planCode?: string;
    modality?: ModaliteSouscription;
    billingCycle?: FrequenceFacturation;
    idempotencyKey?: string;
    twoFactorEnabled?: boolean;
  }) => Promise<{
    ok: boolean;
    error?: string;
    requiresPayment?: boolean;
    requiresEmailVerification?: boolean;
    email?: string;
    emailSent?: boolean;
    message?: string;
    resendCooldownSeconds?: number;
    devVerificationUrl?: string;
    subscriptionStatus?: StatutAbonnement;
  }>;
  accepterInvitation: (parametres: {
    codeOrEmail: string;
    fullName?: string;
    email?: string;
    username?: string;
    phone?: string;
    countryCode?: string;
    password: string;
    twoFactorEnabled?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  connecterAvecGoogle: (parametres: {
    flow?: 'login' | 'register' | 'invite';
    idToken?: string;
    email?: string;
    fullName?: string;
    phone?: string;
    countryCode?: string;
    googleSub?: string;
    companyName?: string;
    sector?: ParametresEntreprise['sector'];
    country?: string;
    companyCountryCode?: string;
    city?: string;
    primaryCurrency?: CodeDevise;
    nif?: string;
    taxIdLabel?: string;
    locale?: string;
    language?: CodeLangue;
    timezone?: string;
    dateFormat?: FormatDatePreference;
    countryPackCode?: string;
    accountingStandard?: string;
    indirectTaxLabel?: string;
    taxAuthorityName?: string;
    fiscalYearStartMonth?: number;
    planTier?: 'essai_30j' | 'gratuit_limite' | 'pro';
    planCode?: string;
    modality?: ModaliteSouscription;
    billingCycle?: FrequenceFacturation;
    idempotencyKey?: string;
    twoFactorEnabled?: boolean;
    invitationCode?: string;
  }) => Promise<{
    ok: boolean;
    status?: 'authenticated' | 'onboarding_required';
    mode?: 'existing' | 'invitation' | 'created';
    requiresPayment?: boolean;
    email?: string;
    name?: string;
    googleSub?: string;
    googleIdToken?: string;
    code?: string;
    invitedEmail?: string;
    googleEmail?: string;
    error?: string;
  }>;
  chargerPlansPublics: () => Promise<PlanAbonnement[]>;
  rafraichirMonAbonnement: () => Promise<ReponseMonAbonnementApi | null>;
  rafraichirMesInvitations: () => Promise<InvitationUtilisateur[]>;
  rafraichirNotificationsServeur: () => Promise<void>;
  marquerNotificationsLues: (
    keys: string[],
    action?: 'lire' | 'non_lu'
  ) => Promise<{ ok: boolean; error?: string }>;
  repondreInvitation: (
    identifiant: string,
    action: 'accepter' | 'refuser'
  ) => Promise<{ ok: boolean; error?: string }>;
  changerForfaitOuFrequence: (parametres: {
    planCode: string;
    modality?: ModaliteSouscription;
    billingCycle?: FrequenceFacturation;
    idempotencyKey?: string;
  }) => Promise<{ ok: boolean; requiresPayment?: boolean; payment?: PaiementAbonnement; error?: string }>;
  basculerRenouvellementAuto: (cancel: boolean) => Promise<{ ok: boolean; error?: string }>;
  initierPaiementAbonnementAction: (parametres: {
    planCode?: string;
    billingCycle?: FrequenceFacturation;
    paymentMethod?: string;
    idempotencyKey?: string;
  }) => Promise<{ ok: boolean; payment?: PaiementAbonnement; error?: string }>;
  soumettrePreuvePaiementAction: (parametres: {
    transactionReference: string;
    paymentMethod: string;
    proofReference: string;
    proofNote?: string;
  }) => Promise<{ ok: boolean; payment?: PaiementAbonnement; error?: string }>;
  annulerChangementAbonnementAction: (parametres?: {
    transactionReference?: string;
    reason?: string;
  }) => Promise<{ ok: boolean; cancelledCount?: number; error?: string }>;
  validerPaiementAdminAction: (parametres: {
    transactionReference: string;
    outcome: 'REUSSI' | 'ECHOUE' | 'REMBOURSE';
    reason?: string;
    cancelSubscription?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  confirmerPaiementDevAction: (parametres: {
    transactionReference?: string;
    paymentId?: string;
    outcome: 'REUSSI' | 'ECHOUE';
    reason?: string;
    paymentMethod?: string;
    proofReference?: string;
    proofNote?: string;
  }) => Promise<{ ok: boolean; payment?: PaiementAbonnement; error?: string }>;
  mettreAJourTarifPlanAction: (
    code: string,
    partiel: Partial<PlanAbonnement>
  ) => Promise<{ ok: boolean; error?: string }>;
  definirMotDePasse: (parametres: {
    currentPassword?: string;
    newPassword: string;
    revokeOtherSessions?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  demanderReinitialisationMotDePasse: (parametres: {
    identifier: string;
    channel?: 'auto' | 'email' | 'sms';
    countryCode?: string;
  }) => Promise<{
    ok: boolean;
    challengeId?: string;
    channel?: 'email' | 'sms';
    expiresInSeconds?: number;
    resendCooldownSeconds?: number;
    message?: string;
    error?: string;
    retryAfterSeconds?: number;
  }>;
  renvoyerCodeReinitialisationMotDePasse: (parametres: {
    challengeId: string;
  }) => Promise<{
    ok: boolean;
    challengeId?: string;
    channel?: 'email' | 'sms';
    expiresInSeconds?: number;
    resendCooldownSeconds?: number;
    error?: string;
    retryAfterSeconds?: number;
  }>;
  confirmerReinitialisationMotDePasse: (parametres: {
    challengeId: string;
    code: string;
    newPassword: string;
    confirmPassword?: string;
  }) => Promise<{ ok: boolean; message?: string; error?: string }>;
  creerMembreDirectServeur: (parametres: {
    fullName: string;
    email: string;
    username?: string;
    role: TypeRole;
    temporaryPassword: string;
    mustChangePassword?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  reinitialiserMotDePasseMembre: (
    membreId: string,
    parametres: {
      mode: 'temp_password' | 'send_reset';
      temporaryPassword?: string;
      mustChangePassword?: boolean;
      revokeSessions?: boolean;
      channel?: 'auto' | 'email' | 'sms';
    }
  ) => Promise<{ ok: boolean; message?: string; error?: string }>;
  chargerApercuPlateformeAdmin: () => Promise<ApercuAdminPlateforme | null>;
  majAbonnementEntreprisePlateforme: (
    companyId: string,
    payload: { planCode?: string; status?: string; extendTrialDays?: number; reason?: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  majUtilisateurPlateforme: (
    userId: string,
    payload: { isActive?: boolean; isStaff?: boolean }
  ) => Promise<{ ok: boolean; error?: string }>;
  reinitialiserMotDePasseUtilisateurPlateforme: (
    userId: string,
    parametres: {
      mode: 'temp_password' | 'send_reset';
      temporaryPassword?: string;
      mustChangePassword?: boolean;
      revokeSessions?: boolean;
      channel?: 'auto' | 'email' | 'sms';
    }
  ) => Promise<{ ok: boolean; message?: string; error?: string }>;
  majProfilSuperuserPlateforme: (payload: {
    name?: string;
    jobTitle?: string;
    bio?: string;
    avatarDataUrl?: string | null;
  }) => Promise<{ ok: boolean; error?: string }>;
  seDeconnecter: () => Promise<void>;
  afficherAccueilPublic: (afficher: boolean) => void;
  afficherNotification: (notification: Omit<MessageNotification, 'id'>) => void;
  fermerNotification: (id: string) => void;
  annulerDerniereAction: () => void;

  // Multi-entreprises & Paramètres
  changerEntreprise: (entrepriseId: string) => void;
  creerEntreprise: (parametres: {
    name: string;
    sector: ParametresEntreprise['sector'];
    city: string;
    primaryCurrency: CodeDevise;
    nif: string;
    country?: string;
    countryCode?: string;
    locale?: string;
    language?: CodeLangue;
    timezone?: string;
    dateFormat?: FormatDatePreference;
    countryPackCode?: string;
    accountingStandard?: string;
    taxIdLabel?: string;
    indirectTaxLabel?: string;
    taxAuthorityName?: string;
    fiscalYearStartMonth?: number;
  }) => Promise<{ ok: boolean; error?: string }>;
  mettreAJourParametresEntreprise: (partiel: Partial<ParametresEntreprise>) => void;
  mettreAJourConfigPlateforme: (partiel: Partial<ConfigPlateforme>) => void;
  reinitialiserConfigPlateforme: () => void;
  reinitialiserDonneesDemo: () => Promise<void>;
  restaurerSauvegardeEspace: (instantane: InstantaneEspace) => void;
  marquerSauvegardeTelechargee: () => void;

  // Ventes & Clients
  enregistrerClient: (client: Client) => Promise<ResultatSauvegardeApi>;
  enregistrerProduit: (produit: Produit) => Promise<ResultatSauvegardeApi>;
  enregistrerDocumentVente: (
    doc: DocumentVente,
    validerEtComptabiliser: boolean,
    afficherSucces?: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
  mettreAJourStatutDocumentVente: (docId: string, statut: StatutDocumentVente) => Promise<void>;
  convertirDevisEnFacture: (devisId: string) => Promise<DocumentVente | null>;
  radierCreanceIrrecouvrable: (factureId: string) => { ok: boolean; error?: string };
  enregistrerEncaissementClient: (
    paiement: EncaissementClient,
    afficherSucces?: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
  enregistrerRecuVenteImmediat: (
    doc: DocumentVente,
    compteBancaireId: string,
    methode: EncaissementClient['method']
  ) => Promise<{ ok: boolean; error?: string }>;
  imputerAvoirSurFacture: (parametres: {
    creditNoteId: string;
    invoiceId: string;
    amountForeignCents: number;
  }) => { ok: boolean; error?: string };
  imputerAcompteSurFacture: (parametres: {
    depositPaymentId: string;
    invoiceId: string;
    amountForeignCents: number;
    date: string;
  }) => { ok: boolean; error?: string };
  comptabiliserLotFacturesVente: (
    lignes: {
      customerId: string;
      description: string;
      amountCents: number;
      taxRateId: string;
      date: string;
    }[]
  ) => Promise<{ ok: boolean; created: number; error?: string }>;
  enregistrerRemboursementClient: (parametres: {
    customerId: string;
    creditNoteId?: string;
    bankAccountId: string;
    date: string;
    amountCents: number;
    method: EncaissementClient['method'];
    reference: string;
    notes?: string;
  }) => { ok: boolean; error?: string };
  enregistrerOpportuniteCrm: (opportunite: OpportuniteCrm) => void;
  convertirOpportuniteEnDevis: (opportuniteId: string) => Promise<DocumentVente | null>;
  enregistrerContratClient: (contrat: ContratClient) => void;
  ajouterAvisClient: (avis: Omit<AvisClient, 'id'>) => void;
  basculerPublicationAvisClient: (avisId: string) => void;

  // Achats, Fournisseurs & Stocks
  enregistrerFournisseur: (fournisseur: Fournisseur) => void;
  enregistrerDocumentAchat: (
    doc: DocumentAchat,
    comptabiliserMaintenant: boolean,
    afficherSucces?: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
  approuverDocumentAchat: (docId: string) => Promise<{ ok: boolean; error?: string }>;
  enregistrerPaiementFournisseur: (paiement: PaiementFournisseur) => { ok: boolean; error?: string };
  enregistrerBonCommande: (bc: BonCommandeAchat) => void;
  receptionnerBonCommande: (parametres: {
    poId: string;
    date: string;
    warehouseId?: string;
    receivedByLine: Record<string, number>;
  }) => { ok: boolean; error?: string };
  convertirBonCommandeEnFacture: (
    poId: string,
    date: string
  ) => Promise<{ ok: boolean; error?: string; billNumber?: string }>;
  creerBonsCommandeReapprovisionnement: () => { ok: boolean; poCount: number; error?: string };
  ajusterStockProduit: (
    produitId: string,
    deltaQuantite: number,
    motif: string
  ) => { ok: boolean; error?: string };
  comptabiliserAjustementStockMulti: (parametres: {
    date: string;
    reason: string;
    items: { productId: string; qtyDelta: number }[];
  }) => { ok: boolean; error?: string };
  assemblerKitProduit: (parametres: {
    kitId: string;
    qty: number;
    date: string;
  }) => { ok: boolean; error?: string };
  comptabiliserLotDepenses: (
    lignes: {
      vendorId: string;
      accountId: string;
      bankAccountId: string;
      description: string;
      amountCents: number;
      taxRateId: string;
      date: string;
    }[]
  ) => Promise<{ ok: boolean; created: number; error?: string }>;
  encaisserRemboursementFournisseur: (parametres: {
    vendorCreditId: string;
    bankAccountId: string;
    date: string;
    amountCents: number;
    reference: string;
  }) => { ok: boolean; error?: string };

  // Banque, Rapprochement, Multi-devises & Taxes
  categoriserTransactionBancaire: (
    txId: string,
    compteId: string,
    tauxTaxeId?: string,
    libelle?: string
  ) => { ok: boolean; error?: string };
  rapprocherTransactionAvecDocument: (
    txId: string,
    typeDoc: 'facture' | 'facture_fournisseur',
    docId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  exclureTransactionBancaire: (txId: string) => void;
  ajouterRegleBancaire: (regle: RegleBancaire) => void;
  basculerPointageTransactionRapprochement: (rapprochementId: string, txId: string) => void;
  mettreAJourSoldeReleveRapprochement: (rapprochementId: string, soldeCentimes: number) => void;
  finaliserRapprochement: (rapprochementId: string) => { ok: boolean; error?: string };
  rouvrirRapprochement: (rapprochementId: string) => void;
  creerVirementBancaire: (parametres: {
    fromId: string;
    toId: string;
    amountBaseCents: number;
    date: string;
    memo: string;
  }) => { ok: boolean; error?: string };
  comptabiliserDepotBancaire: (parametres: {
    targetBankAccountId: string;
    date: string;
    memo: string;
    items: { sourceAccountId: string; description: string; amountCents: number }[];
  }) => { ok: boolean; error?: string };
  importerTransactionsBancaires: (
    compteBancaireId: string,
    transactions: Omit<TransactionBancaire, 'id' | 'bankAccountId' | 'status'>[]
  ) => void;
  emettreCheque: (cheque: Omit<ChequeEmis, 'id' | 'status'>) => { ok: boolean; error?: string };
  ventilerTransactionBancaire: (parametres: {
    txId: string;
    splits: {
      accountId: string;
      description: string;
      amountCents: number;
      taxRateId?: string;
      costCenterId?: string;
    }[];
  }) => { ok: boolean; error?: string };
  creerRapprochementBancaire: (parametres: {
    bankAccountId: string;
    statementDate: string;
    endingBalanceCents: number;
  }) => void;
  mettreAJourTauxChange: (devise: CodeDevise, tauxVersBase: number) => void;
  enregistrerTauxTaxe: (
    taxe: TauxTaxe
  ) => Promise<{ ok: boolean; error?: string; taxRate?: TauxTaxe }>;
  creerDeclarationTaxe: (dateDebut: string, dateFin: string, libelle: string) => void;
  payerDeclarationTaxe: (
    declarationId: string,
    compteBancaireId: string,
    date: string
  ) => { ok: boolean; error?: string };

  // Comptabilité, Immobilisations, Budgets, Paie & Projets
  enregistrerCompte: (compte: CompteComptable) => void;
  fusionnerComptes: (sourceId: string, cibleId: string) => void;
  comptabiliserEcritureManuelle: (parametres: {
    date: string;
    journal: CodeJournal;
    reference: string;
    memo: string;
    lines: LigneEcriture[];
  }, afficherSucces?: boolean) => Promise<{ ok: boolean; error?: string }>;
  extournerEcriture: (ecritureId: string, motif: string) => { ok: boolean; error?: string };
  basculerVerrouillagePeriode: (periodeId: string) => void;
  ajouterImmobilisation: (immobilisation: Immobilisation) => void;
  executerAmortissementImmobilisation: (
    immobilisationId: string,
    date: string
  ) => { ok: boolean; error?: string };
  cederImmobilisation: (parametres: {
    assetId: string;
    disposalDate: string;
    disposalAmountCents: number;
    bankAccountId?: string;
  }) => { ok: boolean; error?: string };
  enregistrerLigneBudget: (ligne: LigneBudget) => void;
  ajouterEmploye: (employe: Employe) => void;
  importerMassePaie: (parametres: {
    type: 'employes' | 'prestataires' | 'notes_frais';
    rows: Record<string, unknown>[];
    confirmDuplicateExpenses?: boolean;
  }) => Promise<{
    ok: boolean;
    createdCount: number;
    rejectedCount: number;
    rejected: { rowIndex: number; label?: string; reason: string }[];
    error?: string;
  }>;
  executerPaieMensuelle: (
    libellePeriode: string,
    datePaiement: string,
    payerImmediatement: boolean,
    compteBancaireId?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  mettreAJourStatutConge: (congeId: string, statut: DemandeConge['status']) => void;
  soumettreNoteFrais: (note: Omit<NoteFraisEmploye, 'id' | 'number' | 'status'>) => void;
  approuverNoteFrais: (noteId: string) => { ok: boolean; error?: string };
  rembourserNoteFrais: (
    noteId: string,
    compteBancaireId: string,
    date: string
  ) => { ok: boolean; error?: string };
  refuserNoteFrais: (noteId: string) => void;
  ajouterProjet: (projet: Projet) => Promise<{ ok: boolean; project?: Projet; error?: string }>;
  enregistrerTempsPasse: (saisie: Omit<SaisieTemps, 'id'>) => Promise<{ ok: boolean; error?: string }>;
  facturerTempsEnFacture: (
    projetId: string,
    saisieIds: string[],
    options?: { mode?: 'brouillon' | 'validee' }
  ) => Promise<{
    ok: boolean;
    error?: string;
    invoiceNumber?: string;
    status?: StatutDocumentVente;
  }>;
  enregistrerFeuilleTempsHebdo: (parametres: {
    projectId: string;
    employeeId: string;
    entries: { date: string; hours: number; description: string; isBillable: boolean }[];
  }) => Promise<{ ok: boolean; createdCount?: number; error?: string }>;
  ajouterTacheProjet: (
    projetId: string,
    tache: Omit<TacheProjet, 'id'>
  ) => Promise<{ ok: boolean; error?: string }>;

  // Automatisation, Documents, Espace comptable, Dimensions & Rapports
  ajouterPieceJointe: (piece: PieceJointe) => void;
  basculerIntegration: (id: string) => void;
  configurerIntegration: (parametres: {
    integrationId: string;
    mode: 'simulation' | 'api' | 'webhook';
    endpointUrl?: string;
    apiKey?: string;
    clearSecret?: boolean;
    syncFrequency: 'manuel' | 'horaire' | 'quotidien' | 'temps_reel';
    sandboxMode: boolean;
    status?: 'connectée' | 'déconnectée';
  }) => Promise<{ ok: boolean; integration?: IntegrationExterne; error?: string }>;
  testerIntegration: (
    integrationId: string
  ) => Promise<{ ok: boolean; simulated?: boolean; message?: string; error?: string }>;
  basculerChecklistComptable: (id: string) => void;
  ajouterCommentaireComptable: (
    commentaire: Omit<CommentaireComptable, 'id' | 'createdAt' | 'isResolved'>
  ) => void;
  resoudreCommentaireComptable: (id: string) => void;
  enregistrerCompteUtilisateur: (utilisateur: CompteUtilisateur) => void;
  mettreAJourProfilUtilisateur: (
    utilisateurId: string,
    modifs: Partial<
      Pick<
        CompteUtilisateur,
        | 'name'
        | 'email'
        | 'username'
        | 'avatarDataUrl'
        | 'jobTitle'
        | 'phone'
        | 'phoneE164'
        | 'phoneVerified'
        | 'phoneVerifiedAt'
        | 'bio'
        | 'twoFactorEnabled'
        | 'passwordHash'
        | 'planTier'
        | 'authProvider'
        | 'googleEmail'
        | 'preferredLanguage'
      >
    >
  ) => void;
  creerInvitationUtilisateur: (parametres: {
    recipientName?: string;
    email: string;
    role: TypeRole;
    customPermissions?: string[];
  }) => Promise<{
    ok: boolean;
    invitation?: InvitationUtilisateur;
    emailSent?: boolean;
    error?: string;
  }>;
  creerInvitationsLot: (parametres: {
    items: { email: string; recipientName?: string; role?: TypeRole; customPermissions?: string[] }[];
    defaultRole: TypeRole;
    defaultCustomPermissions?: string[];
  }) => Promise<{
    ok: boolean;
    created: InvitationUtilisateur[];
    rejected: { email: string; reason: string }[];
    error?: string;
  }>;
  renvoyerInvitationUtilisateur: (
    invitationId: string
  ) => Promise<{ ok: boolean; invitation?: InvitationUtilisateur; error?: string }>;
  revoquerInvitationUtilisateur: (
    invitationId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  enregistrerSuccursale: (etablissement: Etablissement) => void;
  enregistrerEntrepot: (entrepot: Entrepot) => void;
  enregistrerCentreCout: (centreCout: CentreCout) => void;
  enregistrerChampPersonnalise: (champ: DefinitionChampPersonnalise) => void;
  enregistrerModeleRecurrent: (modele: ModeleRecurrent) => void;
  basculerStatutModeleRecurrent: (id: string) => void;
  executerModeleRecurrentMaintenant: (
    id: string,
    dateExecution?: string,
    afficherSucces?: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
  executerTousModelesRecurrentsEchus: (dateReference?: string) => Promise<{ generatedCount: number }>;
  enregistrerRegleAutomatisation: (regle: RegleAutomatisation) => void;
  basculerRegleAutomatisation: (id: string) => void;
  creerCalendrierEtalement: (calendrier: CalendrierEtalement) => void;
  comptabiliserTrancheEtalement: (
    calendrierId: string,
    indiceTranche: number
  ) => { ok: boolean; error?: string };
  enregistrerVueRapport: (vue: Omit<VueRapportEnregistree, 'id' | 'createdAt'>) => void;
  supprimerVueRapport: (id: string) => void;
  enregistrerTacheInterne: (tache: TacheInterne) => void;
  basculerStatutTacheInterne: (tacheId: string) => void;
  supprimerTacheInterne: (tacheId: string) => void;
}

export interface ContexteActionsMagasin {
  lireEtat: () => EtatMagasinApplication;
  ecrireEtat: (
    partiel:
      | Partial<EtatMagasinApplication>
      | ((etat: EtatMagasinApplication) => Partial<EtatMagasinApplication>)
  ) => void;
  modifierEntrepriseActive: (
    modificateur: (entreprise: DossierEntreprise) => DossierEntreprise,
    enregistrerAnnulation?: boolean
  ) => Promise<ResultatSauvegardeApi>;
  creerAudit: (
    action: JournalAudit['action'],
    typeEntite: string,
    entiteId: string,
    libelleEntite: string,
    resumeApres?: string,
    resumeAvant?: string
  ) => JournalAudit;
}
