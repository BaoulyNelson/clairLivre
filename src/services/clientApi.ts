// ============================================================================
// CLIENT HTTP REST — CLAIRLIVRE (100 % API, ZÉRO localStorage)
// Dialogue avec le serveur API (/api/v1/...) ou directement avec Django/MySQL
// via VITE_API_URL / le proxy serveur.
// ============================================================================

import { definirGoogleClientIdRuntime } from '../utilitaires/googleOAuth';
import type {
  AbonnementEntreprise,
  AlerteEcheanceAbonnement,
  AccesSupportExceptionnelPlateforme,
  AnnonceGlobalePlateforme,
  ApercuAdminPlateforme,
  AvisClient,
  BonCommandeAchat,
  CampagneInventaire,
  CompteBancaire,
  ChequeEmis,
  Client,
  CodeDevise,
  CodeLangue,
  CompteComptable,
  ConfigModePaiementPOS,
  ConfigPasserelleFacturesEntreprise,
  ConfigPlateforme,
  ConfigurationPasserellesEnLigne,
  ContratClient,
  CouponPlateforme,
  CyclePaie,
  DemandeConge,
  DemandeRgpdPlateforme,
  DevisSouscription,
  DocumentAchat,
  DocumentVente,
  DonPlateformeResume,
  EligibiliteEssai,
  Employe,
  EncaissementClient,
  EntreeAuditPlateforme,
  EcritureComptable,
  EntrepriseResumePlateforme,
  FacturePortailPublic,
  FeatureFlagPlateforme,
  FormatDatePreference,
  Fournisseur,
  FrequenceFacturation,
  GrilleTarifairePOS,
  HistoriqueAbonnement,
  Immobilisation,
  IntegrationExterne,
  InvitationUtilisateur,
  JournalAudit,
  LigneBudget,
  LotStock,
  ModaliteSouscription,
  ModeleEmailPlateforme,
  MouvementCaissePOS,
  NoteFraisEmploye,
  OpportuniteCrm,
  PaiementAbonnement,
  PaiementFournisseur,
  ParametresEntreprise,
  PlanAbonnement,
  PosteCaissePOS,
  PreferencesNotifications,
  Produit,
  Projet,
  PromotionPOS,
  RapprochementBancaire,
  RegleBancaire,
  RegleAutomatisation,
  RouteApplication,
  SaisieTemps,
  SessionCaissePOS,
  SourceCodeBarre,
  StatutDocumentVente,
  TacheProjet,
  TauxTaxe,
  TicketSupportPlateforme,
  TransactionBancaire,
  TransfertStock,
  TypeCodeBarre,
  TypeRole,
  UtilisateurResumePlateforme,
  VarianteProduit,
} from '../types/comptabilite';
import { detecterPaysParDefautNavigateur } from '../utilitaires/telephone';
import type { InstantaneEspace } from './serviceDonnees';

const BASE_API = (
  (typeof import.meta !== 'undefined' &&
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL) ||
  ''
).replace(/\/$/, '');

export function obtenirUrlAdminDjango(): string {
  return BASE_API ? `${BASE_API}/clairLivre/` : '/clairLivre/';
}

let jetonSessionMemoire: string | null = null;
let entrepriseActiveMemoire: string | null = null;
let promesseRafraichissementEnCours: Promise<boolean> | null = null;

export function definirContexteApi(options: {
  token?: string | null;
  companyId?: string | null;
}): void {
  if (options.token !== undefined) {
    jetonSessionMemoire = options.token;
  }
  if (options.companyId !== undefined) {
    entrepriseActiveMemoire = options.companyId;
  }
}

export interface AlertesPaiementsEnAttente {
  companyPendingCount: number;
  companyVerificationCount: number;
  platformPendingCount: number;
  platformVerificationCount: number;
}

export interface ReponseEspaceApi {
  authenticated: boolean;
  hasRefreshCookie?: boolean;
  sessionRevoked?: boolean;
  googleClientId?: string | null;
  sessionToken?: string;
  currentUserId?: string;
  currentUserName?: string;
  currentUserEmail?: string;
  currentUserAvatarDataUrl?: string;
  currentUserGooglePictureUrl?: string;
  currentUserRole?: TypeRole;
  isSuperuser?: boolean;
  isStaff?: boolean;
  platformRole?: string;
  require2faSetup?: boolean;
  attachedCompaniesCount?: number;
  nextRoute?: RouteApplication;
  mustChangePassword?: boolean;
  passwordUpdatedAt?: string | null;
  pendingInvitations?: InvitationUtilisateur[];
  readNotificationKeys?: string[];
  pendingPaymentAlerts?: AlertesPaiementsEnAttente;
  platform?: ConfigPlateforme;
  workspace: InstantaneEspace | null;
  migrationSaveError?: string;
  usedBytes?: number;
  updatedAt?: string;
  networkError?: boolean;
  errorMessage?: string;
}

export interface RapportIntegriteAudit {
  valid: boolean;
  totalChecked: number;
  headHash: string;
  brokenAtIndex?: number;
  brokenItemId?: string;
  brokenItemLabel?: string;
  reason?: string;
}

interface JournalAuditApi {
  id: string;
  timestamp: string;
  user_id: string;
  user_name: string;
  user_role: TypeRole;
  action: JournalAudit['action'];
  entity_type: string;
  entity_id: string;
  entity_label: string;
  before_summary: string;
  after_summary: string;
  chain_index: number;
  previous_hash: string;
  hash: string;
}

export interface ReponseAuthApi {
  ok: boolean;
  status?: 'authenticated' | 'onboarding_required' | 'email_verification_required';
  requires2FA?: boolean;
  requiresPhoneOtp?: boolean;
  requiresEmailVerification?: boolean;
  emailSent?: boolean;
  devVerificationUrl?: string;
  challengeId?: string;
  channel?: 'email' | 'sms';
  maskedPhone?: string;
  expiresInSeconds?: number;
  resendCooldownSeconds?: number;
  retryAfterSeconds?: number;
  phoneE164?: string;
  phoneVerified?: boolean;
  phoneVerifiedAt?: string;
  userPreview?: { name: string; role: TypeRole; companyName: string };
  error?: string;
  message?: string;
  code?: string;
  invitedEmail?: string;
  googleEmail?: string;
  email?: string;
  name?: string;
  googleSub?: string;
  googleIdToken?: string;
  mode?: 'existing' | 'invitation' | 'created' | 'new_user_onboarding';
  sessionToken?: string;
  access?: string;
  currentUserId?: string;
  currentUserName?: string;
  currentUserEmail?: string;
  currentUserAvatarDataUrl?: string;
  currentUserGooglePictureUrl?: string;
  currentUserRole?: TypeRole;
  isSuperuser?: boolean;
  isStaff?: boolean;
  platformRole?: string;
  require2faSetup?: boolean;
  attachedCompaniesCount?: number;
  nextRoute?: RouteApplication;
  mustChangePassword?: boolean;
  passwordUpdatedAt?: string | null;
  pendingInvitations?: InvitationUtilisateur[];
  workspace?: InstantaneEspace;
  subscription?: AbonnementEntreprise;
  payment?: PaiementAbonnement | null;
  quote?: DevisSouscription;
}

export interface ReponseMonAbonnementApi {
  ok: boolean;
  canManage: boolean;
  canManagePricing?: boolean;
  subscription?: AbonnementEntreprise;
  plan?: PlanAbonnement;
  plans: PlanAbonnement[];
  trialAlert: AlerteEcheanceAbonnement;
  trialEligibility?: EligibiliteEssai;
  userLimit: {
    allowed: boolean;
    currentActiveUsers: number;
    maxUsers: number | null;
    reason?: string;
  };
  payments: PaiementAbonnement[];
  history: HistoriqueAbonnement[];
  gateway: {
    code: string;
    configured: boolean;
    devSimulationAllowed: boolean;
  };
  onlineGateways?: ConfigurationPasserellesEnLigne;
  error?: string;
}

const CHEMINS_SANS_AUTO_REFRESH = [
  '/api/v1/auth/connexion/',
  '/api/v1/auth/connexion-rapide/',
  '/api/v1/auth/inscription/',
  '/api/v1/auth/email/verifier/',
  '/api/v1/auth/email/renvoyer/',
  '/api/v1/auth/email/envoyer-otp-inscription/',
  '/api/v1/auth/email/verifier-otp-inscription/',
  '/api/v1/auth/email/envoyer-otp-compte/',
  '/api/v1/auth/email/verifier-code/',
  '/api/v1/auth/jeton/rafraichir/',
  '/api/v1/auth/deconnexion/',
  '/api/v1/auth/google/',
  '/api/v1/auth/telephone/',
  '/api/v1/auth/mot-de-passe/oublie/',
  '/api/v1/auth/mot-de-passe/reinitialiser/',
  '/api/v1/contact/demandes/',
];

function lireCookieCsrf(): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  const cookies = document.cookie.split(';');
  for (const brut of cookies) {
    const idx = brut.indexOf('=');
    if (idx <= 0) continue;
    const nom = brut.slice(0, idx).trim();
    if (nom === 'csrftoken') {
      try {
        return decodeURIComponent(brut.slice(idx + 1).trim());
      } catch {
        return brut.slice(idx + 1).trim();
      }
    }
  }
  return null;
}

function construireErreurReseau<T>(): { status: number; ok: boolean; data: T } {
  const estHorsLigne = typeof navigator !== 'undefined' && !navigator.onLine;
  const message = estHorsLigne
    ? 'Vous êtes hors ligne. Vérifiez votre connexion internet puis réessayez.'
    : 'Impossible de joindre le serveur ClairLivre. Vérifiez votre connexion puis réessayez.';
  return {
    status: 0,
    ok: false,
    data: {
      ok: false,
      offline: true,
      authenticated: false,
      workspace: null,
      error: message,
      detail: message,
    } as T,
  };
}

async function rafraichirJetonSession(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  if (promesseRafraichissementEnCours) {
    return promesseRafraichissementEnCours;
  }
  promesseRafraichissementEnCours = (async () => {
    try {
      const entetesRefresh: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      };
      const csrf = lireCookieCsrf();
      if (csrf) {
        entetesRefresh['X-CSRFToken'] = csrf;
      }
      const reponse = await fetch(`${BASE_API}/api/v1/auth/jeton/rafraichir/`, {
        method: 'POST',
        headers: entetesRefresh,
        body: JSON.stringify({}),
        credentials: 'include',
        cache: 'no-store',
      });
      if (!reponse.ok) {
        let codeErr = '';
        try {
          const bodyErr = (await reponse.json()) as { code?: string; detail?: string };
          codeErr = String(bodyErr?.code || '').trim();
        } catch {
          // Corps non JSON
        }
        if (reponse.status !== 403 && codeErr !== 'password_change_required') {
          jetonSessionMemoire = null;
        }
        return false;
      }
      const texte = await reponse.text();
      if (texte) {
        try {
          const data = JSON.parse(texte) as { access?: string; sessionToken?: string };
          const nouveauJeton = (data.sessionToken || data.access || '').trim();
          if (nouveauJeton) {
            jetonSessionMemoire = nouveauJeton;
          }
        } catch {
          // Cookies HttpOnly mis à jour côté serveur même sans JSON exploitable
        }
      }
      return true;
    } catch {
      return false;
    } finally {
      promesseRafraichissementEnCours = null;
    }
  })();
  return promesseRafraichissementEnCours;
}

async function appelApi<T>(
  chemin: string,
  init: RequestInit = {},
  tentativeApresRefresh = false
): Promise<{
  status: number;
  ok: boolean;
  data: T;
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return construireErreurReseau<T>();
  }

  const methode = (init.method || 'GET').toUpperCase();
  const entetes = new Headers(init.headers);
  if (!entetes.has('Content-Type') && init.body && !(typeof FormData !== 'undefined' && init.body instanceof FormData)) {
    entetes.set('Content-Type', 'application/json');
  }
  if (!entetes.has('X-Requested-With')) {
    entetes.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (!['GET', 'HEAD', 'OPTIONS', 'TRACE'].includes(methode) && !entetes.has('X-CSRFToken')) {
    const csrf = lireCookieCsrf();
    if (csrf) {
      entetes.set('X-CSRFToken', csrf);
    }
  }
  if (jetonSessionMemoire) {
    entetes.set('Authorization', `Bearer ${jetonSessionMemoire}`);
  }
  if (entrepriseActiveMemoire) {
    entetes.set('X-Company-Id', entrepriseActiveMemoire);
  }

  let reponse: Response;
  try {
    reponse = await fetch(`${BASE_API}${chemin}`, {
      ...init,
      headers: entetes,
      credentials: 'include',
      cache: init.cache ?? 'no-store',
    });
  } catch {
    return construireErreurReseau<T>();
  }

  if (
    reponse.status === 401 &&
    !tentativeApresRefresh &&
    !CHEMINS_SANS_AUTO_REFRESH.some((prefixe) => chemin.startsWith(prefixe))
  ) {
    let estBlocageMdpTemp = false;
    try {
      const cloneJson = (await reponse.clone().json()) as { code?: string; detail?: string };
      estBlocageMdpTemp = cloneJson?.code === 'password_change_required';
    } catch {
      // Corps non JSON
    }
    if (!estBlocageMdpTemp) {
      const rafraichi = await rafraichirJetonSession();
      if (rafraichi) {
        return appelApi<T>(chemin, init, true);
      }
    }
  }

  let texte = '';
  try {
    texte = await reponse.text();
  } catch {
    return construireErreurReseau<T>();
  }
  let data = {} as T;
  if (texte) {
    try {
      data = JSON.parse(texte) as T;
    } catch {
      data = {} as T;
    }
  }
  if (
    !reponse.ok &&
    typeof window !== 'undefined' &&
    !chemin.includes('/api/v1/abonnements/mon-espace') &&
    (reponse.status === 402 ||
      (data &&
        typeof data === 'object' &&
        ((data as Record<string, unknown>).code === 'subscription_expired' ||
          (data as Record<string, unknown>).code === 'subscription_pending_payment')))
  ) {
    window.dispatchEvent(new CustomEvent('clairlivre:subscription-expired', { detail: { path: chemin } }));
  }
  return { status: reponse.status, ok: reponse.ok, data };
}

function extraireMessageErreurApi(data: unknown, fallback: string): string {
  if (!data || typeof data !== 'object') return fallback;
  const obj = data as Record<string, unknown>;
  if (typeof obj.error === 'string' && obj.error.trim()) return obj.error;
  if (typeof obj.detail === 'string' && obj.detail.trim()) return obj.detail;
  for (const val of Object.values(obj)) {
    if (typeof val === 'string' && val.trim()) return val;
    if (Array.isArray(val)) {
      const premier = val.find((x) => typeof x === 'string' && x.trim());
      if (typeof premier === 'string') return premier;
    }
  }
  return fallback;
}

