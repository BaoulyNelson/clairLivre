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
  ConfigModePaiementPOS,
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
  PreferencesNotifications,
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
  postLoginSplashActive: boolean;
  postLoginSyncCompleted: boolean;
  splashStage: 'session' | 'company' | 'indicators' | 'ready' | 'error';
  splashError: string | null;
  viewingPublicLanding: boolean;
  logoutModalOpen: boolean;
  newCompanyModalOpen: boolean;
  pendingPhoneChallenge: DefiOtpTelephone | null;
  currentUserId: string;
  currentUserRole: TypeRole;
  currentUserName: string;
  currentUserAvatarDataUrl: string;
  currentUserGooglePictureUrl: string;
  isSuperuser: boolean;
  isStaff: boolean;
  platformRole: string;
  require2faSetup: boolean;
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
  terminerSplashConnexion: () => void;
  revenirAConnexionDepuisSplash: () => void;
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
    emailVerificationProof?: string;
    emailVerificationChallengeId?: string;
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
    mode?: 'existing' | 'invitation' | 'created' | 'new_user_onboarding';
    nextRoute?: RouteApplication;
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
    paymentMethod?: string;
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
    proofImageDataUrl?: string;
  }) => Promise<{ ok: boolean; payment?: PaiementAbonnement; error?: string }>;
  preparerSessionPasserelleAction: (parametres: {
    transactionReference: string;
    paymentMethod: 'carte_en_ligne' | 'paypal';
  }) => Promise<{
    ok: boolean;
    configured?: boolean;
    gateway?: string;
    clientSecret?: string | null;
    publishableKey?: string | null;
    providerOrderId?: string | null;
    amountCents?: number;
    currency?: string;
    payment?: PaiementAbonnement;
    error?: string;
  }>;
  capturerPaiementPayPalAction: (parametres: {
    transactionReference: string;
    orderId: string;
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
  chargerApercuPlateformeAdmin: (period?: 'day' | 'week' | 'month') => Promise<ApercuAdminPlateforme | null>;
  majAbonnementEntreprisePlateforme: (
    companyId: string,
    payload: {
      planCode?: string;
      billingCycle?: FrequenceFacturation;
      status?: string;
      extendTrialDays?: number;
      commercialJustification?: string;
      reason: string;
      action?: 'suspend' | 'reactivate' | 'soft_delete' | 'restore';
      confirmCompanyName?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  gererProprietaireEntreprisePlateforme: (
    companyId: string,
    payload: {
      action: 'invite' | 'transfer';
      email?: string;
      name?: string;
      targetUserId?: string;
      reason: string;
    }
  ) => Promise<{ ok: boolean; inviteCode?: string; error?: string }>;
  relancerEntreprisePlateforme: (
    companyId: string,
    payload?: { reason?: string }
  ) => Promise<{ ok: boolean; emailsSent?: number; error?: string }>;
  actionsGroupeesEntreprisesPlateforme: (payload: {
    companyIds: string[];
    action: 'send_reminder' | 'change_status';
    status?: string;
    reason: string;
  }) => Promise<{ ok: boolean; processedCount?: number; emailsSent?: number; error?: string }>;
  exporterCsvEntreprisesPlateforme: () => Promise<{ ok: boolean; error?: string }>;
  majUtilisateurPlateforme: (
    userId: string,
    payload: {
      isActive?: boolean;
      isStaff?: boolean;
      platformRole?: string;
      twoFactorEnabled?: boolean;
      reason?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  deconnecterUtilisateurPlateforme: (
    userId: string,
    reason?: string
  ) => Promise<{ ok: boolean; revokedSessions?: number; error?: string }>;
  creerCouponPlateforme: (payload: {
    code: string;
    description?: string;
    discountType: 'percent' | 'fixed_cents';
    discountValue: number;
    currency?: string;
    applicablePlanCode?: string;
    maxRedemptions?: number | null;
    isActive?: boolean;
    reason?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  majCouponPlateforme: (
    couponId: string,
    payload: { isActive?: boolean; description?: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  supprimerCouponPlateforme: (couponId: string) => Promise<{ ok: boolean; error?: string }>;
  enregistrerFeatureFlagPlateforme: (payload: {
    key: string;
    name: string;
    description?: string;
    enabledGlobally: boolean;
    planCodes?: string[];
    companyIds?: string[];
  }) => Promise<{ ok: boolean; error?: string }>;
  creerTicketPlateforme: (payload: {
    subject: string;
    requesterEmail: string;
    companyId?: string;
    description?: string;
    category?: string;
    priority: 'basse' | 'normale' | 'haute' | 'urgente';
  }) => Promise<{ ok: boolean; error?: string }>;
  majTicketPlateforme: (payload: {
    id: string;
    status?: 'ouvert' | 'en_cours' | 'en_attente' | 'resolu' | 'ferme';
    priority?: 'basse' | 'normale' | 'haute' | 'urgente';
    resolutionNote?: string;
    assignedToName?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  creerAnnoncePlateforme: (payload: {
    title: string;
    message: string;
    severity: 'info' | 'warning' | 'maintenance';
    isActive: boolean;
    showBanner: boolean;
    sendEmailToOwners: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  majAnnoncePlateforme: (payload: {
    id: string;
    isActive?: boolean;
    showBanner?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  creerDemandeRgpdPlateforme: (payload: {
    companyId: string;
    requestType: 'export' | 'suppression';
    requesterEmail?: string;
    reason: string;
    processNow?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  majModeleEmailPlateforme: (payload: {
    key: string;
    subject: string;
    bodyText: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  gererAccesSupportPlateforme: (payload: {
    action: 'grant' | 'revoke';
    id?: string;
    companyId?: string;
    staffUserId?: string;
    durationHours?: number;
    reason?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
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
    planCode: string;
    planTier?: string;
    modality: ModaliteSouscription;
    billingCycle: FrequenceFacturation;
  }) => Promise<{ ok: boolean; error?: string }>;
  mettreAJourParametresEntreprise: (partiel: Partial<ParametresEntreprise>) => void;
  enregistrerPreferencesOperationnelles: (parametres: {
    posPaymentMethodsConfig?: ConfigModePaiementPOS[];
    notificationPreferences?: PreferencesNotifications;
  }) => Promise<{ ok: boolean; error?: string }>;
  mettreAJourConfigPlateforme: (partiel: Partial<ConfigPlateforme>) => void;
  reinitialiserConfigPlateforme: () => void;
  reinitialiserDonneesDemo: () => Promise<void>;
  restaurerSauvegardeEspace: (instantane: InstantaneEspace) => void;
  marquerSauvegardeTelechargee: () => void;

  // Ventes & Clients
  enregistrerClient: (client: Client) => Promise<ResultatSauvegardeApi>;
  enregistrerProduit: (produit: Produit) => Promise<ResultatSauvegardeApi & { product?: Produit }>;
  dupliquerProduit: (produitId: string) => Promise<{ ok: boolean; product?: Produit; error?: string }>;
  actionGroupeeProduits: (parametres: {
    productIds: string[];
    action: 'ACTIVER' | 'ARCHIVER' | 'CATEGORIE' | 'AJUSTER_PRIX_PCT';
    category?: string;
    percent?: number;
  }) => Promise<{ ok: boolean; updatedCount?: number; error?: string }>;
  enregistrerDocumentVente: (
    doc: DocumentVente,
    validerEtComptabiliser: boolean,
    afficherSucces?: boolean
  ) => Promise<{ ok: boolean; id?: string; number?: string; error?: string }>;
  mettreAJourStatutDocumentVente: (docId: string, statut: StatutDocumentVente) => Promise<void>;
  convertirDevisEnFacture: (devisId: string) => Promise<DocumentVente | null>;
  radierCreanceIrrecouvrable: (factureId: string) => Promise<{ ok: boolean; error?: string }>;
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
  }) => Promise<{ ok: boolean; error?: string }>;
  imputerAcompteSurFacture: (parametres: {
    depositPaymentId: string;
    invoiceId: string;
    amountForeignCents: number;
    date: string;
  }) => Promise<{ ok: boolean; error?: string }>;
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
  }) => Promise<{ ok: boolean; error?: string }>;
  enregistrerOpportuniteCrm: (opportunite: OpportuniteCrm) => Promise<{ ok: boolean; error?: string }>;
  convertirOpportuniteEnDevis: (opportuniteId: string) => Promise<DocumentVente | null>;
  enregistrerContratClient: (contrat: ContratClient) => Promise<{ ok: boolean; error?: string }>;
  ajouterAvisClient: (avis: Omit<AvisClient, 'id'>) => Promise<{ ok: boolean; error?: string }>;
  basculerPublicationAvisClient: (avisId: string) => Promise<{ ok: boolean; error?: string }>;

  // Achats, Fournisseurs & Stocks
  enregistrerFournisseur: (fournisseur: Fournisseur) => Promise<ResultatSauvegardeApi>;
  enregistrerDocumentAchat: (
    doc: DocumentAchat,
    comptabiliserMaintenant: boolean,
    afficherSucces?: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
  approuverDocumentAchat: (docId: string) => Promise<{ ok: boolean; error?: string }>;
  enregistrerPaiementFournisseur: (paiement: PaiementFournisseur) => Promise<{ ok: boolean; error?: string }>;
  enregistrerBonCommande: (bc: BonCommandeAchat) => Promise<ResultatSauvegardeApi>;
  receptionnerBonCommande: (parametres: {
    poId: string;
    date: string;
    warehouseId?: string;
    receivedByLine: Record<string, number>;
  }) => Promise<{ ok: boolean; error?: string }>;
  retournerBonCommandeFournisseur: (parametres: {
    poId: string;
    lineId?: string;
    productId?: string;
    quantity: number;
    date?: string;
    warehouseId?: string;
    reason?: string;
  }) => Promise<{ ok: boolean; returnNumber?: string; error?: string }>;
  convertirBonCommandeEnFacture: (
    poId: string,
    date: string
  ) => Promise<{ ok: boolean; error?: string; billNumber?: string }>;
  creerBonsCommandeReapprovisionnement: () => Promise<{ ok: boolean; poCount: number; error?: string }>;
  ajusterStockProduit: (
    produitId: string,
    deltaQuantite: number,
    motif: string
  ) => Promise<{ ok: boolean; error?: string }>;
  comptabiliserAjustementStockMulti: (parametres: {
    date: string;
    reason: string;
    items: { productId: string; qtyDelta: number }[];
  }) => Promise<{ ok: boolean; error?: string }>;
  assemblerKitProduit: (parametres: {
    kitId: string;
    qty: number;
    date: string;
  }) => Promise<{ ok: boolean; error?: string }>;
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
  }) => Promise<{ ok: boolean; error?: string }>;

  // Banque, Rapprochement, Multi-devises & Taxes
  categoriserTransactionBancaire: (
    txId: string,
    compteId: string,
    tauxTaxeId?: string,
    libelle?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  rapprocherTransactionAvecDocument: (
    txId: string,
    typeDoc: 'facture' | 'facture_fournisseur',
    docId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  exclureTransactionBancaire: (txId: string) => Promise<{ ok: boolean; error?: string }>;
  ajouterRegleBancaire: (regle: RegleBancaire) => Promise<{ ok: boolean; error?: string }>;
  basculerPointageTransactionRapprochement: (rapprochementId: string, txId: string) => Promise<void>;
  mettreAJourSoldeReleveRapprochement: (rapprochementId: string, soldeCentimes: number) => void;
  finaliserRapprochement: (rapprochementId: string) => Promise<{ ok: boolean; error?: string }>;
  rouvrirRapprochement: (rapprochementId: string) => Promise<{ ok: boolean; error?: string }>;
  creerVirementBancaire: (parametres: {
    fromId: string;
    toId: string;
    amountBaseCents: number;
    date: string;
    memo: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  comptabiliserDepotBancaire: (parametres: {
    targetBankAccountId: string;
    date: string;
    memo: string;
    items: { sourceAccountId: string; description: string; amountCents: number }[];
  }) => Promise<{ ok: boolean; error?: string }>;
  importerTransactionsBancaires: (
    compteBancaireId: string,
    transactions: Omit<TransactionBancaire, 'id' | 'bankAccountId' | 'status'>[]
  ) => Promise<{ ok: boolean; count?: number; error?: string }>;
  emettreCheque: (cheque: Omit<ChequeEmis, 'id' | 'status'>) => Promise<{ ok: boolean; error?: string }>;
  ventilerTransactionBancaire: (parametres: {
    txId: string;
    splits: {
      accountId: string;
      description: string;
      amountCents: number;
      taxRateId?: string;
      costCenterId?: string;
    }[];
  }) => Promise<{ ok: boolean; error?: string }>;
  creerRapprochementBancaire: (parametres: {
    bankAccountId: string;
    statementDate: string;
    endingBalanceCents: number;
  }) => Promise<{ ok: boolean; error?: string }>;
  mettreAJourTauxChange: (devise: CodeDevise, tauxVersBase: number) => Promise<{ ok: boolean; error?: string }>;
  enregistrerTauxTaxe: (
    taxe: TauxTaxe
  ) => Promise<{ ok: boolean; error?: string; taxRate?: TauxTaxe }>;
  creerDeclarationTaxe: (
    dateDebut: string,
    dateFin: string,
    libelle: string
  ) => Promise<{ ok: boolean; error?: string }>;
  payerDeclarationTaxe: (
    declarationId: string,
    compteBancaireId: string,
    date: string
  ) => Promise<{ ok: boolean; error?: string }>;

  // Comptabilité, Immobilisations, Budgets, Paie & Projets
  enregistrerCompte: (compte: CompteComptable) => Promise<{ ok: boolean; error?: string }>;
  fusionnerComptes: (sourceId: string, cibleId: string) => Promise<{ ok: boolean; error?: string }>;
  comptabiliserEcritureManuelle: (parametres: {
    date: string;
    journal: CodeJournal;
    reference: string;
    memo: string;
    lines: LigneEcriture[];
  }, afficherSucces?: boolean) => Promise<{ ok: boolean; error?: string }>;
  extournerEcriture: (ecritureId: string, motif: string) => Promise<{ ok: boolean; error?: string }>;
  basculerVerrouillagePeriode: (periodeId: string) => Promise<void>;
  ajouterImmobilisation: (immobilisation: Immobilisation) => Promise<{ ok: boolean; error?: string }>;
  executerAmortissementImmobilisation: (
    immobilisationId: string,
    date: string
  ) => Promise<{ ok: boolean; error?: string }>;
  cederImmobilisation: (parametres: {
    assetId: string;
    disposalDate: string;
    disposalAmountCents: number;
    bankAccountId?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  enregistrerLigneBudget: (ligne: LigneBudget) => Promise<{ ok: boolean; error?: string }>;
  ajouterEmploye: (employe: Employe) => Promise<{ ok: boolean; error?: string }>;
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
  mettreAJourStatutConge: (
    congeId: string,
    statut: DemandeConge['status']
  ) => Promise<{ ok: boolean; error?: string }>;
  soumettreNoteFrais: (
    note: Omit<NoteFraisEmploye, 'id' | 'number' | 'status'>
  ) => Promise<{ ok: boolean; error?: string }>;
  approuverNoteFrais: (noteId: string) => Promise<{ ok: boolean; error?: string }>;
  rembourserNoteFrais: (
    noteId: string,
    compteBancaireId: string,
    date: string
  ) => Promise<{ ok: boolean; error?: string }>;
  refuserNoteFrais: (noteId: string) => Promise<{ ok: boolean; error?: string }>;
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
  ) => Promise<boolean>;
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
  enregistrerRegleAutomatisation: (
    regle: RegleAutomatisation
  ) => Promise<{ ok: boolean; error?: string }>;
  basculerRegleAutomatisation: (id: string) => Promise<{ ok: boolean; error?: string }>;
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