export const clientApi = {
  async obtenirGeoDefaults(): Promise<{
    ok: boolean;
    countryCode: string;
    countryName: string;
    currency: CodeDevise;
    timezone: string;
    locale: string;
    language: CodeLangue;
    countryPackCode: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      countryCode?: string;
      countryName?: string;
      currency?: CodeDevise;
      timezone?: string;
      locale?: string;
      language?: CodeLangue;
      countryPackCode?: string;
    }>('/api/v1/geo-defaults/', { method: 'GET' });
    return {
      ok: res.ok && Boolean(res.data.countryCode),
      countryCode: (res.data.countryCode || detecterPaysParDefautNavigateur()).toUpperCase(),
      countryName: res.data.countryName || '',
      currency: res.data.currency || 'USD',
      timezone: res.data.timezone || 'UTC',
      locale: res.data.locale || 'fr-FR',
      language: res.data.language || 'fr',
      countryPackCode: res.data.countryPackCode || 'INTL_IFRS',
    };
  },

  async chargerEspaceEtSession(companyId?: string | null): Promise<ReponseEspaceApi> {
    const cid = (companyId || '').trim();
    const qs = cid ? `?entreprise=${encodeURIComponent(cid)}` : '';
    const entetes = cid ? { 'X-Company-Id': cid } : undefined;
    let res = await appelApi<ReponseEspaceApi>(`/api/v1/noyau/espace/${qs}`, {
      method: 'GET',
      headers: entetes,
    });
    if (!res.data.authenticated && res.data.hasRefreshCookie && !res.data.sessionRevoked) {
      const rafraichi = await rafraichirJetonSession();
      if (rafraichi) {
        res = await appelApi<ReponseEspaceApi>(
          `/api/v1/noyau/espace/${qs}`,
          {
            method: 'GET',
            headers: entetes,
          },
          true
        );
      }
    }
    if (res.data.googleClientId) {
      definirGoogleClientIdRuntime(res.data.googleClientId);
    }
    if (res.data.sessionToken) {
      jetonSessionMemoire = res.data.sessionToken;
    } else if (!res.data.authenticated && res.status !== 0) {
      jetonSessionMemoire = null;
    }
    if (res.data.workspace?.activeCompanyId) {
      entrepriseActiveMemoire = res.data.workspace.activeCompanyId;
    }
    if (!res.ok && (res.status === 0 || res.status >= 500)) {
      const errMsg = (res.data as unknown as { error?: string })?.error;
      return {
        ...res.data,
        networkError: true,
        ...(errMsg ? { errorMessage: errMsg } : {}),
      };
    }
    return res.data;
  },

  async definirEntrepriseActiveServeur(companyId: string): Promise<{
    ok: boolean;
    companyId?: string;
    currentUserRole?: TypeRole;
    pendingInvitations?: InvitationUtilisateur[];
    error?: string;
  }> {
    entrepriseActiveMemoire = companyId;
    const res = await appelApi<{
      ok?: boolean;
      companyId?: string;
      currentUserRole?: TypeRole;
      pendingInvitations?: InvitationUtilisateur[];
      error?: string;
      detail?: string;
    }>('/api/v1/noyau/entreprise-active/', {
      method: 'POST',
      body: JSON.stringify({ companyId, company_id: companyId }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible de changer d'entreprise côté serveur."),
      };
    }
    return {
      ok: true,
      companyId: res.data.companyId || companyId,
      currentUserRole: res.data.currentUserRole,
      pendingInvitations: res.data.pendingInvitations,
    };
  },

  async chargerEtatNotificationsServeur(): Promise<{
    ok: boolean;
    readNotificationKeys: string[];
    pendingPaymentAlerts: AlertesPaiementsEnAttente;
    error?: string;
  }> {
    const defaut: AlertesPaiementsEnAttente = {
      companyPendingCount: 0,
      companyVerificationCount: 0,
      platformPendingCount: 0,
      platformVerificationCount: 0,
    };
    const res = await appelApi<{
      ok?: boolean;
      readNotificationKeys?: string[];
      pendingPaymentAlerts?: Partial<AlertesPaiementsEnAttente>;
      error?: string;
      detail?: string;
    }>('/api/v1/noyau/notifications/');
    if (!res.ok) {
      return {
        ok: false,
        readNotificationKeys: [],
        pendingPaymentAlerts: defaut,
        error: extraireMessageErreurApi(res.data, 'Impossible de charger les notifications.'),
      };
    }
    const alertes = res.data.pendingPaymentAlerts || {};
    return {
      ok: true,
      readNotificationKeys: Array.isArray(res.data.readNotificationKeys)
        ? res.data.readNotificationKeys.filter((k): k is string => typeof k === 'string')
        : [],
      pendingPaymentAlerts: {
        companyPendingCount: Number(alertes.companyPendingCount) || 0,
        companyVerificationCount: Number(alertes.companyVerificationCount) || 0,
        platformPendingCount: Number(alertes.platformPendingCount) || 0,
        platformVerificationCount: Number(alertes.platformVerificationCount) || 0,
      },
    };
  },

  async marquerNotificationsLuesServeur(
    keys: string[],
    action: 'lire' | 'non_lu' = 'lire'
  ): Promise<{
    ok: boolean;
    readNotificationKeys?: string[];
    error?: string;
  }> {
    const clesPropres = Array.from(
      new Set(keys.map((k) => k.trim().toLowerCase()).filter(Boolean))
    );
    if (clesPropres.length === 0) {
      return { ok: true };
    }
    const res = await appelApi<{
      ok?: boolean;
      readNotificationKeys?: string[];
      error?: string;
      detail?: string;
    }>('/api/v1/noyau/notifications/lues/', {
      method: 'POST',
      body: JSON.stringify({ keys: clesPropres, action }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          'Impossible de mettre à jour le statut de lecture des notifications.'
        ),
      };
    }
    return {
      ok: true,
      readNotificationKeys: Array.isArray(res.data.readNotificationKeys)
        ? res.data.readNotificationKeys.filter((k): k is string => typeof k === 'string')
        : undefined,
    };
  },

  async creerDocumentVenteServeur(document: {
    id: string;
    type: string;
    number: string;
    customerId: string;
    date: string;
    dueDate: string;
    currency: string;
    exchangeRate: number;
    shippingCents: number;
    depositAppliedCents: number;
    subtotalCents: number;
    discountTotalCents: number;
    taxTotalCents: number;
    withholdingCents: number;
    totalCents: number;
    paidCents: number;
    status: string;
    notes: string;
    legalMentions?: string;
    templateStyle?: string;
    locationId?: string;
    customFields?: Record<string, string>;
    isRecurring?: boolean;
    recurringInterval?: string;
    validerEtComptabiliser?: boolean;
    lines: Array<{
      productId?: string;
      description: string;
      quantity: number;
      unitPriceCents: number;
      discountPercent: number;
      taxRateId?: string;
      accountId?: string;
      costCenterId?: string;
      locationId?: string;
      projectId?: string;
      billableCustomerId?: string;
      subtotalCents: number;
      taxCents: number;
      totalCents: number;
    }>;
  }): Promise<{ ok: boolean; status?: number; error?: string; id?: string; number?: string }> {
    const uuidOrNull = (value?: string) =>
      value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
        ? value
        : null;
    const idExistant = uuidOrNull(document.id);
    const validerBrouillonExistant =
      Boolean(idExistant) &&
      Boolean(document.validerEtComptabiliser) &&
      ['facture', 'note_credit', 'recu_vente'].includes(document.type);
    const payload = {
      type: document.type,
      number: document.number,
      customer: document.customerId,
      date: document.date,
      due_date: document.dueDate,
      currency: document.currency,
      exchange_rate: document.exchangeRate,
      shipping_cents: document.shippingCents,
      deposit_applied_cents: document.depositAppliedCents,
      subtotal_cents: document.subtotalCents,
      discount_total_cents: document.discountTotalCents,
      tax_total_cents: document.taxTotalCents,
      withholding_cents: document.withholdingCents,
      total_cents: document.totalCents,
      status: validerBrouillonExistant ? 'brouillon' : document.status,
      notes: document.notes,
      legal_mentions: document.legalMentions || '',
      template_style: document.templateStyle || 'moderne',
      location_id: uuidOrNull(document.locationId),
      custom_fields: document.customFields || {},
      is_recurring: Boolean(document.isRecurring),
      recurring_interval: document.recurringInterval || '',
      lines: document.lines.map((line) => ({
        product: line.productId || null,
        description: line.description,
        quantity: line.quantity,
        unit_price_cents: line.unitPriceCents,
        discount_percent: line.discountPercent,
        tax_rate_id: line.taxRateId || null,
        account_id: uuidOrNull(line.accountId),
        cost_center_id: uuidOrNull(line.costCenterId),
        location_id: uuidOrNull(line.locationId),
        project_id: uuidOrNull(line.projectId),
        billable_customer_id: uuidOrNull(line.billableCustomerId),
        subtotal_cents: line.subtotalCents,
        tax_cents: line.taxCents,
        total_cents: line.totalCents,
      })),
    };
    const res = await appelApi<{ detail?: string; error?: string; id?: string; number?: string }>(
      idExistant ? `/api/v1/ventes/documents/${idExistant}/` : '/api/v1/ventes/documents/',
      {
        method: idExistant ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, 'Impossible de créer le document de vente sur le serveur.'),
      };
    }
    if (validerBrouillonExistant && idExistant) {
      const validation = await appelApi<{ detail?: string; error?: string; id?: string; number?: string }>(
        `/api/v1/ventes/documents/${idExistant}/valider/`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      if (!validation.ok) {
        return {
          ok: false,
          status: validation.status,
          error: extraireMessageErreurApi(
            validation.data,
            'Impossible de valider et comptabiliser le document.'
          ),
        };
      }
    }
    return {
      ok: true,
      status: res.status,
      id: typeof res.data.id === 'string' ? res.data.id : idExistant || undefined,
      number: typeof res.data.number === 'string' ? res.data.number : undefined,
    };
  },

  async creerEcritureComptableServeur(ecriture: {
    entryNumber: string;
    date: string;
    journal: string;
    reference: string;
    memo: string;
    createdBy: string;
    lines: EcritureComptable['lines'];
  }): Promise<{ ok: boolean; status?: number; entryNumber?: string; error?: string }> {
    const res = await appelApi<{ entry_number?: string; detail?: string }>(
      '/api/v1/comptabilite/ecritures/',
      {
        method: 'POST',
        body: JSON.stringify({
          entry_number: ecriture.entryNumber,
          date: ecriture.date,
          journal: ecriture.journal,
          reference: ecriture.reference,
          memo: ecriture.memo,
          source_type: 'ecriture_manuelle',
          created_by: ecriture.createdBy,
          lines: ecriture.lines.map((line) => ({
            account_code: line.accountCode,
            account_name: line.accountName,
            description: line.description,
            debit_cents: line.debitCents,
            credit_cents: line.creditCents,
            currency: line.currency,
            foreign_amount_cents: line.foreignAmountCents ?? null,
            exchange_rate: line.exchangeRate ?? null,
            contact_id: line.contactId || '',
            contact_name: line.contactName || '',
            cost_center_id: line.costCenterId || '',
            location_id: line.locationId || '',
            project_id: line.projectId || '',
            tax_rate_id: line.taxRateId || '',
          })),
        }),
      }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'enregistrer l'écriture comptable sur le serveur."
        ),
      };
    }
    return {
      ok: true,
      status: res.status,
      entryNumber: res.data.entry_number || ecriture.entryNumber,
    };
  },

  async enregistrerDocumentAchatServeur(
    document: DocumentAchat,
    postNow: boolean
  ): Promise<{
    ok: boolean;
    status?: number;
    documentStatus?: string;
    journalEntryId?: string | null;
    number?: string;
    error?: string;
  }> {
    const res = await appelApi<{
      status?: string;
      number?: string;
      journal_entry_id?: string | null;
      detail?: string;
    }>('/api/v1/achats/documents/', {
      method: 'POST',
      body: JSON.stringify({
        type: document.type,
        number: document.number,
        vendor: document.vendorId,
        date: document.date,
        due_date: document.dueDate,
        currency: document.currency,
        exchange_rate: document.exchangeRate,
        payment_method: document.paymentMethod || '',
        bank_account_id: document.bankAccountId || null,
        subtotal_cents: document.subtotalCents,
        tax_total_cents: document.taxTotalCents,
        withholding_cents: document.withholdingCents,
        total_cents: document.totalCents,
        paid_cents: 0,
        status: 'brouillon',
        is_billable_to_customer: Boolean(document.isBillableToCustomer),
        billable_customer_id: document.billableCustomerId || null,
        purchase_order_id: document.purchaseOrderId || null,
        location_id: document.locationId || null,
        cost_center_id: document.costCenterId || null,
        custom_fields: document.customFields || {},
        is_recurring: Boolean(document.isRecurring),
        recurring_interval: document.recurringInterval || '',
        attachment_id: document.attachmentId || null,
        notes: document.notes || '',
        post_now: postNow,
        lines: document.lines.map((line) => ({
          product_id: line.productId || null,
          description: line.description,
          quantity: line.quantity,
          unit_price_cents: line.unitPriceCents,
          discount_percent: line.discountPercent,
          tax_rate_id: line.taxRateId || null,
          account_id: line.accountId || null,
          cost_center_id: line.costCenterId || null,
          location_id: line.locationId || null,
          project_id: line.projectId || null,
          billable_customer_id: line.billableCustomerId || null,
          subtotal_cents: line.subtotalCents,
          tax_cents: line.taxCents,
          total_cents: line.totalCents,
        })),
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'enregistrer le document d'achat sur le serveur."
        ),
      };
    }
    return {
      ok: true,
      status: res.status,
      documentStatus: res.data.status,
      journalEntryId: res.data.journal_entry_id,
      number: res.data.number,
    };
  },

  async approuverDocumentAchatServeur(documentId: string): Promise<{
    ok: boolean;
    status?: number;
    error?: string;
  }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/achats/documents/${encodeURIComponent(documentId)}/approuver/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'approuver et de comptabiliser le document d'achat."
        ),
      };
    }
    return { ok: true, status: res.status };
  },

  async encaisserClientServeur(paiement: EncaissementClient): Promise<{
    ok: boolean;
    status?: number;
    error?: string;
  }> {
    const res = await appelApi<{ detail?: string }>('/api/v1/ventes/encaissements/', {
      method: 'POST',
      body: JSON.stringify({
        number: paiement.number,
        customer: paiement.customerId,
        date: paiement.date,
        bank_account_id: paiement.bankAccountId,
        method: paiement.method,
        currency: paiement.currency,
        exchange_rate: paiement.exchangeRate,
        amount_cents: paiement.amountCents,
        is_deposit: paiement.isDeposit,
        allocations: paiement.allocations.map((allocation) => ({
          documentId: allocation.documentId,
          documentNumber: allocation.documentNumber,
          amountCents: allocation.amountCents,
        })),
        reference: paiement.reference,
        notes: paiement.notes || '',
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'enregistrer l'encaissement client sur le serveur."
        ),
      };
    }
    return { ok: true, status: res.status };
  },

  async encaisserVentePOS(payload: {
    posTxId: string;
    occurredAt: string;
    date: string;
    txCurrency?: string;
    exchangeRate?: number;
    customerId?: string;
    customerName?: string;
    priceListId?: string;
    loyaltyPointsRedeemed?: number;
    paymentMethod: string;
    paymentChannelLabel?: string;
    bankAccountId?: string;
    sessionId?: string;
    cartDiscountPercent?: number;
    promoCode?: string;
    promoDiscountCents?: number;
    amountTenderedCents?: number;
    payments?: Array<{
      method: string;
      channelLabel?: string;
      currency: string;
      exchangeRate?: number;
      originalAmountCents: number;
      amountCents: number;
      reference?: string;
      bankAccountId?: string;
    }>;
    notes?: string;
    lines: Array<{
      productId?: string;
      variantId?: string;
      variantLabel?: string;
      batchNumber?: string;
      serialNumbers?: string[];
      sku?: string;
      description: string;
      quantity: number;
      unitPriceCents: number;
      originalUnitPriceCents?: number;
      priceOverridden?: boolean;
      discountPercent?: number;
      taxRateId?: string;
      taxRatePercent?: number;
    }>;
  }): Promise<{
    ok: boolean;
    status: number;
    offline?: boolean;
    code?: string;
    error?: string;
    serverState?: Record<string, unknown>;
    alreadySynced?: boolean;
    posTxId?: string;
    documentId?: string;
    receiptNumber?: string;
    date?: string;
    customerId?: string;
    customerName?: string;
    subtotalCents?: number;
    discountTotalCents?: number;
    promoCode?: string;
    promoDiscountCents?: number;
    loyaltyPointsUsed?: number;
    loyaltyPointsRedeemed?: number;
    loyaltyDiscountCents?: number;
    loyaltyPointsEarned?: number;
    priceListId?: string;
    exchangeRate?: number;
    taxTotalCents?: number;
    totalCents?: number;
    paidCents?: number;
    creditBalanceCents?: number;
    amountTenderedCents?: number;
    changeDueCents?: number;
    currency?: string;
    stockMovementsCount?: number;
    journalEntryNumber?: string | null;
  }> {
    const res = await appelApi<Record<string, unknown>>('/api/v1/ventes/pos/encaisser/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        offline: res.status === 0 || Boolean(res.data?.offline),
        code: typeof res.data?.code === 'string' ? res.data.code : undefined,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer la vente comptoir."),
        serverState:
          res.data && typeof res.data === 'object'
            ? {
                code: res.data.code,
                detail: res.data.detail,
                availableStock: res.data.availableStock,
                serverTotalCents: res.data.serverTotalCents,
              }
            : undefined,
      };
    }
    const ptsUsed =
      typeof res.data?.loyaltyPointsRedeemed === 'number'
        ? res.data.loyaltyPointsRedeemed
        : typeof res.data?.loyaltyPointsUsed === 'number'
          ? res.data.loyaltyPointsUsed
          : undefined;
    return {
      ok: true,
      status: res.status,
      alreadySynced: Boolean(res.data?.alreadySynced),
      posTxId: typeof res.data?.posTxId === 'string' ? res.data.posTxId : payload.posTxId,
      documentId: typeof res.data?.documentId === 'string' ? res.data.documentId : undefined,
      receiptNumber: typeof res.data?.receiptNumber === 'string' ? res.data.receiptNumber : undefined,
      date: typeof res.data?.date === 'string' ? res.data.date : payload.date,
      customerId: typeof res.data?.customerId === 'string' ? res.data.customerId : undefined,
      customerName: typeof res.data?.customerName === 'string' ? res.data.customerName : undefined,
      subtotalCents: typeof res.data?.subtotalCents === 'number' ? res.data.subtotalCents : undefined,
      discountTotalCents:
        typeof res.data?.discountTotalCents === 'number' ? res.data.discountTotalCents : undefined,
      promoCode: typeof res.data?.promoCode === 'string' ? res.data.promoCode : undefined,
      promoDiscountCents:
        typeof res.data?.promoDiscountCents === 'number' ? res.data.promoDiscountCents : undefined,
      loyaltyPointsUsed: ptsUsed,
      loyaltyPointsRedeemed: ptsUsed,
      loyaltyDiscountCents:
        typeof res.data?.loyaltyDiscountCents === 'number' ? res.data.loyaltyDiscountCents : undefined,
      loyaltyPointsEarned:
        typeof res.data?.loyaltyPointsEarned === 'number' ? res.data.loyaltyPointsEarned : undefined,
      priceListId: typeof res.data?.priceListId === 'string' ? res.data.priceListId : undefined,
      exchangeRate: typeof res.data?.exchangeRate === 'number' ? res.data.exchangeRate : undefined,
      taxTotalCents: typeof res.data?.taxTotalCents === 'number' ? res.data.taxTotalCents : undefined,
      totalCents: typeof res.data?.totalCents === 'number' ? res.data.totalCents : undefined,
      paidCents: typeof res.data?.paidCents === 'number' ? res.data.paidCents : undefined,
      creditBalanceCents:
        typeof res.data?.creditBalanceCents === 'number' ? res.data.creditBalanceCents : undefined,
      amountTenderedCents:
        typeof res.data?.amountTenderedCents === 'number' ? res.data.amountTenderedCents : undefined,
      changeDueCents:
        typeof res.data?.changeDueCents === 'number' ? res.data.changeDueCents : undefined,
      currency: typeof res.data?.currency === 'string' ? res.data.currency : undefined,
      stockMovementsCount:
        typeof res.data?.stockMovementsCount === 'number' ? res.data.stockMovementsCount : undefined,
      journalEntryNumber:
        typeof res.data?.journalEntryNumber === 'string' ? res.data.journalEntryNumber : null,
    };
  },

  async sauvegarderEspace(
    workspace: InstantaneEspace,
    precedent?: InstantaneEspace
  ): Promise<{ ok: boolean; status?: number; usedBytes?: number; error?: string }> {
    if (workspace.activeCompanyId) {
      entrepriseActiveMemoire = workspace.activeCompanyId;
    }
    const CLES_FINANCIERES_VERROUILLEES = [
      'accounts',
      'journalEntries',
      'salesDocuments',
      'purchaseDocuments',
      'customerPayments',
      'vendorPayments',
      'bankAccounts',
      'bankTransactions',
      'bankRules',
      'bankReconciliations',
      'checks',
      'inventoryMovements',
      'taxDeclarations',
      'taxRates',
      'payRuns',
      'leaveRequests',
      'projects',
    ] as const;
    const companiesFiltrees: Record<string, unknown> = {};
    for (const [cid, comp] of Object.entries(workspace.companies || {})) {
      if (!comp || typeof comp !== 'object') {
        companiesFiltrees[cid] = comp;
        continue;
      }
      const prevComp = precedent?.companies?.[cid] as Record<string, unknown> | undefined;
      const copie: Record<string, unknown> = { ...(comp as unknown as Record<string, unknown>) };
      for (const cle of CLES_FINANCIERES_VERROUILLEES) {
        if (!prevComp || copie[cle] === prevComp[cle]) {
          delete copie[cle];
        }
      }
      companiesFiltrees[cid] = copie;
    }
    const workspaceAEnvoyer = {
      ...workspace,
      companies: companiesFiltrees,
    };
    const res = await appelApi<{
      ok?: boolean;
      usedBytes?: number;
      error?: string;
      detail?: string;
      fields?: string[];
    }>(
      '/api/v1/noyau/espace/',
      {
        method: 'PUT',
        body: JSON.stringify({ workspace: workspaceAEnvoyer }),
      }
    );
    const succes = res.ok && (res.data.ok ?? true);
    if (!succes) {
      const baseErr = extraireMessageErreurApi(
        res.data,
        res.status === 401
          ? 'Votre session a expiré. Reconnectez-vous avant de réessayer.'
          : res.status === 403
            ? 'Action refusée par les permissions du serveur.'
            : "Impossible d'enregistrer les modifications sur le serveur."
      );
      const champs = Array.isArray(res.data?.fields)
        ? res.data.fields.filter((f): f is string => typeof f === 'string' && f.length > 0)
        : [];
      return {
        ok: false,
        status: res.status,
        error: champs.length > 0 ? `${baseErr} (${champs.join(', ')})` : baseErr,
      };
    }
    return { ok: true, status: res.status, usedBytes: res.data.usedBytes };
  },

  async creerRegleAutomatisation(
    companyId: string,
    regle: RegleAutomatisation
  ): Promise<{ ok: boolean; regle?: RegleAutomatisation; error?: string }> {
    const { id: _id, ...payload } = regle;
    const res = await appelApi<{ id?: string; detail?: string; error?: string }>(
      '/api/v1/noyau/regles-automatisation/',
      {
        method: 'POST',
        headers: { 'X-Company-Id': companyId },
        body: JSON.stringify(payload),
      }
    );
    if (!res.ok || !res.data.id) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'enregistrer la règle d'automatisation sur le serveur."
        ),
      };
    }
    return { ok: true, regle: { ...regle, id: res.data.id } };
  },

  async chargerJournalAudit(
    companyId: string
  ): Promise<{ ok: boolean; logs?: JournalAudit[]; error?: string }> {
    const logs: JournalAudit[] = [];
    let page = 1;
    while (true) {
      const res = await appelApi<{
        next?: string | null;
        results?: JournalAuditApi[];
        detail?: string;
        error?: string;
      }>(`/api/v1/noyau/journal-audit/?page=${page}`, {
        method: 'GET',
        headers: { 'X-Company-Id': companyId },
      });
      if (!res.ok || !Array.isArray(res.data.results)) {
        return {
          ok: false,
          error: extraireMessageErreurApi(
            res.data,
            "Impossible de charger la piste d'audit depuis le serveur."
          ),
        };
      }
      logs.push(
        ...res.data.results.map((entry) => ({
          id: entry.id,
          timestamp: entry.timestamp,
          userId: entry.user_id,
          userName: entry.user_name,
          userRole: entry.user_role,
          action: entry.action,
          entityType: entry.entity_type,
          entityId: entry.entity_id,
          entityLabel: entry.entity_label,
          beforeSummary: entry.before_summary,
          afterSummary: entry.after_summary,
          chainIndex: entry.chain_index,
          previousHash: entry.previous_hash,
          hash: entry.hash,
        }))
      );
      if (!res.data.next) break;
      page += 1;
    }
    return { ok: true, logs };
  },

  async verifierJournalAudit(
    companyId: string
  ): Promise<{ ok: boolean; report?: RapportIntegriteAudit; error?: string }> {
    const res = await appelApi<RapportIntegriteAudit & { detail?: string; error?: string }>(
      '/api/v1/noyau/journal-audit/verifier-integrite/',
      {
        method: 'GET',
        headers: { 'X-Company-Id': companyId },
      }
    );
    if (!res.ok || typeof res.data.valid !== 'boolean') {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible de vérifier l'intégrité de la piste d'audit serveur."
        ),
      };
    }
    return { ok: true, report: res.data };
  },

  async basculerRegleAutomatisation(
    companyId: string,
    regleId: string
  ): Promise<{ ok: boolean; isActive?: boolean; error?: string }> {
    const res = await appelApi<{ is_active?: boolean; isActive?: boolean; detail?: string; error?: string }>(
      `/api/v1/noyau/regles-automatisation/${encodeURIComponent(regleId)}/basculer/`,
      {
        method: 'POST',
        headers: { 'X-Company-Id': companyId },
        body: JSON.stringify({}),
      }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible de modifier l'état de la règle d'automatisation."
        ),
      };
    }
    const isActive = res.data.is_active ?? res.data.isActive;
    if (typeof isActive !== 'boolean') {
      return { ok: false, error: "Le serveur n'a pas confirmé le nouvel état de la règle." };
    }
    return { ok: true, isActive };
  },

  async basculerVerrouillagePeriode(
    periodeId: string
  ): Promise<{ ok: boolean; isLocked?: boolean; error?: string }> {
    const res = await appelApi<{ is_locked?: boolean; detail?: string; error?: string }>(
      `/api/v1/noyau/periodes-fiscales/${encodeURIComponent(periodeId)}/verrouiller/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de modifier le verrouillage de la période.'),
      };
    }
    return { ok: true, isLocked: Boolean(res.data.is_locked) };
  },

  async enregistrerTauxTaxeServeur(
    taxe: TauxTaxe,
    baseAccounts?: CompteComptable[]
  ): Promise<{
    ok: boolean;
    created?: boolean;
    taxRate?: TauxTaxe;
    auditLog?: JournalAudit;
    error?: string;
    offline?: boolean;
  }> {
    const trouverCodeCompte = (accId?: string, fallback?: string): string | undefined => {
      if (!accId) return fallback;
      const found = baseAccounts?.find((a) => a.id === accId);
      if (found?.code) return found.code;
      if (accId.startsWith('acc_') && accId.length > 4) return accId.slice(4);
      return fallback;
    };
    const res = await appelApi<{
      ok?: boolean;
      created?: boolean;
      taxRate?: TauxTaxe;
      auditLog?: JournalAudit;
      detail?: string;
      error?: string;
      offline?: boolean;
    }>('/api/v1/noyau/taxes/enregistrer/', {
      method: 'POST',
      body: JSON.stringify({
        id: taxe.id,
        code: taxe.code,
        name: taxe.name,
        ratePercent: taxe.ratePercent,
        scope: taxe.scope,
        category: taxe.category,
        isCompound: taxe.isCompound,
        isWithholding: taxe.isWithholding,
        collectedAccountId: taxe.collectedAccountId,
        deductibleAccountId: taxe.deductibleAccountId,
        collectedAccountCode: trouverCodeCompte(
          taxe.collectedAccountId,
          taxe.isWithholding ? '2420' : '2410'
        ),
        deductibleAccountCode: trouverCodeCompte(
          taxe.deductibleAccountId,
          taxe.isWithholding ? '1420' : '1410'
        ),
        isActive: taxe.isActive,
      }),
    });
    if (!res.ok || !res.data?.taxRate) {
      return {
        ok: false,
        offline: Boolean(res.data?.offline || res.status === 0),
        error: extraireMessageErreurApi(
          res.data,
          res.status === 403
            ? 'Accès refusé : droits comptables requis pour configurer les taxes.'
            : "Impossible d'enregistrer le taux de taxe sur le serveur."
        ),
      };
    }
    return {
      ok: true,
      created: Boolean(res.data.created),
      taxRate: res.data.taxRate,
      auditLog: res.data.auditLog,
    };
  },

  async reinitialiserEspace(): Promise<ReponseEspaceApi> {
    const res = await appelApi<ReponseEspaceApi>('/api/v1/noyau/espace/reinitialiser/', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    return res.data;
  },

  async mettreAJourPlateforme(partiel: Partial<ConfigPlateforme>): Promise<ConfigPlateforme | null> {
    const res = await appelApi<ConfigPlateforme>('/api/v1/noyau/plateforme/', {
      method: 'PATCH',
      body: JSON.stringify(partiel),
    });
    return res.ok ? res.data : null;
  },

  async connexionIdentifiants(parametres: {
    identifier?: string;
    email?: string;
    password: string;
    twoFactorCode?: string;
  }): Promise<ReponseAuthApi> {
    const identifier = (parametres.identifier ?? parametres.email ?? '').trim();
    const res = await appelApi<ReponseAuthApi & { detail?: string }>('/api/v1/auth/connexion/', {
      method: 'POST',
      body: JSON.stringify({
        identifier,
        password: parametres.password,
        twoFactorCode: parametres.twoFactorCode,
      }),
    });
    const token = res.data.sessionToken || res.data.access;
    if (res.ok && token) jetonSessionMemoire = token;
    if (res.data.workspace?.activeCompanyId) {
      entrepriseActiveMemoire = res.data.workspace.activeCompanyId;
    }
    if (!res.ok && !res.data.error && res.data.detail) {
      return {
        ok: false,
        error: res.data.detail,
        code: res.data.code,
        email: res.data.email,
        requiresEmailVerification: res.data.requiresEmailVerification,
        requires2FA: res.data.requires2FA,
        userPreview: res.data.userPreview,
        retryAfterSeconds: res.data.retryAfterSeconds,
      };
    }
    return res.data;
  },

  async demanderConnexionTelephone(parametres: {
    phone: string;
    countryCode: string;
    password: string;
  }): Promise<ReponseAuthApi> {
    const res = await appelApi<ReponseAuthApi & { detail?: string }>('/api/v1/auth/telephone/connexion/', {
      method: 'POST',
      body: JSON.stringify({
        phone: parametres.phone,
        countryCode: parametres.countryCode,
        country_code: parametres.countryCode,
        password: parametres.password,
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: res.data.error || res.data.detail || 'Impossible de lancer la connexion par téléphone.',
        retryAfterSeconds: res.data.retryAfterSeconds,
      };
    }
    return res.data;
  },

  async verifierOtpTelephone(parametres: {
    challengeId: string;
    code: string;
  }): Promise<ReponseAuthApi> {
    const res = await appelApi<ReponseAuthApi & { detail?: string }>('/api/v1/auth/telephone/verifier-otp/', {
      method: 'POST',
      body: JSON.stringify({
        challengeId: parametres.challengeId,
        challenge_id: parametres.challengeId,
        code: parametres.code,
      }),
    });
    const token = res.data.sessionToken || res.data.access;
    if (res.ok && token) jetonSessionMemoire = token;
    if (res.data.workspace?.activeCompanyId) {
      entrepriseActiveMemoire = res.data.workspace.activeCompanyId;
    }
    if (!res.ok) {
      return {
        ok: false,
        error: res.data.error || res.data.detail || 'Code de vérification invalide.',
        retryAfterSeconds: res.data.retryAfterSeconds,
      };
    }
    return res.data;
  },

  async renvoyerOtpTelephone(parametres: {
    challengeId: string;
  }): Promise<ReponseAuthApi> {
    const res = await appelApi<ReponseAuthApi & { detail?: string }>('/api/v1/auth/telephone/renvoyer-otp/', {
      method: 'POST',
      body: JSON.stringify({
        challengeId: parametres.challengeId,
        challenge_id: parametres.challengeId,
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: res.data.error || res.data.detail || 'Impossible de renvoyer le code SMS.',
        retryAfterSeconds: res.data.retryAfterSeconds,
      };
    }
    return res.data;
  },

  async demanderOtpVerificationTelephoneProfil(parametres: {
    phone: string;
    countryCode: string;
  }): Promise<ReponseAuthApi> {
    const res = await appelApi<ReponseAuthApi & { detail?: string }>(
      '/api/v1/auth/profil/telephone/demander-otp/',
      {
        method: 'POST',
        body: JSON.stringify({
          phone: parametres.phone,
          countryCode: parametres.countryCode,
          country_code: parametres.countryCode,
        }),
      }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: res.data.error || res.data.detail || "Impossible d'envoyer le code SMS.",
        retryAfterSeconds: res.data.retryAfterSeconds,
        workspace: res.data.workspace,
      };
    }
    return res.data;
  },

  async verifierOtpTelephoneProfil(parametres: {
    challengeId: string;
    code: string;
  }): Promise<ReponseAuthApi> {
    const res = await appelApi<ReponseAuthApi & { detail?: string }>(
      '/api/v1/auth/profil/telephone/verifier-otp/',
      {
        method: 'POST',
        body: JSON.stringify({
          challengeId: parametres.challengeId,
          challenge_id: parametres.challengeId,
          code: parametres.code,
        }),
      }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: res.data.error || res.data.detail || 'Code de vérification invalide.',
        retryAfterSeconds: res.data.retryAfterSeconds,
      };
    }
    return res.data;
  },

  async inscriptionEspace(parametres: {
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
  }): Promise<ReponseAuthApi> {
    const corps = {
      ...parametres,
      full_name: parametres.fullName,
      country_code: parametres.countryCode,
      company_country_code: parametres.companyCountryCode,
      company_name: parametres.companyName,
      primary_currency: parametres.primaryCurrency,
      tax_id_label: parametres.taxIdLabel,
      date_format: parametres.dateFormat,
      country_pack_code: parametres.countryPackCode,
      accounting_standard: parametres.accountingStandard,
      indirect_tax_label: parametres.indirectTaxLabel,
      tax_authority_name: parametres.taxAuthorityName,
      fiscal_year_start_month: parametres.fiscalYearStartMonth,
      plan_tier: parametres.planTier,
      plan_code: parametres.planCode,
      billing_cycle: parametres.billingCycle,
      idempotency_key: parametres.idempotencyKey,
      two_factor_enabled: parametres.twoFactorEnabled,
      email_verification_proof: parametres.emailVerificationProof,
      email_verification_challenge_id: parametres.emailVerificationChallengeId,
    };
    const res = await appelApi<ReponseAuthApi & { detail?: string }>('/api/v1/auth/inscription/', {
      method: 'POST',
      body: JSON.stringify(corps),
    });
    const token = res.data.sessionToken || res.data.access;
    if (res.ok && token) jetonSessionMemoire = token;
    if (res.data.workspace?.activeCompanyId) {
      entrepriseActiveMemoire = res.data.workspace.activeCompanyId;
    }
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          res.status >= 500
            ? `Erreur serveur (${res.status}) lors de la création de l'espace.`
            : "Impossible de créer l'espace."
        ),
      };
    }
    return res.data;
  },

  async verifierEmailServeur(token: string): Promise<{
    ok: boolean;
    alreadyVerified?: boolean;
    email?: string;
    code?: string;
    message?: string;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      alreadyVerified?: boolean;
      email?: string;
      code?: string;
      message?: string;
      error?: string;
      detail?: string;
    }>('/api/v1/auth/email/verifier/', {
      method: 'POST',
      body: JSON.stringify({ token: token.trim() }),
    });
    if (!res.ok) {
      return {
        ok: false,
        code: res.data.code,
        email: res.data.email,
        error: extraireMessageErreurApi(
          res.data,
          'Ce lien de confirmation est invalide ou expiré.'
        ),
      };
    }
    return {
      ok: true,
      alreadyVerified: Boolean(res.data.alreadyVerified),
      email: res.data.email,
      message: res.data.message,
    };
  },

  async renvoyerVerificationEmailServeur(email: string): Promise<{
    ok: boolean;
    emailSent?: boolean;
    resendCooldownSeconds?: number;
    retryAfterSeconds?: number;
    devVerificationUrl?: string;
    message?: string;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      emailSent?: boolean;
      resendCooldownSeconds?: number;
      retryAfterSeconds?: number;
      devVerificationUrl?: string;
      message?: string;
      error?: string;
      detail?: string;
    }>('/api/v1/auth/email/renvoyer/', {
      method: 'POST',
      body: JSON.stringify({ email: email.trim().toLowerCase() }),
    });
    if (!res.ok) {
      return {
        ok: false,
        retryAfterSeconds: res.data.retryAfterSeconds,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible de renvoyer l'e-mail de confirmation."
        ),
      };
    }
    return {
      ok: true,
      emailSent: res.data.emailSent,
      resendCooldownSeconds: res.data.resendCooldownSeconds,
      devVerificationUrl: res.data.devVerificationUrl,
      message: res.data.message,
    };
  },

  async envoyerOtpEmailInscription(parametres: {
    email: string;
    fullName?: string;
    language?: CodeLangue;
  }): Promise<{
    ok: boolean;
    challengeId?: string;
    email?: string;
    destinationMasked?: string;
    expiresInSeconds?: number;
    resendCooldownSeconds?: number;
    retryAfterSeconds?: number;
    emailSent?: boolean;
    providerConfigured?: boolean;
    devCode?: string;
    code?: string;
    message?: string;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      challengeId?: string;
      email?: string;
      destinationMasked?: string;
      expiresInSeconds?: number;
      resendCooldownSeconds?: number;
      retryAfterSeconds?: number;
      emailSent?: boolean;
      providerConfigured?: boolean;
      devCode?: string;
      code?: string;
      message?: string;
      error?: string;
      detail?: string;
    }>('/api/v1/auth/email/envoyer-otp-inscription/', {
      method: 'POST',
      body: JSON.stringify({
        email: parametres.email.trim().toLowerCase(),
        fullName: parametres.fullName?.trim() || '',
        language: parametres.language || 'fr',
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        code: res.data.code,
        challengeId: res.data.challengeId,
        retryAfterSeconds: res.data.retryAfterSeconds,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'envoyer le code de vérification par courriel."
        ),
      };
    }
    return {
      ok: true,
      challengeId: res.data.challengeId,
      email: res.data.email,
      destinationMasked: res.data.destinationMasked,
      expiresInSeconds: res.data.expiresInSeconds,
      resendCooldownSeconds: res.data.resendCooldownSeconds,
      emailSent: res.data.emailSent,
      providerConfigured: res.data.providerConfigured,
      devCode: res.data.devCode,
      message: res.data.message,
    };
  },

  async verifierOtpEmailInscription(parametres: {
    challengeId: string;
    email: string;
    code: string;
  }): Promise<{
    ok: boolean;
    email?: string;
    emailVerified?: boolean;
    challengeId?: string;
    emailVerificationProof?: string;
    message?: string;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      email?: string;
      emailVerified?: boolean;
      challengeId?: string;
      emailVerificationProof?: string;
      message?: string;
      error?: string;
      detail?: string;
    }>('/api/v1/auth/email/verifier-otp-inscription/', {
      method: 'POST',
      body: JSON.stringify({
        challengeId: parametres.challengeId.trim(),
        email: parametres.email.trim().toLowerCase(),
        code: parametres.code.replace(/\D+/g, ''),
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          'Code de vérification invalide ou expiré.'
        ),
      };
    }
    return {
      ok: true,
      email: res.data.email,
      emailVerified: Boolean(res.data.emailVerified),
      challengeId: res.data.challengeId,
      emailVerificationProof: res.data.emailVerificationProof,
      message: res.data.message,
    };
  },

  async envoyerOtpEmailCompte(parametres: {
    email: string;
    language?: CodeLangue;
  }): Promise<{
    ok: boolean;
    challengeId?: string;
    expiresInSeconds?: number;
    resendCooldownSeconds?: number;
    retryAfterSeconds?: number;
    emailSent?: boolean;
    providerConfigured?: boolean;
    devCode?: string;
    message?: string;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      challengeId?: string;
      expiresInSeconds?: number;
      resendCooldownSeconds?: number;
      retryAfterSeconds?: number;
      emailSent?: boolean;
      providerConfigured?: boolean;
      devCode?: string;
      message?: string;
      error?: string;
      detail?: string;
    }>('/api/v1/auth/email/envoyer-otp-compte/', {
      method: 'POST',
      body: JSON.stringify({
        email: parametres.email.trim().toLowerCase(),
        language: parametres.language || 'fr',
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        challengeId: res.data.challengeId,
        retryAfterSeconds: res.data.retryAfterSeconds,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'envoyer le code de vérification."
        ),
      };
    }
    return {
      ok: true,
      challengeId: res.data.challengeId,
      expiresInSeconds: res.data.expiresInSeconds,
      resendCooldownSeconds: res.data.resendCooldownSeconds,
      emailSent: res.data.emailSent,
      providerConfigured: res.data.providerConfigured,
      devCode: res.data.devCode,
      message: res.data.message,
    };
  },

  async verifierOtpEmailCompte(parametres: {
    challengeId: string;
    email: string;
    code: string;
  }): Promise<{
    ok: boolean;
    email?: string;
    emailVerified?: boolean;
    message?: string;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      email?: string;
      emailVerified?: boolean;
      message?: string;
      error?: string;
      detail?: string;
    }>('/api/v1/auth/email/verifier-code/', {
      method: 'POST',
      body: JSON.stringify({
        challengeId: parametres.challengeId.trim(),
        email: parametres.email.trim().toLowerCase(),
        code: parametres.code.replace(/\D+/g, ''),
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Code de vérification invalide ou expiré.'),
      };
    }
    return {
      ok: true,
      email: res.data.email,
      emailVerified: Boolean(res.data.emailVerified),
      message: res.data.message,
    };
  },

  async accepterInvitation(parametres: {
    codeOrEmail: string;
    fullName?: string;
    email?: string;
    username?: string;
    phone?: string;
    countryCode?: string;
    password: string;
    twoFactorEnabled?: boolean;
  }): Promise<ReponseAuthApi> {
    const corps: Record<string, unknown> = {
      codeOrEmail: parametres.codeOrEmail,
      code_or_email: parametres.codeOrEmail,
      password: parametres.password,
      ...(parametres.fullName?.trim()
        ? { fullName: parametres.fullName.trim(), full_name: parametres.fullName.trim() }
        : {}),
      ...(parametres.email?.trim() ? { email: parametres.email.trim().toLowerCase() } : {}),
      ...(parametres.username?.trim() ? { username: parametres.username.trim() } : {}),
      ...(parametres.phone?.trim() ? { phone: parametres.phone.trim() } : {}),
      ...(parametres.countryCode?.trim()
        ? { countryCode: parametres.countryCode.trim(), country_code: parametres.countryCode.trim() }
        : {}),
      ...(parametres.twoFactorEnabled !== undefined
        ? {
            twoFactorEnabled: parametres.twoFactorEnabled,
            two_factor_enabled: parametres.twoFactorEnabled,
          }
        : {}),
    };
    const res = await appelApi<ReponseAuthApi & { detail?: string }>('/api/v1/auth/invitation/', {
      method: 'POST',
      body: JSON.stringify(corps),
    });
    const token = res.data.sessionToken || res.data.access;
    if (res.ok && token) jetonSessionMemoire = token;
    if (res.data.workspace?.activeCompanyId) {
      entrepriseActiveMemoire = res.data.workspace.activeCompanyId;
    }
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible de valider l'invitation."),
      };
    }
    return res.data;
  },

  async verifierInvitationServeur(
    codeOrEmail: string,
    email?: string
  ): Promise<{ ok: boolean; invitation?: InvitationUtilisateur; error?: string }> {
    const params = new URLSearchParams();
    params.set('codeOrEmail', codeOrEmail.trim());
    if (email?.trim()) params.set('email', email.trim().toLowerCase());
    const res = await appelApi<{
      ok?: boolean;
      invitation?: InvitationUtilisateur;
      error?: string;
      detail?: string;
    }>(`/api/v1/auth/invitation/verifier/?${params.toString()}`, { method: 'GET' });
    if (!res.ok || !res.data.invitation) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Invitation introuvable, expirée ou déjà utilisée.'),
      };
    }
    return { ok: true, invitation: res.data.invitation };
  },

  async creerInvitationServeur(payload: {
    id?: string;
    code?: string;
    email: string;
    recipientName?: string;
    role: TypeRole;
    expiresAt?: string;
    customPermissions?: string[];
  }): Promise<{
    ok: boolean;
    invitation?: InvitationUtilisateur;
    emailSent?: boolean;
    error?: string;
  }> {
    const nomNet = (payload.recipientName || '').trim();
    const res = await appelApi<{
      ok?: boolean;
      invitation?: InvitationUtilisateur;
      emailSent?: boolean;
      id?: string;
      code?: string;
      email?: string;
      recipient_name?: string;
      recipientName?: string;
      role?: TypeRole;
      customPermissions?: string[];
      activationUrl?: string;
      entreprise?: string;
      companyId?: string;
      companyName?: string;
      invitedByName?: string;
      cree_le?: string;
      createdAt?: string;
      expires_at?: string;
      expiresAt?: string;
      status?: InvitationUtilisateur['status'];
      error?: string;
      detail?: string;
    }>('/api/v1/auth/invitations/', {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        recipientName: nomNet,
        recipient_name: nomNet,
        expires_at: payload.expiresAt,
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'enregistrer l'invitation sur le serveur."
        ),
      };
    }
    const invitationFormatee: InvitationUtilisateur | undefined =
      res.data.invitation ||
      (res.data.id && res.data.code
        ? {
            id: String(res.data.id),
            code: String(res.data.code),
            email: String(res.data.email || payload.email),
            recipientName: String(
              res.data.recipientName || res.data.recipient_name || nomNet || payload.email
            ),
            role: (res.data.role || payload.role) as TypeRole,
            ...(Array.isArray(res.data.customPermissions || payload.customPermissions)
              ? { customPermissions: res.data.customPermissions || payload.customPermissions }
              : {}),
            activationUrl:
              res.data.activationUrl ||
              `/?invitation=${encodeURIComponent(String(res.data.code))}#acces-espace`,
            companyId: String(res.data.companyId || res.data.entreprise || ''),
            companyName: String(res.data.companyName || ''),
            invitedByName: String(res.data.invitedByName || ''),
            createdAt: String(res.data.createdAt || res.data.cree_le || new Date().toISOString()),
            expiresAt: String(
              res.data.expiresAt ||
                res.data.expires_at ||
                new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
            ),
            status: res.data.status || 'en_attente',
          }
        : undefined);
    return {
      ok: true,
      invitation: invitationFormatee,
      emailSent: Boolean(res.data.emailSent),
    };
  },

  async creerInvitationsLotServeur(payload: {
    items: { email: string; recipientName?: string; role?: TypeRole; customPermissions?: string[] }[];
    defaultRole: TypeRole;
    defaultCustomPermissions?: string[];
    expiresInDays?: number;
  }): Promise<{
    ok: boolean;
    created: InvitationUtilisateur[];
    rejected: { email: string; reason: string }[];
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      created?: InvitationUtilisateur[];
      rejected?: { email: string; reason: string }[];
      error?: string;
      detail?: string;
    }>('/api/v1/auth/invitations/lot/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        created: Array.isArray(res.data?.created) ? res.data.created : [],
        rejected: Array.isArray(res.data?.rejected) ? res.data.rejected : [],
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'envoyer le lot d'invitations."
        ),
      };
    }
    return {
      ok: true,
      created: Array.isArray(res.data.created) ? res.data.created : [],
      rejected: Array.isArray(res.data.rejected) ? res.data.rejected : [],
    };
  },

  async renvoyerInvitationServeur(id: string): Promise<{
    ok: boolean;
    invitation?: InvitationUtilisateur;
    activationUrl?: string;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      invitation?: InvitationUtilisateur;
      activationUrl?: string;
      error?: string;
      detail?: string;
    }>(`/api/v1/auth/invitations/${encodeURIComponent(id)}/renvoyer/`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible de renvoyer l'invitation."),
      };
    }
    return {
      ok: true,
      invitation: res.data.invitation,
      activationUrl: res.data.activationUrl,
    };
  },

  async revoquerInvitationServeur(id: string): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ ok?: boolean; error?: string; detail?: string }>(
      `/api/v1/auth/invitations/${encodeURIComponent(id)}/revoquer/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return { ok: false, error: extraireMessageErreurApi(res.data, 'Révocation impossible.') };
    }
    return { ok: true };
  },

  async chargerMesInvitations(): Promise<{ ok: boolean; invitations: InvitationUtilisateur[] }> {
    const res = await appelApi<{ ok?: boolean; invitations?: InvitationUtilisateur[] }>(
      '/api/v1/auth/mes-invitations/',
      { method: 'GET' }
    );
    if (!res.ok) {
      return { ok: false, invitations: [] };
    }
    return { ok: true, invitations: res.data.invitations || [] };
  },

  async repondreInvitationServeur(
    identifiant: string,
    action: 'accepter' | 'refuser'
  ): Promise<{
    ok: boolean;
    action?: 'accepter' | 'refuser';
    companyId?: string;
    companyName?: string;
    role?: TypeRole;
    currentUserRole?: TypeRole;
    attachedCompaniesCount?: number;
    pendingInvitations?: InvitationUtilisateur[];
    workspace?: InstantaneEspace;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      action?: 'accepter' | 'refuser';
      companyId?: string;
      companyName?: string;
      role?: TypeRole;
      currentUserRole?: TypeRole;
      attachedCompaniesCount?: number;
      pendingInvitations?: InvitationUtilisateur[];
      workspace?: InstantaneEspace;
      error?: string;
      detail?: string;
    }>(`/api/v1/auth/mes-invitations/${encodeURIComponent(identifiant)}/repondre/`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible de traiter cette invitation."),
      };
    }
    if (action === 'accepter' && res.data.companyId) {
      entrepriseActiveMemoire = res.data.companyId;
    }
    return {
      ok: true,
      action: res.data.action || action,
      companyId: res.data.companyId,
      companyName: res.data.companyName,
      role: res.data.role,
      currentUserRole: res.data.currentUserRole,
      attachedCompaniesCount: res.data.attachedCompaniesCount,
      pendingInvitations: res.data.pendingInvitations,
      workspace: res.data.workspace,
    };
  },

  async connexionGoogle(parametres: {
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
  }): Promise<ReponseAuthApi> {
    const corps = {
      ...parametres,
      id_token: parametres.idToken,
      country_code: parametres.countryCode,
      company_country_code: parametres.companyCountryCode,
      company_name: parametres.companyName,
      primary_currency: parametres.primaryCurrency,
      tax_id_label: parametres.taxIdLabel,
      date_format: parametres.dateFormat,
      country_pack_code: parametres.countryPackCode,
      accounting_standard: parametres.accountingStandard,
      indirect_tax_label: parametres.indirectTaxLabel,
      tax_authority_name: parametres.taxAuthorityName,
      fiscal_year_start_month: parametres.fiscalYearStartMonth,
      plan_tier: parametres.planTier,
      plan_code: parametres.planCode,
      billing_cycle: parametres.billingCycle,
      idempotency_key: parametres.idempotencyKey,
      two_factor_enabled: parametres.twoFactorEnabled,
      invitation_code: parametres.invitationCode,
    };
    const res = await appelApi<
      ReponseAuthApi & {
        detail?: string;
        invited_email?: string;
        google_email?: string;
        google_sub?: string;
      }
    >('/api/v1/auth/google/', {
      method: 'POST',
      body: JSON.stringify(corps),
    });

    const token = res.data.sessionToken || res.data.access;
    if (res.ok && token) jetonSessionMemoire = token;
    if (res.data.workspace?.activeCompanyId) {
      entrepriseActiveMemoire = res.data.workspace.activeCompanyId;
    }

    if (res.data.status === 'onboarding_required') {
      return {
        ...res.data,
        ok: true,
        status: 'onboarding_required',
        email: res.data.email,
        name: res.data.name,
        googleSub: res.data.googleSub || res.data.google_sub,
        googleIdToken: res.data.googleIdToken || parametres.idToken,
        ...(token ? { sessionToken: token } : {}),
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          res.status >= 500
            ? `Erreur serveur (${res.status}) lors de la connexion Google.`
            : 'Connexion Google impossible.'
        ),
        code: res.data.code,
        invitedEmail: res.data.invitedEmail || res.data.invited_email,
        googleEmail: res.data.googleEmail || res.data.google_email,
      };
    }
    return res.data;
  },

  async definirMotDePasse(parametres: {
    currentPassword?: string;
    newPassword: string;
    revokeOtherSessions?: boolean;
  }): Promise<{
    ok: boolean;
    error?: string;
    workspace?: InstantaneEspace;
    hasUsablePassword?: boolean;
    mustChangePassword?: boolean;
    passwordUpdatedAt?: string | null;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      error?: string;
      detail?: string;
      sessionToken?: string;
      access?: string;
      refresh?: string;
      workspace?: InstantaneEspace;
      hasUsablePassword?: boolean;
      mustChangePassword?: boolean;
      passwordUpdatedAt?: string | null;
    }>('/api/v1/auth/mot-de-passe/', {
      method: 'POST',
      body: JSON.stringify({
        currentPassword: parametres.currentPassword,
        newPassword: parametres.newPassword,
        revokeOtherSessions: Boolean(parametres.revokeOtherSessions),
        current_password: parametres.currentPassword,
        new_password: parametres.newPassword,
        revoke_other_sessions: Boolean(parametres.revokeOtherSessions),
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de modifier le mot de passe.'),
      };
    }
    const nouveauJeton = res.data.sessionToken || res.data.access;
    if (nouveauJeton) {
      definirContexteApi({ token: nouveauJeton });
    }
    return {
      ok: true,
      workspace: res.data.workspace,
      hasUsablePassword: res.data.hasUsablePassword ?? true,
      mustChangePassword: res.data.mustChangePassword ?? false,
      passwordUpdatedAt: res.data.passwordUpdatedAt ?? null,
    };
  },

  async demanderReinitialisationMotDePasse(parametres: {
    identifier: string;
    channel?: 'auto' | 'email' | 'sms';
    countryCode?: string;
  }): Promise<ReponseAuthApi> {
    const codePays = (parametres.countryCode || detecterPaysParDefautNavigateur() || '').trim().toUpperCase();
    const res = await appelApi<ReponseAuthApi & { detail?: string }>('/api/v1/auth/mot-de-passe/oublie/', {
      method: 'POST',
      body: JSON.stringify({
        identifier: parametres.identifier.trim(),
        channel: parametres.channel || 'auto',
        ...(codePays ? { countryCode: codePays, country_code: codePays } : {}),
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible d’initier la réinitialisation du mot de passe.'),
        retryAfterSeconds: res.data.retryAfterSeconds,
      };
    }
    return { ...res.data, ok: true };
  },

  async renvoyerReinitialisationMotDePasse(parametres: {
    challengeId: string;
  }): Promise<ReponseAuthApi> {
    const res = await appelApi<ReponseAuthApi & { detail?: string }>(
      '/api/v1/auth/mot-de-passe/oublie/renvoyer/',
      {
        method: 'POST',
        body: JSON.stringify({
          challengeId: parametres.challengeId,
          challenge_id: parametres.challengeId,
        }),
      }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de renvoyer le code de réinitialisation.'),
        retryAfterSeconds: res.data.retryAfterSeconds,
      };
    }
    return { ...res.data, ok: true };
  },

  async reinitialiserMotDePasse(parametres: {
    challengeId: string;
    code: string;
    newPassword: string;
    confirmPassword?: string;
  }): Promise<{ ok: boolean; message?: string; error?: string; retryAfterSeconds?: number }> {
    const res = await appelApi<{
      ok?: boolean;
      message?: string;
      error?: string;
      detail?: string;
      retryAfterSeconds?: number;
    }>('/api/v1/auth/mot-de-passe/reinitialiser/', {
      method: 'POST',
      body: JSON.stringify({
        challengeId: parametres.challengeId,
        challenge_id: parametres.challengeId,
        code: parametres.code.trim(),
        newPassword: parametres.newPassword,
        new_password: parametres.newPassword,
        confirmPassword: parametres.confirmPassword ?? parametres.newPassword,
        confirm_password: parametres.confirmPassword ?? parametres.newPassword,
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de réinitialiser le mot de passe.'),
        retryAfterSeconds: res.data.retryAfterSeconds,
      };
    }
    return { ok: true, message: res.data.message };
  },

  async creerMembreDirectServeur(parametres: {
    fullName: string;
    email: string;
    username?: string;
    role: TypeRole;
    temporaryPassword: string;
    mustChangePassword?: boolean;
  }): Promise<{
    ok: boolean;
    membre?: {
      id: string;
      name: string;
      email: string;
      username?: string;
      role: TypeRole;
      mustChangePassword?: boolean;
      passwordUpdatedAt?: string;
    };
    workspace?: InstantaneEspace;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      membre?: {
        id: string;
        name: string;
        email: string;
        username?: string;
        role: TypeRole;
        mustChangePassword?: boolean;
        passwordUpdatedAt?: string;
      };
      workspace?: InstantaneEspace;
      error?: string;
      detail?: string;
    }>('/api/v1/auth/membres/creer/', {
      method: 'POST',
      body: JSON.stringify({
        fullName: parametres.fullName.trim(),
        full_name: parametres.fullName.trim(),
        email: parametres.email.trim().toLowerCase(),
        username: parametres.username?.trim() || undefined,
        role: parametres.role,
        temporaryPassword: parametres.temporaryPassword,
        temporary_password: parametres.temporaryPassword,
        mustChangePassword: parametres.mustChangePassword ?? true,
        must_change_password: parametres.mustChangePassword ?? true,
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de créer le compte membre.'),
      };
    }
    return { ok: true, membre: res.data.membre, workspace: res.data.workspace };
  },

  async reinitialiserMotDePasseMembreServeur(
    membreId: string,
    parametres: {
      mode: 'temp_password' | 'send_reset';
      temporaryPassword?: string;
      mustChangePassword?: boolean;
      revokeSessions?: boolean;
      channel?: 'auto' | 'email' | 'sms';
    }
  ): Promise<{
    ok: boolean;
    mode?: 'temp_password' | 'send_reset';
    channel?: 'email' | 'sms';
    message?: string;
    workspace?: InstantaneEspace;
    error?: string;
    retryAfterSeconds?: number;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      mode?: 'temp_password' | 'send_reset';
      channel?: 'email' | 'sms';
      message?: string;
      workspace?: InstantaneEspace;
      error?: string;
      detail?: string;
      retryAfterSeconds?: number;
    }>(`/api/v1/auth/membres/${encodeURIComponent(membreId)}/reinitialiser-mot-de-passe/`, {
      method: 'POST',
      body: JSON.stringify({
        mode: parametres.mode,
        channel: parametres.channel || 'auto',
        temporaryPassword: parametres.temporaryPassword,
        temporary_password: parametres.temporaryPassword,
        mustChangePassword: parametres.mustChangePassword ?? true,
        must_change_password: parametres.mustChangePassword ?? true,
        revokeSessions: parametres.revokeSessions ?? true,
        revoke_sessions: parametres.revokeSessions ?? true,
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de réinitialiser le mot de passe de ce membre.'),
        retryAfterSeconds: res.data.retryAfterSeconds,
      };
    }
    return {
      ok: true,
      mode: res.data.mode || parametres.mode,
      channel: res.data.channel,
      message: res.data.message,
      workspace: res.data.workspace,
    };
  },

  async obtenirPlansAbonnement(all = false): Promise<{ ok: boolean; plans: PlanAbonnement[]; error?: string }> {
    const res = await appelApi<{ ok?: boolean; plans?: PlanAbonnement[]; error?: string; detail?: string }>(
      `/api/v1/abonnements/plans/${all ? '?all=1' : ''}`,
      { method: 'GET' }
    );
    if (!res.ok) {
      return { ok: false, plans: [], error: res.data.error || res.data.detail };
    }
    return { ok: true, plans: res.data.plans || [] };
  },

  async mettreAJourPlanAdmin(
    code: string,
    partiel: Partial<PlanAbonnement>
  ): Promise<{ ok: boolean; plan?: PlanAbonnement; plans?: PlanAbonnement[]; workspace?: InstantaneEspace; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      plan?: PlanAbonnement;
      plans?: PlanAbonnement[];
      workspace?: InstantaneEspace;
      error?: string;
      detail?: string;
    }>(`/api/v1/abonnements/plans/${encodeURIComponent(code)}/`, {
      method: 'PATCH',
      body: JSON.stringify(partiel),
    });
    if (!res.ok) {
      return { ok: false, error: res.data.error || res.data.detail || 'Impossible de mettre à jour le forfait.' };
    }
    return {
      ok: true,
      plan: res.data.plan,
      plans: res.data.plans,
      workspace: res.data.workspace,
    };
  },

  async calculerDevisAbonnement(parametres: {
    planCode: string;
    modality?: ModaliteSouscription;
    billingCycle?: FrequenceFacturation;
  }): Promise<{ ok: boolean; quote?: DevisSouscription; trialEligibility?: EligibiliteEssai; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      quote?: DevisSouscription;
      trialEligibility?: EligibiliteEssai;
      error?: string;
      detail?: string;
    }>('/api/v1/abonnements/devis/', {
      method: 'POST',
      body: JSON.stringify(parametres),
    });
    if (!res.ok || !res.data.quote) {
      return { ok: false, error: res.data.error || res.data.detail || 'Calcul du devis impossible.' };
    }
    return {
      ok: true,
      quote: res.data.quote,
      trialEligibility: res.data.trialEligibility,
    };
  },

  async chargerMonAbonnement(): Promise<ReponseMonAbonnementApi> {
    const res = await appelApi<ReponseMonAbonnementApi & { detail?: string }>('/api/v1/abonnements/mon-espace/', {
      method: 'GET',
    });
    if (!res.ok) {
      return {
        ok: false,
        canManage: false,
        plans: [],
        trialAlert: { isWarning: false, daysRemaining: null, message: null },
        userLimit: { allowed: true, currentActiveUsers: 1, maxUsers: null },
        payments: [],
        history: [],
        gateway: { code: 'non_configuree', configured: false, devSimulationAllowed: false },
        onlineGateways: {
          supportedCurrencies: ['USD'],
          stripe: { enabled: false, publishableKey: '', wallets: [] },
          paypal: { enabled: false, clientId: '', env: 'sandbox' },
        },
        error: res.data.error || res.data.detail || "Impossible de lire l'abonnement.",
      };
    }
    return res.data;
  },

  async changerAbonnement(parametres: {
    planCode: string;
    modality?: ModaliteSouscription;
    billingCycle?: FrequenceFacturation;
    idempotencyKey?: string;
    paymentMethod?: string;
    companyId?: string;
  }): Promise<{
    ok: boolean;
    requiresPayment?: boolean;
    subscription?: AbonnementEntreprise;
    payment?: PaiementAbonnement;
    quote?: DevisSouscription;
    trialEligibility?: EligibiliteEssai;
    workspace?: InstantaneEspace;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      requiresPayment?: boolean;
      subscription?: AbonnementEntreprise;
      payment?: PaiementAbonnement;
      quote?: DevisSouscription;
      trialEligibility?: EligibiliteEssai;
      workspace?: InstantaneEspace;
      error?: string;
      detail?: string;
    }>('/api/v1/abonnements/changer/', {
      method: 'POST',
      body: JSON.stringify(parametres),
    });
    if (!res.ok) {
      return { ok: false, error: res.data.error || res.data.detail || "Changement d'abonnement impossible." };
    }
    return {
      ok: true,
      requiresPayment: res.data.requiresPayment,
      subscription: res.data.subscription,
      payment: res.data.payment,
      quote: res.data.quote,
      trialEligibility: res.data.trialEligibility,
      workspace: res.data.workspace,
    };
  },

  async annulerRenouvellementAbonnement(cancel: boolean, companyId?: string): Promise<{
    ok: boolean;
    subscription?: AbonnementEntreprise;
    workspace?: InstantaneEspace;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      subscription?: AbonnementEntreprise;
      workspace?: InstantaneEspace;
      error?: string;
      detail?: string;
    }>('/api/v1/abonnements/annuler-renouvellement/', {
      method: 'POST',
      body: JSON.stringify({ cancel, companyId }),
    });
    if (!res.ok) {
      return { ok: false, error: res.data.error || res.data.detail || 'Action impossible.' };
    }
    return { ok: true, subscription: res.data.subscription, workspace: res.data.workspace };
  },

  async initierPaiementAbonnement(parametres: {
    planCode?: string;
    billingCycle?: FrequenceFacturation;
    paymentMethod?: string;
    idempotencyKey?: string;
    companyId?: string;
  }): Promise<{
    ok: boolean;
    payment?: PaiementAbonnement;
    subscription?: AbonnementEntreprise;
    workspace?: InstantaneEspace;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      payment?: PaiementAbonnement;
      subscription?: AbonnementEntreprise;
      workspace?: InstantaneEspace;
      error?: string;
      detail?: string;
    }>('/api/v1/abonnements/initier-paiement/', {
      method: 'POST',
      body: JSON.stringify(parametres),
    });
    if (!res.ok) {
      return { ok: false, error: res.data.error || res.data.detail || "Initiation du paiement impossible." };
    }
    return {
      ok: true,
      payment: res.data.payment,
      subscription: res.data.subscription,
      workspace: res.data.workspace,
    };
  },

  async soumettrePreuvePaiement(parametres: {
    transactionReference: string;
    paymentMethod: string;
    proofReference: string;
    proofNote?: string;
    proofImageDataUrl?: string;
    companyId?: string;
  }): Promise<{
    ok: boolean;
    payment?: PaiementAbonnement;
    subscription?: AbonnementEntreprise;
    workspace?: InstantaneEspace;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      payment?: PaiementAbonnement;
      subscription?: AbonnementEntreprise;
      workspace?: InstantaneEspace;
      error?: string;
      detail?: string;
    }>('/api/v1/abonnements/paiements/soumettre-preuve/', {
      method: 'POST',
      body: JSON.stringify(parametres),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          'Impossible de soumettre votre confirmation de paiement.'
        ),
      };
    }
    return {
      ok: true,
      payment: res.data.payment,
      subscription: res.data.subscription,
      workspace: res.data.workspace,
    };
  },

  async preparerSessionPasserelleAbonnement(parametres: {
    transactionReference: string;
    paymentMethod: 'carte_en_ligne' | 'paypal';
    companyId?: string;
  }): Promise<{
    ok: boolean;
    configured?: boolean;
    gateway?: string;
    clientSecret?: string | null;
    publishableKey?: string | null;
    providerOrderId?: string | null;
    checkoutUrl?: string | null;
    amountCents?: number;
    currency?: string;
    payment?: PaiementAbonnement;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      configured?: boolean;
      gateway?: string;
      clientSecret?: string | null;
      publishableKey?: string | null;
      providerOrderId?: string | null;
      checkoutUrl?: string | null;
      amountCents?: number;
      currency?: string;
      payment?: PaiementAbonnement;
      error?: string;
      detail?: string;
    }>('/api/v1/abonnements/paiements/session-en-ligne/', {
      method: 'POST',
      body: JSON.stringify(parametres),
    });
    if (!res.ok) {
      return {
        ok: false,
        configured: res.data.configured,
        gateway: res.data.gateway,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'initialiser la session de paiement en ligne."
        ),
      };
    }
    return {
      ok: true,
      configured: res.data.configured ?? true,
      gateway: res.data.gateway,
      clientSecret: res.data.clientSecret,
      publishableKey: res.data.publishableKey,
      providerOrderId: res.data.providerOrderId,
      checkoutUrl: res.data.checkoutUrl,
      amountCents: res.data.amountCents,
      currency: res.data.currency,
      payment: res.data.payment,
    };
  },

  async capturerPaiementPayPalAbonnement(parametres: {
    transactionReference: string;
    orderId: string;
    companyId?: string;
  }): Promise<{
    ok: boolean;
    idempotent?: boolean;
    payment?: PaiementAbonnement;
    subscription?: AbonnementEntreprise;
    workspace?: InstantaneEspace;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      idempotent?: boolean;
      payment?: PaiementAbonnement;
      subscription?: AbonnementEntreprise;
      workspace?: InstantaneEspace;
      error?: string;
      detail?: string;
    }>('/api/v1/abonnements/paiements/paypal/capturer/', {
      method: 'POST',
      body: JSON.stringify(parametres),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          'Impossible de capturer le paiement PayPal.'
        ),
      };
    }
    return {
      ok: true,
      idempotent: res.data.idempotent,
      payment: res.data.payment,
      subscription: res.data.subscription,
      workspace: res.data.workspace,
    };
  },

  async annulerChangementAbonnement(parametres?: {
    transactionReference?: string;
    paymentId?: string;
    reason?: string;
    companyId?: string;
  }): Promise<{
    ok: boolean;
    cancelledCount?: number;
    cancelledPayments?: PaiementAbonnement[];
    subscription?: AbonnementEntreprise;
    workspace?: InstantaneEspace;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      cancelledCount?: number;
      cancelledPayments?: PaiementAbonnement[];
      subscription?: AbonnementEntreprise;
      workspace?: InstantaneEspace;
      error?: string;
      detail?: string;
    }>('/api/v1/abonnements/annuler-changement/', {
      method: 'POST',
      body: JSON.stringify(parametres || {}),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'annuler la demande de changement en attente."
        ),
      };
    }
    return {
      ok: true,
      cancelledCount: res.data.cancelledCount,
      cancelledPayments: res.data.cancelledPayments,
      subscription: res.data.subscription,
      workspace: res.data.workspace,
    };
  },

  async validerPaiementAdmin(parametres: {
    transactionReference: string;
    outcome: 'REUSSI' | 'ECHOUE' | 'REMBOURSE';
    reason?: string;
    cancelSubscription?: boolean;
  }): Promise<{
    ok: boolean;
    idempotent?: boolean;
    payment?: PaiementAbonnement;
    subscription?: AbonnementEntreprise;
    workspace?: InstantaneEspace;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      idempotent?: boolean;
      payment?: PaiementAbonnement;
      subscription?: AbonnementEntreprise;
      workspace?: InstantaneEspace;
      error?: string;
      detail?: string;
    }>('/api/v1/abonnements/paiements/valider-admin/', {
      method: 'POST',
      body: JSON.stringify(parametres),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Validation administrateur refusée.'),
      };
    }
    return {
      ok: true,
      idempotent: res.data.idempotent,
      payment: res.data.payment,
      subscription: res.data.subscription,
      workspace: res.data.workspace,
    };
  },

  async confirmerPaiementDev(parametres: {
    transactionReference?: string;
    paymentId?: string;
    outcome: 'REUSSI' | 'ECHOUE';
    reason?: string;
    paymentMethod?: string;
    proofReference?: string;
    proofNote?: string;
    companyId?: string;
  }): Promise<{
    ok: boolean;
    idempotent?: boolean;
    payment?: PaiementAbonnement;
    subscription?: AbonnementEntreprise;
    workspace?: InstantaneEspace;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      idempotent?: boolean;
      payment?: PaiementAbonnement;
      subscription?: AbonnementEntreprise;
      workspace?: InstantaneEspace;
      error?: string;
      detail?: string;
    }>('/api/v1/abonnements/paiements/confirmer-dev/', {
      method: 'POST',
      body: JSON.stringify(parametres),
    });
    if (!res.ok) {
      return { ok: false, error: res.data.error || res.data.detail || 'Confirmation de paiement refusée.' };
    }
    return {
      ok: true,
      idempotent: res.data.idempotent,
      payment: res.data.payment,
      subscription: res.data.subscription,
      workspace: res.data.workspace,
    };
  },

  async obtenirAnnoncesActivesPubliques(): Promise<{
    ok: boolean;
    maintenanceMode: boolean;
    maintenanceNotice: string;
    announcements: AnnonceGlobalePlateforme[];
  }> {
    const res = await appelApi<{
      ok?: boolean;
      maintenanceMode?: boolean;
      maintenanceNotice?: string;
      announcements?: AnnonceGlobalePlateforme[];
    }>('/api/v1/noyau/annonces-actives/', { method: 'GET' });
    if (!res.ok) {
      return { ok: false, maintenanceMode: false, maintenanceNotice: '', announcements: [] };
    }
    return {
      ok: true,
      maintenanceMode: Boolean(res.data.maintenanceMode),
      maintenanceNotice: String(res.data.maintenanceNotice || ''),
      announcements: Array.isArray(res.data.announcements) ? res.data.announcements : [],
    };
  },

  async obtenirApercuPlateformeAdmin(period: 'day' | 'week' | 'month' = 'week'): Promise<{
    ok: boolean;
    data?: ApercuAdminPlateforme;
    error?: string;
  }> {
    const res = await appelApi<ApercuAdminPlateforme & { detail?: string; error?: string }>(
      `/api/v1/noyau/plateforme-admin/apercu/?period=${encodeURIComponent(period)}`,
      { method: 'GET' }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: res.data.error || res.data.detail || "Accès refusé à l'administration plateforme.",
      };
    }
    return { ok: true, data: res.data };
  },

  async majAbonnementEntreprisePlateformeAdmin(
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
  ): Promise<{ ok: boolean; company?: EntrepriseResumePlateforme; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      company?: EntrepriseResumePlateforme;
      detail?: string;
      error?: string;
    }>(`/api/v1/noyau/plateforme-admin/entreprises/${encodeURIComponent(companyId)}/abonnement/`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible de modifier l'abonnement de cette entreprise."
        ),
      };
    }
    return { ok: true, company: res.data.company };
  },

  async gererProprietaireEntreprisePlateformeAdmin(
    companyId: string,
    payload: {
      action: 'invite' | 'transfer';
      email?: string;
      name?: string;
      targetUserId?: string;
      reason: string;
    }
  ): Promise<{ ok: boolean; inviteCode?: string; company?: EntrepriseResumePlateforme; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      inviteCode?: string;
      company?: EntrepriseResumePlateforme;
      detail?: string;
      error?: string;
    }>(`/api/v1/noyau/plateforme-admin/entreprises/${encodeURIComponent(companyId)}/proprietaire/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible de gérer le propriétaire de l'entreprise."),
      };
    }
    return { ok: true, inviteCode: res.data.inviteCode, company: res.data.company };
  },

  async relancerEntreprisePlateformeAdmin(
    companyId: string,
    payload?: { reason?: string }
  ): Promise<{ ok: boolean; emailsSent?: number; error?: string }> {
    const res = await appelApi<{ ok?: boolean; emailsSent?: number; detail?: string; error?: string }>(
      `/api/v1/noyau/plateforme-admin/entreprises/${encodeURIComponent(companyId)}/relancer/`,
      {
        method: 'POST',
        body: JSON.stringify(payload || {}),
      }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'envoyer la relance par e-mail."),
      };
    }
    return { ok: true, emailsSent: res.data.emailsSent || 0 };
  },

  async actionsGroupeesEntreprisesPlateformeAdmin(payload: {
    companyIds: string[];
    action: 'send_reminder' | 'change_status';
    status?: string;
    reason: string;
  }): Promise<{ ok: boolean; processedCount?: number; emailsSent?: number; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      processedCount?: number;
      emailsSent?: number;
      detail?: string;
      error?: string;
    }>('/api/v1/noyau/plateforme-admin/entreprises/actions-groupees/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'exécuter l'action groupée."),
      };
    }
    return {
      ok: true,
      processedCount: res.data.processedCount || 0,
      emailsSent: res.data.emailsSent || 0,
    };
  },

  async telechargerCsvEntreprisesPlateformeAdmin(): Promise<{ ok: boolean; error?: string }> {
    try {
      const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
      if (jetonSessionMemoire) {
        headers.Authorization = `Bearer ${jetonSessionMemoire}`;
      }
      const res = await fetch(`${BASE_API}/api/v1/noyau/plateforme-admin/entreprises/export-csv/`, {
        method: 'GET',
        headers,
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) {
        return { ok: false, error: `Export CSV refusé (${res.status}).` };
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'clairlivre_entreprises_metadonnees.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Impossible de télécharger le fichier CSV.' };
    }
  },

  async majUtilisateurPlateformeAdmin(
    userId: string,
    payload: {
      isActive?: boolean;
      isStaff?: boolean;
      platformRole?: string;
      twoFactorEnabled?: boolean;
      reason?: string;
    }
  ): Promise<{ ok: boolean; user?: UtilisateurResumePlateforme; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      user?: UtilisateurResumePlateforme;
      detail?: string;
      error?: string;
    }>(`/api/v1/noyau/plateforme-admin/utilisateurs/${encodeURIComponent(userId)}/`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de modifier ce compte utilisateur.'),
      };
    }
    return { ok: true, user: res.data.user };
  },

  async deconnecterUtilisateurPlateformeAdmin(
    userId: string,
    reason?: string
  ): Promise<{ ok: boolean; revokedSessions?: number; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      revokedSessions?: number;
      detail?: string;
      error?: string;
    }>(`/api/v1/noyau/plateforme-admin/utilisateurs/${encodeURIComponent(userId)}/deconnecter/`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de déconnecter cet utilisateur.'),
      };
    }
    return { ok: true, revokedSessions: res.data.revokedSessions || 0 };
  },

  async obtenirAuditPlateformeAdmin(params?: {
    actor?: string;
    action?: string;
    companyId?: string;
    dateFrom?: string;
    dateTo?: string;
  }): Promise<{ ok: boolean; logs: EntreeAuditPlateforme[]; error?: string }> {
    const qs = new URLSearchParams();
    if (params?.actor) qs.set('actor', params.actor);
    if (params?.action) qs.set('action', params.action);
    if (params?.companyId) qs.set('companyId', params.companyId);
    if (params?.dateFrom) qs.set('dateFrom', params.dateFrom);
    if (params?.dateTo) qs.set('dateTo', params.dateTo);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await appelApi<{
      ok?: boolean;
      logs?: EntreeAuditPlateforme[];
      detail?: string;
      error?: string;
    }>(`/api/v1/noyau/plateforme-admin/audit/${suffix}`, { method: 'GET' });
    if (!res.ok) {
      return { ok: false, logs: [], error: extraireMessageErreurApi(res.data, "Impossible de charger l'audit.") };
    }
    return { ok: true, logs: Array.isArray(res.data.logs) ? res.data.logs : [] };
  },

  async creerCouponPlateformeAdmin(payload: {
    code: string;
    description?: string;
    discountType: 'percent' | 'fixed_cents';
    discountValue: number;
    currency?: string;
    applicablePlanCode?: string;
    maxRedemptions?: number | null;
    isActive?: boolean;
    reason?: string;
  }): Promise<{ ok: boolean; coupon?: CouponPlateforme; error?: string }> {
    const res = await appelApi<{ ok?: boolean; coupon?: CouponPlateforme; detail?: string; error?: string }>(
      '/api/v1/noyau/plateforme-admin/coupons/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return { ok: false, error: extraireMessageErreurApi(res.data, 'Impossible de créer le coupon.') };
    }
    return { ok: true, coupon: res.data.coupon };
  },

  async majCouponPlateformeAdmin(
    couponId: string,
    payload: { isActive?: boolean; description?: string }
  ): Promise<{ ok: boolean; coupon?: CouponPlateforme; error?: string }> {
    const res = await appelApi<{ ok?: boolean; coupon?: CouponPlateforme; detail?: string; error?: string }>(
      `/api/v1/noyau/plateforme-admin/coupons/${encodeURIComponent(couponId)}/`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return { ok: false, error: extraireMessageErreurApi(res.data, 'Impossible de modifier le coupon.') };
    }
    return { ok: true, coupon: res.data.coupon };
  },

  async supprimerCouponPlateformeAdmin(couponId: string): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ ok?: boolean; detail?: string; error?: string }>(
      `/api/v1/noyau/plateforme-admin/coupons/${encodeURIComponent(couponId)}/`,
      { method: 'DELETE' }
    );
    if (!res.ok) {
      return { ok: false, error: extraireMessageErreurApi(res.data, 'Impossible de supprimer le coupon.') };
    }
    return { ok: true };
  },

  async enregistrerFeatureFlagPlateformeAdmin(payload: {
    key: string;
    name: string;
    description?: string;
    enabledGlobally: boolean;
    planCodes?: string[];
    companyIds?: string[];
  }): Promise<{ ok: boolean; featureFlag?: FeatureFlagPlateforme; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      featureFlag?: FeatureFlagPlateforme;
      detail?: string;
      error?: string;
    }>('/api/v1/noyau/plateforme-admin/feature-flags/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return { ok: false, error: extraireMessageErreurApi(res.data, 'Impossible de sauvegarder le feature flag.') };
    }
    return { ok: true, featureFlag: res.data.featureFlag };
  },

  async creerTicketPlateformeAdmin(payload: {
    subject: string;
    requesterEmail: string;
    companyId?: string;
    description?: string;
    category?: string;
    priority: 'basse' | 'normale' | 'haute' | 'urgente';
  }): Promise<{ ok: boolean; ticket?: TicketSupportPlateforme; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      ticket?: TicketSupportPlateforme;
      detail?: string;
      error?: string;
    }>('/api/v1/noyau/plateforme-admin/tickets/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return { ok: false, error: extraireMessageErreurApi(res.data, 'Impossible de créer le ticket.') };
    }
    return { ok: true, ticket: res.data.ticket };
  },

  async majTicketPlateformeAdmin(payload: {
    id: string;
    status?: TicketSupportPlateforme['status'];
    priority?: TicketSupportPlateforme['priority'];
    resolutionNote?: string;
    assignedToName?: string;
  }): Promise<{ ok: boolean; ticket?: TicketSupportPlateforme; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      ticket?: TicketSupportPlateforme;
      detail?: string;
      error?: string;
    }>('/api/v1/noyau/plateforme-admin/tickets/', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return { ok: false, error: extraireMessageErreurApi(res.data, 'Impossible de mettre à jour le ticket.') };
    }
    return { ok: true, ticket: res.data.ticket };
  },

  async creerAnnoncePlateformeAdmin(payload: {
    title: string;
    message: string;
    severity: 'info' | 'warning' | 'maintenance';
    isActive: boolean;
    showBanner: boolean;
    sendEmailToOwners: boolean;
  }): Promise<{ ok: boolean; announcement?: AnnonceGlobalePlateforme; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      announcement?: AnnonceGlobalePlateforme;
      detail?: string;
      error?: string;
    }>('/api/v1/noyau/plateforme-admin/annonces/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return { ok: false, error: extraireMessageErreurApi(res.data, "Impossible de publier l'annonce.") };
    }
    return { ok: true, announcement: res.data.announcement };
  },

  async majAnnoncePlateformeAdmin(payload: {
    id: string;
    isActive?: boolean;
    showBanner?: boolean;
  }): Promise<{ ok: boolean; announcement?: AnnonceGlobalePlateforme; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      announcement?: AnnonceGlobalePlateforme;
      detail?: string;
      error?: string;
    }>('/api/v1/noyau/plateforme-admin/annonces/', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return { ok: false, error: extraireMessageErreurApi(res.data, "Impossible de modifier l'annonce.") };
    }
    return { ok: true, announcement: res.data.announcement };
  },

  async creerDemandeRgpdPlateformeAdmin(payload: {
    companyId: string;
    requestType: 'export' | 'suppression';
    requesterEmail?: string;
    reason: string;
    processNow?: boolean;
  }): Promise<{ ok: boolean; request?: DemandeRgpdPlateforme; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      request?: DemandeRgpdPlateforme;
      detail?: string;
      error?: string;
    }>('/api/v1/noyau/plateforme-admin/rgpd/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return { ok: false, error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer la demande RGPD.") };
    }
    return { ok: true, request: res.data.request };
  },

  async majModeleEmailPlateformeAdmin(payload: {
    key: string;
    subject: string;
    bodyText: string;
  }): Promise<{ ok: boolean; template?: ModeleEmailPlateforme; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      template?: ModeleEmailPlateforme;
      detail?: string;
      error?: string;
    }>('/api/v1/noyau/plateforme-admin/modeles-emails/', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return { ok: false, error: extraireMessageErreurApi(res.data, 'Impossible de modifier ce modèle.') };
    }
    return { ok: true, template: res.data.template };
  },

  async gererAccesSupportPlateformeAdmin(payload: {
    action: 'grant' | 'revoke';
    id?: string;
    companyId?: string;
    staffUserId?: string;
    durationHours?: number;
    reason?: string;
  }): Promise<{ ok: boolean; access?: AccesSupportExceptionnelPlateforme; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      access?: AccesSupportExceptionnelPlateforme;
      detail?: string;
      error?: string;
    }>('/api/v1/noyau/plateforme-admin/acces-support/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return { ok: false, error: extraireMessageErreurApi(res.data, "Impossible de gérer l'accès support.") };
    }
    return { ok: true, access: res.data.access };
  },

  async reinitialiserMotDePasseUtilisateurPlateformeAdmin(
    userId: string,
    parametres: {
      mode: 'temp_password' | 'send_reset';
      temporaryPassword?: string;
      mustChangePassword?: boolean;
      revokeSessions?: boolean;
      channel?: 'auto' | 'email' | 'sms';
    }
  ): Promise<{
    ok: boolean;
    mode?: 'temp_password' | 'send_reset';
    channel?: 'email' | 'sms';
    message?: string;
    user?: UtilisateurResumePlateforme;
    error?: string;
    retryAfterSeconds?: number;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      mode?: 'temp_password' | 'send_reset';
      channel?: 'email' | 'sms';
      message?: string;
      user?: UtilisateurResumePlateforme;
      error?: string;
      detail?: string;
      retryAfterSeconds?: number;
    }>(`/api/v1/noyau/plateforme-admin/utilisateurs/${encodeURIComponent(userId)}/reinitialiser-mot-de-passe/`, {
      method: 'POST',
      body: JSON.stringify({
        mode: parametres.mode,
        channel: parametres.channel || 'auto',
        temporaryPassword: parametres.temporaryPassword,
        temporary_password: parametres.temporaryPassword,
        mustChangePassword: parametres.mustChangePassword ?? true,
        must_change_password: parametres.mustChangePassword ?? true,
        revokeSessions: parametres.revokeSessions ?? true,
        revoke_sessions: parametres.revokeSessions ?? true,
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          'Impossible de réinitialiser le mot de passe de cet utilisateur.'
        ),
        retryAfterSeconds: res.data.retryAfterSeconds,
      };
    }
    return {
      ok: true,
      mode: res.data.mode || parametres.mode,
      channel: res.data.channel,
      message: res.data.message,
      user: res.data.user,
    };
  },

  async obtenirProfilUtilisateurServeur(): Promise<{
    ok: boolean;
    profile?: {
      id: string;
      name: string;
      email: string;
      username?: string;
      jobTitle?: string;
      bio?: string;
      avatarDataUrl?: string;
      phone?: string;
      phoneE164?: string;
      phoneVerified?: boolean;
      phoneVerifiedAt?: string;
      preferredLanguage?: CodeLangue;
      twoFactorEnabled?: boolean;
      authProvider?: 'local' | 'google' | 'phone';
      googleEmail?: string;
      hasUsablePassword?: boolean;
      mustChangePassword?: boolean;
      passwordUpdatedAt?: string;
      isSuperuser?: boolean;
      isStaff?: boolean;
      lastLoginAt?: string;
    };
    error?: string;
  }> {
    const res = await appelApi<Record<string, unknown>>('/api/v1/auth/profil/', {
      method: 'GET',
    });
    if (!res.ok) {
      return {
        ok: false,
        error:
          (typeof res.data.detail === 'string' && res.data.detail) ||
          (typeof res.data.error === 'string' && res.data.error) ||
          'Impossible de charger le profil utilisateur depuis le serveur.',
      };
    }
    const d = res.data;
    return {
      ok: true,
      profile: {
        id: String(d.id || ''),
        name: String(d.full_name || d.name || d.email || ''),
        email: String(d.email || ''),
        username: typeof d.username === 'string' ? d.username : undefined,
        jobTitle: typeof d.job_title === 'string' ? d.job_title : undefined,
        bio: typeof d.bio === 'string' ? d.bio : undefined,
        avatarDataUrl:
          typeof d.avatar_data_url === 'string'
            ? d.avatar_data_url
            : typeof d.avatarDataUrl === 'string'
              ? d.avatarDataUrl
              : '',
        phone: typeof d.phone === 'string' ? d.phone : undefined,
        phoneE164: typeof d.phone_e164 === 'string' ? d.phone_e164 : undefined,
        phoneVerified: Boolean(d.phone_verified),
        phoneVerifiedAt:
          typeof d.phone_verified_at === 'string' ? d.phone_verified_at : undefined,
        preferredLanguage: (typeof d.preferred_language === 'string'
          ? d.preferred_language
          : undefined) as CodeLangue | undefined,
        twoFactorEnabled: Boolean(d.two_factor_enabled),
        authProvider: (typeof d.auth_provider === 'string'
          ? d.auth_provider
          : undefined) as 'local' | 'google' | 'phone' | undefined,
        googleEmail: typeof d.google_email === 'string' ? d.google_email : undefined,
        hasUsablePassword:
          typeof d.has_usable_password === 'boolean' ? d.has_usable_password : undefined,
        mustChangePassword: Boolean(d.must_change_password),
        passwordUpdatedAt:
          typeof d.password_updated_at === 'string' ? d.password_updated_at : undefined,
        isSuperuser: Boolean(d.is_superuser),
        isStaff: Boolean(d.is_staff),
        lastLoginAt: typeof d.last_login === 'string' ? d.last_login : undefined,
      },
    };
  },

  async majProfilUtilisateur(payload: {
    name?: string;
    username?: string;
    jobTitle?: string;
    bio?: string;
    avatarDataUrl?: string | null;
    phone?: string | null;
    phoneE164?: string | null;
    preferredLanguage?: string;
    twoFactorEnabled?: boolean;
    authProvider?: string;
    googleEmail?: string;
  }): Promise<{ ok: boolean; user?: any; workspace?: InstantaneEspace; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      id?: string;
      avatar_data_url?: string;
      avatarDataUrl?: string;
      detail?: string;
      error?: string;
      workspace?: InstantaneEspace;
    }>('/api/v1/auth/profil/', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: res.data.detail || res.data.error || 'Impossible d’enregistrer le profil utilisateur.',
      };
    }
    if (Object.prototype.hasOwnProperty.call(payload, 'avatarDataUrl')) {
      const attendu = payload.avatarDataUrl || '';
      const confirme = res.data.avatarDataUrl || res.data.avatar_data_url || '';
      if (confirme !== attendu) {
        return {
          ok: false,
          error: 'Le serveur n’a pas confirmé la mise à jour de la photo de profil.',
        };
      }
    }
    return { ok: true, user: res.data, workspace: res.data.workspace };
  },

  async majProfilSuperuserPlateforme(payload: {
    name?: string;
    jobTitle?: string;
    bio?: string;
    avatarDataUrl?: string | null;
  }): Promise<{ ok: boolean; superuser?: any; workspace?: InstantaneEspace; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      superuser?: any;
      workspace?: InstantaneEspace;
      detail?: string;
      error?: string;
    }>('/api/v1/noyau/plateforme-admin/mon-profil/', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (!res.ok || !res.data.ok) {
      return {
        ok: false,
        error: res.data.error || res.data.detail || 'Impossible de mettre à jour le profil superutilisateur.',
      };
    }
    if (!res.data.superuser && !res.data.workspace) {
      return {
        ok: false,
        error: 'Le serveur n’a pas confirmé la mise à jour du profil superutilisateur.',
      };
    }
    if (Object.prototype.hasOwnProperty.call(payload, 'avatarDataUrl')) {
      const avatarAttendu = payload.avatarDataUrl || undefined;
      const avatarConfirme = res.data.superuser?.avatarDataUrl || undefined;
      if (avatarConfirme !== avatarAttendu) {
        return {
          ok: false,
          error: 'Le serveur n’a pas confirmé la mise à jour de la photo de profil.',
        };
      }
    }
    return {
      ok: true,
      superuser: res.data.superuser,
      workspace: res.data.workspace,
    };
  },

  async creerEntrepriseServeur(payload: {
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
  }): Promise<{
    ok: boolean;
    companyId?: string;
    attachedCompaniesCount?: number;
    nextRoute?: RouteApplication;
    workspace?: InstantaneEspace;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      companyId?: string;
      attachedCompaniesCount?: number;
      nextRoute?: RouteApplication;
      workspace?: InstantaneEspace;
      detail?: string;
      error?: string;
    }>('/api/v1/noyau/entreprises/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok || !res.data.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          res.status >= 500
            ? `Erreur serveur (${res.status}) lors de la création de l'entreprise.`
            : "Impossible de créer l'entreprise."
        ),
      };
    }
    return {
      ok: true,
      companyId: res.data.companyId,
      attachedCompaniesCount: res.data.attachedCompaniesCount,
      nextRoute: res.data.nextRoute,
      workspace: res.data.workspace,
    };
  },

  async majEntrepriseServeur(
    companyId: string,
    payload: Partial<ParametresEntreprise>
  ): Promise<{ ok: boolean; company?: Record<string, unknown>; error?: string }> {
    const corps: Record<string, unknown> = { ...payload };
    if (Object.prototype.hasOwnProperty.call(payload, 'logoDataUrl')) {
      corps.logoDataUrl = payload.logoDataUrl || '';
    }
    const res = await appelApi<Record<string, unknown>>(
      `/api/v1/noyau/entreprises/${encodeURIComponent(companyId)}/`,
      {
        method: 'PATCH',
        body: JSON.stringify(corps),
      }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'enregistrer les paramètres de l'entreprise sur le serveur."
        ),
      };
    }
    return { ok: true, company: res.data };
  },

  async poserQuestionAssistant(parametres: {
    question: string;
    history?: { role: 'user' | 'assistant'; text: string }[];
    companyId?: string;
    language: CodeLangue;
  }): Promise<{
    ok: boolean;
    status?: number;
    answer?: string;
    model?: string;
    companyId?: string;
    companyName?: string;
    memberRole?: TypeRole;
    scope?: string;
    dateReference?: string;
    diagnostics?: {
      dateReference: string;
      bilanEquilibre: boolean;
      ecartBilanCentimes: number;
      ecartBilanFormate: string;
      tousControlesCroisesReussis: boolean;
      chaineEcrituresValide: boolean;
      chaineAuditValide: boolean;
      controlesEchoues: { id: string; label: string; differenceFormatee: string; details: string }[];
    };
    generatedAt?: string;
    code?: string;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      answer?: string;
      model?: string;
      companyId?: string;
      companyName?: string;
      memberRole?: TypeRole;
      scope?: string;
      dateReference?: string;
      diagnostics?: {
        dateReference: string;
        bilanEquilibre: boolean;
        ecartBilanCentimes: number;
        ecartBilanFormate: string;
        tousControlesCroisesReussis: boolean;
        chaineEcrituresValide: boolean;
        chaineAuditValide: boolean;
        controlesEchoues: { id: string; label: string; differenceFormatee: string; details: string }[];
      };
      generatedAt?: string;
      code?: string;
      error?: string;
      detail?: string;
    }>('/api/v1/assistant/question/', {
      method: 'POST',
      body: JSON.stringify(parametres),
    });

    if (!res.ok || !res.data.ok || !res.data.answer) {
      return {
        ok: false,
        status: res.status,
        code: res.data.code,
        error:
          res.data.error ||
          res.data.detail ||
          "Impossible d'obtenir une réponse de l'assistant IA pour le moment.",
      };
    }
    return {
      ok: true,
      answer: res.data.answer,
      model: res.data.model,
      companyId: res.data.companyId,
      companyName: res.data.companyName,
      memberRole: res.data.memberRole,
      scope: res.data.scope,
      dateReference: res.data.dateReference,
      diagnostics: res.data.diagnostics,
      generatedAt: res.data.generatedAt,
    };
  },

  async poserQuestionAssistantPlateforme(parametres: {
    question: string;
    history?: { role: 'user' | 'assistant'; text: string }[];
    language: CodeLangue;
  }): Promise<{ ok: boolean; status?: number; answer?: string; error?: string; code?: string }> {
    let reponse: Response;
    try {
      reponse = await fetch(`${BASE_API}/api/v1/assistant/plateforme/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        credentials: 'omit',
        cache: 'no-store',
        body: JSON.stringify(parametres),
      });
    } catch {
      return {
        ok: false,
        status: 0,
        error: 'Impossible de joindre le serveur ClairLivre. Vérifiez votre connexion puis réessayez.',
      };
    }

    let texte = '';
    try {
      texte = await reponse.text();
    } catch {
      return {
        ok: false,
        status: reponse.status,
        error: 'La réponse du serveur est illisible. Veuillez réessayer.',
      };
    }

    let data: { ok?: boolean; answer?: string; error?: string; detail?: string; code?: string } = {};
    if (texte) {
      try {
        data = JSON.parse(texte) as typeof data;
      } catch {
        return {
          ok: false,
          status: reponse.status,
          error: `Réponse inattendue du serveur (${reponse.status}). Veuillez réessayer.`,
        };
      }
    }
    if (!reponse.ok || !data.ok || !data.answer) {
      return {
        ok: false,
        status: reponse.status,
        code: data.code,
        error: data.error || data.detail || `Impossible d’obtenir une réponse (${reponse.status}).`,
      };
    }
    return { ok: true, status: reponse.status, answer: data.answer };
  },

  async soumettreDemandePresentation(parametres: {
    name: string;
    email: string;
    sector: string;
    message?: string;
    language?: CodeLangue;
  }): Promise<{
    ok: boolean;
    id?: string | number;
    createdAt?: string;
    emailNotified?: boolean;
    message?: string;
    error?: string;
    retryAfterSeconds?: number;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      id?: string | number;
      createdAt?: string;
      emailNotified?: boolean;
      message?: string;
      error?: string;
      detail?: string;
      retryAfterSeconds?: number;
    }>('/api/v1/contact/demandes/', {
      method: 'POST',
      body: JSON.stringify({
        name: parametres.name,
        email: parametres.email,
        sector: parametres.sector,
        message: parametres.message || '',
        language: parametres.language || 'fr',
      }),
    });

    if (!res.ok) {
      return {
        ok: false,
        retryAfterSeconds: res.data.retryAfterSeconds,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'enregistrer votre demande pour le moment. Veuillez réessayer."
        ),
      };
    }

    return {
      ok: true,
      id: res.data.id,
      createdAt: res.data.createdAt,
      emailNotified: Boolean(res.data.emailNotified),
      message: res.data.message,
    };
  },

  async configurerIntegrationServeur(payload: {
    companyId?: string;
    integrationId: string;
    mode: 'simulation' | 'api' | 'webhook';
    endpointUrl?: string;
    apiKey?: string;
    clearSecret?: boolean;
    syncFrequency: 'manuel' | 'horaire' | 'quotidien' | 'temps_reel';
    sandboxMode: boolean;
    status?: 'connectée' | 'déconnectée';
  }): Promise<{ ok: boolean; integration?: IntegrationExterne; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      integration?: IntegrationExterne;
      error?: string;
      detail?: string;
    }>('/api/v1/noyau/integrations/configurer/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok || !res.data.integration) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'enregistrer la configuration de l'intégration."
        ),
      };
    }
    return { ok: true, integration: res.data.integration };
  },

  async testerIntegrationServeur(payload: {
    companyId?: string;
    integrationId: string;
    endpointUrl?: string;
  }): Promise<{
    ok: boolean;
    simulated?: boolean;
    httpStatus?: number;
    message?: string;
    integration?: IntegrationExterne;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      simulated?: boolean;
      httpStatus?: number;
      message?: string;
      integration?: IntegrationExterne;
      error?: string;
      detail?: string;
    }>('/api/v1/noyau/integrations/tester/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        simulated: res.data.simulated,
        httpStatus: res.data.httpStatus,
        integration: res.data.integration,
        error: extraireMessageErreurApi(res.data, 'Échec du test de connexion.'),
      };
    }
    return {
      ok: true,
      simulated: Boolean(res.data.simulated),
      httpStatus: res.data.httpStatus,
      message: res.data.message,
      integration: res.data.integration,
    };
  },

  async importerMassePaieServeur(payload: {
    companyId?: string;
    type: 'employes' | 'prestataires' | 'notes_frais';
    rows: Record<string, unknown>[];
    confirmDuplicateExpenses?: boolean;
  }): Promise<{
    ok: boolean;
    createdCount: number;
    rejectedCount: number;
    created: unknown[];
    rejected: { rowIndex: number; label?: string; reason: string }[];
    workspace?: InstantaneEspace;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      createdCount?: number;
      rejectedCount?: number;
      created?: unknown[];
      rejected?: { rowIndex: number; label?: string; reason: string }[];
      workspace?: InstantaneEspace;
      error?: string;
      detail?: string;
    }>('/api/v1/paie-projets/import-masse/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        createdCount: 0,
        rejectedCount: res.data.rejectedCount || 0,
        created: [],
        rejected: Array.isArray(res.data.rejected) ? res.data.rejected : [],
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'importer ces lignes sur le serveur."
        ),
      };
    }
    return {
      ok: true,
      createdCount: res.data.createdCount || 0,
      rejectedCount: res.data.rejectedCount || 0,
      created: Array.isArray(res.data.created) ? res.data.created : [],
      rejected: Array.isArray(res.data.rejected) ? res.data.rejected : [],
      workspace: res.data.workspace,
    };
  },

  async executerCyclePaieSnapshot(payload: {
    periodLabel: string;
    payDate: string;
    payImmediately: boolean;
    bankAccountId?: string;
  }): Promise<{
    ok: boolean;
    payRun?: CyclePaie;
    journalEntry?: EcritureComptable;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      payRun?: CyclePaie;
      journalEntry?: EcritureComptable;
      detail?: string;
    }>('/api/v1/paie-projets/cycles-paie/executer-snapshot/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok || !res.data.payRun || !res.data.journalEntry) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer le cycle de paie sur le serveur."),
      };
    }
    return {
      ok: true,
      payRun: res.data.payRun,
      journalEntry: res.data.journalEntry,
    };
  },

  async genererCodeBarreProduit(options?: {
    produitId?: string;
    principal?: boolean;
    type?: TypeCodeBarre | '' | null;
  }): Promise<{
    ok: boolean;
    status: number;
    code?: string;
    type?: TypeCodeBarre;
    source?: SourceCodeBarre;
    sequence?: number;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      code?: string;
      type?: TypeCodeBarre;
      source?: SourceCodeBarre;
      sequence?: number;
      detail?: string;
      error?: string;
    }>('/api/v1/ventes/produits/generer-code-barre/', {
      method: 'POST',
      body: JSON.stringify({
        ...(options?.produitId ? { produit_id: options.produitId } : {}),
        ...(options?.principal !== undefined ? { principal: options.principal } : {}),
        ...(options?.type ? { type: options.type } : {}),
      }),
    });
    if (!res.ok || !res.data.code) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(
          res.data,
          res.status === 0
            ? 'Connexion impossible : générez un code-barres une fois connecté au serveur.'
            : 'Impossible de générer un code-barres.'
        ),
      };
    }
    return {
      ok: true,
      status: res.status,
      code: res.data.code,
      type: res.data.type || (options?.type ? options.type : 'EAN13'),
      source: res.data.source || 'GENERE',
      sequence: res.data.sequence,
    };
  },

  async rechercherProduitParCodeBarre(code: string): Promise<{
    ok: boolean;
    status: number;
    produit?: Produit;
    matchedVariant?: VarianteProduit;
    notFound?: boolean;
    networkError?: boolean;
    error?: string;
  }> {
    const clean = encodeURIComponent(code.trim());
    const res = await appelApi<Record<string, unknown>>(
      `/api/v1/ventes/produits/par-code-barre/${clean}/`,
      { method: 'GET' }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        notFound: res.status === 404,
        networkError: res.status === 0 || res.status >= 500,
        error: extraireMessageErreurApi(
          res.data,
          res.status === 404
            ? `Aucun produit trouvé pour le code-barres « ${code.trim()} ».`
            : 'Erreur réseau lors de la recherche du code-barres.'
        ),
      };
    }
    const d = res.data;
    const codesRaw = Array.isArray(d.barcodes)
      ? d.barcodes
      : Array.isArray(d.codes_barres)
        ? d.codes_barres
        : [];
    const variantsRaw = Array.isArray(d.variants) ? (d.variants as VarianteProduit[]) : undefined;
    const matchedVariant =
      d.matchedVariant && typeof d.matchedVariant === 'object'
        ? (d.matchedVariant as VarianteProduit)
        : undefined;
    const produit: Produit = {
      id: String(d.id || ''),
      sku: String(d.sku || ''),
      barcode: d.barcode ? String(d.barcode) : undefined,
      barcodeType: (d.barcodeType as TypeCodeBarre) || (codesRaw[0]?.type as TypeCodeBarre) || undefined,
      barcodeSource:
        (d.barcodeSource as SourceCodeBarre) || (codesRaw[0]?.source as SourceCodeBarre) || undefined,
      barcodes: codesRaw.map((cb: Record<string, unknown>) => ({
        id: cb.id ? String(cb.id) : undefined,
        code: String(cb.code || ''),
        type: (cb.type as TypeCodeBarre) || 'CODE128',
        source: (cb.source as SourceCodeBarre) || 'FABRICANT',
        principal: Boolean(cb.principal),
        createdAt: cb.createdAt ? String(cb.createdAt) : cb.created_at ? String(cb.created_at) : undefined,
      })),
      variants: variantsRaw,
      name: String(d.name || ''),
      description: String(d.description || ''),
      type: (d.type === 'service' || d.type === 'lot' ? d.type : 'produit'),
      category: String(d.category || 'Général'),
      unit: String(d.unit || 'Pièce'),
      salePriceCents: Number(d.salePriceCents ?? d.sale_price_cents ?? 0),
      purchaseCostCents: Number(d.purchaseCostCents ?? d.purchase_cost_cents ?? 0),
      taxRateId: String(d.taxRateId ?? d.tax_rate_id ?? ''),
      salesAccountId: String(d.salesAccountId ?? d.sales_account_id ?? 'acc_4100'),
      cogsAccountId: String(d.cogsAccountId ?? d.cogs_account_id ?? 'acc_5100'),
      inventoryAccountId: String(d.inventoryAccountId ?? d.inventory_account_id ?? 'acc_1300'),
      trackInventory: Boolean(d.trackInventory ?? d.track_inventory ?? d.type !== 'service'),
      stockQty: Number(d.stockQty ?? d.stock_qty ?? 0),
      reorderPoint: Number(d.reorderPoint ?? d.reorder_point ?? 0),
      isActive: (d.isActive ?? d.is_active) !== false,
      createdAt: d.createdAt ? String(d.createdAt) : d.created_at ? String(d.created_at) : undefined,
      updatedAt: d.updatedAt ? String(d.updatedAt) : d.updated_at ? String(d.updated_at) : undefined,
    };
    return { ok: true, status: res.status, produit, matchedVariant };
  },

  async verifierDoublonCodeBarre(parametres: {
    code: string;
    type?: TypeCodeBarre | '' | null;
    exclureProduitId?: string | null;
  }): Promise<{
    ok: boolean;
    valide: boolean;
    codeNormalise: string;
    typeDetecte: TypeCodeBarre | null;
    convertiDepuisIsbn10: boolean;
    erreur: string | null;
    existe: boolean;
    doublon: { id: string; name: string; sku: string; code: string } | null;
  }> {
    const qs = new URLSearchParams({ code: parametres.code });
    if (parametres.type) qs.set('type', parametres.type);
    if (parametres.exclureProduitId) qs.set('exclure_produit_id', parametres.exclureProduitId);
    const res = await appelApi<{
      valide?: boolean;
      code_normalise?: string;
      type_detecte?: TypeCodeBarre | null;
      converti_depuis_isbn10?: boolean;
      erreur?: string | null;
      existe?: boolean;
      doublon?: { id: string; name: string; sku: string; code: string } | null;
    }>(`/api/v1/ventes/produits/verifier-code-barre/?${qs.toString()}`, { method: 'GET' });
    if (!res.ok) {
      return {
        ok: false,
        valide: true,
        codeNormalise: parametres.code,
        typeDetecte: null,
        convertiDepuisIsbn10: false,
        erreur: null,
        existe: false,
        doublon: null,
      };
    }
    return {
      ok: true,
      valide: res.data.valide !== false,
      codeNormalise: String(res.data.code_normalise || ''),
      typeDetecte: res.data.type_detecte || null,
      convertiDepuisIsbn10: Boolean(res.data.converti_depuis_isbn10),
      erreur: res.data.erreur || null,
      existe: Boolean(res.data.existe),
      doublon: res.data.doublon || null,
    };
  },

  async rechercherProduitsRelatifs(parametres: {
    query?: string;
    barcode?: string;
    brand?: string;
    imageUrl?: string;
    imageFileName?: string;
    exclureProduitId?: string | null;
  }): Promise<{
    ok: boolean;
    queryUsed: string;
    externalLookupOk: boolean;
    suggestions: Array<{
      id: string;
      name: string;
      brand?: string;
      category?: string;
      imageUrl?: string;
      barcode?: string;
      sku?: string;
      source: 'catalogue' | 'openfoodfacts';
      alreadyInCatalog: boolean;
    }>;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      queryUsed?: string;
      externalLookupOk?: boolean;
      suggestions?: Array<{
        id: string;
        name: string;
        brand?: string;
        category?: string;
        imageUrl?: string;
        barcode?: string;
        sku?: string;
        source: 'catalogue' | 'openfoodfacts';
        alreadyInCatalog: boolean;
      }>;
      detail?: string;
      error?: string;
    }>('/api/v1/ventes/produits/rechercher-relatifs/', {
      method: 'POST',
      body: JSON.stringify(parametres),
    });
    if (!res.ok) {
      return {
        ok: false,
        queryUsed: parametres.query || parametres.barcode || '',
        externalLookupOk: false,
        suggestions: [],
        error: extraireMessageErreurApi(
          res.data,
          'Impossible de rechercher des produits relatifs pour le moment.'
        ),
      };
    }
    return {
      ok: true,
      queryUsed: String(res.data.queryUsed || ''),
      externalLookupOk: Boolean(res.data.externalLookupOk),
      suggestions: Array.isArray(res.data.suggestions) ? res.data.suggestions : [],
    };
  },

  async genererCodesBarresManquants(simulation = false): Promise<{
    ok: boolean;
    count: number;
    produits: Array<{ id: string; sku: string; name: string; code: string }>;
    workspace?: InstantaneEspace;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      count?: number;
      produits?: Array<{ id: string; sku: string; name: string; code: string }>;
      workspace?: InstantaneEspace;
      detail?: string;
      error?: string;
    }>('/api/v1/ventes/produits/generer-codes-manquants/', {
      method: 'POST',
      body: JSON.stringify({ simulation }),
    });
    if (!res.ok) {
      return {
        ok: false,
        count: 0,
        produits: [],
        error: extraireMessageErreurApi(
          res.data,
          'Impossible de générer les codes-barres manquants.'
        ),
      };
    }
    return {
      ok: true,
      count: Number(res.data.count || 0),
      produits: Array.isArray(res.data.produits) ? res.data.produits : [],
      workspace: res.data.workspace,
    };
  },

  async importerProduitsAvecCodesBarres(payload: {
    lignes: Record<string, unknown>[];
    genererManquants: boolean;
    simulation?: boolean;
  }): Promise<{
    ok: boolean;
    nbCrees: number;
    nbErreurs: number;
    nbSansCode: number;
    crees: unknown[];
    erreurs: Array<{ ligne: number; name: string; sku: string; barcode: string; erreurs: string[] }>;
    workspace?: InstantaneEspace;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      nb_crees?: number;
      nb_erreurs?: number;
      nb_sans_code?: number;
      crees?: unknown[];
      erreurs?: Array<{ ligne: number; name: string; sku: string; barcode: string; erreurs: string[] }>;
      workspace?: InstantaneEspace;
      detail?: string;
      error?: string;
    }>('/api/v1/ventes/produits/importer/', {
      method: 'POST',
      body: JSON.stringify({
        lignes: payload.lignes,
        generer_manquants: payload.genererManquants,
        simulation: Boolean(payload.simulation),
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        nbCrees: Number(res.data.nb_crees || 0),
        nbErreurs: Number(res.data.nb_erreurs || 0),
        nbSansCode: Number(res.data.nb_sans_code || 0),
        crees: Array.isArray(res.data.crees) ? res.data.crees : [],
        erreurs: Array.isArray(res.data.erreurs) ? res.data.erreurs : [],
        error: extraireMessageErreurApi(res.data, "Impossible d'importer ces produits."),
      };
    }
    return {
      ok: true,
      nbCrees: Number(res.data.nb_crees || 0),
      nbErreurs: Number(res.data.nb_erreurs || 0),
      nbSansCode: Number(res.data.nb_sans_code || 0),
      crees: Array.isArray(res.data.crees) ? res.data.crees : [],
      erreurs: Array.isArray(res.data.erreurs) ? res.data.erreurs : [],
      workspace: res.data.workspace,
    };
  },

  async enregistrerClientServeur(
    client: Omit<Client, 'creditLimitCents'> & { creditLimitCents?: number | null }
  ): Promise<{
    ok: boolean;
    status?: number;
    client?: Client;
    error?: string;
  }> {
    const payload = {
      ...client,
      creditLimitCents: client.creditLimitCents === undefined ? null : client.creditLimitCents,
    };
    const res = await appelApi<{
      ok?: boolean;
      projection?: Client;
      detail?: string;
      error?: string;
    }>('/api/v1/ventes/clients/enregistrer/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer ce client."),
      };
    }
    return {
      ok: true,
      status: res.status,
      client: res.data.projection || ({ ...client, creditLimitCents: client.creditLimitCents ?? undefined } as Client),
    };
  },

  async enregistrerProduitServeur(produit: Produit): Promise<{
    ok: boolean;
    status?: number;
    product?: Produit;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      projection?: Produit;
      detail?: string;
      error?: string;
    }>('/api/v1/ventes/produits/enregistrer/', {
      method: 'POST',
      body: JSON.stringify(produit),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer ce produit."),
      };
    }
    return { ok: true, status: res.status, product: res.data.projection || produit };
  },

  async annulerDocumentVenteServeur(docId: string): Promise<{
    ok: boolean;
    status?: number;
    error?: string;
  }> {
    const res = await appelApi<{ detail?: string; error?: string }>(
      `/api/v1/ventes/documents/${encodeURIComponent(docId)}/annuler/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, "Impossible d'annuler ce document."),
      };
    }
    return { ok: true, status: res.status };
  },

  async convertirDevisServeur(devisId: string): Promise<{
    ok: boolean;
    status?: number;
    id?: string;
    number?: string;
    error?: string;
  }> {
    const res = await appelApi<{ id?: string; number?: string; detail?: string; error?: string }>(
      `/api/v1/ventes/documents/${encodeURIComponent(devisId)}/convertir_en_facture/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, 'Impossible de convertir ce document en facture.'),
      };
    }
    return {
      ok: true,
      status: res.status,
      id: typeof res.data.id === 'string' ? res.data.id : undefined,
      number: typeof res.data.number === 'string' ? res.data.number : undefined,
    };
  },

  async radierCreanceServeur(
    factureId: string,
    date?: string
  ): Promise<{ ok: boolean; status?: number; error?: string }> {
    const res = await appelApi<{ ok?: boolean; detail?: string; error?: string }>(
      `/api/v1/ventes/documents/${encodeURIComponent(factureId)}/radier/`,
      { method: 'POST', body: JSON.stringify(date ? { date } : {}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, 'Impossible de radier cette créance.'),
      };
    }
    return { ok: true, status: res.status };
  },

  async imputerAvoirServeur(payload: {
    creditNoteId: string;
    invoiceId: string;
    amountForeignCents: number;
  }): Promise<{ ok: boolean; status?: number; imputedCents?: number; error?: string }> {
    const res = await appelApi<{ ok?: boolean; imputedCents?: number; detail?: string; error?: string }>(
      '/api/v1/ventes/documents/imputer-avoir/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, "Impossible d'imputer cet avoir sur la facture."),
      };
    }
    return { ok: true, status: res.status, imputedCents: Number(res.data.imputedCents || 0) };
  },

  async imputerAcompteServeur(payload: {
    depositPaymentId: string;
    invoiceId: string;
    amountForeignCents: number;
    date: string;
  }): Promise<{ ok: boolean; status?: number; imputedCents?: number; error?: string }> {
    const res = await appelApi<{ ok?: boolean; imputedCents?: number; detail?: string; error?: string }>(
      '/api/v1/ventes/documents/imputer-acompte/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, "Impossible d'imputer cet acompte sur la facture."),
      };
    }
    return { ok: true, status: res.status, imputedCents: Number(res.data.imputedCents || 0) };
  },

  async rembourserClientServeur(payload: {
    customerId: string;
    creditNoteId?: string;
    bankAccountId: string;
    date: string;
    amountCents: number;
    method: EncaissementClient['method'];
    reference: string;
    notes?: string;
  }): Promise<{ ok: boolean; status?: number; refundNumber?: string; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      refundNumber?: string;
      detail?: string;
      error?: string;
    }>('/api/v1/ventes/documents/rembourser-client/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, 'Impossible de comptabiliser le remboursement client.'),
      };
    }
    return {
      ok: true,
      status: res.status,
      refundNumber: typeof res.data.refundNumber === 'string' ? res.data.refundNumber : undefined,
    };
  },

  async ajusterStockUnitaireServeur(payload: {
    productId: string;
    deltaQty: number;
    reason: string;
    date?: string;
    warehouseId?: string;
  }): Promise<{ ok: boolean; status?: number; error?: string }> {
    const res = await appelApi<{ ok?: boolean; detail?: string; error?: string }>(
      '/api/v1/ventes/mouvements-stock/ajuster/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, "Impossible d'ajuster le stock de ce produit."),
      };
    }
    return { ok: true, status: res.status };
  },

  async ajusterStockLotServeur(payload: {
    date: string;
    reason: string;
    items: { productId: string; qtyDelta: number }[];
    warehouseId?: string;
  }): Promise<{ ok: boolean; status?: number; error?: string }> {
    const res = await appelApi<{ ok?: boolean; detail?: string; error?: string }>(
      '/api/v1/ventes/mouvements-stock/ajuster-lot/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer l'ajustement de stock."),
      };
    }
    return { ok: true, status: res.status };
  },

  async assemblerKitServeur(payload: {
    kitId: string;
    qty: number;
    date: string;
    warehouseId?: string;
  }): Promise<{ ok: boolean; status?: number; error?: string }> {
    const res = await appelApi<{ ok?: boolean; detail?: string; error?: string }>(
      '/api/v1/ventes/mouvements-stock/assembler-kit/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, "Impossible d'assembler ce kit."),
      };
    }
    return { ok: true, status: res.status };
  },

  async enregistrerFournisseurServeur(fournisseur: Fournisseur): Promise<{
    ok: boolean;
    status?: number;
    error?: string;
  }> {
    const res = await appelApi<{ id?: string; detail?: string; error?: string }>(
      '/api/v1/achats/fournisseurs/enregistrer/',
      {
        method: 'POST',
        body: JSON.stringify(fournisseur),
      }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer ce fournisseur."),
      };
    }
    return { ok: true, status: res.status };
  },

  async enregistrerBonCommandeServeur(bc: BonCommandeAchat): Promise<{
    ok: boolean;
    status?: number;
    id?: string;
    number?: string;
    error?: string;
  }> {
    const res = await appelApi<{
      id?: string;
      number?: string;
      status?: string;
      detail?: string;
      error?: string;
    }>('/api/v1/achats/bons-commande/enregistrer/', {
      method: 'POST',
      body: JSON.stringify({
        ...bc,
        status: 'brouillon',
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer ce bon de commande."),
      };
    }
    const poId = typeof res.data.id === 'string' ? res.data.id : undefined;
    if (bc.status === 'envoyé' && res.data.status === 'brouillon' && poId) {
      const envoi = await appelApi<{ detail?: string; error?: string }>(
        `/api/v1/achats/bons-commande/${encodeURIComponent(poId)}/envoyer/`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      if (!envoi.ok) {
        return {
          ok: false,
          status: envoi.status,
          error: extraireMessageErreurApi(envoi.data, "Bon de commande créé mais son envoi a échoué."),
        };
      }
    }
    return {
      ok: true,
      status: res.status,
      id: poId,
      number: typeof res.data.number === 'string' ? res.data.number : bc.number,
    };
  },

  async receptionnerBonCommandeServeur(payload: {
    poId: string;
    date: string;
    warehouseId?: string;
    receivedByLine: Record<string, number>;
  }): Promise<{ ok: boolean; status?: number; number?: string; error?: string }> {
    const res = await appelApi<{ number?: string; detail?: string; error?: string }>(
      '/api/v1/achats/receptions/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, 'Impossible de réceptionner ce bon de commande.'),
      };
    }
    return {
      ok: true,
      status: res.status,
      number: typeof res.data.number === 'string' ? res.data.number : undefined,
    };
  },

  async convertirBonCommandeEnFactureServeur(
    poId: string,
    date: string
  ): Promise<{ ok: boolean; status?: number; billId?: string; billNumber?: string; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      billId?: string;
      billNumber?: string;
      detail?: string;
      error?: string;
    }>(`/api/v1/achats/bons-commande/${encodeURIComponent(poId)}/convertir-en-facture/`, {
      method: 'POST',
      body: JSON.stringify({ date }),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, 'Impossible de convertir ce bon de commande en facture.'),
      };
    }
    return {
      ok: true,
      status: res.status,
      billId: typeof res.data.billId === 'string' ? res.data.billId : undefined,
      billNumber: typeof res.data.billNumber === 'string' ? res.data.billNumber : undefined,
    };
  },

  async creerBonsReapprovisionnementServeur(payload?: {
    vendorId?: string;
    warehouseId?: string;
    date?: string;
  }): Promise<{ ok: boolean; status?: number; poCount: number; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      poCount?: number;
      detail?: string;
      error?: string;
    }>('/api/v1/achats/bons-commande/reapprovisionnement/', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        poCount: 0,
        error: extraireMessageErreurApi(
          res.data,
          'Impossible de générer le bon de réapprovisionnement.'
        ),
      };
    }
    return { ok: true, status: res.status, poCount: Number(res.data.poCount || 1) };
  },

  async enregistrerPaiementFournisseurServeur(paiement: PaiementFournisseur): Promise<{
    ok: boolean;
    status?: number;
    number?: string;
    error?: string;
  }> {
    const res = await appelApi<{ number?: string; detail?: string; error?: string }>(
      '/api/v1/achats/paiements/',
      {
        method: 'POST',
        body: JSON.stringify({
          number: paiement.number,
          vendorId: paiement.vendorId,
          date: paiement.date,
          bankAccountId: paiement.bankAccountId,
          method: paiement.method,
          currency: paiement.currency,
          exchangeRate: paiement.exchangeRate,
          amountCents: paiement.amountCents,
          allocations: paiement.allocations.map((a) => ({
            documentId: a.documentId,
            documentNumber: a.documentNumber,
            amountCents: a.amountCents,
          })),
          reference: paiement.reference,
        }),
      }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, 'Impossible de comptabiliser le paiement fournisseur.'),
      };
    }
    return {
      ok: true,
      status: res.status,
      number: typeof res.data.number === 'string' ? res.data.number : paiement.number,
    };
  },

  async encaisserRemboursementFournisseurServeur(payload: {
    vendorCreditId: string;
    bankAccountId: string;
    date: string;
    amountCents: number;
    reference: string;
  }): Promise<{ ok: boolean; status?: number; error?: string }> {
    const res = await appelApi<{ ok?: boolean; detail?: string; error?: string }>(
      '/api/v1/achats/documents/encaisser-remboursement/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'encaisser ce remboursement fournisseur."
        ),
      };
    }
    return { ok: true, status: res.status };
  },

  async chargerSessionCaissePOS(): Promise<{
    ok: boolean;
    session: SessionCaissePOS | null;
    sessions: SessionCaissePOS[];
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      session?: SessionCaissePOS | null;
      sessions?: SessionCaissePOS[];
      detail?: string;
    }>('/api/v1/ventes/pos/sessions/courante/', { method: 'GET' });
    if (!res.ok) {
      return {
        ok: false,
        session: null,
        sessions: [],
        error: extraireMessageErreurApi(res.data, 'Impossible de charger la session de caisse.'),
      };
    }
    return {
      ok: true,
      session: res.data.session || null,
      sessions: Array.isArray(res.data.sessions) ? res.data.sessions : [],
    };
  },

  async ouvrirSessionCaissePOS(payload: {
    openingFloatCents: number;
    openingFloatsByCurrency?: Record<string, number>;
    bankAccountId?: string;
    warehouseId?: string;
    registerId?: string;
    blindClose?: boolean;
    notes?: string;
  }): Promise<{ ok: boolean; session?: SessionCaissePOS; error?: string }> {
    const res = await appelApi<{ ok?: boolean; session?: SessionCaissePOS; detail?: string }>(
      '/api/v1/ventes/pos/sessions/ouvrir/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'ouvrir la session de caisse."),
      };
    }
    return { ok: true, session: res.data.session };
  },

  async cloturerSessionCaissePOS(
    sessionId: string,
    payload: {
      countedCashCents: number;
      countedCashByCurrency?: Record<string, number>;
      notes?: string;
    }
  ): Promise<{ ok: boolean; session?: SessionCaissePOS; error?: string }> {
    const res = await appelApi<{ ok?: boolean; session?: SessionCaissePOS; detail?: string }>(
      `/api/v1/ventes/pos/sessions/${encodeURIComponent(sessionId)}/cloturer/`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de clôturer la session de caisse.'),
      };
    }
    return { ok: true, session: res.data.session };
  },

  async retournerTicketPOS(
    documentId: string,
    payload: {
      lines: Array<{ lineId: string; quantity: number }>;
      paymentMethod: string;
      bankAccountId?: string;
      reason?: string;
      date?: string;
    }
  ): Promise<{
    ok: boolean;
    creditNote?: { number?: string; id?: string };
    totalRefundedCents?: number;
    stockRestoredCount?: number;
    session?: SessionCaissePOS | null;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      creditNote?: { number?: string; id?: string };
      totalRefundedCents?: number;
      stockRestoredCount?: number;
      session?: SessionCaissePOS | null;
      detail?: string;
    }>(`/api/v1/ventes/pos/tickets/${encodeURIComponent(documentId)}/retour/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer le retour POS."),
      };
    }
    return {
      ok: true,
      creditNote: res.data.creditNote,
      totalRefundedCents: res.data.totalRefundedCents,
      stockRestoredCount: res.data.stockRestoredCount,
      session: res.data.session,
    };
  },

  async annulerTicketPOS(
    documentId: string,
    payload?: { reason?: string }
  ): Promise<{
    ok: boolean;
    receiptNumber?: string;
    session?: SessionCaissePOS | null;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      receiptNumber?: string;
      session?: SessionCaissePOS | null;
      detail?: string;
    }>(`/api/v1/ventes/pos/tickets/${encodeURIComponent(documentId)}/annuler/`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'annuler le ticket POS."),
      };
    }
    return {
      ok: true,
      receiptNumber: res.data.receiptNumber,
      session: res.data.session,
    };
  },

  async listerMouvementsCaissePOS(sessionId?: string): Promise<{
    ok: boolean;
    movements: MouvementCaissePOS[];
    error?: string;
  }> {
    const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
    const res = await appelApi<{
      ok?: boolean;
      results?: MouvementCaissePOS[];
      detail?: string;
    }>(`/api/v1/ventes/pos/mouvements/${qs}`, { method: 'GET' });
    if (!res.ok) {
      return {
        ok: false,
        movements: [],
        error: extraireMessageErreurApi(res.data, 'Impossible de charger les mouvements de caisse.'),
      };
    }
    return { ok: true, movements: Array.isArray(res.data.results) ? res.data.results : [] };
  },

  async creerMouvementCaissePOS(payload: {
    sessionId: string;
    type: 'entree' | 'sortie' | 'transfert';
    amountCents: number;
    currency?: CodeDevise | string;
    reason: string;
    targetSessionId?: string;
    reference?: string;
  }): Promise<{
    ok: boolean;
    movement?: MouvementCaissePOS;
    session?: SessionCaissePOS | null;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      movement?: MouvementCaissePOS;
      session?: SessionCaissePOS | null;
      detail?: string;
    }>('/api/v1/ventes/pos/mouvements/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer le mouvement de caisse."),
      };
    }
    return { ok: true, movement: res.data.movement, session: res.data.session };
  },

  async listerPromotionsPOS(): Promise<{
    ok: boolean;
    promotions: PromotionPOS[];
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      results?: PromotionPOS[];
      detail?: string;
    }>('/api/v1/ventes/pos/promotions/', { method: 'GET' });
    if (!res.ok) {
      return {
        ok: false,
        promotions: [],
        error: extraireMessageErreurApi(res.data, 'Impossible de charger les promotions.'),
      };
    }
    return { ok: true, promotions: Array.isArray(res.data.results) ? res.data.results : [] };
  },

  async enregistrerPromotionPOS(payload: {
    id?: string;
    code: string;
    name: string;
    type: 'PERCENTAGE' | 'FIXED_AMOUNT';
    value: number;
    currency?: CodeDevise | string;
    minSubtotalCents?: number;
    validFrom?: string | null;
    validTo?: string | null;
    isActive?: boolean;
  }): Promise<{ ok: boolean; promotion?: PromotionPOS; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      promotion?: PromotionPOS;
      detail?: string;
    }>('/api/v1/ventes/pos/promotions/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer la promotion."),
      };
    }
    return { ok: true, promotion: res.data.promotion };
  },

  async supprimerPromotionPOS(promoId: string): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ ok?: boolean; detail?: string }>(
      `/api/v1/ventes/pos/promotions/${encodeURIComponent(promoId)}/`,
      { method: 'DELETE' }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de supprimer la promotion.'),
      };
    }
    return { ok: true };
  },

  async envoyerRecuPosEmail(payload: {
    email: string;
    receiptNumber: string;
    ticketHtml?: string;
    summaryText: string;
  }): Promise<{ ok: boolean; sent?: boolean; fallbackMailto?: boolean; error?: string }> {
    const res = await appelApi<{
      ok?: boolean;
      sent?: boolean;
      fallbackMailto?: boolean;
      detail?: string;
    }>('/api/v1/ventes/pos/tickets/envoyer-email/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'envoyer le reçu par e-mail."),
      };
    }
    return {
      ok: true,
      sent: Boolean(res.data.sent),
      fallbackMailto: Boolean(res.data.fallbackMailto),
    };
  },

  async listerGrillesTarifairesPOS(): Promise<{
    ok: boolean;
    priceLists: GrilleTarifairePOS[];
    error?: string;
  }> {
    const res = await appelApi<{ ok?: boolean; results?: GrilleTarifairePOS[]; detail?: string }>(
      '/api/v1/ventes/pos/grilles-tarifaires/',
      { method: 'GET' }
    );
    if (!res.ok) {
      return {
        ok: false,
        priceLists: [],
        error: extraireMessageErreurApi(res.data, 'Impossible de charger les grilles tarifaires.'),
      };
    }
    return { ok: true, priceLists: Array.isArray(res.data.results) ? res.data.results : [] };
  },

  async enregistrerGrilleTarifairePOS(payload: {
    id?: string;
    name: string;
    customerSegment?: string;
    currency?: CodeDevise | string;
    discountPercent?: number;
    itemPrices?: Record<string, number>;
    validFrom?: string | null;
    validTo?: string | null;
    isActive?: boolean;
  }): Promise<{ ok: boolean; priceList?: GrilleTarifairePOS; error?: string }> {
    const res = await appelApi<{ ok?: boolean; priceList?: GrilleTarifairePOS; detail?: string }>(
      '/api/v1/ventes/pos/grilles-tarifaires/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer la grille tarifaire."),
      };
    }
    return { ok: true, priceList: res.data.priceList };
  },

  async supprimerGrilleTarifairePOS(priceListId: string): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ ok?: boolean; detail?: string }>(
      `/api/v1/ventes/pos/grilles-tarifaires/${encodeURIComponent(priceListId)}/`,
      { method: 'DELETE' }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de supprimer la grille tarifaire.'),
      };
    }
    return { ok: true };
  },

  async listerPostesCaissePOS(): Promise<{
    ok: boolean;
    registers: PosteCaissePOS[];
    error?: string;
  }> {
    const res = await appelApi<{ ok?: boolean; results?: PosteCaissePOS[]; detail?: string }>(
      '/api/v1/ventes/pos/postes/',
      { method: 'GET' }
    );
    if (!res.ok) {
      return {
        ok: false,
        registers: [],
        error: extraireMessageErreurApi(res.data, 'Impossible de charger les postes de caisse.'),
      };
    }
    return { ok: true, registers: Array.isArray(res.data.results) ? res.data.results : [] };
  },

  async enregistrerPosteCaissePOS(payload: {
    id?: string;
    code: string;
    name: string;
    warehouseId?: string | null;
    bankAccountId?: string | null;
    blindCloseDefault?: boolean;
    isActive?: boolean;
  }): Promise<{ ok: boolean; register?: PosteCaissePOS; error?: string }> {
    const res = await appelApi<{ ok?: boolean; register?: PosteCaissePOS; detail?: string }>(
      '/api/v1/ventes/pos/postes/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer le poste de caisse."),
      };
    }
    return { ok: true, register: res.data.register };
  },

  async supprimerPosteCaissePOS(registerId: string): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ ok?: boolean; detail?: string }>(
      `/api/v1/ventes/pos/postes/${encodeURIComponent(registerId)}/`,
      { method: 'DELETE' }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de supprimer le poste de caisse.'),
      };
    }
    return { ok: true };
  },

  // --- NOYAU : Devises & Déclarations fiscales ---
  async enregistrerTauxChangeServeur(
    currency: CodeDevise,
    rateToBase: number
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>('/api/v1/noyau/taux-change/enregistrer/', {
      method: 'POST',
      body: JSON.stringify({ currency, rateToBase }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de mettre à jour le taux de change.'),
      };
    }
    return { ok: true };
  },

  async preparerDeclarationTaxeServeur(payload: {
    startDate: string;
    endDate: string;
    periodLabel: string;
    dueDate?: string;
  }): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>('/api/v1/noyau/declarations-taxes/preparer/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de préparer la déclaration fiscale.'),
      };
    }
    return { ok: true };
  },

  async declarerTaxeServeur(declarationId: string): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/noyau/declarations-taxes/${encodeURIComponent(declarationId)}/declarer/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de déposer la déclaration fiscale.'),
      };
    }
    return { ok: true };
  },

  async payerDeclarationTaxeServeur(
    declarationId: string,
    payload: { bankAccountId: string; date: string }
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/noyau/declarations-taxes/${encodeURIComponent(declarationId)}/payer/`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de payer la déclaration fiscale.'),
      };
    }
    return { ok: true };
  },

  // --- BANQUE : Transactions, Règles, Rapprochements & Chèques ---
  async categoriserTransactionBancaireServeur(
    txId: string,
    payload: { accountId: string; taxRateId?: string; label?: string }
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/banque/transactions/${encodeURIComponent(txId)}/categoriser/`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de catégoriser cette opération.'),
      };
    }
    return { ok: true };
  },

  async ventilerTransactionBancaireServeur(
    txId: string,
    splits: {
      accountId: string;
      description: string;
      amountCents: number;
      taxRateId?: string;
      costCenterId?: string;
    }[]
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/banque/transactions/${encodeURIComponent(txId)}/ventiler/`,
      { method: 'POST', body: JSON.stringify({ splits }) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de ventiler cette opération.'),
      };
    }
    return { ok: true };
  },

  async exclureTransactionBancaireServeur(txId: string): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/banque/transactions/${encodeURIComponent(txId)}/exclure/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'exclure cette opération."),
      };
    }
    return { ok: true };
  },

  async associerTransactionBancaireServeur(
    txId: string,
    payload: { matchedDocId: string; matchedDocType: string }
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/banque/transactions/${encodeURIComponent(txId)}/associer/`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'associer cette transaction bancaire."),
      };
    }
    return { ok: true };
  },

  async creerVirementBancaireServeur(payload: {
    fromId: string;
    toId: string;
    amountBaseCents: number;
    date: string;
    memo: string;
  }): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>('/api/v1/banque/transactions/virement/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer le virement interne."),
      };
    }
    return { ok: true };
  },

  async creerCompteBancaireServeur(
    compte: Omit<CompteBancaire, 'id' | 'lastSyncedAt'>
  ): Promise<{ ok: boolean; id?: string; error?: string }> {
    const res = await appelApi<{ id?: string; detail?: string }>(
      '/api/v1/banque/comptes/',
      { method: 'POST', body: JSON.stringify(compte) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer ce compte bancaire."),
      };
    }
    return { ok: true, id: res.data.id };
  },

  async comptabiliserDepotBancaireServeur(payload: {
    targetBankAccountId: string;
    date: string;
    memo: string;
    items: { sourceAccountId: string; description: string; amountCents: number }[];
  }): Promise<{ ok: boolean; reference?: string; error?: string }> {
    const res = await appelApi<{ reference?: string; detail?: string }>(
      '/api/v1/banque/transactions/depot/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de comptabiliser le dépôt bancaire.'),
      };
    }
    return { ok: true, reference: res.data.reference };
  },

  async importerTransactionsBancairesServeur(payload: {
    bankAccountId: string;
    transactions: Omit<TransactionBancaire, 'id' | 'bankAccountId' | 'status'>[];
  }): Promise<{ ok: boolean; count?: number; error?: string }> {
    const res = await appelApi<{ count?: number; detail?: string }>(
      '/api/v1/banque/transactions/importer/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'importer les transactions bancaires."),
      };
    }
    return { ok: true, count: Number(res.data.count || payload.transactions.length) };
  },

  async creerRegleBancaireServeur(regle: RegleBancaire): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>('/api/v1/banque/regles/', {
      method: 'POST',
      body: JSON.stringify(regle),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de créer la règle bancaire.'),
      };
    }
    return { ok: true };
  },

  async basculerRegleBancaireServeur(regleId: string): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/banque/regles/${encodeURIComponent(regleId)}/basculer/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de modifier la règle bancaire.'),
      };
    }
    return { ok: true };
  },

  async creerRapprochementBancaireServeur(payload: {
    bankAccountId: string;
    statementDate: string;
    endingBalanceCents: number;
  }): Promise<{ ok: boolean; reconciliation?: RapprochementBancaire; error?: string }> {
    const res = await appelApi<RapprochementBancaire & { detail?: string }>(
      '/api/v1/banque/rapprochements/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'ouvrir le rapprochement bancaire."),
      };
    }
    return { ok: true, reconciliation: res.data };
  },

  async majRapprochementBancaireServeur(
    rapprochementId: string,
    payload: { clearedTransactionIds?: string[]; statementEndingBalanceCents?: number }
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/banque/rapprochements/${encodeURIComponent(rapprochementId)}/`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de mettre à jour le rapprochement.'),
      };
    }
    return { ok: true };
  },

  async cloturerRapprochementBancaireServeur(
    rapprochementId: string,
    clearedTransactionIds: string[]
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/banque/rapprochements/${encodeURIComponent(rapprochementId)}/cloturer/`,
      { method: 'POST', body: JSON.stringify({ clearedTransactionIds }) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de clôturer le rapprochement.'),
      };
    }
    return { ok: true };
  },

  async rouvrirRapprochementBancaireServeur(
    rapprochementId: string
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/banque/rapprochements/${encodeURIComponent(rapprochementId)}/rouvrir/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de rouvrir le rapprochement.'),
      };
    }
    return { ok: true };
  },

  async emettreChequeServeur(
    cheque: Omit<ChequeEmis, 'id' | 'status'>
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>('/api/v1/banque/cheques/', {
      method: 'POST',
      body: JSON.stringify(cheque),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'émettre et de comptabiliser le chèque."),
      };
    }
    return { ok: true };
  },

  async annulerChequeServeur(chequeId: string): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/banque/cheques/${encodeURIComponent(chequeId)}/annuler/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'annuler ce chèque."),
      };
    }
    return { ok: true };
  },

  // --- COMPTABILITÉ : Comptes, Extournes, Immobilisations & Budgets ---
  async enregistrerCompteComptableServeur(
    compte: CompteComptable
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>('/api/v1/comptabilite/comptes/enregistrer/', {
      method: 'POST',
      body: JSON.stringify(compte),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer ce compte comptable."),
      };
    }
    return { ok: true };
  },

  async fusionnerComptesServeur(
    sourceId: string,
    targetId: string
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/comptabilite/comptes/${encodeURIComponent(sourceId)}/fusionner/`,
      { method: 'POST', body: JSON.stringify({ targetId }) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de fusionner ces comptes.'),
      };
    }
    return { ok: true };
  },

  async extournerEcritureServeur(
    ecritureId: string,
    payload: { reversalDate: string; reason: string }
  ): Promise<{ ok: boolean; entryNumber?: string; error?: string }> {
    const res = await appelApi<{ entry_number?: string; entryNumber?: string; detail?: string }>(
      `/api/v1/comptabilite/ecritures/${encodeURIComponent(ecritureId)}/extourner/`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'extourner cette écriture."),
      };
    }
    return { ok: true, entryNumber: res.data.entryNumber || res.data.entry_number };
  },

  async ajouterImmobilisationServeur(
    immobilisation: Immobilisation
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>('/api/v1/comptabilite/immobilisations/', {
      method: 'POST',
      body: JSON.stringify(immobilisation),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'ajouter cette immobilisation."),
      };
    }
    return { ok: true };
  },

  async amortirImmobilisationServeur(
    immobilisationId: string,
    date: string
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/comptabilite/immobilisations/${encodeURIComponent(immobilisationId)}/amortir/`,
      { method: 'POST', body: JSON.stringify({ date }) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible de comptabiliser l'amortissement."),
      };
    }
    return { ok: true };
  },

  async cederImmobilisationServeur(
    assetId: string,
    payload: { disposalDate: string; disposalAmountCents: number; bankAccountId?: string }
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/comptabilite/immobilisations/${encodeURIComponent(assetId)}/ceder/`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de céder cette immobilisation.'),
      };
    }
    return { ok: true };
  },

  async enregistrerLigneBudgetServeur(
    ligne: LigneBudget
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>('/api/v1/comptabilite/budgets/enregistrer/', {
      method: 'POST',
      body: JSON.stringify(ligne),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer la ligne budgétaire."),
      };
    }
    return { ok: true };
  },

  // --- ACHATS : Notes de frais ---
  async soumettreNoteFraisServeur(
    note: Omit<NoteFraisEmploye, 'id' | 'number' | 'status'>
  ): Promise<{ ok: boolean; number?: string; error?: string }> {
    const res = await appelApi<{ number?: string; detail?: string }>('/api/v1/achats/notes-frais/', {
      method: 'POST',
      body: JSON.stringify({ ...note, status: 'soumise' }),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de soumettre la note de frais.'),
      };
    }
    return { ok: true, number: res.data.number };
  },

  async approuverNoteFraisServeur(noteId: string): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/achats/notes-frais/${encodeURIComponent(noteId)}/approuver/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'approuver cette note de frais."),
      };
    }
    return { ok: true };
  },

  async refuserNoteFraisServeur(noteId: string): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/achats/notes-frais/${encodeURIComponent(noteId)}/refuser/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de refuser cette note de frais.'),
      };
    }
    return { ok: true };
  },

  async rembourserNoteFraisServeur(
    noteId: string,
    payload: { bankAccountId: string; date: string }
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/achats/notes-frais/${encodeURIComponent(noteId)}/rembourser/`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de rembourser cette note de frais.'),
      };
    }
    return { ok: true };
  },

  // --- PAIE & PROJETS ---
  async ajouterEmployeServeur(employe: Employe): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>('/api/v1/paie-projets/employes/', {
      method: 'POST',
      body: JSON.stringify(employe),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer ce collaborateur."),
      };
    }
    return { ok: true };
  },

  async majStatutCongeServeur(
    congeId: string,
    statut: DemandeConge['status']
  ): Promise<{ ok: boolean; error?: string }> {
    const action = statut === 'approuvé' ? 'approuver' : 'refuser';
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/paie-projets/conges/${encodeURIComponent(congeId)}/${action}/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de mettre à jour la demande de congé.'),
      };
    }
    return { ok: true };
  },

  async enregistrerProjetServeur(
    projet: Projet
  ): Promise<{ ok: boolean; project?: Projet; error?: string }> {
    const res = await appelApi<{ project?: Projet; detail?: string } & Partial<Projet>>(
      '/api/v1/paie-projets/projets/',
      { method: 'POST', body: JSON.stringify(projet) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de créer le projet.'),
      };
    }
    return { ok: true, project: (res.data.project || (res.data as Projet) || projet) };
  },

  async ajouterTacheProjetServeur(
    projetId: string,
    tache: Omit<TacheProjet, 'id'>
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/paie-projets/projets/${encodeURIComponent(projetId)}/taches/`,
      { method: 'POST', body: JSON.stringify(tache) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'ajouter la tâche au projet."),
      };
    }
    return { ok: true };
  },

  async facturerHeuresProjetServeur(
    projetId: string,
    payload: { timeEntryIds: string[]; mode: 'brouillon' | 'validee' }
  ): Promise<{
    ok: boolean;
    invoiceNumber?: string;
    status?: StatutDocumentVente;
    error?: string;
  }> {
    const res = await appelApi<{
      invoiceNumber?: string;
      invoice_number?: string;
      status?: StatutDocumentVente;
      detail?: string;
    }>(`/api/v1/paie-projets/projets/${encodeURIComponent(projetId)}/facturer_heures/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de facturer les heures du projet.'),
      };
    }
    return {
      ok: true,
      invoiceNumber: res.data.invoiceNumber || res.data.invoice_number,
      status: res.data.status,
    };
  },

  async enregistrerSaisieTempsServeur(
    saisie: Omit<SaisieTemps, 'id'>
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>('/api/v1/paie-projets/saisies-temps/', {
      method: 'POST',
      body: JSON.stringify(saisie),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer les heures."),
      };
    }
    return { ok: true };
  },

  async enregistrerFeuilleTempsHebdoServeur(payload: {
    projectId: string;
    employeeId: string;
    entries: { date: string; hours: number; description: string; isBillable: boolean }[];
  }): Promise<{ ok: boolean; createdCount?: number; error?: string }> {
    const res = await appelApi<{ createdCount?: number; detail?: string }>(
      '/api/v1/paie-projets/saisies-temps/feuille-hebdo/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer la feuille de temps hebdomadaire."),
      };
    }
    return { ok: true, createdCount: Number(res.data.createdCount || payload.entries.length) };
  },

  // --- VENTES : Envoi statut & CRM ---
  async marquerEnvoiDocumentVenteServeur(
    docId: string,
    status: StatutDocumentVente
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/ventes/documents/${encodeURIComponent(docId)}/marquer-envoi/`,
      { method: 'POST', body: JSON.stringify({ status }) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de mettre à jour le statut du document.'),
      };
    }
    return { ok: true };
  },

  async enregistrerOpportuniteCrmServeur(
    opportunite: OpportuniteCrm,
    isUpdate = false
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      isUpdate
        ? `/api/v1/ventes/opportunites/${encodeURIComponent(opportunite.id)}/`
        : '/api/v1/ventes/opportunites/',
      {
        method: isUpdate ? 'PATCH' : 'POST',
        body: JSON.stringify(opportunite),
      }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer l'opportunité CRM."),
      };
    }
    return { ok: true };
  },

  async convertirOpportuniteEnDevisServeur(
    opportuniteId: string
  ): Promise<{ ok: boolean; devis?: DocumentVente; error?: string }> {
    const res = await appelApi<{ devis?: DocumentVente; detail?: string } & Partial<DocumentVente>>(
      `/api/v1/ventes/opportunites/${encodeURIComponent(opportuniteId)}/convertir_en_devis/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible de convertir l'opportunité en devis."),
      };
    }
    return { ok: true, devis: (res.data.devis || (res.data as DocumentVente)) };
  },

  async enregistrerContratClientServeur(
    contrat: ContratClient,
    isUpdate = false
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      isUpdate
        ? `/api/v1/ventes/contrats/${encodeURIComponent(contrat.id)}/`
        : '/api/v1/ventes/contrats/',
      {
        method: isUpdate ? 'PATCH' : 'POST',
        body: JSON.stringify(contrat),
      }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer le contrat client."),
      };
    }
    return { ok: true };
  },

  async ajouterAvisClientServeur(
    avis: Omit<AvisClient, 'id'>
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>('/api/v1/ventes/avis/', {
      method: 'POST',
      body: JSON.stringify(avis),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer l'avis client."),
      };
    }
    return { ok: true };
  },

  async basculerPublicationAvisClientServeur(
    avisId: string
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ detail?: string }>(
      `/api/v1/ventes/avis/${encodeURIComponent(avisId)}/basculer-publication/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible de modifier la publication de l'avis."),
      };
    }
    return { ok: true };
  },

  // --- STOCK AVANCÉ : Transferts inter-entrepôts & Campagnes d'inventaire ---
  async creerTransfertStockServeur(payload: {
    sourceWarehouseId: string;
    destWarehouseId: string;
    date?: string;
    status?: 'brouillon' | 'en_transit';
    notes?: string;
    lines: Array<{ productId: string; quantity: number }>;
  }): Promise<{ ok: boolean; transfer?: TransfertStock; error?: string }> {
    const res = await appelApi<{ transfer?: TransfertStock; detail?: string }>(
      '/api/v1/ventes/transferts-stock/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de créer le transfert inter-entrepôts.'),
      };
    }
    return { ok: true, transfer: res.data.transfer };
  },

  async expedierTransfertStockServeur(
    transferId: string
  ): Promise<{ ok: boolean; transfer?: TransfertStock; error?: string }> {
    const res = await appelApi<{ transfer?: TransfertStock; detail?: string }>(
      `/api/v1/ventes/transferts-stock/${encodeURIComponent(transferId)}/dispatch/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'expédier ce transfert."),
      };
    }
    return { ok: true, transfer: res.data.transfer };
  },

  async recevoirTransfertStockServeur(
    transferId: string
  ): Promise<{ ok: boolean; transfer?: TransfertStock; error?: string }> {
    const res = await appelApi<{ transfer?: TransfertStock; detail?: string }>(
      `/api/v1/ventes/transferts-stock/${encodeURIComponent(transferId)}/recevoir/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de réceptionner ce transfert.'),
      };
    }
    return { ok: true, transfer: res.data.transfer };
  },

  async annulerTransfertStockServeur(
    transferId: string
  ): Promise<{ ok: boolean; transfer?: TransfertStock; error?: string }> {
    const res = await appelApi<{ transfer?: TransfertStock; detail?: string }>(
      `/api/v1/ventes/transferts-stock/${encodeURIComponent(transferId)}/annuler/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'annuler ce transfert."),
      };
    }
    return { ok: true, transfer: res.data.transfer };
  },

  async creerCampagneInventaireServeur(payload: {
    warehouseId?: string;
    date?: string;
    notes?: string;
    lines?: Array<{ productId: string; countedQty?: number }>;
  }): Promise<{ ok: boolean; campaign?: CampagneInventaire; error?: string }> {
    const res = await appelApi<{ campaign?: CampagneInventaire; detail?: string }>(
      '/api/v1/ventes/inventaires-physiques/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible de démarrer la campagne d'inventaire."),
      };
    }
    return { ok: true, campaign: res.data.campaign };
  },

  async listerLotsStockServeur(productId?: string): Promise<{
    ok: boolean;
    batches: LotStock[];
    error?: string;
  }> {
    const qs = productId ? `?productId=${encodeURIComponent(productId)}` : '';
    const res = await appelApi<{ ok?: boolean; results?: LotStock[]; detail?: string }>(
      `/api/v1/ventes/lots-stock/${qs}`,
      { method: 'GET' }
    );
    if (!res.ok) {
      return {
        ok: false,
        batches: [],
        error: extraireMessageErreurApi(res.data, 'Impossible de charger les lots de stock.'),
      };
    }
    return { ok: true, batches: Array.isArray(res.data.results) ? res.data.results : [] };
  },

  async enregistrerLotStockServeur(payload: {
    productId: string;
    warehouseId?: string;
    batchNumber: string;
    expiryDate?: string | null;
    qty: number;
    unitCostCents?: number;
    notes?: string;
  }): Promise<{ ok: boolean; batch?: LotStock; error?: string }> {
    const res = await appelApi<{ ok?: boolean; batch?: LotStock; detail?: string }>(
      '/api/v1/ventes/lots-stock/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer ce lot de stock."),
      };
    }
    return { ok: true, batch: res.data.batch };
  },

  async modifierLotStockServeur(
    batchId: string,
    payload: { qty?: number; expiryDate?: string | null; unitCostCents?: number; notes?: string }
  ): Promise<{ ok: boolean; batch?: LotStock; error?: string }> {
    const res = await appelApi<{ ok?: boolean; batch?: LotStock; detail?: string }>(
      `/api/v1/ventes/lots-stock/${encodeURIComponent(batchId)}/`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de mettre à jour ce lot de stock.'),
      };
    }
    return { ok: true, batch: res.data.batch };
  },

  async supprimerLotStockServeur(batchId: string): Promise<{ ok: boolean; error?: string }> {
    const res = await appelApi<{ ok?: boolean; detail?: string }>(
      `/api/v1/ventes/lots-stock/${encodeURIComponent(batchId)}/`,
      { method: 'DELETE' }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de supprimer ce lot de stock.'),
      };
    }
    return { ok: true };
  },

  async reserverStockServeur(payload: {
    action: 'reserver' | 'liberer';
    productId: string;
    warehouseId?: string;
    qty: number;
    reference?: string;
  }): Promise<{ ok: boolean; product?: Produit; error?: string }> {
    const res = await appelApi<{ ok?: boolean; product?: Produit; detail?: string }>(
      '/api/v1/ventes/stocks/reserver/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de modifier la réservation de stock.'),
      };
    }
    return { ok: true, product: res.data.product };
  },

  async mettreAJourCampagneInventaireServeur(
    campaignId: string,
    payload: {
      notes?: string;
      lines: Array<{ productId: string; countedQty: number }>;
    }
  ): Promise<{ ok: boolean; campaign?: CampagneInventaire; error?: string }> {
    const res = await appelApi<{ campaign?: CampagneInventaire; detail?: string }>(
      `/api/v1/ventes/inventaires-physiques/${encodeURIComponent(campaignId)}/`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer les quantités comptées."),
      };
    }
    return { ok: true, campaign: res.data.campaign };
  },

  async reconcilierCampagneInventaireServeur(
    campaignId: string,
    payload?: { lines?: Array<{ productId: string; countedQty: number }> }
  ): Promise<{
    ok: boolean;
    campaign?: CampagneInventaire;
    adjustmentsCount?: number;
    journalEntryId?: string | null;
    error?: string;
  }> {
    const res = await appelApi<{
      campaign?: CampagneInventaire;
      adjustmentsCount?: number;
      journalEntryId?: string | null;
      detail?: string;
    }>(`/api/v1/ventes/inventaires-physiques/${encodeURIComponent(campaignId)}/reconcilier/`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible de réconcilier la campagne d'inventaire."),
      };
    }
    return {
      ok: true,
      campaign: res.data.campaign,
      adjustmentsCount: res.data.adjustmentsCount,
      journalEntryId: res.data.journalEntryId,
    };
  },

  async annulerCampagneInventaireServeur(
    campaignId: string
  ): Promise<{ ok: boolean; campaign?: CampagneInventaire; error?: string }> {
    const res = await appelApi<{ campaign?: CampagneInventaire; detail?: string }>(
      `/api/v1/ventes/inventaires-physiques/${encodeURIComponent(campaignId)}/annuler/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'annuler cette campagne d'inventaire."),
      };
    }
    return { ok: true, campaign: res.data.campaign };
  },

  async dupliquerProduitServeur(
    produitId: string
  ): Promise<{ ok: boolean; product?: Produit; error?: string }> {
    const res = await appelApi<{ ok?: boolean; product?: Produit; projection?: Produit; detail?: string }>(
      `/api/v1/ventes/produits/${encodeURIComponent(produitId)}/dupliquer/`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de dupliquer ce produit.'),
      };
    }
    return { ok: true, product: res.data.projection || res.data.product };
  },

  async actionGroupeeProduitsServeur(payload: {
    productIds: string[];
    action: 'ACTIVER' | 'ARCHIVER' | 'CATEGORIE' | 'AJUSTER_PRIX_PCT';
    category?: string;
    percent?: number;
  }): Promise<{ ok: boolean; updatedCount?: number; error?: string }> {
    const res = await appelApi<{ ok?: boolean; updatedCount?: number; detail?: string }>(
      '/api/v1/ventes/produits/action-groupee/',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'exécuter l'action groupée sur le catalogue."),
      };
    }
    return { ok: true, updatedCount: res.data.updatedCount };
  },

  async retournerBonCommandeFournisseurServeur(
    poId: string,
    payload: {
      lineId?: string;
      productId?: string;
      quantity: number;
      date?: string;
      warehouseId?: string;
      reason?: string;
    }
  ): Promise<{ ok: boolean; returnNumber?: string; error?: string }> {
    const res = await appelApi<{ ok?: boolean; returnNumber?: string; detail?: string }>(
      `/api/v1/achats/bons-commande/${encodeURIComponent(poId)}/retour-fournisseur/`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer le retour fournisseur."),
      };
    }
    return { ok: true, returnNumber: res.data.returnNumber };
  },

  async reconcilierSessionCaisseServeur(
    sessionId: string,
    payload?: { notes?: string }
  ): Promise<{ ok: boolean; session?: SessionCaissePOS; error?: string }> {
    const res = await appelApi<{ ok?: boolean; session?: SessionCaissePOS; detail?: string }>(
      `/api/v1/ventes/pos/sessions/${encodeURIComponent(sessionId)}/reconcilier/`,
      { method: 'POST', body: JSON.stringify(payload || {}) }
    );
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de réconcilier cette clôture Z.'),
      };
    }
    return { ok: true, session: res.data.session };
  },

  async enregistrerPreferencesOperationnellesServeur(payload: {
    posPaymentMethodsConfig?: ConfigModePaiementPOS[];
    notificationPreferences?: PreferencesNotifications;
  }): Promise<{
    ok: boolean;
    posPaymentMethodsConfig?: ConfigModePaiementPOS[];
    notificationPreferences?: PreferencesNotifications;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      posPaymentMethodsConfig?: ConfigModePaiementPOS[];
      notificationPreferences?: PreferencesNotifications;
      detail?: string;
    }>('/api/v1/noyau/preferences-operationnelles/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer les préférences opérationnelles."),
      };
    }
    return {
      ok: true,
      posPaymentMethodsConfig: res.data.posPaymentMethodsConfig,
      notificationPreferences: res.data.notificationPreferences,
    };
  },

  async chargerConfigPasserellesFactures(): Promise<{
    ok: boolean;
    config?: ConfigPasserelleFacturesEntreprise;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      config?: ConfigPasserelleFacturesEntreprise;
      detail?: string;
      error?: string;
    }>('/api/v1/ventes/passerelles-factures/', { method: 'GET' });
    if (!res.ok || !res.data.config) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          'Impossible de charger la configuration des passerelles de paiement.'
        ),
      };
    }
    return { ok: true, config: res.data.config };
  },

  async enregistrerConfigPasserellesFactures(payload: {
    stripeEnabled?: boolean;
    stripePublishableKey?: string;
    stripeSecretKey?: string;
    clearStripeSecret?: boolean;
    stripeWebhookSecret?: string;
    clearStripeWebhookSecret?: boolean;
    paypalEnabled?: boolean;
    paypalEnv?: 'sandbox' | 'live';
    paypalClientId?: string;
    paypalClientSecret?: string;
    clearPayPalSecret?: boolean;
    paypalWebhookId?: string;
    defaultBankAccountId?: string | null;
    supportedCurrencies?: string[];
  }): Promise<{
    ok: boolean;
    config?: ConfigPasserelleFacturesEntreprise;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      config?: ConfigPasserelleFacturesEntreprise;
      detail?: string;
      error?: string;
    }>('/api/v1/ventes/passerelles-factures/', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    if (!res.ok || !res.data.config) {
      return {
        ok: false,
        error: extraireMessageErreurApi(
          res.data,
          'Impossible d’enregistrer la configuration des passerelles.'
        ),
      };
    }
    return { ok: true, config: res.data.config };
  },

  async chargerPortailFacturePublique(shareToken: string): Promise<{
    ok: boolean;
    portal?: FacturePortailPublic;
    error?: string;
    status?: number;
  }> {
    const res = await appelApi<
      FacturePortailPublic & { ok?: boolean; detail?: string; error?: string }
    >(`/api/v1/ventes/portail/${encodeURIComponent(shareToken)}/`, {
      method: 'GET',
    });
    if (!res.ok || !res.data.document) {
      return {
        ok: false,
        status: res.status,
        error: extraireMessageErreurApi(res.data, 'Facture introuvable ou indisponible.'),
      };
    }
    return {
      ok: true,
      status: res.status,
      portal: {
        issuer: res.data.issuer,
        customer: res.data.customer,
        document: res.data.document,
        lines: res.data.lines || [],
        onlineGateways: res.data.onlineGateways,
        recentPayments: res.data.recentPayments || [],
      },
    };
  },

  async preparerSessionPasserelleFacture(
    shareToken: string,
    payload: {
      paymentMethod: 'carte_en_ligne' | 'paypal';
      amountCents?: number;
      customerEmail?: string;
      idempotencyKey?: string;
    }
  ): Promise<{
    ok: boolean;
    configured?: boolean;
    clientSecret?: string | null;
    publishableKey?: string | null;
    providerOrderId?: string | null;
    transactionReference?: string;
    amountCents?: number;
    currency?: string;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      configured?: boolean;
      payment?: { transactionReference?: string };
      session?: {
        clientSecret?: string | null;
        publishableKey?: string | null;
        providerOrderId?: string | null;
        transactionReference?: string;
        amountCents?: number;
        currency?: string;
      };
      detail?: string;
      error?: string;
    }>(`/api/v1/ventes/portail/${encodeURIComponent(shareToken)}/session-en-ligne/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok || !res.data.session) {
      return {
        ok: false,
        configured: res.data.configured,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'initialiser le paiement en ligne pour cette facture."
        ),
      };
    }
    return {
      ok: true,
      configured: res.data.session.publishableKey ? true : res.data.configured ?? true,
      clientSecret: res.data.session.clientSecret,
      publishableKey: res.data.session.publishableKey,
      providerOrderId: res.data.session.providerOrderId,
      transactionReference:
        res.data.session.transactionReference || res.data.payment?.transactionReference,
      amountCents: res.data.session.amountCents,
      currency: res.data.session.currency,
    };
  },

  async capturerPayPalFacture(
    shareToken: string,
    payload: { orderId: string; transactionReference?: string }
  ): Promise<{
    ok: boolean;
    idempotent?: boolean;
    portal?: FacturePortailPublic;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      idempotent?: boolean;
      portal?: FacturePortailPublic;
      detail?: string;
      error?: string;
    }>(`/api/v1/ventes/portail/${encodeURIComponent(shareToken)}/paypal/capturer/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Échec de validation du paiement PayPal.'),
      };
    }
    return { ok: true, idempotent: res.data.idempotent, portal: res.data.portal };
  },

  async chargerPasserellesDons(): Promise<{
    ok: boolean;
    onlineGateways?: ConfigurationPasserellesEnLigne;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      onlineGateways?: ConfigurationPasserellesEnLigne;
      detail?: string;
      error?: string;
    }>('/api/v1/plateforme/dons/passerelles/', { method: 'GET' });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Impossible de charger les passerelles.'),
      };
    }
    return { ok: true, onlineGateways: res.data.onlineGateways };
  },

  async creerDonPlateforme(payload: {
    amountCents: number;
    currency?: string;
    paymentMethod: string;
    donorName?: string;
    donorEmail?: string;
    companyName?: string;
    message?: string;
    proofReference?: string;
  }): Promise<{
    ok: boolean;
    donation?: DonPlateformeResume;
    onlineGateways?: ConfigurationPasserellesEnLigne;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      donation?: DonPlateformeResume;
      onlineGateways?: ConfigurationPasserellesEnLigne;
      detail?: string;
      error?: string;
    }>('/api/v1/plateforme/dons/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok || !res.data.donation) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, "Impossible d'enregistrer ce don."),
      };
    }
    return {
      ok: true,
      donation: res.data.donation,
      onlineGateways: res.data.onlineGateways,
    };
  },

  async consulterStatutDon(txRef: string): Promise<{
    ok: boolean;
    donation?: DonPlateformeResume;
    onlineGateways?: ConfigurationPasserellesEnLigne;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      donation?: DonPlateformeResume;
      onlineGateways?: ConfigurationPasserellesEnLigne;
      detail?: string;
    }>(`/api/v1/plateforme/dons/${encodeURIComponent(txRef)}/`, { method: 'GET' });
    if (!res.ok || !res.data.donation) {
      return { ok: false, error: extraireMessageErreurApi(res.data, 'Don introuvable.') };
    }
    return {
      ok: true,
      donation: res.data.donation,
      onlineGateways: res.data.onlineGateways,
    };
  },

  async preparerSessionPasserelleDon(
    txRef: string,
    payload: { paymentMethod: 'carte_en_ligne' | 'paypal'; customerEmail?: string }
  ): Promise<{
    ok: boolean;
    configured?: boolean;
    clientSecret?: string;
    publishableKey?: string;
    providerOrderId?: string;
    transactionReference?: string;
    amountCents?: number;
    currency?: string;
    donation?: DonPlateformeResume;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      configured?: boolean;
      clientSecret?: string;
      publishableKey?: string;
      providerOrderId?: string;
      amountCents?: number;
      currency?: string;
      donation?: DonPlateformeResume;
      detail?: string;
      error?: string;
    }>(`/api/v1/plateforme/dons/${encodeURIComponent(txRef)}/session-en-ligne/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        configured: res.data?.configured,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'initialiser le paiement en ligne."
        ),
      };
    }
    return {
      ok: true,
      configured: res.data.configured ?? true,
      clientSecret: res.data.clientSecret,
      publishableKey: res.data.publishableKey,
      providerOrderId: res.data.providerOrderId,
      transactionReference: res.data.donation?.transactionReference || txRef,
      amountCents: res.data.amountCents,
      currency: res.data.currency,
      donation: res.data.donation,
    };
  },

  async capturerPayPalDon(
    txRef: string,
    payload: { orderId: string }
  ): Promise<{
    ok: boolean;
    idempotent?: boolean;
    donation?: DonPlateformeResume;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      idempotent?: boolean;
      donation?: DonPlateformeResume;
      detail?: string;
      error?: string;
    }>(`/api/v1/plateforme/dons/${encodeURIComponent(txRef)}/paypal/capturer/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Échec de validation PayPal.'),
      };
    }
    return { ok: true, idempotent: res.data.idempotent, donation: res.data.donation };
  },

  async chargerConfigPosPaiementEnLigne(currency?: string): Promise<{
    ok: boolean;
    onlineGateways?: ConfigurationPasserellesEnLigne;
    error?: string;
  }> {
    const qs = currency ? `?currency=${encodeURIComponent(currency)}` : '';
    const res = await appelApi<{
      ok?: boolean;
      onlineGateways?: ConfigurationPasserellesEnLigne;
      detail?: string;
    }>(`/api/v1/ventes/pos/paiement-en-ligne/config/${qs}`, { method: 'GET' });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Configuration passerelle POS indisponible.'),
      };
    }
    return { ok: true, onlineGateways: res.data.onlineGateways };
  },

  async preparerSessionPosPaiementEnLigne(payload: {
    posTxId: string;
    paymentMethod: 'carte_en_ligne' | 'paypal';
    amountCents: number;
    currency: string;
    customerEmail?: string;
  }): Promise<{
    ok: boolean;
    configured?: boolean;
    clientSecret?: string;
    publishableKey?: string;
    providerOrderId?: string;
    transactionReference?: string;
    amountCents?: number;
    currency?: string;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      configured?: boolean;
      session?: {
        clientSecret?: string;
        publishableKey?: string;
        providerOrderId?: string;
        transactionReference?: string;
        amountCents?: number;
        currency?: string;
      };
      detail?: string;
      error?: string;
    }>('/api/v1/ventes/pos/paiement-en-ligne/session/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok || !res.data.session) {
      return {
        ok: false,
        configured: res.data?.configured,
        error: extraireMessageErreurApi(
          res.data,
          "Impossible d'initialiser le paiement en ligne POS."
        ),
      };
    }
    return {
      ok: true,
      configured: true,
      clientSecret: res.data.session.clientSecret,
      publishableKey: res.data.session.publishableKey,
      providerOrderId: res.data.session.providerOrderId,
      transactionReference: res.data.session.transactionReference || payload.posTxId,
      amountCents: res.data.session.amountCents,
      currency: res.data.session.currency,
    };
  },

  async capturerPayPalPos(payload: {
    orderId: string;
    posTxId: string;
    amountCents?: number;
    currency?: string;
  }): Promise<{
    ok: boolean;
    orderId?: string;
    captureId?: string;
    amountCents?: number;
    currency?: string;
    error?: string;
  }> {
    const res = await appelApi<{
      ok?: boolean;
      orderId?: string;
      captureId?: string;
      amountCents?: number;
      currency?: string;
      detail?: string;
      error?: string;
    }>('/api/v1/ventes/pos/paiement-en-ligne/paypal/capturer/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        error: extraireMessageErreurApi(res.data, 'Échec de validation PayPal POS.'),
      };
    }
    return {
      ok: true,
      orderId: res.data.orderId,
      captureId: res.data.captureId,
      amountCents: res.data.amountCents,
      currency: res.data.currency,
    };
  },

  async deconnexion(): Promise<void> {
    try {
      await appelApi('/api/v1/auth/deconnexion/', {
        method: 'POST',
        body: JSON.stringify({}),
      });
    } finally {
      jetonSessionMemoire = null;
    }
  },
};
