import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import {
  aDroitPlateforme,
  assurerStructuresPlateforme,
  calculerKpisEtAnalytiqueExpress,
  construireResumeEntreprisePlateformeEnrichi,
  enregistrerAuditPlateformeExpress,
  trouverRolePlateformeSession,
} from './serverPlateformeHelpers.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const DJANGO_API_TARGET = (process.env.DJANGO_API_TARGET || '').trim().replace(/\/$/, '');
const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
const DATA_DIR = path.resolve(process.env.CLAIRLIVRE_DATA_DIR || path.join(__dirname, '.clairlivre-api-data'));
const WORKSPACE_FILE = path.join(DATA_DIR, 'espace.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const OTP_FILE = path.join(DATA_DIR, 'otp-challenges.json');
const RATELIMIT_FILE = path.join(DATA_DIR, 'auth-limits.json');
const IDEMPOTENCY_FILE = path.join(DATA_DIR, 'idempotency.json');
const CONTACT_REQUESTS_FILE = path.join(DATA_DIR, 'contact-requests.json');
const READ_NOTIFICATIONS_FILE = path.join(DATA_DIR, 'notifications-lues.json');
const EMAIL_VERIF_TOKENS_FILE = path.join(DATA_DIR, 'email-verif-tokens.json');
const OTP_SECRET_FILE = path.join(DATA_DIR, '.otp-secret');
const REQUIRE_EMAIL_VERIFICATION = ['1', 'true', 'yes', 'oui', 'on'].includes(
  String(process.env.REQUIRE_EMAIL_VERIFICATION || 'false').trim().toLowerCase()
);
const EMAIL_VERIFICATION_TTL_MS = Math.max(
  300,
  Number(process.env.EMAIL_VERIFICATION_TTL_SECONDS || 86400) || 86400
) * 1000;
const EMAIL_VERIFICATION_COOLDOWN_MS = Math.max(
  15,
  Number(process.env.EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS || 60) || 60
) * 1000;
const PUBLIC_APP_URL_EXPRESS = String(
  process.env.PUBLIC_APP_URL ||
    (process.env.NODE_ENV === 'production'
      ? 'https://clairlivre.pythonanywhere.com'
      : 'http://127.0.0.1:3000')
)
  .trim()
  .replace(/\/$/, '');
const COOKIE_NAME = 'clairlivre_sid';

const OTP_TTL_SECONDS = Math.max(60, Number(process.env.OTP_TTL_SECONDS || 300));
const OTP_MAX_ATTEMPTS = Math.max(1, Number(process.env.OTP_MAX_ATTEMPTS || 5));
const OTP_RESEND_COOLDOWN_SECONDS = Math.max(10, Number(process.env.OTP_RESEND_COOLDOWN_SECONDS || 60));
const SMS_RATE_LIMIT_PHONE_15M = Math.max(1, Number(process.env.SMS_RATE_LIMIT_PHONE_15M || 5));
const SMS_RATE_LIMIT_IP_15M = Math.max(1, Number(process.env.SMS_RATE_LIMIT_IP_15M || 10));
const AUTH_RATE_LIMIT_IP_15M = Math.max(1, Number(process.env.AUTH_RATE_LIMIT_IP_15M || 20));
const AUTH_RATE_LIMIT_IDENT_15M = Math.max(1, Number(process.env.AUTH_RATE_LIMIT_IDENT_15M || 10));
const CONTACT_RATE_LIMIT_IP_15M = Math.max(1, Number(process.env.CONTACT_RATE_LIMIT_IP_15M || 10));
const PASSWORD_RESET_TTL_SECONDS = Math.max(120, Number(process.env.PASSWORD_RESET_TTL_SECONDS || 900));
const SIGNUP_EMAIL_OTP_TTL_SECONDS = 900; // 15 minutes
const SIGNUP_EMAIL_OTP_COOLDOWN_SECONDS = OTP_RESEND_COOLDOWN_SECONDS;
const SIGNUP_EMAIL_OTP_RATE_LIMIT_EMAIL_15M = 6;
const SIGNUP_EMAIL_PROOF_TTL_MS = 60 * 60 * 1000; // 1 heure pour terminer les étapes 3-4

interface SessionServeur {
  id: string;
  userId: string;
  userEmail?: string;
  userName: string;
  userRole: string;
  companyId: string | null;
  isSuperuser?: boolean;
  isStaff?: boolean;
  platformRole?: string;
  ipAddress?: string;
  userAgent?: string;
  lastSeenAt?: string;
  createdAt: string;
}

interface DefiOtpServeur {
  challengeId: string;
  userId: string;
  purpose: 'login' | 'verify_phone' | 'password_reset' | 'signup_email' | 'verify_email_account';
  phoneE164: string;
  email?: string;
  channel?: 'email' | 'sms';
  destinationMasked?: string;
  codeHash: string;
  salt: string;
  expiresAtMs: number;
  usedAtMs?: number;
  invalidatedAtMs?: number;
  verifiedAtMs?: number;
  verifiedProofHash?: string;
  proofConsumedAtMs?: number;
  attemptsCount: number;
  maxAttempts: number;
  resendAvailableAtMs: number;
  requestIp: string;
  createdAtMs: number;
}

interface SeedModule {
  CONFIG_PLATEFORME_DEFAUT: Record<string, unknown>;
  creerEspaceInitial: () => any;
  migrerInstantaneEspace: (brut: any) => { snapshot: any; migratedFrom: number | null };
  creerEntrepriseDepuisModele: (params: any) => any;
  ajouterEcritureScellee: (entries: any[], entry: any) => any[];
  ajouterJournalAuditScelle: (logs: any[], entry: any) => any[];
  calculerSyntheseTaxes: (params: any) => any;
  comptabiliserAmortissement: (params: any) => any;
  comptabiliserCessionImmobilisation: (params: any) => any;
  comptabiliserCyclePaie: (params: any) => any;
  comptabiliserDocumentVente: (params: any) => any;
  comptabiliserEncaissementClient: (params: any) => any;
  comptabiliserVirementBancaire: (params: any) => any;
  comptabiliserProvisionNoteFrais: (params: any) => any;
  comptabiliserRemboursementNoteFrais: (params: any) => any;
  comptabiliserVentilationBancaire: (params: any) => any;
  construireEcritureValidee: (params: any) => any;
  creerEcritureExtourne: (params: any) => any;
  trouverCompte: (accounts: any[], codes: string[]) => any;
  identifiantSuivantMoteur: (prefix: string) => string;
  hacherMotDePasseLocal: (email: string, password: string) => string;
  normaliserTelephoneE164: (
    numeroBrut: string,
    regionParDefaut?: string
  ) => { ok: true; e164: string; country: string } | { ok: false; error: string };
  masquerTelephoneE164: (e164: string) => string;
  validerNomUtilisateur: (
    brut: string
  ) => { ok: true; username: string } | { ok: false; error: string };
  ajouterJoursIso: (isoDate: string, jours: number) => string;
  ajouterMoisIso: (isoDate: string, mois: number) => string;
  calculerDevisSouscription: (params: any) => any;
  construirePlansAbonnementParDefaut: (nowIso?: string) => any[];
  creerAbonnementInitial: (params: any) => { subscription: any; historyEntry: any };
  doitEnvoyerEmailJourJ: (
    sub: any,
    nowIso?: string
  ) => { shouldSend: boolean; dueDateIso: string | null; dueDateKey: string | null };
  estAbonnementVerrouille: (sub: any, nowIso?: string) => boolean;
  evaluerEssaiDejaUtiliseLocal: (params: any) => {
    eligible: boolean;
    alreadyUsed: boolean;
    reason: string;
    scope: 'company' | 'account' | 'plan' | null;
    usedAt: string | null;
    message: string | null;
  };
  evaluerExpirationAbonnement: (params: any) => { changed: boolean; subscription: any; historyEntry?: any };
  normaliserEmailCanonique: (email?: string | null) => string;
  normaliserNifComparaison: (nif?: string | null) => string;
  obtenirAlertePreExpiration: (sub: any, nowIso?: string) => any;
  obtenirCataloguePlans: (plans?: any[]) => any[];
  resoudreChoixDepuisLegacy: (params: any) => {
    planCode: string;
    modality: 'gratuit' | 'essai' | 'achat';
    billingCycle: 'aucun' | 'mensuel' | 'annuel';
  };
  trouverPlanParCode: (plans: any[] | undefined, code?: string) => any;
  verifierAccesFonctionnalite: (company: any, plans: any[] | undefined, featureKey: string) => any;
  verifierLimiteUtilisateurs: (company: any, plans: any[] | undefined) => any;
  obtenirPasserellePaiementServeur: () => {
    code: string;
    estConfiguree: boolean;
    initierPaiement: (req: any) => any;
    verifierSignatureWebhook: (rawBody: string, sig: string) => boolean;
  };
  construireContexteAssistantEntreprise: (params: {
    comp: any;
    member: any;
    question: string;
    history?: { role: 'user' | 'assistant'; text: string }[];
    referenceDateIso?: string;
  }) => {
    portee: string;
    companyId: string;
    companyName: string;
    memberRole: string;
    dateReference: string;
    systemInstruction: string;
    diagnostics: Record<string, unknown>;
  };
  estDeviseValideIso: (code?: string) => boolean;
  normaliserCodeDevise: (code?: string, repli?: string) => string;
  obtenirDecimalesDevise: (code?: string) => number;
  DEVISES_PAR_DEFAUT_PAR_PAYS: Record<string, string>;
  FUSEAUX_PAR_DEFAUT_PAR_PAYS: Record<string, string>;
  listerPacksPays: () => any[];
  obtenirPackPays: (code?: string) => any;
  resoudrePackPaysPourPays: (countryCodeOrName?: string) => any;
  estIpPubliqueRoutable: (ip: string) => boolean;
  validerUrlIntegrationExterne: (urlBrute: string) => { ok: true; url: URL } | { ok: false; error: string };
  analyserEtValiderLignesImportMassePaie: (
    type: 'employes' | 'prestataires' | 'notes_frais',
    rawRows: Record<string, unknown>[],
    ctx: any
  ) => any[];
  revaliderLignesImportMassePaie: (
    type: 'employes' | 'prestataires' | 'notes_frais',
    donneesLignes: any[],
    ctx: any
  ) => any[];
  convertirCentimesVersBase: (montantCentimes: number, taux: number) => number;
  dateDuJourDansFuseau: (timezone?: string) => string;
  versCentimes: (montant: number, currency?: string) => number;
  pourcentageDeCentimes: (montantCentimes: number, tauxPourcent: number) => number;
}

let viteInstance: ViteDevServer | null = null;
let seedCache: SeedModule | null = null;

async function obtenirSeedModule(): Promise<SeedModule> {
  if (seedCache) return seedCache;
  if (viteInstance) {
    seedCache = (await viteInstance.ssrLoadModule('/src/services/seedServeur.ts')) as SeedModule;
    return seedCache;
  }
  const distSeedPath = path.resolve(__dirname, 'dist-server', 'seed.mjs');
  if (fs.existsSync(distSeedPath)) {
    seedCache = (await import(distSeedPath)) as SeedModule;
    return seedCache;
  }
  throw new Error('Module seedServeur introuvable.');
}

function assurerDossierDonnees(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function lireCookies(req: Request): Record<string, string> {
  const brut = req.headers.cookie || '';
  const resultat: Record<string, string> = {};
  for (const part of brut.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      resultat[k] = decodeURIComponent(v);
    }
  }
  return resultat;
}

function chargerSessions(): Record<string, SessionServeur> {
  assurerDossierDonnees();
  if (!fs.existsSync(SESSIONS_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf-8')) as Record<string, SessionServeur>;
  } catch {
    return {};
  }
}

function sauvegarderSessions(sessions: Record<string, SessionServeur>): void {
  assurerDossierDonnees();
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(sessions, null, 2), 'utf-8');
}

const REGEX_CLE_NOTIFICATION = /^[a-z0-9:_-]{2,120}$/;
const MAX_CLES_NOTIF_REQUETE = 50;
const MAX_CLES_NOTIF_UTILISATEUR = 200;

function normaliserClesNotificationsExpress(brut: unknown): string[] {
  if (!Array.isArray(brut)) return [];
  const res: string[] = [];
  const vues = new Set<string>();
  for (const item of brut) {
    if (typeof item !== 'string') continue;
    const cle = item.trim().toLowerCase();
    if (!REGEX_CLE_NOTIFICATION.test(cle) || vues.has(cle)) continue;
    vues.add(cle);
    res.push(cle);
    if (res.length >= MAX_CLES_NOTIF_REQUETE) break;
  }
  return res;
}

function chargerRegistreNotificationsLues(): Record<string, string[]> {
  assurerDossierDonnees();
  if (!fs.existsSync(READ_NOTIFICATIONS_FILE)) return Object.create(null);
  try {
    const data = JSON.parse(fs.readFileSync(READ_NOTIFICATIONS_FILE, 'utf-8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return Object.create(null);
    const propre: Record<string, string[]> = Object.create(null);
    for (const [uid, val] of Object.entries(data)) {
      if (Array.isArray(val)) {
        propre[uid] = val
          .filter((k): k is string => typeof k === 'string' && REGEX_CLE_NOTIFICATION.test(k))
          .slice(0, MAX_CLES_NOTIF_UTILISATEUR);
      }
    }
    return propre;
  } catch {
    return Object.create(null);
  }
}

function chargerClesNotificationsLuesExpress(userId?: string | null): string[] {
  if (!userId) return [];
  const reg = chargerRegistreNotificationsLues();
  return Object.prototype.hasOwnProperty.call(reg, userId) ? reg[userId] : [];
}

function sauvegarderRegistreNotificationsLues(reg: Record<string, string[]>): void {
  assurerDossierDonnees();
  fs.writeFileSync(READ_NOTIFICATIONS_FILE, JSON.stringify(reg, null, 2), 'utf-8');
}

function calculerAlertesPaiementsExpress(
  ws: any,
  session: SessionServeur | null,
  companyId?: string | null,
  roleCourant?: string | null
) {
  const alertes = {
    companyPendingCount: 0,
    companyVerificationCount: 0,
    platformPendingCount: 0,
    platformVerificationCount: 0,
  };
  if (!session) return alertes;

  const peutGererAbo =
    roleCourant === 'Propriétaire' || roleCourant === 'Administrateur';
  if (companyId && peutGererAbo && ws?.companies?.[companyId]) {
    const paiements: any[] = Array.isArray(ws.companies[companyId].payments)
      ? ws.companies[companyId].payments
      : [];
    for (const p of paiements) {
      if (p?.status === 'EN_ATTENTE') alertes.companyPendingCount += 1;
      else if (p?.status === 'EN_VERIFICATION') alertes.companyVerificationCount += 1;
    }
  }

  if (session.isSuperuser) {
    for (const comp of Object.values<any>(ws?.companies || {})) {
      const paiements: any[] = Array.isArray(comp?.payments) ? comp.payments : [];
      for (const p of paiements) {
        if (p?.status === 'EN_ATTENTE') alertes.platformPendingCount += 1;
        else if (p?.status === 'EN_VERIFICATION') alertes.platformVerificationCount += 1;
      }
    }
  }

  return alertes;
}

interface JetonVerifEmailExpress {
  tokenHash: string;
  userId: string;
  email: string;
  expiresAt: number;
  resendAvailableAt: number;
  usedAt: number | null;
  invalidatedAt: number | null;
  createdAt: number;
}

const REGEX_TOKEN_VERIF_EMAIL = /^[A-Za-z0-9_-]{24,180}$/;

function hasherTokenEmailExpress(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf-8').digest('hex');
}

function chargerJetonsVerifEmail(): JetonVerifEmailExpress[] {
  assurerDossierDonnees();
  if (!fs.existsSync(EMAIL_VERIF_TOKENS_FILE)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(EMAIL_VERIF_TOKENS_FILE, 'utf-8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function sauvegarderJetonsVerifEmail(liste: JetonVerifEmailExpress[]): void {
  assurerDossierDonnees();
  fs.writeFileSync(EMAIL_VERIF_TOKENS_FILE, JSON.stringify(liste.slice(-500), null, 2), 'utf-8');
}

function emettreJetonVerifEmailExpress(userId: string, email: string, forcer = false): {
  cooldownActive: boolean;
  retryAfterSeconds?: number;
  resendCooldownSeconds: number;
  expiresInSeconds: number;
  devVerificationUrl?: string;
} {
  const maintenant = Date.now();
  const emailNorm = email.trim().toLowerCase();
  const liste = chargerJetonsVerifEmail();
  const cooldownSec = Math.round(EMAIL_VERIFICATION_COOLDOWN_MS / 1000);
  const ttlSec = Math.round(EMAIL_VERIFICATION_TTL_MS / 1000);

  if (!forcer) {
    const actif = [...liste]
      .reverse()
      .find((t) => t.userId === userId && !t.usedAt && !t.invalidatedAt);
    if (actif && actif.resendAvailableAt > maintenant) {
      return {
        cooldownActive: true,
        retryAfterSeconds: Math.max(1, Math.ceil((actif.resendAvailableAt - maintenant) / 1000)),
        resendCooldownSeconds: cooldownSec,
        expiresInSeconds: ttlSec,
      };
    }
  }

  for (const t of liste) {
    if (t.userId === userId && !t.usedAt && !t.invalidatedAt) {
      t.invalidatedAt = maintenant;
    }
  }
  const brut = crypto.randomBytes(32).toString('base64url');
  liste.push({
    tokenHash: hasherTokenEmailExpress(brut),
    userId,
    email: emailNorm,
    expiresAt: maintenant + EMAIL_VERIFICATION_TTL_MS,
    resendAvailableAt: maintenant + EMAIL_VERIFICATION_COOLDOWN_MS,
    usedAt: null,
    invalidatedAt: null,
    createdAt: maintenant,
  });
  sauvegarderJetonsVerifEmail(liste);

  const lien = `${PUBLIC_APP_URL_EXPRESS}/#/verifier-email?token=${encodeURIComponent(brut)}`;
  const devMode = process.env.NODE_ENV !== 'production';
  if (devMode) {
    console.log(`[EmailVerification][DEV] Lien pour ${emailNorm} : ${lien}`);
  }
  return {
    cooldownActive: false,
    resendCooldownSeconds: cooldownSec,
    expiresInSeconds: ttlSec,
    ...(devMode ? { devVerificationUrl: lien } : {}),
  };
}

function extraireSession(req: Request): SessionServeur | null {
  const auth = req.headers.authorization || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const cookies = lireCookies(req);
  const sid = bearer || cookies[COOKIE_NAME] || '';
  if (!sid) return null;
  const sessions = chargerSessions();
  return sessions[sid] || null;
}

function ecrireCookieSession(req: Request, res: Response, sid: string | null): void {
  const proto = String(req.headers['x-forwarded-proto'] || '');
  const estHttps = req.secure || proto.includes('https');
  const options = {
    httpOnly: true,
    path: '/',
    sameSite: (estHttps ? 'none' : 'lax') as 'none' | 'lax',
    secure: estHttps,
    maxAge: sid ? 14 * 24 * 60 * 60 * 1000 : 0,
  };
  if (sid) {
    res.cookie(COOKIE_NAME, sid, options);
  } else {
    res.clearCookie(COOKIE_NAME, { ...options, maxAge: undefined });
  }
}

function creerSession(
  req: Request,
  res: Response,
  donnees: Omit<SessionServeur, 'id' | 'createdAt'>
): SessionServeur {
  const sessions = chargerSessions();
  const id = crypto.randomBytes(24).toString('hex');
  const nowIso = new Date().toISOString();
  const session: SessionServeur = {
    id,
    ...donnees,
    ipAddress:
      String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
      String(req.socket?.remoteAddress || ''),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 255),
    lastSeenAt: nowIso,
    createdAt: nowIso,
  };
  sessions[id] = session;
  sauvegarderSessions(sessions);
  ecrireCookieSession(req, res, id);
  return session;
}

function supprimerSession(req: Request, res: Response): void {
  const auth = req.headers.authorization || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const cookies = lireCookies(req);
  const sid = bearer || cookies[COOKIE_NAME] || '';
  if (sid) {
    const sessions = chargerSessions();
    if (sessions[sid]) {
      delete sessions[sid];
      sauvegarderSessions(sessions);
    }
  }
  ecrireCookieSession(req, res, null);
}

function revoquerSessionsUtilisateur(userId: string, exceptSessionId?: string): number {
  const sessions = chargerSessions();
  let count = 0;
  for (const [sid, s] of Object.entries(sessions)) {
    if (s.userId === userId && (!exceptSessionId || sid !== exceptSessionId)) {
      delete sessions[sid];
      count += 1;
    }
  }
  if (count > 0) {
    sauvegarderSessions(sessions);
  }
  return count;
}

function hacherEmpreinteEssai(
  type: 'user' | 'email' | 'phone' | 'google' | 'nif' | 'company',
  valeur: string
): string {
  return crypto
    .createHash('sha256')
    .update(`clairlivre-trial-lock-v1:${type}:${valeur.trim().toLowerCase()}`)
    .digest('hex');
}

function collecterEmpreintesEssai(
  seed: SeedModule,
  params: {
    companyId?: string | null;
    userId?: string | null;
    email?: string | null;
    phoneE164?: string | null;
    googleSub?: string | null;
    nif?: string | null;
  }
): Array<{ hash: string; type: 'user' | 'email' | 'phone' | 'google' | 'nif' | 'company' }> {
  const out: Array<{ hash: string; type: 'user' | 'email' | 'phone' | 'google' | 'nif' | 'company' }> = [];
  const cid = String(params.companyId || '').trim();
  if (cid) out.push({ type: 'company', hash: hacherEmpreinteEssai('company', cid) });
  const uid = String(params.userId || '').trim();
  if (uid && uid !== 'system') out.push({ type: 'user', hash: hacherEmpreinteEssai('user', uid) });
  const emailCanon = seed.normaliserEmailCanonique(params.email);
  if (emailCanon && emailCanon.includes('@')) {
    out.push({ type: 'email', hash: hacherEmpreinteEssai('email', emailCanon) });
  }
  const phone = String(params.phoneE164 || '').trim();
  if (phone && phone.length >= 6) {
    out.push({ type: 'phone', hash: hacherEmpreinteEssai('phone', phone) });
  }
  const gsub = String(params.googleSub || '').trim();
  if (gsub) out.push({ type: 'google', hash: hacherEmpreinteEssai('google', gsub) });
  const nifNorm = seed.normaliserNifComparaison(params.nif);
  if (nifNorm) out.push({ type: 'nif', hash: hacherEmpreinteEssai('nif', nifNorm) });
  return out;
}

function obtenirProprietaireEntreprise(comp: any): any | undefined {
  const users = Array.isArray(comp?.users) ? comp.users : [];
  return users.find((u: any) => u?.role === 'Propriétaire') || users[0];
}

function enregistrerEssaiDansRegistre(
  ws: any,
  seed: SeedModule,
  params: {
    companyId?: string | null;
    userId?: string | null;
    email?: string | null;
    phoneE164?: string | null;
    googleSub?: string | null;
    nif?: string | null;
    planCode?: string;
    usedAt?: string;
  }
): boolean {
  if (!ws.trialLedger || typeof ws.trialLedger !== 'object' || Array.isArray(ws.trialLedger)) {
    ws.trialLedger = {};
  }
  let modifie = false;
  const horodatage = params.usedAt || new Date().toISOString();
  const empreintes = collecterEmpreintesEssai(seed, params);
  for (const emp of empreintes) {
    const exist = ws.trialLedger[emp.hash];
    if (!exist) {
      ws.trialLedger[emp.hash] = {
        type: emp.type,
        firstTrialAt: horodatage,
        companyId: String(params.companyId || ''),
        planCode: String(params.planCode || 'pro'),
      };
      modifie = true;
    } else if (horodatage < String(exist.firstTrialAt || horodatage)) {
      exist.firstTrialAt = horodatage;
      modifie = true;
    }
  }
  return modifie;
}

function verifierEligibiliteEssaiServeur(
  ws: any,
  seed: SeedModule,
  params: {
    comp?: any;
    plan?: any;
    userId?: string | null;
    email?: string | null;
    phoneE164?: string | null;
    googleSub?: string | null;
    nif?: string | null;
  }
): {
  eligible: boolean;
  alreadyUsed: boolean;
  reason: string;
  scope: 'company' | 'account' | 'plan' | null;
  usedAt: string | null;
  message: string | null;
} {
  if (params.plan && !params.plan.isFree && !params.plan.trialEligible) {
    return {
      eligible: false,
      alreadyUsed: false,
      reason: 'plan_ineligible',
      scope: 'plan',
      usedAt: null,
      message: `Le forfait « ${params.plan.name} » ne propose pas de période d'essai gratuit.`,
    };
  }

  if (params.comp) {
    const evalComp = seed.evaluerEssaiDejaUtiliseLocal({
      subscription: params.comp.subscription,
      history: params.comp.subscriptionHistory,
      payments: params.comp.payments,
    });
    if (!evalComp.eligible) {
      return evalComp;
    }
  }

  const ownerComp = params.comp ? obtenirProprietaireEntreprise(params.comp) : undefined;
  const emailEff = params.email || ownerComp?.email || null;
  const userIdEff = params.userId || ownerComp?.id || null;
  const phoneEff = params.phoneE164 || ownerComp?.phoneE164 || null;
  const googleEff = params.googleSub || ownerComp?.googleSub || null;
  const nifEff = params.nif || params.comp?.settings?.nif || null;
  const compIdEff = params.comp?.settings?.id || null;

  const ledger = ws?.trialLedger && typeof ws.trialLedger === 'object' ? ws.trialLedger : {};
  const empreintes = collecterEmpreintesEssai(seed, {
    companyId: compIdEff,
    userId: userIdEff,
    email: emailEff,
    phoneE164: phoneEff,
    googleSub: googleEff,
    nif: nifEff,
  });

  for (const emp of empreintes) {
    const entree = ledger[emp.hash];
    if (!entree) continue;
    if (emp.type === 'company') {
      return {
        eligible: false,
        alreadyUsed: true,
        reason: 'company_used',
        scope: 'company',
        usedAt: entree.firstTrialAt || null,
        message: "Cette entreprise a déjà consommé son essai gratuit unique. Choisissez un forfait payant ou le forfait Gratuit limité.",
      };
    }
    if (emp.type === 'nif') {
      return {
        eligible: false,
        alreadyUsed: true,
        reason: 'tax_id_used',
        scope: 'account',
        usedAt: entree.firstTrialAt || null,
        message: "Cet identifiant fiscal (NIF) a déjà bénéficié d'un essai gratuit. Souscrivez directement à un forfait payant.",
      };
    }
    return {
      eligible: false,
      alreadyUsed: true,
      reason: 'owner_account_used',
      scope: 'account',
      usedAt: entree.firstTrialAt || null,
      message: "Votre compte a déjà utilisé sa période d'essai gratuit unique. Il est impossible de relancer un nouvel essai gratuit.",
    };
  }

  // Vérification transversale défensive sur tous les dossiers existants
  const emailCanon = seed.normaliserEmailCanonique(emailEff);
  const nifNorm = seed.normaliserNifComparaison(nifEff);
  for (const autre of Object.values(ws?.companies || {}) as any[]) {
    if (!autre?.settings?.id || autre.settings.id === compIdEff) continue;
    const evalAutre = seed.evaluerEssaiDejaUtiliseLocal({
      subscription: autre.subscription,
      history: autre.subscriptionHistory,
      payments: autre.payments,
    });
    if (!evalAutre.alreadyUsed || evalAutre.reason === 'paid_subscription') continue;
    const prop = obtenirProprietaireEntreprise(autre);
    const propEmail = seed.normaliserEmailCanonique(prop?.email);
    const propNif = seed.normaliserNifComparaison(autre?.settings?.nif);
    const memeCompte =
      (userIdEff && prop?.id && String(prop.id) === String(userIdEff)) ||
      (emailCanon && propEmail && propEmail === emailCanon) ||
      (phoneEff && prop?.phoneE164 && String(prop.phoneE164) === String(phoneEff)) ||
      (googleEff && prop?.googleSub && String(prop.googleSub) === String(googleEff));
    if (memeCompte) {
      return {
        eligible: false,
        alreadyUsed: true,
        reason: 'owner_account_used',
        scope: 'account',
        usedAt: evalAutre.usedAt,
        message: "Votre compte a déjà utilisé sa période d'essai gratuit unique sur un autre dossier. Souscrivez à un forfait payant pour continuer.",
      };
    }
    if (nifNorm && propNif && propNif === nifNorm) {
      return {
        eligible: false,
        alreadyUsed: true,
        reason: 'tax_id_used',
        scope: 'account',
        usedAt: evalAutre.usedAt,
        message: "Une entreprise portant cet identifiant fiscal (NIF) a déjà bénéficié d'un essai gratuit.",
      };
    }
  }

  return {
    eligible: true,
    alreadyUsed: false,
    reason: 'eligible',
    scope: null,
    usedAt: null,
    message: null,
  };
}

function synchroniserExpirationsEspace(ws: any, seed: SeedModule, nowIso?: string): boolean {
  let modifie = false;
  if (!Array.isArray(ws.plans) || ws.plans.length === 0) {
    ws.plans = seed.construirePlansAbonnementParDefaut(nowIso);
    modifie = true;
  }
  if (!ws.trialLedger || typeof ws.trialLedger !== 'object' || Array.isArray(ws.trialLedger)) {
    ws.trialLedger = {};
    modifie = true;
  }
  const horodatage = nowIso || new Date().toISOString();
  for (const comp of Object.values(ws.companies || {}) as any[]) {
    if (!comp.subscription) continue;
    const evalRes = seed.evaluerExpirationAbonnement({
      subscription: comp.subscription,
      nowIso: horodatage,
    });
    if (evalRes.changed) {
      comp.subscription = evalRes.subscription;
      if (evalRes.historyEntry) {
        comp.subscriptionHistory = [evalRes.historyEntry, ...(comp.subscriptionHistory || [])];
      }
      comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs || [], {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: horodatage,
        userId: 'system',
        userName: 'Système ClairLivre',
        userRole: 'Propriétaire',
        action: 'modification',
        entityType: 'Abonnement',
        entityId: comp.subscription.id,
        entityLabel: comp.subscription.planNameSnapshot,
        afterSummary: 'Abonnement passé au statut Expiré (données conservées)',
      });
      modifie = true;
    }
    const evalEssai = seed.evaluerEssaiDejaUtiliseLocal({
      subscription: comp.subscription,
      history: comp.subscriptionHistory,
      payments: comp.payments,
    });
    if (evalEssai.alreadyUsed && evalEssai.reason !== 'paid_subscription') {
      if (!comp.subscription.hasUsedTrial) {
        comp.subscription.hasUsedTrial = true;
        modifie = true;
      }
      if (!comp.subscription.trialUsedAt) {
        comp.subscription.trialUsedAt =
          comp.subscription.trialStartAt || evalEssai.usedAt || horodatage;
        modifie = true;
      }
      const owner = obtenirProprietaireEntreprise(comp);
      const regMod = enregistrerEssaiDansRegistre(ws, seed, {
        companyId: comp.settings?.id,
        userId: owner?.id,
        email: owner?.email,
        phoneE164: owner?.phoneE164,
        googleSub: owner?.googleSub,
        nif: comp.settings?.nif,
        planCode: comp.subscription.planCode,
        usedAt: comp.subscription.trialUsedAt,
      });
      if (regMod) modifie = true;
    }
  }
  return modifie;
}

function assurerSuperutilisateurPlateforme(ws: any): boolean {
  let modifie = false;
  if (!Array.isArray(ws.platformSuperusers)) {
    ws.platformSuperusers = [];
    modifie = true;
  }
  const envEmail = String(process.env.CLAIRLIVRE_SUPERUSER_EMAIL || '').trim().toLowerCase();
  if (envEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(envEmail)) {
    const existe = ws.platformSuperusers.some(
      (u: any) => String(u.email || '').trim().toLowerCase() === envEmail
    );
    if (!existe) {
      ws.platformSuperusers.push({
        id: 'su_env_admin',
        name: 'Superutilisateur Plateforme',
        email: envEmail,
        username: envEmail.split('@')[0] || 'superadmin',
        role: 'Superutilisateur plateforme',
        isSuperuser: true,
        isStaff: true,
        isActive: true,
        authProvider: 'google',
        createdAt: new Date().toISOString(),
      });
      modifie = true;
    }
  }
  if (!IS_PRODUCTION && ws.platformSuperusers.length === 0) {
    ws.platformSuperusers.push({
      id: 'su_plateforme',
      name: 'Superutilisateur Plateforme',
      email: 'superadmin@clairlivre.ht',
      username: 'superadmin',
      role: 'Superutilisateur plateforme',
      isSuperuser: true,
      isStaff: true,
      isActive: true,
      authProvider: 'google',
      createdAt: new Date().toISOString(),
    });
    modifie = true;
  }
  return modifie;
}

async function chargerEspaceServeur(): Promise<any> {
  assurerDossierDonnees();
  const seed = await obtenirSeedModule();
  if (!fs.existsSync(WORKSPACE_FILE)) {
    const init = seed.creerEspaceInitial();
    synchroniserExpirationsEspace(init, seed);
    assurerSuperutilisateurPlateforme(init);
    fs.writeFileSync(WORKSPACE_FILE, JSON.stringify(init), 'utf-8');
    return init;
  }
  try {
    const brut = JSON.parse(fs.readFileSync(WORKSPACE_FILE, 'utf-8'));
    if (!brut || !brut.companies || !brut.activeCompanyId || !brut.companies[brut.activeCompanyId]) {
      const init = seed.creerEspaceInitial();
      synchroniserExpirationsEspace(init, seed);
      assurerSuperutilisateurPlateforme(init);
      fs.writeFileSync(WORKSPACE_FILE, JSON.stringify(init), 'utf-8');
      return init;
    }
    const { snapshot, migratedFrom } = seed.migrerInstantaneEspace(brut);
    const expireMaj = synchroniserExpirationsEspace(snapshot, seed);
    const suMaj = assurerSuperutilisateurPlateforme(snapshot);
    if (migratedFrom !== null || expireMaj || suMaj) {
      fs.writeFileSync(WORKSPACE_FILE, JSON.stringify(snapshot), 'utf-8');
    }
    return snapshot;
  } catch {
    const init = seed.creerEspaceInitial();
    synchroniserExpirationsEspace(init, seed);
    assurerSuperutilisateurPlateforme(init);
    fs.writeFileSync(WORKSPACE_FILE, JSON.stringify(init), 'utf-8');
    return init;
  }
}

function sauvegarderEspaceServeur(workspace: any): number {
  assurerDossierDonnees();
  const json = JSON.stringify(workspace);
  fs.writeFileSync(WORKSPACE_FILE, json, 'utf-8');
  return Buffer.byteLength(json, 'utf-8');
}

function chargerIdempotency(): Record<string, { createdAtMs: number; status: number; body: any }> {
  assurerDossierDonnees();
  if (!fs.existsSync(IDEMPOTENCY_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(IDEMPOTENCY_FILE, 'utf-8'));
  } catch {
    return {};
  }
}

function lireIdempotency(cle: string): { status: number; body: any } | null {
  if (!cle) return null;
  const store = chargerIdempotency();
  const hit = store[cle];
  if (!hit) return null;
  if (Date.now() - hit.createdAtMs > 24 * 60 * 60 * 1000) return null;
  return { status: hit.status, body: hit.body };
}

function enregistrerIdempotency(cle: string, status: number, body: any): void {
  if (!cle) return;
  const store = chargerIdempotency();
  const now = Date.now();
  const clean: Record<string, { createdAtMs: number; status: number; body: any }> = {};
  for (const [k, v] of Object.entries(store)) {
    if (now - v.createdAtMs < 24 * 60 * 60 * 1000) clean[k] = v;
  }
  clean[cle] = { createdAtMs: now, status, body };
  assurerDossierDonnees();
  fs.writeFileSync(IDEMPOTENCY_FILE, JSON.stringify(clean), 'utf-8');
}

function extraireIpCliente(req: Request): string {
  const xff = String(req.headers['x-forwarded-for'] || '').trim();
  if (xff) return xff.split(',')[0].trim().slice(0, 64);
  return String(req.socket?.remoteAddress || '0.0.0.0').slice(0, 64);
}

let secretOtpCache: string | null = null;
function obtenirSecretOtp(): string {
  if (secretOtpCache) return secretOtpCache;
  const envSecret = (process.env.OTP_HMAC_SECRET || '').trim();
  if (envSecret) {
    secretOtpCache = envSecret;
    return envSecret;
  }
  assurerDossierDonnees();
  if (fs.existsSync(OTP_SECRET_FILE)) {
    const contenu = fs.readFileSync(OTP_SECRET_FILE, 'utf-8').trim();
    if (contenu) {
      secretOtpCache = contenu;
      return contenu;
    }
  }
  const genere = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(OTP_SECRET_FILE, genere, { encoding: 'utf-8', mode: 0o600 });
  secretOtpCache = genere;
  return genere;
}

function hacherCodeOtp(challengeId: string, salt: string, code: string): string {
  return crypto
    .createHmac('sha256', obtenirSecretOtp())
    .update(`otp:v1:${challengeId}:${salt}:${code}`)
    .digest('hex');
}

function verifierCodeOtpConstant(
  challengeId: string,
  salt: string,
  code: string,
  expectedHash: string
): boolean {
  const calcule = hacherCodeOtp(challengeId, salt, code);
  const a = Buffer.from(calcule, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const MOTS_DE_PASSE_FAIBLES = new Set([
  '123456',
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password1',
  'password123',
  'motdepasse',
  'azerty',
  'azerty12',
  'azerty123',
  'qwerty',
  'qwerty12',
  'qwerty123',
  'clairlivre',
  'clairlivre123',
  'admin123',
  'admin1234',
  'welcome1',
  '00000000',
  '11111111',
]);

function hacherMotDePasseScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

function verifierMotDePasseCompte(
  email: string,
  password: string,
  storedHash: string | undefined,
  seed: SeedModule
): boolean {
  if (!storedHash || !password) return false;
  if (storedHash.startsWith('scrypt:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    try {
      const derived = crypto.scryptSync(password, salt, 64);
      const expected = Buffer.from(expectedHex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }
  const legacyHash = seed.hacherMotDePasseLocal(email, password);
  const a = Buffer.from(legacyHash, 'utf-8');
  const b = Buffer.from(storedHash, 'utf-8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function validerRobustesseMotDePasseServeur(
  password: string,
  contexte: { email?: string; username?: string; fullName?: string } = {}
): { ok: true } | { ok: false; error: string } {
  if (!password || password.length < 8) {
    return { ok: false, error: 'Le mot de passe doit contenir au moins 8 caractères.' };
  }
  if (password.length > 128) {
    return { ok: false, error: 'Le mot de passe ne doit pas dépasser 128 caractères.' };
  }
  if (/^\d+$/.test(password)) {
    return { ok: false, error: 'Le mot de passe ne peut pas être composé uniquement de chiffres.' };
  }
  const lower = password.toLowerCase();
  if (MOTS_DE_PASSE_FAIBLES.has(lower)) {
    return {
      ok: false,
      error: 'Ce mot de passe est trop courant. Choisissez une combinaison plus sûre.',
    };
  }
  const emailLocal = String(contexte.email || '').trim().toLowerCase().split('@')[0] || '';
  const username = String(contexte.username || '').trim().toLowerCase();
  const fullNameTokens = String(contexte.fullName || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 3);
  for (const token of [emailLocal, username, ...fullNameTokens]) {
    if (token.length >= 3 && lower.includes(token)) {
      return {
        ok: false,
        error: 'Le mot de passe ne doit pas contenir votre identifiant, nom ou adresse courriel.',
      };
    }
  }
  return { ok: true };
}

function masquerEmailServeur(email: string): string {
  const texte = String(email || '').trim();
  const idx = texte.indexOf('@');
  if (idx <= 0) return '•••';
  const local = texte.slice(0, idx);
  const domaine = texte.slice(idx + 1);
  const localMasque = local.length <= 2 ? `${local.slice(0, 1)}•••` : `${local.slice(0, 1)}•••${local.slice(-1)}`;
  return `${localMasque}@${domaine}`;
}

function chargerDefisOtp(): Record<string, DefiOtpServeur> {
  assurerDossierDonnees();
  if (!fs.existsSync(OTP_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(OTP_FILE, 'utf-8')) as Record<string, DefiOtpServeur>;
  } catch {
    return {};
  }
}

function sauvegarderDefisOtp(defis: Record<string, DefiOtpServeur>): void {
  assurerDossierDonnees();
  const maintenant = Date.now();
  const nettoye: Record<string, DefiOtpServeur> = {};
  for (const [k, v] of Object.entries(defis)) {
    if (maintenant - v.createdAtMs < 24 * 60 * 60 * 1000) {
      nettoye[k] = v;
    }
  }
  fs.writeFileSync(OTP_FILE, JSON.stringify(nettoye, null, 2), 'utf-8');
}

function chargerLimitesAuth(): Record<string, number[]> {
  assurerDossierDonnees();
  if (!fs.existsSync(RATELIMIT_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(RATELIMIT_FILE, 'utf-8')) as Record<string, number[]>;
  } catch {
    return {};
  }
}

function sauvegarderLimitesAuth(limites: Record<string, number[]>): void {
  assurerDossierDonnees();
  fs.writeFileSync(RATELIMIT_FILE, JSON.stringify(limites), 'utf-8');
}

function cleLimite(scope: string, rawKey: string): string {
  return crypto
    .createHmac('sha256', obtenirSecretOtp())
    .update(`limit:${scope}:${rawKey}`)
    .digest('hex');
}

function verifierLimiteDebit(
  scope: string,
  rawKey: string,
  limite: number,
  fenetreMs = 15 * 60 * 1000
): { ok: true } | { ok: false; retryAfterSeconds: number } {
  const maintenant = Date.now();
  const seuil = maintenant - fenetreMs;
  const limites = chargerLimitesAuth();
  const cle = cleLimite(scope, rawKey);
  const recents = (limites[cle] || []).filter((ts) => ts >= seuil);
  if (recents.length >= limite) {
    const plusAncien = Math.min(...recents);
    const retryAfterSeconds = Math.max(1, Math.ceil((plusAncien + fenetreMs - maintenant) / 1000));
    return { ok: false, retryAfterSeconds };
  }
  return { ok: true };
}

function enregistrerEvenementLimite(scope: string, rawKey: string, fenetreMs = 15 * 60 * 1000): void {
  const maintenant = Date.now();
  const seuil = maintenant - fenetreMs;
  const limites = chargerLimitesAuth();
  const cle = cleLimite(scope, rawKey);
  const recents = (limites[cle] || []).filter((ts) => ts >= seuil);
  recents.push(maintenant);
  limites[cle] = recents;
  sauvegarderLimitesAuth(limites);
}

class ErreurConfigSms extends Error {}
class ErreurEnvoiSms extends Error {}

type LangueServeur = 'fr' | 'en' | 'ht' | 'es';

function normaliserLangueServeur(raw?: unknown): LangueServeur {
  const txt = String(raw || '').trim().toLowerCase().slice(0, 2);
  if (txt === 'en' || txt === 'ht' || txt === 'es' || txt === 'fr') return txt;
  return 'fr';
}

function resoudreLangueServeur(req?: Request, user?: any, comp?: any): LangueServeur {
  const corps = (req?.body || {}) as Record<string, unknown>;
  if (corps.language) return normaliserLangueServeur(corps.language);
  if (corps.preferredLanguage) return normaliserLangueServeur(corps.preferredLanguage);
  if (user?.preferredLanguage) return normaliserLangueServeur(user.preferredLanguage);
  if (comp?.settings?.language) return normaliserLangueServeur(comp.settings.language);
  const acceptLang = String(req?.headers?.['accept-language'] || '').trim().toLowerCase();
  const base = acceptLang.split(',')[0]?.split('-')[0]?.trim();
  if (base === 'en' || base === 'ht' || base === 'es' || base === 'fr') return base;
  return 'fr';
}

function extrairePaysDepuisE164Serveur(phoneE164: string, seed?: SeedModule): string | undefined {
  if (!phoneE164 || !seed) return undefined;
  const res = seed.normaliserTelephoneE164(phoneE164);
  return res.ok ? res.country : undefined;
}

function resoudreContexteGeoRequete(req: Request, seed: SeedModule) {
  const headerPays = String(
    req.headers['cf-ipcountry'] ||
      req.headers['x-vercel-ip-country'] ||
      req.headers['x-country-code'] ||
      req.headers['x-appengine-country'] ||
      ''
  )
    .trim()
    .toUpperCase();

  let countryCode = /^[A-Z]{2}$/.test(headerPays) && headerPays !== 'XX' ? headerPays : '';
  const acceptLang = String(req.headers['accept-language'] || '').trim();

  if (!countryCode && acceptLang) {
    for (const token of acceptLang.split(',')) {
      const tag = token.split(';')[0].trim();
      const parts = tag.split(/[-_]/);
      if (parts.length >= 2 && /^[A-Za-z]{2}$/.test(parts[parts.length - 1])) {
        countryCode = parts[parts.length - 1].toUpperCase();
        break;
      }
      const lang = parts[0].toLowerCase();
      if (lang === 'ht') {
        countryCode = 'HT';
        break;
      }
      if (lang === 'en') {
        countryCode = 'US';
        break;
      }
      if (lang === 'es') {
        countryCode = 'DO';
        break;
      }
      if (lang === 'fr') {
        countryCode = 'FR';
        break;
      }
    }
  }

  if (!countryCode) {
    const envRegion = String(process.env.DEFAULT_PHONE_REGION || '').trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(envRegion)) {
      countryCode = envRegion;
    }
  }
  if (!countryCode) {
    countryCode = 'US';
  }

  const pack = seed.resoudrePackPaysPourPays(countryCode);
  const devise =
    seed.DEVISES_PAR_DEFAUT_PAR_PAYS[countryCode] ||
    pack.primaryCurrency ||
    'USD';
  const fuseau =
    seed.FUSEAUX_PAR_DEFAUT_PAR_PAYS[countryCode] ||
    pack.defaultTimezone ||
    'UTC';

  let countryName = pack.countryCode === countryCode ? pack.countryName : countryCode;
  try {
    const display = new Intl.DisplayNames([pack.defaultLanguage || 'fr', 'en'], { type: 'region' });
    countryName = display.of(countryCode) || countryName;
  } catch {
    // ignore
  }

  return {
    ok: true,
    countryCode,
    countryName,
    city: pack.countryCode === countryCode ? pack.defaultCity : '',
    currency: devise,
    primaryCurrency: devise,
    timezone: fuseau,
    locale: pack.defaultLocale || 'fr-FR',
    language: (pack.defaultLanguage || 'fr') as LangueServeur,
    dateFormat: pack.dateFormat || 'DD/MM/YYYY',
    countryPackCode: pack.code || 'INTL_IFRS',
    accountingStandard: pack.accountingStandard || 'IFRS_SME',
    taxIdLabel: pack.taxIdLabel || 'Tax ID / NIF',
    indirectTaxLabel: pack.indirectTaxName || 'TVA',
    taxAuthorityName: pack.taxAuthorityName || 'Administration fiscale',
    fiscalYearStartMonth: Number(pack.fiscalYearStartMonth || 1),
  };
}

function extraireExpediteurSmsParPays(countryCode?: string): { twilioFrom?: string; vonageFrom?: string } {
  const brut = (process.env.SMS_SENDER_ROUTING || '').trim();
  if (!brut || !countryCode) return {};
  try {
    const carte = JSON.parse(brut) as Record<string, string | { twilioFrom?: string; vonageFrom?: string; from?: string }>;
    const entry = carte[countryCode.toUpperCase()] || carte['*'];
    if (!entry) return {};
    if (typeof entry === 'string') return { twilioFrom: entry, vonageFrom: entry };
    return {
      twilioFrom: entry.twilioFrom || entry.from,
      vonageFrom: entry.vonageFrom || entry.from,
    };
  } catch {
    return {};
  }
}

async function envoyerSmsViaFournisseur(
  destinataireE164: string,
  message: string,
  countryCode?: string
): Promise<void> {
  const provider = (process.env.SMS_PROVIDER || (IS_PRODUCTION ? '' : 'console')).trim().toLowerCase();
  const routage = extraireExpediteurSmsParPays(countryCode);

  if (provider === 'twilio') {
    const sid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
    const token = (process.env.TWILIO_AUTH_TOKEN || '').trim();
    const from = (routage.twilioFrom || process.env.TWILIO_FROM_NUMBER || '').trim();
    if (!sid || !token || !from) {
      throw new ErreurConfigSms('Configuration Twilio incomplète.');
    }
    const body = new URLSearchParams({ To: destinataireE164, From: from, Body: message });
    const auth = Buffer.from(`${sid}:${token}`).toString('base64');
    const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });
    if (!resp.ok) {
      throw new ErreurEnvoiSms(`Échec Twilio HTTP ${resp.status}`);
    }
    return;
  }

  if (provider === 'vonage') {
    const apiKey = (process.env.VONAGE_API_KEY || '').trim();
    const apiSecret = (process.env.VONAGE_API_SECRET || '').trim();
    const fromName = (routage.vonageFrom || process.env.VONAGE_FROM_NAME || 'ClairLivre').trim();
    if (!apiKey || !apiSecret) {
      throw new ErreurConfigSms('Configuration Vonage incomplète.');
    }
    const resp = await fetch('https://rest.nexmo.com/sms/json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        api_secret: apiSecret,
        to: destinataireE164.replace(/^\+/, ''),
        from: fromName,
        text: message,
      }),
    });
    if (!resp.ok) throw new ErreurEnvoiSms(`Échec Vonage HTTP ${resp.status}`);
    const data = (await resp.json()) as { messages?: { status?: string }[] };
    if (!data.messages?.[0] || String(data.messages[0].status) !== '0') {
      throw new ErreurEnvoiSms('Vonage a refusé le SMS.');
    }
    return;
  }

  if (provider === 'webhook') {
    const url = (process.env.SMS_WEBHOOK_URL || '').trim();
    const bearer = (process.env.SMS_WEBHOOK_BEARER_TOKEN || '').trim();
    if (!url) throw new ErreurConfigSms('SMS_WEBHOOK_URL manquant.');
    const estLocalDev = !IS_PRODUCTION && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url);
    if (!url.startsWith('https://') && !estLocalDev) {
      throw new ErreurConfigSms('SMS_WEBHOOK_URL doit utiliser HTTPS en production.');
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        to: destinataireE164,
        message,
        countryCode: countryCode || undefined,
        app: 'ClairLivre',
      }),
    });
    if (!resp.ok) throw new ErreurEnvoiSms(`Échec passerelle SMS HTTP ${resp.status}`);
    return;
  }

  if (provider === 'console' && !IS_PRODUCTION) {
    console.info(`[SMS-DEV ${destinataireE164}${countryCode ? ` (${countryCode})` : ''}] ${message}`);
    return;
  }

  throw new ErreurConfigSms(
    'Aucun fournisseur SMS de production configuré (configurez SMS_PROVIDER=twilio|vonage|webhook).'
  );
}

function formatterMessageSmsOtp(codeClair: string, ttlMin: number, langue: LangueServeur): string {
  if (langue === 'en') {
    return `ClairLivre: your verification code is ${codeClair}. Valid for ${ttlMin} min.`;
  }
  if (langue === 'ht') {
    return `ClairLivre : kòd verifikasyon ou an se ${codeClair}. Li valab pou ${ttlMin} min.`;
  }
  if (langue === 'es') {
    return `ClairLivre: su código de verificación es ${codeClair}. Válido por ${ttlMin} min.`;
  }
  return `ClairLivre : votre code de vérification est ${codeClair}. Valable ${ttlMin} min.`;
}

function formatterMessageSmsReset(codeClair: string, ttlMin: number, langue: LangueServeur): string {
  if (langue === 'en') {
    return `ClairLivre: your password reset code is ${codeClair}. Valid for ${ttlMin} min.`;
  }
  if (langue === 'ht') {
    return `ClairLivre : kòd pou reyinisyalize modpas ou a se ${codeClair}. Li valab pou ${ttlMin} min.`;
  }
  if (langue === 'es') {
    return `ClairLivre: su código de restablecimiento es ${codeClair}. Válido por ${ttlMin} min.`;
  }
  return `ClairLivre : votre code de réinitialisation est ${codeClair}. Valable ${ttlMin} min.`;
}

async function creerEtEnvoyerDefiOtpServeur(parametres: {
  userId: string;
  phoneE164: string;
  purpose: 'login' | 'verify_phone';
  requestIp: string;
  language?: LangueServeur;
  countryCode?: string;
}): Promise<
  | { ok: true; challengeId: string; expiresInSeconds: number; resendCooldownSeconds: number }
  | { ok: false; status: number; error: string; retryAfterSeconds?: number }
> {
  const limTel = verifierLimiteDebit('sms_phone', parametres.phoneE164, SMS_RATE_LIMIT_PHONE_15M);
  if (!limTel.ok) {
    return {
      ok: false,
      status: 429,
      error: 'Trop de SMS envoyés vers ce numéro. Patientez quelques minutes.',
      retryAfterSeconds: limTel.retryAfterSeconds,
    };
  }
  const limIp = verifierLimiteDebit('sms_ip', parametres.requestIp, SMS_RATE_LIMIT_IP_15M);
  if (!limIp.ok) {
    return {
      ok: false,
      status: 429,
      error: 'Trop de demandes de SMS depuis cette adresse. Patientez quelques minutes.',
      retryAfterSeconds: limIp.retryAfterSeconds,
    };
  }

  const codeClair = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const challengeId = crypto.randomUUID();
  const salt = crypto.randomBytes(16).toString('hex');
  const codeHash = hacherCodeOtp(challengeId, salt, codeClair);
  const maintenant = Date.now();

  const defis = chargerDefisOtp();
  for (const d of Object.values(defis)) {
    if (d.userId === parametres.userId && d.purpose === parametres.purpose && !d.usedAtMs && !d.invalidatedAtMs) {
      d.invalidatedAtMs = maintenant;
    }
  }
  defis[challengeId] = {
    challengeId,
    userId: parametres.userId,
    purpose: parametres.purpose,
    phoneE164: parametres.phoneE164,
    codeHash,
    salt,
    expiresAtMs: maintenant + OTP_TTL_SECONDS * 1000,
    attemptsCount: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    resendAvailableAtMs: maintenant + OTP_RESEND_COOLDOWN_SECONDS * 1000,
    requestIp: parametres.requestIp,
    createdAtMs: maintenant,
  };
  sauvegarderDefisOtp(defis);

  const ttlMin = Math.max(1, Math.floor(OTP_TTL_SECONDS / 60));
  const langue = parametres.language || 'fr';
  const message = formatterMessageSmsOtp(codeClair, ttlMin, langue);
  try {
    await envoyerSmsViaFournisseur(parametres.phoneE164, message, parametres.countryCode);
  } catch (err) {
    const majDefis = chargerDefisOtp();
    if (majDefis[challengeId]) {
      majDefis[challengeId].invalidatedAtMs = Date.now();
      sauvegarderDefisOtp(majDefis);
    }
    if (err instanceof ErreurConfigSms) {
      return { ok: false, status: 503, error: err.message };
    }
    return { ok: false, status: 502, error: err instanceof Error ? err.message : "Échec de l'envoi SMS." };
  }

  enregistrerEvenementLimite('sms_phone', parametres.phoneE164);
  enregistrerEvenementLimite('sms_ip', parametres.requestIp);
  return {
    ok: true,
    challengeId,
    expiresInSeconds: OTP_TTL_SECONDS,
    resendCooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
  };
}

async function envoyerEmailReinitialisationServeur(
  destinataire: string,
  fullName: string,
  codeClair: string,
  ttlMinutes: number,
  langue: LangueServeur = 'fr'
): Promise<void> {
  const webhookUrl = (process.env.EMAIL_WEBHOOK_URL || '').trim();
  const nomAffiche = fullName || destinataire;
  let sujet = 'ClairLivre — Code de réinitialisation de votre mot de passe';
  let corps =
    `Bonjour ${nomAffiche},\n\n` +
    `Votre code de réinitialisation de mot de passe ClairLivre est : ${codeClair}\n` +
    `Ce code est valable pendant ${ttlMinutes} minute(s) et ne peut être utilisé qu'une seule fois.\n\n` +
    `Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.`;

  if (langue === 'en') {
    sujet = 'ClairLivre — Password Reset Code';
    corps =
      `Hello ${nomAffiche},\n\n` +
      `Your ClairLivre password reset code is: ${codeClair}\n` +
      `This code is valid for ${ttlMinutes} minute(s) and can only be used once.\n\n` +
      `If you did not request this, please ignore this message.`;
  } else if (langue === 'ht') {
    sujet = 'ClairLivre — Kòd pou reyinisyalize modpas ou';
    corps =
      `Bonjou ${nomAffiche},\n\n` +
      `Kòd pou reyinisyalize modpas ClairLivre ou a se : ${codeClair}\n` +
      `Kòd sa a valab pandan ${ttlMinutes} minit epi ou ka itilize li yon sèl fwa sèlman.\n\n` +
      `Si se pa ou menm ki fè demann lan, inyore mesaj sa a.`;
  } else if (langue === 'es') {
    sujet = 'ClairLivre — Código para restablecer su contraseña';
    corps =
      `Hola ${nomAffiche},\n\n` +
      `Su código para restablecer la contraseña de ClairLivre es: ${codeClair}\n` +
      `Este código es válido durante ${ttlMinutes} minuto(s) y solo se puede usar una vez.\n\n` +
      `Si no solicitó esto, ignore este mensaje.`;
  }

  if (webhookUrl) {
    const estLocalDev = !IS_PRODUCTION && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(webhookUrl);
    if (!webhookUrl.startsWith('https://') && !estLocalDev) {
      throw new ErreurConfigSms('EMAIL_WEBHOOK_URL doit utiliser HTTPS en production.');
    }
    const bearer = (process.env.EMAIL_WEBHOOK_BEARER_TOKEN || '').trim();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    const resp = await fetch(webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        to: destinataire,
        subject: sujet,
        text: corps,
        code: codeClair,
        language: langue,
        app: 'ClairLivre',
      }),
    });
    if (!resp.ok) {
      throw new ErreurEnvoiSms(`Échec passerelle courriel HTTP ${resp.status}`);
    }
    return;
  }

  if (!IS_PRODUCTION) {
    console.info(`[RESET-EMAIL-DEV ${destinataire} (${langue})] Code=${codeClair} (valable ${ttlMinutes} min)`);
    return;
  }

  throw new ErreurConfigSms(
    'Aucun fournisseur de courriel configuré (configurez EMAIL_WEBHOOK_URL ou passez par le backend Django SMTP).'
  );
}

function hasherPreuveVerificationEmail(proof: string): string {
  return crypto.createHash('sha256').update(proof).digest('hex');
}

function comparerHashesConstant(aHex: string, bHex: string): boolean {
  try {
    const a = Buffer.from(aHex, 'hex');
    const b = Buffer.from(bHex, 'hex');
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

async function envoyerEmailOtpVerificationServeur(params: {
  to: string;
  recipientName?: string;
  code: string;
  ttlMinutes: number;
  language?: LangueServeur;
}): Promise<{
  emailSent: boolean;
  providerConfigured: boolean;
  provider: 'resend' | 'webhook' | 'none';
  error?: string;
}> {
  const destinataire = (params.to || '').trim().toLowerCase();
  const langue: LangueServeur = params.language || 'fr';
  const nom = (params.recipientName || destinataire).trim();
  const code = params.code;
  const ttlMin = params.ttlMinutes;

  let sujet = 'ClairLivre — Votre code de vérification e-mail';
  let titre = 'Confirmez votre adresse courriel';
  let intro = `Bonjour ${nom}, voici votre code de vérification à 6 chiffres pour activer votre inscription sur ClairLivre :`;
  let note = `Ce code est valable pendant ${ttlMin} minutes et ne peut être utilisé qu'une seule fois. Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.`;

  if (langue === 'en') {
    sujet = 'ClairLivre — Your email verification code';
    titre = 'Confirm your email address';
    intro = `Hello ${nom}, here is your 6-digit verification code to continue your ClairLivre signup:`;
    note = `This code is valid for ${ttlMin} minutes and can only be used once. If you did not request this, you can safely ignore this email.`;
  } else if (langue === 'ht') {
    sujet = 'ClairLivre — Kòd verifikasyon imèl ou';
    titre = 'Konfime adrès imèl ou';
    intro = `Bonjou ${nom}, men kòd verifikasyon 6 chif ou pou kontinye enskripsyon ou sou ClairLivre :`;
    note = `Kòd sa a valab pandan ${ttlMin} minit epi ou ka itilize li yon sèl fwa sèlman. Si se pa ou ki fè demann lan, inyore mesaj sa a.`;
  } else if (langue === 'es') {
    sujet = 'ClairLivre — Tu código de verificación de correo';
    titre = 'Confirma tu correo electrónico';
    intro = `Hola ${nom}, aquí tienes tu código de verificación de 6 dígitos para continuar tu registro en ClairLivre:`;
    note = `Este código es válido durante ${ttlMin} minutos y solo puede utilizarse una vez. Si no solicitaste este correo, ignóralo.`;
  }

  const texte = `${intro}\n\n${code}\n\n${note}`;
  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#f8fafc;color:#0f172a;">
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;">
        <div style="font-size:12px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#059669;margin-bottom:8px;">ClairLivre</div>
        <h1 style="font-size:20px;margin:0 0 12px;color:#0f172a;">${echapperHtmlEmail(titre)}</h1>
        <p style="font-size:14px;line-height:1.6;color:#475569;margin:0 0 20px;">${echapperHtmlEmail(intro)}</p>
        <div style="text-align:center;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:12px;padding:16px 20px;margin:0 0 20px;">
          <span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:32px;font-weight:700;letter-spacing:0.28em;color:#047857;">${echapperHtmlEmail(code)}</span>
        </div>
        <p style="font-size:12px;line-height:1.5;color:#64748b;margin:0;">${echapperHtmlEmail(note)}</p>
      </div>
    </div>
  `.trim();

  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const emailFrom = (process.env.EMAIL_FROM || 'ClairLivre <onboarding@resend.dev>').trim();
  if (resendKey) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: emailFrom,
          to: [destinataire],
          subject: sujet,
          text: texte,
          html,
        }),
      });
      if (!resp.ok) {
        return {
          emailSent: false,
          providerConfigured: true,
          provider: 'resend',
          error: `Échec d'envoi Resend (HTTP ${resp.status}).`,
        };
      }
      return { emailSent: true, providerConfigured: true, provider: 'resend' };
    } catch {
      return {
        emailSent: false,
        providerConfigured: true,
        provider: 'resend',
        error: "Impossible de joindre le service d'envoi Resend.",
      };
    }
  }

  const webhookUrl = (process.env.EMAIL_WEBHOOK_URL || '').trim();
  if (webhookUrl) {
    const estLocalDev = !IS_PRODUCTION && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(webhookUrl);
    if (!webhookUrl.startsWith('https://') && !estLocalDev) {
      return {
        emailSent: false,
        providerConfigured: true,
        provider: 'webhook',
        error: 'EMAIL_WEBHOOK_URL doit utiliser HTTPS en production.',
      };
    }
    try {
      const bearer = (process.env.EMAIL_WEBHOOK_BEARER_TOKEN || '').trim();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (bearer) headers.Authorization = `Bearer ${bearer}`;
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          to: destinataire,
          subject: sujet,
          text: texte,
          html,
          code,
          language: langue,
          purpose: 'email_verification_otp',
          app: 'ClairLivre',
        }),
      });
      if (!resp.ok) {
        return {
          emailSent: false,
          providerConfigured: true,
          provider: 'webhook',
          error: `Échec passerelle courriel HTTP ${resp.status}.`,
        };
      }
      return { emailSent: true, providerConfigured: true, provider: 'webhook' };
    } catch {
      return {
        emailSent: false,
        providerConfigured: true,
        provider: 'webhook',
        error: "Impossible de joindre la passerelle d'envoi courriel.",
      };
    }
  }

  if (!IS_PRODUCTION) {
    console.info(
      `[SIGNUP-EMAIL-OTP-DEV ${destinataire} (${langue})] Code=${code} (valable ${ttlMin} min)`
    );
  }
  return { emailSent: false, providerConfigured: false, provider: 'none' };
}

function echapperHtmlEmail(texte: string): string {
  return String(texte || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function envoyerEmailEcheanceAbonnementServeur(params: {
  to: string;
  recipientName?: string;
  companyName: string;
  planName: string;
  dueDateIso: string;
  isTrial: boolean;
  isExpired: boolean;
  language?: LangueServeur;
}): Promise<boolean> {
  const destinataire = (params.to || '').trim();
  if (!destinataire || !destinataire.includes('@')) return false;
  const langue: LangueServeur = params.language || 'fr';
  const nom = (params.recipientName || destinataire).trim();
  const entreprise = (params.companyName || 'Votre entreprise').trim();
  const forfait = (params.planName || 'ClairLivre').trim();
  const dateEcheance = params.dueDateIso.slice(0, 10);
  const urlApp = (process.env.APP_URL || '').trim();
  const lienAbo = urlApp ? `${urlApp.replace(/\/+$/, '')}/#/abonnement` : '';

  let sujet: string;
  let ligneStatut: string;
  let salutation: string;
  let ctaLabel: string;
  let pied: string;

  if (langue === 'en') {
    sujet = params.isExpired
      ? `ClairLivre — Subscription expired (${dateEcheance})`
      : `ClairLivre — Due date today (${dateEcheance})`;
    salutation = `Hello ${nom},`;
    ligneStatut = params.isTrial
      ? `The free trial for "${entreprise}" (${forfait}) reaches its due date on ${dateEcheance}.`
      : `The subscription for "${entreprise}" (${forfait}) reaches its due date on ${dateEcheance}.`;
    ctaLabel = 'Manage subscription';
    pied = 'Your accounting data remains safely preserved.';
  } else if (langue === 'ht') {
    sujet = params.isExpired
      ? `ClairLivre — Abònman ekspire (${dateEcheance})`
      : `ClairLivre — Dat echeyans jodi a (${dateEcheance})`;
    salutation = `Bonjou ${nom},`;
    ligneStatut = params.isTrial
      ? `Peryòd esè gratis pou « ${entreprise} » (${forfait}) rive nan dat echeyans li le ${dateEcheance}.`
      : `Abònman pou « ${entreprise} » (${forfait}) rive nan dat echeyans li le ${dateEcheance}.`;
    ctaLabel = 'Jere abònman';
    pied = 'Done kontab ou yo rete konsève an sekirite.';
  } else if (langue === 'es') {
    sujet = params.isExpired
      ? `ClairLivre — Suscripción vencida (${dateEcheance})`
      : `ClairLivre — Fecha de vencimiento hoy (${dateEcheance})`;
    salutation = `Hola ${nom},`;
    ligneStatut = params.isTrial
      ? `La prueba gratuita de « ${entreprise} » (${forfait}) alcanza su fecha de vencimiento el ${dateEcheance}.`
      : `La suscripción de « ${entreprise} » (${forfait}) alcanza su fecha de vencimiento el ${dateEcheance}.`;
    ctaLabel = 'Gestionar suscripción';
    pied = 'Tus datos contables se conservan de forma segura.';
  } else {
    sujet = params.isExpired
      ? `ClairLivre — Échéance atteinte (${dateEcheance})`
      : `ClairLivre — Date d'échéance aujourd'hui (${dateEcheance})`;
    salutation = `Bonjour ${nom},`;
    ligneStatut = params.isTrial
      ? `L'essai gratuit de « ${entreprise} » (${forfait}) arrive à échéance le ${dateEcheance}.`
      : `L'abonnement « ${forfait} » de « ${entreprise} » arrive à échéance le ${dateEcheance}.`;
    ctaLabel = "Gérer l'abonnement";
    pied = 'Vos données comptables restent intégralement conservées.';
  }

  const corpsTexte =
    `${salutation}\n\n` +
    `${ligneStatut}\n` +
    `${pied}\n` +
    (lienAbo ? `\n${ctaLabel} : ${lienAbo}\n` : '');

  const html =
    `<div style="font-family:Inter,system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;line-height:1.6">` +
    `<h2 style="font-size:18px;margin:0 0 12px;color:#0f172a">${echapperHtmlEmail(sujet)}</h2>` +
    `<p style="margin:0 0 12px">${echapperHtmlEmail(salutation)}</p>` +
    `<p style="margin:0 0 12px">${echapperHtmlEmail(ligneStatut)}</p>` +
    `<p style="margin:0 0 18px;color:#475569;font-size:14px">${echapperHtmlEmail(pied)}</p>` +
    (lienAbo
      ? `<p style="margin:0"><a href="${echapperHtmlEmail(lienAbo)}" style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 16px;border-radius:8px">${echapperHtmlEmail(ctaLabel)}</a></p>`
      : '') +
    `</div>`;

  const webhookUrl = (process.env.EMAIL_WEBHOOK_URL || '').trim();
  if (webhookUrl) {
    const estLocalDev = !IS_PRODUCTION && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(webhookUrl);
    if (!webhookUrl.startsWith('https://') && !estLocalDev) {
      console.warn('[DUE-EMAIL] EMAIL_WEBHOOK_URL doit utiliser HTTPS en production.');
      return false;
    }
    const bearer = (process.env.EMAIL_WEBHOOK_BEARER_TOKEN || '').trim();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    try {
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          to: destinataire,
          subject: sujet,
          text: corpsTexte,
          html,
          language: langue,
          app: 'ClairLivre',
        }),
      });
      if (!resp.ok) {
        console.warn(`[DUE-EMAIL] Échec passerelle courriel HTTP ${resp.status} pour ${destinataire}`);
        return false;
      }
      return true;
    } catch (err) {
      console.warn('[DUE-EMAIL] Erreur envoi courriel échéance :', err);
      return false;
    }
  }

  if (!IS_PRODUCTION) {
    console.info(
      `[DUE-EMAIL-DEV ${destinataire} (${langue})] ${entreprise} | ${forfait} | échéance=${dateEcheance}`
    );
    return true;
  }
  return false;
}

async function envoyerEmailBienvenueEntrepriseServeur(params: {
  to: string;
  recipientName?: string;
  companyName: string;
  planName: string;
  dueDateIso?: string | null;
  isTrial: boolean;
  isFree: boolean;
  language?: LangueServeur;
}): Promise<boolean> {
  const destinataire = (params.to || '').trim();
  if (!destinataire || !destinataire.includes('@')) return false;
  const langue: LangueServeur = params.language || 'fr';
  const nom = (params.recipientName || destinataire).trim();
  const entreprise = (params.companyName || 'Votre entreprise').trim();
  const forfait = (params.planName || 'ClairLivre').trim();
  const dateEcheance = params.dueDateIso ? params.dueDateIso.slice(0, 10) : '';
  const urlApp = (process.env.APP_URL || '').trim();
  const lienDashboard = urlApp ? `${urlApp.replace(/\/+$/, '')}/#/tableau-de-bord` : '';

  let sujet: string;
  let salutation: string;
  let merci: string;
  let rappelEcheance: string;
  let ctaLabel: string;
  let pied: string;

  if (langue === 'en') {
    sujet = `Welcome to ClairLivre — "${entreprise}" is ready`;
    salutation = `Hello ${nom},`;
    merci = `Thank you for creating "${entreprise}" on ClairLivre. Your accounting workspace (${forfait}) is now ready to use.`;
    rappelEcheance =
      params.isFree || !dateEcheance
        ? `Your current plan (${forfait}) has no expiration date.`
        : params.isTrial
          ? `Reminder: your free trial (${forfait}) is scheduled to end on ${dateEcheance}.`
          : `Reminder: your subscription (${forfait}) due date is ${dateEcheance}.`;
    ctaLabel = 'Open my workspace';
    pied = 'You can view or update your plan at any time from Plan & subscription.';
  } else if (langue === 'ht') {
    sujet = `Byenvini sou ClairLivre — « ${entreprise} » pare`;
    salutation = `Bonjou ${nom},`;
    merci = `Mèsi dèske ou kreye « ${entreprise} » sou ClairLivre. Espas kontab ou a (${forfait}) pare pou itilize.`;
    rappelEcheance =
      params.isFree || !dateEcheance
        ? `Fòfè aktyèl ou a (${forfait}) pa gen dat echeyans.`
        : params.isTrial
          ? `Rapèl : peryòd esè gratis ou a (${forfait}) ap fini le ${dateEcheance}.`
          : `Rapèl : dat echeyans abònman ou a (${forfait}) se le ${dateEcheance}.`;
    ctaLabel = 'Louvri espas mwen an';
    pied = 'Ou ka konsilte oswa modifye fòfè ou nenpòt lè nan Abònman.';
  } else if (langue === 'es') {
    sujet = `Bienvenido a ClairLivre — « ${entreprise} » está lista`;
    salutation = `Hola ${nom},`;
    merci = `Gracias por crear « ${entreprise} » en ClairLivre. Tu espacio contable (${forfait}) ya está listo para usar.`;
    rappelEcheance =
      params.isFree || !dateEcheance
        ? `Tu plan actual (${forfait}) no tiene fecha de vencimiento.`
        : params.isTrial
          ? `Recordatorio: tu prueba gratuita (${forfait}) finaliza el ${dateEcheance}.`
          : `Recordatorio: la fecha de vencimiento de tu suscripción (${forfait}) es el ${dateEcheance}.`;
    ctaLabel = 'Abrir mi espacio';
    pied = 'Puedes consultar o cambiar tu plan en cualquier momento desde Plan y suscripción.';
  } else {
    sujet = `Bienvenue sur ClairLivre — « ${entreprise} » est prête`;
    salutation = `Bonjour ${nom},`;
    merci = `Merci d'avoir créé « ${entreprise} » sur ClairLivre. Votre espace comptable (${forfait}) est désormais prêt à l'emploi.`;
    rappelEcheance =
      params.isFree || !dateEcheance
        ? `Votre forfait actuel (${forfait}) ne comporte aucune date d'échéance.`
        : params.isTrial
          ? `Rappel : votre période d'essai (${forfait}) arrive à échéance le ${dateEcheance}.`
          : `Rappel : la date d'échéance de votre abonnement (${forfait}) est fixée au ${dateEcheance}.`;
    ctaLabel = 'Accéder à mon tableau de bord';
    pied = 'Vous pouvez consulter ou modifier votre formule à tout moment depuis Forfait & abonnement.';
  }

  const corpsTexte =
    `${salutation}\n\n` +
    `${merci}\n` +
    `${rappelEcheance}\n\n` +
    `${pied}\n` +
    (lienDashboard ? `\n${ctaLabel} : ${lienDashboard}\n` : '');

  const html =
    `<div style="font-family:Inter,system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a;line-height:1.6">` +
    `<h2 style="font-size:18px;margin:0 0 12px;color:#0f172a">${echapperHtmlEmail(sujet)}</h2>` +
    `<p style="margin:0 0 12px">${echapperHtmlEmail(salutation)}</p>` +
    `<p style="margin:0 0 12px">${echapperHtmlEmail(merci)}</p>` +
    `<p style="margin:0 0 14px;padding:12px 14px;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;color:#065f46;font-weight:600">${echapperHtmlEmail(rappelEcheance)}</p>` +
    `<p style="margin:0 0 18px;color:#475569;font-size:14px">${echapperHtmlEmail(pied)}</p>` +
    (lienDashboard
      ? `<p style="margin:0"><a href="${echapperHtmlEmail(lienDashboard)}" style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 16px;border-radius:8px">${echapperHtmlEmail(ctaLabel)}</a></p>`
      : '') +
    `</div>`;

  const webhookUrl = (process.env.EMAIL_WEBHOOK_URL || '').trim();
  if (webhookUrl) {
    const estLocalDev = !IS_PRODUCTION && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(webhookUrl);
    if (!webhookUrl.startsWith('https://') && !estLocalDev) {
      console.warn('[WELCOME-EMAIL] EMAIL_WEBHOOK_URL doit utiliser HTTPS en production.');
      return false;
    }
    const bearer = (process.env.EMAIL_WEBHOOK_BEARER_TOKEN || '').trim();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    try {
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(4000),
        body: JSON.stringify({
          to: destinataire,
          subject: sujet,
          text: corpsTexte,
          html,
          language: langue,
          app: 'ClairLivre',
        }),
      });
      if (!resp.ok) {
        console.warn(`[WELCOME-EMAIL] Échec passerelle courriel HTTP ${resp.status} pour ${destinataire}`);
        return false;
      }
      return true;
    } catch (err) {
      console.warn('[WELCOME-EMAIL] Erreur envoi courriel de bienvenue :', err);
      return false;
    }
  }

  if (!IS_PRODUCTION) {
    console.info(
      `[WELCOME-EMAIL-DEV ${destinataire} (${langue})] ${entreprise} | ${forfait} | échéance=${dateEcheance || 'aucune'}`
    );
    return true;
  }
  return false;
}

let envoiEmailsEcheanceEnCours = false;

async function traiterEmailsEcheanceEspace(
  ws: any,
  seed: SeedModule,
  nowIso?: string
): Promise<number> {
  if (envoiEmailsEcheanceEnCours) return 0;
  envoiEmailsEcheanceEnCours = true;
  let totalEnvoye = 0;
  let espaceModifie = false;
  const horodatage = nowIso || new Date().toISOString();
  try {
    for (const comp of Object.values(ws.companies || {}) as any[]) {
      const sub = comp?.subscription;
      if (!sub) continue;
      const evalEmail = seed.doitEnvoyerEmailJourJ(sub, horodatage);
      if (!evalEmail.shouldSend || !evalEmail.dueDateIso || !evalEmail.dueDateKey) continue;

      const users = Array.isArray(comp.users) ? comp.users : [];
      const destinatairesMap = new Map<string, { email: string; name: string; lang: LangueServeur }>();
      for (const u of users) {
        if (!u?.isActive) continue;
        if (u.role !== 'Propriétaire' && u.role !== 'Administrateur') continue;
        const email = String(u.email || '').trim();
        if (!email || !email.includes('@')) continue;
        const cle = email.toLowerCase();
        if (!destinatairesMap.has(cle)) {
          const compteGlobal = Array.isArray(ws.users)
            ? ws.users.find((g: any) => String(g?.email || '').trim().toLowerCase() === cle)
            : null;
          const langRaw = String(u.language || compteGlobal?.language || ws.uiLanguage || 'fr');
          const lang: LangueServeur =
            langRaw === 'en' || langRaw === 'ht' || langRaw === 'es' ? langRaw : 'fr';
          destinatairesMap.set(cle, {
            email,
            name: String(u.name || email),
            lang,
          });
        }
      }
      if (destinatairesMap.size === 0) continue;

      const estEssai = sub.status === 'essai' || sub.modality === 'essai';
      const estExpire =
        sub.status === 'expire' ||
        sub.status === 'annule' ||
        Date.parse(evalEmail.dueDateIso) <= Date.parse(horodatage);
      const nomEntreprise = String(comp.settings?.name || 'ClairLivre');
      const nomForfait = String(sub.planNameSnapshot || sub.planCode || 'ClairLivre');

      let auMoinsUnEnvoye = false;
      for (const dest of destinatairesMap.values()) {
        const ok = await envoyerEmailEcheanceAbonnementServeur({
          to: dest.email,
          recipientName: dest.name,
          companyName: nomEntreprise,
          planName: nomForfait,
          dueDateIso: evalEmail.dueDateIso,
          isTrial: estEssai,
          isExpired: estExpire,
          language: dest.lang,
        });
        if (ok) {
          auMoinsUnEnvoye = true;
          totalEnvoye += 1;
        }
      }

      if (auMoinsUnEnvoye) {
        sub.expirationEmailSentForDate = evalEmail.dueDateKey;
        sub.expirationEmailSentAt = horodatage;
        comp.subscriptionHistory = [
          {
            id: seed.identifiantSuivantMoteur('subh'),
            companyId: comp.settings?.id || '',
            subscriptionId: sub.id,
            action: 'email_echeance_envoye',
            previousPlanCode: sub.planCode,
            newPlanCode: sub.planCode,
            previousStatus: sub.status,
            newStatus: sub.status,
            previousCycle: sub.billingCycle,
            newCycle: sub.billingCycle,
            amountCents: 0,
            currency: sub.currencySnapshot || 'USD',
            actorName: 'Système ClairLivre',
            reason: `Courriel d'échéance envoyé pour le ${evalEmail.dueDateKey} (${destinatairesMap.size} destinataire(s))`,
            createdAt: horodatage,
          },
          ...(comp.subscriptionHistory || []),
        ];
        comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs || [], {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: horodatage,
          userId: 'system',
          userName: 'Système ClairLivre',
          userRole: 'Propriétaire',
          action: 'modification',
          entityType: 'Abonnement',
          entityId: sub.id,
          entityLabel: nomForfait,
          afterSummary: `Courriel d'échéance envoyé (${evalEmail.dueDateKey})`,
        });
        espaceModifie = true;
      }
    }
    if (espaceModifie) {
      await sauvegarderEspaceServeur(ws);
    }
  } catch (err) {
    console.warn('[DUE-EMAIL] Échec du balayage des échéances :', err);
  } finally {
    envoiEmailsEcheanceEnCours = false;
  }
  return totalEnvoye;
}

async function creerEtEnvoyerDefiReinitialisationServeur(parametres: {
  utilisateur: any;
  channel: 'auto' | 'email' | 'sms';
  requestIp: string;
  language?: LangueServeur;
  countryCode?: string;
}): Promise<
  | {
      ok: true;
      challengeId: string;
      channel: 'email' | 'sms';
      expiresInSeconds: number;
      resendCooldownSeconds: number;
    }
  | { ok: false; status: number; error: string; retryAfterSeconds?: number }
> {
  const limIp = verifierLimiteDebit('pwd_reset_ip', parametres.requestIp, 12);
  if (!limIp.ok) {
    return {
      ok: false,
      status: 429,
      error: 'Trop de demandes de réinitialisation depuis cette adresse. Patientez quelques minutes.',
      retryAfterSeconds: limIp.retryAfterSeconds,
    };
  }
  const limUser = verifierLimiteDebit('pwd_reset_user', String(parametres.utilisateur.id), 6);
  if (!limUser.ok) {
    return {
      ok: false,
      status: 429,
      error: 'Trop de demandes pour ce compte. Patientez quelques minutes.',
      retryAfterSeconds: limUser.retryAfterSeconds,
    };
  }

  const peutSms = Boolean(parametres.utilisateur.phoneVerified && parametres.utilisateur.phoneE164);
  const canalFinal: 'email' | 'sms' = parametres.channel === 'sms' && peutSms ? 'sms' : 'email';
  const codeClair = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const challengeId = crypto.randomUUID();
  const salt = crypto.randomBytes(16).toString('hex');
  const codeHash = hacherCodeOtp(challengeId, salt, codeClair);
  const maintenant = Date.now();

  const defis = chargerDefisOtp();
  for (const d of Object.values(defis)) {
    if (d.userId === parametres.utilisateur.id && d.purpose === 'password_reset' && !d.usedAtMs && !d.invalidatedAtMs) {
      d.invalidatedAtMs = maintenant;
    }
  }
  defis[challengeId] = {
    challengeId,
    userId: String(parametres.utilisateur.id),
    purpose: 'password_reset',
    phoneE164: canalFinal === 'sms' ? String(parametres.utilisateur.phoneE164 || '') : '',
    channel: canalFinal,
    destinationMasked:
      canalFinal === 'sms'
        ? String(parametres.utilisateur.phoneE164 || '')
        : masquerEmailServeur(String(parametres.utilisateur.email || '')),
    codeHash,
    salt,
    expiresAtMs: maintenant + PASSWORD_RESET_TTL_SECONDS * 1000,
    attemptsCount: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    resendAvailableAtMs: maintenant + OTP_RESEND_COOLDOWN_SECONDS * 1000,
    requestIp: parametres.requestIp,
    createdAtMs: maintenant,
  };
  sauvegarderDefisOtp(defis);

  const ttlMin = Math.max(1, Math.floor(PASSWORD_RESET_TTL_SECONDS / 60));
  const langue = parametres.language || 'fr';
  try {
    if (canalFinal === 'sms' && parametres.utilisateur.phoneE164) {
      await envoyerSmsViaFournisseur(
        parametres.utilisateur.phoneE164,
        formatterMessageSmsReset(codeClair, ttlMin, langue),
        parametres.countryCode
      );
    } else {
      await envoyerEmailReinitialisationServeur(
        String(parametres.utilisateur.email || ''),
        String(parametres.utilisateur.name || ''),
        codeClair,
        ttlMin,
        langue
      );
    }
  } catch (err) {
    const majDefis = chargerDefisOtp();
    if (majDefis[challengeId]) {
      majDefis[challengeId].invalidatedAtMs = Date.now();
      sauvegarderDefisOtp(majDefis);
    }
    if (err instanceof ErreurConfigSms) {
      return { ok: false, status: 503, error: err.message };
    }
    return { ok: false, status: 502, error: err instanceof Error ? err.message : "Échec d'envoi du code." };
  }

  enregistrerEvenementLimite('pwd_reset_ip', parametres.requestIp);
  enregistrerEvenementLimite('pwd_reset_user', String(parametres.utilisateur.id));
  return {
    ok: true,
    challengeId,
    channel: canalFinal,
    expiresInSeconds: PASSWORD_RESET_TTL_SECONDS,
    resendCooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
  };
}

function validerDefiOtpServeur(parametres: {
  challengeId: string;
  code: string;
  purpose: 'login' | 'verify_phone' | 'password_reset' | 'signup_email' | 'verify_email_account';
  userIdRequis?: string;
}):
  | { ok: true; defi: DefiOtpServeur }
  | { ok: false; status: number; error: string } {
  const codeNet = String(parametres.code || '').replace(/\D+/g, '');
  if (codeNet.length !== 6) {
    return { ok: false, status: 400, error: 'Saisissez un code de vérification à 6 chiffres.' };
  }

  const defis = chargerDefisOtp();
  const defi = defis[parametres.challengeId];
  if (!defi || defi.purpose !== parametres.purpose) {
    return { ok: false, status: 400, error: 'Demande de vérification introuvable ou expirée.' };
  }
  if (parametres.userIdRequis && defi.userId !== parametres.userIdRequis) {
    return { ok: false, status: 400, error: 'Demande de vérification introuvable pour ce compte.' };
  }

  const maintenant = Date.now();
  if (defi.invalidatedAtMs) {
    return { ok: false, status: 400, error: 'Ce code a été remplacé ou révoqué. Demandez un nouveau code.' };
  }
  if (defi.usedAtMs) {
    return { ok: false, status: 400, error: 'Ce code de vérification a déjà été utilisé.' };
  }
  if (maintenant > defi.expiresAtMs) {
    return { ok: false, status: 400, error: 'Ce code de vérification a expiré. Demandez un nouveau code.' };
  }
  if (defi.attemptsCount >= defi.maxAttempts) {
    return { ok: false, status: 429, error: 'Nombre maximal de tentatives atteint pour ce code.' };
  }

  if (!verifierCodeOtpConstant(defi.challengeId, defi.salt, codeNet, defi.codeHash)) {
    defi.attemptsCount += 1;
    if (defi.attemptsCount >= defi.maxAttempts) {
      defi.invalidatedAtMs = maintenant;
    }
    sauvegarderDefisOtp(defis);
    const restant = Math.max(0, defi.maxAttempts - defi.attemptsCount);
    if (restant === 0) {
      return { ok: false, status: 429, error: 'Code incorrect. Nombre maximal de tentatives atteint.' };
    }
    return { ok: false, status: 400, error: `Code de vérification incorrect (${restant} tentative(s) restante(s)).` };
  }

  defi.usedAtMs = maintenant;
  sauvegarderDefisOtp(defis);
  return { ok: true, defi };
}

const IDS_UTILISATEURS_DEMO = new Set([
  'usr_1',
  'usr_2',
  'usr_3',
  'usr_4',
  'usr_5',
  'usr_owner_comp_kreyol_btp',
]);

function obtenirEmailUtilisateurSession(ws: any, session: SessionServeur | null): string {
  if (!session) return '';
  if (session.userEmail) return String(session.userEmail).trim().toLowerCase();
  for (const su of (ws.platformSuperusers || []) as any[]) {
    if (su.id === session.userId && su.email) {
      return String(su.email).trim().toLowerCase();
    }
  }
  for (const uu of (ws.unattachedUsers || []) as any[]) {
    if (uu.id === session.userId && uu.email) {
      return String(uu.email).trim().toLowerCase();
    }
  }
  for (const comp of Object.values(ws.companies || {}) as any[]) {
    const u = (comp.users || []).find((item: any) => item.id === session.userId);
    if (u?.email) return String(u.email).trim().toLowerCase();
  }
  return '';
}

function verifierAccesUtilisateurEntreprise(
  ws: any,
  session: SessionServeur | null,
  comp: any
): { autorise: boolean; user: any | null } {
  if (!comp || !session) return { autorise: false, user: null };
  const emailSession = obtenirEmailUtilisateurSession(ws, session);
  const membre = (comp.users || []).find(
    (u: any) =>
      u.isActive !== false &&
      (u.id === session.userId ||
        (emailSession && String(u.email || '').trim().toLowerCase() === emailSession))
  );
  if (membre) {
    return { autorise: true, user: membre };
  }
  if (
    !IS_PRODUCTION &&
    !session.isSuperuser &&
    IDS_UTILISATEURS_DEMO.has(session.userId) &&
    (comp.settings?.id === 'comp_caraibe' || comp.settings?.id === 'comp_kreyol_btp')
  ) {
    const fallback = (comp.users || []).find((u: any) => u.isActive !== false) || comp.users?.[0] || null;
    return { autorise: Boolean(fallback), user: fallback };
  }
  return { autorise: false, user: null };
}

function assainirUtilisateurPourReponse(u: any): any {
  if (!u || typeof u !== 'object') return u;
  const { passwordHash: _ph, ...sansSecret } = u;
  return sansSecret;
}

function assainirIntegrationPourReponse(intg: any): any {
  if (!intg || typeof intg !== 'object') return intg;
  const { apiKeySecret: _as, webhookSecret: _ws, secret: _sec, ...propre } = intg;
  return {
    ...propre,
    hasSecret: Boolean(intg.hasSecret || _as || _ws || _sec),
  };
}

function assainirEspacePourReponse(ws: any, session: SessionServeur | null): any | null {
  if (!ws || !session) return null;
  const companiesScopee: Record<string, any> = {};
  for (const [cid, comp] of Object.entries(ws.companies || {}) as [string, any][]) {
    if (!comp) continue;
    const acces = verifierAccesUtilisateurEntreprise(ws, session, comp);
    if (!acces.autorise) continue;
    companiesScopee[cid] = {
      ...comp,
      users: Array.isArray(comp.users) ? comp.users.map(assainirUtilisateurPourReponse) : [],
      integrations: Array.isArray(comp.integrations)
        ? comp.integrations.map(assainirIntegrationPourReponse)
        : [],
    };
  }
  const clesAutorisees = Object.keys(companiesScopee);
  const activeCompanyId =
    ws.activeCompanyId && companiesScopee[ws.activeCompanyId]
      ? ws.activeCompanyId
      : session.companyId && companiesScopee[session.companyId]
        ? session.companyId
        : clesAutorisees[0] || '';
  const platformSuperusers =
    session.isSuperuser && Array.isArray(ws.platformSuperusers)
      ? ws.platformSuperusers.map(assainirUtilisateurPourReponse)
      : [];
  const unattachedUsers = Array.isArray(ws.unattachedUsers)
    ? ws.unattachedUsers
        .filter((u: any) => u && u.id === session.userId)
        .map(assainirUtilisateurPourReponse)
    : [];
  const { trialLedger: _tl, ...wsSansRegistre } = ws;
  return {
    ...wsSansRegistre,
    activeCompanyId,
    companies: companiesScopee,
    platformSuperusers,
    unattachedUsers,
  };
}

function construireErreur402Abonnement(sub: any, messagePersonalise?: string): Record<string, unknown> {
  const estAttente = sub?.status === 'en_attente_paiement';
  return {
    ok: false,
    code: estAttente ? 'subscription_pending_payment' : 'subscription_expired',
    status: sub?.status || 'expire',
    expiredAt: sub?.currentPeriodEnd || sub?.trialEndAt || null,
    detail:
      messagePersonalise ||
      (estAttente
        ? 'Votre paiement initial est en attente de finalisation. Réglez ou confirmez votre abonnement pour accéder à ce dossier.'
        : "Votre abonnement est arrivé à échéance. Renouvelez votre forfait pour modifier ce dossier (toutes vos données sont conservées)."),
  };
}

function invitationEstExpiree(inv: any): boolean {
  if (!inv?.expiresAt) return false;
  const ts = Date.parse(String(inv.expiresAt));
  if (Number.isNaN(ts)) return false;
  return Date.now() > ts;
}

function trouverInvitationDansEspace(
  ws: any,
  cle: string,
  emailAttendu?: string
):
  | { ok: true; comp: any; inv: any }
  | { ok: false; reason: string; error: string } {
  const cleNet = String(cle || '').trim();
  const cleUpper = cleNet.toUpperCase();
  const cleLower = cleNet.toLowerCase();
  const emailNorm = String(emailAttendu || '').trim().toLowerCase();

  if (!cleNet) {
    if (!IS_PRODUCTION) {
      console.debug('[Invitation DEBUG] Rejet EMPTY_KEY', { cle, emailAttendu });
    }
    return { ok: false, reason: 'EMPTY_KEY', error: 'Invitation introuvable, expirée ou déjà utilisée.' };
  }

  const correspondances: { comp: any; inv: any }[] = [];
  for (const comp of Object.values(ws.companies || {}) as any[]) {
    for (const inv of comp.invitations || []) {
      const codeInv = String(inv.code || '').trim().toUpperCase();
      const emailInv = String(inv.email || '').trim().toLowerCase();
      const idInv = String(inv.id || '').trim();
      if (codeInv === cleUpper || emailInv === cleLower || idInv === cleNet) {
        correspondances.push({ comp, inv });
      }
    }
  }

  if (correspondances.length === 0) {
    if (!IS_PRODUCTION) {
      const total = (Object.values(ws.companies || {}) as any[]).reduce(
        (acc, c) => acc + ((c.invitations || []).length || 0),
        0
      );
      console.debug('[Invitation DEBUG] Rejet NOT_FOUND', { cleNet, emailNorm, totalInvitations: total });
    }
    return { ok: false, reason: 'NOT_FOUND', error: 'Invitation introuvable, expirée ou déjà utilisée.' };
  }

  const enAttente = correspondances.filter((x) => x.inv.status === 'en_attente');
  if (enAttente.length === 0) {
    const dernier = correspondances[0].inv;
    if (!IS_PRODUCTION) {
      console.debug('[Invitation DEBUG] Rejet ALREADY_USED_OR_REVOKED', {
        cleNet,
        code: dernier.code,
        email: dernier.email,
        status: dernier.status,
        acceptedAt: dernier.acceptedAt,
      });
    }
    return {
      ok: false,
      reason: 'ALREADY_USED_OR_REVOKED',
      error: 'Invitation introuvable, expirée ou déjà utilisée.',
    };
  }

  const { comp, inv } = enAttente[0];
  if (invitationEstExpiree(inv)) {
    if (!IS_PRODUCTION) {
      console.debug('[Invitation DEBUG] Rejet EXPIRED', {
        cleNet,
        code: inv.code,
        expiresAt: inv.expiresAt,
        nowIso: new Date().toISOString(),
      });
    }
    return { ok: false, reason: 'EXPIRED', error: 'Invitation introuvable, expirée ou déjà utilisée.' };
  }

  const invEmailNorm = String(inv.email || '').trim().toLowerCase();
  if (emailNorm && invEmailNorm !== emailNorm) {
    if (!IS_PRODUCTION) {
      console.debug('[Invitation DEBUG] Rejet EMAIL_MISMATCH', {
        cleNet,
        code: inv.code,
        invitedEmail: invEmailNorm,
        submittedEmail: emailNorm,
      });
    }
    return {
      ok: false,
      reason: 'EMAIL_MISMATCH',
      error: `Cette invitation a été envoyée à ${inv.email}, et ne correspond pas au courriel ${emailNorm}.`,
    };
  }

  return { ok: true, comp, inv };
}

function collecterInvitationsEnAttenteUtilisateur(ws: any, email: string): any[] {
  const emailNorm = String(email || '').trim().toLowerCase();
  if (!emailNorm) return [];
  const resultat: any[] = [];
  const codesVus = new Set<string>();
  for (const comp of Object.values(ws.companies || {}) as any[]) {
    for (const inv of comp.invitations || []) {
      if (inv.status !== 'en_attente') continue;
      if (String(inv.email || '').trim().toLowerCase() !== emailNorm) continue;
      if (invitationEstExpiree(inv)) continue;
      const codeUpper = String(inv.code || '').trim().toUpperCase();
      if (codeUpper && codesVus.has(codeUpper)) continue;
      if (codeUpper) codesVus.add(codeUpper);
      resultat.push({
        ...inv,
        code: codeUpper || inv.code,
        email: emailNorm,
        companyId: inv.companyId || comp.settings?.id,
        companyName: inv.companyName || comp.settings?.name,
      });
    }
  }
  return resultat;
}

function compterEntreprisesRattacheesUtilisateur(ws: any, userId: string): number {
  let total = 0;
  for (const comp of Object.values(ws.companies || {}) as any[]) {
    if (Array.isArray(comp?.users) && comp.users.some((u: any) => u.id === userId && u.isActive)) {
      total += 1;
    }
  }
  return total;
}

function assurerUtilisateursSansEntreprise(ws: any): any[] {
  if (!Array.isArray(ws.unattachedUsers)) {
    ws.unattachedUsers = [];
  }
  return ws.unattachedUsers;
}

function resoudreRouteRedirectionServeur(
  ws: any,
  session: SessionServeur | null,
  compActive: any,
  attachedCompaniesCount: number
): 'admin-plateforme' | 'creer-entreprise' | 'abonnement' | 'tableau-de-bord' {
  if (!session) return 'tableau-de-bord';
  const aAccesPlateforme = Boolean(session.isSuperuser || trouverRolePlateformeSession(ws, session));
  if (aAccesPlateforme && attachedCompaniesCount === 0) {
    return 'admin-plateforme';
  }
  if (attachedCompaniesCount === 0) {
    return 'creer-entreprise';
  }
  if (compActive?.subscription?.status === 'en_attente_paiement') {
    return 'abonnement';
  }
  return 'tableau-de-bord';
}

function rechercherUtilisateursDansEspace(
  ws: any,
  predicat: (u: any) => boolean
): { comp: any | null; user: any }[] {
  const entreprises = Object.values(ws.companies || {}) as any[];
  const activeComp = entreprises.find((c) => c.settings?.id === ws.activeCompanyId);
  const ordonnees = activeComp
    ? [activeComp, ...entreprises.filter((c) => c.settings?.id !== ws.activeCompanyId)]
    : entreprises;
  const resultat: { comp: any | null; user: any }[] = [];
  const vusIds = new Set<string>();
  for (const comp of ordonnees) {
    for (const u of comp.users || []) {
      if (!vusIds.has(String(u.id)) && predicat(u)) {
        vusIds.add(String(u.id));
        resultat.push({ comp, user: u });
      }
    }
  }
  for (const su of (ws.platformSuperusers || []) as any[]) {
    if (!vusIds.has(String(su.id)) && predicat(su)) {
      vusIds.add(String(su.id));
      resultat.push({ comp: null, user: su });
    }
  }
  for (const uu of (ws.unattachedUsers || []) as any[]) {
    if (!vusIds.has(String(uu.id)) && predicat(uu)) {
      vusIds.add(String(uu.id));
      resultat.push({ comp: null, user: uu });
    }
  }
  return resultat;
}

function trouverInfosUtilisateurDansEspace(ws: any, userId: string): any | null {
  const entreprises = Object.values(ws.companies || {}) as any[];
  const activeComp = entreprises.find((c) => c.settings?.id === ws.activeCompanyId);
  const ordonnees = activeComp
    ? [activeComp, ...entreprises.filter((c) => c.settings?.id !== ws.activeCompanyId)]
    : entreprises;
  for (const comp of ordonnees) {
    const match = (comp.users || []).find((u: any) => u.id === userId);
    if (match) return match;
  }
  const su = (ws.platformSuperusers || []).find((s: any) => s.id === userId);
  if (su) return su;
  return (ws.unattachedUsers || []).find((uu: any) => uu.id === userId) || null;
}

function propagerMajMotDePasseUtilisateur(
  ws: any,
  params: {
    userId: string;
    email?: string;
    passwordHash: string;
    mustChangePassword: boolean;
    passwordUpdatedAt: string;
  }
): { modifie: boolean; companiesUpdated: any[] } {
  const emailNorm = String(params.email || '').trim().toLowerCase();
  let modifie = false;
  const companiesUpdated: any[] = [];

  const correspond = (u: any) =>
    String(u.id) === String(params.userId) ||
    (emailNorm && String(u.email || '').trim().toLowerCase() === emailNorm);

  if (Array.isArray(ws.platformSuperusers)) {
    ws.platformSuperusers = ws.platformSuperusers.map((su: any) => {
      if (!correspond(su)) return su;
      modifie = true;
      return {
        ...su,
        passwordHash: params.passwordHash,
        hasUsablePassword: true,
        mustChangePassword: params.mustChangePassword,
        passwordUpdatedAt: params.passwordUpdatedAt,
      };
    });
  }

  if (Array.isArray(ws.unattachedUsers)) {
    ws.unattachedUsers = ws.unattachedUsers.map((uu: any) => {
      if (!correspond(uu)) return uu;
      modifie = true;
      return {
        ...uu,
        passwordHash: params.passwordHash,
        hasUsablePassword: true,
        mustChangePassword: params.mustChangePassword,
        passwordUpdatedAt: params.passwordUpdatedAt,
      };
    });
  }

  for (const comp of Object.values(ws.companies || {}) as any[]) {
    if (!Array.isArray(comp.users)) continue;
    let toucheComp = false;
    comp.users = comp.users.map((u: any) => {
      if (!correspond(u)) return u;
      toucheComp = true;
      modifie = true;
      return {
        ...u,
        passwordHash: params.passwordHash,
        hasUsablePassword: true,
        mustChangePassword: params.mustChangePassword,
        passwordUpdatedAt: params.passwordUpdatedAt,
      };
    });
    if (toucheComp) companiesUpdated.push(comp);
  }

  return { modifie, companiesUpdated };
}

function rechercherUtilisateurParIdentifiantReinitialisation(
  ws: any,
  identifiant: string,
  countryCode: string,
  seed: SeedModule
): any | null {
  const ident = String(identifiant || '').trim();
  if (!ident) return null;
  if (ident.includes('@')) {
    const matches = rechercherUtilisateursDansEspace(
      ws,
      (u) => String(u.email || '').trim().toLowerCase() === ident.toLowerCase()
    );
    return matches.length === 1 ? matches[0].user : null;
  }
  const parUsername = rechercherUtilisateursDansEspace(
    ws,
    (u) => String(u.username || '').trim().toLowerCase() === ident.toLowerCase()
  );
  if (parUsername.length === 1) return parUsername[0].user;

  const normTel = seed.normaliserTelephoneE164(ident, countryCode || undefined);
  if (normTel.ok) {
    const parTel = rechercherUtilisateursDansEspace(
      ws,
      (u) => String(u.phoneE164 || '').trim() === normTel.e164
    );
    if (parTel.length === 1) return parTel[0].user;
  }
  return null;
}

function comparerDatesChronoDescServeur(
  dateA?: string | null,
  dateB?: string | null,
  fallback = 0
): number {
  const tsA = dateA ? Date.parse(dateA) : Number.NaN;
  const tsB = dateB ? Date.parse(dateB) : Number.NaN;
  const okA = Number.isFinite(tsA);
  const okB = Number.isFinite(tsB);
  if (okA && okB && tsA !== tsB) return tsB - tsA;
  if (okA !== okB) return okB ? 1 : -1;
  return fallback;
}

function construireResumeEntreprisePlateforme(comp: any, seed: SeedModule, plans: any[]) {
  return construireResumeEntreprisePlateformeEnrichi(comp, seed, plans);
}

function construireUtilisateursGlobauxPlateforme(ws: any) {
  const parId = new Map<string, any>();
  const enregistrer = (u: any, roleEntreprise?: string, compCreatedAt?: string | null) => {
    const dateCreation = u.createdAt || u.joinedAt || compCreatedAt || u.lastLoginAt || null;
    const rolePlateforme = String(u.platformRole || '').trim().toLowerCase();
    const avatarBrut = typeof u.avatarDataUrl === 'string' ? u.avatarDataUrl.trim() : '';
    const existant = parId.get(u.id);
    if (!existant) {
      parId.set(u.id, {
        id: u.id,
        email: u.email,
        username: u.username || u.email,
        fullName: u.name || u.email,
        avatarDataUrl: avatarBrut,
        phoneE164: u.phoneE164 || '',
        phoneVerified: Boolean(u.phoneVerified),
        isActive: Boolean(u.isActive),
        isStaff: Boolean(u.isStaff || u.isSuperuser || rolePlateforme),
        isSuperuser: Boolean(u.isSuperuser),
        platformRole: rolePlateforme,
        twoFactorEnabled: Boolean(u.twoFactorEnabled),
        twoFactorMethod: u.twoFactorMethod || 'email_otp',
        require2faSetup: Boolean((u.isSuperuser || rolePlateforme) && !u.twoFactorEnabled),
        authProvider: u.authProvider || 'local',
        createdAt: dateCreation,
        lastLogin: u.lastLoginAt || null,
        companiesCount: roleEntreprise && u.isActive ? 1 : 0,
        roles: roleEntreprise ? new Set([roleEntreprise]) : new Set<string>(),
      });
    } else {
      if (roleEntreprise && u.isActive) {
        existant.companiesCount += 1;
        existant.roles.add(roleEntreprise);
      }
      if (!existant.avatarDataUrl && avatarBrut) {
        existant.avatarDataUrl = avatarBrut;
      }
      if (!existant.createdAt && dateCreation) {
        existant.createdAt = dateCreation;
      } else if (existant.createdAt && dateCreation) {
        const tsEx = Date.parse(existant.createdAt);
        const tsNew = Date.parse(dateCreation);
        if (Number.isFinite(tsNew) && (!Number.isFinite(tsEx) || tsNew < tsEx)) {
          existant.createdAt = dateCreation;
        }
      }
      if (!existant.lastLogin && u.lastLoginAt) {
        existant.lastLogin = u.lastLoginAt;
      }
      existant.isSuperuser = existant.isSuperuser || Boolean(u.isSuperuser);
      existant.platformRole = existant.platformRole || rolePlateforme;
      existant.isStaff = existant.isStaff || Boolean(u.isStaff || u.isSuperuser || rolePlateforme);
      existant.twoFactorEnabled = existant.twoFactorEnabled || Boolean(u.twoFactorEnabled);
      existant.require2faSetup = Boolean((existant.isSuperuser || existant.platformRole) && !existant.twoFactorEnabled);
    }
  };

  for (const su of (ws.platformSuperusers || []) as any[]) {
    enregistrer(su);
  }
  for (const uu of (ws.unattachedUsers || []) as any[]) {
    enregistrer(uu);
  }
  for (const comp of Object.values(ws.companies || {}) as any[]) {
    const compCreatedAt = comp.createdAt || comp.settings?.createdAt || comp.subscription?.startedAt || null;
    for (const u of comp.users || []) {
      enregistrer(u, u.role, compCreatedAt);
    }
  }

  return Array.from(parId.values())
    .map((u) => {
      const rolesArr = Array.from(u.roles as Set<string>).sort();
      return {
        id: u.id,
        email: u.email,
        username: u.username,
        fullName: u.fullName,
        avatarDataUrl: u.avatarDataUrl || '',
        phoneE164: u.phoneE164,
        phoneVerified: u.phoneVerified,
        isActive: u.isActive,
        isStaff: u.isStaff,
        isSuperuser: u.isSuperuser,
        platformRole: u.platformRole || '',
        twoFactorEnabled: Boolean(u.twoFactorEnabled),
        twoFactorMethod: u.twoFactorMethod || 'email_otp',
        require2faSetup: Boolean(u.require2faSetup),
        authProvider: u.authProvider,
        createdAt: u.createdAt,
        lastLogin: u.lastLogin,
        companiesCount: u.companiesCount,
        rolesSummary:
          rolesArr.length > 0
            ? rolesArr.join(', ')
            : u.isSuperuser
              ? 'Superutilisateur plateforme'
              : u.platformRole
                ? `Staff ${u.platformRole.charAt(0).toUpperCase() + u.platformRole.slice(1)}`
                : 'Aucun dossier',
      };
    })
    .sort((a, b) =>
      comparerDatesChronoDescServeur(
        a.createdAt || a.lastLogin,
        b.createdAt || b.lastLogin,
        a.email.localeCompare(b.email)
      )
    );
}

function construireEntetesProxyDjango(
  req: Request,
  cible: URL
): Record<string, string | string[] | undefined> {
  const headers: Record<string, string | string[] | undefined> = { ...req.headers, host: cible.host };
  const hoteOriginal = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
  if (hoteOriginal) {
    headers['x-forwarded-host'] = hoteOriginal;
  }
  const protoExistant = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  headers['x-forwarded-proto'] = protoExistant || (req.secure ? 'https' : 'http');
  const ipClient = String(req.socket?.remoteAddress || '').trim();
  const xffExistant = String(req.headers['x-forwarded-for'] || '').trim();
  if (ipClient) {
    headers['x-forwarded-for'] = xffExistant ? `${xffExistant}, ${ipClient}` : ipClient;
  }
  return headers;
}

function copierEntetesReponseProxy(proxyRes: http.IncomingMessage, res: Response): void {
  res.status(proxyRes.statusCode || 502);
  for (const [k, v] of Object.entries(proxyRes.headers)) {
    if (v === undefined) continue;
    if (k.toLowerCase() === 'location' && typeof v === 'string' && DJANGO_API_TARGET) {
      if (v.startsWith(`${DJANGO_API_TARGET}/`) || v === DJANGO_API_TARGET) {
        res.setHeader(k, v.slice(DJANGO_API_TARGET.length) || '/');
        continue;
      }
    }
    res.setHeader(k, v);
  }
}

function proxyBrutVersDjango(req: Request, res: Response): void {
  const cible = new URL(`${DJANGO_API_TARGET}${req.originalUrl}`);
  const clientHttp = cible.protocol === 'https:' ? https : http;
  const headers = construireEntetesProxyDjango(req, cible);

  const proxyReq = clientHttp.request(
    cible,
    { method: req.method, headers },
    (proxyRes) => {
      copierEntetesReponseProxy(proxyRes, res);
      proxyRes.pipe(res);
    }
  );
  proxyReq.on('error', (err) => {
    if (res.headersSent) return;
    if (req.accepts('html') && !req.originalUrl.startsWith('/api/')) {
      res
        .status(502)
        .type('text/plain; charset=utf-8')
        .send(`Impossible de joindre le serveur Django (${DJANGO_API_TARGET}).`);
      return;
    }
    res.status(502).json({
      detail: `Impossible de joindre le serveur Django (${DJANGO_API_TARGET}) : ${err.message}`,
    });
  });
  if (req.method && !['GET', 'HEAD'].includes(req.method.toUpperCase())) {
    req.pipe(proxyReq);
  } else {
    proxyReq.end();
  }
}

function proxyVersDjango(req: Request, res: Response): void {
  const cible = new URL(`${DJANGO_API_TARGET}${req.originalUrl}`);
  const clientHttp = cible.protocol === 'https:' ? https : http;
  const headers = construireEntetesProxyDjango(req, cible);
  const methodeAvecCorps = Boolean(req.method && !['GET', 'HEAD'].includes(req.method.toUpperCase()));
  const rawBody = (req as Request & { rawBody?: string }).rawBody;
  const dejaConsomme = Boolean(req.readableEnded || rawBody !== undefined);

  let corps: string | undefined;
  if (methodeAvecCorps && dejaConsomme) {
    delete headers['content-length'];
    corps = typeof rawBody === 'string' ? rawBody : req.body !== undefined ? JSON.stringify(req.body) : '';
    headers['content-length'] = String(Buffer.byteLength(corps, 'utf-8'));
  }

  const proxyReq = clientHttp.request(
    cible,
    { method: req.method, headers },
    (proxyRes) => {
      copierEntetesReponseProxy(proxyRes, res);
      proxyRes.pipe(res);
    }
  );
  proxyReq.on('error', (err) => {
    if (res.headersSent) return;
    res.status(502).json({
      detail: `Impossible de joindre le serveur Django (${DJANGO_API_TARGET}) : ${err.message}`,
    });
  });
  if (methodeAvecCorps && !dejaConsomme) {
    req.pipe(proxyReq);
  } else {
    if (corps !== undefined && corps.length > 0) {
      proxyReq.write(corps);
    }
    proxyReq.end();
  }
}

interface DemandeContactLocale {
  id: string;
  name: string;
  email: string;
  sector: string;
  message: string;
  language: string;
  status: string;
  sourceIp: string;
  emailNotified: boolean;
  createdAt: string;
}

function chargerDemandesContactLocales(): DemandeContactLocale[] {
  assurerDossierDonnees();
  if (!fs.existsSync(CONTACT_REQUESTS_FILE)) return [];
  try {
    const brut = JSON.parse(fs.readFileSync(CONTACT_REQUESTS_FILE, 'utf-8'));
    return Array.isArray(brut) ? brut : [];
  } catch {
    return [];
  }
}

function sauvegarderDemandesContactLocales(liste: DemandeContactLocale[]): void {
  assurerDossierDonnees();
  fs.writeFileSync(CONTACT_REQUESTS_FILE, JSON.stringify(liste, null, 2), 'utf-8');
}

function trouverEntrepriseEtMembrePourSession(ws: any, session: SessionServeur, companyIdParam?: string) {
  const targetCompanyId = companyIdParam || session.companyId || ws.activeCompanyId;
  const comp = ws.companies?.[targetCompanyId];
  if (!comp) return null;
  const member = (comp.users || []).find((u: any) => u.id === session.userId && u.isActive);
  if (!member) return null;
  return { comp, member };
}

function verifierMontantNonFalsifieClient(corps: Record<string, unknown>, montantServeurCentimes: number): string | null {
  const clesMontant = [
    'expectedAmountCents',
    'expected_amount_cents',
    'amountCents',
    'amount_cents',
    'immediateAmountCents',
    'immediate_amount_cents',
    'totalCents',
    'total_cents',
    'priceCents',
    'price_cents',
    'unitPriceCents',
    'unit_price_cents',
  ];
  for (const cle of clesMontant) {
    if (corps[cle] !== undefined && corps[cle] !== null && corps[cle] !== '') {
      const val = Number(corps[cle]);
      if (!Number.isFinite(val) || Math.round(val) !== montantServeurCentimes) {
        return 'Le montant soumis par le client ne correspond pas au tarif officiel calculé par le serveur.';
      }
    }
  }
  if (corps.amount !== undefined && corps.amount !== null && corps.amount !== '') {
    const val = Number(corps.amount);
    if (!Number.isFinite(val) || Math.round(val * 100) !== montantServeurCentimes) {
      return 'Le montant soumis par le client ne correspond pas au tarif officiel calculé par le serveur.';
    }
  }
  return null;
}

function creerEnregistrementPaiementServeur(parametres: {
  seed: SeedModule;
  companyId: string;
  subscriptionId: string;
  plan: any;
  billingCycle: 'mensuel' | 'annuel';
  amountCents: number;
  userId: string;
  userName: string;
  customerEmail: string;
  companyName: string;
  targetAction: 'creation' | 'upgrade' | 'renewal' | 'cycle_change';
  idempotencyKey?: string;
  nowIso: string;
}): { payment: any; gatewayResponse: any } {
  const ref = `PAY-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const passerelle = parametres.seed.obtenirPasserellePaiementServeur();
  const gwRes = passerelle.initierPaiement({
    transactionReference: ref,
    companyId: parametres.companyId,
    companyName: parametres.companyName,
    planCode: parametres.plan.code,
    planName: parametres.plan.name,
    billingCycle: parametres.billingCycle,
    amountCents: parametres.amountCents,
    currency: parametres.plan.currency,
    customerEmail: parametres.customerEmail,
  });

  const payment = {
    id: `pay_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    companyId: parametres.companyId,
    subscriptionId: parametres.subscriptionId,
    planCode: parametres.plan.code,
    planName: parametres.plan.name,
    billingCycle: parametres.billingCycle,
    initiatedByUserId: parametres.userId,
    initiatedByName: parametres.userName,
    transactionReference: ref,
    provider: gwRes.gatewayName,
    providerTransactionId: gwRes.providerTransactionId,
    status: 'EN_ATTENTE',
    amountCents: parametres.amountCents,
    currency: parametres.plan.currency,
    idempotencyKey: parametres.idempotencyKey || undefined,
    targetAction: parametres.targetAction,
    paidAt: null,
    createdAt: parametres.nowIso,
    updatedAt: parametres.nowIso,
  };
  return { payment, gatewayResponse: gwRes };
}

function restaurerStatutAbonnementSansAttente(comp: any, seed: SeedModule, ws: any, nowIso: string) {
  const sub = comp.subscription;
  if (!sub) return;
  const paiements = Array.isArray(comp.payments) ? comp.payments : [];
  const encoreEnAttente = paiements.some(
    (p: any) => p.status === 'EN_ATTENTE' || p.status === 'EN_VERIFICATION'
  );
  if (encoreEnAttente) return;
  sub.pendingUpgradePlanCode = undefined;
  sub.pendingUpgradeCycle = undefined;
  if (sub.status === 'en_attente_paiement') {
    const planActuel = seed.trouverPlanParCode(ws.plans, sub.planCode);
    const nowMs = Date.parse(nowIso);
    const trialEndMs = sub.trialEndAt ? Date.parse(sub.trialEndAt) : NaN;
    const periodEndMs = sub.currentPeriodEnd ? Date.parse(sub.currentPeriodEnd) : NaN;
    const aUnPaiementReussi = paiements.some((p: any) => p.status === 'REUSSI');
    if (planActuel?.isFree || sub.planCode === 'gratuit_limite') {
      sub.status = 'gratuit';
    } else if (!Number.isNaN(trialEndMs) && trialEndMs > nowMs) {
      sub.status = 'essai';
    } else if (sub.modality === 'achat' && !Number.isNaN(periodEndMs) && periodEndMs > nowMs && aUnPaiementReussi) {
      sub.status = 'actif';
    } else if (sub.trialEndAt || sub.currentPeriodEnd) {
      sub.status = 'expire';
    }
  }
  sub.updatedAt = nowIso;
}

function appliquerTransitionPaiementServeur(parametres: {
  ws: any;
  seed: SeedModule;
  comp: any;
  payment: any;
  newStatus: 'REUSSI' | 'ECHOUE' | 'REMBOURSE';
  providerTransactionId?: string;
  reason?: string;
  actorName: string;
  nowIso: string;
  cancelSubscription?: boolean;
}): { alreadyFinalized: boolean; error?: string } {
  const { ws, seed, comp, payment, newStatus, nowIso } = parametres;
  if (payment.status === newStatus) {
    return { alreadyFinalized: true };
  }
  if (payment.status === 'ECHOUE' || payment.status === 'REMBOURSE') {
    return { alreadyFinalized: true };
  }
  if (payment.status === 'REUSSI' && newStatus !== 'REMBOURSE') {
    return { alreadyFinalized: true };
  }
  if (newStatus === 'REMBOURSE' && payment.status !== 'REUSSI') {
    return {
      alreadyFinalized: false,
      error: 'Seul un paiement déjà validé (REUSSI) peut être marqué « Annulé — remboursé ».',
    };
  }

  payment.status = newStatus;
  payment.updatedAt = nowIso;
  if (parametres.providerTransactionId) {
    payment.providerTransactionId = parametres.providerTransactionId;
  }
  if (parametres.reason) {
    payment.failureReason = parametres.reason;
  }

  const sub = comp.subscription;
  const planCible = seed.trouverPlanParCode(ws.plans, payment.planCode);

  if (newStatus === 'REUSSI' && sub && planCible) {
    payment.paidAt = nowIso;
    const prevPlan = sub.planCode;
    const prevStatus = sub.status;
    const prevCycle = sub.billingCycle;
    const periodEnd =
      payment.billingCycle === 'annuel' ? seed.ajouterMoisIso(nowIso, 12) : seed.ajouterMoisIso(nowIso, 1);

    sub.planCode = planCible.code;
    sub.planNameSnapshot = planCible.name;
    sub.status = 'actif';
    sub.modality = 'achat';
    sub.billingCycle = payment.billingCycle;
    sub.unitPriceCentsSnapshot = payment.amountCents;
    sub.currencySnapshot = payment.currency;
    sub.trialDaysSnapshot = 0;
    sub.currentPeriodStart = nowIso;
    sub.currentPeriodEnd = periodEnd;
    sub.nextBillingAt = periodEnd;
    sub.autoRenew = true;
    sub.cancelAtPeriodEnd = false;
    sub.cancelledAt = null;
    sub.pendingUpgradePlanCode = undefined;
    sub.pendingUpgradeCycle = undefined;
    sub.updatedAt = nowIso;

    comp.users = (comp.users || []).map((u: any) =>
      u.role === 'Propriétaire' ? { ...u, planTier: planCible.code === 'pro' ? 'pro' : 'gratuit_limite' } : u
    );

    comp.subscriptionHistory = [
      {
        id: `subh_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
        companyId: comp.settings.id,
        subscriptionId: sub.id,
        action: 'paiement_confirme',
        previousPlanCode: prevPlan,
        newPlanCode: sub.planCode,
        previousStatus: prevStatus,
        newStatus: 'actif',
        previousCycle: prevCycle,
        newCycle: sub.billingCycle,
        amountCents: payment.amountCents,
        currency: payment.currency,
        actorName: parametres.actorName,
        reason: `Paiement ${payment.transactionReference} confirmé (${planCible.name} · ${payment.billingCycle})`,
        createdAt: nowIso,
      },
      ...(comp.subscriptionHistory || []),
    ];

    comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs || [], {
      id: seed.identifiantSuivantMoteur('aud'),
      timestamp: nowIso,
      userId: payment.initiatedByUserId || 'system',
      userName: parametres.actorName,
      userRole: 'Propriétaire',
      action: 'validation',
      entityType: 'Paiement abonnement',
      entityId: payment.id,
      entityLabel: payment.transactionReference,
      afterSummary: `${planCible.name} activé (${payment.billingCycle})`,
    });
  } else if (newStatus === 'ECHOUE' && sub) {
    const prevStatus = sub.status;
    restaurerStatutAbonnementSansAttente(comp, seed, ws, nowIso);
    comp.subscriptionHistory = [
      {
        id: `subh_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
        companyId: comp.settings.id,
        subscriptionId: sub.id,
        action: 'paiement_echoue',
        previousPlanCode: sub.planCode,
        newPlanCode: sub.planCode,
        previousStatus: prevStatus,
        newStatus: sub.status,
        previousCycle: sub.billingCycle,
        newCycle: sub.billingCycle,
        amountCents: payment.amountCents,
        currency: payment.currency,
        actorName: parametres.actorName,
        reason: parametres.reason || `Échec du paiement ${payment.transactionReference}`,
        createdAt: nowIso,
      },
      ...(comp.subscriptionHistory || []),
    ];
  } else if (newStatus === 'REMBOURSE' && sub) {
    const prevStatus = sub.status;
    const motif = (parametres.reason || '').trim();
    if (!motif) {
      return {
        alreadyFinalized: false,
        error: 'Un motif de remboursement est obligatoire.',
      };
    }
    payment.failureReason = motif;
    payment.refundReason = motif;
    payment.refundedAt = nowIso;
    payment.refundedByName = parametres.actorName;

    // Cohérence paiement / abonnement : vérifier s'il reste un autre paiement REUSSI valide
    const autrePaiementReussi = (comp.payments || []).some(
      (p: any) => p.id !== payment.id && p.status === 'REUSSI'
    );
    if (!autrePaiementReussi && sub.status === 'actif') {
      sub.status = 'annule';
      sub.autoRenew = false;
      sub.cancelAtPeriodEnd = false;
      sub.cancelledAt = nowIso;
      sub.pendingUpgradePlanCode = undefined;
      sub.pendingUpgradeCycle = undefined;
      sub.updatedAt = nowIso;
    } else if (parametres.cancelSubscription === true) {
      sub.status = 'annule';
      sub.autoRenew = false;
      sub.cancelAtPeriodEnd = false;
      sub.cancelledAt = nowIso;
      sub.pendingUpgradePlanCode = undefined;
      sub.pendingUpgradeCycle = undefined;
      sub.updatedAt = nowIso;
    }
    comp.subscriptionHistory = [
      {
        id: `subh_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
        companyId: comp.settings.id,
        subscriptionId: sub.id,
        action: sub.status === 'annule' ? 'annulation_remboursement' : 'remboursement',
        previousPlanCode: sub.planCode,
        newPlanCode: sub.planCode,
        previousStatus: prevStatus,
        newStatus: sub.status,
        previousCycle: sub.billingCycle,
        newCycle: sub.billingCycle,
        amountCents: payment.amountCents,
        currency: payment.currency,
        actorName: parametres.actorName,
        reason: motif,
        createdAt: nowIso,
      },
      ...(comp.subscriptionHistory || []),
    ];
    comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs || [], {
      id: seed.identifiantSuivantMoteur('aud'),
      timestamp: nowIso,
      userId: payment.initiatedByUserId || 'admin',
      userName: parametres.actorName,
      userRole: 'Admin plateforme',
      action: 'modification',
      entityType: 'Paiement abonnement',
      entityId: payment.id,
      entityLabel: payment.transactionReference,
      afterSummary: `Paiement remboursé (${motif}) · statut abonnement : ${sub.status}`,
    });
  }

  return { alreadyFinalized: false };
}

async function demarrerServeur(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);

  // Relais brut AVANT express.json() pour conserver les formulaires URL-encoded / multipart de l'admin Django et les fichiers statiques.
  if (DJANGO_API_TARGET) {
    app.use(
      [
        '/clairLivre',
        '/static',
        '/media',
        '/platform-logo.png',
        '/confidentialite',
        '/tarifs',
        '/fonctionnalites',
        '/mentions-legales',
        '/blog',
        '/guides',
      ],
      proxyBrutVersDjango
    );
  } else {
    const djangoStaticDir = fs.existsSync(path.resolve(__dirname, 'backend', 'static'))
      ? path.resolve(__dirname, 'backend', 'static')
      : path.resolve(__dirname, 'backend_django', 'static');
    if (fs.existsSync(djangoStaticDir)) {
      app.use(
        '/static',
        express.static(djangoStaticDir, {
          maxAge: '1h',
        })
      );
    }
    app.use('/clairLivre', (req: Request, res: Response) => {
      const msg =
        "L'interface d'administration Django (/clairLivre/) nécessite le backend Django actif et la variable DJANGO_API_TARGET (ex. http://127.0.0.1:8000).";
      if (req.accepts('json') && !req.accepts('html')) {
        res.status(503).json({ detail: msg });
        return;
      }
      res
        .status(503)
        .type('text/html; charset=utf-8')
        .send(
          '<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Admin Django indisponible</title></head>' +
            '<body style="font-family:system-ui,sans-serif;max-width:560px;margin:4rem auto;padding:1.5rem;color:#0f172a;line-height:1.6">' +
            '<h1 style="font-size:1.25rem;margin-bottom:0.75rem">Administration Django (/clairLivre/) non connectée</h1>' +
            '<p>Démarrez le backend Django sur le port 8000 puis définissez <code>DJANGO_API_TARGET=http://127.0.0.1:8000</code> dans <code>.env</code> avant de relancer le serveur.</p>' +
            '<p><a href="/" style="color:#047857;font-weight:600">Retourner à ClairLivre</a></p>' +
            '</body></html>'
        );
    });
  }

  app.use(
    express.json({
      limit: '15mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    })
  );

  const GEMINI_MODEL_ASSISTANT = 'gemini-4-hydrogen';
  let geminiClientCache: { apiKey: string; client: GoogleGenAI } | null = null;
  const obtenirClientGemini = (): GoogleGenAI | null => {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
    if (geminiClientCache && geminiClientCache.apiKey === apiKey) {
      return geminiClientCache.client;
    }
    const useVertexExpress = ['1', 'true', 'yes', 'oui', 'on'].includes(
      String(process.env.GOOGLE_GENAI_USE_VERTEXAI || '').trim().toLowerCase()
    );
    const client = new GoogleGenAI({
      apiKey,
      ...(useVertexExpress ? { vertexai: true } : {}),
      httpOptions: {
        timeout: 25000,
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    geminiClientCache = { apiKey, client };
    return client;
  };

  app.post('/api/v1/assistant/question/', async (req: Request, res: Response) => {
    // Protection CSRF sur requêtes cookie sans jeton Bearer
    const authHeader = String(req.headers.authorization || '').trim();
    const originHeader = String(req.headers.origin || '').trim();
    if (!authHeader.startsWith('Bearer ') && originHeader) {
      const hostAttendu = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
      try {
        const originHost = new URL(originHeader).host;
        if (hostAttendu && originHost !== hostAttendu) {
          res.status(403).json({ ok: false, error: 'Origine de requête non autorisée.' });
          return;
        }
      } catch {
        res.status(403).json({ ok: false, error: 'En-tête Origin invalide.' });
        return;
      }
    }

    const ip = extraireIpCliente(req);
    const limIp = verifierLimiteDebit('ai_ip', ip, 45);
    if (!limIp.ok) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: 'Trop de requêtes vers l’assistant IA. Veuillez patienter avant de réessayer.',
        retryAfterSeconds: limIp.retryAfterSeconds,
      });
      return;
    }

    let comp: any = null;
    let member: any = null;
    let userIdPourLimite = '';
    const requestedCompanyId = String(
      req.body?.companyId || req.headers['x-company-id'] || ''
    ).trim();

    if (DJANGO_API_TARGET) {
      try {
        const headersProxy: Record<string, string> = {};
        if (req.headers.authorization) headersProxy.Authorization = String(req.headers.authorization);
        if (req.headers.cookie) headersProxy.Cookie = String(req.headers.cookie);
        if (requestedCompanyId) headersProxy['X-Company-Id'] = requestedCompanyId;

        const djangoResp = await fetch(`${DJANGO_API_TARGET}/api/v1/noyau/espace/`, {
          method: 'GET',
          headers: headersProxy,
        });
        if (!djangoResp.ok) {
          res.status(401).json({ ok: false, error: 'Authentification requise pour accéder à l’assistant IA.' });
          return;
        }
        const djangoData = (await djangoResp.json()) as {
          authenticated?: boolean;
          currentUserId?: string;
          workspace?: any;
        };
        if (!djangoData.authenticated || !djangoData.currentUserId || !djangoData.workspace?.companies) {
          res.status(401).json({ ok: false, error: 'Session expirée ou invalide.' });
          return;
        }
        userIdPourLimite = String(djangoData.currentUserId);
        const targetId = requestedCompanyId || djangoData.workspace.activeCompanyId;
        const candidateComp = djangoData.workspace.companies[targetId];
        const candidateMember = (candidateComp?.users || []).find(
          (u: any) => String(u.id) === userIdPourLimite && u.isActive
        );
        if (!candidateComp || !candidateMember) {
          res.status(403).json({
            ok: false,
            error: "Accès refusé : vous n'êtes pas membre actif de ce dossier d'entreprise.",
          });
          return;
        }
        comp = candidateComp;
        member = candidateMember;
      } catch {
        res.status(502).json({ ok: false, error: "Impossible de vérifier vos droits d'accès auprès du serveur." });
        return;
      }
    } else {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise pour utiliser l’assistant IA.' });
        return;
      }
      userIdPourLimite = session.userId;
      const ws = await chargerEspaceServeur();
      const info = trouverEntrepriseEtMembrePourSession(ws, session, requestedCompanyId);
      if (!info) {
        res.status(403).json({
          ok: false,
          error: "Accès refusé : vous n'êtes pas membre actif de cette entreprise.",
        });
        return;
      }
      comp = info.comp;
      member = info.member;
      if (comp.subscription) {
        const seedAi = await obtenirSeedModule();
        const evAi = seedAi.evaluerExpirationAbonnement({ subscription: comp.subscription });
        if (evAi.changed) {
          comp.subscription = evAi.subscription;
          if (evAi.historyEntry) {
            comp.subscriptionHistory = [evAi.historyEntry, ...(comp.subscriptionHistory || [])];
          }
          await sauvegarderEspaceServeur(ws);
        }
        if (seedAi.estAbonnementVerrouille(comp.subscription)) {
          res.status(402).json(
            construireErreur402Abonnement(
              comp.subscription,
              comp.subscription.status === 'en_attente_paiement'
                ? "Finalisez le paiement de votre abonnement pour utiliser l'assistant comptable."
                : "Votre abonnement est arrivé à échéance. Renouvelez votre forfait pour utiliser l'assistant comptable."
            )
          );
          return;
        }
      }
    }

    const limUser = verifierLimiteDebit('ai_user', userIdPourLimite, 30);
    if (!limUser.ok) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: 'Limite temporaire de questions atteinte. Réessayez dans quelques minutes.',
        retryAfterSeconds: limUser.retryAfterSeconds,
      });
      return;
    }

    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) {
      res.status(400).json({ ok: false, error: 'Veuillez saisir une question pour l’assistant.' });
      return;
    }
    if (question.length > 2000) {
      res.status(400).json({ ok: false, error: 'La question est trop longue (maximum 2 000 caractères).' });
      return;
    }

    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
    const historySanitized: { role: 'user' | 'assistant'; text: string }[] = [];
    for (const item of rawHistory.slice(-16)) {
      if (!item || typeof item !== 'object') continue;
      const role = item.role === 'user' ? 'user' : item.role === 'assistant' ? 'assistant' : null;
      const text = typeof item.text === 'string' ? item.text.trim().slice(0, 4000) : '';
      if (role && text) {
        historySanitized.push({ role, text });
      }
    }

    const ai = obtenirClientGemini();
    if (!ai) {
      res.status(503).json({
        ok: false,
        code: 'GEMINI_NOT_CONFIGURED',
        error:
          "L'assistant IA Gemini n'est pas configuré sur ce serveur (variable GEMINI_API_KEY manquante dans Settings > Secrets).",
      });
      return;
    }

    let contexte: ReturnType<SeedModule['construireContexteAssistantEntreprise']>;
    try {
      const seed = await obtenirSeedModule();
      contexte = seed.construireContexteAssistantEntreprise({
        comp,
        member,
        question,
        history: historySanitized,
      });
    } catch (ctxErr: any) {
      console.error('[assistant] Erreur de préparation du contexte entreprise:', String(ctxErr?.message || ctxErr || ''));
      res.status(500).json({
        ok: false,
        code: 'ASSISTANT_CONTEXT_ERROR',
        error: "Impossible de préparer le contexte comptable de cette entreprise pour l'assistant IA.",
      });
      return;
    }

    const geminiHistory = historySanitized.map((h) => ({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: h.text }],
    }));

    enregistrerEvenementLimite('ai_ip', ip);
    enregistrerEvenementLimite('ai_user', userIdPourLimite);

    let lastErr: unknown = null;
    for (let tentative = 0; tentative < 3; tentative += 1) {
      try {
        const chat = ai.chats.create({
          model: GEMINI_MODEL_ASSISTANT,
          config: {
            systemInstruction: contexte.systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
          history: geminiHistory,
        });
        const response = await chat.sendMessage({ message: question });
        const answer = (response.text || '').trim();
        if (!answer) {
          res.status(502).json({
            ok: false,
            code: 'GEMINI_EMPTY_RESPONSE',
            error: "Le modèle Gemini n'a renvoyé aucune réponse exploitable. Veuillez reformuler votre question.",
          });
          return;
        }
        res.json({
          ok: true,
          answer,
          model: GEMINI_MODEL_ASSISTANT,
          companyId: contexte.companyId,
          companyName: contexte.companyName,
          memberRole: contexte.memberRole,
          scope: contexte.portee,
          dateReference: contexte.dateReference,
          diagnostics: contexte.diagnostics,
          generatedAt: new Date().toISOString(),
        });
        return;
      } catch (err: any) {
        lastErr = err;
        const msg = String(err?.message || err || '');
        const statusCode = Number(err?.status || err?.code || 0);
        const estTransitoire =
          statusCode === 500 ||
          statusCode === 502 ||
          statusCode === 503 ||
          statusCode === 504 ||
          /ECONNRESET|ETIMEDOUT|fetch failed|UNAVAILABLE/i.test(msg);
        if (estTransitoire && tentative < 2) {
          await new Promise((r) => setTimeout(r, 400 * Math.pow(2, tentative)));
          continue;
        }
        break;
      }
    }

    const errMsg = String((lastErr as any)?.message || lastErr || '');
    const errStatus = Number((lastErr as any)?.status || 0);
    console.error('[assistant] Échec Gemini:', {
      status: errStatus,
      model: GEMINI_MODEL_ASSISTANT,
      message: errMsg.slice(0, 300),
    });
    if (
      errStatus === 400 ||
      errStatus === 401 ||
      errStatus === 403 ||
      /API_KEY_INVALID|PERMISSION_DENIED|UNAUTHENTICATED/i.test(errMsg)
    ) {
      res.status(502).json({
        ok: false,
        code: 'GEMINI_AUTH_ERROR',
        error:
          'Clé API Gemini invalide ou refusée. Vérifiez la variable GEMINI_API_KEY dans Settings > Secrets.',
      });
      return;
    }
    if (errStatus === 429 || /RESOURCE_EXHAUSTED/i.test(errMsg)) {
      res.status(429).json({
        ok: false,
        code: 'GEMINI_QUOTA_EXCEEDED',
        error: 'Le quota de requêtes Gemini est temporairement atteint. Veuillez réessayer dans un instant.',
      });
      return;
    }
    if (errStatus === 404 || /NOT_FOUND/i.test(errMsg)) {
      res.status(502).json({
        ok: false,
        code: 'GEMINI_MODEL_UNAVAILABLE',
        error: `Le modèle Gemini configuré (« ${GEMINI_MODEL_ASSISTANT} ») n'est pas disponible actuellement.`,
      });
      return;
    }
    res.status(502).json({
      ok: false,
      code: 'GEMINI_UPSTREAM_ERROR',
      error: "Impossible d'obtenir une réponse de l'assistant IA Gemini pour le moment.",
    });
  });

  // =========================================================================
  // PROXY SÉCURISÉ RECHERCHE PRODUITS EN LIGNE (DummyJSON + Open Food Facts)
  // =========================================================================
  const normaliserUrlImageExterneProduit = (raw: unknown): string | undefined => {
    if (typeof raw !== 'string') return undefined;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 1024) return undefined;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') return undefined;
      return parsed.toString();
    } catch {
      return undefined;
    }
  };

  const cleGs1ValideProxy = (code: string): boolean => {
    if (!/^\d+$/.test(code) || code.length < 2) return false;
    let somme = 0;
    const corps = code.slice(0, -1);
    for (let i = 0; i < corps.length; i += 1) {
      const chiffre = Number(corps[corps.length - 1 - i]);
      somme += chiffre * (i % 2 === 0 ? 3 : 1);
    }
    const attendue = (10 - (somme % 10)) % 10;
    return attendue === Number(code[code.length - 1]);
  };

  const detecterFormatCodeBarreProxy = (
    code: string
  ): 'EAN13' | 'UPC_A' | 'EAN8' | 'ITF14' | 'CODE128' | undefined => {
    if (!code) return undefined;
    if (/^\d{13}$/.test(code)) return cleGs1ValideProxy(code) ? 'EAN13' : 'CODE128';
    if (/^\d{12}$/.test(code)) return cleGs1ValideProxy(code) ? 'UPC_A' : 'CODE128';
    if (/^\d{8}$/.test(code)) return cleGs1ValideProxy(code) ? 'EAN8' : 'CODE128';
    if (/^\d{14}$/.test(code)) return cleGs1ValideProxy(code) ? 'ITF14' : 'CODE128';
    return 'CODE128';
  };

  const fetchJsonExterneAvecTimeout = async (url: string, timeoutMs = 6000) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        method: 'GET',
        headers: {
          'User-Agent': 'ClairLivre/1.0 (https://www.clairlivre.com)',
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      if (!resp.ok) return null;
      return (await resp.json()) as Record<string, any>;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const normaliserProduitOpenFoodFacts = (item: Record<string, any>) => {
    const name = String(
      item.product_name_fr ||
        item.product_name ||
        item.generic_name_fr ||
        item.generic_name ||
        ''
    ).trim();
    if (!name) return null;
    const code = String(item.code || '')
      .replace(/[\s-]+/g, '')
      .trim();
    const brandRaw = String(item.brands || '').split(',')[0] || '';
    const catRaw = String(item.categories || '').split(',')[0] || '';
    const imageUrl =
      normaliserUrlImageExterneProduit(item.image_front_url) ||
      normaliserUrlImageExterneProduit(item.image_front_small_url) ||
      normaliserUrlImageExterneProduit(item.image_url);
    return {
      id: `off_${code || name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32)}`,
      source: 'Open Food Facts' as const,
      name: name.slice(0, 240),
      brand: brandRaw.trim().slice(0, 120) || undefined,
      category: catRaw.replace(/^[a-z]{2}:/i, '').trim().slice(0, 120) || undefined,
      imageUrl,
      barcode: code || undefined,
      barcodeFormat: detecterFormatCodeBarreProxy(code),
      priceUsd: undefined as number | undefined,
    };
  };

  const normaliserProduitDummyJson = (item: Record<string, any>) => {
    const name = String(item.title || '').trim();
    if (!name) return null;
    const rawMeta = (item.meta && typeof item.meta === 'object' ? item.meta : {}) as Record<
      string,
      any
    >;
    const barcode = String(rawMeta.barcode || '')
      .replace(/[\s-]+/g, '')
      .trim();
    const priceNum = Number(item.price);
    const imageUrl =
      normaliserUrlImageExterneProduit(item.thumbnail) ||
      (Array.isArray(item.images) ? normaliserUrlImageExterneProduit(item.images[0]) : undefined);
    return {
      id: `dj_${String(item.id || name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24))}`,
      source: 'DummyJSON' as const,
      name: name.slice(0, 240),
      brand: String(item.brand || '').trim().slice(0, 120) || undefined,
      category: String(item.category || '').trim().slice(0, 120) || undefined,
      imageUrl,
      barcode: barcode || undefined,
      barcodeFormat: detecterFormatCodeBarreProxy(barcode),
      priceUsd: Number.isFinite(priceNum) && priceNum > 0 ? priceNum : undefined,
    };
  };

  app.get('/api/products/search', async (req: Request, res: Response) => {
    const q = String(req.query.q ?? '').trim();
    if (q.length < 2 || q.length > 120) {
      res.status(400).json({
        ok: false,
        error: 'Veuillez saisir un terme de recherche de 2 à 120 caractères.',
        results: [],
      });
      return;
    }

    const urlDummy = `https://dummyjson.com/products/search?q=${encodeURIComponent(q)}&limit=8`;
    const paramsOff = new URLSearchParams({
      search_terms: q,
      search_simple: '1',
      action: 'process',
      json: '1',
      page_size: '8',
      fields:
        'code,product_name,product_name_fr,generic_name,generic_name_fr,brands,categories,image_front_small_url,image_front_url,image_url',
    });
    const urlOff = `https://world.openfoodfacts.org/cgi/search.pl?${paramsOff.toString()}`;

    const [resDummy, resOff] = await Promise.allSettled([
      fetchJsonExterneAvecTimeout(urlDummy, 6000),
      fetchJsonExterneAvecTimeout(urlOff, 6000),
    ]);

    const warnings: string[] = [];
    const results: Array<{
      id: string;
      source: 'Open Food Facts' | 'DummyJSON';
      name: string;
      brand?: string;
      category?: string;
      imageUrl?: string;
      barcode?: string;
      barcodeFormat?: 'EAN13' | 'UPC_A' | 'EAN8' | 'ITF14' | 'CODE128';
      priceUsd?: number;
    }> = [];
    const seen = new Set<string>();

    const ajouterResultat = (prod: (typeof results)[number] | null) => {
      if (!prod) return;
      const key = prod.barcode ? `bc:${prod.barcode}` : `nm:${prod.name.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      results.push(prod);
    };

    if (resDummy.status === 'fulfilled' && resDummy.value && Array.isArray(resDummy.value.products)) {
      for (const item of resDummy.value.products) {
        if (item && typeof item === 'object') {
          ajouterResultat(normaliserProduitDummyJson(item));
        }
      }
    } else {
      warnings.push('DummyJSON temporairement indisponible.');
    }

    if (resOff.status === 'fulfilled' && resOff.value && Array.isArray(resOff.value.products)) {
      for (const item of resOff.value.products) {
        if (item && typeof item === 'object') {
          ajouterResultat(normaliserProduitOpenFoodFacts(item));
        }
      }
    } else {
      warnings.push('Open Food Facts temporairement indisponible.');
    }

    res.json({ ok: true, query: q, results: results.slice(0, 16), warnings });
  });

  app.get('/api/products/barcode/:code', async (req: Request, res: Response) => {
    const code = String(req.params.code ?? '').replace(/[\s-]+/g, '').trim();
    if (!/^\d{8,14}$/.test(code)) {
      res.status(400).json({
        ok: false,
        error: 'Le code-barres doit contenir entre 8 et 14 chiffres.',
      });
      return;
    }

    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(
      code
    )}.json?fields=code,product_name,product_name_fr,generic_name,generic_name_fr,brands,categories,image_front_small_url,image_front_url,image_url`;
    const data = await fetchJsonExterneAvecTimeout(url, 6000);
    if (!data) {
      res.status(502).json({
        ok: false,
        error: 'Impossible de joindre Open Food Facts pour le moment.',
      });
      return;
    }
    if (data.status !== 1 || !data.product || typeof data.product !== 'object') {
      res.status(404).json({
        ok: false,
        error: `Aucun produit trouvé pour le code-barres ${code}.`,
      });
      return;
    }
    const product = normaliserProduitOpenFoodFacts({ ...data.product, code });
    if (!product) {
      res.status(404).json({
        ok: false,
        error: `Fiche produit incomplète pour le code-barres ${code}.`,
      });
      return;
    }
    res.json({ ok: true, product });
  });

  if (DJANGO_API_TARGET) {
    app.use('/api/v1', proxyVersDjango);
  } else {
    app.get('/api/v1/geo-defaults/', async (req: Request, res: Response) => {
      const seed = await obtenirSeedModule();
      res.json(resoudreContexteGeoRequete(req, seed));
    });

    app.get('/api/v1/sante/', (_req: Request, res: Response) => {
      res.json({
        service: 'clairlivre-api',
        mode: 'express-local-persist',
        statut: 'ok',
        mysqlReadyViaDjango: true,
      });
    });

    const gererCreationDemandeContact = (req: Request, res: Response) => {
      const ip = extraireIpCliente(req);
      const limIp = verifierLimiteDebit('contact_ip', ip, CONTACT_RATE_LIMIT_IP_15M);
      if (!limIp.ok) {
        res.setHeader('Retry-After', String(limIp.retryAfterSeconds));
        res.status(429).json({
          ok: false,
          error: 'Trop de demandes envoyées depuis cette adresse. Veuillez patienter avant de réessayer.',
          retryAfterSeconds: limIp.retryAfterSeconds,
        });
        return;
      }

      const corps = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const nom = String(corps.name ?? corps.fullName ?? corps.nom ?? '').trim();
      const courriel = String(corps.email ?? corps.courriel ?? '').trim().toLowerCase();
      const secteur = String(corps.sector ?? corps.sectorLabel ?? corps.secteur ?? 'autre').trim();
      const message = String(corps.message ?? '').trim();
      const langueBrute = String(corps.language ?? corps.langue ?? 'fr').trim().toLowerCase();
      const langue = ['fr', 'en', 'ht', 'es'].includes(langueBrute) ? langueBrute : 'fr';

      if (!nom || nom.length < 2 || nom.length > 160) {
        res.status(400).json({
          ok: false,
          error: 'Veuillez indiquer un nom complet valide (2 à 160 caractères).',
        });
        return;
      }
      if (!courriel || courriel.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(courriel)) {
        res.status(400).json({
          ok: false,
          error: 'Veuillez renseigner une adresse courriel professionnelle valide.',
        });
        return;
      }
      if (secteur.length > 120) {
        res.status(400).json({
          ok: false,
          error: "Le secteur d'activité est trop long (120 caractères maximum).",
        });
        return;
      }
      if (message.length > 2000) {
        res.status(400).json({
          ok: false,
          error: 'Le message ne peut pas dépasser 2 000 caractères.',
        });
        return;
      }

      enregistrerEvenementLimite('contact_ip', ip);
      const entree: DemandeContactLocale = {
        id: `cnt-${crypto.randomUUID().slice(0, 12)}`,
        name: nom,
        email: courriel,
        sector: secteur || 'autre',
        message,
        language: langue,
        status: 'nouvelle',
        sourceIp: ip,
        emailNotified: false,
        createdAt: new Date().toISOString(),
      };
      const liste = chargerDemandesContactLocales();
      liste.unshift(entree);
      sauvegarderDemandesContactLocales(liste);

      res.status(201).json({
        ok: true,
        id: entree.id,
        createdAt: entree.createdAt,
        emailNotified: false,
        message: 'Votre demande de présentation guidée a bien été enregistrée.',
      });
    };

    const gererListeDemandesContact = (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      if (!session.isSuperuser) {
        res.status(403).json({ detail: 'Réservé au superutilisateur de la plateforme.' });
        return;
      }
      res.json({ ok: true, results: chargerDemandesContactLocales() });
    };

    app.post('/api/v1/contact/demandes/', gererCreationDemandeContact);
    app.post('/api/v1/noyau/contact/demandes/', gererCreationDemandeContact);
    app.get('/api/v1/contact/demandes/', gererListeDemandesContact);
    app.get('/api/v1/noyau/contact/demandes/', gererListeDemandesContact);

    app.get('/api/v1/noyau/plateforme/', async (_req: Request, res: Response) => {
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      res.json({ ...seed.CONFIG_PLATEFORME_DEFAUT, ...(ws.platform || {}) });
    });

    const majConfigPlateforme = async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      if (!session.isSuperuser) {
        res.status(403).json({
          detail:
            'Accès refusé : seuls les super-administrateurs de la plateforme peuvent modifier la configuration globale.',
        });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      ws.platform = { ...seed.CONFIG_PLATEFORME_DEFAUT, ...(ws.platform || {}), ...(req.body || {}) };
      sauvegarderEspaceServeur(ws);
      res.json(ws.platform);
    };
    app.patch('/api/v1/noyau/plateforme/', majConfigPlateforme);
    app.put('/api/v1/noyau/plateforme/', majConfigPlateforme);
    app.post('/api/v1/noyau/plateforme/', majConfigPlateforme);

    app.get('/api/v1/noyau/annonces-actives/', async (_req: Request, res: Response) => {
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      assurerStructuresPlateforme(ws);
      const cfg = { ...seed.CONFIG_PLATEFORME_DEFAUT, ...(ws.platform || {}) } as any;
      const annonces = (ws.platformAnnouncements || [])
        .filter((a: any) => a.isActive && a.showBanner)
        .slice(0, 5);
      res.json({
        ok: true,
        maintenanceMode: Boolean(cfg.maintenanceMode),
        maintenanceNotice: String(cfg.maintenanceNotice || ''),
        announcements: annonces,
      });
    });

    app.get('/api/v1/noyau/plateforme-admin/apercu/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'overview')) {
        res.status(403).json({ detail: 'Accès réservé au personnel habilité de la plateforme.' });
        return;
      }
      assurerStructuresPlateforme(ws);
      const seed = await obtenirSeedModule();
      const plans = seed.obtenirCataloguePlans(ws.plans);
      const periodRaw = String(req.query.period || 'week').trim().toLowerCase();
      const period = periodRaw === 'day' || periodRaw === 'month' ? periodRaw : 'week';

      const companies = (Object.values(ws.companies || {}) as any[])
        .map((c) => construireResumeEntreprisePlateforme(c, seed, plans))
        .sort((a, b) =>
          comparerDatesChronoDescServeur(a.createdAt, b.createdAt, a.name.localeCompare(b.name))
        );
      const users = construireUtilisateursGlobauxPlateforme(ws);
      const { kpis, analytics } = calculerKpisEtAnalytiqueExpress(companies, users, period);

      const paymentQueue = companies
        .flatMap((c: any) => c.payments || [])
        .filter((p: any) => p.status === 'EN_ATTENTE' || p.status === 'EN_VERIFICATION')
        .sort((a: any, b: any) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

      const sessionsObj = chargerSessions();
      const activeSessions = Object.values(sessionsObj)
        .map((s) => ({
          id: s.id,
          userId: s.userId,
          userEmail: s.userEmail || s.userName,
          userName: s.userName,
          ipAddress: s.ipAddress || '',
          userAgent: s.userAgent || '',
          isActive: true,
          lastSeenAt: s.lastSeenAt || s.createdAt,
          createdAt: s.createdAt,
        }))
        .sort((a, b) => String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || '')))
        .slice(0, 50);

      const totalStorageBytes = companies.reduce(
        (acc: number, c: any) => acc + Number(c.usageMetrics?.storageBytes || 0),
        0
      );
      const cfg = { ...seed.CONFIG_PLATEFORME_DEFAUT, ...(ws.platform || {}) } as any;

      res.json({
        ok: true,
        currentActorRole: trouverRolePlateformeSession(ws, session),
        kpis,
        analytics,
        platform: cfg,
        plans,
        companies,
        users,
        paymentQueue,
        auditLogs: (ws.platformAuditLogs || []).slice(0, 100),
        coupons: ws.platformCoupons || [],
        featureFlags: ws.platformFeatureFlags || [],
        tickets: (ws.platformTickets || []).slice(0, 60),
        announcements: (ws.platformAnnouncements || []).slice(0, 30),
        gdprRequests: (ws.platformGdprRequests || []).slice(0, 40),
        emailTemplates: ws.platformEmailTemplates || [],
        exceptionalAccesses: (ws.platformExceptionalAccesses || []).slice(0, 40),
        security: {
          activeSessions,
          failedLogins: (ws.platformFailedLogins || []).slice(0, 50),
          requirePlatform2fa: Boolean(cfg.requirePlatform2fa !== false),
        },
        health: {
          status: 'ok',
          databaseEngine: 'Express / Snapshot JSON',
          failedJobsCount: 0,
          unsentEmailsCount: 0,
          recentErrorsCount: (ws.platformFailedLogins || []).length,
          totalStorageBytes,
          integrations: [
            { name: 'Moteur API Express', status: 'ok', detail: 'Actif' },
            { name: 'Passerelle MonCash / NatCash', status: 'ok', detail: 'Preuves manuelles & webhook' },
            { name: 'Journal d’audit immuable', status: 'ok', detail: `${(ws.platformAuditLogs || []).length} événement(s)` },
          ],
          checkedAt: new Date().toISOString(),
        },
      });
    });

    app.patch('/api/v1/noyau/plateforme-admin/entreprises/:companyId/abonnement/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'subscriptions_manage')) {
        res.status(403).json({ detail: 'Accès réservé au superutilisateur ou rôle Finance.' });
        return;
      }
      const seed = await obtenirSeedModule();
      const companyId = String(req.params.companyId || '').trim();
      const comp = ws.companies?.[companyId];
      if (!comp) {
        res.status(404).json({ detail: 'Entreprise introuvable.' });
        return;
      }
      const body = req.body || {};
      let raison = String(body.reason || '').trim();
      if (!raison) {
        res.status(400).json({ detail: 'Un motif administratif est obligatoire pour appliquer une modification.' });
        return;
      }

      const plans = seed.obtenirCataloguePlans(ws.plans);
      const maintenantIso = new Date().toISOString();
      const actionEntreprise = String(body.action || '').trim().toLowerCase();

      if (actionEntreprise === 'suspend') {
        comp.isSuspended = true;
        comp.suspendedAt = maintenantIso;
        comp.suspensionReason = raison.slice(0, 500);
        if (comp.subscription) {
          const prevSt = comp.subscription.status;
          comp.subscription.status = 'suspendu';
          comp.subscription.updatedAt = maintenantIso;
          comp.subscriptionHistory = [
            {
              id: seed.identifiantSuivantMoteur('subh'),
              companyId,
              subscriptionId: comp.subscription.id,
              action: 'suspension_admin',
              previousPlanCode: comp.subscription.planCode,
              newPlanCode: comp.subscription.planCode,
              previousStatus: prevSt,
              newStatus: 'suspendu',
              previousCycle: comp.subscription.billingCycle,
              newCycle: comp.subscription.billingCycle,
              amountCents: 0,
              currency: comp.subscription.currencySnapshot,
              actorUserId: session.userId,
              actorName: session.userName,
              reason: raison,
              createdAt: maintenantIso,
            },
            ...(comp.subscriptionHistory || []),
          ];
        }
        enregistrerAuditPlateformeExpress(ws, req, session, {
          action: 'entreprise_suspendue',
          targetType: 'Entreprise',
          targetId: companyId,
          targetLabel: comp.settings.name,
          companyId,
          companyName: comp.settings.name,
          reason: raison,
        });
        sauvegarderEspaceServeur(ws);
        res.json({ ok: true, company: construireResumeEntreprisePlateforme(comp, seed, plans) });
        return;
      }

      if (actionEntreprise === 'reactivate') {
        comp.isSuspended = false;
        comp.suspendedAt = null;
        comp.suspensionReason = '';
        if (comp.subscription && comp.subscription.status === 'suspendu') {
          const prevSt = comp.subscription.status;
          const hasPaid = (comp.payments || []).some((p: any) => p.status === 'REUSSI');
          if (comp.subscription.planCode === 'gratuit_limite') {
            comp.subscription.status = 'gratuit';
          } else if (comp.subscription.trialEndAt && comp.subscription.trialEndAt > maintenantIso) {
            comp.subscription.status = 'essai';
          } else if (hasPaid && comp.subscription.currentPeriodEnd && comp.subscription.currentPeriodEnd > maintenantIso) {
            comp.subscription.status = 'actif';
          } else {
            comp.subscription.status = 'expire';
          }
          comp.subscription.updatedAt = maintenantIso;
          comp.subscriptionHistory = [
            {
              id: seed.identifiantSuivantMoteur('subh'),
              companyId,
              subscriptionId: comp.subscription.id,
              action: 'reactivation_admin',
              previousPlanCode: comp.subscription.planCode,
              newPlanCode: comp.subscription.planCode,
              previousStatus: prevSt,
              newStatus: comp.subscription.status,
              previousCycle: comp.subscription.billingCycle,
              newCycle: comp.subscription.billingCycle,
              amountCents: 0,
              currency: comp.subscription.currencySnapshot,
              actorUserId: session.userId,
              actorName: session.userName,
              reason: raison,
              createdAt: maintenantIso,
            },
            ...(comp.subscriptionHistory || []),
          ];
        }
        enregistrerAuditPlateformeExpress(ws, req, session, {
          action: 'entreprise_reactivee',
          targetType: 'Entreprise',
          targetId: companyId,
          targetLabel: comp.settings.name,
          companyId,
          companyName: comp.settings.name,
          reason: raison,
        });
        sauvegarderEspaceServeur(ws);
        res.json({ ok: true, company: construireResumeEntreprisePlateforme(comp, seed, plans) });
        return;
      }

      if (actionEntreprise === 'soft_delete') {
        const confirmation = String(body.confirmCompanyName || '').trim();
        if (confirmation !== comp.settings.name) {
          res.status(400).json({ detail: "Confirmation invalide : saisissez exactement le nom de l'entreprise." });
          return;
        }
        const retention = Number((ws.platform || {}).dataRetentionDays || 30);
        comp.isDeleted = true;
        comp.deletedAt = maintenantIso;
        comp.deletionScheduledPurgeAt = seed.ajouterJoursIso(maintenantIso, retention);
        comp.deletionReason = raison.slice(0, 500);
        comp.deletedById = session.userId;
        enregistrerAuditPlateformeExpress(ws, req, session, {
          action: 'entreprise_suppression_logique',
          targetType: 'Entreprise',
          targetId: companyId,
          targetLabel: comp.settings.name,
          companyId,
          companyName: comp.settings.name,
          reason: raison,
        });
        sauvegarderEspaceServeur(ws);
        res.json({ ok: true, company: construireResumeEntreprisePlateforme(comp, seed, plans) });
        return;
      }

      if (actionEntreprise === 'restore') {
        comp.isDeleted = false;
        comp.deletedAt = null;
        comp.deletionScheduledPurgeAt = null;
        comp.deletionReason = '';
        comp.deletedById = '';
        enregistrerAuditPlateformeExpress(ws, req, session, {
          action: 'entreprise_restauree',
          targetType: 'Entreprise',
          targetId: companyId,
          targetLabel: comp.settings.name,
          companyId,
          companyName: comp.settings.name,
          reason: raison,
        });
        sauvegarderEspaceServeur(ws);
        res.json({ ok: true, company: construireResumeEntreprisePlateforme(comp, seed, plans) });
        return;
      }

      let sub = comp.subscription;
      if (!sub) {
        const planDefaut = seed.trouverPlanParCode(plans, 'pro');
        const init = seed.creerAbonnementInitial({
          companyId,
          plan: planDefaut,
          devis: seed.calculerDevisSouscription({ plan: planDefaut, modality: 'essai', billingCycle: 'mensuel' }).devis,
          actorUserId: session.userId,
          actorName: session.userName,
        });
        sub = init.subscription;
      }

      const ancienPlan = sub.planCode;
      const ancienStatut = sub.status;
      const ancienCycle = sub.billingCycle;

      if (body.extendTrialDays !== undefined && body.extendTrialDays !== null && String(body.extendTrialDays).trim() !== '') {
        if (sub.status !== 'essai' && body.status !== 'essai') {
          res.status(400).json({
            detail: "La prolongation d'essai n'est autorisée que lorsque l'abonnement est en statut « Essai gratuit ».",
          });
          return;
        }
        const jours = Number(body.extendTrialDays);
        if (!Number.isInteger(jours) || jours <= 0 || jours > 365) {
          res.status(400).json({ detail: 'La prolongation doit être un entier compris entre 1 et 365 jours.' });
          return;
        }
        const base = sub.trialEndAt && sub.trialEndAt > maintenantIso ? sub.trialEndAt : maintenantIso;
        const nouvelleFin = seed.ajouterJoursIso(base, jours);
        sub.status = 'essai';
        sub.modality = 'essai';
        sub.hasUsedTrial = true;
        if (!sub.trialStartAt) sub.trialStartAt = maintenantIso;
        if (!sub.trialUsedAt) sub.trialUsedAt = sub.trialStartAt;
        sub.trialEndAt = nouvelleFin;
        sub.currentPeriodEnd = nouvelleFin;
        sub.nextBillingAt = nouvelleFin;
        const ownerExt = obtenirProprietaireEntreprise(comp);
        enregistrerEssaiDansRegistre(ws, seed, {
          companyId: comp.settings?.id,
          userId: ownerExt?.id,
          email: ownerExt?.email,
          phoneE164: ownerExt?.phoneE164,
          googleSub: ownerExt?.googleSub,
          nif: comp.settings?.nif,
          planCode: sub.planCode,
          usedAt: sub.trialUsedAt,
        });
      }

      if (body.planCode) {
        const planCible = plans.find((p: any) => String(p.code).toLowerCase() === String(body.planCode).trim().toLowerCase());
        if (!planCible) {
          res.status(400).json({ detail: 'Forfait introuvable.' });
          return;
        }
        const cycleParam = String(body.billingCycle || body.billing_cycle || '').trim().toLowerCase();
        const nextCycle = planCible.isFree
          ? 'aucun'
          : cycleParam === 'mensuel' || cycleParam === 'annuel'
            ? cycleParam
            : sub.billingCycle === 'aucun'
              ? 'mensuel'
              : sub.billingCycle;
        sub = {
          ...sub,
          planCode: planCible.code,
          planNameSnapshot: planCible.name,
          currencySnapshot: planCible.currency,
          billingCycle: nextCycle,
          unitPriceCentsSnapshot: planCible.isFree
            ? 0
            : nextCycle === 'annuel'
              ? planCible.annualPriceCents
              : planCible.monthlyPriceCents,
          ...(planCible.isFree ? { modality: 'gratuit' } : {}),
        };
      }

      const statutsAutorises = new Set(['gratuit', 'essai', 'en_attente_paiement', 'actif', 'suspendu', 'expire', 'annule']);
      if (body.status) {
        const st = String(body.status).trim();
        if (!statutsAutorises.has(st)) {
          res.status(400).json({ detail: 'Statut d’abonnement invalide.' });
          return;
        }
        if (st === 'actif' && sub.planCode !== 'gratuit_limite') {
          const aPaiementReussi = (comp.payments || []).some((p: any) => p.status === 'REUSSI');
          const commercialReason = String(body.commercialJustification || '').trim();
          if (
            !aPaiementReussi &&
            !commercialReason &&
            !raison.toLowerCase().includes('commercial') &&
            !raison.toLowerCase().includes('hors plateforme')
          ) {
            res.status(400).json({
              detail:
                'Passage en Actif payant sans paiement validé : sélectionnez une justification (geste commercial ou paiement reçu hors plateforme).',
            });
            return;
          }
          if (commercialReason) {
            raison = `[${commercialReason}] ${raison}`;
          }
        }
        sub.status = st;
        if (st === 'gratuit') {
          sub.modality = 'gratuit';
          sub.billingCycle = 'aucun';
          comp.isSuspended = false;
        } else if (st === 'essai') {
          sub.modality = 'essai';
          sub.hasUsedTrial = true;
          if (!sub.trialStartAt) sub.trialStartAt = maintenantIso;
          if (!sub.trialUsedAt) sub.trialUsedAt = sub.trialStartAt;
          if (!sub.trialEndAt || sub.trialEndAt < maintenantIso) {
            sub.trialEndAt = seed.ajouterJoursIso(maintenantIso, sub.trialDaysSnapshot || 30);
            sub.currentPeriodEnd = sub.trialEndAt;
          }
          const ownerSt = obtenirProprietaireEntreprise(comp);
          enregistrerEssaiDansRegistre(ws, seed, {
            companyId: comp.settings?.id,
            userId: ownerSt?.id,
            email: ownerSt?.email,
            phoneE164: ownerSt?.phoneE164,
            googleSub: ownerSt?.googleSub,
            nif: comp.settings?.nif,
            planCode: sub.planCode,
            usedAt: sub.trialUsedAt,
          });
          comp.isSuspended = false;
        } else if (st === 'en_attente_paiement') {
          sub.modality = 'achat';
          if (sub.billingCycle === 'aucun') sub.billingCycle = 'mensuel';
          sub.cancelledAt = null;
          sub.autoRenew = false;
        } else if (st === 'actif') {
          sub.modality = 'achat';
          if (sub.billingCycle === 'aucun') sub.billingCycle = 'mensuel';
          const mois = sub.billingCycle === 'annuel' ? 12 : 1;
          const fin = seed.ajouterMoisIso(maintenantIso, mois);
          sub.currentPeriodStart = maintenantIso;
          if (!sub.currentPeriodEnd || sub.currentPeriodEnd < maintenantIso || ancienCycle !== sub.billingCycle) {
            sub.currentPeriodEnd = fin;
          }
          sub.nextBillingAt = sub.currentPeriodEnd;
          sub.cancelledAt = null;
          comp.isSuspended = false;
        } else if (st === 'suspendu') {
          comp.isSuspended = true;
          comp.suspendedAt = maintenantIso;
          comp.suspensionReason = raison.slice(0, 500);
        } else if (st === 'annule') {
          sub.cancelledAt = maintenantIso;
          sub.autoRenew = false;
        }
      }

      sub.updatedAt = maintenantIso;
      comp.subscription = sub;

      comp.subscriptionHistory = [
        {
          id: seed.identifiantSuivantMoteur('subh'),
          companyId,
          subscriptionId: sub.id,
          action: 'admin_plateforme',
          previousPlanCode: ancienPlan,
          newPlanCode: sub.planCode,
          previousStatus: ancienStatut,
          newStatus: sub.status,
          previousCycle: ancienCycle,
          newCycle: sub.billingCycle,
          amountCents: sub.unitPriceCentsSnapshot || 0,
          currency: sub.currencySnapshot || String(ws.platform?.defaultCurrency || 'USD'),
          actorUserId: session.userId,
          actorName: session.userName,
          reason: raison,
          createdAt: maintenantIso,
        },
        ...(comp.subscriptionHistory || []),
      ];
      comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs || [], {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: maintenantIso,
        userId: session.userId,
        userName: session.userName,
        userRole: trouverRolePlateformeSession(ws, session) || 'Superutilisateur plateforme',
        action: 'modification',
        entityType: 'Abonnement plateforme',
        entityId: sub.id,
        entityLabel: comp.settings.name,
        afterSummary: `${sub.planCode} · ${sub.status} (${raison})`,
      });
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: 'abonnement_modifie',
        targetType: 'AbonnementEntreprise',
        targetId: sub.id,
        targetLabel: `${comp.settings.name} (${sub.planCode})`,
        companyId,
        companyName: comp.settings.name,
        reason: raison,
        metadata: {
          previousPlan: ancienPlan,
          newPlan: sub.planCode,
          previousStatus: ancienStatut,
          newStatus: sub.status,
        },
      });
      sauvegarderEspaceServeur(ws);
      res.json({ ok: true, company: construireResumeEntreprisePlateforme(comp, seed, plans) });
    });

    app.post('/api/v1/noyau/plateforme-admin/entreprises/:companyId/proprietaire/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      if (!session.isSuperuser) {
        res.status(403).json({ detail: 'Accès réservé au superutilisateur de la plateforme.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const companyId = String(req.params.companyId || '').trim();
      const comp = ws.companies?.[companyId];
      if (!comp) {
        res.status(404).json({ detail: 'Entreprise introuvable.' });
        return;
      }
      const body = req.body || {};
      const action = String(body.action || '').trim().toLowerCase();
      const email = String(body.email || '').trim().toLowerCase();
      const name = String(body.name || email || '').trim();
      const reason = String(body.reason || '').trim();
      if (!reason) {
        res.status(400).json({ detail: 'Un motif administratif est obligatoire.' });
        return;
      }
      const plans = seed.obtenirCataloguePlans(ws.plans);
      const maintenant = new Date().toISOString();

      if (action === 'invite') {
        if (!email || !email.includes('@')) {
          res.status(400).json({ detail: "Adresse e-mail valide requise pour l'invitation." });
          return;
        }
        const code = `INV-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        comp.invitations = comp.invitations || [];
        comp.invitations.unshift({
          id: seed.identifiantSuivantMoteur('inv'),
          code,
          email,
          recipientName: name || email,
          role: 'Propriétaire',
          companyId,
          companyName: comp.settings.name,
          invitedByName: session.userName,
          createdAt: maintenant,
          expiresAt: seed.ajouterJoursIso(maintenant, 14),
          status: 'en_attente',
        });
        enregistrerAuditPlateformeExpress(ws, req, session, {
          action: 'proprietaire_invite',
          targetType: 'Entreprise',
          targetId: companyId,
          targetLabel: `${comp.settings.name} -> ${email}`,
          companyId,
          companyName: comp.settings.name,
          reason,
          metadata: { inviteCode: code },
        });
        sauvegarderEspaceServeur(ws);
        res.json({ ok: true, inviteCode: code, company: construireResumeEntreprisePlateforme(comp, seed, plans) });
        return;
      }

      if (action === 'transfer') {
        const targetUserId = String(body.targetUserId || '').trim();
        let userSource: any = null;
        for (const c of Object.values(ws.companies || {}) as any[]) {
          const m = (c.users || []).find(
            (u: any) => (targetUserId && u.id === targetUserId) || (email && String(u.email || '').toLowerCase() === email)
          );
          if (m) {
            userSource = m;
            break;
          }
        }
        if (!userSource) {
          res.status(404).json({ detail: 'Utilisateur cible introuvable.' });
          return;
        }
        comp.users = (comp.users || []).map((u: any) =>
          u.role === 'Propriétaire' ? { ...u, role: 'Administrateur' } : u
        );
        const dejaMembre = comp.users.find((u: any) => u.id === userSource.id || String(u.email || '').toLowerCase() === String(userSource.email || '').toLowerCase());
        if (dejaMembre) {
          dejaMembre.role = 'Propriétaire';
          dejaMembre.isActive = true;
        } else {
          comp.users.push({ ...userSource, role: 'Propriétaire', isActive: true });
        }
        enregistrerAuditPlateformeExpress(ws, req, session, {
          action: 'propriete_transferee',
          targetType: 'Entreprise',
          targetId: companyId,
          targetLabel: `${comp.settings.name} -> ${userSource.email}`,
          companyId,
          companyName: comp.settings.name,
          reason,
        });
        sauvegarderEspaceServeur(ws);
        res.json({ ok: true, company: construireResumeEntreprisePlateforme(comp, seed, plans) });
        return;
      }

      res.status(400).json({ detail: 'Action invalide (invite ou transfer).' });
    });

    app.post('/api/v1/noyau/plateforme-admin/entreprises/:companyId/relancer/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'overview')) {
        res.status(403).json({ detail: 'Accès refusé.' });
        return;
      }
      const comp = ws.companies?.[String(req.params.companyId || '').trim()];
      if (!comp) {
        res.status(404).json({ detail: 'Entreprise introuvable.' });
        return;
      }
      const owners = (comp.users || []).filter((u: any) => u.isActive && u.role === 'Propriétaire' && u.email);
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: 'relance_email_envoyee',
        targetType: 'Entreprise',
        targetId: comp.settings.id,
        targetLabel: comp.settings.name,
        companyId: comp.settings.id,
        companyName: comp.settings.name,
        reason: String(req.body?.reason || 'Relance échéance essai / paiement'),
        metadata: { emailsSent: owners.length },
      });
      sauvegarderEspaceServeur(ws);
      res.json({ ok: true, emailsSent: owners.length });
    });

    app.post('/api/v1/noyau/plateforme-admin/entreprises/actions-groupees/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      if (!session.isSuperuser) {
        res.status(403).json({ detail: 'Accès réservé au superutilisateur.' });
        return;
      }
      const body = req.body || {};
      const companyIds = Array.isArray(body.companyIds) ? body.companyIds : [];
      const action = String(body.action || '').trim().toLowerCase();
      const reason = String(body.reason || '').trim();
      if (companyIds.length === 0) {
        res.status(400).json({ detail: 'Sélectionnez au moins une entreprise.' });
        return;
      }
      if (!reason) {
        res.status(400).json({ detail: 'Un motif administratif est obligatoire pour une action groupée.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const maintenant = new Date().toISOString();
      let processedCount = 0;
      let emailsSent = 0;

      for (const cid of companyIds) {
        const comp = ws.companies?.[cid];
        if (!comp) continue;
        processedCount += 1;
        if (action === 'send_reminder') {
          const owners = (comp.users || []).filter((u: any) => u.isActive && u.role === 'Propriétaire' && u.email);
          emailsSent += owners.length;
        } else if (action === 'change_status' && body.status && comp.subscription) {
          const prev = comp.subscription.status;
          comp.subscription.status = String(body.status);
          comp.subscription.updatedAt = maintenant;
          if (body.status === 'suspendu') {
            comp.isSuspended = true;
            comp.suspendedAt = maintenant;
            comp.suspensionReason = reason.slice(0, 500);
          }
          comp.subscriptionHistory = [
            {
              id: seed.identifiantSuivantMoteur('subh'),
              companyId: cid,
              subscriptionId: comp.subscription.id,
              action: 'action_groupee_statut',
              previousPlanCode: comp.subscription.planCode,
              newPlanCode: comp.subscription.planCode,
              previousStatus: prev,
              newStatus: comp.subscription.status,
              previousCycle: comp.subscription.billingCycle,
              newCycle: comp.subscription.billingCycle,
              amountCents: 0,
              currency: comp.subscription.currencySnapshot,
              actorUserId: session.userId,
              actorName: session.userName,
              reason,
              createdAt: maintenant,
            },
            ...(comp.subscriptionHistory || []),
          ];
        }
      }
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: action === 'send_reminder' ? 'action_groupee_relance' : 'action_groupee_statut',
        targetType: 'Entreprises',
        targetLabel: `${processedCount} entreprise(s)`,
        reason,
        metadata: { companyIds, emailsSent },
      });
      sauvegarderEspaceServeur(ws);
      res.json({ ok: true, processedCount, emailsSent });
    });

    app.get('/api/v1/noyau/plateforme-admin/entreprises/export-csv/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'companies_read')) {
        res.status(403).json({ detail: 'Accès refusé.' });
        return;
      }
      const seed = await obtenirSeedModule();
      const plans = seed.obtenirCataloguePlans(ws.plans);
      const companies = (Object.values(ws.companies || {}) as any[])
        .map((c) => construireResumeEntreprisePlateforme(c, seed, plans))
        .sort((a, b) => comparerDatesChronoDescServeur(a.createdAt, b.createdAt, a.name.localeCompare(b.name)));

      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lignes = [
        [
          'ID',
          'Nom entreprise',
          'Secteur',
          'Pays',
          'Ville',
          'Devise',
          'Proprietaire',
          'Email proprietaire',
          'Membres actifs',
          'Forfait',
          'Cycle',
          'Statut abonnement',
          'Echeance / Fin essai',
          'Onboarding (x/3)',
          'Anomalies',
          'Creation',
          'Derniere activite',
        ]
          .map(esc)
          .join(','),
      ];
      for (const c of companies) {
        const sub = c.subscription || {};
        const ob = c.onboardingCounters || { completedCount: 0, totalSteps: 3 };
        const anoms = (c.anomalies || []).map((a: any) => a.label).join(', ');
        lignes.push(
          [
            c.id,
            c.name,
            c.sector,
            c.country || c.countryCode,
            c.city,
            c.primaryCurrency,
            c.ownerName || '',
            c.ownerEmail || '',
            c.membersCount,
            sub.planNameSnapshot || sub.planCode || '',
            sub.billingCycle || '',
            sub.status || '',
            sub.currentPeriodEnd || sub.trialEndAt || '',
            `${ob.completedCount}/${ob.totalSteps}`,
            anoms,
            c.createdAt || '',
            c.lastActivityAt || '',
          ]
            .map(esc)
            .join(',')
        );
      }
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: 'export_csv_metadonnees',
        targetType: 'Plateforme',
        targetLabel: 'Export CSV métadonnées entreprises',
        reason: 'Export administrateur (métadonnées uniquement)',
      });
      sauvegarderEspaceServeur(ws);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="clairlivre_entreprises_metadonnees.csv"');
      res.send(`\ufeff${lignes.join('\n')}`);
    });

    app.patch('/api/v1/noyau/plateforme-admin/utilisateurs/:userId/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      if (!session.isSuperuser) {
        res.status(403).json({ detail: 'Accès réservé au superutilisateur de la plateforme.' });
        return;
      }
      const userId = String(req.params.userId || '').trim();
      const ws = await chargerEspaceServeur();
      const body = req.body || {};

      let trouve = false;
      if (Array.isArray(ws.platformSuperusers)) {
        for (const u of ws.platformSuperusers) {
          if (u.id === userId) trouve = true;
        }
      }
      for (const comp of Object.values(ws.companies || {}) as any[]) {
        if (Array.isArray(comp.users) && comp.users.some((u: any) => u.id === userId)) {
          trouve = true;
        }
      }
      if (!trouve) {
        res.status(404).json({ detail: 'Utilisateur introuvable.' });
        return;
      }

      const aIsActive = body.isActive !== undefined || body.is_active !== undefined;
      const valActive = Boolean(body.isActive !== undefined ? body.isActive : body.is_active);
      if (aIsActive && userId === session.userId && !valActive) {
        res.status(400).json({ detail: 'Vous ne pouvez pas désactiver votre propre compte superutilisateur.' });
        return;
      }

      const aIsStaff = body.isStaff !== undefined || body.is_staff !== undefined;
      const valStaff = Boolean(body.isStaff !== undefined ? body.isStaff : body.is_staff);
      if (aIsStaff && userId === session.userId && !valStaff) {
        res.status(400).json({ detail: "Vous ne pouvez pas retirer votre propre accès d'administration." });
        return;
      }

      const aRolePlat = body.platformRole !== undefined || body.platform_role !== undefined;
      const valRolePlat = String(body.platformRole ?? body.platform_role ?? '').trim().toLowerCase();
      if (aRolePlat && !['', 'support', 'finance', 'technique'].includes(valRolePlat)) {
        res.status(400).json({ detail: 'Rôle plateforme invalide (support, finance, technique).' });
        return;
      }
      const a2fa = body.twoFactorEnabled !== undefined;
      const val2fa = Boolean(body.twoFactorEnabled);

      const patchUser = (u: any) =>
        u.id === userId
          ? {
              ...u,
              ...(aIsActive ? { isActive: valActive } : {}),
              ...(aIsStaff ? { isStaff: valStaff } : {}),
              ...(aRolePlat ? { platformRole: valRolePlat } : {}),
              ...(a2fa ? { twoFactorEnabled: val2fa } : {}),
            }
          : u;

      if (Array.isArray(ws.platformSuperusers)) {
        ws.platformSuperusers = ws.platformSuperusers.map(patchUser);
      }
      for (const comp of Object.values(ws.companies || {}) as any[]) {
        if (Array.isArray(comp.users)) {
          comp.users = comp.users.map(patchUser);
        }
      }
      const userMisAJour = construireUtilisateursGlobauxPlateforme(ws).find((u) => u.id === userId);
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: 'utilisateur_plateforme_modifie',
        targetType: 'Utilisateur',
        targetId: userId,
        targetLabel: userMisAJour?.email || userId,
        reason: String(body.reason || 'Ajustement compte / rôle plateforme'),
      });
      sauvegarderEspaceServeur(ws);
      res.json({ ok: true, user: userMisAJour });
    });

    app.post('/api/v1/noyau/plateforme-admin/utilisateurs/:userId/deconnecter/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'sessions')) {
        res.status(403).json({ detail: 'Accès refusé.' });
        return;
      }
      const userId = String(req.params.userId || '').trim();
      const revokedSessions = revoquerSessionsUtilisateur(userId);
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: 'deconnexion_forcee_utilisateur',
        targetType: 'Utilisateur',
        targetId: userId,
        targetLabel: userId,
        reason: String(req.body?.reason || "Déconnexion forcée par l'administration plateforme"),
        metadata: { revokedSessions },
      });
      sauvegarderEspaceServeur(ws);
      res.json({ ok: true, revokedSessions });
    });

    app.get('/api/v1/noyau/plateforme-admin/audit/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'audit_read')) {
        res.status(403).json({ detail: 'Accès refusé.' });
        return;
      }
      assurerStructuresPlateforme(ws);
      let logs = [...(ws.platformAuditLogs || [])];
      const actor = String(req.query.actor || '').trim().toLowerCase();
      const action = String(req.query.action || '').trim();
      const companyId = String(req.query.companyId || '').trim();
      const dateFrom = String(req.query.dateFrom || '').trim();
      const dateTo = String(req.query.dateTo || '').trim();
      if (actor) {
        logs = logs.filter(
          (l: any) =>
            String(l.actorName || '').toLowerCase().includes(actor) ||
            String(l.actorEmail || '').toLowerCase().includes(actor)
        );
      }
      if (action) logs = logs.filter((l: any) => l.action === action);
      if (companyId) logs = logs.filter((l: any) => l.companyId === companyId);
      if (dateFrom) logs = logs.filter((l: any) => String(l.createdAt || '').slice(0, 10) >= dateFrom);
      if (dateTo) logs = logs.filter((l: any) => String(l.createdAt || '').slice(0, 10) <= dateTo);
      res.json({ ok: true, logs: logs.slice(0, 200) });
    });

    app.get('/api/v1/noyau/plateforme-admin/coupons/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'overview')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      return res.json({ ok: true, coupons: ws.platformCoupons });
    });

    app.post('/api/v1/noyau/plateforme-admin/coupons/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'coupons')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      const b = req.body || {};
      const code = String(b.code || '').trim().toUpperCase();
      if (!code) return res.status(400).json({ detail: 'Code promo obligatoire.' });
      if (ws.platformCoupons.some((c: any) => String(c.code).toUpperCase() === code)) {
        return res.status(400).json({ detail: 'Ce code promo existe déjà.' });
      }
      const coupon = {
        id: `cpn_${crypto.randomBytes(5).toString('hex')}`,
        code: code.slice(0, 40),
        description: String(b.description || '').trim().slice(0, 255),
        discountType: b.discountType === 'fixed_cents' ? 'fixed_cents' : 'percent',
        discountValue: Math.max(1, Number(b.discountValue || 10)),
        currency: String(b.currency || 'USD').trim().toUpperCase().slice(0, 3),
        applicablePlanCode: String(b.applicablePlanCode || '').trim(),
        maxRedemptions: b.maxRedemptions ? Number(b.maxRedemptions) : null,
        redemptionsCount: 0,
        isActive: b.isActive !== false,
        createdAt: new Date().toISOString(),
      };
      ws.platformCoupons.unshift(coupon);
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: 'coupon_cree',
        targetType: 'CouponPlateforme',
        targetId: coupon.id,
        targetLabel: coupon.code,
        reason: String(b.reason || 'Création coupon promotionnel'),
      });
      sauvegarderEspaceServeur(ws);
      return res.status(201).json({ ok: true, coupon });
    });

    app.patch('/api/v1/noyau/plateforme-admin/coupons/:couponId/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'coupons')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      const coupon = ws.platformCoupons.find((c: any) => c.id === req.params.couponId);
      if (!coupon) return res.status(404).json({ detail: 'Coupon introuvable.' });
      if (req.body?.isActive !== undefined) coupon.isActive = Boolean(req.body.isActive);
      if (req.body?.description !== undefined) coupon.description = String(req.body.description || '').slice(0, 255);
      sauvegarderEspaceServeur(ws);
      return res.json({ ok: true, coupon });
    });

    app.delete('/api/v1/noyau/plateforme-admin/coupons/:couponId/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'coupons')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      const idx = ws.platformCoupons.findIndex((c: any) => c.id === req.params.couponId);
      if (idx === -1) return res.status(404).json({ detail: 'Coupon introuvable.' });
      const [removed] = ws.platformCoupons.splice(idx, 1);
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: 'coupon_supprime',
        targetType: 'CouponPlateforme',
        targetLabel: removed.code,
        reason: 'Suppression code promo',
      });
      sauvegarderEspaceServeur(ws);
      return res.json({ ok: true });
    });

    app.get('/api/v1/noyau/plateforme-admin/feature-flags/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'overview')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      return res.json({ ok: true, featureFlags: ws.platformFeatureFlags });
    });

    app.post('/api/v1/noyau/plateforme-admin/feature-flags/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'feature_flags')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      const b = req.body || {};
      const key = String(b.key || '').trim().toLowerCase();
      const name = String(b.name || '').trim();
      if (!key || !name) return res.status(400).json({ detail: 'Clé et nom requis.' });
      const existing = ws.platformFeatureFlags.find((f: any) => f.key === key);
      const nowIso = new Date().toISOString();
      let flag: any;
      if (existing) {
        existing.name = name.slice(0, 120);
        existing.description = String(b.description || '').trim();
        existing.enabledGlobally = Boolean(b.enabledGlobally);
        existing.planCodes = Array.isArray(b.planCodes) ? b.planCodes : [];
        existing.companyIds = Array.isArray(b.companyIds) ? b.companyIds : [];
        existing.updatedAt = nowIso;
        flag = existing;
      } else {
        flag = {
          id: `ff_${crypto.randomBytes(4).toString('hex')}`,
          key: key.slice(0, 64),
          name: name.slice(0, 120),
          description: String(b.description || '').trim(),
          enabledGlobally: Boolean(b.enabledGlobally),
          planCodes: Array.isArray(b.planCodes) ? b.planCodes : [],
          companyIds: Array.isArray(b.companyIds) ? b.companyIds : [],
          updatedAt: nowIso,
        };
        ws.platformFeatureFlags.unshift(flag);
      }
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: existing ? 'feature_flag_maj' : 'feature_flag_cree',
        targetType: 'FeatureFlagPlateforme',
        targetId: flag.id,
        targetLabel: flag.key,
        reason: `Global=${flag.enabledGlobally}`,
      });
      sauvegarderEspaceServeur(ws);
      return res.json({ ok: true, featureFlag: flag });
    });

    app.get('/api/v1/noyau/plateforme-admin/tickets/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'overview')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      return res.json({ ok: true, tickets: ws.platformTickets });
    });

    app.post('/api/v1/noyau/plateforme-admin/tickets/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'tickets')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      const b = req.body || {};
      const subject = String(b.subject || '').trim();
      const requesterEmail = String(b.requesterEmail || '').trim().toLowerCase();
      if (!subject || !requesterEmail) return res.status(400).json({ detail: 'Objet et courriel du demandeur requis.' });
      const comp = b.companyId ? ws.companies?.[b.companyId] : null;
      const nowIso = new Date().toISOString();
      const ticket = {
        id: `tkt_${crypto.randomBytes(5).toString('hex')}`,
        reference: `SUP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        companyId: comp ? comp.settings.id : b.companyId || null,
        companyName: comp ? comp.settings.name : String(b.companyName || ''),
        requesterEmail,
        subject: subject.slice(0, 200),
        description: String(b.description || '').trim(),
        category: String(b.category || 'general').slice(0, 40),
        priority: ['basse', 'normale', 'haute', 'urgente'].includes(String(b.priority)) ? String(b.priority) : 'normale',
        status: 'ouvert',
        assignedToUserId: '',
        assignedToName: '',
        resolutionNote: '',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      ws.platformTickets.unshift(ticket);
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: 'ticket_cree',
        targetType: 'TicketSupport',
        targetId: ticket.id,
        targetLabel: ticket.reference,
        companyId: ticket.companyId || '',
        companyName: ticket.companyName,
        reason: ticket.subject,
      });
      sauvegarderEspaceServeur(ws);
      return res.status(201).json({ ok: true, ticket });
    });

    app.patch('/api/v1/noyau/plateforme-admin/tickets/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'tickets')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      const b = req.body || {};
      const ticket = ws.platformTickets.find((t: any) => t.id === b.id);
      if (!ticket) return res.status(404).json({ detail: 'Ticket introuvable.' });
      if (['ouvert', 'en_cours', 'en_attente', 'resolu', 'ferme'].includes(String(b.status))) ticket.status = String(b.status);
      if (['basse', 'normale', 'haute', 'urgente'].includes(String(b.priority))) ticket.priority = String(b.priority);
      if ('resolutionNote' in b) ticket.resolutionNote = String(b.resolutionNote || '');
      if ('assignedToName' in b) ticket.assignedToName = String(b.assignedToName || '').slice(0, 160);
      ticket.updatedAt = new Date().toISOString();
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: 'ticket_maj',
        targetType: 'TicketSupport',
        targetId: ticket.id,
        targetLabel: ticket.reference,
        companyId: ticket.companyId || '',
        companyName: ticket.companyName || '',
        reason: `Statut -> ${ticket.status}`,
      });
      sauvegarderEspaceServeur(ws);
      return res.json({ ok: true, ticket });
    });

    app.get('/api/v1/noyau/plateforme-admin/annonces/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'overview')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      return res.json({ ok: true, announcements: ws.platformAnnouncements });
    });

    app.post('/api/v1/noyau/plateforme-admin/annonces/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'announcements')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      const b = req.body || {};
      const title = String(b.title || '').trim();
      const message = String(b.message || '').trim();
      if (!title || !message) return res.status(400).json({ detail: 'Titre et message requis.' });
      const sendBulk = Boolean(b.sendEmailToOwners);
      let emailsSentCount = 0;
      if (sendBulk) {
        const ownerEmails = new Set<string>();
        for (const c of Object.values(ws.companies || {}) as any[]) {
          for (const u of c.users || []) {
            if (u.isActive && u.role === 'Propriétaire' && u.email) ownerEmails.add(String(u.email).toLowerCase());
          }
        }
        emailsSentCount = ownerEmails.size;
      }
      const announcement = {
        id: `ann_${crypto.randomBytes(5).toString('hex')}`,
        title: title.slice(0, 160),
        message,
        severity: ['info', 'warning', 'maintenance'].includes(String(b.severity)) ? String(b.severity) : 'info',
        isActive: b.isActive !== false,
        showBanner: b.showBanner !== false,
        sendEmailToOwners: sendBulk,
        emailsSentCount,
        createdByName: session.userName,
        createdAt: new Date().toISOString(),
      };
      ws.platformAnnouncements.unshift(announcement);
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: 'annonce_globale_publiee',
        targetType: 'AnnonceGlobale',
        targetId: announcement.id,
        targetLabel: announcement.title,
        reason: `Sévérité=${announcement.severity}, e-mails=${emailsSentCount}`,
      });
      sauvegarderEspaceServeur(ws);
      return res.status(201).json({ ok: true, announcement });
    });

    app.patch('/api/v1/noyau/plateforme-admin/annonces/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'announcements')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      const b = req.body || {};
      const announcement = ws.platformAnnouncements.find((a: any) => a.id === b.id);
      if (!announcement) return res.status(404).json({ detail: 'Annonce introuvable.' });
      if ('isActive' in b) announcement.isActive = Boolean(b.isActive);
      if ('showBanner' in b) announcement.showBanner = Boolean(b.showBanner);
      sauvegarderEspaceServeur(ws);
      return res.json({ ok: true, announcement });
    });

    app.get('/api/v1/noyau/plateforme-admin/rgpd/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'gdpr_read')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      return res.json({ ok: true, requests: ws.platformGdprRequests });
    });

    app.post('/api/v1/noyau/plateforme-admin/rgpd/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      if (!session.isSuperuser) return res.status(403).json({ detail: 'Action réservée au superutilisateur.' });
      const ws = await chargerEspaceServeur();
      assurerStructuresPlateforme(ws);
      const b = req.body || {};
      const comp = ws.companies?.[String(b.companyId || '')];
      if (!comp) return res.status(404).json({ detail: 'Entreprise introuvable.' });
      const reqType = b.requestType === 'suppression' ? 'suppression' : 'export';
      const reason = String(b.reason || '').trim();
      if (!reason) return res.status(400).json({ detail: 'Un motif est requis pour enregistrer une demande RGPD.' });
      const nowIso = new Date().toISOString();
      const item = {
        id: `rgpd_${crypto.randomBytes(5).toString('hex')}`,
        companyId: comp.settings.id,
        companyName: comp.settings.name,
        requestType: reqType,
        requesterEmail: String(b.requesterEmail || comp.settings.email || session.userName).trim(),
        status: b.processNow ? 'terminee' : 'en_attente',
        reason,
        processedByName: b.processNow ? session.userName : '',
        processedAt: b.processNow ? nowIso : null,
        traceSummary:
          reqType === 'export' && b.processNow
            ? `Export métadonnées SaaS généré sans contenu comptable (${comp.settings.name})`
            : `Demande RGPD (${reqType}) enregistrée`,
        createdAt: nowIso,
      };
      ws.platformGdprRequests.unshift(item);
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: `rgpd_${reqType}`,
        targetType: 'DemandeRGPD',
        targetId: item.id,
        targetLabel: comp.settings.name,
        companyId: comp.settings.id,
        companyName: comp.settings.name,
        reason,
      });
      sauvegarderEspaceServeur(ws);
      return res.status(201).json({ ok: true, request: item });
    });

    app.get('/api/v1/noyau/plateforme-admin/modeles-emails/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'overview')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      return res.json({ ok: true, templates: ws.platformEmailTemplates });
    });

    app.patch('/api/v1/noyau/plateforme-admin/modeles-emails/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'email_templates')) return res.status(403).json({ detail: 'Accès refusé.' });
      assurerStructuresPlateforme(ws);
      const b = req.body || {};
      const tpl = ws.platformEmailTemplates.find((m: any) => m.key === String(b.key || '').trim());
      if (!tpl) return res.status(404).json({ detail: 'Modèle e-mail introuvable.' });
      if ('subject' in b) tpl.subject = String(b.subject || '').slice(0, 200);
      if ('bodyText' in b) tpl.bodyText = String(b.bodyText || '');
      tpl.updatedAt = new Date().toISOString();
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: 'modele_email_modifie',
        targetType: 'ModeleEmail',
        targetId: tpl.id,
        targetLabel: tpl.key,
        reason: `Mise à jour modèle ${tpl.name}`,
      });
      sauvegarderEspaceServeur(ws);
      return res.json({ ok: true, template: tpl });
    });

    app.get('/api/v1/noyau/plateforme-admin/acces-support/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      if (!session.isSuperuser) return res.status(403).json({ detail: 'Accès réservé au superutilisateur.' });
      const ws = await chargerEspaceServeur();
      assurerStructuresPlateforme(ws);
      return res.json({ ok: true, accesses: ws.platformExceptionalAccesses });
    });

    app.post('/api/v1/noyau/plateforme-admin/acces-support/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) return res.status(401).json({ detail: 'Authentification requise.' });
      if (!session.isSuperuser) return res.status(403).json({ detail: 'Accès réservé au superutilisateur.' });
      const ws = await chargerEspaceServeur();
      assurerStructuresPlateforme(ws);
      const b = req.body || {};
      const action = String(b.action || 'grant').trim().toLowerCase();
      if (action === 'revoke') {
        const acc = ws.platformExceptionalAccesses.find((a: any) => a.id === b.id);
        if (!acc) return res.status(404).json({ detail: 'Autorisation introuvable.' });
        acc.isActive = false;
        acc.revokedAt = new Date().toISOString();
        enregistrerAuditPlateformeExpress(ws, req, session, {
          action: 'acces_support_revoque',
          targetType: 'AccesSupportExceptionnel',
          targetId: acc.id,
          targetLabel: acc.targetStaffName,
          companyId: acc.companyId,
          companyName: acc.companyName,
          reason: String(b.reason || 'Révocation manuelle'),
        });
        sauvegarderEspaceServeur(ws);
        return res.json({ ok: true, access: acc });
      }
      const comp = ws.companies?.[String(b.companyId || '')];
      const staffUser = construireUtilisateursGlobauxPlateforme(ws).find((u) => u.id === String(b.staffUserId || ''));
      const reason = String(b.reason || '').trim();
      const durationHours = Math.max(1, Math.min(72, Number(b.durationHours || 4)));
      if (!comp || !staffUser || !reason) {
        return res.status(400).json({ detail: 'Entreprise, collaborateur staff, durée et motif sont obligatoires.' });
      }
      const nowMs = Date.now();
      const acc = {
        id: `acc_${crypto.randomBytes(5).toString('hex')}`,
        companyId: comp.settings.id,
        companyName: comp.settings.name,
        grantedById: session.userId,
        grantedByName: session.userName,
        targetStaffId: staffUser.id,
        targetStaffName: staffUser.fullName || staffUser.email,
        reason,
        isActive: true,
        expiresAt: new Date(nowMs + durationHours * 3600_000).toISOString(),
        revokedAt: null,
        createdAt: new Date(nowMs).toISOString(),
      };
      ws.platformExceptionalAccesses.unshift(acc);
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: 'acces_support_accorde',
        targetType: 'AccesSupportExceptionnel',
        targetId: acc.id,
        targetLabel: `${staffUser.email} (${durationHours}h)`,
        companyId: comp.settings.id,
        companyName: comp.settings.name,
        reason,
      });
      sauvegarderEspaceServeur(ws);
      return res.status(201).json({ ok: true, access: acc });
    });

    app.post(
      '/api/v1/noyau/plateforme-admin/utilisateurs/:userId/reinitialiser-mot-de-passe/',
      async (req: Request, res: Response) => {
        const session = extraireSession(req);
        if (!session) {
          res.status(401).json({ ok: false, detail: 'Authentification requise.' });
          return;
        }
        if (!session.isSuperuser) {
          res.status(403).json({ ok: false, detail: 'Accès réservé au superutilisateur de la plateforme.' });
          return;
        }
        const userId = String(req.params.userId || '').trim();
        if (userId === session.userId) {
          res.status(400).json({
            ok: false,
            detail: 'Pour modifier votre propre mot de passe superutilisateur, utilisez la page « Mon profil ».',
          });
          return;
        }
        const ws = await chargerEspaceServeur();
        const seed = await obtenirSeedModule();

        let cible: any =
          (Array.isArray(ws.platformSuperusers)
            ? ws.platformSuperusers.find((u: any) => String(u.id) === userId)
            : null) || null;
        let compRef: any = null;
        for (const comp of Object.values(ws.companies || {}) as any[]) {
          if (!Array.isArray(comp.users)) continue;
          const match = comp.users.find((u: any) => String(u.id) === userId);
          if (match) {
            if (!cible) cible = match;
            if (!compRef) compRef = comp;
          }
        }
        if (!cible) {
          res.status(404).json({ ok: false, detail: 'Utilisateur introuvable.' });
          return;
        }

        const p = req.body || {};
        const mode = p.mode === 'send_reset' ? 'send_reset' : 'temp_password';
        const maintenant = new Date().toISOString();
        const nomCible = cible.name || cible.email;

        if (mode === 'send_reset') {
          const canalDemande = String(p.channel || 'auto').trim().toLowerCase();
          const channel = (canalDemande === 'sms' ? 'sms' : canalDemande === 'email' ? 'email' : 'auto') as
            | 'auto'
            | 'email'
            | 'sms';
          const envoi = await creerEtEnvoyerDefiReinitialisationServeur({
            utilisateur: cible,
            channel,
            requestIp: extraireIpCliente(req),
            language: resoudreLangueServeur(req, cible, compRef || undefined),
            countryCode: extrairePaysDepuisE164Serveur(cible.phoneE164 || '', seed),
          });
          if (!envoi.ok) {
            res.status(envoi.status).json({
              ok: false,
              error: envoi.error,
              detail: envoi.error,
              retryAfterSeconds: envoi.retryAfterSeconds,
            });
            return;
          }
          for (const comp of Object.values(ws.companies || {}) as any[]) {
            if (Array.isArray(comp.users) && comp.users.some((u: any) => String(u.id) === userId)) {
              comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
                id: seed.identifiantSuivantMoteur('aud'),
                timestamp: maintenant,
                userId: session.userId,
                userName: session.userName,
                userRole: 'Superutilisateur plateforme',
                action: 'modification',
                entityType: 'Sécurité utilisateur',
                entityId: cible.id,
                entityLabel: nomCible,
                afterSummary: `Code de réinitialisation envoyé par le superutilisateur plateforme (${envoi.channel})`,
              });
            }
          }
          sauvegarderEspaceServeur(ws);
          const userMaj = construireUtilisateursGlobauxPlateforme(ws).find((u) => u.id === userId);
          res.json({
            ok: true,
            mode: 'send_reset',
            channel: envoi.channel,
            resolvedUserId: cible.id,
            user: userMaj,
            message: `Un code de réinitialisation a été envoyé à ${nomCible}.`,
          });
          return;
        }

        const tempPassword = String(p.temporaryPassword ?? p.temporary_password ?? '');
        const mustChangePassword =
          p.mustChangePassword !== undefined
            ? Boolean(p.mustChangePassword)
            : p.must_change_password !== undefined
              ? Boolean(p.must_change_password)
              : true;
        const revokeSessions =
          p.revokeSessions !== undefined
            ? Boolean(p.revokeSessions)
            : p.revoke_sessions !== undefined
              ? Boolean(p.revoke_sessions)
              : true;

        const verifMdp = validerRobustesseMotDePasseServeur(tempPassword, {
          email: cible.email,
          username: cible.username,
          fullName: cible.name,
        });
        if (!verifMdp.ok) {
          res.status(400).json({ ok: false, error: verifMdp.error, detail: verifMdp.error });
          return;
        }

        const nouveauHash = hacherMotDePasseScrypt(tempPassword);
        const { companiesUpdated } = propagerMajMotDePasseUtilisateur(ws, {
          userId: cible.id,
          email: cible.email,
          passwordHash: nouveauHash,
          mustChangePassword,
          passwordUpdatedAt: maintenant,
        });

        for (const compMaj of companiesUpdated) {
          compMaj.auditLogs = seed.ajouterJournalAuditScelle(compMaj.auditLogs, {
            id: seed.identifiantSuivantMoteur('aud'),
            timestamp: maintenant,
            userId: session.userId,
            userName: session.userName,
            userRole: 'Superutilisateur plateforme',
            action: 'modification',
            entityType: 'Sécurité utilisateur',
            entityId: cible.id,
            entityLabel: nomCible,
            afterSummary: `Mot de passe temporaire défini par le superutilisateur plateforme${mustChangePassword ? ' (renouvellement imposé)' : ''}`,
          });
        }

        sauvegarderEspaceServeur(ws);
        if (revokeSessions) {
          revoquerSessionsUtilisateur(cible.id);
        }

        const userMaj = construireUtilisateursGlobauxPlateforme(ws).find((u) => u.id === userId);
        res.json({
          ok: true,
          mode: 'temp_password',
          resolvedUserId: cible.id,
          mustChangePassword,
          passwordUpdatedAt: maintenant,
          user: userMaj,
          message: `Mot de passe temporaire enregistré pour ${nomCible}.`,
        });
      }
    );

    app.patch('/api/v1/noyau/plateforme-admin/mon-profil/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      if (!session.isSuperuser) {
        res.status(403).json({ detail: 'Accès réservé au superutilisateur de la plateforme.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      if (!Array.isArray(ws.platformSuperusers)) {
        ws.platformSuperusers = [];
      }
      const idx = ws.platformSuperusers.findIndex((u: any) => u.id === session.userId);
      if (idx === -1) {
        res.status(404).json({ detail: 'Profil superutilisateur introuvable.' });
        return;
      }

      const body = req.body || {};
      const courant = ws.platformSuperusers[idx];
      const modifs: Record<string, any> = {};

      if ('avatarDataUrl' in body) {
        const brut = body.avatarDataUrl;
        if (brut === null || brut === undefined || brut === '') {
          modifs.avatarDataUrl = undefined;
        } else if (typeof brut === 'string') {
          const propre = brut.trim();
          if (!propre) {
            modifs.avatarDataUrl = undefined;
          } else {
            if (propre.length > 700_000) {
              res.status(400).json({ detail: 'Image trop volumineuse (max 500 Ko encodé).' });
              return;
            }
            if (!/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(propre)) {
              res.status(400).json({ detail: 'Format d’image non pris en charge (PNG, JPEG, WebP ou GIF requis).' });
              return;
            }
            modifs.avatarDataUrl = propre;
          }
        } else {
          res.status(400).json({ detail: 'Valeur avatarDataUrl invalide.' });
          return;
        }
      }

      if (body.name !== undefined || body.fullName !== undefined) {
        const nom = String(body.name !== undefined ? body.name : body.fullName || '').trim();
        if (!nom) {
          res.status(400).json({ detail: 'Le nom complet ne peut pas être vide.' });
          return;
        }
        modifs.name = nom.slice(0, 120);
        const sessionsActuelles = chargerSessions();
        if (sessionsActuelles[session.id]) {
          sessionsActuelles[session.id] = {
            ...sessionsActuelles[session.id],
            userName: modifs.name,
          };
          sauvegarderSessions(sessionsActuelles);
        }
      }
      if (body.jobTitle !== undefined) {
        const fct = String(body.jobTitle || '').trim();
        modifs.jobTitle = fct ? fct.slice(0, 120) : undefined;
      }
      if (body.bio !== undefined) {
        const bioTxt = String(body.bio || '').trim();
        modifs.bio = bioTxt ? bioTxt.slice(0, 500) : undefined;
      }

      const maj = { ...courant, ...modifs };
      if (!('avatarDataUrl' in modifs) && courant.avatarDataUrl) {
        maj.avatarDataUrl = courant.avatarDataUrl;
      }
      if (modifs.avatarDataUrl === undefined && 'avatarDataUrl' in modifs) {
        delete maj.avatarDataUrl;
      }
      ws.platformSuperusers[idx] = maj;
      const emailSuNorm = String(maj.email || session.userEmail || '').trim().toLowerCase();
      const correspondSu = (u: any) =>
        u.id === session.userId ||
        (emailSuNorm && String(u.email || '').trim().toLowerCase() === emailSuNorm);
      if (Array.isArray(ws.unattachedUsers)) {
        ws.unattachedUsers = ws.unattachedUsers.map((uu: any) =>
          correspondSu(uu)
            ? {
                ...uu,
                name: maj.name,
                jobTitle: maj.jobTitle,
                bio: maj.bio,
                ...(maj.avatarDataUrl ? { avatarDataUrl: maj.avatarDataUrl } : { avatarDataUrl: undefined }),
              }
            : uu
        );
      }
      for (const comp of Object.values(ws.companies || {}) as any[]) {
        if (Array.isArray(comp.users)) {
          comp.users = comp.users.map((u: any) =>
            correspondSu(u)
              ? {
                  ...u,
                  name: maj.name,
                  jobTitle: maj.jobTitle,
                  bio: maj.bio,
                  ...(maj.avatarDataUrl ? { avatarDataUrl: maj.avatarDataUrl } : { avatarDataUrl: undefined }),
                }
              : u
          );
        }
      }
      sauvegarderEspaceServeur(ws);

      const { passwordHash: _ph, ...suSansSecret } = maj;
      res.json({ ok: true, superuser: suSansSecret, workspace: assainirEspacePourReponse(ws, session) });
    });

    app.post('/api/v1/noyau/entreprises/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise pour créer une entreprise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const p = req.body || {};
      const name = String(p.name || '').trim();
      if (!name) {
        res.status(400).json({ ok: false, error: 'La raison sociale est obligatoire.' });
        return;
      }
      const secteursValides = new Set(['commerce', 'services', 'ong', 'ecole', 'construction', 'restaurant']);
      const sector = secteursValides.has(String(p.sector || ''))
        ? String(p.sector)
        : 'commerce';

      const geo = resoudreContexteGeoRequete(req, seed);
      const codePaysBrut = String(p.countryCode || p.country_code || '').trim().toUpperCase();
      const codePackBrut = String(p.countryPackCode || p.country_pack_code || '').trim().toUpperCase();
      const pack = codePackBrut
        ? seed.obtenirPackPays(codePackBrut)
        : seed.resoudrePackPaysPourPays(codePaysBrut || String(p.country || geo.countryCode));

      const countryCode = codePaysBrut || pack.countryCode || geo.countryCode;
      const country = String(p.country || '').trim() || (pack.countryCode === countryCode ? pack.countryName : geo.countryName);
      const city = String(p.city || '').trim() || (pack.countryCode === countryCode ? pack.defaultCity : geo.city) || '';
      const rawDevise = String(p.primaryCurrency || p.primary_currency || '').trim().toUpperCase();
      const primaryCurrency = seed.estDeviseValideIso(rawDevise)
        ? seed.normaliserCodeDevise(rawDevise)
        : (seed.DEVISES_PAR_DEFAUT_PAR_PAYS[countryCode] || pack.primaryCurrency || geo.currency || 'USD');
      const nif = String(p.nif || '').trim() || 'À compléter';

      const plans = seed.obtenirCataloguePlans(ws.plans);

      let ownerProfile: any = Array.isArray(ws.platformSuperusers)
        ? ws.platformSuperusers.find((su: any) => su.id === session.userId)
        : undefined;
      if (!ownerProfile && Array.isArray(ws.unattachedUsers)) {
        ownerProfile = ws.unattachedUsers.find((uu: any) => uu.id === session.userId);
      }
      if (!ownerProfile) {
        for (const comp of Object.values(ws.companies || {}) as any[]) {
          const match = (comp.users || []).find((u: any) => u.id === session.userId);
          if (match) {
            ownerProfile = match;
            break;
          }
        }
      }

      const compId = `comp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const planCodeDemande = String(p.planCode || p.plan_code || '').trim();
      const modalityDemande = String(p.modality || '').trim();
      const billingDemande = String(p.billingCycle || p.billing_cycle || '').trim();
      const choixPlan = planCodeDemande
        ? seed.resoudreChoixDepuisLegacy({
            planCode: planCodeDemande,
            planTier: p.planTier || p.plan_tier,
            modality: modalityDemande || undefined,
            billingCycle: billingDemande || undefined,
          })
        : {
            planCode: 'gratuit_limite',
            modality: 'gratuit' as 'gratuit' | 'essai' | 'achat',
            billingCycle: 'aucun' as 'aucun' | 'mensuel' | 'annuel',
          };
      const planCible =
        seed.trouverPlanParCode(plans, choixPlan.planCode) ||
        seed.trouverPlanParCode(plans, 'gratuit_limite');
      const nowIsoCreate = new Date().toISOString();
      if ((planCible?.isFree || choixPlan.modality === 'essai') && !session.isSuperuser) {
        const eligCreate = verifierEligibiliteEssaiServeur(ws, seed, {
          plan: planCible,
          userId: session.userId,
          email: ownerProfile?.email || session.userEmail,
          phoneE164: ownerProfile?.phoneE164,
          googleSub: ownerProfile?.googleSub,
          nif,
        });
        if (!eligCreate.eligible) {
          res.status(403).json({
            ok: false,
            code: 'trial_already_used',
            trialEligibility: eligCreate,
            error:
              eligCreate.message ||
              "Votre compte a déjà utilisé son essai gratuit limité de 30 jours. Choisissez la Formule Pro PME.",
          });
          return;
        }
      }
      const devisRes = seed.calculerDevisSouscription({
        plan: planCible,
        modality: choixPlan.modality,
        billingCycle: choixPlan.billingCycle,
        nowIso: nowIsoCreate,
      });
      if (!devisRes.ok) {
        res.status(400).json({ ok: false, error: devisRes.error });
        return;
      }
      const devisCreate = devisRes.devis;
      if (devisCreate.modality === 'achat' && !devisCreate.pricingConfigured) {
        res.status(400).json({
          ok: false,
          error:
            "Le tarif commercial de l'achat immédiat n'est pas encore configuré par l'administrateur.",
        });
        return;
      }
      let subscription: any;
      let subscriptionHistory: any[] = [];
      const paymentsCreate: any[] = [];
      let pendingPaymentCreate: any = null;
      const initSub = seed.creerAbonnementInitial({
        companyId: compId,
        plan: planCible,
        devis: devisCreate,
        actorUserId: session.userId,
        actorName: ownerProfile?.name || session.userName,
        nowIso: nowIsoCreate,
      });
      subscription = initSub.subscription;
      subscriptionHistory = [initSub.historyEntry];
      if (planCible?.isFree || devisCreate.modality === 'essai') {
        enregistrerEssaiDansRegistre(ws, seed, {
          companyId: compId,
          userId: session.userId,
          email: ownerProfile?.email || session.userEmail,
          phoneE164: ownerProfile?.phoneE164,
          googleSub: ownerProfile?.googleSub,
          nif,
          planCode: planCible?.code,
          usedAt: nowIsoCreate,
        });
      }
      if (devisCreate.modality === 'achat') {
        const creePay = creerEnregistrementPaiementServeur({
          seed,
          companyId: compId,
          subscriptionId: subscription.id,
          plan: planCible,
          billingCycle: devisCreate.billingCycle === 'annuel' ? 'annuel' : 'mensuel',
          amountCents: devisCreate.immediateAmountCents,
          userId: session.userId,
          userName: ownerProfile?.name || session.userName,
          customerEmail: ownerProfile?.email || session.userEmail || 'owner@company.example',
          companyName: name,
          targetAction: 'creation',
          nowIso: nowIsoCreate,
        });
        pendingPaymentCreate = creePay.payment;
        paymentsCreate.push(pendingPaymentCreate);
      }

      const planTierOwner = planCible?.isFree
        ? 'gratuit_limite'
        : devisCreate.modality === 'essai'
          ? 'essai_30j'
          : 'pro';

      const jeuDonnees = seed.creerEntrepriseDepuisModele({
        id: compId,
        name,
        sector,
        countryCode,
        country,
        city,
        primaryCurrency,
        nif,
        taxIdLabel: String(p.taxIdLabel || p.tax_id_label || pack.taxIdLabel || '').trim() || undefined,
        locale: String(p.locale || pack.defaultLocale || geo.locale || '').trim() || undefined,
        language: normaliserLangueServeur(p.language || pack.defaultLanguage || geo.language),
        timezone: String(p.timezone || seed.FUSEAUX_PAR_DEFAUT_PAR_PAYS[countryCode] || pack.defaultTimezone || geo.timezone || 'UTC').trim(),
        dateFormat: p.dateFormat || p.date_format || pack.dateFormat || geo.dateFormat,
        countryPackCode: pack.code,
        accountingStandard: String(p.accountingStandard || p.accounting_standard || pack.accountingStandard || '').trim() || undefined,
        indirectTaxLabel: String(p.indirectTaxLabel || p.indirect_tax_label || pack.indirectTaxName || '').trim() || undefined,
        taxAuthorityName: String(p.taxAuthorityName || p.tax_authority_name || pack.taxAuthorityName || '').trim() || undefined,
        fiscalYearStartMonth: Number(p.fiscalYearStartMonth || p.fiscal_year_start_month || pack.fiscalYearStartMonth || 1),
        subscription,
        payments: paymentsCreate,
        subscriptionHistory,
        owner: {
          id: session.userId,
          name: ownerProfile?.name || session.userName,
          username: ownerProfile?.username,
          email: ownerProfile?.email || session.userEmail || 'owner@company.example',
          phone: ownerProfile?.phone,
          phoneE164: ownerProfile?.phoneE164,
          phoneVerified: Boolean(ownerProfile?.phoneVerified),
          passwordHash: ownerProfile?.passwordHash,
          planTier: planTierOwner,
          twoFactorEnabled: Boolean(ownerProfile?.twoFactorEnabled),
          authProvider: ownerProfile?.authProvider || 'local',
          googleSub: ownerProfile?.googleSub,
          googleEmail: ownerProfile?.googleEmail,
          hasUsablePassword: ownerProfile?.hasUsablePassword ?? Boolean(ownerProfile?.passwordHash),
          avatarDataUrl: ownerProfile?.avatarDataUrl,
          jobTitle: ownerProfile?.jobTitle,
          bio: ownerProfile?.bio,
          preferredLanguage: ownerProfile?.preferredLanguage || normaliserLangueServeur(p.language || pack.defaultLanguage),
          isSuperuser: Boolean(session.isSuperuser),
          isStaff: Boolean(session.isStaff || session.isSuperuser),
        },
      });

      const nowCompIso = new Date().toISOString();
      (jeuDonnees as any).createdAt = nowCompIso;
      if (Array.isArray(jeuDonnees.users)) {
        jeuDonnees.users = jeuDonnees.users.map((u: any) => ({
          ...u,
          createdAt: u.createdAt || nowCompIso,
        }));
      }
      ws.companies[compId] = jeuDonnees;
      ws.activeCompanyId = compId;
      if (Array.isArray(ws.unattachedUsers)) {
        ws.unattachedUsers = ws.unattachedUsers.filter((uu: any) => uu.id !== session.userId);
      }
      await sauvegarderEspaceServeur(ws);

      const emailBienvenue = String(ownerProfile?.email || session.userEmail || '').trim();
      const estGratuitCreate =
        Boolean(planCible?.isFree) ||
        subscription?.modality === 'gratuit' ||
        subscription?.status === 'gratuit' ||
        subscription?.planCode === 'gratuit_limite';
      const estEssaiCreate =
        subscription?.status === 'essai' || subscription?.modality === 'essai';
      const dueDateBienvenueIso = estGratuitCreate
        ? null
        : estEssaiCreate
          ? subscription?.trialEndAt || subscription?.currentPeriodEnd || null
          : subscription?.currentPeriodEnd || subscription?.trialEndAt || null;
      const langueBienvenue = normaliserLangueServeur(
        ownerProfile?.preferredLanguage || p.language || pack.defaultLanguage || geo.language
      );
      if (emailBienvenue && emailBienvenue.includes('@')) {
        try {
          const okBienvenue = await envoyerEmailBienvenueEntrepriseServeur({
            to: emailBienvenue,
            recipientName: String(ownerProfile?.name || session.userName || emailBienvenue),
            companyName: name,
            planName: String(subscription?.planNameSnapshot || planCible?.name || 'ClairLivre'),
            dueDateIso: dueDateBienvenueIso,
            isTrial: estEssaiCreate,
            isFree: estGratuitCreate,
            language: langueBienvenue,
          });
          if (okBienvenue) {
            const horoBienvenue = new Date().toISOString();
            jeuDonnees.subscriptionHistory = [
              {
                id: seed.identifiantSuivantMoteur('subh'),
                companyId: compId,
                subscriptionId: subscription?.id || '',
                action: 'email_bienvenue_envoye',
                previousPlanCode: subscription?.planCode || '',
                newPlanCode: subscription?.planCode || '',
                previousStatus: subscription?.status || '',
                newStatus: subscription?.status || '',
                previousCycle: subscription?.billingCycle || 'aucun',
                newCycle: subscription?.billingCycle || 'aucun',
                amountCents: 0,
                currency: subscription?.currencySnapshot || 'USD',
                actorName: 'Système ClairLivre',
                reason: dueDateBienvenueIso
                  ? `Courriel de bienvenue envoyé à ${emailBienvenue} (échéance : ${dueDateBienvenueIso.slice(0, 10)})`
                  : `Courriel de bienvenue envoyé à ${emailBienvenue} (forfait sans échéance)`,
                createdAt: horoBienvenue,
              },
              ...(jeuDonnees.subscriptionHistory || []),
            ];
            jeuDonnees.auditLogs = seed.ajouterJournalAuditScelle(jeuDonnees.auditLogs || [], {
              id: seed.identifiantSuivantMoteur('aud'),
              timestamp: horoBienvenue,
              userId: 'system',
              userName: 'Système ClairLivre',
              userRole: 'Propriétaire',
              action: 'modification',
              entityType: 'Entreprise',
              entityId: compId,
              entityLabel: name,
              afterSummary: dueDateBienvenueIso
                ? `Courriel de bienvenue envoyé (échéance : ${dueDateBienvenueIso.slice(0, 10)})`
                : 'Courriel de bienvenue envoyé (forfait sans échéance)',
            });
            await sauvegarderEspaceServeur(ws);
          }
        } catch (err) {
          console.warn('[WELCOME-EMAIL] Échec non bloquant :', err);
        }
      }

      const sessionsActuelles = chargerSessions();
      if (sessionsActuelles[session.id]) {
        sessionsActuelles[session.id] = {
          ...sessionsActuelles[session.id],
          companyId: compId,
          userRole: 'Propriétaire',
        };
        sauvegarderSessions(sessionsActuelles);
      }

      const attachedCompaniesCount = compterEntreprisesRattacheesUtilisateur(ws, session.userId);
      const nextRouteCreate = resoudreRouteRedirectionServeur(
        ws,
        { ...session, companyId: compId },
        jeuDonnees,
        attachedCompaniesCount
      );
      res.status(201).json({
        ok: true,
        companyId: compId,
        attachedCompaniesCount,
        nextRoute: nextRouteCreate,
        subscription,
        pendingPayment: pendingPaymentCreate,
        workspace: assainirEspacePourReponse(ws, { ...session, companyId: compId }),
      });
    });

    app.get('/api/v1/noyau/espace/', async (req: Request, res: Response) => {
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      let expirationModifiee = false;
      for (const compObj of Object.values(ws.companies || {}) as any[]) {
        if (compObj?.subscription) {
          const ev = seed.evaluerExpirationAbonnement({ subscription: compObj.subscription });
          if (ev.changed) {
            compObj.subscription = ev.subscription;
            if (ev.historyEntry) {
              compObj.subscriptionHistory = [ev.historyEntry, ...(compObj.subscriptionHistory || [])];
            }
            expirationModifiee = true;
          }
        }
      }
      if (expirationModifiee) {
        await sauvegarderEspaceServeur(ws);
      }
      const session = extraireSession(req);
      const usedBytes = Buffer.byteLength(JSON.stringify(ws), 'utf-8');
      const attachedCompaniesCount = session
        ? compterEntreprisesRattacheesUtilisateur(ws, session.userId)
        : 0;
      const requestedCompanyId = String(
        req.headers['x-company-id'] || req.query.entreprise || req.query.company || ''
      ).trim();

      let workspacePourSession = ws;
      let roleCourant = session?.userRole;

      if (session) {
        const candidats: string[] = [];
        if (requestedCompanyId && ws.companies?.[requestedCompanyId]) {
          candidats.push(requestedCompanyId);
        }
        if (session.companyId && ws.companies?.[session.companyId] && !candidats.includes(session.companyId)) {
          candidats.push(session.companyId);
        }
        if (ws.activeCompanyId && ws.companies?.[ws.activeCompanyId] && !candidats.includes(ws.activeCompanyId)) {
          candidats.push(ws.activeCompanyId);
        }
        for (const cid of Object.keys(ws.companies || {})) {
          if (!candidats.includes(cid)) candidats.push(cid);
        }

        let resolvedCid: string | null = null;
        let resolvedUser: any = null;
        for (const cid of candidats) {
          const comp = ws.companies?.[cid];
          const verif = verifierAccesUtilisateurEntreprise(ws, session, comp);
          if (verif.autorise) {
            resolvedCid = cid;
            resolvedUser = verif.user;
            break;
          }
        }

        if (resolvedCid) {
          if (ws.activeCompanyId !== resolvedCid) {
            workspacePourSession = { ...ws, activeCompanyId: resolvedCid };
          }
          if (resolvedUser?.role) {
            roleCourant = resolvedUser.role;
          }
          if (session.companyId !== resolvedCid) {
            const sessionsActuelles = chargerSessions();
            if (sessionsActuelles[session.id]) {
              sessionsActuelles[session.id] = {
                ...sessionsActuelles[session.id],
                companyId: resolvedCid,
                ...(roleCourant ? { userRole: roleCourant } : {}),
              };
              sauvegarderSessions(sessionsActuelles);
            }
          }
        }
      }

      const emailSession = obtenirEmailUtilisateurSession(ws, session);
      const pendingInvitations = session
        ? collecterInvitationsEnAttenteUtilisateur(ws, emailSession)
        : [];
      const userInfosSession = session
        ? trouverInfosUtilisateurDansEspace(workspacePourSession, session.userId)
        : null;

      const readNotificationKeys = session
        ? chargerClesNotificationsLuesExpress(session.userId)
        : [];
      const pendingPaymentAlerts = calculerAlertesPaiementsExpress(
        workspacePourSession,
        session,
        workspacePourSession?.activeCompanyId,
        roleCourant
      );

      const workspaceAssaini = assainirEspacePourReponse(workspacePourSession, session);
      const compPourRoute =
        attachedCompaniesCount > 0 && workspaceAssaini?.activeCompanyId
          ? workspaceAssaini.companies?.[workspaceAssaini.activeCompanyId]
          : null;
      const nextRoute = session
        ? resoudreRouteRedirectionServeur(workspacePourSession, session, compPourRoute, attachedCompaniesCount)
        : undefined;
      res.json({
        authenticated: Boolean(session),
        sessionToken: session?.id,
        currentUserId: session?.userId,
        currentUserName: session?.userName,
        currentUserEmail: emailSession || undefined,
        currentUserRole: roleCourant,
        isSuperuser: Boolean(session?.isSuperuser),
        isStaff: Boolean(session?.isStaff),
        attachedCompaniesCount,
        nextRoute,
        mustChangePassword: Boolean(userInfosSession?.mustChangePassword),
        passwordUpdatedAt: userInfosSession?.passwordUpdatedAt || null,
        pendingInvitations,
        readNotificationKeys,
        pendingPaymentAlerts,
        googleClientId: GOOGLE_CLIENT_ID || null,
        platform: { ...seed.CONFIG_PLATEFORME_DEFAUT, ...(ws.platform || {}) },
        workspace: workspaceAssaini,
        usedBytes,
      });
    });

    app.get('/api/v1/noyau/notifications/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const compId = String(
        req.headers['x-company-id'] || req.query.entreprise || session.companyId || ws.activeCompanyId || ''
      ).trim();
      const comp = compId ? ws.companies?.[compId] : null;
      const verif = comp ? verifierAccesUtilisateurEntreprise(ws, session, comp) : { autorise: false, user: null };
      const roleActif = verif.autorise ? verif.user?.role || session.userRole : null;
      res.json({
        ok: true,
        readNotificationKeys: chargerClesNotificationsLuesExpress(session.userId),
        pendingPaymentAlerts: calculerAlertesPaiementsExpress(
          ws,
          session,
          verif.autorise ? compId : null,
          roleActif
        ),
      });
    });

    app.post('/api/v1/noyau/notifications/lues/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const action = String(body.action || 'lire').trim().toLowerCase();
      if (action !== 'lire' && action !== 'non_lu') {
        res.status(400).json({ ok: false, error: 'Action invalide (attendu : lire ou non_lu).' });
        return;
      }
      const brutes = body.keys ?? (typeof body.key === 'string' ? [body.key] : []);
      const cles = normaliserClesNotificationsExpress(brutes);
      if (cles.length === 0) {
        res.status(400).json({ ok: false, error: 'Aucune clé de notification valide fournie.' });
        return;
      }
      const reg = chargerRegistreNotificationsLues();
      const actuelles = Object.prototype.hasOwnProperty.call(reg, session.userId)
        ? reg[session.userId]
        : [];
      let suivantes: string[];
      if (action === 'non_lu') {
        const aRetirer = new Set(cles);
        suivantes = actuelles.filter((k) => !aRetirer.has(k));
      } else {
        const fusion = [...cles, ...actuelles.filter((k) => !cles.includes(k))];
        suivantes = fusion.slice(0, MAX_CLES_NOTIF_UTILISATEUR);
      }
      reg[session.userId] = suivantes;
      sauvegarderRegistreNotificationsLues(reg);
      res.json({
        ok: true,
        readNotificationKeys: suivantes,
      });
    });

    app.post('/api/v1/noyau/entreprise-active/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      const companyId = String(
        req.body?.companyId || req.body?.entreprise_id || req.headers['x-company-id'] || ''
      ).trim();
      if (!companyId) {
        res.status(400).json({ ok: false, error: "Identifiant d'entreprise manquant." });
        return;
      }
      const ws = await chargerEspaceServeur();
      const comp = ws.companies?.[companyId];
      if (!comp) {
        res.status(404).json({ ok: false, error: 'Entreprise introuvable.' });
        return;
      }
      const verif = verifierAccesUtilisateurEntreprise(ws, session, comp);
      if (!verif.autorise) {
        res.status(403).json({
          ok: false,
          error: "Accès refusé : vous n'êtes pas membre actif de cette entreprise.",
        });
        return;
      }
      const roleCourant = verif.user?.role || session.userRole;
      ws.activeCompanyId = companyId;
      sauvegarderEspaceServeur(ws);

      const sessionsActuelles = chargerSessions();
      if (sessionsActuelles[session.id]) {
        sessionsActuelles[session.id] = {
          ...sessionsActuelles[session.id],
          companyId,
          userRole: roleCourant,
        };
        sauvegarderSessions(sessionsActuelles);
      }

      res.json({
        ok: true,
        companyId,
        currentUserRole: roleCourant,
        attachedCompaniesCount: compterEntreprisesRattacheesUtilisateur(ws, session.userId),
      });
    });

    app.post('/api/v1/noyau/preferences-operationnelles/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, detail: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const compId = String(
        req.headers['x-company-id'] || req.query.entreprise || session.companyId || ws.activeCompanyId || ''
      );
      const info = trouverEntrepriseEtMembrePourSession(ws, session, compId);
      if (!info) {
        res.status(403).json({ ok: false, detail: 'Accès refusé à cette entreprise.' });
        return;
      }
      const { comp, member } = info;
      if (!session.isSuperuser && !['Propriétaire', 'Administrateur'].includes(String(member.role || ''))) {
        res.status(403).json({ ok: false, detail: "Accès réservé à l'administration de l'entreprise." });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const changements: string[] = [];
      comp.settings = comp.settings && typeof comp.settings === 'object' ? comp.settings : {};

      if ('posPaymentMethodsConfig' in body) {
        if (!Array.isArray(body.posPaymentMethodsConfig)) {
          res.status(400).json({ ok: false, detail: 'Configuration des modes de paiement invalide.' });
          return;
        }
        const cleanList: any[] = [];
        for (const item of body.posPaymentMethodsConfig.slice(0, 20)) {
          if (!item || typeof item !== 'object') continue;
          const method = String(item.method || '').trim().toLowerCase().slice(0, 32);
          if (!method) continue;
          const isEnabled = method === 'especes' ? true : Boolean(item.isEnabled ?? true);
          const feeRaw = Number(item.feePercent ?? 0);
          const feePercent = Number.isFinite(feeRaw) ? Math.round(Math.max(0, Math.min(50, feeRaw)) * 100) / 100 : 0;
          cleanList.push({
            method,
            label: String(item.label || method).trim().slice(0, 80) || method,
            isEnabled,
            requiresReference: Boolean(item.requiresReference),
            feePercent,
          });
        }
        comp.settings.posPaymentMethodsConfig = cleanList;
        changements.push('modes de paiement POS');
      }

      if ('notificationPreferences' in body) {
        const rawPrefs = body.notificationPreferences;
        if (!rawPrefs || typeof rawPrefs !== 'object' || Array.isArray(rawPrefs)) {
          res.status(400).json({ ok: false, detail: "Préférences d'alertes invalides." });
          return;
        }
        comp.settings.notificationPreferences = {
          stockAlerts: rawPrefs.stockAlerts !== false,
          cashDiscrepancyAlerts: rawPrefs.cashDiscrepancyAlerts !== false,
          purchasingAlerts: rawPrefs.purchasingAlerts !== false,
          overdueAlerts: rawPrefs.overdueAlerts !== false,
          bankAlerts: rawPrefs.bankAlerts !== false,
          hrTaxAlerts: rawPrefs.hrTaxAlerts !== false,
        };
        changements.push("préférences d'alertes");
      }

      if (changements.length > 0) {
        comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs || [], {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: new Date().toISOString(),
          userId: session.userId,
          userName: member.name || session.userName,
          userRole: member.role,
          action: 'modification',
          entityType: 'Préférences opérationnelles',
          entityId: comp.settings.id || compId,
          entityLabel: comp.settings.name || 'Entreprise',
          afterSummary: changements.join(', '),
        });
        await sauvegarderEspaceServeur(ws);
      }

      res.json({
        ok: true,
        posPaymentMethodsConfig: comp.settings.posPaymentMethodsConfig || [],
        notificationPreferences: comp.settings.notificationPreferences || {
          stockAlerts: true,
          cashDiscrepancyAlerts: true,
          purchasingAlerts: true,
          overdueAlerts: true,
          bankAlerts: true,
          hrTaxAlerts: true,
        },
      });
    });

    app.put('/api/v1/noyau/espace/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise pour enregistrer les données.' });
        return;
      }
      const payload = req.body?.workspace;
      if (!payload || typeof payload !== 'object' || !payload.companies || !payload.activeCompanyId) {
        res.status(400).json({ detail: 'Instantané workspace invalide.' });
        return;
      }
      const seed = await obtenirSeedModule();
      // Préserver côté serveur la vérification téléphone ET les champs d'abonnement/paiements/tarifs
      const existant = await chargerEspaceServeur();
      const etatVerifServeur = new Map<
        string,
        {
          phoneE164?: string;
          phoneVerified?: boolean;
          phoneVerifiedAt?: string;
          passwordHash?: string;
          hasUsablePassword?: boolean;
          mustChangePassword?: boolean;
          passwordUpdatedAt?: string;
        }
      >();
      for (const comp of Object.values(existant.companies || {}) as any[]) {
        for (const u of comp.users || []) {
          etatVerifServeur.set(u.id, {
            phoneE164: u.phoneE164,
            phoneVerified: u.phoneVerified,
            phoneVerifiedAt: u.phoneVerifiedAt,
            passwordHash: u.passwordHash,
            hasUsablePassword: u.hasUsablePassword,
            mustChangePassword: u.mustChangePassword,
            passwordUpdatedAt: u.passwordUpdatedAt,
          });
        }
      }
      payload.plans = seed.obtenirCataloguePlans(existant.plans);
      if (!session.isSuperuser && existant.platform) {
        payload.platform = existant.platform;
      }
      payload.platformSuperusers = Array.isArray(existant.platformSuperusers)
        ? existant.platformSuperusers
        : [];
      payload.trialLedger =
        existant.trialLedger && typeof existant.trialLedger === 'object'
          ? existant.trialLedger
          : {};
      const CLES_INTERDITES_COMPTABLE_EXTERNE = [
        'invitations',
        'salesDocuments',
        'customerPayments',
        'customers',
        'products',
        'purchaseDocuments',
        'vendorPayments',
        'vendors',
        'purchaseOrders',
        'goodsReceipts',
        'employees',
        'payrollRuns',
        'leaveRequests',
        'expenseClaims',
        'projects',
        'timeEntries',
        'settings',
        'bankAccounts',
        'bankRules',
        'cheques',
        'recurringTemplates',
        'workflowRules',
        'locations',
        'warehouses',
        'customFieldDefs',
        'integrations',
        'crmOpportunities',
        'crmContracts',
        'customerReviews',
      ];
      const CHAMPS_PROFIL_PERSO_AUTORISES = new Set([
        'name',
        'jobTitle',
        'bio',
        'avatarDataUrl',
        'phone',
        'phoneE164',
        'preferredLanguage',
        'twoFactorEnabled',
        'lastLoginAt',
      ]);
      const CHAMPS_SECURITE_SERVEUR = new Set([
        'passwordHash',
        'hasUsablePassword',
        'mustChangePassword',
        'passwordUpdatedAt',
        'phoneVerified',
        'phoneVerifiedAt',
        'isSuperuser',
        'isStaff',
      ]);
      const normaliserUserPourComparaison = (u: any, ignorerProfilPerso = false): Record<string, unknown> => {
        const resObj: Record<string, unknown> = {};
        if (!u || typeof u !== 'object') return resObj;
        for (const k of Object.keys(u).sort()) {
          if (CHAMPS_SECURITE_SERVEUR.has(k)) continue;
          if (ignorerProfilPerso && CHAMPS_PROFIL_PERSO_AUTORISES.has(k)) continue;
          if (u[k] === undefined) continue;
          resObj[k] = u[k];
        }
        return resObj;
      };
      const mutationUtilisateursNonAdmin = (
        anciensUsers: any[],
        nouveauxUsers: any[],
        acteurId: string
      ): boolean => {
        const mapAnciens = new Map<string, any>();
        for (const u of anciensUsers || []) mapAnciens.set(String(u.id), u);
        if ((nouveauxUsers || []).length !== mapAnciens.size) return true;
        for (const u of nouveauxUsers || []) {
          const ref = mapAnciens.get(String(u.id));
          if (!ref) return true;
          const estSoi = String(u.id) === String(acteurId);
          const avant = JSON.stringify(normaliserUserPourComparaison(ref, estSoi));
          const apres = JSON.stringify(normaliserUserPourComparaison(u, estSoi));
          if (avant !== apres) return true;
        }
        return false;
      };
      const valeurJsonChangee = (a: unknown, b: unknown): boolean =>
        JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);

      // Préserver les entreprises existantes auxquelles l'utilisateur n'est pas rattaché
      if (!session.isSuperuser) {
        for (const [cid, cExist] of Object.entries(existant.companies || {}) as [string, any][]) {
          const acces = verifierAccesUtilisateurEntreprise(existant, session, cExist);
          if (!acces.autorise) {
            payload.companies[cid] = cExist;
          }
        }
      }

      for (const [compId, comp] of Object.entries(payload.companies || {}) as [string, any][]) {
        const compExistante = existant.companies?.[compId];
        if (compExistante) {
          const verifAcces = verifierAccesUtilisateurEntreprise(existant, session, compExistante);
          if (!verifAcces.autorise) {
            payload.companies[compId] = compExistante;
            continue;
          }
          // Préserver les clés financières omises lors d'une sauvegarde non financière
          for (const cleFin of [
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
            'posSessions',
            'posCashMovements',
            'posPromotions',
            'posPriceLists',
            'posRegisters',
            'stockBatches',
            'stockTransfers',
            'inventoryCounts',
          ]) {
            if (!(cleFin in comp) && cleFin in compExistante) {
              comp[cleFin] = compExistante[cleFin];
            }
          }
          const roleComp = String(verifAcces.user?.role || session.userRole || '');
          const estAdminComp =
            session.isSuperuser || roleComp === 'Propriétaire' || roleComp === 'Administrateur';

          if (!estAdminComp) {
            if (mutationUtilisateursNonAdmin(compExistante.users || [], comp.users || [], session.userId)) {
              res.status(403).json({
                ok: false,
                detail: 'Accès refusé : seuls les propriétaires et administrateurs peuvent gérer les utilisateurs.',
              });
              return;
            }
            if (valeurJsonChangee(compExistante.invitations || [], comp.invitations || [])) {
              res.status(403).json({
                ok: false,
                detail: 'Accès refusé : seuls les propriétaires et administrateurs peuvent gérer les invitations.',
              });
              return;
            }
            if (roleComp === 'Lecture seule') {
              const clesExistantes = new Set([
                ...Object.keys(compExistante),
                ...Object.keys(comp),
              ]);
              for (const k of clesExistantes) {
                if (['users', 'subscription', 'payments', 'subscriptionHistory'].includes(k)) continue;
                if (valeurJsonChangee(compExistante[k], comp[k])) {
                  res.status(403).json({
                    ok: false,
                    detail: 'Accès refusé : votre rôle Lecture seule ne permet aucune modification.',
                  });
                  return;
                }
              }
            }
            if (roleComp === 'Comptable externe') {
              for (const cle of CLES_INTERDITES_COMPTABLE_EXTERNE) {
                if (valeurJsonChangee(compExistante[cle], comp[cle])) {
                  res.status(403).json({
                    ok: false,
                    detail:
                      'Accès refusé : le rôle Comptable externe est limité à la révision comptable (aucun accès aux utilisateurs, à la facturation ni aux paramètres).',
                  });
                  return;
                }
              }
            }
          }

          // Synchroniser l'échéance à J+0 et bloquer toute écriture métier sur dossier expiré/annulé
          if (compExistante.subscription) {
            const evPut = seed.evaluerExpirationAbonnement({ subscription: compExistante.subscription });
            if (evPut.changed) {
              compExistante.subscription = evPut.subscription;
              if (evPut.historyEntry) {
                compExistante.subscriptionHistory = [
                  evPut.historyEntry,
                  ...(compExistante.subscriptionHistory || []),
                ];
              }
            }
            if (seed.estAbonnementVerrouille(compExistante.subscription)) {
              const clesVerif = new Set([
                ...Object.keys(compExistante),
                ...Object.keys(comp),
              ]);
              let modifieMetier = false;
              for (const k of clesVerif) {
                if (['users', 'subscription', 'payments', 'subscriptionHistory'].includes(k)) continue;
                if (valeurJsonChangee(compExistante[k], comp[k])) {
                  modifieMetier = true;
                  break;
                }
              }
              if (
                !modifieMetier &&
                mutationUtilisateursNonAdmin(compExistante.users || [], comp.users || [], session.userId)
              ) {
                modifieMetier = true;
              }
              if (modifieMetier) {
                if (evPut.changed) {
                  await sauvegarderEspaceServeur(existant);
                }
                res.status(402).json(construireErreur402Abonnement(compExistante.subscription));
                return;
              }
            }
          }

          comp.subscription = compExistante.subscription;
          comp.payments = compExistante.payments || [];
          comp.subscriptionHistory = compExistante.subscriptionHistory || [];
          if (Array.isArray(comp.integrations) && Array.isArray(compExistante.integrations)) {
            const secretsParId = new Map<string, Record<string, unknown>>();
            for (const oldIntg of compExistante.integrations) {
              if (oldIntg?.id) {
                secretsParId.set(oldIntg.id, {
                  ...(oldIntg.apiKeySecret ? { apiKeySecret: oldIntg.apiKeySecret } : {}),
                  ...(oldIntg.webhookSecret ? { webhookSecret: oldIntg.webhookSecret } : {}),
                  ...(oldIntg.apiKeyHint ? { apiKeyHint: oldIntg.apiKeyHint } : {}),
                  hasSecret: Boolean(oldIntg.hasSecret || oldIntg.apiKeySecret || oldIntg.webhookSecret),
                });
              }
            }
            comp.integrations = comp.integrations.map((intg: any) => {
              const { apiKeySecret: _as, webhookSecret: _ws, secret: _sec, ...sansSecret } = intg || {};
              const exist = secretsParId.get(intg?.id);
              return exist ? { ...sansSecret, ...exist } : sansSecret;
            });
          }
        } else {
          // Nouvelle entreprise ajoutée par un utilisateur connecté : initialiser son forfait gratuitement côté serveur
          const planGratuit = seed.trouverPlanParCode(payload.plans, 'gratuit_limite');
          const devisRes = seed.calculerDevisSouscription({
            plan: planGratuit,
            modality: 'gratuit',
            billingCycle: 'aucun',
          });
          if (devisRes.ok) {
            const { subscription, historyEntry } = seed.creerAbonnementInitial({
              companyId: compId,
              plan: planGratuit,
              devis: devisRes.devis,
              actorUserId: session.userId,
              actorName: session.userName,
            });
            comp.subscription = subscription;
            comp.payments = [];
            comp.subscriptionHistory = [historyEntry];
          }
        }

        if (Array.isArray(comp.users)) {
          const superuserIds = new Set(
            (payload.platformSuperusers || []).map((su: any) => su.id)
          );
          comp.users = comp.users.map((u: any) => {
            const ref = etatVerifServeur.get(u.id);
            const estSu = superuserIds.has(u.id) || Boolean(
              (compExistante?.users || []).find((cu: any) => cu.id === u.id)?.isSuperuser
            );
            const estStaff = estSu || Boolean(
              (compExistante?.users || []).find((cu: any) => cu.id === u.id)?.isStaff
            );
            const champsSecurite = ref
              ? {
                  ...(ref.passwordHash ? { passwordHash: ref.passwordHash } : {}),
                  ...(ref.hasUsablePassword !== undefined ? { hasUsablePassword: ref.hasUsablePassword } : {}),
                  ...(ref.mustChangePassword !== undefined ? { mustChangePassword: ref.mustChangePassword } : {}),
                  ...(ref.passwordUpdatedAt ? { passwordUpdatedAt: ref.passwordUpdatedAt } : {}),
                }
              : {};
            if (!ref) {
              return {
                ...u,
                phoneVerified: false,
                phoneVerifiedAt: undefined,
                ...(estSu ? { isSuperuser: true } : {}),
                ...(estStaff ? { isStaff: true } : {}),
              };
            }
            if (ref.phoneE164 !== u.phoneE164) {
              return {
                ...u,
                ...champsSecurite,
                phoneVerified: false,
                phoneVerifiedAt: undefined,
                ...(estSu ? { isSuperuser: true } : {}),
                ...(estStaff ? { isStaff: true } : {}),
              };
            }
            return {
              ...u,
              ...champsSecurite,
              phoneVerified: Boolean(ref.phoneVerified),
              phoneVerifiedAt: ref.phoneVerifiedAt,
              ...(estSu ? { isSuperuser: true } : {}),
              ...(estStaff ? { isStaff: true } : {}),
            };
          });

          if (session.isSuperuser) {
            const uSu = comp.users.find((u: any) => u.id === session.userId);
            if (uSu && Array.isArray(payload.platformSuperusers)) {
              payload.platformSuperusers = payload.platformSuperusers.map((su: any) =>
                su.id === session.userId
                  ? {
                      ...su,
                      name: uSu.name || su.name,
                      jobTitle: uSu.jobTitle,
                      bio: uSu.bio,
                      ...(uSu.avatarDataUrl ? { avatarDataUrl: uSu.avatarDataUrl } : { avatarDataUrl: undefined }),
                    }
                  : su
              );
            }
          }

          const anciensActifs = new Set(
            ((compExistante?.users || []) as any[]).filter((u) => u.isActive).map((u) => u.id)
          );
          const nouveauxActifs = comp.users.filter((u: any) => u.isActive && !anciensActifs.has(u.id));
          if (nouveauxActifs.length > 0 && compExistante) {
            const planComp = seed.trouverPlanParCode(payload.plans, comp.subscription?.planCode);
            const maxUsers = planComp?.limits?.maxUsers ?? null;
            const totalActifs = comp.users.filter((u: any) => u.isActive).length;
            if (maxUsers !== null && totalActifs > maxUsers) {
              res.status(403).json({
                detail: `Votre forfait actuel (« ${planComp?.name || 'Gratuit limité'} ») est limité à ${maxUsers} utilisateur actif. Passez à Pro PME pour ajouter d'autres utilisateurs.`,
              });
              return;
            }
          }
        }
      }
      const usedBytes = sauvegarderEspaceServeur(payload);
      res.json({ ok: true, usedBytes, updatedAt: new Date().toISOString() });
    });

    app.post('/api/v1/noyau/espace/reinitialiser/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      const seed = await obtenirSeedModule();
      const frais = seed.creerEspaceInitial();
      assurerSuperutilisateurPlateforme(frais);
      const usedBytes = sauvegarderEspaceServeur(frais);
      const compFrais = frais.companies[frais.activeCompanyId];
      const userFrais = compFrais?.users?.find((u: any) => u.isActive) || compFrais?.users?.[0];
      res.json({
        ok: true,
        authenticated: true,
        currentUserId: userFrais?.id || session.userId,
        currentUserName: userFrais?.name || session.userName,
        currentUserRole: userFrais?.role || session.userRole,
        workspace: assainirEspacePourReponse(frais, {
          ...session,
          userId: userFrais?.id || session.userId,
          companyId: frais.activeCompanyId,
          isSuperuser: Boolean(userFrais?.isSuperuser || session.isSuperuser),
        }),
        usedBytes,
      });
    });

    app.post('/api/v1/noyau/taxes/enregistrer/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, detail: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const compId = String(body.companyId || req.headers['x-company-id'] || ws.activeCompanyId || '').trim();
      const info = trouverEntrepriseEtMembrePourSession(ws, session, compId);
      if (!info) {
        res.status(403).json({ ok: false, detail: "Accès refusé à cette entreprise." });
        return;
      }
      const rolesComptabilite = new Set(['Propriétaire', 'Administrateur', 'Comptable']);
      if (!session.isSuperuser && !rolesComptabilite.has(String(info.member.role || ''))) {
        res.status(403).json({
          ok: false,
          detail: 'Accès refusé : seuls les propriétaires, administrateurs et comptables peuvent configurer les taxes.',
        });
        return;
      }
      if (info.comp.subscription) {
        const ev = seed.evaluerExpirationAbonnement({ subscription: info.comp.subscription });
        if (ev.changed) {
          info.comp.subscription = ev.subscription;
          if (ev.historyEntry) {
            info.comp.subscriptionHistory = [ev.historyEntry, ...(info.comp.subscriptionHistory || [])];
          }
          await sauvegarderEspaceServeur(ws);
        }
        if (seed.estAbonnementVerrouille(info.comp.subscription)) {
          res.status(402).json(
            construireErreur402Abonnement(
              info.comp.subscription,
              info.comp.subscription.status === 'en_attente_paiement'
                ? 'Finalisez le paiement de votre abonnement pour configurer les taxes.'
                : 'Votre abonnement est arrivé à échéance. Renouvelez votre forfait pour configurer les taxes.'
            )
          );
          return;
        }
      }

      const rawId = String(body.id || '').trim().slice(0, 80);
      const code = String(body.code || '').trim().toUpperCase().slice(0, 32);
      const name = String(body.name || '').trim().slice(0, 120);
      if (!code || !name) {
        res.status(400).json({ ok: false, detail: 'Le code et le nom de la taxe sont obligatoires.' });
        return;
      }

      const rawRate = Number(String(body.ratePercent ?? body.rate_percent ?? 0).replace(',', '.'));
      if (!Number.isFinite(rawRate) || rawRate < 0 || rawRate > 100) {
        res.status(400).json({ ok: false, detail: 'Le taux (%) doit être compris entre 0 et 100.' });
        return;
      }
      const ratePercent = Math.round(rawRate * 1000) / 1000;

      const isWithholding = Boolean(body.isWithholding ?? body.is_withholding ?? false);
      const isCompound = Boolean(body.isCompound ?? body.is_compound ?? false);
      const isActive =
        body.isActive !== undefined
          ? Boolean(body.isActive)
          : body.is_active !== undefined
            ? Boolean(body.is_active)
            : true;

      const scopesValides = new Set(['ventes', 'achats', 'les_deux']);
      const scope = String(body.scope || 'les_deux').trim();
      if (!scopesValides.has(scope)) {
        res.status(400).json({ ok: false, detail: 'La portée du taux de taxe est invalide.' });
        return;
      }

      const categoriesValides = new Set(['tva', 'tca', 'taxe_vente', 'itbis', 'retenue_source', 'acompte', 'exonere']);
      const category = String(body.category || (isWithholding ? 'retenue_source' : 'tca')).trim();
      if (!categoriesValides.has(category)) {
        res.status(400).json({ ok: false, detail: 'La catégorie de taxe est invalide.' });
        return;
      }

      info.comp.taxRates = Array.isArray(info.comp.taxRates) ? info.comp.taxRates : [];
      const existingIdx = rawId
        ? info.comp.taxRates.findIndex((t: any) => String(t?.id || '') === rawId)
        : -1;
      const existing = existingIdx >= 0 ? info.comp.taxRates[existingIdx] : null;
      const estCreation = existing === null;

      const conflitCode = info.comp.taxRates.some(
        (t: any) =>
          String(t?.code || '').trim().toUpperCase() === code &&
          (estCreation || String(t?.id || '') !== String(existing.id))
      );
      if (conflitCode) {
        res.status(400).json({ ok: false, detail: `Un taux de taxe avec le code « ${code} » existe déjà.` });
        return;
      }

      const collectedAccountId = String(
        body.collectedAccountId ||
          existing?.collectedAccountId ||
          (isWithholding ? 'acc_2420' : 'acc_2410')
      ).trim();
      const deductibleAccountId = String(
        body.deductibleAccountId ||
          existing?.deductibleAccountId ||
          (isWithholding ? 'acc_1420' : 'acc_1410')
      ).trim();

      const taxRateObj = {
        id: existing ? String(existing.id) : rawId || seed.identifiantSuivantMoteur('tax'),
        code,
        name,
        ratePercent,
        scope,
        category,
        isCompound,
        isWithholding,
        collectedAccountId,
        deductibleAccountId,
        isActive,
      };

      if (existingIdx >= 0) {
        info.comp.taxRates[existingIdx] = taxRateObj;
      } else {
        info.comp.taxRates.push(taxRateObj);
      }

      const nowIso = new Date().toISOString();
      info.comp.auditLogs = seed.ajouterJournalAuditScelle(info.comp.auditLogs || [], {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: session.userId,
        userName: info.member.name || session.userName,
        userRole: info.member.role,
        action: estCreation ? 'création' : 'modification',
        entityType: 'Taux de taxe',
        entityId: taxRateObj.id,
        entityLabel: `${taxRateObj.code} — ${taxRateObj.name}`,
        afterSummary: `${taxRateObj.ratePercent} % · ${taxRateObj.scope} · ${taxRateObj.isActive ? 'actif' : 'inactif'}`,
      });

      await sauvegarderEspaceServeur(ws);
      res.status(estCreation ? 201 : 200).json({
        ok: true,
        created: estCreation,
        taxRate: taxRateObj,
        auditLog: info.comp.auditLogs[0],
      });
    });

    app.post('/api/v1/noyau/integrations/configurer/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const companyIdCible = String(req.body?.companyId || session.companyId || ws.activeCompanyId || '').trim();
      const comp = ws.companies?.[companyIdCible];
      if (!comp) {
        res.status(404).json({ ok: false, error: 'Entreprise introuvable.' });
        return;
      }
      const acces = verifierAccesUtilisateurEntreprise(ws, session, comp);
      if (!acces.autorise) {
        res.status(403).json({ ok: false, error: 'Accès refusé à cette entreprise.' });
        return;
      }
      const roleActeur = acces.user?.role || session.userRole;
      if (!session.isSuperuser && !['Propriétaire', 'Administrateur'].includes(roleActeur)) {
        res.status(403).json({
          ok: false,
          error: 'Seuls les propriétaires et administrateurs peuvent configurer une intégration.',
        });
        return;
      }
      if (comp.subscription && seed.estAbonnementVerrouille(comp.subscription)) {
        res.status(402).json(construireErreur402Abonnement(comp.subscription));
        return;
      }

      const integrationId = String(req.body?.integrationId || '').trim();
      const cible = (comp.integrations || []).find((i: any) => i.id === integrationId);
      if (!cible) {
        res.status(404).json({ ok: false, error: 'Intégration introuvable.' });
        return;
      }

      const modeRaw = String(req.body?.mode || cible.mode || 'simulation').trim();
      const mode = (['simulation', 'api', 'webhook'].includes(modeRaw) ? modeRaw : 'simulation') as
        | 'simulation'
        | 'api'
        | 'webhook';
      const freqRaw = String(req.body?.syncFrequency || cible.syncFrequency || 'manuel').trim();
      const syncFrequency = (['manuel', 'horaire', 'quotidien', 'temps_reel'].includes(freqRaw)
        ? freqRaw
        : 'manuel') as 'manuel' | 'horaire' | 'quotidien' | 'temps_reel';
      const sandboxMode = Boolean(req.body?.sandboxMode);
      const endpointUrl = String(req.body?.endpointUrl || '').trim();

      if (mode === 'api' || mode === 'webhook') {
        const verifUrl = seed.validerUrlIntegrationExterne(endpointUrl);
        if (!verifUrl.ok) {
          res.status(400).json({ ok: false, error: verifUrl.error });
          return;
        }
      }

      const apiKeyBrut = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
      const clearSecret = Boolean(req.body?.clearSecret);
      let apiKeySecret = cible.apiKeySecret as string | undefined;
      let apiKeyHint = cible.apiKeyHint as string | undefined;
      let hasSecret = Boolean(cible.hasSecret || cible.apiKeySecret);

      if (clearSecret) {
        apiKeySecret = undefined;
        apiKeyHint = undefined;
        hasSecret = false;
      } else if (apiKeyBrut) {
        apiKeySecret = apiKeyBrut;
        apiKeyHint = `••••${apiKeyBrut.slice(-4)}`;
        hasSecret = true;
      }

      const statusSouhaite =
        req.body?.status === 'connectée' || req.body?.status === 'déconnectée'
          ? req.body.status
          : mode !== 'simulation'
            ? 'connectée'
            : cible.status;

      const maintenant = new Date().toISOString();
      const maj = {
        ...cible,
        mode,
        endpointUrl: mode === 'simulation' ? endpointUrl || undefined : endpointUrl,
        syncFrequency,
        sandboxMode,
        status: statusSouhaite,
        ...(apiKeySecret ? { apiKeySecret } : {}),
        ...(apiKeyHint ? { apiKeyHint } : {}),
        hasSecret,
        syncLogs: [
          {
            date: maintenant,
            message:
              mode === 'simulation'
                ? 'Configuration enregistrée en mode simulation locale.'
                : `Configuration ${mode.toUpperCase()} enregistrée (${endpointUrl}).`,
            status: 'info',
          },
          ...(Array.isArray(cible.syncLogs) ? cible.syncLogs.slice(0, 24) : []),
        ],
      };
      if (clearSecret) {
        delete maj.apiKeySecret;
        delete maj.apiKeyHint;
      }

      comp.integrations = (comp.integrations || []).map((i: any) => (i.id === integrationId ? maj : i));
      comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: maintenant,
        userId: session.userId,
        userName: session.userName,
        userRole: roleActeur,
        action: 'modification',
        entityType: 'Intégration externe',
        entityId: maj.id,
        entityLabel: maj.name,
        afterSummary: `Mode : ${mode}${endpointUrl ? ` · ${endpointUrl}` : ''}`,
      });
      sauvegarderEspaceServeur(ws);
      res.json({ ok: true, integration: assainirIntegrationPourReponse(maj) });
    });

    app.post('/api/v1/noyau/integrations/tester/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const companyIdCible = String(req.body?.companyId || session.companyId || ws.activeCompanyId || '').trim();
      const comp = ws.companies?.[companyIdCible];
      if (!comp) {
        res.status(404).json({ ok: false, error: 'Entreprise introuvable.' });
        return;
      }
      const acces = verifierAccesUtilisateurEntreprise(ws, session, comp);
      if (!acces.autorise) {
        res.status(403).json({ ok: false, error: 'Accès refusé à cette entreprise.' });
        return;
      }
      const roleActeur = acces.user?.role || session.userRole;
      if (!session.isSuperuser && !['Propriétaire', 'Administrateur'].includes(roleActeur)) {
        res.status(403).json({
          ok: false,
          error: 'Seuls les propriétaires et administrateurs peuvent tester une intégration.',
        });
        return;
      }
      if (comp.subscription && seed.estAbonnementVerrouille(comp.subscription)) {
        res.status(402).json(construireErreur402Abonnement(comp.subscription));
        return;
      }

      const integrationId = String(req.body?.integrationId || '').trim();
      const cible = (comp.integrations || []).find((i: any) => i.id === integrationId);
      if (!cible) {
        res.status(404).json({ ok: false, error: 'Intégration introuvable.' });
        return;
      }

      const mode = (cible.mode || 'simulation') as 'simulation' | 'api' | 'webhook';
      const maintenant = new Date().toISOString();

      if (mode === 'simulation') {
        const message =
          'Test simulé localement : aucun flux bancaire ou API externe réel contacté.';
        const maj = {
          ...cible,
          lastSyncAt: maintenant,
          lastTestAt: maintenant,
          lastTestStatus: 'simule',
          lastTestMessage: message,
          syncLogs: [
            { date: maintenant, message, status: 'info' },
            ...(Array.isArray(cible.syncLogs) ? cible.syncLogs.slice(0, 24) : []),
          ],
        };
        comp.integrations = (comp.integrations || []).map((i: any) => (i.id === integrationId ? maj : i));
        sauvegarderEspaceServeur(ws);
        res.json({
          ok: true,
          simulated: true,
          message,
          integration: assainirIntegrationPourReponse(maj),
        });
        return;
      }

      const endpointUrl = String(req.body?.endpointUrl || cible.endpointUrl || '').trim();
      const verifUrl = seed.validerUrlIntegrationExterne(endpointUrl);
      if (!verifUrl.ok) {
        res.status(400).json({ ok: false, error: verifUrl.error });
        return;
      }

      // Protection anti-rebond DNS : vérifier que toutes les IP résolues sont publiquement routables
      try {
        const resolved = await dns.lookup(verifUrl.url.hostname, { all: true });
        if (!resolved || resolved.length === 0 || resolved.some((r) => !seed.estIpPubliqueRoutable(r.address))) {
          res.status(400).json({
            ok: false,
            error: 'Résolution DNS bloquée : cible vers une adresse IP privée ou non routable.',
          });
          return;
        }
      } catch {
        res.status(400).json({
          ok: false,
          error: `Impossible de résoudre le nom d'hôte (${verifUrl.url.hostname}).`,
        });
        return;
      }

      const t0 = Date.now();
      let testOk = false;
      let httpStatus: number | undefined;
      let testMessage = '';
      try {
        const headers: Record<string, string> = {
          'User-Agent': 'ClairLivre-Integration-Check/1.0',
        };
        if (cible.apiKeySecret) {
          headers.Authorization = `Bearer ${cible.apiKeySecret}`;
        }
        const reponse = await fetch(verifUrl.url.toString(), {
          method: mode === 'webhook' ? 'HEAD' : 'GET',
          redirect: 'error',
          headers,
          signal: AbortSignal.timeout(4500),
        });
        httpStatus = reponse.status;
        const latencyMs = Date.now() - t0;
        testOk = reponse.ok || reponse.status === 401 || reponse.status === 405;
        testMessage = testOk
          ? `Endpoint joignable (HTTP ${reponse.status}, ${latencyMs} ms).`
          : `Réponse distante HTTP ${reponse.status} (${latencyMs} ms).`;
      } catch (err) {
        const latencyMs = Date.now() - t0;
        testOk = false;
        testMessage =
          err instanceof Error
            ? `Échec connexion (${latencyMs} ms) : ${err.message}`
            : 'Échec de connexion réseau.';
      }

      const maj = {
        ...cible,
        status: testOk ? 'connectée' : cible.status,
        lastSyncAt: testOk ? maintenant : cible.lastSyncAt,
        lastTestAt: maintenant,
        lastTestStatus: testOk ? 'ok' : 'erreur',
        lastTestMessage: testMessage,
        syncLogs: [
          {
            date: maintenant,
            message: testMessage,
            status: testOk ? 'succès' : 'erreur',
          },
          ...(Array.isArray(cible.syncLogs) ? cible.syncLogs.slice(0, 24) : []),
        ],
      };
      comp.integrations = (comp.integrations || []).map((i: any) => (i.id === integrationId ? maj : i));
      sauvegarderEspaceServeur(ws);
      res.status(testOk ? 200 : 502).json({
        ok: testOk,
        simulated: false,
        httpStatus,
        message: testMessage,
        integration: assainirIntegrationPourReponse(maj),
        ...(testOk ? {} : { error: testMessage }),
      });
    });

    const handlerImportMassePaie = async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const companyIdCible = String(
        req.body?.companyId || session.companyId || ws.activeCompanyId || ''
      ).trim();
      const comp = ws.companies?.[companyIdCible];
      if (!comp) {
        res.status(404).json({ ok: false, error: 'Entreprise introuvable.' });
        return;
      }
      const acces = verifierAccesUtilisateurEntreprise(ws, session, comp);
      if (!acces.autorise) {
        res.status(403).json({ ok: false, error: 'Accès refusé à cette entreprise.' });
        return;
      }
      const roleActeur = String(acces.user?.role || session.userRole || '');
      if (
        !session.isSuperuser &&
        !['Propriétaire', 'Administrateur', 'Comptable'].includes(roleActeur)
      ) {
        res.status(403).json({
          ok: false,
          error:
            "Seuls les propriétaires, administrateurs ou comptables peuvent exécuter un import massif.",
        });
        return;
      }
      if (comp.subscription && seed.estAbonnementVerrouille(comp.subscription)) {
        res.status(402).json(construireErreur402Abonnement(comp.subscription));
        return;
      }

      const typeImport = String(req.body?.type || '').trim() as
        | 'employes'
        | 'prestataires'
        | 'notes_frais';
      if (!['employes', 'prestataires', 'notes_frais'].includes(typeImport)) {
        res.status(400).json({ ok: false, error: "Type d'import massif invalide." });
        return;
      }

      if (typeImport === 'employes') {
        const accesPaie = seed.verifierAccesFonctionnalite(comp, ws.plans, 'payroll');
        if (!accesPaie.allowed) {
          res.status(403).json({
            ok: false,
            error: accesPaie.reason || 'La gestion des employés est réservée au forfait Pro.',
          });
          return;
        }
      }

      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : null;
      if (!rawRows || rawRows.length === 0) {
        res.status(400).json({ ok: false, error: 'Aucune ligne fournie pour importation.' });
        return;
      }
      if (rawRows.length > 500) {
        res.status(400).json({
          ok: false,
          error: 'Le lot est limité à 500 lignes par import.',
        });
        return;
      }

      const primaryCurrency = String(comp.settings?.primaryCurrency || 'USD').toUpperCase();
      const todayIso = new Date().toISOString().slice(0, 10);
      const maintenant = new Date().toISOString();

      const validees = seed.analyserEtValiderLignesImportMassePaie(typeImport, rawRows, {
        primaryCurrency,
        todayIso,
        employees: comp.employees || [],
        vendors: comp.vendors || [],
        accounts: comp.accounts || [],
        taxRates: comp.taxRates || [],
        projects: comp.projects || [],
      });

      const created: unknown[] = [];
      const rejected: { rowIndex: number; label: string; reason: string }[] = [];

      if (typeImport === 'employes') {
        const codesExistants = new Set<string>(
          (comp.employees || []).map((e: any) => String(e.code || '').trim().toUpperCase())
        );
        let seqEmp = (comp.employees || []).length + 1;
        const domainFallback = (String(comp.settings?.email || '').split('@')[1] || 'entreprise.com').trim();
        const nouveauxEmployes: any[] = [];

        for (const ligne of validees) {
          const d = ligne.data as any;
          if (!ligne.isValid) {
            rejected.push({
              rowIndex: ligne.rowIndex,
              label: `${d.firstName || ''} ${d.lastName || ''}`.trim() || `Ligne ${ligne.rowIndex}`,
              reason: Object.values(ligne.errors).join(' · '),
            });
            continue;
          }
          let codeFinal = String(d.code || '').trim().toUpperCase();
          if (!codeFinal) {
            do {
              codeFinal = `EMP-${String(seqEmp).padStart(3, '0')}`;
              seqEmp += 1;
            } while (codesExistants.has(codeFinal));
          }
          codesExistants.add(codeFinal);
          const emailFinal =
            String(d.email || '').trim().toLowerCase() ||
            `${(String(d.firstName || 'emp').toLowerCase().replace(/[^a-z0-9]/g, '') || 'emp')}.${seqEmp}@${domainFallback}`;

          const emp = {
            id: seed.identifiantSuivantMoteur('emp'),
            code: codeFinal,
            firstName: String(d.firstName).trim(),
            lastName: String(d.lastName).trim(),
            roleTitle: String(d.roleTitle || 'Collaborateur').trim(),
            department: String(d.department || 'Opérations').trim(),
            email: emailFinal,
            phone: String(d.phone || comp.settings?.phone || '').trim(),
            nif: String(d.nif || '').trim() || undefined,
            cin: String(d.cin || '').trim() || undefined,
            hireDate: String(d.hireDate || todayIso).trim(),
            contractType: (d.contractType || 'CDI') as 'CDI' | 'CDD' | 'Consultant',
            baseSalaryCents: seed.versCentimes(
              Number(String(d.baseSalary).replace(',', '.')) || 0,
              primaryCurrency
            ),
            transportAllowanceCents: seed.versCentimes(
              Number(String(d.transportAllowance || '0').replace(',', '.')) || 0,
              primaryCurrency
            ),
            paymentMethod: (d.paymentMethod || 'virement') as 'virement' | 'especes' | 'cheque',
            leaveBalanceDays: 15,
            isActive: true,
          };
          nouveauxEmployes.push(emp);
          created.push(emp);
        }

        if (nouveauxEmployes.length > 0) {
          comp.employees = [...nouveauxEmployes, ...(comp.employees || [])];
        }
      } else if (typeImport === 'prestataires') {
        const codesExistants = new Set<string>(
          (comp.vendors || []).map((v: any) => String(v.code || '').trim().toUpperCase())
        );
        let seqVend = (comp.vendors || []).length + 1;
        const compteChargeDefaut =
          (comp.accounts || []).find((a: any) => a.code === '6150' || a.code === '6110')?.id ||
          (comp.accounts || []).find((a: any) => a.nature === 'charges')?.id ||
          (comp.accounts || [])[0]?.id ||
          '';
        const taxeDefaut =
          (comp.taxRates || []).find((t: any) => !t.isWithholding && t.isActive)?.id ||
          (comp.taxRates || [])[0]?.id ||
          '';
        const nouveauxPrestataires: any[] = [];

        for (const ligne of validees) {
          const d = ligne.data as any;
          if (!ligne.isValid) {
            rejected.push({
              rowIndex: ligne.rowIndex,
              label: String(d.name || '').trim() || `Ligne ${ligne.rowIndex}`,
              reason: Object.values(ligne.errors).join(' · '),
            });
            continue;
          }
          let codeFinal = String(d.code || '').trim().toUpperCase();
          if (!codeFinal) {
            do {
              codeFinal = `PRES-${String(seqVend).padStart(3, '0')}`;
              seqVend += 1;
            } while (codesExistants.has(codeFinal));
          }
          codesExistants.add(codeFinal);
          const delai =
            String(d.paymentTermsDays || '').trim() === ''
              ? 30
              : Math.max(0, Math.min(365, parseInt(String(d.paymentTermsDays), 10) || 30));

          const prestataire = {
            id: seed.identifiantSuivantMoteur('vnd'),
            code: codeFinal,
            name: String(d.name).trim(),
            email: String(d.email || '').trim().toLowerCase(),
            phone: String(d.phone || '').trim(),
            address: String(d.address || '').trim(),
            city: String(d.city || comp.settings?.city || '').trim(),
            nif: String(d.nif || '').trim() || undefined,
            paymentTermsDays: delai,
            currency: String(d.currency || primaryCurrency).trim().toUpperCase(),
            defaultExpenseAccountId: compteChargeDefaut,
            defaultTaxId: taxeDefaut,
            subjectToWithholding: String(d.subjectToWithholding || 'oui').toLowerCase() !== 'non',
            isContractor: true,
            isActive: true,
            createdAt: maintenant,
          };
          nouveauxPrestataires.push(prestataire);
          created.push(prestataire);
        }

        if (nouveauxPrestataires.length > 0) {
          comp.vendors = [...nouveauxPrestataires, ...(comp.vendors || [])];
        }
      } else {
        // notes_frais
        let seqNdf = (comp.expenseClaims || []).length + 16;
        const nouvellesNotes: any[] = [];

        for (const ligne of validees) {
          const d = ligne.data as any;
          const meta = ligne.resolvedMeta;
          if (!ligne.isValid || !meta?.employeeId || !meta?.accountId || !meta?.subtotalCents) {
            rejected.push({
              rowIndex: ligne.rowIndex,
              label:
                `${d.employeeRef || ''} — ${d.description || ''}`.trim() ||
                `Ligne ${ligne.rowIndex}`,
              reason: Object.values(ligne.errors).join(' · ') || 'Données note de frais invalides',
            });
            continue;
          }
          const num = `NDF-${String(d.date || todayIso).slice(0, 4)}-${String(seqNdf).padStart(3, '0')}`;
          seqNdf += 1;
          const note = {
            id: seed.identifiantSuivantMoteur('ec'),
            number: num,
            employeeId: meta.employeeId,
            employeeName: meta.employeeName || String(d.employeeRef),
            date: String(d.date),
            categoryAccountId: meta.accountId,
            taxRateId: meta.taxRateId || '',
            ...(meta.projectId ? { projectId: meta.projectId } : {}),
            description: String(d.description).trim(),
            subtotalCents: meta.subtotalCents,
            taxCents: meta.taxCents || 0,
            totalCents: meta.totalCents || meta.subtotalCents,
            status: 'soumise' as const,
          };
          nouvellesNotes.push(note);
          created.push(note);
        }

        if (nouvellesNotes.length > 0) {
          comp.expenseClaims = [...nouvellesNotes, ...(comp.expenseClaims || [])];
        }
      }

      if (created.length > 0) {
        comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: maintenant,
          userId: session.userId,
          userName: session.userName,
          userRole: roleActeur,
          action: 'création',
          entityType: `Import massif (${typeImport})`,
          entityId: comp.settings.id,
          entityLabel: `${created.length} créé(s) / ${rejected.length} rejeté(s)`,
          afterSummary: `Type=${typeImport} · Créés=${created.length} · Rejetés=${rejected.length}`,
        });
        sauvegarderEspaceServeur(ws);
      }

      res.status(created.length > 0 ? 201 : 200).json({
        ok: true,
        type: typeImport,
        createdCount: created.length,
        rejectedCount: rejected.length,
        created,
        rejected,
        workspace: assainirEspacePourReponse(ws, session),
      });
    };
    app.post('/api/v1/paie/import-masse/', handlerImportMassePaie);
    app.post('/api/v1/paie-projets/import-masse/', handlerImportMassePaie);

    app.post('/api/v1/auth/connexion-rapide/', async (req: Request, res: Response) => {
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const comp = ws.companies[ws.activeCompanyId];
      const utilisateurId = req.body?.utilisateurId as string | undefined;

      const superuserCible =
        !IS_PRODUCTION && utilisateurId && Array.isArray(ws.platformSuperusers)
          ? ws.platformSuperusers.find((su: any) => su.id === utilisateurId && su.isActive)
          : undefined;

      if (superuserCible) {
        const maintenant = new Date().toISOString();
        ws.platformSuperusers = ws.platformSuperusers.map((u: any) =>
          u.id === superuserCible.id ? { ...u, lastLoginAt: maintenant } : u
        );
        const attachedCompaniesCount = compterEntreprisesRattacheesUtilisateur(ws, superuserCible.id);
        const premiereEntrepriseSu =
          attachedCompaniesCount > 0
            ? (Object.values(ws.companies || {}) as any[]).find((c) =>
                (c.users || []).some((u: any) => u.id === superuserCible.id && u.isActive)
              )
            : undefined;
        if (premiereEntrepriseSu?.settings?.id) {
          ws.activeCompanyId = premiereEntrepriseSu.settings.id;
        }
        sauvegarderEspaceServeur(ws);
        const roleAffiche = superuserCible.role || 'Superutilisateur plateforme';
        const session = creerSession(req, res, {
          userId: superuserCible.id,
          userName: superuserCible.name,
          userRole: roleAffiche,
          companyId: premiereEntrepriseSu ? premiereEntrepriseSu.settings.id : null,
          isSuperuser: true,
          isStaff: true,
        });
        res.json({
          ok: true,
          sessionToken: session.id,
          currentUserId: superuserCible.id,
          currentUserName: superuserCible.name,
          currentUserRole: roleAffiche,
          isSuperuser: true,
          isStaff: true,
          attachedCompaniesCount,
          pendingInvitations: collecterInvitationsEnAttenteUtilisateur(ws, superuserCible.email),
          workspace: assainirEspacePourReponse(ws, session),
        });
        return;
      }

      const cible =
        (utilisateurId ? comp.users.find((u: any) => u.id === utilisateurId) : undefined) ||
        comp.users.find((u: any) => u.isActive) ||
        comp.users[0];
      if (!cible) {
        res.status(404).json({ ok: false, error: 'Aucun utilisateur disponible.' });
        return;
      }
      const maintenant = new Date().toISOString();
      comp.users = comp.users.map((u: any) => (u.id === cible.id ? { ...u, lastLoginAt: maintenant } : u));
      comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: maintenant,
        userId: cible.id,
        userName: cible.name,
        userRole: cible.role,
        action: 'connexion',
        entityType: 'Session utilisateur',
        entityId: cible.id,
        entityLabel: cible.name,
        afterSummary: "Connexion API depuis l'accueil",
      });
      sauvegarderEspaceServeur(ws);
      const isSuperuser = Boolean(cible.isSuperuser);
      const isStaff = Boolean(cible.isStaff || cible.isSuperuser);
      const attachedCompaniesCount = compterEntreprisesRattacheesUtilisateur(ws, cible.id);
      const session = creerSession(req, res, {
        userId: cible.id,
        userName: cible.name,
        userRole: cible.role,
        companyId: comp.settings.id,
        isSuperuser,
        isStaff,
      });
      res.json({
        ok: true,
        sessionToken: session.id,
        currentUserId: cible.id,
        currentUserName: cible.name,
        currentUserRole: cible.role,
        isSuperuser,
        isStaff,
        attachedCompaniesCount,
        pendingInvitations: collecterInvitationsEnAttenteUtilisateur(ws, cible.email),
        workspace: assainirEspacePourReponse(ws, session),
      });
    });

    app.post('/api/v1/auth/connexion/', async (req: Request, res: Response) => {
      const ip = extraireIpCliente(req);
      const identifiant = String(req.body?.identifier || req.body?.email || '').trim();
      const identNorm = identifiant.toLowerCase();
      const password = String(req.body?.password || '');
      const twoFactorCode = req.body?.twoFactorCode ? String(req.body.twoFactorCode) : '';

      if (!identifiant) {
        res.status(400).json({ ok: false, error: "Veuillez saisir votre adresse e-mail ou nom d'utilisateur." });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ ok: false, error: 'Le mot de passe doit contenir au moins 6 caractères.' });
        return;
      }

      const limIp = verifierLimiteDebit('auth_ip', ip, AUTH_RATE_LIMIT_IP_15M);
      if (!limIp.ok) {
        res.status(429).json({
          ok: false,
          error: 'Trop de tentatives récentes. Veuillez patienter avant de réessayer.',
          retryAfterSeconds: limIp.retryAfterSeconds,
        });
        return;
      }
      const limIdent = verifierLimiteDebit('auth_ident', identNorm, AUTH_RATE_LIMIT_IDENT_15M);
      if (!limIdent.ok) {
        res.status(429).json({
          ok: false,
          error: 'Trop de tentatives pour cet identifiant. Veuillez patienter avant de réessayer.',
          retryAfterSeconds: limIdent.retryAfterSeconds,
        });
        return;
      }

      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const estEmail = identifiant.includes('@');
      const correspondances = rechercherUtilisateursDansEspace(ws, (u) => {
        if (estEmail) {
          return String(u.email || '').trim().toLowerCase() === identNorm;
        }
        return String(u.username || '').trim().toLowerCase() === identNorm;
      });

      if (correspondances.length > 1) {
        console.warn(`[auth] Ambiguïté détectée (${correspondances.length} comptes) pour ${estEmail ? 'email' : 'username'}.`);
        enregistrerEvenementLimite('auth_ip', ip);
        enregistrerEvenementLimite('auth_ident', identNorm);
        res.status(401).json({ ok: false, error: 'Identifiant ou mot de passe incorrect.' });
        return;
      }

      const trouve = correspondances[0];
      const entrepriseTrouvee = trouve?.comp || null;
      const utilisateurTrouve = trouve?.user;

      if (!utilisateurTrouve || !utilisateurTrouve.isActive) {
        enregistrerEvenementLimite('auth_ip', ip);
        enregistrerEvenementLimite('auth_ident', identNorm);
        assurerStructuresPlateforme(ws);
        ws.platformFailedLogins.unshift({
          id: `fl_${crypto.randomBytes(4).toString('hex')}`,
          email: utilisateurTrouve?.email || identifiant,
          ipAddress: ip,
          userAgent: String(req.headers['user-agent'] || '').slice(0, 255),
          reason: utilisateurTrouve && !utilisateurTrouve.isActive ? 'Compte désactivé' : 'Identifiants invalides',
          createdAt: new Date().toISOString(),
        });
        ws.platformFailedLogins = ws.platformFailedLogins.slice(0, 200);
        sauvegarderEspaceServeur(ws);
        res.status(401).json({ ok: false, error: 'Identifiant ou mot de passe incorrect.' });
        return;
      }
      if (utilisateurTrouve.authProvider === 'google' && !utilisateurTrouve.passwordHash) {
        enregistrerEvenementLimite('auth_ip', ip);
        enregistrerEvenementLimite('auth_ident', identNorm);
        const msgGoogle =
          "Ce compte a été créé avec Google et n'a pas encore de mot de passe. Cliquez sur « Continuer avec Google » pour vous connecter (vous pourrez ensuite définir un mot de passe dans « Mon profil »).";
        res.status(401).json({
          ok: false,
          code: 'GOOGLE_ACCOUNT_ONLY',
          authProvider: 'google',
          error: msgGoogle,
          detail: msgGoogle,
        });
        return;
      }
      if (utilisateurTrouve.passwordHash) {
        if (!verifierMotDePasseCompte(utilisateurTrouve.email, password, utilisateurTrouve.passwordHash, seed)) {
          enregistrerEvenementLimite('auth_ip', ip);
          enregistrerEvenementLimite('auth_ident', identNorm);
          assurerStructuresPlateforme(ws);
          ws.platformFailedLogins.unshift({
            id: `fl_${crypto.randomBytes(4).toString('hex')}`,
            email: utilisateurTrouve.email || identifiant,
            ipAddress: ip,
            userAgent: String(req.headers['user-agent'] || '').slice(0, 255),
            reason: 'Mot de passe incorrect',
            createdAt: new Date().toISOString(),
          });
          ws.platformFailedLogins = ws.platformFailedLogins.slice(0, 200);
          sauvegarderEspaceServeur(ws);
          res.status(401).json({ ok: false, error: 'Identifiant ou mot de passe incorrect.' });
          return;
        }
      }
      if (utilisateurTrouve.twoFactorEnabled) {
        const codeNet = twoFactorCode.replace(/\s+/g, '');
        if (!codeNet) {
          res.status(200).json({
            ok: false,
            requires2FA: true,
            userPreview: {
              name: utilisateurTrouve.name,
              role: utilisateurTrouve.role || 'Superutilisateur plateforme',
              companyName: entrepriseTrouvee ? entrepriseTrouvee.settings.name : 'Console plateforme',
            },
          });
          return;
        }
        if (!/^\d{6}$/.test(codeNet)) {
          res.status(400).json({
            ok: false,
            requires2FA: true,
            userPreview: {
              name: utilisateurTrouve.name,
              role: utilisateurTrouve.role || 'Superutilisateur plateforme',
              companyName: entrepriseTrouvee ? entrepriseTrouvee.settings.name : 'Console plateforme',
            },
            error: 'Saisissez un code à 6 chiffres (simulation 2FA, ex : 482910).',
          });
          return;
        }
      }

      if (!utilisateurTrouve.isSuperuser && utilisateurTrouve.emailVerified === false) {
        res.status(403).json({
          ok: false,
          code: 'EMAIL_NOT_VERIFIED',
          requiresEmailVerification: true,
          email: utilisateurTrouve.email,
          error:
            "Votre adresse e-mail n'est pas encore vérifiée. Saisissez le code à 6 chiffres reçu par e-mail ou demandez un nouvel envoi.",
        });
        return;
      }

      const maintenant = new Date().toISOString();
      if (entrepriseTrouvee) {
        entrepriseTrouvee.users = entrepriseTrouvee.users.map((u: any) =>
          u.id === utilisateurTrouve.id ? { ...u, lastLoginAt: maintenant } : u
        );
        entrepriseTrouvee.auditLogs = seed.ajouterJournalAuditScelle(entrepriseTrouvee.auditLogs, {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: maintenant,
          userId: utilisateurTrouve.id,
          userName: utilisateurTrouve.name,
          userRole: utilisateurTrouve.role,
          action: 'connexion',
          entityType: 'Session utilisateur',
          entityId: utilisateurTrouve.id,
          entityLabel: utilisateurTrouve.name,
          afterSummary: `Connexion API (${estEmail ? 'e-mail' : "nom d'utilisateur"})${utilisateurTrouve.twoFactorEnabled ? ' + 2FA' : ''}`,
        });
        ws.activeCompanyId = entrepriseTrouvee.settings.id;
      }
      if (Array.isArray(ws.platformSuperusers)) {
        ws.platformSuperusers = ws.platformSuperusers.map((u: any) =>
          u.id === utilisateurTrouve.id ? { ...u, lastLoginAt: maintenant } : u
        );
      }
      if (Array.isArray(ws.unattachedUsers)) {
        ws.unattachedUsers = ws.unattachedUsers.map((u: any) =>
          u.id === utilisateurTrouve.id ? { ...u, lastLoginAt: maintenant } : u
        );
      }
      sauvegarderEspaceServeur(ws);

      const isSuperuser = Boolean(utilisateurTrouve.isSuperuser);
      const platformRole = String(utilisateurTrouve.platformRole || '').trim().toLowerCase();
      const isStaff = Boolean(utilisateurTrouve.isStaff || isSuperuser || platformRole);
      const attachedCompaniesCount = compterEntreprisesRattacheesUtilisateur(ws, utilisateurTrouve.id);
      const roleAffiche =
        utilisateurTrouve.role ||
        (isSuperuser ? 'Superutilisateur plateforme' : attachedCompaniesCount === 0 ? 'Propriétaire' : 'Employé');

      const session = creerSession(req, res, {
        userId: utilisateurTrouve.id,
        userEmail: utilisateurTrouve.email,
        userName: utilisateurTrouve.name,
        userRole: roleAffiche,
        companyId: entrepriseTrouvee ? entrepriseTrouvee.settings.id : null,
        isSuperuser,
        isStaff,
        platformRole,
      });

      const nextRoute = resoudreRouteRedirectionServeur(ws, session, entrepriseTrouvee, attachedCompaniesCount);

      res.json({
        ok: true,
        sessionToken: session.id,
        currentUserId: utilisateurTrouve.id,
        currentUserName: utilisateurTrouve.name,
        currentUserEmail: utilisateurTrouve.email,
        currentUserRole: roleAffiche,
        isSuperuser,
        isStaff,
        platformRole,
        twoFactorEnabled: Boolean(utilisateurTrouve.twoFactorEnabled),
        require2faSetup: Boolean((isSuperuser || platformRole) && !utilisateurTrouve.twoFactorEnabled),
        attachedCompaniesCount,
        nextRoute,
        mustChangePassword: Boolean(utilisateurTrouve.mustChangePassword),
        passwordUpdatedAt: utilisateurTrouve.passwordUpdatedAt || null,
        pendingInvitations: collecterInvitationsEnAttenteUtilisateur(ws, utilisateurTrouve.email),
        workspace: assainirEspacePourReponse(ws, session),
      });
    });

    app.post('/api/v1/auth/telephone/connexion/', async (req: Request, res: Response) => {
      const ip = extraireIpCliente(req);
      const seed = await obtenirSeedModule();
      const phoneBrut = String(req.body?.phone || '');
      const geoConn = resoudreContexteGeoRequete(req, seed);
      const countryCode = String(
        req.body?.countryCode || req.body?.country_code || geoConn.countryCode || ''
      )
        .trim()
        .toUpperCase();
      const password = String(req.body?.password || '');

      const norm = seed.normaliserTelephoneE164(phoneBrut, countryCode || undefined);
      if (!norm.ok) {
        res.status(400).json({ ok: false, error: norm.error });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ ok: false, error: 'Le mot de passe doit contenir au moins 6 caractères.' });
        return;
      }

      const limIp = verifierLimiteDebit('auth_ip', ip, AUTH_RATE_LIMIT_IP_15M);
      if (!limIp.ok) {
        res.status(429).json({
          ok: false,
          error: 'Trop de tentatives récentes. Veuillez patienter avant de réessayer.',
          retryAfterSeconds: limIp.retryAfterSeconds,
        });
        return;
      }
      const limTel = verifierLimiteDebit('auth_ident', norm.e164, AUTH_RATE_LIMIT_IDENT_15M);
      if (!limTel.ok) {
        res.status(429).json({
          ok: false,
          error: 'Trop de tentatives pour ce numéro. Veuillez patienter avant de réessayer.',
          retryAfterSeconds: limTel.retryAfterSeconds,
        });
        return;
      }

      const ws = await chargerEspaceServeur();
      const correspondances = rechercherUtilisateursDansEspace(
        ws,
        (u) => String(u.phoneE164 || '').trim() === norm.e164
      );
      if (correspondances.length !== 1) {
        enregistrerEvenementLimite('auth_ip', ip);
        enregistrerEvenementLimite('auth_ident', norm.e164);
        res.status(401).json({ ok: false, error: 'Numéro de téléphone ou mot de passe incorrect.' });
        return;
      }

      const utilisateur = correspondances[0].user;
      if (!utilisateur.phoneVerified || !utilisateur.isActive) {
        enregistrerEvenementLimite('auth_ip', ip);
        enregistrerEvenementLimite('auth_ident', norm.e164);
        res.status(401).json({ ok: false, error: 'Numéro de téléphone ou mot de passe incorrect.' });
        return;
      }
      if (utilisateur.authProvider === 'google' && !utilisateur.passwordHash) {
        enregistrerEvenementLimite('auth_ip', ip);
        enregistrerEvenementLimite('auth_ident', norm.e164);
        const msgGoogle =
          "Ce compte a été créé avec Google et n'a pas encore de mot de passe. Connectez-vous avec Google, puis définissez un mot de passe dans « Mon profil » pour activer la connexion par téléphone.";
        res.status(401).json({
          ok: false,
          code: 'GOOGLE_ACCOUNT_ONLY',
          authProvider: 'google',
          error: msgGoogle,
          detail: msgGoogle,
        });
        return;
      }

      if (utilisateur.passwordHash) {
        if (!verifierMotDePasseCompte(utilisateur.email, password, utilisateur.passwordHash, seed)) {
          enregistrerEvenementLimite('auth_ip', ip);
          enregistrerEvenementLimite('auth_ident', norm.e164);
          res.status(401).json({ ok: false, error: 'Numéro de téléphone ou mot de passe incorrect.' });
          return;
        }
      }

      const envoi = await creerEtEnvoyerDefiOtpServeur({
        userId: utilisateur.id,
        phoneE164: norm.e164,
        purpose: 'login',
        requestIp: ip,
        language: resoudreLangueServeur(req, utilisateur, correspondances[0]?.comp),
        countryCode: norm.country || extrairePaysDepuisE164Serveur(norm.e164, seed),
      });
      if (!envoi.ok) {
        res.status(envoi.status).json({
          ok: false,
          error: envoi.error,
          retryAfterSeconds: envoi.retryAfterSeconds,
        });
        return;
      }

      const maskedPhone = seed.masquerTelephoneE164(norm.e164);
      res.status(200).json({
        ok: true,
        requiresPhoneOtp: true,
        challengeId: envoi.challengeId,
        maskedPhone,
        expiresInSeconds: envoi.expiresInSeconds,
        resendCooldownSeconds: envoi.resendCooldownSeconds,
      });
    });

    app.post('/api/v1/auth/telephone/verifier-otp/', async (req: Request, res: Response) => {
      const ip = extraireIpCliente(req);
      const limIp = verifierLimiteDebit('auth_ip', ip, AUTH_RATE_LIMIT_IP_15M);
      if (!limIp.ok) {
        res.status(429).json({
          ok: false,
          error: 'Trop de tentatives récentes. Veuillez patienter avant de réessayer.',
          retryAfterSeconds: limIp.retryAfterSeconds,
        });
        return;
      }

      const challengeId = String(req.body?.challengeId || req.body?.challenge_id || '').trim();
      const code = String(req.body?.code || '').trim();
      if (!challengeId) {
        res.status(400).json({ ok: false, error: 'Identifiant de vérification manquant.' });
        return;
      }

      const verif = validerDefiOtpServeur({ challengeId, code, purpose: 'login' });
      if (!verif.ok) {
        enregistrerEvenementLimite('auth_ip', ip);
        res.status(verif.status).json({ ok: false, error: verif.error });
        return;
      }

      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const correspondances = rechercherUtilisateursDansEspace(ws, (u) => u.id === verif.defi.userId);
      const trouve = correspondances[0];
      if (
        !trouve ||
        !trouve.user.isActive ||
        !trouve.user.phoneVerified ||
        trouve.user.phoneE164 !== verif.defi.phoneE164
      ) {
        res.status(403).json({
          ok: false,
          error: "Ce compte n'est plus autorisé à se connecter avec ce numéro.",
        });
        return;
      }

      const { comp, user } = trouve;
      const maintenant = new Date().toISOString();
      if (comp) {
        comp.users = comp.users.map((u: any) => (u.id === user.id ? { ...u, lastLoginAt: maintenant } : u));
        comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: maintenant,
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          action: 'connexion',
          entityType: 'Session utilisateur',
          entityId: user.id,
          entityLabel: user.name,
          afterSummary: `Connexion API par téléphone + OTP SMS (${seed.masquerTelephoneE164(verif.defi.phoneE164)})`,
        });
        ws.activeCompanyId = comp.settings.id;
      }
      if (Array.isArray(ws.platformSuperusers)) {
        ws.platformSuperusers = ws.platformSuperusers.map((u: any) =>
          u.id === user.id ? { ...u, lastLoginAt: maintenant } : u
        );
      }
      if (Array.isArray(ws.unattachedUsers)) {
        ws.unattachedUsers = ws.unattachedUsers.map((u: any) =>
          u.id === user.id ? { ...u, lastLoginAt: maintenant } : u
        );
      }
      sauvegarderEspaceServeur(ws);

      const isSuperuser = Boolean(user.isSuperuser);
      const platformRole = String(user.platformRole || '').trim().toLowerCase();
      const isStaff = Boolean(user.isStaff || isSuperuser || platformRole);
      const attachedCompaniesCount = compterEntreprisesRattacheesUtilisateur(ws, user.id);
      const roleAffiche =
        user.role ||
        (isSuperuser ? 'Superutilisateur plateforme' : attachedCompaniesCount === 0 ? 'Propriétaire' : 'Employé');

      const session = creerSession(req, res, {
        userId: user.id,
        userEmail: user.email,
        userName: user.name,
        userRole: roleAffiche,
        companyId: comp ? comp.settings.id : null,
        isSuperuser,
        isStaff,
        platformRole,
      });

      const nextRoute = resoudreRouteRedirectionServeur(ws, session, comp, attachedCompaniesCount);

      res.json({
        ok: true,
        sessionToken: session.id,
        currentUserId: user.id,
        currentUserName: user.name,
        currentUserEmail: user.email,
        currentUserRole: roleAffiche,
        isSuperuser,
        isStaff,
        platformRole,
        attachedCompaniesCount,
        nextRoute,
        mustChangePassword: Boolean(user.mustChangePassword),
        passwordUpdatedAt: user.passwordUpdatedAt || null,
        pendingInvitations: collecterInvitationsEnAttenteUtilisateur(ws, user.email),
        workspace: assainirEspacePourReponse(ws, session),
      });
    });

    app.post('/api/v1/auth/telephone/renvoyer-otp/', async (req: Request, res: Response) => {
      const ip = extraireIpCliente(req);
      const seed = await obtenirSeedModule();
      const challengeId = String(req.body?.challengeId || req.body?.challenge_id || '').trim();
      if (!challengeId) {
        res.status(400).json({ ok: false, error: 'Identifiant de vérification manquant.' });
        return;
      }

      const defis = chargerDefisOtp();
      const actuel = defis[challengeId];
      if (!actuel || actuel.purpose !== 'login' || actuel.usedAtMs || actuel.invalidatedAtMs) {
        res.status(400).json({
          ok: false,
          error: 'Session de vérification expirée ou déjà utilisée. Recommencez la connexion.',
        });
        return;
      }

      const maintenant = Date.now();
      if (maintenant < actuel.resendAvailableAtMs) {
        const retryAfterSeconds = Math.max(1, Math.ceil((actuel.resendAvailableAtMs - maintenant) / 1000));
        res.status(429).json({
          ok: false,
          error: `Veuillez patienter ${retryAfterSeconds} seconde(s) avant de demander un nouveau code.`,
          retryAfterSeconds,
        });
        return;
      }

      const ws = await chargerEspaceServeur();
      const trouve = rechercherUtilisateursDansEspace(ws, (u) => u.id === actuel.userId)[0];
      if (
        !trouve ||
        !trouve.user.isActive ||
        !trouve.user.phoneVerified ||
        trouve.user.phoneE164 !== actuel.phoneE164
      ) {
        res.status(403).json({ ok: false, error: 'Compte inactif ou numéro modifié.' });
        return;
      }

      const envoi = await creerEtEnvoyerDefiOtpServeur({
        userId: actuel.userId,
        phoneE164: actuel.phoneE164,
        purpose: 'login',
        requestIp: ip,
        language: resoudreLangueServeur(req, trouve.user, trouve.comp),
        countryCode: extrairePaysDepuisE164Serveur(actuel.phoneE164, seed),
      });
      if (!envoi.ok) {
        res.status(envoi.status).json({
          ok: false,
          error: envoi.error,
          retryAfterSeconds: envoi.retryAfterSeconds,
        });
        return;
      }

      res.json({
        ok: true,
        challengeId: envoi.challengeId,
        maskedPhone: seed.masquerTelephoneE164(actuel.phoneE164),
        expiresInSeconds: envoi.expiresInSeconds,
        resendCooldownSeconds: envoi.resendCooldownSeconds,
      });
    });

    app.get('/api/v1/auth/profil/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, detail: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const user = trouverInfosUtilisateurDansEspace(ws, session.userId);
      if (!user) {
        res.status(404).json({ ok: false, detail: 'Compte utilisateur introuvable.' });
        return;
      }
      const avatarVal = typeof user.avatarDataUrl === 'string' ? user.avatarDataUrl : '';
      res.json({
        ok: true,
        id: String(user.id),
        email: user.email || '',
        username: user.username || '',
        name: user.name || user.email || '',
        full_name: user.name || user.email || '',
        avatar_data_url: avatarVal,
        avatarDataUrl: avatarVal,
        job_title: user.jobTitle || '',
        jobTitle: user.jobTitle || '',
        phone: user.phone || '',
        phone_e164: user.phoneE164 || '',
        phoneE164: user.phoneE164 || '',
        phone_verified: Boolean(user.phoneVerified),
        bio: user.bio || '',
        preferred_language: user.preferredLanguage || 'fr',
        preferredLanguage: user.preferredLanguage || 'fr',
        two_factor_enabled: Boolean(user.twoFactorEnabled),
        auth_provider: user.authProvider || 'local',
        is_superuser: Boolean(user.isSuperuser),
        is_staff: Boolean(user.isStaff),
      });
    });

    app.patch('/api/v1/auth/profil/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, detail: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const courant = trouverInfosUtilisateurDansEspace(ws, session.userId);
      if (!courant) {
        res.status(404).json({ ok: false, detail: 'Compte utilisateur introuvable.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const modifs: Record<string, any> = {};
      let avatarClear = false;

      const avatarKey =
        'avatarDataUrl' in body ? 'avatarDataUrl' : 'avatar_data_url' in body ? 'avatar_data_url' : null;
      if (avatarKey) {
        const brut = body[avatarKey];
        if (brut === null || brut === undefined || brut === '') {
          avatarClear = true;
          modifs.avatarDataUrl = undefined;
        } else if (typeof brut === 'string') {
          const propre = brut.trim();
          if (!propre) {
            avatarClear = true;
            modifs.avatarDataUrl = undefined;
          } else {
            if (propre.length > 700_000) {
              res.status(400).json({ ok: false, detail: 'Image trop volumineuse (max 500 Ko encodé).' });
              return;
            }
            if (!/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(propre)) {
              res.status(400).json({
                ok: false,
                detail: 'Format d’image non pris en charge (PNG, JPEG, WebP ou GIF requis).',
              });
              return;
            }
            modifs.avatarDataUrl = propre;
          }
        } else {
          res.status(400).json({ ok: false, detail: 'Valeur avatarDataUrl invalide.' });
          return;
        }
      }

      if ('name' in body || 'full_name' in body || 'fullName' in body) {
        const rawNom = 'name' in body ? body.name : 'full_name' in body ? body.full_name : body.fullName;
        const nom = String(rawNom || '').trim();
        if (!nom) {
          res.status(400).json({ ok: false, detail: 'Le nom complet ne peut pas être vide.' });
          return;
        }
        modifs.name = nom.slice(0, 160);
      }

      if ('username' in body && body.username !== undefined) {
        const uname = String(body.username || '').trim();
        if (uname) {
          if (!/^[a-zA-Z0-9._-]{3,50}$/.test(uname)) {
            res.status(400).json({ ok: false, detail: "Nom d'utilisateur invalide." });
            return;
          }
          const conflitU = rechercherUtilisateursDansEspace(
            ws,
            (u) => u.id !== session.userId && String(u.username || '').toLowerCase() === uname.toLowerCase()
          );
          if (conflitU.length > 0) {
            res.status(400).json({ ok: false, detail: "Ce nom d'utilisateur est déjà utilisé." });
            return;
          }
          modifs.username = uname;
        } else {
          modifs.username = '';
        }
      }

      if ('jobTitle' in body || 'job_title' in body) {
        const jt = String('jobTitle' in body ? body.jobTitle ?? '' : body.job_title ?? '').trim();
        modifs.jobTitle = jt ? jt.slice(0, 120) : undefined;
      }
      if ('bio' in body) {
        const bioTxt = String(body.bio ?? '').trim();
        modifs.bio = bioTxt ? bioTxt.slice(0, 2000) : undefined;
      }
      if ('preferredLanguage' in body || 'preferred_language' in body) {
        const lang = normaliserLangueServeur(
          'preferredLanguage' in body ? body.preferredLanguage : body.preferred_language
        );
        modifs.preferredLanguage = lang;
      }
      if ('authProvider' in body || 'auth_provider' in body) {
        const ap = String('authProvider' in body ? body.authProvider : body.auth_provider || '').trim();
        if (ap) modifs.authProvider = ap;
      }
      if ('googleEmail' in body || 'google_email' in body) {
        const ge = String('googleEmail' in body ? body.googleEmail ?? '' : body.google_email ?? '').trim();
        modifs.googleEmail = ge || undefined;
      }
      if ('twoFactorEnabled' in body || 'two_factor_enabled' in body) {
        modifs.twoFactorEnabled = Boolean(
          'twoFactorEnabled' in body ? body.twoFactorEnabled : body.two_factor_enabled
        );
      }
      if ('phoneE164' in body || 'phone_e164' in body || 'phone' in body) {
        const telBrut = String(
          'phoneE164' in body
            ? body.phoneE164 ?? ''
            : 'phone_e164' in body
              ? body.phone_e164 ?? ''
              : body.phone ?? ''
        ).trim();
        if (!telBrut) {
          modifs.phone = undefined;
          modifs.phoneE164 = undefined;
          modifs.phoneVerified = false;
          modifs.phoneVerifiedAt = undefined;
        } else if (telBrut !== String(courant.phoneE164 || courant.phone || '').trim()) {
          const conflitTel = rechercherUtilisateursDansEspace(
            ws,
            (u) => u.id !== session.userId && String(u.phoneE164 || '').trim() === telBrut
          );
          if (conflitTel.length > 0) {
            res.status(400).json({
              ok: false,
              detail: 'Ce numéro de téléphone est déjà associé à un autre compte.',
            });
            return;
          }
          modifs.phone = telBrut;
          modifs.phoneE164 = telBrut;
          modifs.phoneVerified = false;
          modifs.phoneVerifiedAt = undefined;
        }
      }

      const appliquerModifs = (u: any) => {
        const next = { ...u, ...modifs };
        if (avatarClear) {
          delete next.avatarDataUrl;
        }
        return next;
      };

      const emailNorm = String(courant.email || session.userEmail || '').trim().toLowerCase();
      const correspond = (u: any) =>
        u.id === session.userId ||
        (emailNorm && String(u.email || '').trim().toLowerCase() === emailNorm);

      let majFinal: any = appliquerModifs(courant);
      for (const comp of Object.values(ws.companies || {}) as any[]) {
        if (Array.isArray(comp.users)) {
          comp.users = comp.users.map((u: any) => {
            if (!correspond(u)) return u;
            majFinal = appliquerModifs(u);
            return majFinal;
          });
        }
      }
      if (Array.isArray(ws.platformSuperusers)) {
        ws.platformSuperusers = ws.platformSuperusers.map((su: any) => {
          if (!correspond(su)) return su;
          const nextSu = appliquerModifs(su);
          majFinal = nextSu;
          return nextSu;
        });
      }
      if (Array.isArray(ws.unattachedUsers)) {
        ws.unattachedUsers = ws.unattachedUsers.map((uu: any) => {
          if (!correspond(uu)) return uu;
          const nextUu = appliquerModifs(uu);
          majFinal = nextUu;
          return nextUu;
        });
      }

      if (modifs.name) {
        const sessionsActuelles = chargerSessions();
        if (sessionsActuelles[session.id]) {
          sessionsActuelles[session.id] = {
            ...sessionsActuelles[session.id],
            userName: modifs.name,
          };
          sauvegarderSessions(sessionsActuelles);
        }
      }

      sauvegarderEspaceServeur(ws);
      const avatarRetour = typeof majFinal.avatarDataUrl === 'string' ? majFinal.avatarDataUrl : '';
      res.json({
        ok: true,
        id: String(majFinal.id || session.userId),
        email: majFinal.email || '',
        username: majFinal.username || '',
        name: majFinal.name || majFinal.email || '',
        full_name: majFinal.name || majFinal.email || '',
        avatar_data_url: avatarRetour,
        avatarDataUrl: avatarRetour,
        jobTitle: majFinal.jobTitle || '',
        phone: majFinal.phone || '',
        phoneE164: majFinal.phoneE164 || '',
        preferredLanguage: majFinal.preferredLanguage || 'fr',
        workspace: assainirEspacePourReponse(ws, session),
      });
    });

    app.post('/api/v1/auth/profil/telephone/demander-otp/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }

      const ip = extraireIpCliente(req);
      const seed = await obtenirSeedModule();
      const phoneBrut = String(req.body?.phone || '');
      const geoProfil = resoudreContexteGeoRequete(req, seed);
      const countryCode = String(
        req.body?.countryCode || req.body?.country_code || geoProfil.countryCode || ''
      )
        .trim()
        .toUpperCase();
      const norm = seed.normaliserTelephoneE164(phoneBrut, countryCode || undefined);
      if (!norm.ok) {
        res.status(400).json({ ok: false, error: norm.error });
        return;
      }

      const ws = await chargerEspaceServeur();
      const conflit = rechercherUtilisateursDansEspace(
        ws,
        (u) => u.id !== session.userId && String(u.phoneE164 || '').trim() === norm.e164
      );
      if (conflit.length > 0) {
        res.status(400).json({
          ok: false,
          error: 'Ce numéro de téléphone est déjà associé à un autre compte.',
        });
        return;
      }

      const cible = rechercherUtilisateursDansEspace(ws, (u) => u.id === session.userId)[0];
      if (!cible) {
        res.status(404).json({ ok: false, error: 'Compte utilisateur introuvable.' });
        return;
      }

      for (const comp of Object.values(ws.companies) as any[]) {
        comp.users = (comp.users || []).map((u: any) =>
          u.id === session.userId
            ? {
                ...u,
                phone: norm.e164,
                phoneE164: norm.e164,
                phoneVerified: false,
                phoneVerifiedAt: undefined,
              }
            : u
        );
      }
      sauvegarderEspaceServeur(ws);

      const envoi = await creerEtEnvoyerDefiOtpServeur({
        userId: session.userId,
        phoneE164: norm.e164,
        purpose: 'verify_phone',
        requestIp: ip,
        language: resoudreLangueServeur(req, cible.user, cible.comp),
        countryCode: norm.country || extrairePaysDepuisE164Serveur(norm.e164, seed),
      });
      if (!envoi.ok) {
        res.status(envoi.status).json({
          ok: false,
          error: envoi.error,
          retryAfterSeconds: envoi.retryAfterSeconds,
          workspace: assainirEspacePourReponse(ws, session),
        });
        return;
      }

      res.json({
        ok: true,
        challengeId: envoi.challengeId,
        maskedPhone: seed.masquerTelephoneE164(norm.e164),
        phoneE164: norm.e164,
        expiresInSeconds: envoi.expiresInSeconds,
        resendCooldownSeconds: envoi.resendCooldownSeconds,
        workspace: assainirEspacePourReponse(ws, session),
      });
    });

    app.post('/api/v1/auth/profil/telephone/verifier-otp/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }

      const challengeId = String(req.body?.challengeId || req.body?.challenge_id || '').trim();
      const code = String(req.body?.code || '').trim();
      if (!challengeId) {
        res.status(400).json({ ok: false, error: 'Identifiant de vérification manquant.' });
        return;
      }

      const verif = validerDefiOtpServeur({
        challengeId,
        code,
        purpose: 'verify_phone',
        userIdRequis: session.userId,
      });
      if (!verif.ok) {
        res.status(verif.status).json({ ok: false, error: verif.error });
        return;
      }

      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const maintenant = new Date().toISOString();
      let trouve = false;
      for (const comp of Object.values(ws.companies) as any[]) {
        const existe = (comp.users || []).some((u: any) => u.id === session.userId);
        if (existe) {
          trouve = true;
          comp.users = comp.users.map((u: any) =>
            u.id === session.userId
              ? {
                  ...u,
                  phone: verif.defi.phoneE164,
                  phoneE164: verif.defi.phoneE164,
                  phoneVerified: true,
                  phoneVerifiedAt: maintenant,
                }
              : u
          );
          comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
            id: seed.identifiantSuivantMoteur('aud'),
            timestamp: maintenant,
            userId: session.userId,
            userName: session.userName,
            userRole: session.userRole,
            action: 'modification',
            entityType: 'Profil utilisateur',
            entityId: session.userId,
            entityLabel: session.userName,
            afterSummary: `Numéro de téléphone vérifié par SMS (${seed.masquerTelephoneE164(verif.defi.phoneE164)})`,
          });
        }
      }
      if (!trouve) {
        res.status(404).json({ ok: false, error: 'Compte utilisateur introuvable.' });
        return;
      }

      sauvegarderEspaceServeur(ws);
      res.json({
        ok: true,
        phoneE164: verif.defi.phoneE164,
        phoneVerified: true,
        phoneVerifiedAt: maintenant,
        workspace: assainirEspacePourReponse(ws, session),
      });
    });

    app.post('/api/v1/auth/inscription/', async (req: Request, res: Response) => {
      const p = req.body || {};
      const fullName = String(p.fullName || '').trim();
      const email = String(p.email || '').trim().toLowerCase();
      const companyName = String(p.companyName || '').trim();
      const password = String(p.password || '');

      if (!fullName || !companyName) {
        res.status(400).json({ ok: false, error: 'Votre nom complet et la raison sociale sont obligatoires.' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ ok: false, error: 'Veuillez saisir une adresse courriel valide.' });
        return;
      }
      const verifMdp = validerRobustesseMotDePasseServeur(password, {
        email,
        username: p.username ? String(p.username) : undefined,
        fullName,
      });
      if (!verifMdp.ok) {
        res.status(400).json({ ok: false, error: verifMdp.error });
        return;
      }

      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const cfg = { ...seed.CONFIG_PLATEFORME_DEFAUT, ...(ws.platform || {}) };
      if (!cfg.allowPublicSignup) {
        res.status(403).json({
          ok: false,
          error: "L'inscription publique est désactivée par l'administrateur.",
        });
        return;
      }
      const dejaPris = (Object.values(ws.companies) as any[]).some((c) =>
        (c.users || []).some((u: any) => String(u.email || '').trim().toLowerCase() === email)
      );
      if (dejaPris) {
        res.status(400).json({
          ok: false,
          error: 'Un compte utilise déjà cette adresse courriel. Connectez-vous ou utilisez un autre courriel.',
        });
        return;
      }

      // Vérification obligatoire du code OTP e-mail avant toute création de compte / entreprise
      const otpProofBrut = String(
        p.emailVerificationProof || p.email_verification_proof || ''
      ).trim();
      const otpChallengeBrut = String(
        p.emailVerificationChallengeId || p.email_verification_challenge_id || ''
      ).trim();
      const defisPourInsc = chargerDefisOtp();
      const defiPreuve = otpChallengeBrut ? defisPourInsc[otpChallengeBrut] : undefined;
      const maintenantPreuve = Date.now();
      const preuveValide =
        Boolean(otpProofBrut && otpChallengeBrut && defiPreuve) &&
        defiPreuve!.purpose === 'signup_email' &&
        String(defiPreuve!.email || '').trim().toLowerCase() === email &&
        Boolean(defiPreuve!.verifiedAtMs) &&
        Boolean(defiPreuve!.verifiedProofHash) &&
        !defiPreuve!.proofConsumedAtMs &&
        maintenantPreuve - Number(defiPreuve!.verifiedAtMs) <= SIGNUP_EMAIL_PROOF_TTL_MS &&
        comparerHashesConstant(
          hasherPreuveVerificationEmail(otpProofBrut),
          String(defiPreuve!.verifiedProofHash)
        );
      if (!preuveValide) {
        res.status(403).json({
          ok: false,
          code: 'EMAIL_OTP_REQUIRED',
          requiresEmailVerification: true,
          error:
            "Veuillez d'abord vérifier votre adresse courriel avec le code à 6 chiffres à l'étape Sécurité avant de créer votre entreprise.",
        });
        return;
      }

      let usernamePropre: string | undefined;
      if (p.username && String(p.username).trim() !== '') {
        const verifUser = seed.validerNomUtilisateur(String(p.username));
        if (!verifUser.ok) {
          res.status(400).json({ ok: false, error: verifUser.error });
          return;
        }
        const userPris = rechercherUtilisateursDansEspace(
          ws,
          (u) => String(u.username || '').trim().toLowerCase() === verifUser.username.toLowerCase()
        );
        if (userPris.length > 0) {
          res.status(400).json({ ok: false, error: "Ce nom d'utilisateur est déjà utilisé." });
          return;
        }
        usernamePropre = verifUser.username;
      }

      const geoInsc = resoudreContexteGeoRequete(req, seed);
      let phoneE164: string | undefined;
      if (p.phone && String(p.phone).trim() !== '') {
        const normTel = seed.normaliserTelephoneE164(
          String(p.phone),
          String(
            p.countryCode ||
              p.country_code ||
              p.companyCountryCode ||
              p.company_country_code ||
              geoInsc.countryCode ||
              ''
          )
            .trim()
            .toUpperCase() || undefined
        );
        if (!normTel.ok) {
          res.status(400).json({ ok: false, error: normTel.error });
          return;
        }
        const telPris = rechercherUtilisateursDansEspace(
          ws,
          (u) => String(u.phoneE164 || '').trim() === normTel.e164
        );
        if (telPris.length > 0) {
          res.status(400).json({ ok: false, error: 'Ce numéro de téléphone est déjà utilisé.' });
          return;
        }
        phoneE164 = normTel.e164;
      }

      const idempotencyKey = String(p.idempotencyKey || p.idempotency_key || req.headers['x-idempotency-key'] || '').trim();
      if (idempotencyKey) {
        const preced = lireIdempotency(`signup:${idempotencyKey}`);
        if (preced) {
          res.status(preced.status).json(preced.body);
          return;
        }
      }

      const choix = seed.resoudreChoixDepuisLegacy({
        planCode: p.planCode || p.plan_code,
        planTier: p.planTier || p.plan_tier,
        modality: p.modality,
        billingCycle: p.billingCycle || p.billing_cycle,
      });
      const planChoisi = seed.trouverPlanParCode(ws.plans, choix.planCode);
      if (!planChoisi || !planChoisi.isActive) {
        res.status(400).json({ ok: false, error: 'Le forfait sélectionné est introuvable ou inactif.' });
        return;
      }

      const nowIso = new Date().toISOString();
      if (planChoisi.isFree || choix.modality === 'essai') {
        const eligSignup = verifierEligibiliteEssaiServeur(ws, seed, {
          plan: planChoisi,
          email,
          phoneE164,
          nif: p.nif,
        });
        if (!eligSignup.eligible) {
          res.status(403).json({
            ok: false,
            code: 'trial_already_used',
            trialEligibility: eligSignup,
            error:
              eligSignup.message ||
              "Un essai gratuit limité de 30 jours a déjà été utilisé avec cette identité. Choisissez la Formule Pro PME.",
          });
          return;
        }
      }
      const devisRes = seed.calculerDevisSouscription({
        plan: planChoisi,
        modality: choix.modality,
        billingCycle: choix.billingCycle,
        nowIso,
      });
      if (!devisRes.ok) {
        res.status(400).json({ ok: false, error: devisRes.error });
        return;
      }
      const devis = devisRes.devis;

      const errFalsif = verifierMontantNonFalsifieClient(p, devis.immediateAmountCents);
      if (errFalsif) {
        res.status(400).json({ ok: false, error: errFalsif });
        return;
      }
      if (devis.modality === 'achat' && !devis.pricingConfigured) {
        res.status(400).json({
          ok: false,
          error:
            "Le tarif commercial de l'achat immédiat n'est pas encore configuré par l'administrateur. Choisissez Gratuit limité (30 jours) ou configurez les prix du forfait.",
        });
        return;
      }

      const compId = `comp_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      const ownerId = `usr_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      const { subscription, historyEntry } = seed.creerAbonnementInitial({
        companyId: compId,
        plan: planChoisi,
        devis,
        actorUserId: ownerId,
        actorName: fullName,
        nowIso,
      });
      if (planChoisi.isFree || devis.modality === 'essai') {
        enregistrerEssaiDansRegistre(ws, seed, {
          companyId: compId,
          userId: ownerId,
          email,
          phoneE164,
          nif: p.nif,
          planCode: planChoisi.code,
          usedAt: nowIso,
        });
      }

      const payments: any[] = [];
      const historyList: any[] = [historyEntry];
      let pendingPayment: any = null;
      let gatewayResponse: any = null;

      if (devis.modality === 'achat') {
        const cree = creerEnregistrementPaiementServeur({
          seed,
          companyId: compId,
          subscriptionId: subscription.id,
          plan: planChoisi,
          billingCycle: devis.billingCycle === 'annuel' ? 'annuel' : 'mensuel',
          amountCents: devis.immediateAmountCents,
          userId: ownerId,
          userName: fullName,
          customerEmail: email,
          companyName,
          targetAction: 'creation',
          idempotencyKey: idempotencyKey || undefined,
          nowIso,
        });
        pendingPayment = cree.payment;
        gatewayResponse = cree.gatewayResponse;
        payments.push(pendingPayment);
        historyList.unshift({
          id: `subh_${Date.now().toString(36)}_pay`,
          companyId: compId,
          subscriptionId: subscription.id,
          action: 'paiement_initie',
          newPlanCode: planChoisi.code,
          newStatus: subscription.status,
          newCycle: devis.billingCycle,
          amountCents: devis.immediateAmountCents,
          currency: devis.currency,
          actorUserId: ownerId,
          actorName: fullName,
          reason: `Paiement ${pendingPayment.transactionReference} initié (${devis.billingCycle})`,
          createdAt: nowIso,
        });
      }

      const planTierCompat = planChoisi.isFree
        ? 'gratuit_limite'
        : devis.modality === 'essai'
          ? 'essai_30j'
          : 'pro';

      const codePaysInsc = String(
        p.companyCountryCode ||
          p.company_country_code ||
          p.countryCode ||
          p.country_code ||
          ''
      )
        .trim()
        .toUpperCase();
      const packInsc = p.countryPackCode || p.country_pack_code
        ? seed.obtenirPackPays(String(p.countryPackCode || p.country_pack_code))
        : seed.resoudrePackPaysPourPays(codePaysInsc || String(p.country || geoInsc.countryCode));
      const countryCodeFinal = codePaysInsc || packInsc.countryCode || geoInsc.countryCode;
      const deviseDemandeeInsc = String(p.primaryCurrency || p.primary_currency || '').trim().toUpperCase();
      const deviseFinaleInsc = seed.estDeviseValideIso(deviseDemandeeInsc)
        ? seed.normaliserCodeDevise(deviseDemandeeInsc)
        : (seed.DEVISES_PAR_DEFAUT_PAR_PAYS[countryCodeFinal] || packInsc.primaryCurrency || geoInsc.currency || 'USD');

      const jeuDonnees = seed.creerEntrepriseDepuisModele({
        id: compId,
        name: companyName,
        sector: p.sector || 'commerce',
        countryCode: countryCodeFinal,
        country:
          String(p.country || '').trim() ||
          (packInsc.countryCode === countryCodeFinal ? packInsc.countryName : geoInsc.countryName),
        city:
          String(p.city || '').trim() ||
          (packInsc.countryCode === countryCodeFinal ? packInsc.defaultCity : geoInsc.city) ||
          '',
        primaryCurrency: deviseFinaleInsc,
        nif: String(p.nif || '').trim() || 'À compléter',
        taxIdLabel: String(p.taxIdLabel || p.tax_id_label || packInsc.taxIdLabel || '').trim() || undefined,
        locale: String(p.locale || packInsc.defaultLocale || geoInsc.locale || '').trim() || undefined,
        language: normaliserLangueServeur(p.language || packInsc.defaultLanguage || geoInsc.language),
        timezone: String(
          p.timezone ||
            seed.FUSEAUX_PAR_DEFAUT_PAR_PAYS[countryCodeFinal] ||
            packInsc.defaultTimezone ||
            geoInsc.timezone ||
            'UTC'
        ).trim(),
        dateFormat: p.dateFormat || p.date_format || packInsc.dateFormat || geoInsc.dateFormat,
        countryPackCode: packInsc.code,
        accountingStandard:
          String(p.accountingStandard || p.accounting_standard || packInsc.accountingStandard || '').trim() || undefined,
        indirectTaxLabel:
          String(p.indirectTaxLabel || p.indirect_tax_label || packInsc.indirectTaxName || '').trim() || undefined,
        taxAuthorityName:
          String(p.taxAuthorityName || p.tax_authority_name || packInsc.taxAuthorityName || '').trim() || undefined,
        fiscalYearStartMonth: Number(
          p.fiscalYearStartMonth || p.fiscal_year_start_month || packInsc.fiscalYearStartMonth || 1
        ),
        subscription,
        payments,
        subscriptionHistory: historyList,
        owner: {
          id: ownerId,
          name: fullName,
          email,
          username: usernamePropre,
          phone: phoneE164,
          phoneE164,
          phoneVerified: false,
          passwordHash: hacherMotDePasseScrypt(password),
          hasUsablePassword: true,
          mustChangePassword: false,
          passwordUpdatedAt: nowIso,
          planTier: planTierCompat,
          twoFactorEnabled: Boolean(p.twoFactorEnabled),
          preferredLanguage: normaliserLangueServeur(p.language || packInsc.defaultLanguage || geoInsc.language),
        },
      });
      (jeuDonnees as any).createdAt = nowIso;
      if (Array.isArray(jeuDonnees.users)) {
        jeuDonnees.users = jeuDonnees.users.map((u: any) => ({
          ...u,
          createdAt: nowIso,
          ...(u.id === ownerId
            ? { emailVerified: true, emailVerifiedAt: nowIso }
            : {}),
        }));
      }
      // Consomme la preuve OTP à usage unique une fois le compte et le dossier créés
      if (otpChallengeBrut && defisPourInsc[otpChallengeBrut]) {
        defisPourInsc[otpChallengeBrut].proofConsumedAtMs = Date.now();
        sauvegarderDefisOtp(defisPourInsc);
      }
      ws.activeCompanyId = compId;
      ws.companies[compId] = jeuDonnees;
      sauvegarderEspaceServeur(ws);

      const session = creerSession(req, res, {
        userId: ownerId,
        userName: fullName,
        userRole: 'Propriétaire',
        companyId: compId,
      });

      const corpsReponse = {
        ok: true,
        sessionToken: session.id,
        currentUserId: ownerId,
        currentUserName: fullName,
        currentUserRole: 'Propriétaire',
        isSuperuser: false,
        isStaff: false,
        attachedCompaniesCount: 1,
        mustChangePassword: false,
        passwordUpdatedAt: nowIso,
        pendingInvitations: collecterInvitationsEnAttenteUtilisateur(ws, email),
        subscription,
        pendingPayment,
        gatewayResponse,
        quote: devis,
        workspace: assainirEspacePourReponse(ws, session),
      };
      if (idempotencyKey) {
        enregistrerIdempotency(`signup:${idempotencyKey}`, 201, corpsReponse);
      }
      res.status(201).json(corpsReponse);
    });

    app.post('/api/v1/auth/email/verifier/', async (req: Request, res: Response) => {
      const token = String(req.body?.token || '').trim();
      if (!REGEX_TOKEN_VERIF_EMAIL.test(token)) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_TOKEN',
          error: 'Lien de confirmation invalide ou incomplet.',
        });
        return;
      }
      const hash = hasherTokenEmailExpress(token);
      const liste = chargerJetonsVerifEmail();
      const jeton = liste.find((t) => t.tokenHash === hash);
      if (!jeton) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_TOKEN',
          error: 'Ce lien de confirmation est introuvable ou invalide.',
        });
        return;
      }
      const maintenant = Date.now();
      if (jeton.usedAt) {
        res.json({
          ok: true,
          alreadyVerified: true,
          email: jeton.email,
          message: 'Votre adresse e-mail est déjà confirmée. Vous pouvez vous connecter.',
        });
        return;
      }
      if (jeton.invalidatedAt) {
        res.status(400).json({
          ok: false,
          code: 'TOKEN_SUPERSEDED',
          error: 'Un nouveau lien de confirmation a été envoyé. Utilisez le plus récent.',
        });
        return;
      }
      if (jeton.expiresAt <= maintenant) {
        res.status(400).json({
          ok: false,
          code: 'TOKEN_EXPIRED',
          email: jeton.email,
          error: 'Ce lien de confirmation a expiré. Demandez un nouvel e-mail de confirmation.',
        });
        return;
      }

      jeton.usedAt = maintenant;
      for (const autre of liste) {
        if (autre.userId === jeton.userId && autre.tokenHash !== hash && !autre.usedAt && !autre.invalidatedAt) {
          autre.invalidatedAt = maintenant;
        }
      }
      sauvegarderJetonsVerifEmail(liste);

      const ws = await chargerEspaceServeur();
      const nowIso = new Date().toISOString();
      for (const comp of Object.values<any>(ws.companies || {})) {
        if (Array.isArray(comp?.users)) {
          comp.users = comp.users.map((u: any) =>
            u.id === jeton.userId || String(u.email || '').toLowerCase() === jeton.email
              ? { ...u, emailVerified: true, emailVerifiedAt: nowIso }
              : u
          );
        }
      }
      sauvegarderEspaceServeur(ws);
      res.json({
        ok: true,
        alreadyVerified: false,
        email: jeton.email,
        message: 'Adresse e-mail confirmée avec succès ! Vous pouvez maintenant vous connecter.',
      });
    });

    app.post('/api/v1/auth/email/renvoyer/', async (req: Request, res: Response) => {
      const emailNorm = String(req.body?.email || '').trim().toLowerCase();
      if (!emailNorm || !emailNorm.includes('@') || !emailNorm.split('@')[1]?.includes('.') || emailNorm.length > 254) {
        res.status(400).json({ ok: false, error: 'Veuillez saisir une adresse e-mail valide.' });
        return;
      }
      const cooldownSec = Math.round(EMAIL_VERIFICATION_COOLDOWN_MS / 1000);
      const msgGenerique =
        "Si un compte en attente de confirmation correspond à cette adresse, un nouvel e-mail de confirmation vient d'être envoyé.";
      const ws = await chargerEspaceServeur();
      let cible: any = null;
      for (const comp of Object.values<any>(ws.companies || {})) {
        const match = (comp?.users || []).find(
          (u: any) => String(u.email || '').trim().toLowerCase() === emailNorm && u.active !== false
        );
        if (match) {
          cible = match;
          break;
        }
      }
      if (!cible || cible.emailVerified !== false) {
        res.json({ ok: true, message: msgGenerique, resendCooldownSeconds: cooldownSec });
        return;
      }
      const envoi = emettreJetonVerifEmailExpress(cible.id, emailNorm, false);
      if (envoi.cooldownActive) {
        res.status(429).json({
          ok: false,
          code: 'RESEND_COOLDOWN',
          retryAfterSeconds: envoi.retryAfterSeconds,
          error: `Veuillez patienter ${envoi.retryAfterSeconds} seconde(s) avant de demander un nouvel envoi.`,
        });
        return;
      }
      res.json({
        ok: true,
        emailSent: Boolean(envoi.devVerificationUrl),
        resendCooldownSeconds: envoi.resendCooldownSeconds,
        message: msgGenerique,
        ...(envoi.devVerificationUrl ? { devVerificationUrl: envoi.devVerificationUrl } : {}),
      });
    });

    // Envoi d'un code OTP à 6 chiffres (valable 15 min) pour l'inscription manuelle (étape 2)
    app.post('/api/v1/auth/email/envoyer-otp-inscription/', async (req: Request, res: Response) => {
      const ip = extraireIpCliente(req);
      const emailNorm = String(req.body?.email || '').trim().toLowerCase();
      const fullName = String(req.body?.fullName || req.body?.full_name || '').trim().slice(0, 120);
      const langue = normaliserLangueServeur(req.body?.language);

      if (!emailNorm || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNorm) || emailNorm.length > 254) {
        res.status(400).json({ ok: false, error: 'Veuillez saisir une adresse courriel valide.' });
        return;
      }

      const limIp = verifierLimiteDebit('signup_email_ip', ip, AUTH_RATE_LIMIT_IP_15M);
      if (!limIp.ok) {
        res.status(429).json({
          ok: false,
          retryAfterSeconds: limIp.retryAfterSeconds,
          error: 'Trop de demandes depuis cette adresse. Patientez quelques minutes.',
        });
        return;
      }
      const limEmail = verifierLimiteDebit(
        'signup_email_addr',
        emailNorm,
        SIGNUP_EMAIL_OTP_RATE_LIMIT_EMAIL_15M
      );
      if (!limEmail.ok) {
        res.status(429).json({
          ok: false,
          retryAfterSeconds: limEmail.retryAfterSeconds,
          error: "Trop d'envois pour cette adresse courriel. Patientez quelques minutes.",
        });
        return;
      }

      const ws = await chargerEspaceServeur();
      const dejaPris = (Object.values(ws.companies || {}) as any[]).some((c) =>
        (c?.users || []).some((u: any) => String(u.email || '').trim().toLowerCase() === emailNorm)
      );
      if (dejaPris) {
        res.status(409).json({
          ok: false,
          code: 'EMAIL_ALREADY_EXISTS',
          error: 'Un compte utilise déjà cette adresse courriel. Connectez-vous ou utilisez un autre courriel.',
        });
        return;
      }

      const maintenant = Date.now();
      const defis = chargerDefisOtp();
      const defiExistant = Object.values(defis).find(
        (d) =>
          d.purpose === 'signup_email' &&
          String(d.email || '').toLowerCase() === emailNorm &&
          !d.invalidatedAtMs &&
          !d.usedAtMs &&
          d.resendAvailableAtMs > maintenant
      );
      if (defiExistant) {
        const restant = Math.max(1, Math.ceil((defiExistant.resendAvailableAtMs - maintenant) / 1000));
        res.status(429).json({
          ok: false,
          code: 'RESEND_COOLDOWN',
          retryAfterSeconds: restant,
          challengeId: defiExistant.challengeId,
          error: `Veuillez patienter ${restant} seconde(s) avant de demander un nouveau code.`,
        });
        return;
      }

      for (const d of Object.values(defis)) {
        if (
          d.purpose === 'signup_email' &&
          String(d.email || '').toLowerCase() === emailNorm &&
          !d.usedAtMs &&
          !d.invalidatedAtMs
        ) {
          d.invalidatedAtMs = maintenant;
        }
      }

      const codeClair = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
      const challengeId = crypto.randomUUID();
      const salt = crypto.randomBytes(16).toString('hex');
      const codeHash = hacherCodeOtp(challengeId, salt, codeClair);

      defis[challengeId] = {
        challengeId,
        userId: `signup:${emailNorm}`,
        purpose: 'signup_email',
        phoneE164: '',
        email: emailNorm,
        channel: 'email',
        destinationMasked: masquerEmailServeur(emailNorm),
        codeHash,
        salt,
        expiresAtMs: maintenant + SIGNUP_EMAIL_OTP_TTL_SECONDS * 1000,
        attemptsCount: 0,
        maxAttempts: OTP_MAX_ATTEMPTS,
        resendAvailableAtMs: maintenant + SIGNUP_EMAIL_OTP_COOLDOWN_SECONDS * 1000,
        requestIp: ip,
        createdAtMs: maintenant,
      };
      sauvegarderDefisOtp(defis);

      const envoi = await envoyerEmailOtpVerificationServeur({
        to: emailNorm,
        recipientName: fullName,
        code: codeClair,
        ttlMinutes: Math.floor(SIGNUP_EMAIL_OTP_TTL_SECONDS / 60),
        language: langue,
      });

      if (envoi.providerConfigured && !envoi.emailSent) {
        const maj = chargerDefisOtp();
        if (maj[challengeId]) {
          maj[challengeId].invalidatedAtMs = Date.now();
          sauvegarderDefisOtp(maj);
        }
        res.status(502).json({
          ok: false,
          error: envoi.error || "Échec de l'envoi du code de vérification.",
        });
        return;
      }

      enregistrerEvenementLimite('signup_email_ip', ip);
      enregistrerEvenementLimite('signup_email_addr', emailNorm);

      res.json({
        ok: true,
        challengeId,
        email: emailNorm,
        destinationMasked: masquerEmailServeur(emailNorm),
        expiresInSeconds: SIGNUP_EMAIL_OTP_TTL_SECONDS,
        resendCooldownSeconds: SIGNUP_EMAIL_OTP_COOLDOWN_SECONDS,
        emailSent: envoi.emailSent,
        providerConfigured: envoi.providerConfigured,
        message: envoi.emailSent
          ? `Un code de vérification à 6 chiffres a été envoyé à ${emailNorm}.`
          : "Aucun fournisseur d'e-mail n'est encore configuré (ajoutez RESEND_API_KEY ou EMAIL_WEBHOOK_URL dans les variables serveur).",
        ...(!IS_PRODUCTION && !envoi.providerConfigured ? { devCode: codeClair } : {}),
      });
    });

    // Validation du code OTP e-mail pour l'inscription manuelle (délivre une preuve à usage unique)
    app.post('/api/v1/auth/email/verifier-otp-inscription/', async (req: Request, res: Response) => {
      const challengeId = String(req.body?.challengeId || '').trim();
      const emailNorm = String(req.body?.email || '').trim().toLowerCase();
      const code = String(req.body?.code || '').trim();

      if (!challengeId || !emailNorm) {
        res.status(400).json({ ok: false, error: 'Demande de vérification incomplète.' });
        return;
      }

      const defisPre = chargerDefisOtp();
      const defiPre = defisPre[challengeId];
      if (
        !defiPre ||
        defiPre.purpose !== 'signup_email' ||
        String(defiPre.email || '').trim().toLowerCase() !== emailNorm
      ) {
        res.status(400).json({
          ok: false,
          error: 'Code de vérification introuvable pour cette adresse courriel.',
        });
        return;
      }

      const verif = validerDefiOtpServeur({
        challengeId,
        code,
        purpose: 'signup_email',
      });
      if (!verif.ok) {
        res.status(verif.status).json({ ok: false, error: verif.error });
        return;
      }

      const proof = crypto.randomBytes(24).toString('base64url');
      const nowMs = Date.now();
      const defisMaj = chargerDefisOtp();
      if (defisMaj[challengeId]) {
        defisMaj[challengeId].verifiedAtMs = nowMs;
        defisMaj[challengeId].verifiedProofHash = hasherPreuveVerificationEmail(proof);
        sauvegarderDefisOtp(defisMaj);
      }

      res.json({
        ok: true,
        email: emailNorm,
        emailVerified: true,
        challengeId,
        emailVerificationProof: proof,
        message: 'Adresse courriel vérifiée avec succès.',
      });
    });

    // Envoi et validation OTP à 6 chiffres pour un compte existant bloqué (emailVerified === false)
    app.post('/api/v1/auth/email/envoyer-otp-compte/', async (req: Request, res: Response) => {
      const ip = extraireIpCliente(req);
      const emailNorm = String(req.body?.email || '').trim().toLowerCase();
      const langue = normaliserLangueServeur(req.body?.language);
      if (!emailNorm || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNorm)) {
        res.status(400).json({ ok: false, error: 'Veuillez saisir une adresse courriel valide.' });
        return;
      }
      const limIp = verifierLimiteDebit('verify_email_ip', ip, AUTH_RATE_LIMIT_IP_15M);
      if (!limIp.ok) {
        res.status(429).json({
          ok: false,
          retryAfterSeconds: limIp.retryAfterSeconds,
          error: 'Trop de demandes. Patientez quelques minutes.',
        });
        return;
      }
      const ws = await chargerEspaceServeur();
      let cible: any = null;
      for (const comp of Object.values<any>(ws.companies || {})) {
        const match = (comp?.users || []).find(
          (u: any) => String(u.email || '').trim().toLowerCase() === emailNorm && u.active !== false
        );
        if (match) {
          cible = match;
          break;
        }
      }
      if (!cible || cible.emailVerified !== false) {
        res.json({
          ok: true,
          resendCooldownSeconds: SIGNUP_EMAIL_OTP_COOLDOWN_SECONDS,
          message:
            "Si un compte en attente de vérification correspond à cette adresse, un code à 6 chiffres vient d'être envoyé.",
        });
        return;
      }

      const maintenant = Date.now();
      const defis = chargerDefisOtp();
      const defiExistant = Object.values(defis).find(
        (d) =>
          d.purpose === 'verify_email_account' &&
          d.userId === cible.id &&
          !d.invalidatedAtMs &&
          !d.usedAtMs &&
          d.resendAvailableAtMs > maintenant
      );
      if (defiExistant) {
        const restant = Math.max(1, Math.ceil((defiExistant.resendAvailableAtMs - maintenant) / 1000));
        res.status(429).json({
          ok: false,
          retryAfterSeconds: restant,
          challengeId: defiExistant.challengeId,
          error: `Veuillez patienter ${restant} seconde(s) avant de demander un nouveau code.`,
        });
        return;
      }

      const codeClair = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
      const challengeId = crypto.randomUUID();
      const salt = crypto.randomBytes(16).toString('hex');
      const codeHash = hacherCodeOtp(challengeId, salt, codeClair);

      defis[challengeId] = {
        challengeId,
        userId: cible.id,
        purpose: 'verify_email_account',
        phoneE164: '',
        email: emailNorm,
        channel: 'email',
        destinationMasked: masquerEmailServeur(emailNorm),
        codeHash,
        salt,
        expiresAtMs: maintenant + SIGNUP_EMAIL_OTP_TTL_SECONDS * 1000,
        attemptsCount: 0,
        maxAttempts: OTP_MAX_ATTEMPTS,
        resendAvailableAtMs: maintenant + SIGNUP_EMAIL_OTP_COOLDOWN_SECONDS * 1000,
        requestIp: ip,
        createdAtMs: maintenant,
      };
      sauvegarderDefisOtp(defis);

      const envoi = await envoyerEmailOtpVerificationServeur({
        to: emailNorm,
        recipientName: String(cible.name || ''),
        code: codeClair,
        ttlMinutes: Math.floor(SIGNUP_EMAIL_OTP_TTL_SECONDS / 60),
        language: langue,
      });

      enregistrerEvenementLimite('verify_email_ip', ip);
      res.json({
        ok: true,
        challengeId,
        email: emailNorm,
        expiresInSeconds: SIGNUP_EMAIL_OTP_TTL_SECONDS,
        resendCooldownSeconds: SIGNUP_EMAIL_OTP_COOLDOWN_SECONDS,
        emailSent: envoi.emailSent,
        providerConfigured: envoi.providerConfigured,
        message: envoi.emailSent
          ? `Un code à 6 chiffres a été envoyé à ${emailNorm}.`
          : "Aucun fournisseur d'e-mail n'est encore configuré (ajoutez RESEND_API_KEY ou EMAIL_WEBHOOK_URL).",
        ...(!IS_PRODUCTION && !envoi.providerConfigured ? { devCode: codeClair } : {}),
      });
    });

    app.post('/api/v1/auth/email/verifier-code/', async (req: Request, res: Response) => {
      const challengeId = String(req.body?.challengeId || '').trim();
      const emailNorm = String(req.body?.email || '').trim().toLowerCase();
      const code = String(req.body?.code || '').trim();

      const defisPre = chargerDefisOtp();
      const defiPre = defisPre[challengeId];
      if (
        !defiPre ||
        defiPre.purpose !== 'verify_email_account' ||
        String(defiPre.email || '').trim().toLowerCase() !== emailNorm
      ) {
        res.status(400).json({ ok: false, error: 'Code de vérification introuvable.' });
        return;
      }

      const verif = validerDefiOtpServeur({
        challengeId,
        code,
        purpose: 'verify_email_account',
      });
      if (!verif.ok) {
        res.status(verif.status).json({ ok: false, error: verif.error });
        return;
      }

      const ws = await chargerEspaceServeur();
      const nowIso = new Date().toISOString();
      for (const comp of Object.values<any>(ws.companies || {})) {
        if (Array.isArray(comp?.users)) {
          comp.users = comp.users.map((u: any) =>
            u.id === verif.defi.userId || String(u.email || '').toLowerCase() === emailNorm
              ? { ...u, emailVerified: true, emailVerifiedAt: nowIso }
              : u
          );
        }
      }
      sauvegarderEspaceServeur(ws);

      res.json({
        ok: true,
        email: emailNorm,
        emailVerified: true,
        message: 'Adresse courriel vérifiée ! Vous pouvez maintenant vous connecter.',
      });
    });

    // Vérification en lecture seule d'une invitation (ne consomme jamais le code)
    const handlerVerifierInvitation = async (req: Request, res: Response) => {
      const cle = String(
        req.query.codeOrEmail ||
          req.query.code ||
          req.body?.codeOrEmail ||
          req.body?.code_or_email ||
          req.body?.code ||
          ''
      ).trim();
      const email = String(req.query.email || req.body?.email || '').trim().toLowerCase();
      const ws = await chargerEspaceServeur();
      const recherche = trouverInvitationDansEspace(ws, cle, email || undefined);
      if (!recherche.ok) {
        res.status(400).json({
          ok: false,
          error: recherche.error,
          ...(!IS_PRODUCTION ? { debugReason: recherche.reason } : {}),
        });
        return;
      }
      res.json({
        ok: true,
        invitation: {
          ...recherche.inv,
          companyId: recherche.inv.companyId || recherche.comp.settings.id,
          companyName: recherche.inv.companyName || recherche.comp.settings.name,
        },
      });
    };
    app.get('/api/v1/auth/invitation/verifier/', handlerVerifierInvitation);
    app.post('/api/v1/auth/invitation/verifier/', handlerVerifierInvitation);

    // Gestion directe des invitations de l'entreprise active
    app.get('/api/v1/auth/invitations/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ detail: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const companyId = String(req.headers['x-company-id'] || session.companyId || ws.activeCompanyId || '').trim();
      const comp = ws.companies?.[companyId];
      if (!comp || !verifierAccesUtilisateurEntreprise(ws, session, comp).autorise) {
        res.status(403).json({ detail: 'Accès refusé à cette entreprise.' });
        return;
      }
      res.json(comp.invitations || []);
    });

    app.post('/api/v1/auth/invitations/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const companyId = String(req.headers['x-company-id'] || session.companyId || ws.activeCompanyId || '').trim();
      const comp = ws.companies?.[companyId];
      const verif = verifierAccesUtilisateurEntreprise(ws, session, comp);
      if (!comp || !verif.autorise) {
        res.status(403).json({ ok: false, error: 'Accès refusé à cette entreprise.' });
        return;
      }
      const roleActeur = verif.user?.role || session.userRole;
      if (!['Propriétaire', 'Administrateur'].includes(roleActeur)) {
        res.status(403).json({ ok: false, error: "Seuls les propriétaires et administrateurs peuvent inviter." });
        return;
      }
      if (comp.subscription && seed.estAbonnementVerrouille(comp.subscription)) {
        res.status(402).json(construireErreur402Abonnement(comp.subscription));
        return;
      }

      const ROLES_INVITATION_VALIDES = new Set([
        'Propriétaire',
        'Administrateur',
        'Comptable',
        'Gestionnaire de ventes',
        "Gestionnaire d'achats",
        'Caissier',
        'Employé',
        'Lecture seule',
        'Comptable externe',
      ]);
      const PERMISSIONS_CUSTOM_VALIDES = new Set([
        'ventes',
        'depenses',
        'banque',
        'comptabilite',
        'paie',
        'projets',
        'rapports',
        'caisse-pos',
      ]);
      const normaliserCustomPerms = (brut: unknown): string[] | undefined => {
        if (!Array.isArray(brut)) return undefined;
        const propres = Array.from(
          new Set(brut.map((x) => String(x || '').trim()).filter((x) => PERMISSIONS_CUSTOM_VALIDES.has(x)))
        );
        return propres.length > 0 ? propres : undefined;
      };
      const verifierQuotaMaxUsers = (nbAjouts: number): string | null => {
        const planComp = seed.trouverPlanParCode(ws.plans, comp.subscription?.planCode);
        const maxUsers = planComp?.limits?.maxUsers ?? null;
        if (maxUsers === null) return null;
        const actifs = (comp.users || []).filter((u: any) => u.isActive).length;
        if (actifs + nbAjouts > maxUsers) {
          return `Votre forfait actuel (« ${planComp?.name || 'Gratuit limité'} ») est limité à ${maxUsers} utilisateur(s) actif(s). Passez à Pro PME pour inviter davantage de collaborateurs.`;
        }
        return null;
      };

      const errQuota = verifierQuotaMaxUsers(1);
      if (errQuota) {
        res.status(403).json({ ok: false, error: errQuota });
        return;
      }

      const email = String(req.body?.email || '').trim().toLowerCase();
      const nomBrut = String(req.body?.recipientName || req.body?.recipient_name || '').trim();
      const recipientName =
        nomBrut ||
        email
          .split('@')[0]
          .replace(/[._-]+/g, ' ')
          .trim()
          .replace(/\b\w/g, (c) => c.toUpperCase()) ||
        email;
      const role = String(req.body?.role || 'Employé').trim();
      if (!ROLES_INVITATION_VALIDES.has(role)) {
        res.status(400).json({ ok: false, error: 'Rôle d’invitation invalide.' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ ok: false, error: 'Adresse courriel invalide.' });
        return;
      }
      if ((comp.users || []).some((u: any) => String(u.email || '').trim().toLowerCase() === email && u.isActive)) {
        res.status(400).json({ ok: false, error: `Un membre actif utilise déjà le courriel ${email} sur ce dossier.` });
        return;
      }

      const invEnAttenteExistante = (comp.invitations || []).find(
        (i: any) =>
          String(i.email || '').trim().toLowerCase() === email &&
          i.status === 'en_attente' &&
          !invitationEstExpiree(i)
      );
      if (invEnAttenteExistante) {
        res.status(400).json({
          ok: false,
          error: `Une invitation en attente existe déjà pour ${email} (code ${invEnAttenteExistante.code}). Révoquez-la avant d'en créer une nouvelle.`,
        });
        return;
      }

      const customPermissions = normaliserCustomPerms(req.body?.customPermissions ?? req.body?.custom_permissions);
      const maintenant = new Date();
      const expBody = req.body?.expiresAt || req.body?.expires_at;
      const expiresAt = expBody && !Number.isNaN(Date.parse(String(expBody)))
        ? new Date(String(expBody)).toISOString()
        : new Date(maintenant.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
      const codeNet = String(req.body?.code || '').trim().toUpperCase() ||
        `INV-${crypto.randomBytes(2).toString('hex').toUpperCase()}-${Date.now().toString(36).slice(-4).toUpperCase()}`;

      const nouvelleInv = {
        id: String(req.body?.id || seed.identifiantSuivantMoteur('inv')),
        code: codeNet,
        email,
        recipientName,
        role,
        ...(customPermissions ? { customPermissions } : {}),
        activationUrl: `/?invitation=${encodeURIComponent(codeNet)}#acces-espace`,
        companyId: comp.settings.id,
        companyName: comp.settings.name,
        invitedByName: session.userName,
        createdAt: maintenant.toISOString(),
        expiresAt,
        status: 'en_attente',
      };
      comp.invitations = [nouvelleInv, ...(comp.invitations || [])];
      comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: maintenant.toISOString(),
        userId: session.userId,
        userName: session.userName,
        userRole: roleActeur,
        action: 'création',
        entityType: 'Invitation collaborateur',
        entityId: nouvelleInv.id,
        entityLabel: nouvelleInv.code,
        afterSummary: `${recipientName} (${email}) · Rôle : ${role}`,
      });
      sauvegarderEspaceServeur(ws);
      res.status(201).json({ ok: true, invitation: nouvelleInv, emailSent: false });
    });

    app.post('/api/v1/auth/invitations/lot/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const companyId = String(req.headers['x-company-id'] || session.companyId || ws.activeCompanyId || '').trim();
      const comp = ws.companies?.[companyId];
      const verif = verifierAccesUtilisateurEntreprise(ws, session, comp);
      if (!comp || !verif.autorise) {
        res.status(403).json({ ok: false, error: 'Accès refusé à cette entreprise.' });
        return;
      }
      const roleActeur = verif.user?.role || session.userRole;
      if (!session.isSuperuser && !['Propriétaire', 'Administrateur'].includes(roleActeur)) {
        res.status(403).json({ ok: false, error: "Seuls les propriétaires et administrateurs peuvent inviter." });
        return;
      }
      if (comp.subscription && seed.estAbonnementVerrouille(comp.subscription)) {
        res.status(402).json(construireErreur402Abonnement(comp.subscription));
        return;
      }

      const ROLES_INVITATION_VALIDES = new Set([
        'Propriétaire',
        'Administrateur',
        'Comptable',
        'Gestionnaire de ventes',
        "Gestionnaire d'achats",
        'Caissier',
        'Employé',
        'Lecture seule',
        'Comptable externe',
      ]);
      const PERMISSIONS_CUSTOM_VALIDES = new Set([
        'ventes',
        'depenses',
        'banque',
        'comptabilite',
        'paie',
        'projets',
        'rapports',
        'caisse-pos',
      ]);
      const normaliserCustomPerms = (brut: unknown): string[] | undefined => {
        if (!Array.isArray(brut)) return undefined;
        const propres = Array.from(
          new Set(brut.map((x) => String(x || '').trim()).filter((x) => PERMISSIONS_CUSTOM_VALIDES.has(x)))
        );
        return propres.length > 0 ? propres : undefined;
      };

      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      if (items.length === 0) {
        res.status(400).json({ ok: false, error: 'Aucun destinataire fourni.' });
        return;
      }
      if (items.length > 200) {
        res.status(400).json({ ok: false, error: 'Maximum 200 invitations par lot.' });
        return;
      }

      const defaultRole = String(req.body?.defaultRole || 'Employé').trim();
      if (!ROLES_INVITATION_VALIDES.has(defaultRole)) {
        res.status(400).json({ ok: false, error: 'Rôle par défaut invalide.' });
        return;
      }
      const defaultPerms = normaliserCustomPerms(req.body?.defaultCustomPermissions);
      const jours = Math.max(1, Math.min(90, Number(req.body?.expiresInDays) || 30));

      const planComp = seed.trouverPlanParCode(ws.plans, comp.subscription?.planCode);
      const maxUsers = planComp?.limits?.maxUsers ?? null;
      const actifsCount = (comp.users || []).filter((u: any) => u.isActive).length;

      const membresEmails = new Set(
        (comp.users || [])
          .filter((u: any) => u.isActive)
          .map((u: any) => String(u.email || '').trim().toLowerCase())
      );
      const attenteEmails = new Set(
        (comp.invitations || [])
          .filter((i: any) => i.status === 'en_attente' && !invitationEstExpiree(i))
          .map((i: any) => String(i.email || '').trim().toLowerCase())
      );
      const codesExistants = new Set(
        (comp.invitations || []).map((i: any) => String(i.code || '').toUpperCase())
      );

      const vusDansLot = new Set<string>();
      const created: any[] = [];
      const rejected: Array<{ email: string; reason: string }> = [];
      const maintenant = new Date();
      const expiresAt = new Date(maintenant.getTime() + jours * 24 * 60 * 60 * 1000).toISOString();

      for (const raw of items) {
        const email = String(raw?.email || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          rejected.push({ email: email || '—', reason: 'Adresse e-mail invalide.' });
          continue;
        }
        if (vusDansLot.has(email)) {
          rejected.push({ email, reason: 'Doublon dans la liste.' });
          continue;
        }
        vusDansLot.add(email);
        if (membresEmails.has(email)) {
          rejected.push({ email, reason: 'Déjà membre actif de cette entreprise.' });
          continue;
        }
        if (attenteEmails.has(email)) {
          rejected.push({ email, reason: 'Une invitation en attente existe déjà pour cet e-mail.' });
          continue;
        }
        if (maxUsers !== null && actifsCount + created.length >= maxUsers) {
          rejected.push({
            email,
            reason: `Quota utilisateurs atteint (${maxUsers} max sur ce forfait).`,
          });
          continue;
        }

        const role = String(raw?.role || defaultRole).trim();
        if (!ROLES_INVITATION_VALIDES.has(role)) {
          rejected.push({ email, reason: `Rôle invalide (${role}).` });
          continue;
        }
        const nomBrut = String(raw?.recipientName || raw?.recipient_name || '').trim();
        const recipientName =
          nomBrut ||
          email
            .split('@')[0]
            .replace(/[._-]+/g, ' ')
            .trim()
            .replace(/\b\w/g, (c) => c.toUpperCase()) ||
          email;

        let codeNet = '';
        do {
          codeNet = `INV-${crypto.randomBytes(2).toString('hex').toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        } while (codesExistants.has(codeNet));
        codesExistants.add(codeNet);

        const customPermissions = normaliserCustomPerms(raw?.customPermissions) || defaultPerms;
        const inv = {
          id: seed.identifiantSuivantMoteur('inv'),
          code: codeNet,
          email,
          recipientName,
          role,
          ...(customPermissions ? { customPermissions } : {}),
          activationUrl: `/?invitation=${encodeURIComponent(codeNet)}#acces-espace`,
          companyId: comp.settings.id,
          companyName: comp.settings.name,
          invitedByName: session.userName,
          createdAt: maintenant.toISOString(),
          expiresAt,
          status: 'en_attente',
        };
        created.push(inv);
        attenteEmails.add(email);
      }

      if (created.length > 0) {
        comp.invitations = [...created, ...(comp.invitations || [])];
        comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: maintenant.toISOString(),
          userId: session.userId,
          userName: session.userName,
          userRole: roleActeur,
          action: 'création',
          entityType: 'Invitation collaborateur (lot)',
          entityId: created[0].id,
          entityLabel: `${created.length} invitation(s)`,
          afterSummary: `${created.length} invitation(s) émise(s) · Rôle : ${defaultRole}`,
        });
        sauvegarderEspaceServeur(ws);
      }

      res.status(created.length > 0 ? 201 : 400).json({
        ok: created.length > 0,
        created,
        rejected,
        summary: {
          total: items.length,
          createdCount: created.length,
          rejectedCount: rejected.length,
        },
        ...(created.length === 0 ? { error: rejected[0]?.reason || 'Aucune invitation créée.' } : {}),
      });
    });

    app.post('/api/v1/auth/invitations/:id/renvoyer/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const cibleId = String(req.params.id || '').trim();
      let invMaj: any = null;
      let accesRefuseRole = false;
      let subVerrouillee: any = null;

      for (const comp of Object.values(ws.companies || {}) as any[]) {
        const inv = (comp.invitations || []).find(
          (i: any) => String(i.id) === cibleId || String(i.code || '').toUpperCase() === cibleId.toUpperCase()
        );
        if (!inv) continue;
        const verif = verifierAccesUtilisateurEntreprise(ws, session, comp);
        if (!verif.autorise) continue;
        const roleActeur = verif.user?.role || session.userRole;
        if (!session.isSuperuser && !['Propriétaire', 'Administrateur'].includes(roleActeur)) {
          accesRefuseRole = true;
          break;
        }
        if (comp.subscription && seed.estAbonnementVerrouille(comp.subscription)) {
          subVerrouillee = comp.subscription;
          break;
        }
        if (inv.status !== 'en_attente') {
          res.status(400).json({
            ok: false,
            error: 'Seules les invitations en attente (ou expirées) peuvent être renvoyées.',
          });
          return;
        }
        const maintenant = new Date();
        inv.expiresAt = new Date(maintenant.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
        inv.resentAt = maintenant.toISOString();
        inv.activationUrl = `/?invitation=${encodeURIComponent(inv.code)}#acces-espace`;
        comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: maintenant.toISOString(),
          userId: session.userId,
          userName: session.userName,
          userRole: roleActeur,
          action: 'modification',
          entityType: 'Invitation collaborateur',
          entityId: inv.id,
          entityLabel: inv.code,
          afterSummary: `Invitation renvoyée à ${inv.email}`,
        });
        sauvegarderEspaceServeur(ws);
        invMaj = inv;
        break;
      }

      if (subVerrouillee) {
        res.status(402).json(construireErreur402Abonnement(subVerrouillee));
        return;
      }
      if (accesRefuseRole) {
        res.status(403).json({
          ok: false,
          error: 'Seuls les propriétaires et administrateurs peuvent renvoyer une invitation.',
        });
        return;
      }
      if (!invMaj) {
        res.status(404).json({ ok: false, error: 'Invitation introuvable.' });
        return;
      }
      res.json({
        ok: true,
        invitation: invMaj,
        activationUrl: invMaj.activationUrl,
        emailSent: false,
      });
    });

    app.post('/api/v1/auth/invitations/:id/revoquer/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const cibleId = String(req.params.id || '').trim();
      let invMaj: any = null;
      let accesRefuseRole = false;
      for (const comp of Object.values(ws.companies || {}) as any[]) {
        const inv = (comp.invitations || []).find(
          (i: any) => String(i.id) === cibleId || String(i.code || '').toUpperCase() === cibleId.toUpperCase()
        );
        if (!inv) continue;
        const verif = verifierAccesUtilisateurEntreprise(ws, session, comp);
        if (!verif.autorise) continue;
        const roleActeur = verif.user?.role || session.userRole;
        if (!session.isSuperuser && !['Propriétaire', 'Administrateur'].includes(roleActeur)) {
          accesRefuseRole = true;
          break;
        }
        if (inv.status === 'en_attente') {
          inv.status = 'révoquée';
          comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
            id: seed.identifiantSuivantMoteur('aud'),
            timestamp: new Date().toISOString(),
            userId: session.userId,
            userName: session.userName,
            userRole: roleActeur,
            action: 'modification',
            entityType: 'Invitation collaborateur',
            entityId: inv.id,
            entityLabel: inv.code,
            afterSummary: `Invitation révoquée pour ${inv.email}`,
          });
          sauvegarderEspaceServeur(ws);
        }
        invMaj = inv;
        break;
      }
      if (accesRefuseRole) {
        res.status(403).json({
          ok: false,
          error: 'Seuls les propriétaires et administrateurs peuvent révoquer une invitation.',
        });
        return;
      }
      if (!invMaj) {
        res.status(404).json({ ok: false, error: 'Invitation introuvable.' });
        return;
      }
      res.json({ ok: true, invitation: invMaj });
    });

    // Invitations en attente de l'utilisateur connecté (badge notifications & acceptation directe)
    app.get('/api/v1/auth/mes-invitations/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const emailSession = obtenirEmailUtilisateurSession(ws, session);
      const invitations = collecterInvitationsEnAttenteUtilisateur(ws, emailSession);
      res.json({ ok: true, invitations });
    });

    app.post('/api/v1/auth/mes-invitations/:identifiant/repondre/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const action = String(req.body?.action || '').trim().toLowerCase();
      if (action !== 'accepter' && action !== 'refuser') {
        res.status(400).json({ ok: false, error: "Action invalide (attendu : 'accepter' ou 'refuser')." });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const emailSession = obtenirEmailUtilisateurSession(ws, session);
      const recherche = trouverInvitationDansEspace(ws, req.params.identifiant, emailSession);
      if (!recherche.ok) {
        res.status(400).json({
          ok: false,
          error: recherche.error,
          ...(!IS_PRODUCTION ? { debugReason: recherche.reason } : {}),
        });
        return;
      }

      const { comp, inv } = recherche;
      const maintenant = new Date().toISOString();
      if (action === 'refuser') {
        comp.invitations = (comp.invitations || []).map((i: any) =>
          i.id === inv.id ? { ...i, status: 'refusée' } : i
        );
        comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: maintenant,
          userId: session.userId,
          userName: session.userName,
          userRole: inv.role,
          action: 'modification',
          entityType: 'Invitation collaborateur',
          entityId: inv.id,
          entityLabel: inv.code,
          afterSummary: `Invitation ${inv.code} refusée par ${emailSession}`,
        });
        sauvegarderEspaceServeur(ws);
        res.json({
          ok: true,
          action: 'refuser',
          pendingInvitations: collecterInvitationsEnAttenteUtilisateur(ws, emailSession),
          attachedCompaniesCount: compterEntreprisesRattacheesUtilisateur(ws, session.userId),
          workspace: assainirEspacePourReponse(ws, session),
        });
        return;
      }

      const trouveProfil = rechercherUtilisateursDansEspace(ws, (u) => u.id === session.userId)[0];
      const profil = trouveProfil?.user;
      const existant = (comp.users || []).find(
        (u: any) => u.id === session.userId || String(u.email || '').trim().toLowerCase() === emailSession
      );
      if (existant) {
        comp.users = (comp.users || []).map((u: any) =>
          u.id === existant.id
            ? {
                ...u,
                id: session.userId,
                role: inv.role,
                ...(Array.isArray(inv.customPermissions) ? { customPermissions: inv.customPermissions } : {}),
                isActive: true,
                lastLoginAt: maintenant,
              }
            : u
        );
      } else {
        comp.users = [
          ...(comp.users || []),
          {
            id: session.userId,
            name: profil?.name || session.userName || inv.recipientName,
            email: emailSession || inv.email,
            username: profil?.username,
            phone: profil?.phone,
            phoneE164: profil?.phoneE164,
            phoneVerified: Boolean(profil?.phoneVerified),
            role: inv.role,
            ...(Array.isArray(inv.customPermissions) ? { customPermissions: inv.customPermissions } : {}),
            twoFactorEnabled: Boolean(profil?.twoFactorEnabled),
            lastLoginAt: maintenant,
            isActive: true,
            passwordHash: profil?.passwordHash,
            hasUsablePassword: profil?.hasUsablePassword ?? Boolean(profil?.passwordHash),
            authProvider: profil?.authProvider || 'local',
            googleSub: profil?.googleSub,
            googleEmail: profil?.googleEmail,
            avatarDataUrl: profil?.avatarDataUrl,
            planTier: 'invitation',
            ...(session.isSuperuser ? { isSuperuser: true } : {}),
            ...(session.isStaff ? { isStaff: true } : {}),
          },
        ];
      }
      comp.invitations = (comp.invitations || []).map((i: any) =>
        i.id === inv.id ? { ...i, status: 'acceptée', acceptedAt: maintenant } : i
      );
      comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: maintenant,
        userId: session.userId,
        userName: session.userName,
        userRole: inv.role,
        action: 'création',
        entityType: 'Accès sur invitation',
        entityId: session.userId,
        entityLabel: session.userName,
        afterSummary: `Invitation ${inv.code} acceptée depuis l'espace connecté · Rôle : ${inv.role}`,
      });
      ws.activeCompanyId = comp.settings.id;
      if (Array.isArray(ws.unattachedUsers)) {
        ws.unattachedUsers = ws.unattachedUsers.filter((uu: any) => uu.id !== session.userId);
      }
      sauvegarderEspaceServeur(ws);

      const sessionsActuelles = chargerSessions();
      if (sessionsActuelles[session.id]) {
        sessionsActuelles[session.id] = {
          ...sessionsActuelles[session.id],
          companyId: comp.settings.id,
          userRole: inv.role,
        };
        sauvegarderSessions(sessionsActuelles);
      }

      res.json({
        ok: true,
        action: 'accepter',
        companyId: comp.settings.id,
        companyName: comp.settings.name,
        role: inv.role,
        currentUserRole: inv.role,
        attachedCompaniesCount: compterEntreprisesRattacheesUtilisateur(ws, session.userId),
        nextRoute: 'tableau-de-bord',
        pendingInvitations: collecterInvitationsEnAttenteUtilisateur(ws, emailSession),
        workspace: assainirEspacePourReponse(ws, { ...session, companyId: comp.settings.id }),
      });
    });

    const traiterAcceptationInvitation = async (req: Request, res: Response) => {
      const p = req.body || {};
      const cle = String(p.codeOrEmail || p.code_or_email || '').trim();
      const fullNameFourni = String(p.fullName || p.full_name || '').trim();
      const emailFourni = String(p.email || '').trim().toLowerCase();
      const password = String(p.password || '');

      if (!cle) {
        res.status(400).json({ ok: false, error: "Saisissez le code d'invitation ou le courriel invité." });
        return;
      }
      if (emailFourni && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailFourni)) {
        res.status(400).json({ ok: false, error: 'Veuillez indiquer une adresse courriel valide.' });
        return;
      }
      if (!password) {
        res.status(400).json({ ok: false, error: 'Veuillez saisir un mot de passe.' });
        return;
      }

      const ip = extraireIpCliente(req);
      const limIp = verifierLimiteDebit('auth_ip', ip, AUTH_RATE_LIMIT_IP_15M);
      if (!limIp.ok) {
        res.status(429).json({
          ok: false,
          error: 'Trop de tentatives récentes. Veuillez patienter avant de réessayer.',
          retryAfterSeconds: limIp.retryAfterSeconds,
        });
        return;
      }
      const limIdent = verifierLimiteDebit('auth_ident', cle.toLowerCase(), AUTH_RATE_LIMIT_IDENT_15M);
      if (!limIdent.ok) {
        res.status(429).json({
          ok: false,
          error: 'Trop de tentatives pour cette invitation. Veuillez patienter avant de réessayer.',
          retryAfterSeconds: limIdent.retryAfterSeconds,
        });
        return;
      }

      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const sessionActuelle = extraireSession(req);
      const recherche = trouverInvitationDansEspace(ws, cle, emailFourni || undefined);
      if (!recherche.ok) {
        res.status(400).json({
          ok: false,
          error: recherche.error,
          ...(!IS_PRODUCTION ? { debugReason: recherche.reason } : {}),
        });
        return;
      }
      const { comp: entrepriseCible, inv: invitationCible } = recherche;
      const email = emailFourni || String(invitationCible.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ ok: false, error: "L'invitation ne contient pas de courriel valide." });
        return;
      }
      const fullName =
        fullNameFourni ||
        String(invitationCible.recipientName || '').trim() ||
        email
          .split('@')[0]
          .replace(/[._-]+/g, ' ')
          .trim()
          .replace(/\b\w/g, (c) => c.toUpperCase()) ||
        email;

      if ((entrepriseCible.users || []).some((u: any) => String(u.email || '').trim().toLowerCase() === email)) {
        res.status(400).json({
          ok: false,
          error: `Un compte avec le courriel ${email} existe déjà sur ${entrepriseCible.settings.name}.`,
        });
        return;
      }

      const existantGlobal = rechercherUtilisateursDansEspace(
        ws,
        (u) => String(u.email || '').trim().toLowerCase() === email
      )[0];
      if (existantGlobal) {
        const uExist = existantGlobal.user;
        const sessionValide = Boolean(sessionActuelle && sessionActuelle.userId === uExist.id);
        const mdpValide = verifierMotDePasseCompte(email, password, uExist.passwordHash, seed);
        if (!sessionValide && !mdpValide) {
          res.status(400).json({
            ok: false,
            error:
              'Un compte ClairLivre existe déjà avec ce courriel. Connectez-vous ou saisissez votre mot de passe actuel pour rejoindre cette entreprise.',
          });
          return;
        }
      } else {
        if (password.length < 8) {
          res.status(400).json({
            ok: false,
            error: 'Pour créer un nouveau compte, le mot de passe doit contenir au moins 8 caractères.',
          });
          return;
        }
        const verifMdpInv = validerRobustesseMotDePasseServeur(password, {
          email,
          username: p.username ? String(p.username) : undefined,
          fullName,
        });
        if (!verifMdpInv.ok) {
          res.status(400).json({ ok: false, error: verifMdpInv.error });
          return;
        }
      }

      let usernamePropre: string | undefined;
      if (!existantGlobal && p.username && String(p.username).trim() !== '') {
        const verifUser = seed.validerNomUtilisateur(String(p.username));
        if (!verifUser.ok) {
          res.status(400).json({ ok: false, error: verifUser.error });
          return;
        }
        const userPris = rechercherUtilisateursDansEspace(
          ws,
          (u) => String(u.username || '').trim().toLowerCase() === verifUser.username.toLowerCase()
        );
        if (userPris.length > 0) {
          res.status(400).json({ ok: false, error: "Ce nom d'utilisateur est déjà utilisé." });
          return;
        }
        usernamePropre = verifUser.username;
      }

      let phoneE164: string | undefined;
      if (!existantGlobal && p.phone && String(p.phone).trim() !== '') {
        const geoInv = resoudreContexteGeoRequete(req, seed);
        const normTel = seed.normaliserTelephoneE164(
          String(p.phone),
          String(
            p.countryCode ||
              p.country_code ||
              entrepriseCible?.settings?.countryCode ||
              geoInv.countryCode ||
              ''
          )
            .trim()
            .toUpperCase() || undefined
        );
        if (!normTel.ok) {
          res.status(400).json({ ok: false, error: normTel.error });
          return;
        }
        const telPris = rechercherUtilisateursDansEspace(
          ws,
          (u) => String(u.phoneE164 || '').trim() === normTel.e164
        );
        if (telPris.length > 0) {
          res.status(400).json({ ok: false, error: 'Ce numéro de téléphone est déjà utilisé.' });
          return;
        }
        phoneE164 = normTel.e164;
      }

      const maintenant = new Date().toISOString();
      const nouvelId = existantGlobal ? existantGlobal.user.id : seed.identifiantSuivantMoteur('usr');
      const nomFinal = existantGlobal ? existantGlobal.user.name || fullName : fullName;
      const nouvelUser = {
        id: nouvelId,
        name: nomFinal,
        email,
        username: existantGlobal ? existantGlobal.user.username : usernamePropre,
        phone: existantGlobal ? existantGlobal.user.phone : phoneE164,
        phoneE164: existantGlobal ? existantGlobal.user.phoneE164 : phoneE164,
        phoneVerified: existantGlobal ? Boolean(existantGlobal.user.phoneVerified) : false,
        role: invitationCible.role,
        ...(Array.isArray(invitationCible.customPermissions)
          ? { customPermissions: invitationCible.customPermissions }
          : {}),
        twoFactorEnabled: existantGlobal
          ? Boolean(existantGlobal.user.twoFactorEnabled)
          : Boolean(p.twoFactorEnabled),
        lastLoginAt: maintenant,
        isActive: true,
        passwordHash: existantGlobal?.user.passwordHash || hacherMotDePasseScrypt(password),
        hasUsablePassword: true,
        mustChangePassword: Boolean(existantGlobal?.user.mustChangePassword),
        passwordUpdatedAt: existantGlobal?.user.passwordUpdatedAt || maintenant,
        planTier: 'invitation',
        ...(existantGlobal?.user.isSuperuser ? { isSuperuser: true } : {}),
        ...(existantGlobal?.user.isStaff ? { isStaff: true } : {}),
      };
      entrepriseCible.users.push(nouvelUser);
      entrepriseCible.invitations = (entrepriseCible.invitations || []).map((i: any) =>
        i.id === invitationCible.id ? { ...i, status: 'acceptée', acceptedAt: maintenant } : i
      );
      entrepriseCible.auditLogs = seed.ajouterJournalAuditScelle(entrepriseCible.auditLogs, {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: maintenant,
        userId: nouvelId,
        userName: nomFinal,
        userRole: invitationCible.role,
        action: 'création',
        entityType: 'Accès sur invitation',
        entityId: nouvelId,
        entityLabel: nomFinal,
        afterSummary: `Invitation ${invitationCible.code} acceptée · Rôle : ${invitationCible.role}`,
      });
      ws.activeCompanyId = entrepriseCible.settings.id;
      sauvegarderEspaceServeur(ws);

      const isSuperuser = Boolean(existantGlobal?.user.isSuperuser);
      const isStaff = Boolean(existantGlobal?.user.isStaff || isSuperuser);
      const attachedCompaniesCount = compterEntreprisesRattacheesUtilisateur(ws, nouvelId);
      const session = creerSession(req, res, {
        userId: nouvelId,
        userName: nomFinal,
        userRole: invitationCible.role,
        companyId: entrepriseCible.settings.id,
        isSuperuser,
        isStaff,
      });
      res.status(201).json({
        ok: true,
        sessionToken: session.id,
        currentUserId: nouvelId,
        currentUserName: nomFinal,
        currentUserRole: invitationCible.role,
        isSuperuser,
        isStaff,
        attachedCompaniesCount,
        mustChangePassword: Boolean(nouvelUser.mustChangePassword),
        passwordUpdatedAt: nouvelUser.passwordUpdatedAt || null,
        pendingInvitations: collecterInvitationsEnAttenteUtilisateur(ws, email),
        workspace: assainirEspacePourReponse(ws, session),
      });
    };
    app.post('/api/v1/auth/invitation/', traiterAcceptationInvitation);
    app.post('/api/v1/auth/accepter-invitation/', traiterAcceptationInvitation);

    app.post('/api/v1/auth/google/', async (req: Request, res: Response) => {
      const p = req.body || {};
      const flow = (['login', 'register', 'invite'].includes(String(p.flow || ''))
        ? String(p.flow)
        : 'login') as 'login' | 'register' | 'invite';
      const idToken = String(p.idToken || p.id_token || '').trim();

      let email = '';
      let fullName = '';
      let googleSub = '';

      if (GOOGLE_CLIENT_ID) {
        if (!idToken) {
          res.status(400).json({ ok: false, error: 'Jeton Google (id_token) manquant.' });
          return;
        }
        try {
          const verifRes = await fetch(
            `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
          );
          if (!verifRes.ok) {
            res.status(401).json({ ok: false, error: 'Jeton Google invalide ou expiré.' });
            return;
          }
          const infos = (await verifRes.json()) as Record<string, unknown>;
          if (String(infos.aud || '') !== GOOGLE_CLIENT_ID) {
            res.status(401).json({ ok: false, error: 'Audience du jeton Google invalide.' });
            return;
          }
          if (infos.email_verified !== true && infos.email_verified !== 'true') {
            res.status(401).json({ ok: false, error: 'Adresse Google non vérifiée.' });
            return;
          }
          googleSub = String(infos.sub || '').trim();
          email = String(infos.email || '').trim().toLowerCase();
          fullName =
            String(infos.name || p.fullName || '').trim() || email.split('@')[0] || 'Utilisateur Google';
          if (!googleSub || !email) {
            res.status(401).json({ ok: false, error: 'Identité Google incomplète.' });
            return;
          }
        } catch {
          res.status(502).json({ ok: false, error: 'Impossible de vérifier le jeton Google.' });
          return;
        }
      } else {
        email = String(p.email || '').trim().toLowerCase();
        fullName = String(p.fullName || '').trim() || email.split('@')[0] || 'Utilisateur Google';
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          res.status(400).json({ ok: false, error: 'Veuillez saisir une adresse Google valide.' });
          return;
        }
        googleSub =
          String(p.googleSub || '').trim() ||
          `sim_${crypto.createHash('sha256').update(email).digest('hex').slice(0, 16)}`;
      }

      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      assurerUtilisateursSansEntreprise(ws);
      const entreprises = Object.values(ws.companies) as any[];
      const activeComp = entreprises.find((c) => c.settings.id === ws.activeCompanyId);
      const ordonnees = activeComp
        ? [activeComp, ...entreprises.filter((c) => c.settings.id !== ws.activeCompanyId)]
        : entreprises;

      const correspondIdentiteGoogle = (u: any) =>
        (u.googleSub && String(u.googleSub) === googleSub) ||
        String(u.email || '').trim().toLowerCase() === email ||
        String(u.googleEmail || '').trim().toLowerCase() === email;

      const trouverUtilisateur = (): {
        comp: any | null;
        user: any;
        unattached: boolean;
      } | null => {
        let desactiveTrouve: { comp: any; user: any } | null = null;
        for (const comp of ordonnees) {
          const match = (comp.users || []).find(correspondIdentiteGoogle);
          if (match) {
            if (match.isActive !== false) {
              return { comp, user: match, unattached: false };
            }
            if (!desactiveTrouve) {
              desactiveTrouve = { comp, user: match };
            }
          }
        }
        const su = (ws.platformSuperusers || []).find(correspondIdentiteGoogle);
        if (su) return { comp: null, user: su, unattached: false };
        const uu = (ws.unattachedUsers || []).find(correspondIdentiteGoogle);
        if (uu) return { comp: null, user: uu, unattached: true };
        if (desactiveTrouve) {
          return { comp: desactiveTrouve.comp, user: desactiveTrouve.user, unattached: false };
        }
        return null;
      };

      // PARCOURS 1 : SE CONNECTER (3 cas : existant avec entreprise, existant sans entreprise, nouvel utilisateur)
      if (flow === 'login') {
        const trouve = trouverUtilisateur();
        const invitationsEnAttente = collecterInvitationsEnAttenteUtilisateur(ws, email);

        if (!trouve) {
          const cfg = { ...seed.CONFIG_PLATEFORME_DEFAUT, ...(ws.platform || {}) };
          if (!cfg.allowPublicSignup && invitationsEnAttente.length === 0) {
            res.status(403).json({
              ok: false,
              error:
                "L'inscription publique est désactivée. Connectez-vous avec un compte Google déjà autorisé ou invité.",
            });
            return;
          }

          const maintenant = new Date().toISOString();
          const newUserId = seed.identifiantSuivantMoteur('usr');
          const nouvelUtilisateur = {
            id: newUserId,
            name: fullName,
            email,
            role: 'Propriétaire',
            isActive: true,
            emailVerified: true,
            authProvider: 'google',
            googleSub,
            googleEmail: email,
            hasUsablePassword: false,
            preferredLanguage: normaliserLangueServeur(p.language || cfg.defaultLanguage || 'fr'),
            createdAt: maintenant,
            lastLoginAt: maintenant,
          };
          ws.unattachedUsers.push(nouvelUtilisateur);
          sauvegarderEspaceServeur(ws);

          const session = creerSession(req, res, {
            userId: newUserId,
            userEmail: email,
            userName: fullName,
            userRole: 'Propriétaire',
            companyId: null,
            isSuperuser: false,
            isStaff: false,
          });

          res.status(200).json({
            ok: true,
            status: 'onboarding_required',
            mode: 'new_user_onboarding',
            nextRoute: 'creer-entreprise',
            email,
            name: fullName,
            googleSub,
            googleIdToken: idToken || undefined,
            sessionToken: session.id,
            currentUserId: newUserId,
            currentUserName: fullName,
            currentUserEmail: email,
            currentUserRole: 'Propriétaire',
            isSuperuser: false,
            isStaff: false,
            attachedCompaniesCount: 0,
            mustChangePassword: false,
            passwordUpdatedAt: null,
            pendingInvitations: invitationsEnAttente,
            workspace: assainirEspacePourReponse(ws, session),
          });
          return;
        }

        const { comp, user: match, unattached } = trouve;
        if (match.isActive === false) {
          res.status(403).json({
            ok: false,
            error: 'Ce compte utilisateur est actuellement désactivé par un administrateur.',
          });
          return;
        }
        const maintenant = new Date().toISOString();
        if (comp) {
          comp.users = comp.users.map((u: any) =>
            u.id === match.id
              ? {
                  ...u,
                  lastLoginAt: maintenant,
                  authProvider: 'google',
                  googleEmail: email,
                  googleSub,
                  hasUsablePassword: u.hasUsablePassword ?? Boolean(u.passwordHash),
                }
              : u
          );
          comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
            id: seed.identifiantSuivantMoteur('aud'),
            timestamp: maintenant,
            userId: match.id,
            userName: match.name,
            userRole: match.role,
            action: 'connexion',
            entityType: 'Session utilisateur',
            entityId: match.id,
            entityLabel: match.name,
            afterSummary: `Connexion avec Google API (${email})`,
          });
          ws.activeCompanyId = comp.settings.id;
        }
        if (Array.isArray(ws.platformSuperusers)) {
          ws.platformSuperusers = ws.platformSuperusers.map((u: any) =>
            u.id === match.id
              ? {
                  ...u,
                  lastLoginAt: maintenant,
                  authProvider: 'google',
                  googleEmail: email,
                  googleSub,
                }
              : u
          );
        }
        if (unattached && Array.isArray(ws.unattachedUsers)) {
          ws.unattachedUsers = ws.unattachedUsers.map((u: any) =>
            u.id === match.id
              ? {
                  ...u,
                  lastLoginAt: maintenant,
                  authProvider: 'google',
                  googleEmail: email,
                  googleSub,
                  emailVerified: true,
                }
              : u
          );
        }
        sauvegarderEspaceServeur(ws);
        const isSuperuser = Boolean(match.isSuperuser);
        const platformRole = String(match.platformRole || '').trim().toLowerCase();
        const isStaff = Boolean(match.isStaff || isSuperuser || platformRole);
        const attachedCompaniesCount = compterEntreprisesRattacheesUtilisateur(ws, match.id);
        const roleAffiche =
          match.role ||
          (isSuperuser ? 'Superutilisateur plateforme' : attachedCompaniesCount === 0 ? 'Propriétaire' : 'Employé');

        const session = creerSession(req, res, {
          userId: match.id,
          userEmail: email,
          userName: match.name,
          userRole: roleAffiche,
          companyId: comp ? comp.settings.id : null,
          isSuperuser,
          isStaff,
          platformRole,
        });
        const nextRoute = resoudreRouteRedirectionServeur(ws, session, comp, attachedCompaniesCount);
        res.json({
          ok: true,
          status: 'authenticated',
          mode: 'existing',
          nextRoute,
          sessionToken: session.id,
          currentUserId: match.id,
          currentUserName: match.name,
          currentUserEmail: email,
          currentUserRole: roleAffiche,
          isSuperuser,
          isStaff,
          platformRole,
          attachedCompaniesCount,
          mustChangePassword: Boolean(match.mustChangePassword),
          passwordUpdatedAt: match.passwordUpdatedAt || null,
          pendingInvitations: collecterInvitationsEnAttenteUtilisateur(ws, match.email || email),
          workspace: assainirEspacePourReponse(ws, session),
        });
        return;
      }

      // PARCOURS 2 : CRÉER UN COMPTE & ENTREPRISE
      if (flow === 'register') {
        const cfg = { ...seed.CONFIG_PLATEFORME_DEFAUT, ...(ws.platform || {}) };
        if (!cfg.allowPublicSignup) {
          res.status(403).json({
            ok: false,
            error:
              "L'inscription publique est désactivée. Connectez-vous avec un compte Google déjà autorisé ou invité.",
          });
          return;
        }
        const trouveRegister = trouverUtilisateur();
        if (trouveRegister && (!trouveRegister.unattached || compterEntreprisesRattacheesUtilisateur(ws, trouveRegister.user.id) > 0)) {
          res.status(400).json({
            ok: false,
            error: "Un compte existe déjà avec ce compte Google. Utilisez l'onglet Se connecter.",
          });
          return;
        }

        const societeNet = String(p.companyName || '').trim();
        if (!societeNet) {
          res.status(400).json({
            ok: false,
            error: 'La raison sociale de votre entreprise est obligatoire.',
          });
          return;
        }

        const geoGoogleReg = resoudreContexteGeoRequete(req, seed);
        let phoneE164Google: string | undefined;
        if (p.phone && String(p.phone).trim() !== '') {
          const normTel = seed.normaliserTelephoneE164(
            String(p.phone),
            String(
              p.countryCode ||
                p.country_code ||
                p.companyCountryCode ||
                p.company_country_code ||
                geoGoogleReg.countryCode ||
                ''
            )
              .trim()
              .toUpperCase() || undefined
          );
          if (!normTel.ok) {
            res.status(400).json({ ok: false, error: normTel.error });
            return;
          }
          const telPris = rechercherUtilisateursDansEspace(
            ws,
            (u) => String(u.phoneE164 || '').trim() === normTel.e164
          );
          if (telPris.length > 0) {
            res.status(400).json({ ok: false, error: 'Ce numéro de téléphone est déjà utilisé.' });
            return;
          }
          phoneE164Google = normTel.e164;
        }

        const idempotencyKey = String(p.idempotencyKey || p.idempotency_key || req.headers['x-idempotency-key'] || '').trim();
        if (idempotencyKey) {
          const preced = lireIdempotency(`google_reg:${idempotencyKey}`);
          if (preced) {
            res.status(preced.status).json(preced.body);
            return;
          }
        }

        const choix = seed.resoudreChoixDepuisLegacy({
          planCode: p.planCode || p.plan_code,
          planTier: p.planTier || p.plan_tier,
          modality: p.modality,
          billingCycle: p.billingCycle || p.billing_cycle,
        });
        const planChoisi = seed.trouverPlanParCode(ws.plans, choix.planCode);
        if (!planChoisi || !planChoisi.isActive) {
          res.status(400).json({ ok: false, error: 'Le forfait sélectionné est introuvable ou inactif.' });
          return;
        }
        const nowIso = new Date().toISOString();
        const ownerIdCandidat =
          trouveRegister?.unattached && trouveRegister.user?.id
            ? String(trouveRegister.user.id)
            : null;
        if (planChoisi.isFree || choix.modality === 'essai') {
          const eligGoogle = verifierEligibiliteEssaiServeur(ws, seed, {
            plan: planChoisi,
            userId: ownerIdCandidat,
            email,
            phoneE164: phoneE164Google,
            googleSub,
            nif: p.nif,
          });
          if (!eligGoogle.eligible) {
            res.status(403).json({
              ok: false,
              code: 'trial_already_used',
              trialEligibility: eligGoogle,
              error:
                eligGoogle.message ||
                "Un essai gratuit limité de 30 jours a déjà été utilisé avec ce compte Google ou cette identité. Choisissez la Formule Pro PME.",
            });
            return;
          }
        }
        const devisRes = seed.calculerDevisSouscription({
          plan: planChoisi,
          modality: choix.modality,
          billingCycle: choix.billingCycle,
          nowIso,
        });
        if (!devisRes.ok) {
          res.status(400).json({ ok: false, error: devisRes.error });
          return;
        }
        const devis = devisRes.devis;
        const errFalsif = verifierMontantNonFalsifieClient(p, devis.immediateAmountCents);
        if (errFalsif) {
          res.status(400).json({ ok: false, error: errFalsif });
          return;
        }
        if (devis.modality === 'achat' && !devis.pricingConfigured) {
          res.status(400).json({
            ok: false,
            error:
              "Le tarif commercial de l'achat immédiat n'est pas encore configuré par l'administrateur. Choisissez Gratuit limité (30 jours).",
          });
          return;
        }

        const compId = `comp_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
        const ownerId =
          ownerIdCandidat || `usr_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
        const { subscription, historyEntry } = seed.creerAbonnementInitial({
          companyId: compId,
          plan: planChoisi,
          devis,
          actorUserId: ownerId,
          actorName: fullName,
          nowIso,
        });
        if (planChoisi.isFree || devis.modality === 'essai') {
          enregistrerEssaiDansRegistre(ws, seed, {
            companyId: compId,
            userId: ownerId,
            email,
            phoneE164: phoneE164Google,
            googleSub,
            nif: p.nif,
            planCode: planChoisi.code,
            usedAt: nowIso,
          });
        }
        const payments: any[] = [];
        const historyList: any[] = [historyEntry];
        let pendingPayment: any = null;
        let gatewayResponse: any = null;

        if (devis.modality === 'achat') {
          const cree = creerEnregistrementPaiementServeur({
            seed,
            companyId: compId,
            subscriptionId: subscription.id,
            plan: planChoisi,
            billingCycle: devis.billingCycle === 'annuel' ? 'annuel' : 'mensuel',
            amountCents: devis.immediateAmountCents,
            userId: ownerId,
            userName: fullName,
            customerEmail: email,
            companyName: societeNet,
            targetAction: 'creation',
            idempotencyKey: idempotencyKey || undefined,
            nowIso,
          });
          pendingPayment = cree.payment;
          gatewayResponse = cree.gatewayResponse;
          payments.push(pendingPayment);
        }

        const planTierCompat = planChoisi.isFree
          ? 'gratuit_limite'
          : devis.modality === 'essai'
            ? 'essai_30j'
            : 'pro';

        const codePaysGoogle = String(
          p.companyCountryCode ||
            p.company_country_code ||
            p.countryCode ||
            p.country_code ||
            ''
        )
          .trim()
          .toUpperCase();
        const packGoogle = p.countryPackCode || p.country_pack_code
          ? seed.obtenirPackPays(String(p.countryPackCode || p.country_pack_code))
          : seed.resoudrePackPaysPourPays(codePaysGoogle || String(p.country || geoGoogleReg.countryCode));
        const countryCodeGoogleFinal = codePaysGoogle || packGoogle.countryCode || geoGoogleReg.countryCode;
        const deviseGoogleRaw = String(p.primaryCurrency || p.primary_currency || '').trim().toUpperCase();
        const deviseGoogleFinal = seed.estDeviseValideIso(deviseGoogleRaw)
          ? seed.normaliserCodeDevise(deviseGoogleRaw)
          : (seed.DEVISES_PAR_DEFAUT_PAR_PAYS[countryCodeGoogleFinal] ||
              packGoogle.primaryCurrency ||
              String(cfg.defaultCurrency || '') ||
              geoGoogleReg.currency ||
              'USD');

        const jeuDonnees = seed.creerEntrepriseDepuisModele({
          id: compId,
          name: societeNet,
          sector: p.sector || 'commerce',
          countryCode: countryCodeGoogleFinal,
          country:
            String(p.country || '').trim() ||
            (packGoogle.countryCode === countryCodeGoogleFinal ? packGoogle.countryName : geoGoogleReg.countryName),
          city:
            String(p.city || '').trim() ||
            (packGoogle.countryCode === countryCodeGoogleFinal ? packGoogle.defaultCity : geoGoogleReg.city) ||
            '',
          primaryCurrency: deviseGoogleFinal,
          nif: String(p.nif || '').trim() || 'À compléter',
          taxIdLabel: String(p.taxIdLabel || p.tax_id_label || packGoogle.taxIdLabel || '').trim() || undefined,
          locale: String(p.locale || packGoogle.defaultLocale || geoGoogleReg.locale || '').trim() || undefined,
          language: normaliserLangueServeur(p.language || packGoogle.defaultLanguage || geoGoogleReg.language),
          timezone: String(
            p.timezone ||
              seed.FUSEAUX_PAR_DEFAUT_PAR_PAYS[countryCodeGoogleFinal] ||
              packGoogle.defaultTimezone ||
              geoGoogleReg.timezone ||
              'UTC'
          ).trim(),
          dateFormat: p.dateFormat || p.date_format || packGoogle.dateFormat || geoGoogleReg.dateFormat,
          countryPackCode: packGoogle.code,
          accountingStandard:
            String(p.accountingStandard || p.accounting_standard || packGoogle.accountingStandard || '').trim() ||
            undefined,
          indirectTaxLabel:
            String(p.indirectTaxLabel || p.indirect_tax_label || packGoogle.indirectTaxName || '').trim() || undefined,
          taxAuthorityName:
            String(p.taxAuthorityName || p.tax_authority_name || packGoogle.taxAuthorityName || '').trim() || undefined,
          fiscalYearStartMonth: Number(
            p.fiscalYearStartMonth || p.fiscal_year_start_month || packGoogle.fiscalYearStartMonth || 1
          ),
          subscription,
          payments,
          subscriptionHistory: historyList,
          owner: {
            id: ownerId,
            name: fullName,
            email,
            phone: phoneE164Google,
            phoneE164: phoneE164Google,
            phoneVerified: false,
            planTier: planTierCompat,
            twoFactorEnabled: Boolean(p.twoFactorEnabled),
            authProvider: 'google',
            googleSub,
            googleEmail: email,
            hasUsablePassword: false,
            preferredLanguage: normaliserLangueServeur(p.language || packGoogle.defaultLanguage || geoGoogleReg.language),
          },
        });
        (jeuDonnees as any).createdAt = nowIso;
        if (Array.isArray(jeuDonnees.users)) {
          jeuDonnees.users = jeuDonnees.users.map((u: any) => ({
            ...u,
            createdAt: nowIso,
          }));
        }
        ws.activeCompanyId = compId;
        ws.companies[compId] = jeuDonnees;
        if (Array.isArray(ws.unattachedUsers)) {
          ws.unattachedUsers = ws.unattachedUsers.filter((uu: any) => uu.id !== ownerId);
        }
        sauvegarderEspaceServeur(ws);

        const session = creerSession(req, res, {
          userId: ownerId,
          userEmail: email,
          userName: fullName,
          userRole: 'Propriétaire',
          companyId: compId,
        });
        const nextRouteReg = resoudreRouteRedirectionServeur(ws, session, jeuDonnees, 1);
        const corpsReponse = {
          ok: true,
          status: 'authenticated',
          mode: 'created',
          nextRoute: nextRouteReg,
          sessionToken: session.id,
          currentUserId: ownerId,
          currentUserName: fullName,
          currentUserEmail: email,
          currentUserRole: 'Propriétaire',
          attachedCompaniesCount: 1,
          subscription,
          pendingPayment,
          gatewayResponse,
          quote: devis,
          workspace: assainirEspacePourReponse(ws, session),
        };
        if (idempotencyKey) {
          enregistrerIdempotency(`google_reg:${idempotencyKey}`, 201, corpsReponse);
        }
        res.status(201).json(corpsReponse);
        return;
      }

      // PARCOURS 3 : REJOINDRE SUR INVITATION
      const cleInv = String(p.invitationCode || '').trim() || email;
      const rechercheGoogleInv = trouverInvitationDansEspace(ws, cleInv, email);
      if (!rechercheGoogleInv.ok) {
        if (rechercheGoogleInv.reason === 'EMAIL_MISMATCH') {
          const fallbackMatch = trouverInvitationDansEspace(ws, cleInv);
          res.status(400).json({
            ok: false,
            code: 'google_email_mismatch',
            invitedEmail: fallbackMatch.ok ? fallbackMatch.inv.email : '',
            googleEmail: email,
            error: rechercheGoogleInv.error,
          });
          return;
        }
        res.status(400).json({
          ok: false,
          error: rechercheGoogleInv.error,
          ...(!IS_PRODUCTION ? { debugReason: rechercheGoogleInv.reason } : {}),
        });
        return;
      }
      const { comp: compInv, inv: invCible } = rechercheGoogleInv;

      const maintenant = new Date().toISOString();
      let userIdFinal = '';
      let userNameFinal = fullName;
      const existantSurDossier = (compInv.users || []).find(
        (u: any) =>
          (u.googleSub && String(u.googleSub) === googleSub) ||
          String(u.email || '').trim().toLowerCase() === email ||
          String(u.googleEmail || '').trim().toLowerCase() === email
      );

      if (existantSurDossier) {
        if (!existantSurDossier.isActive) {
          res.status(403).json({
            ok: false,
            error: 'Ce compte utilisateur est actuellement désactivé.',
          });
          return;
        }
        userIdFinal = existantSurDossier.id;
        userNameFinal = existantSurDossier.name;
        compInv.users = compInv.users.map((u: any) =>
          u.id === existantSurDossier.id
            ? {
                ...u,
                lastLoginAt: maintenant,
                authProvider: 'google',
                googleSub,
                googleEmail: email,
              }
            : u
        );
      } else {
        const existantGlobalGoogle = rechercherUtilisateursDansEspace(
          ws,
          (u) =>
            (u.googleSub && String(u.googleSub) === googleSub) ||
            String(u.email || '').trim().toLowerCase() === email ||
            String(u.googleEmail || '').trim().toLowerCase() === email
        )[0];

        let phoneE164Invite: string | undefined = existantGlobalGoogle?.user.phoneE164;
        if (!existantGlobalGoogle && p.phone && String(p.phone).trim() !== '') {
          const geoGInv = resoudreContexteGeoRequete(req, seed);
          const normTel = seed.normaliserTelephoneE164(
            String(p.phone),
            String(
              p.countryCode ||
                p.country_code ||
                compInv?.settings?.countryCode ||
                geoGInv.countryCode ||
                ''
            )
              .trim()
              .toUpperCase() || undefined
          );
          if (!normTel.ok) {
            res.status(400).json({ ok: false, error: normTel.error });
            return;
          }
          const telPris = rechercherUtilisateursDansEspace(
            ws,
            (u) => String(u.phoneE164 || '').trim() === normTel.e164
          );
          if (telPris.length > 0) {
            res.status(400).json({ ok: false, error: 'Ce numéro de téléphone est déjà utilisé.' });
            return;
          }
          phoneE164Invite = normTel.e164;
        }
        userIdFinal = existantGlobalGoogle
          ? existantGlobalGoogle.user.id
          : seed.identifiantSuivantMoteur('usr');
        userNameFinal = existantGlobalGoogle?.user.name || fullName;
        compInv.users.push({
          id: userIdFinal,
          name: userNameFinal,
          email,
          username: existantGlobalGoogle?.user.username,
          phone: existantGlobalGoogle?.user.phone || phoneE164Invite,
          phoneE164: phoneE164Invite,
          phoneVerified: Boolean(existantGlobalGoogle?.user.phoneVerified),
          role: invCible.role,
          ...(Array.isArray(invCible.customPermissions)
            ? { customPermissions: invCible.customPermissions }
            : {}),
          twoFactorEnabled: existantGlobalGoogle
            ? Boolean(existantGlobalGoogle.user.twoFactorEnabled)
            : Boolean(p.twoFactorEnabled),
          lastLoginAt: maintenant,
          isActive: true,
          planTier: 'invitation',
          authProvider: 'google',
          googleSub,
          googleEmail: email,
          avatarDataUrl: existantGlobalGoogle?.user.avatarDataUrl,
          hasUsablePassword: Boolean(existantGlobalGoogle?.user.hasUsablePassword),
          passwordHash: existantGlobalGoogle?.user.passwordHash,
          ...(existantGlobalGoogle?.user.isSuperuser ? { isSuperuser: true } : {}),
          ...(existantGlobalGoogle?.user.isStaff ? { isStaff: true } : {}),
        });
      }

      compInv.invitations = (compInv.invitations || []).map((i: any) =>
        i.id === invCible.id ? { ...i, status: 'acceptée', acceptedAt: maintenant } : i
      );
      compInv.auditLogs = seed.ajouterJournalAuditScelle(compInv.auditLogs, {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: maintenant,
        userId: userIdFinal,
        userName: userNameFinal,
        userRole: invCible.role,
        action: 'création',
        entityType: 'Accès Google sur invitation',
        entityId: userIdFinal,
        entityLabel: userNameFinal,
        afterSummary: `Invitation ${invCible.code} acceptée via Google (${email})`,
      });
      ws.activeCompanyId = compInv.settings.id;
      if (Array.isArray(ws.unattachedUsers)) {
        ws.unattachedUsers = ws.unattachedUsers.filter((uu: any) => uu.id !== userIdFinal);
      }
      sauvegarderEspaceServeur(ws);

      const utilisateurInvite = (compInv.users || []).find((u: any) => u.id === userIdFinal);
      const isSuperuser = Boolean(utilisateurInvite?.isSuperuser);
      const isStaff = Boolean(utilisateurInvite?.isStaff || isSuperuser);
      const attachedCompaniesCount = compterEntreprisesRattacheesUtilisateur(ws, userIdFinal);

      const session = creerSession(req, res, {
        userId: userIdFinal,
        userEmail: email,
        userName: userNameFinal,
        userRole: invCible.role,
        companyId: compInv.settings.id,
        isSuperuser,
        isStaff,
      });
      res.status(201).json({
        ok: true,
        status: 'authenticated',
        mode: 'invitation',
        nextRoute: 'tableau-de-bord',
        sessionToken: session.id,
        currentUserId: userIdFinal,
        currentUserName: userNameFinal,
        currentUserEmail: email,
        currentUserRole: invCible.role,
        isSuperuser,
        isStaff,
        attachedCompaniesCount,
        pendingInvitations: collecterInvitationsEnAttenteUtilisateur(ws, email),
        workspace: assainirEspacePourReponse(ws, session),
      });
    });

    app.post('/api/v1/auth/mot-de-passe/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }

      const currentPassword = String(req.body?.currentPassword ?? req.body?.current_password ?? '');
      const newPassword = String(req.body?.newPassword ?? req.body?.new_password ?? '');
      const revokeOtherSessions = Boolean(req.body?.revokeOtherSessions ?? req.body?.revoke_other_sessions);

      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const userTrouve = trouverInfosUtilisateurDansEspace(ws, session.userId);

      if (!userTrouve) {
        res.status(404).json({ ok: false, error: 'Compte utilisateur introuvable.' });
        return;
      }

      const aMotDePasse = userTrouve.hasUsablePassword ?? Boolean(userTrouve.passwordHash);
      if (aMotDePasse && userTrouve.passwordHash) {
        if (!currentPassword || !verifierMotDePasseCompte(userTrouve.email, currentPassword, userTrouve.passwordHash, seed)) {
          res.status(400).json({ ok: false, error: 'Le mot de passe actuel est incorrect.' });
          return;
        }
      }

      const verifMdp = validerRobustesseMotDePasseServeur(newPassword, {
        email: userTrouve.email,
        username: userTrouve.username,
        fullName: userTrouve.name,
      });
      if (!verifMdp.ok) {
        res.status(400).json({ ok: false, error: verifMdp.error });
        return;
      }

      const nouveauHash = hacherMotDePasseScrypt(newPassword);
      const maintenant = new Date().toISOString();
      const { companiesUpdated } = propagerMajMotDePasseUtilisateur(ws, {
        userId: userTrouve.id,
        email: userTrouve.email,
        passwordHash: nouveauHash,
        mustChangePassword: false,
        passwordUpdatedAt: maintenant,
      });

      for (const comp of companiesUpdated) {
        const membreComp = (comp.users || []).find((u: any) => u.id === userTrouve.id) || userTrouve;
        comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: maintenant,
          userId: userTrouve.id,
          userName: userTrouve.name,
          userRole: membreComp.role || session.userRole || 'Propriétaire',
          action: 'modification',
          entityType: 'Sécurité utilisateur',
          entityId: userTrouve.id,
          entityLabel: userTrouve.name,
          afterSummary: aMotDePasse
            ? 'Mot de passe local modifié'
            : 'Mot de passe local initial défini (compte Google)',
        });
      }

      sauvegarderEspaceServeur(ws);
      if (revokeOtherSessions) {
        revoquerSessionsUtilisateur(session.userId, session.id);
      }

      res.json({
        ok: true,
        hasUsablePassword: true,
        mustChangePassword: false,
        passwordUpdatedAt: maintenant,
        workspace: assainirEspacePourReponse(ws, session),
      });
    });

    app.post('/api/v1/auth/mot-de-passe/oublie/', async (req: Request, res: Response) => {
      const ip = extraireIpCliente(req);
      const seed = await obtenirSeedModule();
      const geoReset = resoudreContexteGeoRequete(req, seed);
      const identifiant = String(req.body?.identifier || req.body?.email || '').trim();
      const canalDemande = String(req.body?.channel || 'auto').trim().toLowerCase();
      const channel = (canalDemande === 'sms' ? 'sms' : canalDemande === 'email' ? 'email' : 'auto') as
        | 'auto'
        | 'email'
        | 'sms';
      const countryCode = String(
        req.body?.countryCode || req.body?.country_code || geoReset.countryCode || ''
      )
        .trim()
        .toUpperCase();

      if (!identifiant) {
        res.status(400).json({ ok: false, error: 'Veuillez saisir votre courriel, identifiant ou numéro.' });
        return;
      }

      const limIp = verifierLimiteDebit('pwd_reset_ip', ip, 12);
      if (!limIp.ok) {
        res.status(429).json({
          ok: false,
          error: 'Trop de demandes récentes. Patientez quelques minutes.',
          retryAfterSeconds: limIp.retryAfterSeconds,
        });
        return;
      }

      const ws = await chargerEspaceServeur();
      const utilisateur = rechercherUtilisateurParIdentifiantReinitialisation(ws, identifiant, countryCode, seed);

      if (!utilisateur || utilisateur.isActive === false) {
        enregistrerEvenementLimite('pwd_reset_ip', ip);
        res.json({
          ok: true,
          challengeId: crypto.randomUUID(),
          channel: channel === 'sms' ? 'sms' : 'email',
          expiresInSeconds: PASSWORD_RESET_TTL_SECONDS,
          resendCooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
          message:
            "Si un compte actif correspond à cet identifiant, un code de réinitialisation vient d'être envoyé.",
        });
        return;
      }

      let canalResolu: 'auto' | 'email' | 'sms' = channel;
      if (channel === 'auto') {
        const normTel = seed.normaliserTelephoneE164(identifiant, countryCode || undefined);
        if (!identifiant.includes('@') && normTel.ok && utilisateur.phoneVerified && normTel.e164 === utilisateur.phoneE164) {
          canalResolu = 'sms';
        } else {
          canalResolu = 'email';
        }
      }

      const envoi = await creerEtEnvoyerDefiReinitialisationServeur({
        utilisateur,
        channel: canalResolu,
        requestIp: ip,
        language: resoudreLangueServeur(req, utilisateur),
        countryCode: extrairePaysDepuisE164Serveur(utilisateur.phoneE164 || '', seed) || countryCode,
      });
      if (!envoi.ok) {
        res.status(envoi.status).json({
          ok: false,
          error: envoi.error,
          retryAfterSeconds: envoi.retryAfterSeconds,
        });
        return;
      }

      res.json({
        ok: true,
        challengeId: envoi.challengeId,
        channel: envoi.channel,
        expiresInSeconds: envoi.expiresInSeconds,
        resendCooldownSeconds: envoi.resendCooldownSeconds,
        message:
          "Si un compte actif correspond à cet identifiant, un code de réinitialisation vient d'être envoyé.",
      });
    });

    app.post('/api/v1/auth/mot-de-passe/oublie/renvoyer/', async (req: Request, res: Response) => {
      const ip = extraireIpCliente(req);
      const seed = await obtenirSeedModule();
      const challengeId = String(req.body?.challengeId || req.body?.challenge_id || '').trim();
      if (!challengeId) {
        res.status(400).json({ ok: false, error: 'Identifiant de réinitialisation manquant.' });
        return;
      }

      const defis = chargerDefisOtp();
      const actuel = defis[challengeId];
      if (!actuel || actuel.purpose !== 'password_reset' || actuel.usedAtMs || actuel.invalidatedAtMs) {
        res.status(400).json({
          ok: false,
          error: 'Session de réinitialisation expirée ou déjà utilisée. Recommencez la demande.',
        });
        return;
      }

      const maintenant = Date.now();
      if (maintenant < actuel.resendAvailableAtMs) {
        const retryAfterSeconds = Math.max(1, Math.ceil((actuel.resendAvailableAtMs - maintenant) / 1000));
        res.status(429).json({
          ok: false,
          error: `Veuillez patienter ${retryAfterSeconds} seconde(s) avant de demander un nouveau code.`,
          retryAfterSeconds,
        });
        return;
      }

      const ws = await chargerEspaceServeur();
      const utilisateur = trouverInfosUtilisateurDansEspace(ws, actuel.userId);
      if (!utilisateur || utilisateur.isActive === false) {
        res.status(403).json({ ok: false, error: 'Compte introuvable ou désactivé.' });
        return;
      }

      const envoi = await creerEtEnvoyerDefiReinitialisationServeur({
        utilisateur,
        channel: actuel.channel || 'email',
        requestIp: ip,
        language: resoudreLangueServeur(req, utilisateur),
        countryCode: extrairePaysDepuisE164Serveur(utilisateur.phoneE164 || '', seed),
      });
      if (!envoi.ok) {
        res.status(envoi.status).json({
          ok: false,
          error: envoi.error,
          retryAfterSeconds: envoi.retryAfterSeconds,
        });
        return;
      }

      res.json({
        ok: true,
        challengeId: envoi.challengeId,
        channel: envoi.channel,
        expiresInSeconds: envoi.expiresInSeconds,
        resendCooldownSeconds: envoi.resendCooldownSeconds,
      });
    });

    app.post('/api/v1/auth/mot-de-passe/reinitialiser/', async (req: Request, res: Response) => {
      const ip = extraireIpCliente(req);
      const limIp = verifierLimiteDebit('auth_ip', ip, AUTH_RATE_LIMIT_IP_15M);
      if (!limIp.ok) {
        res.status(429).json({
          ok: false,
          error: 'Trop de tentatives récentes. Patientez quelques minutes.',
          retryAfterSeconds: limIp.retryAfterSeconds,
        });
        return;
      }

      const challengeId = String(req.body?.challengeId || req.body?.challenge_id || '').trim();
      const code = String(req.body?.code || '').trim();
      const newPassword = String(req.body?.newPassword ?? req.body?.new_password ?? '');
      const confirmPassword = String(req.body?.confirmPassword ?? req.body?.confirm_password ?? '');

      if (!challengeId) {
        res.status(400).json({ ok: false, error: 'Identifiant de réinitialisation manquant.' });
        return;
      }
      if (confirmPassword && newPassword !== confirmPassword) {
        res.status(400).json({ ok: false, error: 'Les deux mots de passe ne correspondent pas.' });
        return;
      }

      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const defisPre = chargerDefisOtp();
      const defiPre = defisPre[challengeId];
      if (defiPre && defiPre.purpose === 'password_reset') {
        const userPre = trouverInfosUtilisateurDansEspace(ws, defiPre.userId);
        if (userPre) {
          if (userPre.isActive === false) {
            res.status(403).json({ ok: false, error: 'Ce compte est désactivé.' });
            return;
          }
          const verifMdp = validerRobustesseMotDePasseServeur(newPassword, {
            email: userPre.email,
            username: userPre.username,
            fullName: userPre.name,
          });
          if (!verifMdp.ok) {
            res.status(400).json({ ok: false, error: verifMdp.error });
            return;
          }
        }
      }

      const verif = validerDefiOtpServeur({ challengeId, code, purpose: 'password_reset' });
      if (!verif.ok) {
        enregistrerEvenementLimite('auth_ip', ip);
        res.status(verif.status).json({ ok: false, error: verif.error });
        return;
      }

      const userCible = trouverInfosUtilisateurDansEspace(ws, verif.defi.userId);
      if (!userCible || userCible.isActive === false) {
        res.status(403).json({ ok: false, error: 'Compte introuvable ou désactivé.' });
        return;
      }

      const verifFinal = validerRobustesseMotDePasseServeur(newPassword, {
        email: userCible.email,
        username: userCible.username,
        fullName: userCible.name,
      });
      if (!verifFinal.ok) {
        res.status(400).json({ ok: false, error: verifFinal.error });
        return;
      }

      const nouveauHash = hacherMotDePasseScrypt(newPassword);
      const maintenant = new Date().toISOString();
      const { companiesUpdated } = propagerMajMotDePasseUtilisateur(ws, {
        userId: userCible.id,
        email: userCible.email,
        passwordHash: nouveauHash,
        mustChangePassword: false,
        passwordUpdatedAt: maintenant,
      });

      for (const comp of companiesUpdated) {
        const membreComp = (comp.users || []).find((u: any) => u.id === userCible.id) || userCible;
        comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: maintenant,
          userId: userCible.id,
          userName: userCible.name,
          userRole: membreComp.role || 'Employé',
          action: 'modification',
          entityType: 'Sécurité utilisateur',
          entityId: userCible.id,
          entityLabel: userCible.name,
          afterSummary: `Mot de passe réinitialisé par code (${verif.defi.channel || 'email'})`,
        });
      }

      sauvegarderEspaceServeur(ws);
      revoquerSessionsUtilisateur(userCible.id);

      res.json({
        ok: true,
        message: 'Votre mot de passe a été réinitialisé. Vous pouvez maintenant vous connecter.',
      });
    });

    app.post('/api/v1/auth/membres/creer/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }

      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const compId = String(req.headers['x-company-id'] || session.companyId || ws.activeCompanyId || '').trim();
      const comp = ws.companies?.[compId];
      if (!comp) {
        res.status(404).json({ ok: false, error: 'Entreprise introuvable.' });
        return;
      }
      const membreActeur = (comp.users || []).find((u: any) => u.id === session.userId && u.isActive);
      const roleActeur = membreActeur?.role || (session.isSuperuser ? 'Superutilisateur plateforme' : '');
      if (!session.isSuperuser && !['Propriétaire', 'Administrateur'].includes(roleActeur)) {
        res.status(403).json({
          ok: false,
          error: 'Seuls les propriétaires et administrateurs peuvent créer un membre directement.',
        });
        return;
      }

      const controleLimite = seed.verifierLimiteUtilisateurs(comp, ws.plans);
      if (!controleLimite.allowed) {
        res.status(403).json({
          ok: false,
          error: controleLimite.reason || "Limite d'utilisateurs atteinte pour votre forfait actuel.",
        });
        return;
      }

      const p = req.body || {};
      const fullName = String(p.fullName || p.full_name || p.name || '').trim();
      const email = String(p.email || '').trim().toLowerCase();
      const usernameBrut = String(p.username || '').trim();
      const role = String(p.role || 'Comptable').trim();
      const tempPassword = String(p.temporaryPassword ?? p.temporary_password ?? '');
      const mustChangePassword =
        p.mustChangePassword !== undefined
          ? Boolean(p.mustChangePassword)
          : p.must_change_password !== undefined
            ? Boolean(p.must_change_password)
            : true;

      if (!fullName) {
        res.status(400).json({ ok: false, error: 'Le nom complet est obligatoire.' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ ok: false, error: 'Adresse courriel invalide.' });
        return;
      }

      const existantsEmail = rechercherUtilisateursDansEspace(
        ws,
        (u) => String(u.email || '').trim().toLowerCase() === email
      );
      if (existantsEmail.length > 0) {
        res.status(400).json({
          ok: false,
          error: 'Un compte ClairLivre existe déjà avec ce courriel. Utilisez l’invitation par code.',
        });
        return;
      }

      let usernamePropre: string | undefined;
      if (usernameBrut) {
        const verifUser = seed.validerNomUtilisateur(usernameBrut);
        if (!verifUser.ok) {
          res.status(400).json({ ok: false, error: verifUser.error });
          return;
        }
        const pris = rechercherUtilisateursDansEspace(
          ws,
          (u) => String(u.username || '').trim().toLowerCase() === verifUser.username.toLowerCase()
        );
        if (pris.length > 0) {
          res.status(400).json({ ok: false, error: "Ce nom d'utilisateur est déjà utilisé." });
          return;
        }
        usernamePropre = verifUser.username;
      }

      const verifMdp = validerRobustesseMotDePasseServeur(tempPassword, {
        email,
        username: usernamePropre,
        fullName,
      });
      if (!verifMdp.ok) {
        res.status(400).json({ ok: false, error: verifMdp.error });
        return;
      }

      const maintenant = new Date().toISOString();
      const nouvelId = seed.identifiantSuivantMoteur('usr');
      const nouveauMembre = {
        id: nouvelId,
        name: fullName,
        email,
        ...(usernamePropre ? { username: usernamePropre } : {}),
        role,
        twoFactorEnabled: false,
        createdAt: maintenant,
        lastLoginAt: maintenant,
        isActive: true,
        passwordHash: hacherMotDePasseScrypt(tempPassword),
        hasUsablePassword: true,
        mustChangePassword,
        passwordUpdatedAt: maintenant,
        planTier: 'pro',
        authProvider: 'local',
      };
      comp.users = [...(comp.users || []), nouveauMembre];
      comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: maintenant,
        userId: session.userId,
        userName: session.userName,
        userRole: roleActeur || 'Propriétaire',
        action: 'création',
        entityType: 'Utilisateur',
        entityId: nouvelId,
        entityLabel: fullName,
        afterSummary: `Création directe (${role}) avec mot de passe initial${mustChangePassword ? ' (renouvellement requis)' : ''}`,
      });
      sauvegarderEspaceServeur(ws);

      res.status(201).json({
        ok: true,
        membre: {
          id: nouveauMembre.id,
          name: nouveauMembre.name,
          email: nouveauMembre.email,
          username: nouveauMembre.username,
          role: nouveauMembre.role,
          mustChangePassword,
          passwordUpdatedAt: maintenant,
        },
        mustChangePassword,
        workspace: assainirEspacePourReponse(ws, session),
      });
    });

    app.post('/api/v1/auth/membres/:id/reinitialiser-mot-de-passe/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }

      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const compId = String(req.headers['x-company-id'] || session.companyId || ws.activeCompanyId || '').trim();
      const comp = ws.companies?.[compId];
      if (!comp) {
        res.status(404).json({ ok: false, error: 'Entreprise introuvable.' });
        return;
      }
      const membreActeur = (comp.users || []).find((u: any) => u.id === session.userId && u.isActive);
      const roleActeur = membreActeur?.role || (session.isSuperuser ? 'Superutilisateur plateforme' : '');
      if (!session.isSuperuser && !['Propriétaire', 'Administrateur'].includes(roleActeur)) {
        res.status(403).json({
          ok: false,
          error: 'Seuls les propriétaires et administrateurs peuvent gérer les mots de passe de l’équipe.',
        });
        return;
      }

      const membreId = String(req.params.id || '').trim();
      if (!membreId || membreId.length > 128 || !/^[A-Za-z0-9._-]+$/.test(membreId)) {
        res.status(400).json({ ok: false, error: 'Identifiant de membre invalide.' });
        return;
      }
      const cible = (comp.users || []).find((u: any) => String(u.id || '').trim() === membreId);
      if (!cible) {
        res.status(404).json({ ok: false, error: 'Membre introuvable dans cette entreprise.' });
        return;
      }
      if (cible.isSuperuser && !session.isSuperuser) {
        res.status(403).json({
          ok: false,
          error: 'Seul un superutilisateur plateforme peut modifier les identifiants d’un superutilisateur.',
        });
        return;
      }
      if (cible.role === 'Propriétaire' && roleActeur !== 'Propriétaire' && !session.isSuperuser) {
        res.status(403).json({
          ok: false,
          error: 'Seul le propriétaire du dossier peut réinitialiser le mot de passe du propriétaire.',
        });
        return;
      }

      const p = req.body || {};
      const mode = p.mode === 'send_reset' ? 'send_reset' : 'temp_password';
      const maintenant = new Date().toISOString();

      if (mode === 'send_reset') {
        const canalDemande = String(p.channel || 'auto').trim().toLowerCase();
        const channel = (canalDemande === 'sms' ? 'sms' : canalDemande === 'email' ? 'email' : 'auto') as
          | 'auto'
          | 'email'
          | 'sms';
        const envoi = await creerEtEnvoyerDefiReinitialisationServeur({
          utilisateur: cible,
          channel,
          requestIp: extraireIpCliente(req),
          language: resoudreLangueServeur(req, cible, comp),
          countryCode: extrairePaysDepuisE164Serveur(cible.phoneE164 || '', seed),
        });
        if (!envoi.ok) {
          res.status(envoi.status).json({
            ok: false,
            error: envoi.error,
            retryAfterSeconds: envoi.retryAfterSeconds,
          });
          return;
        }
        comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: maintenant,
          userId: session.userId,
          userName: session.userName,
          userRole: roleActeur || 'Propriétaire',
          action: 'modification',
          entityType: 'Sécurité utilisateur',
          entityId: cible.id,
          entityLabel: cible.name,
          afterSummary: `Code de réinitialisation envoyé par administrateur (${envoi.channel})`,
        });
        sauvegarderEspaceServeur(ws);
        res.json({
          ok: true,
          mode: 'send_reset',
          channel: envoi.channel,
          message: `Un code de réinitialisation a été envoyé à ${cible.name}.`,
        });
        return;
      }

      const tempPassword = String(p.temporaryPassword ?? p.temporary_password ?? '');
      const mustChangePassword =
        p.mustChangePassword !== undefined
          ? Boolean(p.mustChangePassword)
          : p.must_change_password !== undefined
            ? Boolean(p.must_change_password)
            : true;
      const revokeSessions =
        p.revokeSessions !== undefined
          ? Boolean(p.revokeSessions)
          : p.revoke_sessions !== undefined
            ? Boolean(p.revoke_sessions)
            : true;

      const verifMdp = validerRobustesseMotDePasseServeur(tempPassword, {
        email: cible.email,
        username: cible.username,
        fullName: cible.name,
      });
      if (!verifMdp.ok) {
        res.status(400).json({ ok: false, error: verifMdp.error });
        return;
      }

      const nouveauHash = hacherMotDePasseScrypt(tempPassword);
      const { companiesUpdated } = propagerMajMotDePasseUtilisateur(ws, {
        userId: cible.id,
        email: cible.email,
        passwordHash: nouveauHash,
        mustChangePassword,
        passwordUpdatedAt: maintenant,
      });

      for (const compMaj of companiesUpdated) {
        compMaj.auditLogs = seed.ajouterJournalAuditScelle(compMaj.auditLogs, {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: maintenant,
          userId: session.userId,
          userName: session.userName,
          userRole: roleActeur || 'Propriétaire',
          action: 'modification',
          entityType: 'Sécurité utilisateur',
          entityId: cible.id,
          entityLabel: cible.name,
          afterSummary: `Mot de passe temporaire défini par administrateur${mustChangePassword ? ' (renouvellement imposé)' : ''}`,
        });
      }

      sauvegarderEspaceServeur(ws);
      if (revokeSessions) {
        revoquerSessionsUtilisateur(cible.id, cible.id === session.userId ? session.id : undefined);
      }

      res.json({
        ok: true,
        mode: 'temp_password',
        resolvedUserId: cible.id,
        mustChangePassword,
        passwordUpdatedAt: maintenant,
        workspace: assainirEspacePourReponse(ws, session),
        message: `Mot de passe temporaire enregistré pour ${cible.name}.`,
      });
    });

    app.post('/api/v1/auth/deconnexion/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (session && session.companyId) {
        try {
          const ws = await chargerEspaceServeur();
          const seed = await obtenirSeedModule();
          const comp = ws.companies[session.companyId];
          if (comp) {
            comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs, {
              id: seed.identifiantSuivantMoteur('aud'),
              timestamp: new Date().toISOString(),
              userId: session.userId,
              userName: session.userName,
              userRole: session.userRole,
              action: 'connexion',
              entityType: 'Session utilisateur',
              entityId: session.userId,
              entityLabel: session.userName,
              afterSummary: 'Déconnexion API confirmée',
            });
            sauvegarderEspaceServeur(ws);
          }
        } catch {
          // Ignore audit error on logout
        }
      }
      supprimerSession(req, res);
      res.json({ ok: true });
    });

    // =========================================================================
    // MODULE FORFAITS, ABONNEMENTS, FRÉQUENCES & PAIEMENTS
    // =========================================================================

    app.get('/api/v1/abonnements/plans/', async (req: Request, res: Response) => {
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const catalogue = seed.obtenirCataloguePlans(ws.plans);
      const inclureInactifs = req.query.all === '1' && Boolean(extraireSession(req));
      const plans = inclureInactifs ? catalogue : catalogue.filter((p: any) => p.isActive);
      res.json({ ok: true, plans });
    });

    app.patch('/api/v1/abonnements/plans/:code/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      if (!session.isSuperuser) {
        res.status(403).json({
          ok: false,
          error: 'Seul un administrateur de la plateforme peut modifier les tarifs commerciaux.',
          detail: 'Seul un administrateur de la plateforme peut modifier les tarifs commerciaux.',
        });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();

      const codeCible = String(req.params.code || '').trim().toLowerCase();
      ws.plans = seed.obtenirCataloguePlans(ws.plans);
      const idx = ws.plans.findIndex((p: any) => String(p.code).toLowerCase() === codeCible);
      if (idx === -1) {
        res.status(404).json({ ok: false, error: 'Forfait introuvable.' });
        return;
      }

      const p = req.body || {};
      const actuel = ws.plans[idx];
      const monthlyPriceCents =
        p.monthlyPriceCents !== undefined ? Math.max(0, Math.round(Number(p.monthlyPriceCents) || 0)) : actuel.monthlyPriceCents;
      const annualPriceCents =
        p.annualPriceCents !== undefined ? Math.max(0, Math.round(Number(p.annualPriceCents) || 0)) : actuel.annualPriceCents;
      const trialDurationDays =
        p.trialDurationDays !== undefined ? Math.max(0, Math.round(Number(p.trialDurationDays) || 0)) : actuel.trialDurationDays;

      const majPlan = {
        ...actuel,
        ...(p.name !== undefined ? { name: String(p.name).trim() || actuel.name } : {}),
        ...(p.description !== undefined ? { description: String(p.description).trim() } : {}),
        ...(p.tagline !== undefined ? { tagline: String(p.tagline).trim() } : {}),
        ...(p.currency !== undefined && seed.estDeviseValideIso(String(p.currency))
          ? { currency: seed.normaliserCodeDevise(String(p.currency)) }
          : {}),
        monthlyPriceCents,
        annualPriceCents,
        ...(p.allowsMonthly !== undefined ? { allowsMonthly: Boolean(p.allowsMonthly) } : {}),
        ...(p.allowsAnnual !== undefined ? { allowsAnnual: Boolean(p.allowsAnnual) } : {}),
        ...(p.trialEligible !== undefined ? { trialEligible: Boolean(p.trialEligible) } : {}),
        trialDurationDays,
        ...(p.isActive !== undefined ? { isActive: Boolean(p.isActive) } : {}),
        ...(Array.isArray(p.features) ? { features: p.features.map((f: any) => String(f)) } : {}),
        ...(p.limits && typeof p.limits === 'object' ? { limits: { ...(actuel.limits || {}), ...p.limits } } : {}),
        updatedAt: new Date().toISOString(),
      };
      // Remarque : la modification d'un tarif n'altère jamais rétroactivement les abonnements déjà enregistrés
      ws.plans[idx] = majPlan;
      enregistrerAuditPlateformeExpress(ws, req, session, {
        action: 'forfait_modifie',
        targetType: 'PlanAbonnement',
        targetId: majPlan.code,
        targetLabel: majPlan.name,
        reason: String(p.reason || 'Mise à jour tarification / limites'),
      });
      sauvegarderEspaceServeur(ws);
      res.json({ ok: true, plan: majPlan, plans: ws.plans, workspace: assainirEspacePourReponse(ws, session) });
    });

    app.post('/api/v1/abonnements/devis/', async (req: Request, res: Response) => {
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const p = req.body || {};
      const choix = seed.resoudreChoixDepuisLegacy({
        planCode: p.planCode || p.plan_code,
        planTier: p.planTier || p.plan_tier,
        modality: p.modality,
        billingCycle: p.billingCycle || p.billing_cycle,
      });
      const plan = seed.trouverPlanParCode(ws.plans, choix.planCode);
      if (!plan) {
        res.status(404).json({ ok: false, error: 'Forfait introuvable.' });
        return;
      }
      const devisRes = seed.calculerDevisSouscription({
        plan,
        modality: choix.modality,
        billingCycle: choix.billingCycle,
      });
      if (!devisRes.ok) {
        res.status(400).json({ ok: false, error: devisRes.error });
        return;
      }
      const errFalsif = verifierMontantNonFalsifieClient(p, devisRes.devis.immediateAmountCents);
      if (errFalsif) {
        res.status(400).json({ ok: false, error: errFalsif });
        return;
      }
      const sessionDevis = extraireSession(req);
      let trialEligibilityDevis = null as ReturnType<typeof verifierEligibiliteEssaiServeur> | null;
      if (sessionDevis) {
        const compIdDevis = String(p.companyId || req.headers['x-company-id'] || ws.activeCompanyId || '');
        const infoDevis = trouverEntrepriseEtMembrePourSession(ws, sessionDevis, compIdDevis);
        trialEligibilityDevis = verifierEligibiliteEssaiServeur(ws, seed, {
          comp: infoDevis?.comp,
          plan,
          userId: sessionDevis.userId,
          email: sessionDevis.userEmail,
        });
      }
      res.json({
        ok: true,
        quote: devisRes.devis,
        ...(trialEligibilityDevis ? { trialEligibility: trialEligibilityDevis } : {}),
      });
    });

    app.get('/api/v1/abonnements/mon-espace/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const compId = String(req.headers['x-company-id'] || req.query.entreprise || ws.activeCompanyId || '');
      const info = trouverEntrepriseEtMembrePourSession(ws, session, compId);
      if (!info) {
        res.status(403).json({ ok: false, error: "Accès refusé à l'abonnement de cette entreprise." });
        return;
      }
      const { comp, member } = info;
      const plans = seed.obtenirCataloguePlans(ws.plans);
      if (comp.subscription) {
        const evSub = seed.evaluerExpirationAbonnement({ subscription: comp.subscription });
        if (evSub.changed) {
          comp.subscription = evSub.subscription;
          if (evSub.historyEntry) {
            comp.subscriptionHistory = [evSub.historyEntry, ...(comp.subscriptionHistory || [])];
          }
          await sauvegarderEspaceServeur(ws);
        }
        void traiterEmailsEcheanceEspace(ws, seed);
      }
      const sub = comp.subscription;
      const planActuel = seed.trouverPlanParCode(plans, sub?.planCode);
      const trialAlert = seed.obtenirAlertePreExpiration(sub);
      const userLimit = seed.verifierLimiteUtilisateurs(comp, plans);
      const passerelle = seed.obtenirPasserellePaiementServeur();
      const trialEligibility = verifierEligibiliteEssaiServeur(ws, seed, {
        comp,
        plan: seed.trouverPlanParCode(plans, 'gratuit_limite') || planActuel,
        userId: member.id || session.userId,
        email: member.email || session.userEmail,
      });

      const supportedCurrencies = (process.env.ONLINE_PAYMENT_SUPPORTED_CURRENCIES || 'USD')
        .split(',')
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);

      res.json({
        ok: true,
        canManage: member.role === 'Propriétaire',
        canManagePricing: Boolean(session.isSuperuser),
        subscription: sub,
        plan: planActuel,
        plans: plans.filter((p: any) => p.isActive),
        trialAlert,
        trialEligibility,
        userLimit,
        payments: comp.payments || [],
        history: comp.subscriptionHistory || [],
        gateway: {
          code: passerelle.code,
          configured: passerelle.estConfiguree,
          devSimulationAllowed: !IS_PRODUCTION && process.env.ALLOW_DEV_PAYMENT_SIMULATION !== 'false',
        },
        ...(member.role === 'Propriétaire' || session.isSuperuser
          ? {
              onlineGateways: {
                supportedCurrencies: supportedCurrencies.length ? supportedCurrencies : ['USD'],
                stripe: {
                  enabled: false,
                  publishableKey: '',
                  wallets: ['visa', 'mastercard', 'amex', 'apple_pay', 'google_pay'],
                },
                paypal: {
                  enabled: false,
                  clientId: '',
                  env: process.env.PAYPAL_ENV === 'live' ? 'live' : 'sandbox',
                },
              },
            }
          : {}),
      });
    });

    // =========================================================================
    // GESTION DES CODES-BARRES PRODUITS (PARITÉ COMPLÈTE DJANGO/DRF)
    // =========================================================================
    const verrousCodeBarreEntreprise = new Map<string, Promise<unknown>>();
    const executerAvecVerrouCodeBarre = async <T,>(companyId: string, fn: () => Promise<T>): Promise<T> => {
      const precedent = verrousCodeBarreEntreprise.get(companyId) || Promise.resolve();
      const suivant = precedent.then(fn, fn);
      verrousCodeBarreEntreprise.set(companyId, suivant.catch(() => undefined));
      return suivant;
    };

    const ROLES_GESTION_PRODUITS_CB = new Set([
      'Propriétaire',
      'Administrateur',
      'Comptable',
      'Gestionnaire de ventes',
    ]);
    const calculerCleEan13Srv = (base12: string): string => {
      let s = 0;
      for (let i = 0; i < 12; i += 1) s += Number(base12[i]) * (i % 2 === 0 ? 1 : 3);
      return String((10 - (s % 10)) % 10);
    };
    const calculerCleUpcaSrv = (base11: string): string => {
      let s = 0;
      for (let i = 0; i < 11; i += 1) s += Number(base11[i]) * (i % 2 === 0 ? 3 : 1);
      return String((10 - (s % 10)) % 10);
    };
    const estIsbn10ValideSrv = (code: string): boolean => {
      const c = code.toUpperCase();
      if (!/^\d{9}[\dX]$/.test(c)) return false;
      let s = 0;
      for (let i = 0; i < 9; i += 1) s += Number(c[i]) * (10 - i);
      s += c[9] === 'X' ? 10 : Number(c[9]);
      return s % 11 === 0;
    };
    const normaliserCbSrv = (val: unknown): { ok: true; code: string } | { ok: false; erreur: string } => {
      if (val === null || val === undefined) return { ok: true, code: '' };
      if (typeof val === 'number' || typeof val === 'boolean') {
        return {
          ok: false,
          erreur: 'Le code-barres doit être fourni sous forme de texte pour préserver les zéros initiaux.',
        };
      }
      const txt = String(val).trim();
      if (/^\d+[.,]\d+[eE][+-]?\d+$/.test(txt)) {
        return { ok: false, erreur: `Le code « ${txt} » est en notation scientifique. Formatez la colonne en Texte.` };
      }
      if (/^\d+\.0+$/.test(txt)) {
        return { ok: false, erreur: `Le code « ${txt} » contient un suffixe .0 issu d'un tableur.` };
      }
      const clean = txt.replace(/[\s\u00A0\u202F\u2009\u2007\-–—\u0000-\u001F\u007F]+/g, '');
      return { ok: true, code: /^\d+$/.test(clean) ? clean : clean.toUpperCase() };
    };
    const validerCbSrv = (
      val: unknown,
      typeDemande?: string | null
    ): { ok: true; code: string; type: string; convertiDepuisIsbn10: boolean } | { ok: false; erreur: string } => {
      const norm = normaliserCbSrv(val);
      if (!norm.ok) return norm;
      const code = norm.code;
      if (!code) return { ok: false, erreur: 'Le code-barres ne peut pas être vide.' };
      if (code.length > 64) return { ok: false, erreur: 'Le code-barres dépasse 64 caractères.' };
      const t = String(typeDemande || '').trim().toUpperCase();
      if (t === 'INTERNE' || t === 'CODE128') {
        if (!/^[\x21-\x7E]+$/.test(code)) {
          return { ok: false, erreur: 'Utilisez uniquement des caractères ASCII imprimables sans accents.' };
        }
        return { ok: true, code: code.toUpperCase(), type: t, convertiDepuisIsbn10: false };
      }
      if (t === 'ISBN13' || (!t && /^\d{9}[\dX]$/.test(code) && estIsbn10ValideSrv(code))) {
        if (/^\d{9}[\dX]$/.test(code)) {
          if (!estIsbn10ValideSrv(code)) {
            return { ok: false, erreur: `Clé de contrôle ISBN-10 invalide pour « ${code} ».` };
          }
          const base12 = `978${code.slice(0, 9)}`;
          return { ok: true, code: `${base12}${calculerCleEan13Srv(base12)}`, type: 'ISBN13', convertiDepuisIsbn10: true };
        }
        if (!/^(978|979)\d{10}$/.test(code)) {
          return { ok: false, erreur: 'Un ISBN-13 doit contenir 13 chiffres commençant par 978 ou 979.' };
        }
        const att = calculerCleEan13Srv(code.slice(0, 12));
        if (code[12] !== att) {
          return { ok: false, erreur: `Clé de contrôle ISBN-13 invalide pour « ${code} » (attendue : ${att}, reçue : ${code[12]}).` };
        }
        return { ok: true, code, type: 'ISBN13', convertiDepuisIsbn10: false };
      }
      if (t === 'EAN13' || (!t && /^\d{13}$/.test(code))) {
        if (!/^\d{13}$/.test(code)) return { ok: false, erreur: 'Un code EAN-13 doit contenir exactement 13 chiffres.' };
        const att = calculerCleEan13Srv(code.slice(0, 12));
        const estIsbn = code.startsWith('978') || code.startsWith('979');
        if (code[12] !== att) {
          return {
            ok: false,
            erreur: `Clé de contrôle ${estIsbn ? 'ISBN-13' : 'EAN-13'} invalide pour « ${code} » (attendue : ${att}, reçue : ${code[12]}). Sélectionnez INTERNE ou CODE128 pour un code libre.`,
          };
        }
        return { ok: true, code, type: estIsbn ? 'ISBN13' : 'EAN13', convertiDepuisIsbn10: false };
      }
      if (t === 'UPC_A' || (!t && /^\d{12}$/.test(code))) {
        if (!/^\d{12}$/.test(code)) return { ok: false, erreur: 'Un code UPC-A doit contenir exactement 12 chiffres.' };
        const att = calculerCleUpcaSrv(code.slice(0, 11));
        if (code[11] !== att) {
          return {
            ok: false,
            erreur: `Clé de contrôle UPC-A invalide pour « ${code} » (attendue : ${att}, reçue : ${code[11]}). Sélectionnez INTERNE ou CODE128 pour un code libre.`,
          };
        }
        return { ok: true, code, type: 'UPC_A', convertiDepuisIsbn10: false };
      }
      if (!t && /^\d{9}X$/.test(code)) {
        return { ok: false, erreur: `Clé de contrôle ISBN-10 invalide pour « ${code} ».` };
      }
      if (code.length < 3) return { ok: false, erreur: 'Le code-barres doit contenir au moins 3 caractères.' };
      if (!/^[\x21-\x7E]+$/.test(code)) {
        return { ok: false, erreur: 'Le code-barres contient des caractères non pris en charge.' };
      }
      return { ok: true, code: code.toUpperCase(), type: 'CODE128', convertiDepuisIsbn10: false };
    };
    const variantesCbSrv = (val: unknown): string[] => {
      const n = normaliserCbSrv(val);
      if (!n.ok || !n.code) return [];
      const c = n.code;
      const out = [c];
      if (/^\d{12}$/.test(c)) out.push(`0${c}`);
      else if (/^0\d{12}$/.test(c)) out.push(c.slice(1));
      if (/^\d{9}[\dX]$/.test(c) && estIsbn10ValideSrv(c)) {
        const b12 = `978${c.slice(0, 9)}`;
        out.unshift(`${b12}${calculerCleEan13Srv(b12)}`);
      }
      return Array.from(new Set(out));
    };
    const collecterCodesProduitSrv = (p: any): string[] => {
      const s = new Set<string>();
      if (p?.barcode) {
        const n = normaliserCbSrv(p.barcode);
        if (n.ok && n.code) s.add(n.code);
      }
      if (Array.isArray(p?.barcodes)) {
        for (const item of p.barcodes) {
          const n = normaliserCbSrv(item?.code);
          if (n.ok && n.code) s.add(n.code);
        }
      }
      if (Array.isArray(p?.variants)) {
        for (const v of p.variants) {
          const n = normaliserCbSrv(v?.barcode);
          if (n.ok && n.code) s.add(n.code);
        }
      }
      return Array.from(s);
    };
    const trouverProduitEtVarianteParCbSrv = (
      comp: any,
      rawCode: string,
      exclureId?: string
    ): { product: any; matchedVariant: any | null } | null => {
      const vars = new Set(variantesCbSrv(rawCode));
      if (vars.size === 0) return null;
      // Priorité aux variantes actives dont le code-barres correspond
      for (const p of comp.products || []) {
        if (exclureId && String(p.id) === exclureId) continue;
        if (Array.isArray(p?.variants)) {
          for (const v of p.variants) {
            if (!v || v.isActive === false || !v.barcode) continue;
            const n = normaliserCbSrv(v.barcode);
            if (n.ok && n.code && variantesCbSrv(n.code).some((x) => vars.has(x))) {
              return { product: p, matchedVariant: v };
            }
          }
        }
      }
      for (const p of comp.products || []) {
        if (exclureId && String(p.id) === exclureId) continue;
        const codes = collecterCodesProduitSrv(p);
        for (const cp of codes) {
          if (variantesCbSrv(cp).some((v) => vars.has(v))) {
            return { product: p, matchedVariant: null };
          }
        }
      }
      return null;
    };
    const trouverProduitParCbSrv = (comp: any, rawCode: string, exclureId?: string): any | null => {
      const res = trouverProduitEtVarianteParCbSrv(comp, rawCode, exclureId);
      return res ? res.product : null;
    };
    const construireCodeInterneFormatSrv = (
      seq: number,
      typeDemande?: string | null
    ): { code: string; type: 'EAN13' | 'UPC_A' | 'CODE128' | 'INTERNE' } => {
      const fmt = String(typeDemande || '').trim().toUpperCase();
      if (!fmt || fmt === 'EAN13') {
        const base12 = `20${String(seq).padStart(10, '0')}`;
        return { code: `${base12}${calculerCleEan13Srv(base12)}`, type: 'EAN13' };
      }
      if (fmt === 'UPC_A') {
        const base11 = `4${String(seq).padStart(10, '0')}`;
        return { code: `${base11}${calculerCleUpcaSrv(base11)}`, type: 'UPC_A' };
      }
      if (fmt === 'CODE128') {
        return { code: `CL${String(seq).padStart(6, '0')}`, type: 'CODE128' };
      }
      if (fmt === 'INTERNE') {
        return { code: `INT${String(seq).padStart(6, '0')}`, type: 'INTERNE' };
      }
      throw new Error(`Format non pris en charge pour la génération : ${fmt}`);
    };
    const allouerProchainCodeBarreInterneSrv = (
      comp: any,
      typeDemande?: string | null
    ): { code: string; type: 'EAN13' | 'UPC_A' | 'CODE128' | 'INTERNE'; sequence: number } => {
      let maxSeq = Number(comp.barcodeSequence || 0);
      if (!Number.isFinite(maxSeq) || maxSeq < 0) maxSeq = 0;
      const existants = new Set<string>();
      for (const p of comp.products || []) {
        for (const c of collecterCodesProduitSrv(p)) {
          for (const v of variantesCbSrv(c)) {
            existants.add(v);
          }
          if (/^20\d{11}$/.test(c)) {
            const n = Number.parseInt(c.slice(2, 12), 10);
            if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
          }
        }
      }
      let seq = maxSeq + 1;
      let gen = construireCodeInterneFormatSrv(seq, typeDemande);
      while (variantesCbSrv(gen.code).some((v) => existants.has(v))) {
        seq += 1;
        gen = construireCodeInterneFormatSrv(seq, typeDemande);
      }
      comp.barcodeSequence = seq;
      return { code: gen.code, type: gen.type, sequence: seq };
    };
    const allouerProchainEan13InterneSrv = (comp: any): { code: string; sequence: number } => {
      const { code, sequence } = allouerProchainCodeBarreInterneSrv(comp, 'EAN13');
      return { code, sequence };
    };
    const verifierAccesCodeBarreSrv = async (
      req: Request,
      res: Response,
      exigerEcriture: boolean
    ): Promise<{ ws: any; comp: any; member: any; session: any; compId: string } | null> => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, detail: 'Authentification requise.' });
        return null;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const compId = String(
        req.headers['x-company-id'] || req.query.entreprise || session.companyId || ws.activeCompanyId || ''
      );
      const info = trouverEntrepriseEtMembrePourSession(ws, session, compId);
      if (!info) {
        res.status(403).json({ ok: false, detail: 'Accès refusé à cette entreprise.' });
        return null;
      }
      const { comp, member } = info;
      if (comp.subscription) {
        const ev = seed.evaluerExpirationAbonnement({ subscription: comp.subscription });
        if (ev.changed) {
          comp.subscription = ev.subscription;
          if (ev.historyEntry) comp.subscriptionHistory = [ev.historyEntry, ...(comp.subscriptionHistory || [])];
          await sauvegarderEspaceServeur(ws);
        }
        if (seed.estAbonnementVerrouille(comp.subscription)) {
          res.status(402).json(
            construireErreur402Abonnement(
              comp.subscription,
              comp.subscription.status === 'en_attente_paiement'
                ? 'Finalisez le paiement de votre abonnement pour accéder aux produits et codes-barres.'
                : 'Votre abonnement est arrivé à échéance. Renouvelez votre forfait pour accéder à votre catalogue.'
            )
          );
          return null;
        }
      }
      if (exigerEcriture && !session.isSuperuser && !ROLES_GESTION_PRODUITS_CB.has(String(member.role || ''))) {
        res.status(403).json({
          ok: false,
          detail: 'Accès refusé : votre rôle ne permet pas de modifier les produits ni de générer des codes-barres.',
        });
        return null;
      }
      return { ws, comp, member, session, compId: comp.settings?.id || compId };
    };

    app.post('/api/v1/ventes/produits/generer-code-barre/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesCodeBarreSrv(req, res, true);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const produitId = String(body.produit_id || body.product_id || '').trim();
      const typeDemande = String(body.type || body.format || '').trim().toUpperCase();
      if (typeDemande === 'ISBN13') {
        res.status(400).json({
          ok: false,
          detail: "Un code ISBN-13 / ISBN-10 officiel est attribué par l'éditeur et ne peut pas être généré automatiquement.",
        });
        return;
      }
      if (typeDemande && !['EAN13', 'UPC_A', 'CODE128', 'INTERNE'].includes(typeDemande)) {
        res.status(400).json({
          ok: false,
          detail: `Format de code-barres non pris en charge pour la génération : ${typeDemande}.`,
        });
        return;
      }
      const resultat = await executerAvecVerrouCodeBarre(ctx.compId, async () => {
        const ws = await chargerEspaceServeur();
        const comp = ws.companies?.[ctx.compId];
        if (!comp) return { status: 404, body: { ok: false, detail: 'Entreprise introuvable.' } };
        let prod: any = null;
        if (produitId) {
          prod = (comp.products || []).find((p: any) => String(p.id) === produitId);
          if (!prod) return { status: 404, body: { ok: false, detail: 'Produit introuvable dans votre entreprise.' } };
        }
        const { code, type: typeAlloue, sequence } = allouerProchainCodeBarreInterneSrv(comp, typeDemande || null);
        if (prod) {
          const dejaPrincipal = Array.isArray(prod.barcodes) && prod.barcodes.some((b: any) => b.principal);
          const principal = body.principal !== undefined ? Boolean(body.principal) : !dejaPrincipal;
          const liste = Array.isArray(prod.barcodes) ? [...prod.barcodes] : [];
          if (principal) liste.forEach((b: any) => { b.principal = false; });
          liste.unshift({ id: `cb_${Date.now().toString(36)}_${sequence}`, code, type: typeAlloue, source: 'GENERE', principal, createdAt: new Date().toISOString() });
          prod.barcodes = liste;
          if (principal || !prod.barcode) {
            prod.barcode = code;
            prod.barcodeType = typeAlloue;
            prod.barcodeSource = 'GENERE';
          }
        }
        await sauvegarderEspaceServeur(ws);
        return { status: 201, body: { ok: true, code, type: typeAlloue, source: 'GENERE', sequence, ...(prod ? { produit_id: prod.id } : {}) } };
      });
      res.status(resultat.status).json(resultat.body);
    });

    app.post('/api/v1/ventes/produits/action-groupee/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesCodeBarreSrv(req, res, true);
      if (!ctx) return;
      const seed = await obtenirSeedModule();
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const rawIds = Array.isArray(body.productIds || body.product_ids) ? (body.productIds || body.product_ids) : [];
      const actionNom = String(body.action || '').trim().toUpperCase();
      if (rawIds.length === 0) {
        res.status(400).json({ ok: false, detail: 'Sélectionnez au moins un produit.' });
        return;
      }
      if (!['ACTIVER', 'ARCHIVER', 'CATEGORIE', 'AJUSTER_PRIX_PCT'].includes(actionNom)) {
        res.status(400).json({ ok: false, detail: 'Action groupée non reconnue.' });
        return;
      }
      const idSet = new Set(rawIds.map((x: unknown) => String(x || '').trim()).filter(Boolean));
      const cibles = (ctx.comp.products || []).filter((p: any) => p && idSet.has(String(p.id)));
      if (cibles.length === 0) {
        res.status(404).json({ ok: false, detail: 'Aucun produit valide trouvé.' });
        return;
      }

      if (actionNom === 'CATEGORIE') {
        const cat = String(body.category || '').trim().slice(0, 80);
        if (!cat) {
          res.status(400).json({ ok: false, detail: 'Veuillez indiquer la catégorie cible.' });
          return;
        }
        for (const p of cibles) p.category = cat;
      } else if (actionNom === 'AJUSTER_PRIX_PCT') {
        const pct = Number(body.percent);
        if (!Number.isFinite(pct) || pct < -90 || pct > 500) {
          res.status(400).json({ ok: false, detail: 'Le pourcentage doit être compris entre -90 % et +500 %.' });
          return;
        }
        const facteur = 1 + pct / 100;
        for (const p of cibles) {
          p.salePriceCents = Math.max(0, Math.round(Number(p.salePriceCents || 0) * facteur));
        }
      } else {
        const actif = actionNom === 'ACTIVER';
        for (const p of cibles) p.isActive = actif;
      }

      ctx.comp.auditLogs = seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.member.name || ctx.session.userName,
        userRole: ctx.member.role,
        action: 'modification',
        entityType: 'Catalogue produits',
        entityId: ctx.compId,
        entityLabel: `Action groupée ${actionNom}`,
        afterSummary: `${cibles.length} produit(s) mis à jour`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, updatedCount: cibles.length, products: cibles });
    });

    app.post('/api/v1/ventes/produits/:id/dupliquer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesCodeBarreSrv(req, res, true);
      if (!ctx) return;
      const seed = await obtenirSeedModule();
      const prodId = String(req.params.id || '').trim();
      ctx.comp.products = Array.isArray(ctx.comp.products) ? ctx.comp.products : [];
      const source = ctx.comp.products.find((p: any) => String(p?.id || '') === prodId);
      if (!source) {
        res.status(404).json({ ok: false, detail: 'Produit introuvable.' });
        return;
      }
      const skus = new Set(
        ctx.comp.products.map((p: any) => String(p?.sku || '').trim().toUpperCase()).filter(Boolean)
      );
      const baseSku = `${String(source.sku || 'ART').slice(0, 34)}-COPY`;
      let candidat = baseSku;
      let suffixe = 2;
      while (skus.has(candidat.toUpperCase())) {
        candidat = `${baseSku.slice(0, 30)}-${suffixe}`;
        suffixe += 1;
      }
      const variantes = Array.isArray(source.variants)
        ? source.variants.map((v: any, idx: number) => ({
            ...v,
            id: `var_${Date.now().toString(36)}_${idx}`,
            sku: v?.sku ? `${String(v.sku).slice(0, 36)}-COPY` : undefined,
            barcode: undefined,
            stockQty: 0,
          }))
        : undefined;
      const copie = {
        ...source,
        id: seed.identifiantSuivantMoteur('prod'),
        sku: candidat,
        name: `${source.name} (Copie)`.slice(0, 180),
        barcode: undefined,
        barcodeType: undefined,
        barcodeSource: undefined,
        barcodes: [],
        stockQty: 0,
        reservedQty: 0,
        stockByWarehouse: undefined,
        reservedByWarehouse: undefined,
        ...(variantes ? { variants: variantes } : {}),
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      ctx.comp.products.unshift(copie);
      ctx.comp.auditLogs = seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.member.name || ctx.session.userName,
        userRole: ctx.member.role,
        action: 'création',
        entityType: 'Produit/Service',
        entityId: copie.id,
        entityLabel: copie.name,
        afterSummary: `Dupliqué depuis ${source.sku}`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, product: copie, projection: copie });
    });

    app.post('/api/v1/ventes/clients/enregistrer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesCodeBarreSrv(req, res, true);
      if (!ctx) return;
      const seed = await obtenirSeedModule();
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const nom = String(body.name || '').trim().slice(0, 180);
      if (!nom) {
        res.status(400).json({ ok: false, detail: 'Le nom du client est obligatoire.' });
        return;
      }
      ctx.comp.customers = Array.isArray(ctx.comp.customers) ? ctx.comp.customers : [];
      const rawId = String(body.id || '').trim();
      const code = String(body.code || '').trim().slice(0, 32);
      let idx = rawId ? ctx.comp.customers.findIndex((c: any) => String(c.id) === rawId) : -1;
      if (idx < 0 && code) {
        idx = ctx.comp.customers.findIndex(
          (c: any) => String(c.code || '').trim().toLowerCase() === code.toLowerCase()
        );
      }
      const estCreation = idx < 0;
      const existant = !estCreation ? ctx.comp.customers[idx] : null;
      const idFinal = existant?.id || rawId || seed.identifiantSuivantMoteur('cli');
      const rawSegment = String(body.segment || existant?.segment || 'RETAIL').trim().toUpperCase();
      const segmentValide = ['RETAIL', 'B2B', 'VIP'].includes(rawSegment) ? rawSegment : 'RETAIL';
      const loyaltyPointsFinal =
        body.loyaltyPoints !== undefined && body.loyaltyPoints !== null && Number.isFinite(Number(body.loyaltyPoints))
          ? Math.max(0, Math.round(Number(body.loyaltyPoints)))
          : Math.max(0, Math.round(Number(existant?.loyaltyPoints ?? 0)));
      const clientFinal = {
        ...(existant || {}),
        id: idFinal,
        code: code || existant?.code || `CL-${String(ctx.comp.customers.length + 1).padStart(4, '0')}`,
        name: nom,
        email: String(body.email ?? existant?.email ?? '').trim().slice(0, 254),
        phone: String(body.phone ?? existant?.phone ?? '').trim().slice(0, 60),
        address: String(body.address ?? existant?.address ?? '').trim().slice(0, 255),
        city: String(body.city ?? existant?.city ?? '').trim().slice(0, 120),
        taxId: String(body.taxId ?? existant?.taxId ?? '').trim().slice(0, 64),
        paymentTermsDays: Number.isFinite(Number(body.paymentTermsDays))
          ? Math.max(0, Math.round(Number(body.paymentTermsDays)))
          : Number(existant?.paymentTermsDays ?? 30),
        currency: String(body.currency || existant?.currency || ctx.comp.settings?.primaryCurrency || 'USD')
          .trim()
          .toUpperCase()
          .slice(0, 3),
        defaultTaxId: String(body.defaultTaxId ?? existant?.defaultTaxId ?? '').trim(),
        category: String(body.category || existant?.category || 'entreprise').trim(),
        segment: segmentValide,
        loyaltyPoints: loyaltyPointsFinal,
        creditLimitCents:
          body.creditLimitCents === null || body.creditLimitCents === ''
            ? undefined
            : body.creditLimitCents !== undefined
            ? Math.max(0, Math.round(Number(body.creditLimitCents)))
            : existant?.creditLimitCents,
        notes: String(body.notes ?? existant?.notes ?? '').trim().slice(0, 1000),
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : existant?.isActive !== false,
        createdAt: existant?.createdAt || new Date().toISOString(),
      };
      if (estCreation) {
        ctx.comp.customers.unshift(clientFinal);
      } else {
        ctx.comp.customers[idx] = clientFinal;
      }
      ctx.comp.auditLogs = seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.member.name || ctx.session.userName,
        userRole: ctx.member.role,
        action: estCreation ? 'création' : 'modification',
        entityType: 'Client',
        entityId: idFinal,
        entityLabel: clientFinal.name,
        afterSummary: `${clientFinal.code} · ${clientFinal.name}`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(estCreation ? 201 : 200).json({ ok: true, projection: clientFinal, client: clientFinal });
    });

    app.post('/api/v1/ventes/produits/enregistrer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesCodeBarreSrv(req, res, true);
      if (!ctx) return;
      const seed = await obtenirSeedModule();
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const nom = String(body.name || '').trim().slice(0, 180);
      if (!nom) {
        res.status(400).json({ ok: false, detail: 'Le nom du produit est obligatoire.' });
        return;
      }
      const resultat = await executerAvecVerrouCodeBarre(ctx.compId, async () => {
        const ws = await chargerEspaceServeur();
        const comp = ws.companies?.[ctx.compId];
        if (!comp) return { status: 404, body: { ok: false, detail: 'Entreprise introuvable.' } };
        comp.products = Array.isArray(comp.products) ? comp.products : [];
        const rawId = String(body.id || '').trim();
        const skuBrut = String(body.sku || '').trim().slice(0, 64);
        let idx = rawId ? comp.products.findIndex((p: any) => String(p.id) === rawId) : -1;
        if (idx < 0 && skuBrut) {
          idx = comp.products.findIndex(
            (p: any) => String(p.sku || '').trim().toLowerCase() === skuBrut.toLowerCase()
          );
        }
        const estCreation = idx < 0;
        const existant = !estCreation ? comp.products[idx] : null;
        const idFinal = existant?.id || rawId || seed.identifiantSuivantMoteur('prod');
        const typeProd = body.type === 'service' || body.type === 'lot' ? body.type : 'produit';
        const trackInventory =
          body.trackInventory !== undefined
            ? Boolean(body.trackInventory)
            : existant?.trackInventory ?? typeProd !== 'service';

        // Validation des codes-barres produit
        const codesProduitVus = new Set<string>();
        const barcodesPropres: any[] = [];
        if (Array.isArray(body.barcodes)) {
          for (const cb of body.barcodes) {
            if (!cb || typeof cb !== 'object' || !String(cb.code || '').trim()) continue;
            const v = validerCbSrv(cb.code, cb.type || null);
            if (!v.ok) {
              return { status: 400, body: { ok: false, detail: v.erreur } };
            }
            const conflit = trouverProduitParCbSrv(comp, v.code, existant?.id);
            if (conflit) {
              return {
                status: 400,
                body: {
                  ok: false,
                  detail: `Code-barres « ${v.code} » déjà utilisé par « ${conflit.name} » (${conflit.sku}).`,
                },
              };
            }
            for (const vv of variantesCbSrv(v.code)) codesProduitVus.add(vv);
            barcodesPropres.push({
              id: cb.id || `cb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
              code: v.code,
              type: v.type,
              source: cb.source === 'GENERE' ? 'GENERE' : 'FABRICANT',
              principal: Boolean(cb.principal),
              createdAt: cb.createdAt || new Date().toISOString(),
            });
          }
        }
        let barcodePrincipal = String(body.barcode ?? '').trim();
        let barcodeType = body.barcodeType;
        let barcodeSource = body.barcodeSource;
        if (barcodePrincipal) {
          const v = validerCbSrv(barcodePrincipal, barcodeType || null);
          if (!v.ok) return { status: 400, body: { ok: false, detail: v.erreur } };
          const conflit = trouverProduitParCbSrv(comp, v.code, existant?.id);
          if (conflit) {
            return {
              status: 400,
              body: {
                ok: false,
                detail: `Code-barres « ${v.code} » déjà utilisé par « ${conflit.name} » (${conflit.sku}).`,
              },
            };
          }
          barcodePrincipal = v.code;
          barcodeType = v.type;
          barcodeSource = barcodeSource === 'GENERE' ? 'GENERE' : 'FABRICANT';
          for (const vv of variantesCbSrv(v.code)) codesProduitVus.add(vv);
          if (!barcodesPropres.some((b) => b.code === v.code)) {
            barcodesPropres.unshift({
              id: `cb_${Date.now().toString(36)}`,
              code: v.code,
              type: v.type,
              source: barcodeSource,
              principal: true,
              createdAt: new Date().toISOString(),
            });
          }
        } else if (barcodesPropres.length > 0) {
          const prin = barcodesPropres.find((b) => b.principal) || barcodesPropres[0];
          prin.principal = true;
          barcodePrincipal = prin.code;
          barcodeType = prin.type;
          barcodeSource = prin.source;
        }

        // Validation & normalisation des variantes natives
        let variantsPropres: any[] = [];
        if (Array.isArray(body.variants)) {
          const skusVar = new Set<string>();
          const cbsVar = new Set<string>(codesProduitVus);
          for (let vi = 0; vi < body.variants.length; vi += 1) {
            const rawV = body.variants[vi];
            if (!rawV || typeof rawV !== 'object') continue;
            const label = String(rawV.label || '').trim().slice(0, 120);
            if (!label) {
              return { status: 400, body: { ok: false, detail: `Le libellé de la variante #${vi + 1} est obligatoire.` } };
            }
            const skuV = String(rawV.sku || '').trim().slice(0, 64);
            if (skuV) {
              const sk = skuV.toUpperCase();
              if (skusVar.has(sk)) {
                return { status: 400, body: { ok: false, detail: `Référence SKU de variante en doublon : « ${skuV} ».` } };
              }
              skusVar.add(sk);
            }
            const salePriceV = Math.round(Number(rawV.salePriceCents ?? body.salePriceCents ?? 0));
            const costV = Math.round(Number(rawV.purchaseCostCents ?? body.purchaseCostCents ?? 0));
            const qtyV = Number(rawV.stockQty ?? 0);
            if (!Number.isFinite(salePriceV) || salePriceV < 0 || !Number.isFinite(costV) || costV < 0 || !Number.isFinite(qtyV)) {
              return { status: 400, body: { ok: false, detail: `Valeurs numériques invalides pour la variante « ${label} ».` } };
            }
            let cbV = '';
            if (String(rawV.barcode || '').trim()) {
              const vCb = validerCbSrv(rawV.barcode, null);
              if (!vCb.ok) {
                return { status: 400, body: { ok: false, detail: `Variante « ${label} » : ${vCb.erreur}` } };
              }
              const conflit = trouverProduitParCbSrv(comp, vCb.code, existant?.id);
              if (conflit) {
                return {
                  status: 400,
                  body: {
                    ok: false,
                    detail: `Code-barres « ${vCb.code} » (variante « ${label} ») déjà utilisé par « ${conflit.name} ».`,
                  },
                };
              }
              const varsV = variantesCbSrv(vCb.code);
              if (varsV.some((vv) => cbsVar.has(vv))) {
                return {
                  status: 400,
                  body: {
                    ok: false,
                    detail: `Code-barres « ${vCb.code} » en doublon sur les variantes de ce produit.`,
                  },
                };
              }
              varsV.forEach((vv) => cbsVar.add(vv));
              cbV = vCb.code;
            }
            variantsPropres.push({
              id: String(rawV.id || '').trim() || `var_${Date.now().toString(36)}_${vi}`,
              label,
              sku: skuV || undefined,
              barcode: cbV || undefined,
              salePriceCents: salePriceV,
              purchaseCostCents: costV,
              stockQty: Number(qtyV.toFixed(3)),
              attributes: rawV.attributes && typeof rawV.attributes === 'object' ? rawV.attributes : undefined,
              isActive: rawV.isActive !== false,
            });
          }
        } else if (Array.isArray(existant?.variants)) {
          variantsPropres = existant.variants;
        }

        let stockQtyFinal = Number(body.stockQty ?? existant?.stockQty ?? 0);
        if (!Number.isFinite(stockQtyFinal)) stockQtyFinal = 0;
        if (variantsPropres.length > 0 && trackInventory) {
          stockQtyFinal = Number(
            variantsPropres.reduce((acc, v) => acc + (Number(v.stockQty) || 0), 0).toFixed(3)
          );
        }

        let imageUrlFinal = String(existant?.imageUrl || '');
        if ('imageUrl' in body) {
          const checkImg = validerEtNettoyerImageUrlSrv(body.imageUrl);
          if (!checkImg.ok) {
            return { status: 400, body: { ok: false, detail: checkImg.erreur } };
          }
          imageUrlFinal = checkImg.url;
        }
        const reservedQtyExist = Math.max(0, Number(existant?.reservedQty ?? 0));
        const reservedByWhExist =
          existant?.reservedByWarehouse && typeof existant.reservedByWarehouse === 'object'
            ? existant.reservedByWarehouse
            : undefined;

        const produitFinal = {
          ...(existant || {}),
          id: idFinal,
          sku: skuBrut || existant?.sku || `ART-${comp.products.length + 101}`,
          ...(barcodePrincipal
            ? {
                barcode: barcodePrincipal,
                barcodeType: barcodeType || 'CODE128',
                barcodeSource: barcodeSource || 'FABRICANT',
                barcodes: barcodesPropres,
              }
            : { barcode: undefined, barcodeType: undefined, barcodeSource: undefined, barcodes: [] }),
          variants: variantsPropres.length > 0 ? variantsPropres : undefined,
          name: nom,
          description: String(body.description ?? existant?.description ?? '').trim().slice(0, 1000),
          type: typeProd,
          category: String(body.category ?? existant?.category ?? 'Général').trim().slice(0, 120),
          brand: String(body.brand ?? existant?.brand ?? '').trim().slice(0, 120),
          imageUrl: imageUrlFinal,
          unit: String(body.unit ?? existant?.unit ?? 'Pièce').trim().slice(0, 40),
          salePriceCents: Math.max(0, Math.round(Number(body.salePriceCents ?? existant?.salePriceCents ?? 0))),
          purchaseCostCents: Math.max(0, Math.round(Number(body.purchaseCostCents ?? existant?.purchaseCostCents ?? 0))),
          taxRateId: String(body.taxRateId ?? existant?.taxRateId ?? '').trim(),
          salesAccountId: String(body.salesAccountId ?? existant?.salesAccountId ?? 'acc_4100').trim(),
          cogsAccountId: String(body.cogsAccountId ?? existant?.cogsAccountId ?? 'acc_5100').trim(),
          inventoryAccountId: String(body.inventoryAccountId ?? existant?.inventoryAccountId ?? 'acc_1300').trim(),
          trackInventory,
          trackBatches: body.trackBatches !== undefined ? Boolean(body.trackBatches) : Boolean(existant?.trackBatches),
          trackSerials: body.trackSerials !== undefined ? Boolean(body.trackSerials) : Boolean(existant?.trackSerials),
          stockQty: stockQtyFinal,
          reservedQty: reservedQtyExist,
          ...(reservedByWhExist ? { reservedByWarehouse: reservedByWhExist } : {}),
          reorderPoint: Math.max(0, Number(body.reorderPoint ?? existant?.reorderPoint ?? 0)),
          kitItems: Array.isArray(body.kitItems) ? body.kitItems : existant?.kitItems,
          stockByWarehouse:
            body.stockByWarehouse && typeof body.stockByWarehouse === 'object'
              ? body.stockByWarehouse
              : existant?.stockByWarehouse,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : existant?.isActive !== false,
          createdAt: estCreation
            ? new Date().toISOString()
            : existant?.createdAt || body.createdAt || undefined,
          updatedAt: new Date().toISOString(),
        };
        if (estCreation) {
          comp.products.unshift(produitFinal);
        } else {
          comp.products[idx] = produitFinal;
        }
        comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs || [], {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: new Date().toISOString(),
          userId: ctx.session.userId,
          userName: ctx.member.name || ctx.session.userName,
          userRole: ctx.member.role,
          action: estCreation ? 'création' : 'modification',
          entityType: 'Produit/Service',
          entityId: idFinal,
          entityLabel: produitFinal.name,
          afterSummary: `${produitFinal.sku} · ${(produitFinal.salePriceCents / 100).toFixed(2)}`,
        });
        await sauvegarderEspaceServeur(ws);
        return {
          status: estCreation ? 201 : 200,
          body: { ok: true, projection: produitFinal, product: produitFinal },
        };
      });
      res.status(resultat.status).json(resultat.body);
    });

    app.get('/api/v1/ventes/produits/par-code-barre/:code/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesCodeBarreSrv(req, res, false);
      if (!ctx) return;
      const codeBrut = String(req.params.code || '').trim();
      if (!codeBrut) {
        res.status(400).json({ ok: false, detail: 'Veuillez fournir un code-barres à rechercher.' });
        return;
      }
      const match = trouverProduitEtVarianteParCbSrv(ctx.comp, codeBrut);
      if (!match) {
        res.status(404).json({ ok: false, detail: `Aucun produit trouvé pour le code-barres « ${codeBrut} ».` });
        return;
      }
      res.json({
        ok: true,
        ...match.product,
        ...(match.matchedVariant ? { matchedVariant: match.matchedVariant } : {}),
      });
    });

    app.get('/api/v1/ventes/produits/verifier-code-barre/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesCodeBarreSrv(req, res, false);
      if (!ctx) return;
      const codeBrut = String(req.query.code || '');
      const typeDemande = String(req.query.type || '').trim() || null;
      const exclureId = String(req.query.exclure_produit_id || '').trim() || undefined;
      if (!codeBrut.trim()) {
        res.json({ valide: true, code_normalise: '', type_detecte: null, converti_depuis_isbn10: false, erreur: null, existe: false, doublon: null });
        return;
      }
      const v = validerCbSrv(codeBrut, typeDemande);
      if (!v.ok) {
        const n = normaliserCbSrv(codeBrut);
        res.json({ valide: false, code_normalise: n.ok ? n.code : '', type_detecte: typeDemande, converti_depuis_isbn10: false, erreur: v.erreur, existe: false, doublon: null });
        return;
      }
      const conflit = trouverProduitParCbSrv(ctx.comp, v.code, exclureId);
      res.json({
        valide: true,
        code_normalise: v.code,
        type_detecte: v.type,
        converti_depuis_isbn10: v.convertiDepuisIsbn10,
        erreur: null,
        existe: Boolean(conflit),
        doublon: conflit ? { id: conflit.id, name: conflit.name, sku: conflit.sku, code: conflit.barcode || v.code } : null,
      });
    });

    app.post('/api/v1/ventes/produits/rechercher-relatifs/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesCodeBarreSrv(req, res, false);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const exclureId = String(body.exclureProduitId || body.excludeProductId || '').trim();
      const queryBrut = String(body.query || '').trim();
      const marqueBrute = String(body.brand || '').trim();
      const imageUrlBrute = String(body.imageUrl || '').trim();
      const nomFichierBrut = String(body.imageFileName || '').trim();
      const cbNorm = normaliserCbSrv(String(body.barcode || ''));
      const barcodeBrut = cbNorm.ok ? cbNorm.code : '';

      const normaliserTexteRecherche = (val: string): string =>
        val
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .trim();

      const extraireMotsClesDepuisChemin = (source: string): string => {
        if (!source) return '';
        let segment = source;
        try {
          if (/^https?:\/\//i.test(source)) {
            const u = new URL(source);
            segment = u.pathname.split('/').filter(Boolean).pop() || '';
          }
        } catch {
          segment = source.split('/').filter(Boolean).pop() || source;
        }
        return segment
          .replace(/\.[a-z0-9]{2,5}$/i, '')
          .replace(/[_-]+/g, ' ')
          .replace(/\b(img|image|photo|pic|product|produit|thumb|thumbnail|upload|file|copy|final|large|small|medium|scaled|jpg|jpeg|png|webp|gif)\b/gi, ' ')
          .replace(/\b\d{6,}\b/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80);
      };

      const queryCandidate =
        queryBrut ||
        extraireMotsClesDepuisChemin(nomFichierBrut) ||
        extraireMotsClesDepuisChemin(imageUrlBrute);
      const queryNorm = normaliserTexteRecherche([queryCandidate, marqueBrute].filter(Boolean).join(' '));
      const tokens = Array.from(new Set(queryNorm.split(' ').filter((t) => t.length >= 2)));

      if (!barcodeBrut && tokens.length === 0) {
        res.status(400).json({
          ok: false,
          detail: 'Saisissez une désignation, un code-barres, une URL d’image descriptive ou téléversez une photo nommée.',
        });
        return;
      }

      const nettoyerUrlExterneImage = (url: unknown): string => {
        const s = String(url || '').trim();
        if (!s || s.length > 2048 || /[\s"'<>]/.test(s)) return '';
        try {
          const parsed = new URL(s);
          if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
          if (parsed.username || parsed.password) return '';
          if (/\.svg(?:[?#]|$)/i.test(parsed.pathname)) return '';
          return parsed.toString();
        } catch {
          return '';
        }
      };

      type SuggestionSrv = {
        id: string;
        name: string;
        brand?: string;
        category?: string;
        imageUrl?: string;
        barcode?: string;
        sku?: string;
        source: 'catalogue' | 'openfoodfacts';
        alreadyInCatalog: boolean;
        score: number;
      };

      const suggestions: SuggestionSrv[] = [];
      const clesVues = new Set<string>();

      // 1. Recherche locale dans le catalogue actif (détection de doublons)
      for (const p of ctx.comp.products || []) {
        if (!p || (exclureId && p.id === exclureId)) continue;
        const nomProdNorm = normaliserTexteRecherche(String(p.name || ''));
        const marqueProdNorm = normaliserTexteRecherche(String(p.brand || ''));
        const catProdNorm = normaliserTexteRecherche(String(p.category || ''));
        const skuNorm = normaliserTexteRecherche(String(p.sku || ''));
        const codesProd = collecterCodesProduitSrv(p);
        const matchBarcode = barcodeBrut && codesProd.some((c: string) => c.toUpperCase() === barcodeBrut.toUpperCase());

        let score = 0;
        if (matchBarcode) score += 100;
        if (queryNorm && nomProdNorm === queryNorm) score += 60;
        else if (queryNorm && nomProdNorm.includes(queryNorm)) score += 35;

        for (const tk of tokens) {
          if (nomProdNorm.includes(tk)) score += 12;
          else if (marqueProdNorm.includes(tk)) score += 8;
          else if (catProdNorm.includes(tk)) score += 5;
          else if (skuNorm.includes(tk)) score += 6;
        }

        if (score >= 8) {
          const cle = `cat:${p.id}`;
          if (!clesVues.has(cle)) {
            clesVues.add(cle);
            if (nomProdNorm) clesVues.add(`name:${nomProdNorm}`);
            if (p.barcode) clesVues.add(`bc:${String(p.barcode).toUpperCase()}`);
            suggestions.push({
              id: String(p.id),
              name: String(p.name || '').trim(),
              brand: String(p.brand || '').trim() || undefined,
              category: String(p.category || '').trim() || undefined,
              imageUrl: nettoyerUrlExterneImage(p.imageUrl) || (String(p.imageUrl || '').startsWith('data:image/') ? String(p.imageUrl) : undefined),
              barcode: String(p.barcode || '').trim() || undefined,
              sku: String(p.sku || '').trim() || undefined,
              source: 'catalogue',
              alreadyInCatalog: true,
              score,
            });
          }
        }
      }

      suggestions.sort((a, b) => b.score - a.score);

      // 2. Enrichissement externe (Open Food Facts) sans bloquer si hors-ligne
      let externalLookupOk = false;
      const ajouterOff = (item: Record<string, any>) => {
        const nomOff = String(
          item.product_name_fr || item.product_name || item.generic_name_fr || item.generic_name || ''
        ).trim();
        if (!nomOff) return;
        const bcOff = String(item.code || '').trim();
        const nomOffNorm = normaliserTexteRecherche(nomOff);
        if (bcOff && clesVues.has(`bc:${bcOff.toUpperCase()}`)) return;
        if (nomOffNorm && clesVues.has(`name:${nomOffNorm}`)) return;

        const brandsBrut = String(item.brands || '').split(',')[0]?.trim() || '';
        const catBrut = String(item.categories || '')
          .split(',')
          .map((c) => c.trim().replace(/^[a-z]{2}:/i, ''))
          .filter(Boolean)[0] || '';
        const imgOff =
          nettoyerUrlExterneImage(item.image_front_small_url) ||
          nettoyerUrlExterneImage(item.image_front_url) ||
          nettoyerUrlExterneImage(item.image_url);

        if (nomOffNorm) clesVues.add(`name:${nomOffNorm}`);
        if (bcOff) clesVues.add(`bc:${bcOff.toUpperCase()}`);

        suggestions.push({
          id: `off_${bcOff || nomOffNorm.slice(0, 24).replace(/\s+/g, '_')}`,
          name: nomOff,
          brand: brandsBrut || undefined,
          category: catBrut || undefined,
          imageUrl: imgOff || undefined,
          barcode: bcOff || undefined,
          source: 'openfoodfacts',
          alreadyInCatalog: false,
          score: bcOff && bcOff === barcodeBrut ? 90 : 20,
        });
      };

      const fetchAvecTimeout = async (url: string) => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 4500);
        try {
          return await fetch(url, {
            method: 'GET',
            headers: {
              'User-Agent': 'ClairLivre/1.0 (https://www.clairlivre.com)',
              Accept: 'application/json',
            },
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timeout);
        }
      };

      try {
        if (barcodeBrut && /^\d{8,14}$/.test(barcodeBrut)) {
          const rBc = await fetchAvecTimeout(
            `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcodeBrut)}.json?fields=code,product_name,product_name_fr,generic_name,generic_name_fr,brands,categories,image_front_small_url,image_front_url,image_url`
          );
          if (rBc.ok) {
            externalLookupOk = true;
            const dBc = (await rBc.json()) as { status?: number; product?: Record<string, any> };
            if (dBc.status === 1 && dBc.product) {
              ajouterOff(dBc.product);
            }
          }
        }
        if (queryCandidate.length >= 2 && suggestions.filter((s) => !s.alreadyInCatalog).length < 6) {
          const paramsOff = new URLSearchParams({
            search_terms: queryCandidate,
            search_simple: '1',
            action: 'process',
            json: '1',
            page_size: '8',
            fields:
              'code,product_name,product_name_fr,generic_name,generic_name_fr,brands,categories,image_front_small_url,image_front_url,image_url',
          });
          const rSearch = await fetchAvecTimeout(
            `https://world.openfoodfacts.org/cgi/search.pl?${paramsOff.toString()}`
          );
          if (rSearch.ok) {
            externalLookupOk = true;
            const dSearch = (await rSearch.json()) as { products?: Array<Record<string, any>> };
            for (const item of Array.isArray(dSearch.products) ? dSearch.products : []) {
              if (suggestions.filter((s) => !s.alreadyInCatalog).length >= 6) break;
              ajouterOff(item);
            }
          }
        }
      } catch {
        // Hors-ligne ou délai dépassé : on renvoie tout de même les correspondances catalogue.
      }

      const finalSuggestions = suggestions.slice(0, 10).map(({ score: _score, ...rest }) => rest);
      res.json({
        ok: true,
        queryUsed: queryCandidate || barcodeBrut,
        externalLookupOk,
        suggestions: finalSuggestions,
      });
    });

    app.post('/api/v1/ventes/produits/generer-codes-manquants/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesCodeBarreSrv(req, res, true);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const simulation = Boolean(body.simulation || body.dry_run);
      const resultat = await executerAvecVerrouCodeBarre(ctx.compId, async () => {
        const ws = await chargerEspaceServeur();
        const comp = ws.companies?.[ctx.compId];
        if (!comp) return { status: 404, body: { ok: false, detail: 'Entreprise introuvable.' } };
        const generes: Array<{ id: string; sku: string; name: string; code: string }> = [];
        for (const p of comp.products || []) {
          if (collecterCodesProduitSrv(p).length > 0) continue;
          if (simulation) {
            generes.push({ id: p.id, sku: p.sku, name: p.name, code: '(simulation)' });
          } else {
            const { code, sequence } = allouerProchainEan13InterneSrv(comp);
            p.barcode = code;
            p.barcodeType = 'EAN13';
            p.barcodeSource = 'GENERE';
            p.barcodes = [{ id: `cb_${Date.now().toString(36)}_${sequence}`, code, type: 'EAN13', source: 'GENERE', principal: true, createdAt: new Date().toISOString() }];
            generes.push({ id: p.id, sku: p.sku, name: p.name, code });
          }
        }
        if (!simulation && generes.length > 0) {
          await sauvegarderEspaceServeur(ws);
        }
        return {
          status: 200,
          body: {
            ok: true,
            simulation,
            count: generes.length,
            produits: generes,
            workspace: assainirEspacePourReponse(ws, ctx.session),
          },
        };
      });
      res.status(resultat.status).json(resultat.body);
    });

    app.post('/api/v1/ventes/produits/importer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesCodeBarreSrv(req, res, true);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const lignes = Array.isArray(body.lignes) ? body.lignes : null;
      const genererManquants = Boolean(body.generer_manquants || body.generate_missing);
      const simulation = Boolean(body.simulation || body.dry_run);
      if (!lignes || lignes.length === 0) {
        res.status(400).json({ ok: false, detail: 'Fournissez une liste « lignes » de produits à importer.' });
        return;
      }
      if (lignes.length > 2000) {
        res.status(400).json({ ok: false, detail: 'Trop de lignes (maximum 2000 produits par import).' });
        return;
      }

      const resultat = await executerAvecVerrouCodeBarre(ctx.compId, async () => {
        const ws = await chargerEspaceServeur();
        const comp = ws.companies?.[ctx.compId];
        if (!comp) return { status: 404, body: { ok: false, detail: 'Entreprise introuvable.' } };
        const skusExistants = new Set<string>(
          (comp.products || []).map((p: any) => String(p.sku || '').trim().toUpperCase()).filter(Boolean)
        );
        const codesVusFichier = new Map<string, number>();
        const skusVusFichier = new Map<string, number>();
        const valides: any[] = [];
        const erreurs: any[] = [];
        let nbSansCode = 0;
        const defaultTaxId =
          (comp.taxRates || []).find((tx: any) => !tx.isWithholding)?.id || 'tax_exonere';

        const parsePrixCents = (raw: unknown): number | null => {
          const s = String(raw ?? '').trim().replace(/[\s\u00A0\u202F]+/g, '').replace(',', '.');
          if (!s) return 0;
          const n = Number(s);
          if (!Number.isFinite(n) || n < 0) return null;
          return Math.round(n * 100);
        };

        lignes.forEach((raw: any, idx: number) => {
          const numLigne = Number(raw?._ligne || idx + 2);
          const nom = String(raw?.name || raw?.nom || '').trim();
          const sku = String(raw?.sku || '').trim();
          const barcodeRaw = raw && 'barcode' in raw ? raw.barcode : raw?.code_barre ?? '';
          const barcodeTypeRaw = String(raw?.barcode_type || raw?.type_code_barre || '').trim() || null;
          const typeBrut = String(raw?.type || 'produit').trim().toLowerCase();
          const typeProd: 'produit' | 'service' | 'lot' = typeBrut.startsWith('serv')
            ? 'service'
            : typeBrut === 'lot' || typeBrut === 'kit' || typeBrut === 'bundle'
              ? 'lot'
              : 'produit';
          const probs: string[] = [];
          if (!nom) probs.push('Le nom du produit est obligatoire.');
          if (sku) {
            const sk = sku.toUpperCase();
            if (skusExistants.has(sk)) probs.push(`La référence SKU « ${sku} » existe déjà.`);
            else if (skusVusFichier.has(sk)) probs.push(`SKU « ${sku} » en doublon dans le fichier (ligne ${skusVusFichier.get(sk)}).`);
            else skusVusFichier.set(sk, numLigne);
          }
          const saleCents = parsePrixCents(raw?.sale_price ?? raw?.prix_vente ?? '');
          if (saleCents === null) probs.push('Prix de vente invalide.');
          const costCents = typeProd === 'service' ? 0 : parsePrixCents(raw?.purchase_cost ?? raw?.cout_achat ?? '');
          if (costCents === null) probs.push("Coût d'achat invalide.");
          const stockStr = String(raw?.stock_qty ?? raw?.stock ?? '').trim().replace(',', '.');
          const stockNum = typeProd === 'service' || !stockStr ? 0 : Number(stockStr);
          if (!Number.isFinite(stockNum)) probs.push('Quantité de stock invalide.');

          let codeFinal = '';
          let typeCodeFinal = '';
          let convertiIsbn10 = false;
          let aGenerer = false;

          if (typeof barcodeRaw === 'number' || typeof barcodeRaw === 'boolean') {
            probs.push('Le code-barres doit être fourni sous forme de texte pour préserver les zéros initiaux.');
          } else if (String(barcodeRaw || '').trim()) {
            const v = validerCbSrv(barcodeRaw, barcodeTypeRaw);
            if (!v.ok) {
              probs.push(v.erreur);
            } else {
              codeFinal = v.code;
              typeCodeFinal = v.type;
              convertiIsbn10 = v.convertiDepuisIsbn10;
              const conflitBase = trouverProduitParCbSrv(comp, v.code);
              if (conflitBase) {
                probs.push(`Code-barres « ${v.code} » déjà utilisé par « ${conflitBase.name} » (${conflitBase.sku}).`);
              } else {
                const vars = variantesCbSrv(v.code);
                const dupL = vars.map((vv) => codesVusFichier.get(vv)).find((x) => x !== undefined);
                if (dupL !== undefined) {
                  probs.push(`Code-barres « ${v.code} » en doublon dans le fichier (ligne ${dupL}).`);
                } else {
                  vars.forEach((vv) => codesVusFichier.set(vv, numLigne));
                }
              }
            }
          } else {
            nbSansCode += 1;
            aGenerer = genererManquants;
          }

          if (probs.length > 0) {
            erreurs.push({ ligne: numLigne, name: nom, sku, barcode: String(barcodeRaw ?? ''), erreurs: probs });
          } else {
            valides.push({
              ligne: numLigne,
              name: nom,
              sku,
              barcode: codeFinal,
              barcode_type: typeCodeFinal,
              converti_depuis_isbn10: convertiIsbn10,
              generer_code_barre: aGenerer,
              type: typeProd,
              category: String(raw?.category || raw?.categorie || '').trim() || (typeProd === 'service' ? 'Services' : 'Général'),
              unit: String(raw?.unit || raw?.unite || '').trim() || (typeProd === 'service' ? 'Prestation' : 'Pièce'),
              description: String(raw?.description || '').trim(),
              sale_price_cents: saleCents || 0,
              purchase_cost_cents: costCents || 0,
              stock_qty: Number(stockNum.toFixed(3)),
            });
          }
        });

        if (simulation) {
          return {
            status: 200,
            body: {
              ok: true,
              simulation: true,
              total_lignes: lignes.length,
              nb_valides: valides.length,
              nb_erreurs: erreurs.length,
              nb_sans_code: nbSansCode,
              valides,
              erreurs,
              crees: [],
              nb_crees: 0,
            },
          };
        }

        const crees: any[] = [];
        let maxArt = 100 + (comp.products || []).length;
        for (const sk of skusExistants) {
          const m = /^ART-(\d+)$/i.exec(sk);
          if (m) maxArt = Math.max(maxArt, Number.parseInt(m[1], 10));
        }
        const nowIso = new Date().toISOString();
        for (const item of valides) {
          let skuFinal = item.sku;
          if (!skuFinal) {
            maxArt += 1;
            while (skusExistants.has(`ART-${maxArt}`)) maxArt += 1;
            skuFinal = `ART-${maxArt}`;
          }
          skusExistants.add(skuFinal.toUpperCase());
          let codeAttribue = item.barcode;
          let typeAttribue = item.barcode_type || undefined;
          let sourceAttribuee: 'FABRICANT' | 'GENERE' | undefined = codeAttribue ? 'FABRICANT' : undefined;
          if (!codeAttribue && item.generer_code_barre) {
            const alloc = allouerProchainEan13InterneSrv(comp);
            codeAttribue = alloc.code;
            typeAttribue = 'EAN13';
            sourceAttribuee = 'GENERE';
          }
          const nouveauProd = {
            id: `prod_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
            sku: skuFinal,
            ...(codeAttribue
              ? {
                  barcode: codeAttribue,
                  barcodeType: typeAttribue,
                  barcodeSource: sourceAttribuee,
                  barcodes: [
                    {
                      id: `cb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                      code: codeAttribue,
                      type: typeAttribue || 'CODE128',
                      source: sourceAttribuee || 'FABRICANT',
                      principal: true,
                      createdAt: nowIso,
                    },
                  ],
                }
              : {}),
            name: item.name,
            description: item.description,
            type: item.type,
            category: item.category,
            unit: item.unit,
            salePriceCents: item.sale_price_cents,
            purchaseCostCents: item.purchase_cost_cents,
            taxRateId: defaultTaxId,
            salesAccountId: item.type === 'service' ? 'acc_4120' : 'acc_4100',
            cogsAccountId: 'acc_5100',
            inventoryAccountId: 'acc_1300',
            trackInventory: item.type !== 'service',
            stockQty: item.stock_qty,
            reorderPoint: 5,
            isActive: true,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          comp.products = [nouveauProd, ...(comp.products || [])];
          crees.push(nouveauProd);
        }

        if (crees.length > 0) {
          await sauvegarderEspaceServeur(ws);
        }
        return {
          status: crees.length > 0 ? 201 : 400,
          body: {
            ok: crees.length > 0,
            simulation: false,
            total_lignes: lignes.length,
            nb_crees: crees.length,
            nb_erreurs: erreurs.length,
            nb_sans_code: nbSansCode,
            crees,
            erreurs,
            workspace: crees.length > 0 ? assainirEspacePourReponse(ws, ctx.session) : undefined,
          },
        };
      });
      res.status(resultat.status).json(resultat.body);
    });

    const validerEtNettoyerImageUrlSrv = (raw: any): { ok: true; url: string } | { ok: false; erreur: string } => {
      const val = String(raw || '').trim();
      if (!val) return { ok: true, url: '' };
      if (/^data:/i.test(val)) {
        if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(val)) {
          return {
            ok: false,
            erreur: "Format d'image data URI non autorisé (PNG, JPEG, WEBP ou GIF uniquement ; SVG interdit).",
          };
        }
        if (val.length > 700000) {
          return { ok: false, erreur: "L'image encodée dépasse la limite de 700 Ko." };
        }
        return { ok: true, url: val };
      }
      try {
        const parsed = new URL(val);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          return { ok: false, erreur: "L'URL de l'image doit utiliser http:// ou https://." };
        }
        if (parsed.username || parsed.password) {
          return { ok: false, erreur: "Les identifiants dans l'URL de l'image sont interdits." };
        }
        if (val.length > 2000) {
          return { ok: false, erreur: "L'URL de l'image est trop longue." };
        }
        return { ok: true, url: val };
      } catch {
        return { ok: false, erreur: "URL d'image invalide." };
      }
    };

    const normaliserBalanceDeviseSrv = (entry: any) => {
      const e = entry && typeof entry === 'object' ? entry : {};
      const openingFloatCents = Math.round(Number(e.openingFloatCents || 0));
      const cashSalesCents = Math.round(Number(e.cashSalesCents || 0));
      const otherSalesCents = Math.round(Number(e.otherSalesCents || 0));
      const refundsCashCents = Math.round(Number(e.refundsCashCents || 0));
      const cashInCents = Math.round(Number(e.cashInCents || 0));
      const cashOutCents = Math.round(Number(e.cashOutCents || 0));
      const cashTransfersInCents = Math.round(Number(e.cashTransfersInCents || 0));
      const cashTransfersOutCents = Math.round(Number(e.cashTransfersOutCents || 0));
      const expectedCashCents =
        openingFloatCents +
        cashSalesCents +
        cashInCents +
        cashTransfersInCents -
        refundsCashCents -
        cashOutCents -
        cashTransfersOutCents;
      const out: any = {
        openingFloatCents,
        cashSalesCents,
        otherSalesCents,
        refundsCashCents,
        cashInCents,
        cashOutCents,
        cashTransfersInCents,
        cashTransfersOutCents,
        expectedCashCents,
      };
      if (e.countedCashCents !== undefined && e.countedCashCents !== null) {
        out.countedCashCents = Math.round(Number(e.countedCashCents));
      }
      if (e.varianceCents !== undefined && e.varianceCents !== null) {
        out.varianceCents = Math.round(Number(e.varianceCents));
      }
      return out;
    };

    const appliquerDeltaBalanceSessionSrv = (sessionObj: any, currency: string, updates: Record<string, number>) => {
      if (!sessionObj) return;
      const cur = String(currency || 'USD').trim().toUpperCase().slice(0, 3);
      const balances =
        sessionObj.balancesByCurrency && typeof sessionObj.balancesByCurrency === 'object'
          ? { ...sessionObj.balancesByCurrency }
          : {};
      const entry = normaliserBalanceDeviseSrv(balances[cur]);
      for (const [k, delta] of Object.entries(updates)) {
        if (k in entry) {
          entry[k] = Math.max(0, Number(entry[k] || 0) + Math.round(Number(delta || 0)));
        }
      }
      entry.expectedCashCents =
        entry.openingFloatCents +
        entry.cashSalesCents +
        entry.cashInCents +
        entry.cashTransfersInCents -
        entry.refundsCashCents -
        entry.cashOutCents -
        entry.cashTransfersOutCents;
      balances[cur] = entry;
      sessionObj.balancesByCurrency = balances;
    };

    const projeterSessionCaisseSrv = (sessionObj: any) => {
      if (!sessionObj || typeof sessionObj !== 'object') return null;
      const blindOpen = Boolean(sessionObj.blindClose && sessionObj.status === 'ouverte');
      const rawBalances =
        sessionObj.balancesByCurrency && typeof sessionObj.balancesByCurrency === 'object'
          ? sessionObj.balancesByCurrency
          : {};
      const balancesByCurrency: Record<string, any> = {};
      for (const [curK, curV] of Object.entries(rawBalances)) {
        const norm = normaliserBalanceDeviseSrv(curV);
        if (blindOpen) {
          norm.expectedCashCents = null;
          norm.varianceCents = null;
        }
        balancesByCurrency[curK] = norm;
      }
      return {
        ...sessionObj,
        registerId: sessionObj.registerId || null,
        registerName: sessionObj.registerName || '',
        blindClose: Boolean(sessionObj.blindClose),
        expectedCashHidden: blindOpen,
        expectedCashCents: blindOpen ? null : Number(sessionObj.expectedCashCents || 0),
        varianceCents: blindOpen ? null : Number(sessionObj.varianceCents || 0),
        reconciledAt: sessionObj.reconciledAt || null,
        reconciledByName: sessionObj.reconciledByName || '',
        reconciledNotes: sessionObj.reconciledNotes || '',
        balancesByCurrency,
      };
    };

    const deduireLotsFefoSrv = (
      comp: any,
      prod: any,
      qty: number,
      warehouseId: string | null,
      batchNumber: string,
      dateRef: string
    ): Array<{ batchId: string; batchNumber: string; qty: number }> => {
      const lots = Array.isArray(comp.stockBatches) ? comp.stockBatches : [];
      if (lots.length === 0 || qty <= 0) return [];
      const candidats = lots
        .filter((l: any) => {
          if (!l || String(l.productId) !== String(prod.id)) return false;
          if (Number(l.qty || 0) <= 0) return false;
          if (warehouseId && l.warehouseId && String(l.warehouseId) !== warehouseId) return false;
          if (batchNumber) {
            return String(l.batchNumber || '').toLowerCase() === batchNumber.toLowerCase();
          }
          if (l.expiryDate && String(l.expiryDate).slice(0, 10) < dateRef) return false;
          return true;
        })
        .sort((a: any, b: any) => {
          const ea = a.expiryDate ? String(a.expiryDate).slice(0, 10) : '9999-12-31';
          const eb = b.expiryDate ? String(b.expiryDate).slice(0, 10) : '9999-12-31';
          if (ea !== eb) return ea.localeCompare(eb);
          return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
        });
      let reste = qty;
      const allocs: Array<{ batchId: string; batchNumber: string; qty: number }> = [];
      for (const lot of candidats) {
        if (reste <= 0) break;
        const dispoLot = Number(lot.qty || 0);
        const take = Math.min(dispoLot, reste);
        if (take > 0) {
          lot.qty = Number((dispoLot - take).toFixed(4));
          reste = Number((reste - take).toFixed(4));
          allocs.push({ batchId: String(lot.id), batchNumber: String(lot.batchNumber), qty: take });
        }
      }
      return allocs;
    };

    const restaurerLotsSrv = (comp: any, allocs: any[], ratio: number) => {
      if (!Array.isArray(allocs) || !Array.isArray(comp.stockBatches)) return;
      for (const a of allocs) {
        if (!a || typeof a !== 'object') continue;
        const lot = comp.stockBatches.find((l: any) => String(l?.id || '') === String(a.batchId || ''));
        if (lot) {
          const add = Number((Number(a.qty || 0) * ratio).toFixed(4));
          lot.qty = Number((Number(lot.qty || 0) + add).toFixed(4));
        }
      }
    };

    // Encaissement comptoir (POS) atomique & idempotent (avec support synchro hors-ligne)
    app.post('/api/v1/ventes/pos/encaisser/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, detail: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const compId = String(req.headers['x-company-id'] || req.query.entreprise || session.companyId || ws.activeCompanyId || '');
      const info = trouverEntrepriseEtMembrePourSession(ws, session, compId);
      if (!info) {
        res.status(403).json({ ok: false, detail: "Accès refusé à cette entreprise." });
        return;
      }
      const { comp, member } = info;
      const rolesVentes = new Set([
        'Propriétaire',
        'Administrateur',
        'Comptable',
        'Gestionnaire de ventes',
        'Caissier',
      ]);
      if (!session.isSuperuser && !rolesVentes.has(String(member.role || ''))) {
        res.status(403).json({ ok: false, detail: "Votre rôle ne permet pas d'encaisser à la caisse (POS)." });
        return;
      }
      if (comp.subscription) {
        const ev = seed.evaluerExpirationAbonnement({ subscription: comp.subscription });
        if (ev.changed) {
          comp.subscription = ev.subscription;
          if (ev.historyEntry) {
            comp.subscriptionHistory = [ev.historyEntry, ...(comp.subscriptionHistory || [])];
          }
          await sauvegarderEspaceServeur(ws);
        }
        if (seed.estAbonnementVerrouille(comp.subscription)) {
          res.status(402).json(
            construireErreur402Abonnement(
              comp.subscription,
              comp.subscription.status === 'en_attente_paiement'
                ? 'Finalisez le paiement de votre abonnement pour encaisser à la caisse (POS).'
                : "Votre abonnement est arrivé à échéance. Renouvelez votre forfait pour encaisser à la caisse (vos données sont conservées)."
            )
          );
          return;
        }
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const posTxId = String(body.posTxId || '').trim();
      if (!/^[A-Za-z0-9_-]{6,80}$/.test(posTxId)) {
        res.status(400).json({ ok: false, detail: 'Identifiant de transaction POS invalide.' });
        return;
      }
      const lignesBrutes = Array.isArray(body.lines) ? body.lines : [];
      if (lignesBrutes.length === 0 || lignesBrutes.length > 200) {
        res.status(400).json({ ok: false, detail: 'Le panier doit contenir entre 1 et 200 lignes.' });
        return;
      }
      const methodesValides = new Set(['especes', 'carte', 'mobile_money', 'virement', 'cheque', 'credit_client']);
      const methode = String(body.paymentMethod || 'especes').trim().toLowerCase();
      if (!methodesValides.has(methode)) {
        res.status(400).json({ ok: false, detail: 'Mode de paiement non supporté.' });
        return;
      }
      const rolesSupervision = new Set([
        'Propriétaire',
        'Administrateur',
        'Comptable',
        'Gestionnaire de ventes',
      ]);
      const peutModifierPrixServeur =
        Boolean(session.isSuperuser) || rolesSupervision.has(String(member.role || ''));
      const canalLabel = String(body.paymentChannelLabel || '').trim().slice(0, 60);
      const cartDiscountPercent = Number(body.cartDiscountPercent || 0);
      if (!Number.isFinite(cartDiscountPercent) || cartDiscountPercent < 0 || cartDiscountPercent > 100) {
        res.status(400).json({ ok: false, detail: 'Remise globale invalide (0 à 100 %).' });
        return;
      }
      const promoCodeReq = String(body.promoCode || '').trim().toUpperCase().slice(0, 40);
      const dateStrRaw = String(body.date || body.occurredAt || '').trim().slice(0, 10);
      const dateVente = /^\d{4}-\d{2}-\d{2}$/.test(dateStrRaw)
        ? dateStrRaw
        : new Date().toISOString().slice(0, 10);
      const primaryDevise = String(comp.settings?.primaryCurrency || 'USD').toUpperCase().slice(0, 3);
      const devise = (String(body.txCurrency || body.currency || primaryDevise).trim().toUpperCase().slice(0, 3)) || primaryDevise;
      const tag = `[POS:${posTxId}]`;

      // Idempotence pour la synchro hors-ligne
      const dejaSync = (comp.salesDocuments || []).find(
        (d: any) => d?.customFields?.posTxId === posTxId || String(d?.notes || '').includes(tag)
      );
      if (dejaSync) {
        const cfSync = dejaSync.customFields || {};
        res.status(200).json({
          ok: true,
          alreadySynced: true,
          posTxId,
          documentId: dejaSync.id,
          receiptNumber: dejaSync.number,
          date: dejaSync.date,
          subtotalCents: dejaSync.subtotalCents,
          discountTotalCents: dejaSync.discountTotalCents,
          promoCode: cfSync.promoCode || undefined,
          promoDiscountCents: cfSync.promoDiscountCents ? Number(cfSync.promoDiscountCents) : undefined,
          taxTotalCents: dejaSync.taxTotalCents,
          totalCents: dejaSync.totalCents,
          paidCents: dejaSync.paidCents,
          creditBalanceCents: Math.max(0, Number(dejaSync.totalCents || 0) - Number(dejaSync.paidCents || 0)),
          currency: dejaSync.currency || devise,
        });
        return;
      }

      const obtenirTauxVersBase = (devSrc: string, tauxFallback?: number): number => {
        const dSrc = String(devSrc || primaryDevise).trim().toUpperCase().slice(0, 3);
        if (dSrc === primaryDevise) return 1;
        const found = (comp.exchangeRates || []).find(
          (r: any) => String(r?.currency || '').trim().toUpperCase() === dSrc
        );
        const rate = found ? Number(found.rateToBase || 0) : Number(tauxFallback || 0);
        return Number.isFinite(rate) && rate > 0 ? rate : 0;
      };
      const fxTxToBase = devise === primaryDevise ? 1 : obtenirTauxVersBase(devise, Number(body.exchangeRate || 0));
      if (!Number.isFinite(fxTxToBase) || fxTxToBase <= 0) {
        res.status(400).json({
          ok: false,
          detail: `Taux de change introuvable pour la devise ${devise}. Configurez-le dans les paramètres de change.`,
        });
        return;
      }
      const versBase = (montantTx: number) =>
        devise === primaryDevise ? Math.round(montantTx) : Math.round(montantTx * fxTxToBase);

      // Client (ou client au comptoir auto-créé)
      comp.customers = Array.isArray(comp.customers) ? comp.customers : [];
      const reqCustomerId = String(body.customerId || '').trim();
      let client = reqCustomerId
        ? comp.customers.find((c: any) => String(c.id) === reqCustomerId)
        : null;
      if (!client) {
        client = comp.customers.find((c: any) => c.code === 'CPT-POS');
      }
      if (!client) {
        client = {
          id: seed.identifiantSuivantMoteur('cli'),
          code: 'CPT-POS',
          name: 'Client au comptoir',
          email: '',
          phone: '',
          address: '',
          city: '',
          paymentTermsDays: 0,
          currency: primaryDevise,
          defaultTaxId: '',
          category: 'particulier',
          segment: 'RETAIL',
          loyaltyPoints: 0,
          isActive: true,
          createdAt: new Date().toISOString(),
        };
        comp.customers.push(client);
      }

      // Résolution grille tarifaire (PriceList)
      const priceListIdReq = String(body.priceListId || '').trim();
      let grilleActive: any = null;
      let fxPlToTx = 1;
      if (priceListIdReq) {
        const plObj = (comp.posPriceLists || []).find((g: any) => String(g?.id || '') === priceListIdReq);
        if (!plObj || plObj.isActive === false) {
          res.status(400).json({ ok: false, detail: 'La grille tarifaire sélectionnée est introuvable ou inactive.' });
          return;
        }
        if ((plObj.validFrom && dateVente < String(plObj.validFrom).slice(0, 10)) || (plObj.validTo && dateVente > String(plObj.validTo).slice(0, 10))) {
          res.status(400).json({ ok: false, detail: `La grille tarifaire « ${plObj.name} » n'est pas valide à cette date.` });
          return;
        }
        const plCur = String(plObj.currency || primaryDevise).trim().toUpperCase().slice(0, 3);
        const fxPlToBase = obtenirTauxVersBase(plCur, 1) || 1;
        fxPlToTx = fxPlToBase / fxTxToBase;
        grilleActive = plObj;
      }

      comp.products = Array.isArray(comp.products) ? comp.products : [];
      const taxesParId = new Map<string, any>();
      for (const tx of comp.taxRates || []) {
        if (tx?.id) taxesParId.set(String(tx.id), tx);
      }

      const lignesCalculees: any[] = [];
      const overriddenLines: Array<{ description: string; originalCents: number; newCents: number }> = [];
      let subtotalCents = 0;
      let discountLignesCents = 0;
      let coutStockTotalCents = 0;

      for (let i = 0; i < lignesBrutes.length; i++) {
        const lb = lignesBrutes[i] || {};
        const qty = Number(lb.quantity);
        if (!Number.isFinite(qty) || qty <= 0 || qty > 100000) {
          res.status(400).json({ ok: false, detail: `Quantité invalide à la ligne ${i + 1}.` });
          return;
        }
        const discPct = Number(lb.discountPercent || 0);
        if (!Number.isFinite(discPct) || discPct < 0 || discPct > 100) {
          res.status(400).json({ ok: false, detail: `Remise invalide à la ligne ${i + 1}.` });
          return;
        }
        const pid = String(lb.productId || '').trim();
        const sku = String(lb.sku || '').trim().toLowerCase();
        const prod = comp.products.find(
          (p: any) =>
            (pid && String(p.id) === pid) ||
            (sku && String(p.sku || '').trim().toLowerCase() === sku)
        );
        const variantIdRaw = String(lb.variantId || '').trim();
        const variantLabelRaw = String(lb.variantLabel || '').trim();
        const matchedVariant =
          prod && variantIdRaw && Array.isArray(prod.variants)
            ? prod.variants.find((v: any) => String(v?.id || '').trim() === variantIdRaw) || null
            : null;
        const catalogBaseCents = prod
          ? Math.max(
              0,
              Math.round(
                Number(
                  matchedVariant && matchedVariant.salePriceCents !== undefined
                    ? matchedVariant.salePriceCents
                    : prod.salePriceCents || 0
                )
              )
            )
          : Math.max(0, Math.round(Number(lb.unitPriceCents || 0)));

        let catalogPriceCents = catalogBaseCents;
        if (prod) {
          const itemPricesPl = grilleActive?.itemPrices && typeof grilleActive.itemPrices === 'object' ? grilleActive.itemPrices : {};
          const prodKey = String(prod.id);
          if (grilleActive && itemPricesPl[prodKey] !== undefined && itemPricesPl[prodKey] !== null) {
            catalogPriceCents = Math.max(0, Math.round(Number(itemPricesPl[prodKey]) * fxPlToTx));
          } else {
            let prixBaseApresGrille = catalogBaseCents;
            const plDisc = Number(grilleActive?.discountPercent || 0);
            if (grilleActive && plDisc > 0) {
              prixBaseApresGrille = prixBaseApresGrille * ((100 - Math.min(100, Math.max(0, plDisc))) / 100);
            }
            catalogPriceCents =
              devise === primaryDevise
                ? Math.round(prixBaseApresGrille)
                : Math.round(prixBaseApresGrille / fxTxToBase);
          }
        }

        const serialsClean: string[] = Array.isArray(lb.serialNumbers)
          ? lb.serialNumbers.map((s: any) => String(s || '').trim().slice(0, 80)).filter(Boolean)
          : [];
        if (prod && prod.trackSerials) {
          if (!Number.isInteger(qty) || new Set(serialsClean).size !== qty) {
            res.status(400).json({
              ok: false,
              detail: `Veuillez saisir ${Math.round(qty)} numéro(s) de série unique(s) pour « ${prod.name} ».`,
            });
            return;
          }
        }
        const batchNumberReq = String(lb.batchNumber || '').trim().slice(0, 64);

        const hasRequestedPrice =
          lb.unitPriceCents !== undefined && lb.unitPriceCents !== null && Number.isFinite(Number(lb.unitPriceCents));
        const requestedPriceCents = hasRequestedPrice ? Math.round(Number(lb.unitPriceCents)) : catalogPriceCents;
        if (requestedPriceCents < 0) {
          res.status(400).json({ ok: false, detail: `Prix unitaire négatif interdit à la ligne ${i + 1}.` });
          return;
        }
        const isCatalogOverride = Boolean(
          prod && (Boolean(lb.priceOverridden) || (hasRequestedPrice && requestedPriceCents !== catalogPriceCents))
        );
        if (isCatalogOverride && !peutModifierPrixServeur) {
          res.status(403).json({
            ok: false,
            detail:
              'Accès refusé : seuls les responsables des ventes, comptables et administrateurs peuvent modifier le prix unitaire en caisse.',
          });
          return;
        }
        const unitPriceCents = isCatalogOverride ? requestedPriceCents : catalogPriceCents;
        const priceOverridden = Boolean(prod && unitPriceCents !== catalogPriceCents);
        const unitCostCents = prod
          ? Math.max(
              0,
              Math.round(
                Number(
                  matchedVariant && matchedVariant.purchaseCostCents !== undefined
                    ? matchedVariant.purchaseCostCents
                    : prod.purchaseCostCents || 0
                )
              )
            )
          : 0;
        const varLbl = String(matchedVariant?.label || variantLabelRaw).trim();
        const descDef = prod ? (varLbl ? `${prod.name} — ${varLbl}` : prod.name) : 'Article';
        const description = String(lb.description || descDef).trim().slice(0, 255);
        if (priceOverridden) {
          overriddenLines.push({
            description,
            originalCents: catalogPriceCents,
            newCents: unitPriceCents,
          });
        }
        const taxRateId = String(lb.taxRateId || prod?.taxRateId || '').trim();
        const tx = taxRateId ? taxesParId.get(taxRateId) : null;
        const ratePercent =
          tx && tx.isActive !== false && !tx.isWithholding ? Number(tx.ratePercent || 0) : 0;

        const brut = Math.round(qty * unitPriceCents);
        const remLigne = Math.round((brut * discPct) / 100);
        const netAvantPanier = Math.max(0, brut - remLigne);
        subtotalCents += brut;
        discountLignesCents += remLigne;
        lignesCalculees.push({
          id: seed.identifiantSuivantMoteur('line'),
          prod,
          productId: prod ? String(prod.id) : '',
          variantId: matchedVariant ? String(matchedVariant.id) : variantIdRaw || undefined,
          variantLabel: varLbl || undefined,
          batchNumber: batchNumberReq,
          serialNumbers: serialsClean,
          description,
          quantity: qty,
          unitPriceCents,
          originalUnitPriceCents: catalogPriceCents,
          priceOverridden,
          unitCostCents,
          discountPercent: discPct,
          taxRateId,
          ratePercent,
          trackInv: Boolean(prod && prod.trackInventory && prod.type !== 'service'),
          netAvantPanier,
        });
      }

      const netAvantRemisePanier = Math.max(0, subtotalCents - discountLignesCents);
      const remiseManuellePanierCents = Math.round((netAvantRemisePanier * cartDiscountPercent) / 100);

      let promoAppliedCode = '';
      let promoDiscountCents = 0;
      if (promoCodeReq) {
        const promo = (comp.posPromotions || []).find(
          (pr: any) => String(pr?.code || '').trim().toUpperCase() === promoCodeReq
        );
        if (!promo || promo.isActive === false) {
          res.status(400).json({ ok: false, detail: `Code promotionnel « ${promoCodeReq} » introuvable ou inactif.` });
          return;
        }
        if (promo.validFrom && dateVente < String(promo.validFrom).slice(0, 10)) {
          res.status(400).json({ ok: false, detail: `Le code promo « ${promoCodeReq} » n'est pas encore actif.` });
          return;
        }
        if (promo.validTo && dateVente > String(promo.validTo).slice(0, 10)) {
          res.status(400).json({ ok: false, detail: `Le code promo « ${promoCodeReq} » est expiré.` });
          return;
        }
        const fxPromoBase = obtenirTauxVersBase(String(promo.currency || primaryDevise), 1) || 1;
        const fxPromo = fxPromoBase / fxTxToBase;
        const minSubCents = Math.round(Number(promo.minSubtotalCents || 0) * fxPromo);
        const baseApresRemiseManuelle = Math.max(0, netAvantRemisePanier - remiseManuellePanierCents);
        if (minSubCents > 0 && baseApresRemiseManuelle < minSubCents) {
          res.status(400).json({
            ok: false,
            detail: `Sous-total insuffisant pour le code « ${promoCodeReq} » (minimum ${(minSubCents / 100).toFixed(2)} ${devise}).`,
          });
          return;
        }
        if (promo.type === 'PERCENTAGE') {
          const pct = Math.max(0, Math.min(100, Number(promo.value || 0)));
          promoDiscountCents = Math.min(
            baseApresRemiseManuelle,
            Math.round((baseApresRemiseManuelle * pct) / 100)
          );
        } else {
          promoDiscountCents = Math.min(
            baseApresRemiseManuelle,
            Math.max(0, Math.round(Number(promo.value || 0) * fxPromo))
          );
        }
        promoAppliedCode = promoCodeReq;
      }

      // Points de fidélité utilisés en caisse (1 pt = 1,00 unité base = 100 cts base)
      const loyaltyPtsReq = Math.max(0, Math.floor(Number(body.loyaltyPointsRedeemed || 0) || 0));
      let loyaltyPointsUsed = 0;
      let loyaltyDiscountCents = 0;
      if (loyaltyPtsReq > 0) {
        if (String(client.code || '') === 'CPT-POS') {
          res.status(400).json({
            ok: false,
            detail: 'Le client générique au comptoir ne dispose pas de points de fidélité.',
          });
          return;
        }
        const soldePts = Math.max(0, Math.floor(Number(client.loyaltyPoints || 0)));
        if (loyaltyPtsReq > soldePts) {
          res.status(400).json({ ok: false, detail: `Points de fidélité insuffisants (disponible : ${soldePts}).` });
          return;
        }
        const resteNetTx = Math.max(0, netAvantRemisePanier - remiseManuellePanierCents - promoDiscountCents);
        const resteNetBase = versBase(resteNetTx);
        loyaltyPointsUsed = Math.min(loyaltyPtsReq, Math.floor(resteNetBase / 100));
        if (loyaltyPointsUsed > 0) {
          const baseRemiseFid = loyaltyPointsUsed * 100;
          loyaltyDiscountCents = Math.min(
            resteNetTx,
            devise === primaryDevise ? baseRemiseFid : Math.round(baseRemiseFid / fxTxToBase)
          );
        }
      }

      const remisePanierCents = Math.min(
        netAvantRemisePanier,
        remiseManuellePanierCents + promoDiscountCents + loyaltyDiscountCents
      );
      const discountTotalCents = discountLignesCents + remisePanierCents;
      let taxTotalCents = 0;

      const variantByLineId: Record<string, { variantId: string; variantLabel: string }> = {};
      const serialsByLineId: Record<string, string[]> = {};
      const lignesDoc = lignesCalculees.map((lc) => {
        const partRem =
          netAvantRemisePanier > 0 && remisePanierCents > 0
            ? Math.round((lc.netAvantPanier * remisePanierCents) / netAvantRemisePanier)
            : 0;
        const baseHt = Math.max(0, lc.netAvantPanier - partRem);
        const taxCents = Math.round((baseHt * lc.ratePercent) / 100);
        taxTotalCents += taxCents;
        if (lc.variantId) {
          variantByLineId[lc.id] = {
            variantId: lc.variantId,
            variantLabel: lc.variantLabel || '',
          };
        }
        if (lc.serialNumbers && lc.serialNumbers.length > 0) {
          serialsByLineId[lc.id] = [...lc.serialNumbers];
        }
        return {
          id: lc.id,
          productId: lc.productId || undefined,
          ...(lc.variantId
            ? { variantId: lc.variantId, variantLabel: lc.variantLabel || '' }
            : {}),
          ...(lc.batchNumber ? { batchNumber: lc.batchNumber } : {}),
          ...(lc.serialNumbers && lc.serialNumbers.length > 0 ? { serialNumbers: lc.serialNumbers } : {}),
          description: lc.description,
          quantity: lc.quantity,
          unitPriceCents: lc.unitPriceCents,
          ...(lc.priceOverridden
            ? { priceOverridden: true, originalUnitPriceCents: lc.originalUnitPriceCents }
            : {}),
          discountPercent: lc.discountPercent,
          taxRateId: lc.taxRateId,
          subtotalCents: baseHt,
          taxCents,
          totalCents: baseHt + taxCents,
        };
      });

      const netHtCents = Math.max(0, subtotalCents - discountTotalCents);
      const totalCents = netHtCents + taxTotalCents;

      // Règlement simple ou fractionné / multi-devises + crédit client
      const paiementsBruts = Array.isArray(body.payments) && body.payments.length > 0 ? body.payments : null;
      const paiementsNormalises: Array<{
        method: string;
        channelLabel: string;
        currency: string;
        exchangeRate: number;
        originalAmountCents: number;
        amountCents: number;
        reference: string;
        bankAccountId: string;
      }> = [];

      if (paiementsBruts) {
        if (paiementsBruts.length > 20) {
          res.status(400).json({ ok: false, detail: 'Maximum 20 lignes de paiement par ticket.' });
          return;
        }
        for (let pi = 0; pi < paiementsBruts.length; pi++) {
          const pb = paiementsBruts[pi] || {};
          const m = String(pb.method || '').trim().toLowerCase();
          if (!methodesValides.has(m)) {
            res.status(400).json({ ok: false, detail: `Mode de paiement invalide à la ligne de règlement ${pi + 1}.` });
            return;
          }
          const origCents = Math.round(Number(pb.originalAmountCents ?? pb.amountCents ?? 0));
          if (!Number.isFinite(origCents) || origCents <= 0) {
            res.status(400).json({ ok: false, detail: `Le montant du règlement #${pi + 1} doit être strictement positif.` });
            return;
          }
          const curP = String(pb.currency || devise).trim().toUpperCase().slice(0, 3);
          let fxPToTx = 1;
          if (curP !== devise) {
            const fxPToBase = obtenirTauxVersBase(curP, Number(pb.exchangeRate || 0));
            if (!Number.isFinite(fxPToBase) || fxPToBase <= 0) {
              res.status(400).json({
                ok: false,
                detail: `Taux de change introuvable pour la devise ${curP}. Configurez-le dans les paramètres de change.`,
              });
              return;
            }
            fxPToTx = fxPToBase / fxTxToBase;
          }
          const txEquivCents = curP === devise ? origCents : Math.round(origCents * fxPToTx);
          paiementsNormalises.push({
            method: m,
            channelLabel: String(pb.channelLabel || '').trim().slice(0, 60),
            currency: curP,
            exchangeRate: fxPToTx,
            originalAmountCents: origCents,
            amountCents: txEquivCents,
            reference: String(pb.reference || '').trim().slice(0, 80),
            bankAccountId: String(pb.bankAccountId || body.bankAccountId || '').trim(),
          });
        }
      } else {
        const amountTenderedRaw =
          body.amountTenderedCents !== undefined && body.amountTenderedCents !== null
            ? Math.round(Number(body.amountTenderedCents))
            : totalCents;
        if (!Number.isFinite(amountTenderedRaw) || amountTenderedRaw < 0) {
          res.status(400).json({ ok: false, detail: 'Montant reçu invalide.' });
          return;
        }
        if (methode === 'especes' && amountTenderedRaw < totalCents) {
          res.status(400).json({ ok: false, detail: 'Le montant reçu en espèces est inférieur au total du ticket.' });
          return;
        }
        if (totalCents > 0) {
          paiementsNormalises.push({
            method: methode,
            channelLabel: canalLabel,
            currency: devise,
            exchangeRate: 1,
            originalAmountCents: amountTenderedRaw,
            amountCents: amountTenderedRaw,
            reference: '',
            bankAccountId: String(body.bankAccountId || '').trim(),
          });
        }
      }

      const cashTenderedCents = paiementsNormalises
        .filter((pItem) => pItem.method === 'especes')
        .reduce((acc, pItem) => acc + pItem.amountCents, 0);
      const creditRequestedCents = paiementsNormalises
        .filter((pItem) => pItem.method === 'credit_client')
        .reduce((acc, pItem) => acc + pItem.amountCents, 0);
      const nonCashPaidCents = paiementsNormalises
        .filter((pItem) => pItem.method !== 'especes' && pItem.method !== 'credit_client')
        .reduce((acc, pItem) => acc + pItem.amountCents, 0);
      const totalTenderedAllCents = cashTenderedCents + nonCashPaidCents + creditRequestedCents;

      if (totalCents > 0 && totalTenderedAllCents < totalCents) {
        res.status(400).json({
          ok: false,
          detail: 'Le montant total des règlements est inférieur au total du ticket.',
        });
        return;
      }

      const changeDueCents =
        cashTenderedCents > 0
          ? Math.min(cashTenderedCents, Math.max(0, totalTenderedAllCents - totalCents))
          : 0;
      const cashAppliedCents = Math.max(0, cashTenderedCents - changeDueCents);
      const creditBalanceCents = Math.min(totalCents, creditRequestedCents);
      const paidCents = Math.max(0, totalCents - creditBalanceCents);
      const amountTenderedCents = totalTenderedAllCents;

      // Contrôle crédit client & plafond de crédit
      if (creditBalanceCents > 0) {
        if (String(client.code || '') === 'CPT-POS') {
          res.status(400).json({
            ok: false,
            detail: 'La vente à crédit client est impossible pour le client générique au comptoir. Sélectionnez un client enregistré.',
          });
          return;
        }
        if (client.creditLimitCents !== undefined && client.creditLimitCents !== null) {
          const plafond = Math.max(0, Math.round(Number(client.creditLimitCents)));
          const encoursExistant = (comp.salesDocuments || [])
            .filter(
              (d: any) =>
                String(d?.customerId || '') === String(client.id) &&
                ['facture', 'recu_vente'].includes(String(d?.type || '')) &&
                d?.status !== 'annulée'
            )
            .reduce(
              (acc: number, d: any) =>
                acc + Math.max(0, Number(d?.totalCents || 0) - Number(d?.paidCents || 0)),
              0
            );
          if (encoursExistant + creditBalanceCents > plafond) {
            res.status(409).json({
              ok: false,
              code: 'credit_limit_exceeded',
              detail: `Plafond de crédit client dépassé (encours ${(encoursExistant / 100).toFixed(2)} + crédit ${(creditBalanceCents / 100).toFixed(2)} > plafond ${(plafond / 100).toFixed(2)} ${devise}).`,
            });
            return;
          }
        }
      }

      const methodePrincipale =
        paiementsNormalises.length === 1
          ? paiementsNormalises[0].method
          : paiementsNormalises.find((pItem) => pItem.method !== 'credit_client')?.method || methode;
      const canalPrincipal =
        paiementsNormalises.length > 1
          ? paiementsNormalises.map((pItem) => pItem.channelLabel || pItem.method).join(' + ').slice(0, 60)
          : paiementsNormalises[0]?.channelLabel || canalLabel;

      // Session de caisse ouverte strictement obligatoire et propre au caissier connecté
      comp.posSessions = Array.isArray(comp.posSessions) ? comp.posSessions : [];
      const reqSessionId = String(body.sessionId || '').trim();
      if (!reqSessionId) {
        res.status(400).json({
          ok: false,
          code: 'session_caisse_requise',
          detail: "Aucune session de caisse ouverte. Veuillez ouvrir une caisse avant d'encaisser.",
        });
        return;
      }
      const activePosSession: any = comp.posSessions.find(
        (s: any) => String(s?.id || '') === reqSessionId && s?.status === 'ouverte'
      );
      if (!activePosSession) {
        res.status(400).json({
          ok: false,
          code: 'session_caisse_fermee',
          detail: 'La session de caisse sélectionnée est fermée ou introuvable.',
        });
        return;
      }
      if (String(activePosSession.cashierId || '') !== String(session.userId)) {
        res.status(403).json({
          ok: false,
          code: 'session_caisse_autre_caissier',
          detail: 'Cette session de caisse appartient à un autre caissier. Ouvrez votre propre session pour encaisser.',
        });
        return;
      }
      const whIdReq = String(body.warehouseId || activePosSession?.warehouseId || '').trim() || null;

      // Numérotation POS-AAAA-XXXX
      const an = dateVente.slice(0, 4);
      const motif = new RegExp(`^POS-${an}-(\\d+)$`);
      let maxSeq = 0;
      for (const d of comp.salesDocuments || []) {
        const m = motif.exec(String(d?.number || ''));
        if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
      }
      const receiptNumber = `POS-${an}-${String(maxSeq + 1).padStart(4, '0')}`;
      const docId = seed.identifiantSuivantMoteur('doc');
      const nowIso = new Date().toISOString();
      const cashierName = String(session.userName || member.name || 'Caissier');
      const noteUser = String(body.notes || '').trim().slice(0, 400);
      const noteFinale = noteUser ? `${noteUser} ${tag}` : `Vente comptoir POS ${tag}`;

      // Gain de points de fidélité (1 pt par 100,00 unités payées en devise de base, hors CPT-POS)
      let loyaltyPointsEarned = 0;
      if (String(client.code || '') !== 'CPT-POS') {
        const paidBaseCents = versBase(paidCents);
        loyaltyPointsEarned = Math.max(0, Math.floor(paidBaseCents / 10000));
        if (loyaltyPointsUsed > 0 || loyaltyPointsEarned > 0) {
          client.loyaltyPoints = Math.max(0, Math.floor(Number(client.loyaltyPoints || 0)) - loyaltyPointsUsed + loyaltyPointsEarned);
        }
      }

      // Résolution compte caisse / banque par méthode
      const bankAccounts = Array.isArray(comp.bankAccounts) ? comp.bankAccounts : [];
      const resoudreCompteBanque = (mCode: string, reqId?: string) => {
        const tPref = mCode === 'especes' ? 'caisse' : mCode === 'mobile_money' ? 'mobile_money' : 'courant';
        return (
          (reqId && bankAccounts.find((b: any) => String(b.id) === reqId)) ||
          bankAccounts.find((b: any) => b.type === tPref) ||
          bankAccounts[0] ||
          null
        );
      };
      const bankAccount = resoudreCompteBanque(methodePrincipale, String(body.bankAccountId || '').trim());
      const bankAccountId = String(bankAccount?.id || 'cash_default');

      // Sorties de stock + lots FEFO
      comp.inventoryMovements = Array.isArray(comp.inventoryMovements) ? comp.inventoryMovements : [];
      let stockMovementsCount = 0;
      const batchByLineId: Record<string, Array<{ batchId: string; batchNumber: string; qty: number }>> = {};
      for (let idxL = 0; idxL < lignesCalculees.length; idxL++) {
        const lc = lignesCalculees[idxL];
        if (!lc.trackInv || !lc.prod) continue;
        if (lc.prod.trackBatches) {
          const allocs = deduireLotsFefoSrv(comp, lc.prod, lc.quantity, whIdReq, lc.batchNumber, dateVente);
          if (allocs.length > 0) {
            batchByLineId[lc.id] = allocs;
            if (lignesDoc[idxL] && !lignesDoc[idxL].batchNumber) {
              lignesDoc[idxL].batchNumber = allocs[0].batchNumber;
            }
          }
        }
        const coutLigne = Math.round(lc.quantity * lc.unitCostCents);
        coutStockTotalCents += coutLigne;
        if (lc.variantId && Array.isArray(lc.prod.variants)) {
          let sumVar = 0;
          for (const v of lc.prod.variants) {
            if (!v || typeof v !== 'object') continue;
            if (String(v.id || '') === lc.variantId) {
              v.stockQty = Number(((Number(v.stockQty) || 0) - lc.quantity).toFixed(3));
            }
            sumVar += Number(v.stockQty) || 0;
          }
          lc.prod.stockQty = Number(sumVar.toFixed(3));
        } else {
          lc.prod.stockQty = Number(((Number(lc.prod.stockQty) || 0) - lc.quantity).toFixed(3));
        }
        comp.inventoryMovements.unshift({
          id: seed.identifiantSuivantMoteur('mvt'),
          date: dateVente,
          productId: lc.productId,
          ...(whIdReq ? { warehouseId: whIdReq } : {}),
          type: 'sortie',
          qty: lc.quantity,
          unitCostCents: lc.unitCostCents,
          totalCostCents: coutLigne,
          reference: receiptNumber,
          reason: `Vente comptoir POS (${client.name})`,
        });
        stockMovementsCount += 1;
      }

      // Calcul des parts nettes collectées par ligne de paiement (en déduisant le rendu monnaie des espèces)
      let resteRenduCash = changeDueCents;
      const reglementsAppliques = paiementsNormalises.map((pItem) => {
        if (pItem.method === 'especes' && resteRenduCash > 0) {
          const deduction = Math.min(pItem.amountCents, resteRenduCash);
          resteRenduCash -= deduction;
          const netTx = pItem.amountCents - deduction;
          const netOrig =
            pItem.currency === devise
              ? netTx
              : Math.max(0, pItem.originalAmountCents - Math.round(deduction / (pItem.exchangeRate || 1)));
          return { ...pItem, netAmountCents: netTx, netOrigAmountCents: netOrig };
        }
        return { ...pItem, netAmountCents: pItem.amountCents, netOrigAmountCents: pItem.originalAmountCents };
      });

      // Écriture comptable équilibrée en devise de base (ventilation multi-règlements + crédit client 1200/4110)
      const accounts = Array.isArray(comp.accounts) ? comp.accounts : [];
      const trouverCompte = (codes: string[], fallbackType?: string, motCle?: string) => {
        for (const c of codes) {
          const f = accounts.find((a: any) => String(a?.code || '') === c);
          if (f) return f;
        }
        if (motCle) {
          const mk = motCle.toLowerCase();
          const f = accounts.find(
            (a: any) => (!fallbackType || a?.type === fallbackType) && String(a?.name || '').toLowerCase().includes(mk)
          );
          if (f) return f;
        }
        return fallbackType ? accounts.find((a: any) => a?.type === fallbackType) : null;
      };

      const entryId = totalCents > 0 ? seed.identifiantSuivantMoteur('je') : undefined;
      const entryNumber = `VE-${receiptNumber}`;
      if (totalCents > 0) {
        const accVentes = trouverCompte(['4100', '7010', '7000', '4000'], 'Produit', 'vente');
        const accTaxes = trouverCompte(['2410', '4457', '4430', '2200'], 'Passif', 'tax');
        const accClients = trouverCompte(['1200', '4110', '1120'], 'Actif', 'client');

        const jeLines: any[] = [];
        let sommeDebitsTx = 0;
        let sommeDebitsBase = 0;
        for (const pApp of reglementsAppliques) {
          if (pApp.netAmountCents <= 0) continue;
          const netBase = versBase(pApp.netAmountCents);
          if (pApp.method === 'credit_client') {
            if (accClients) {
              sommeDebitsTx += pApp.netAmountCents;
              sommeDebitsBase += netBase;
              jeLines.push({
                id: seed.identifiantSuivantMoteur('jel'),
                accountId: String(accClients.id),
                accountCode: String(accClients.code || ''),
                accountName: String(accClients.name || 'Clients'),
                description: `Créance client POS ${receiptNumber}`,
                debitCents: netBase,
                creditCents: 0,
                currency: primaryDevise,
                ...(devise !== primaryDevise ? { foreignAmountCents: pApp.netAmountCents, exchangeRate: fxTxToBase } : {}),
                contactId: client.id,
                contactName: client.name,
              });
            }
          } else {
            const bqLigne = resoudreCompteBanque(pApp.method, pApp.bankAccountId);
            const accTresoLigne =
              (bqLigne?.glAccountId && accounts.find((a: any) => String(a.id) === String(bqLigne.glAccountId))) ||
              trouverCompte(
                pApp.method === 'especes'
                  ? ['1010', '5700', '5300', '1000', '1100', '5120']
                  : ['1100', '1020', '5120', '5200', '1010'],
                'Actif',
                pApp.method === 'especes' ? 'caisse' : 'banque'
              );
            if (accTresoLigne) {
              sommeDebitsTx += pApp.netAmountCents;
              sommeDebitsBase += netBase;
              const estDevEtr = pApp.currency !== primaryDevise;
              const fxLegBase = estDevEtr ? obtenirTauxVersBase(pApp.currency, fxTxToBase) || fxTxToBase : 1;
              jeLines.push({
                id: seed.identifiantSuivantMoteur('jel'),
                accountId: String(accTresoLigne.id),
                accountCode: String(accTresoLigne.code || ''),
                accountName: String(accTresoLigne.name || 'Caisse / Banque'),
                description: `Encaissement POS ${receiptNumber} (${pApp.channelLabel || pApp.method})`,
                debitCents: netBase,
                creditCents: 0,
                currency: primaryDevise,
                ...(estDevEtr
                  ? { foreignAmountCents: pApp.netOrigAmountCents, exchangeRate: fxLegBase }
                  : {}),
                contactId: client.id,
                contactName: client.name,
              });
            }
          }
        }

        if (accVentes && sommeDebitsTx === totalCents) {
          const taxBase = taxTotalCents > 0 && accTaxes ? versBase(taxTotalCents) : 0;
          const ventesBase = Math.max(0, sommeDebitsBase - taxBase);
          jeLines.push({
            id: seed.identifiantSuivantMoteur('jel'),
            accountId: String(accVentes.id),
            accountCode: String(accVentes.code || ''),
            accountName: String(accVentes.name || 'Ventes'),
            description: `Vente comptoir ${receiptNumber}`,
            debitCents: 0,
            creditCents: ventesBase,
            currency: primaryDevise,
            ...(devise !== primaryDevise ? { foreignAmountCents: netHtCents, exchangeRate: fxTxToBase } : {}),
            contactId: client.id,
            contactName: client.name,
          });
          if (taxBase > 0 && accTaxes) {
            jeLines.push({
              id: seed.identifiantSuivantMoteur('jel'),
              accountId: String(accTaxes.id),
              accountCode: String(accTaxes.code || ''),
              accountName: String(accTaxes.name || 'Taxes collectées'),
              description: `Taxe collectée POS ${receiptNumber}`,
              debitCents: 0,
              creditCents: taxBase,
              currency: primaryDevise,
              ...(devise !== primaryDevise ? { foreignAmountCents: taxTotalCents, exchangeRate: fxTxToBase } : {}),
              contactId: client.id,
              contactName: client.name,
            });
          }
          if (coutStockTotalCents > 0) {
            const accCmv = trouverCompte(['5100', '6010', '6031', '5000'], 'Charge');
            const accStk = trouverCompte(['1400', '3100', '3700', '1300'], 'Actif', 'stock');
            if (accCmv && accStk) {
              jeLines.push(
                {
                  id: seed.identifiantSuivantMoteur('jel'),
                  accountId: String(accCmv.id),
                  accountCode: String(accCmv.code || ''),
                  accountName: String(accCmv.name || 'Coût des ventes'),
                  description: `CMV ${receiptNumber}`,
                  debitCents: coutStockTotalCents,
                  creditCents: 0,
                  currency: primaryDevise,
                },
                {
                  id: seed.identifiantSuivantMoteur('jel'),
                  accountId: String(accStk.id),
                  accountCode: String(accStk.code || ''),
                  accountName: String(accStk.name || 'Stocks'),
                  description: `Sortie de stock ${receiptNumber}`,
                  debitCents: 0,
                  creditCents: coutStockTotalCents,
                  currency: primaryDevise,
                }
              );
            }
          }
          comp.journalEntries = Array.isArray(comp.journalEntries) ? comp.journalEntries : [];
          comp.journalEntries.unshift({
            id: entryId,
            entryNumber,
            date: dateVente,
            journal: 'VE',
            reference: receiptNumber,
            memo: `Vente comptoir POS — ${client.name}`,
            lines: jeLines,
            status: 'validée',
            sourceType: 'document_vente',
            sourceId: docId,
            createdBy: cashierName,
            createdAt: nowIso,
          });
        }
      }

      const statutDoc =
        paidCents >= totalCents ? 'payée' : paidCents > 0 ? 'partiellement_payée' : 'envoyée';

      comp.salesDocuments = Array.isArray(comp.salesDocuments) ? comp.salesDocuments : [];
      comp.salesDocuments.unshift({
        id: docId,
        type: 'recu_vente',
        number: receiptNumber,
        customerId: client.id,
        date: dateVente,
        dueDate: dateVente,
        currency: devise,
        exchangeRate: fxTxToBase,
        lines: lignesDoc,
        subtotalCents,
        discountTotalCents,
        taxTotalCents,
        withholdingCents: 0,
        shippingCents: 0,
        depositAppliedCents: 0,
        totalCents,
        paidCents,
        status: statutDoc,
        notes: noteFinale,
        templateStyle: 'minimal',
        customFields: {
          isPos: 'true',
          posTxId,
          paymentMethod: methodePrincipale,
          paymentChannelLabel: canalPrincipal,
          payments: JSON.stringify(
            reglementsAppliques.map((pApp) => ({
              method: pApp.method,
              channelLabel: pApp.channelLabel,
              currency: pApp.currency,
              exchangeRate: pApp.exchangeRate,
              originalAmountCents: pApp.originalAmountCents,
              netOrigAmountCents: pApp.netOrigAmountCents,
              amountCents: pApp.amountCents,
              reference: pApp.reference || undefined,
            }))
          ),
          amountTenderedCents: String(amountTenderedCents),
          changeDueCents: String(changeDueCents),
          creditBalanceCents: String(creditBalanceCents),
          ...(promoAppliedCode ? { promoCode: promoAppliedCode, promoDiscountCents: String(promoDiscountCents) } : {}),
          ...(grilleActive ? { priceListId: String(grilleActive.id), priceListName: String(grilleActive.name || '') } : {}),
          ...(loyaltyPointsUsed > 0
            ? { loyaltyPointsRedeemed: String(loyaltyPointsUsed), loyaltyDiscountCents: String(loyaltyDiscountCents) }
            : {}),
          ...(loyaltyPointsEarned > 0 ? { loyaltyPointsEarned: String(loyaltyPointsEarned) } : {}),
          ...(overriddenLines.length > 0 ? { priceOverridden: 'true', overriddenLines } : {}),
          cashierName,
          ...(activePosSession ? { sessionId: String(activePosSession.id) } : {}),
          ...(whIdReq ? { warehouseId: whIdReq } : {}),
          ...(Object.keys(variantByLineId).length > 0 ? { variantByLineId } : {}),
          ...(Object.keys(batchByLineId).length > 0 ? { batchByLineId } : {}),
          ...(Object.keys(serialsByLineId).length > 0 ? { serialsByLineId } : {}),
        },
        journalEntryId: entryId,
        createdAt: nowIso,
      });

      if (activePosSession) {
        const cashBase = versBase(cashAppliedCents);
        const nonCashBase = versBase(nonCashPaidCents);
        activePosSession.ticketsCount = Number(activePosSession.ticketsCount || 0) + 1;
        activePosSession.cashSalesCents = Number(activePosSession.cashSalesCents || 0) + cashBase;
        activePosSession.expectedCashCents = Number(activePosSession.expectedCashCents || 0) + cashBase;
        activePosSession.otherSalesCents = Number(activePosSession.otherSalesCents || 0) + nonCashBase;
        for (const pApp of reglementsAppliques) {
          const netOrig = Math.round(Number(pApp.netOrigAmountCents || 0));
          if (netOrig <= 0 || pApp.method === 'credit_client') continue;
          if (pApp.method === 'especes') {
            appliquerDeltaBalanceSessionSrv(activePosSession, pApp.currency, { cashSalesCents: netOrig });
          } else {
            appliquerDeltaBalanceSessionSrv(activePosSession, pApp.currency, { otherSalesCents: netOrig });
          }
        }
      }

      if (paidCents > 0) {
        comp.customerPayments = Array.isArray(comp.customerPayments) ? comp.customerPayments : [];
        comp.bankTransactions = Array.isArray(comp.bankTransactions) ? comp.bankTransactions : [];
        const nonCreditAppliques = reglementsAppliques.filter(
          (pApp) => pApp.method !== 'credit_client' && pApp.netAmountCents > 0
        );
        nonCreditAppliques.forEach((pApp, idxP) => {
          const bqL = resoudreCompteBanque(pApp.method, pApp.bankAccountId);
          const bqLId = String(bqL?.id || bankAccountId);
          const suf = nonCreditAppliques.length > 1 ? `-${idxP + 1}` : '';
          comp.customerPayments.unshift({
            id: seed.identifiantSuivantMoteur('cpay'),
            number: `ENC-${receiptNumber}${suf}`,
            customerId: client.id,
            date: dateVente,
            bankAccountId: bqLId,
            method: pApp.method,
            currency: devise,
            exchangeRate: fxTxToBase,
            amountCents: pApp.netAmountCents,
            allocations: [{ documentId: docId, documentNumber: receiptNumber, amountCents: pApp.netAmountCents }],
            reference: pApp.reference || receiptNumber,
            notes: `Encaissement POS (${pApp.channelLabel || pApp.method})`,
            journalEntryId: entryId,
            createdAt: nowIso,
          });
          comp.bankTransactions.unshift({
            id: seed.identifiantSuivantMoteur('btx'),
            bankAccountId: bqLId,
            date: dateVente,
            description: `Vente POS ${receiptNumber} — ${client.name}`,
            payeeName: client.name,
            amountCents: pApp.netAmountCents,
            currency: devise,
            status: 'catégorisée',
            matchedDocId: docId,
            matchedDocType: 'recu_vente',
            journalEntryId: entryId,
            reference: pApp.reference || receiptNumber,
          });
        });
      }

      const auditDetails: string[] = [
        `Ticket ${receiptNumber} (${(totalCents / 100).toFixed(2)} ${devise}, ${canalPrincipal || methodePrincipale})`,
      ];
      if (promoAppliedCode) {
        auditDetails.push(`Promo ${promoAppliedCode} -${(promoDiscountCents / 100).toFixed(2)}`);
      }
      if (creditBalanceCents > 0) {
        auditDetails.push(`Crédit client ${(creditBalanceCents / 100).toFixed(2)}`);
      }
      if (overriddenLines.length > 0) {
        auditDetails.push(
          `Prix modifiés: ${overriddenLines
            .map((o) => `${o.description} ${(o.originalCents / 100).toFixed(2)}->${(o.newCents / 100).toFixed(2)}`)
            .join(', ')}`
        );
      }

      comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs || [], {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: session.userId,
        userName: cashierName,
        userRole: member.role,
        action: 'création',
        entityType: 'Vente comptoir (POS)',
        entityId: docId,
        entityLabel: receiptNumber,
        afterSummary: auditDetails.join(' · '),
      });

      await sauvegarderEspaceServeur(ws);
      res.status(201).json({
        ok: true,
        alreadySynced: false,
        posTxId,
        documentId: docId,
        receiptNumber,
        date: dateVente,
        customerId: client.id,
        customerName: client.name,
        paymentMethod: methodePrincipale,
        paymentChannelLabel: canalPrincipal,
        subtotalCents,
        discountTotalCents,
        ...(promoAppliedCode ? { promoCode: promoAppliedCode, promoDiscountCents } : {}),
        ...(grilleActive ? { priceListId: String(grilleActive.id) } : {}),
        ...(loyaltyPointsUsed > 0 ? { loyaltyPointsRedeemed: loyaltyPointsUsed, loyaltyDiscountCents } : {}),
        loyaltyPointsEarned,
        customerLoyaltyPoints: Math.max(0, Math.floor(Number(client.loyaltyPoints || 0))),
        taxTotalCents,
        totalCents,
        paidCents,
        creditBalanceCents,
        amountTenderedCents,
        changeDueCents,
        currency: devise,
        exchangeRate: fxTxToBase,
        stockMovementsCount,
        journalEntryNumber: totalCents > 0 ? entryNumber : null,
        session: projeterSessionCaisseSrv(activePosSession),
      });
    });

    const verifierAccesPosSrv = async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, detail: 'Authentification requise.' });
        return null;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const compId = String(req.headers['x-company-id'] || req.query.entreprise || session.companyId || ws.activeCompanyId || '');
      const info = trouverEntrepriseEtMembrePourSession(ws, session, compId);
      if (!info) {
        res.status(403).json({ ok: false, detail: 'Accès refusé à cette entreprise.' });
        return null;
      }
      const { comp, member } = info;
      const rolesVentes = new Set([
        'Propriétaire',
        'Administrateur',
        'Comptable',
        'Gestionnaire de ventes',
        'Caissier',
      ]);
      if (!session.isSuperuser && !rolesVentes.has(String(member.role || ''))) {
        res.status(403).json({ ok: false, detail: 'Accès refusé pour la caisse POS.' });
        return null;
      }
      if (comp.subscription && seed.estAbonnementVerrouille(comp.subscription)) {
        res.status(402).json(construireErreur402Abonnement(comp.subscription));
        return null;
      }
      comp.posSessions = Array.isArray(comp.posSessions) ? comp.posSessions : [];
      return { ws, seed, comp, member, session };
    };

    app.get('/api/v1/ventes/pos/sessions/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      res.json({ ok: true, results: ctx.comp.posSessions.slice(0, 50).map(projeterSessionCaisseSrv) });
    });

    app.get('/api/v1/ventes/pos/sessions/courante/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const uid = String(ctx.session.userId || '');
      const ouverte =
        ctx.comp.posSessions.find((s: any) => s?.status === 'ouverte' && String(s?.cashierId || '') === uid) ||
        null;
      res.json({
        ok: true,
        session: projeterSessionCaisseSrv(ouverte),
        sessions: ctx.comp.posSessions.slice(0, 25).map(projeterSessionCaisseSrv),
      });
    });

    app.post('/api/v1/ventes/pos/sessions/ouvrir/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const openingFloatCents = Math.round(Number(body.openingFloatCents ?? body.opening_float_cents ?? 0));
      if (!Number.isFinite(openingFloatCents) || openingFloatCents < 0) {
        res.status(400).json({ ok: false, detail: 'Le fond de caisse initial doit être positif ou nul.' });
        return;
      }
      const uid = String(ctx.session.userId || '');
      const registerIdRaw = String(body.registerId || body.register_id || '').trim();
      let registerObj: any = null;
      if (registerIdRaw) {
        registerObj = (ctx.comp.posRegisters || []).find(
          (r: any) => String(r?.id || '') === registerIdRaw && r?.isActive !== false
        );
        if (!registerObj) {
          res.status(404).json({ ok: false, detail: 'Poste de caisse introuvable ou inactif.' });
          return;
        }
      }
      const whId =
        body.warehouseId
          ? String(body.warehouseId).trim()
          : registerObj?.warehouseId
          ? String(registerObj.warehouseId)
          : null;
      const dejaOuverte = ctx.comp.posSessions.find(
        (s: any) =>
          s?.status === 'ouverte' &&
          String(s?.cashierId || '') === uid &&
          (registerObj
            ? String(s?.registerId || '') === String(registerObj.id)
            : !whId || String(s?.warehouseId || '') === whId)
      );
      if (dejaOuverte) {
        res.status(400).json({ ok: false, detail: 'Une session de caisse est déjà ouverte pour cet utilisateur.' });
        return;
      }
      const bankAccounts = Array.isArray(ctx.comp.bankAccounts) ? ctx.comp.bankAccounts : [];
      const bankIdRef = String(body.bankAccountId || registerObj?.bankAccountId || '').trim();
      const bankDef =
        (bankIdRef && bankAccounts.find((b: any) => String(b.id) === bankIdRef)) ||
        bankAccounts.find((b: any) => b.type === 'caisse') ||
        bankAccounts[0] ||
        null;
      const blindClose =
        body.blindClose !== undefined ? Boolean(body.blindClose) : Boolean(registerObj?.blindCloseDefault);
      const primaryCur = String(ctx.comp.settings?.primaryCurrency || 'USD').trim().toUpperCase().slice(0, 3);
      const balancesInit: Record<string, any> = {
        [primaryCur]: normaliserBalanceDeviseSrv({ openingFloatCents }),
      };
      if (body.openingFloatsByCurrency && typeof body.openingFloatsByCurrency === 'object') {
        for (const [ck, cv] of Object.entries(body.openingFloatsByCurrency)) {
          const curCode = String(ck || '').trim().toUpperCase().slice(0, 3);
          if (curCode.length === 3) {
            const vCts = Math.max(0, Math.round(Number(cv || 0) || 0));
            balancesInit[curCode] = normaliserBalanceDeviseSrv({ openingFloatCents: vCts });
          }
        }
      }
      const nowIso = new Date().toISOString();
      const cashierName = String(ctx.session.userName || ctx.member.name || 'Caissier').slice(0, 120);
      const nouvelle = {
        id: ctx.seed.identifiantSuivantMoteur('possess'),
        cashierId: uid,
        cashierName,
        registerId: registerObj ? String(registerObj.id) : null,
        registerName: registerObj ? String(registerObj.name || '') : '',
        blindClose,
        bankAccountId: bankDef ? String(bankDef.id) : null,
        warehouseId: whId,
        status: 'ouverte' as const,
        openedAt: nowIso,
        closedAt: null,
        openingFloatCents,
        expectedCashCents: openingFloatCents,
        countedCashCents: null,
        varianceCents: 0,
        cashSalesCents: 0,
        otherSalesCents: 0,
        refundsCashCents: 0,
        cashInCents: 0,
        cashOutCents: 0,
        cashTransfersOutCents: 0,
        cashTransfersInCents: 0,
        balancesByCurrency: balancesInit,
        ticketsCount: 0,
        notes: String(body.notes || '').trim().slice(0, 500),
        varianceJournalEntryId: null,
        createdAt: nowIso,
      };
      ctx.comp.posSessions.unshift(nouvelle);
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: uid,
        userName: cashierName,
        userRole: ctx.member.role,
        action: 'création',
        entityType: 'Session caisse POS',
        entityId: nouvelle.id,
        entityLabel: `Ouverture ${registerObj ? registerObj.name : cashierName}`,
        afterSummary: `Fond initial ${(openingFloatCents / 100).toFixed(2)} ${primaryCur}${blindClose ? ' (clôture aveugle)' : ''}`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, session: projeterSessionCaisseSrv(nouvelle) });
    });

    app.post('/api/v1/ventes/pos/sessions/:id/cloturer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const sid = String(req.params.id || '').trim();
      const posSession = ctx.comp.posSessions.find((s: any) => String(s?.id || '') === sid);
      if (!posSession) {
        res.status(404).json({ ok: false, detail: 'Session de caisse introuvable.' });
        return;
      }
      if (posSession.status !== 'ouverte') {
        res.status(400).json({ ok: false, detail: 'Cette session de caisse est déjà fermée.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const rawCounted = body.countedCashCents ?? body.counted_cash_cents;
      const countedCashCents = Number(rawCounted);
      if (rawCounted === undefined || rawCounted === null || !Number.isFinite(countedCashCents) || countedCashCents < 0) {
        res.status(400).json({ ok: false, detail: 'Le montant compté en caisse est requis (>= 0).' });
        return;
      }
      const countedFinal = Math.round(countedCashCents);
      const expectedCash = Number(posSession.expectedCashCents || 0);
      const varianceCents = countedFinal - expectedCash;
      const noteCloture = String(body.notes || '').trim().slice(0, 500);
      if (noteCloture) {
        posSession.notes = posSession.notes ? `${posSession.notes}\n${noteCloture}` : noteCloture;
      }
      const primaryCur = String(ctx.comp.settings?.primaryCurrency || 'USD').trim().toUpperCase().slice(0, 3);
      const balances =
        posSession.balancesByCurrency && typeof posSession.balancesByCurrency === 'object'
          ? { ...posSession.balancesByCurrency }
          : {};
      if (!(primaryCur in balances)) {
        balances[primaryCur] = normaliserBalanceDeviseSrv({ openingFloatCents: posSession.openingFloatCents });
      }
      const countedByCur =
        body.countedCashByCurrency && typeof body.countedCashByCurrency === 'object'
          ? body.countedCashByCurrency
          : {};
      for (const [curK, rawBal] of Object.entries(balances)) {
        const normB = normaliserBalanceDeviseSrv(rawBal);
        let cCur = normB.expectedCashCents;
        if (curK in countedByCur && countedByCur[curK] !== null && countedByCur[curK] !== undefined) {
          cCur = Math.max(0, Math.round(Number(countedByCur[curK] || 0)));
        } else if (curK === primaryCur) {
          cCur = countedFinal;
        }
        normB.countedCashCents = cCur;
        normB.varianceCents = cCur - Number(normB.expectedCashCents || 0);
        balances[curK] = normB;
      }
      posSession.balancesByCurrency = balances;

      const nowIso = new Date().toISOString();
      posSession.countedCashCents = countedFinal;
      posSession.varianceCents = varianceCents;
      posSession.status = 'fermée';
      posSession.closedAt = nowIso;

      let ecriture: any = null;
      if (varianceCents !== 0) {
        const accounts = Array.isArray(ctx.comp.accounts) ? ctx.comp.accounts : [];
        const bq = posSession.bankAccountId
          ? (ctx.comp.bankAccounts || []).find((b: any) => String(b.id) === String(posSession.bankAccountId))
          : null;
        const compteCaisse =
          (bq?.glAccountId && accounts.find((a: any) => String(a.id) === String(bq.glAccountId))) ||
          accounts.find((a: any) => ['1010', '5700', '5300', '1000'].includes(String(a?.code || ''))) ||
          accounts.find((a: any) => a?.type === 'Actif');
        const compteEcart =
          varianceCents < 0
            ? accounts.find((a: any) => ['6780', '6580', '6185', '6140', '6010'].includes(String(a?.code || ''))) ||
              accounts.find((a: any) => a?.type === 'Charge')
            : accounts.find((a: any) => ['7780', '7580', '7180', '4100', '7010'].includes(String(a?.code || ''))) ||
              accounts.find((a: any) => a?.type === 'Produit');
        if (compteCaisse && compteEcart) {
          const absVar = Math.abs(varianceCents);
          const debitAcc = varianceCents < 0 ? compteEcart : compteCaisse;
          const creditAcc = varianceCents < 0 ? compteCaisse : compteEcart;
          const libelle = varianceCents < 0 ? 'Manquant de caisse POS' : 'Excédent de caisse POS';
          const cashierName = String(ctx.session.userName || ctx.member.name || posSession.cashierName || 'Caissier');
          ecriture = {
            id: ctx.seed.identifiantSuivantMoteur('je'),
            entryNumber: `OD-Z-${nowIso.slice(0, 4)}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
            date: nowIso.slice(0, 10),
            journal: 'OD',
            reference: `Z-${String(posSession.id).slice(0, 8).toUpperCase()}`,
            memo: `${libelle} — ${cashierName}`,
            lines: [
              {
                id: ctx.seed.identifiantSuivantMoteur('jel'),
                accountId: String(debitAcc.id),
                accountCode: String(debitAcc.code || ''),
                accountName: String(debitAcc.name || ''),
                description: libelle,
                debitCents: absVar,
                creditCents: 0,
                currency: primaryCur,
              },
              {
                id: ctx.seed.identifiantSuivantMoteur('jel'),
                accountId: String(creditAcc.id),
                accountCode: String(creditAcc.code || ''),
                accountName: String(creditAcc.name || ''),
                description: libelle,
                debitCents: 0,
                creditCents: absVar,
                currency: primaryCur,
              },
            ],
            status: 'validée',
            sourceType: 'session_caisse',
            sourceId: posSession.id,
            createdBy: cashierName,
            createdAt: nowIso,
          };
          ctx.comp.journalEntries = Array.isArray(ctx.comp.journalEntries) ? ctx.comp.journalEntries : [];
          ctx.comp.journalEntries.unshift(ecriture);
          posSession.varianceJournalEntryId = ecriture.id;
        }
      }

      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: String(ctx.session.userId || ''),
        userName: String(ctx.session.userName || ctx.member.name || 'Caissier'),
        userRole: ctx.member.role,
        action: 'validation',
        entityType: 'Clôture caisse POS',
        entityId: posSession.id,
        entityLabel: `Clôture ${posSession.cashierName || posSession.id}`,
        afterSummary: `Attendu ${(expectedCash / 100).toFixed(2)}, compté ${(countedFinal / 100).toFixed(2)}, écart ${(varianceCents / 100).toFixed(2)}`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, session: projeterSessionCaisseSrv(posSession), journalEntry: ecriture });
    });

    app.post('/api/v1/ventes/pos/sessions/:id/reconcilier/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const rolesSupervision = new Set([
        'Propriétaire',
        'Administrateur',
        'Comptable',
        'Gestionnaire de ventes',
      ]);
      if (!ctx.session.isSuperuser && !rolesSupervision.has(String(ctx.member.role || ''))) {
        res.status(403).json({
          ok: false,
          detail: 'Seul un superviseur des ventes, comptable ou administrateur peut réconcilier une clôture Z.',
        });
        return;
      }
      const sid = String(req.params.id || '').trim();
      const posSession = (ctx.comp.posSessions || []).find((s: any) => String(s?.id || '') === sid);
      if (!posSession) {
        res.status(404).json({ ok: false, detail: 'Session de caisse introuvable.' });
        return;
      }
      if (posSession.status !== 'fermee') {
        res.status(400).json({ ok: false, detail: 'Seule une session clôturée peut être réconciliée.' });
        return;
      }
      if (posSession.reconciledAt) {
        res.status(400).json({ ok: false, detail: 'Cette clôture Z est déjà réconciliée.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const notes = String(body.notes || '').trim().slice(0, 500);
      const acteur = String(ctx.session.userName || ctx.member.name || 'Superviseur').trim().slice(0, 120);
      const nowIso = new Date().toISOString();
      posSession.reconciledAt = nowIso;
      posSession.reconciledByName = acteur;
      posSession.reconciledNotes = notes;
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: String(ctx.session.userId || ''),
        userName: acteur,
        userRole: ctx.member.role,
        action: 'validation',
        entityType: 'Réconciliation clôture Z',
        entityId: posSession.id,
        entityLabel: `Clôture ${posSession.registerName || posSession.cashierName || posSession.id}`,
        afterSummary: notes || 'Clôture Z validée par superviseur',
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, session: projeterSessionCaisseSrv(posSession) });
    });

    app.post('/api/v1/ventes/pos/tickets/:id/retour/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const docId = String(req.params.id || '').trim();
      const salesDocs = Array.isArray(ctx.comp.salesDocuments) ? ctx.comp.salesDocuments : [];
      const docOrig = salesDocs.find((d: any) => String(d?.id || '') === docId);
      if (!docOrig) {
        res.status(404).json({ ok: false, detail: 'Ticket POS introuvable.' });
        return;
      }
      if (docOrig.type !== 'recu_vente') {
        res.status(400).json({ ok: false, detail: "Seuls les reçus de vente POS peuvent faire l'objet d'un retour direct." });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const motif = String(body.reason || 'Retour article comptoir POS').trim().slice(0, 300);
      const methodesValides = new Set(['especes', 'carte', 'mobile_money', 'virement', 'cheque']);
      const methode = String(body.paymentMethod || docOrig.customFields?.paymentMethod || 'especes').trim().toLowerCase();
      if (!methodesValides.has(methode)) {
        res.status(400).json({ ok: false, detail: 'Mode de remboursement non supporté.' });
        return;
      }

      const retoursExistants = salesDocs.filter(
        (d: any) =>
          d?.type === 'note_credit' &&
          d?.status !== 'annulée' &&
          d?.customFields?.returnedFromDocId === docOrig.id
      );
      const dejaRetourneParLigne = new Map<string, number>();
      for (const retDoc of retoursExistants) {
        const mapLigne = retDoc?.customFields?.returnedByLineId;
        if (mapLigne && typeof mapLigne === 'object') {
          for (const [lid, qv] of Object.entries(mapLigne)) {
            dejaRetourneParLigne.set(lid, (dejaRetourneParLigne.get(lid) || 0) + (Number(qv) || 0));
          }
        }
      }

      const lignesOrig = Array.isArray(docOrig.lines) ? docOrig.lines : [];
      if (lignesOrig.length === 0) {
        res.status(400).json({ ok: false, detail: 'Ce ticket ne contient aucune ligne retournable.' });
        return;
      }
      const origParId = new Map<string, any>(lignesOrig.map((l: any) => [String(l.id), l]));
      const selection: Array<{ orig: any; qty: number }> = [];
      if (!Array.isArray(body.lines) || body.lines.length === 0) {
        for (const orig of lignesOrig) {
          const restant = Number(orig.quantity || 0) - (dejaRetourneParLigne.get(String(orig.id)) || 0);
          if (restant > 0.0001) selection.push({ orig, qty: restant });
        }
      } else {
        const cumul = new Map<string, number>();
        for (const item of body.lines) {
          const lid = String(item?.lineId || item?.id || '').trim();
          if (!origParId.has(lid)) {
            res.status(400).json({ ok: false, detail: `Ligne ${lid} absente du ticket d'origine.` });
            return;
          }
          const q = Number(item?.quantity);
          if (!Number.isFinite(q) || q <= 0) {
            res.status(400).json({ ok: false, detail: 'La quantité retournée doit être strictement positive.' });
            return;
          }
          cumul.set(lid, (cumul.get(lid) || 0) + q);
        }
        for (const [lid, q] of cumul.entries()) {
          const orig = origParId.get(lid)!;
          const restant = Number(orig.quantity || 0) - (dejaRetourneParLigne.get(lid) || 0);
          if (q > restant + 0.0001) {
            res.status(400).json({
              ok: false,
              detail: `Quantité retournée supérieure au restant sur « ${orig.description} » (${restant}).`,
            });
            return;
          }
          selection.push({ orig, qty: q });
        }
      }
      if (selection.length === 0) {
        res.status(400).json({ ok: false, detail: 'Toutes les lignes de ce ticket ont déjà été retournées.' });
        return;
      }

      const dateStrRaw = String(body.date || '').trim().slice(0, 10);
      const dateRetour = /^\d{4}-\d{2}-\d{2}$/.test(dateStrRaw) ? dateStrRaw : new Date().toISOString().slice(0, 10);
      const an = dateRetour.slice(0, 4);
      const motifNc = new RegExp(`^NC-${an}-(\\d+)$`);
      let maxNc = 0;
      for (const d of salesDocs) {
        const m = motifNc.exec(String(d?.number || ''));
        if (m) maxNc = Math.max(maxNc, Number(m[1]));
      }
      const numeroNc = `NC-${an}-${String(maxNc + 1).padStart(4, '0')}`;
      const nowIso = new Date().toISOString();
      const cashierName = String(ctx.session.userName || ctx.member.name || 'Caissier');
      const client = (ctx.comp.customers || []).find((c: any) => String(c.id) === String(docOrig.customerId));

      let retourHtCents = 0;
      let retourTaxCents = 0;
      let retourTotalCents = 0;
      let coutStockRetourCents = 0;
      let stockRestoredCount = 0;
      const returnedMap: Record<string, string> = {};
      ctx.comp.inventoryMovements = Array.isArray(ctx.comp.inventoryMovements) ? ctx.comp.inventoryMovements : [];

      const lignesNc = selection.map(({ orig, qty }) => {
        const qOrig = Number(orig.quantity || 1);
        const ratio = qOrig > 0 ? qty / qOrig : 1;
        const subRet = qty === qOrig ? Number(orig.subtotalCents || 0) : Math.round(Number(orig.subtotalCents || 0) * ratio);
        const taxRet = qty === qOrig ? Number(orig.taxCents || 0) : Math.round(Number(orig.taxCents || 0) * ratio);
        const totRet = subRet + taxRet;
        retourHtCents += subRet;
        retourTaxCents += taxRet;
        retourTotalCents += totRet;
        returnedMap[String(orig.id)] = String(qty);

        const prod = orig.productId
          ? (ctx.comp.products || []).find((p: any) => String(p.id) === String(orig.productId))
          : null;
        const variantIdRet =
          orig.variantId ||
          docOrig.customFields?.variantByLineId?.[String(orig.id)]?.variantId ||
          undefined;
        if (prod && prod.trackInventory && prod.type !== 'service') {
          const allocsLigne = docOrig.customFields?.batchByLineId?.[String(orig.id)];
          if (Array.isArray(allocsLigne)) {
            restaurerLotsSrv(ctx.comp, allocsLigne, ratio);
          }
          const coutUnit = Math.max(0, Math.round(Number(prod.purchaseCostCents || 0)));
          const coutLigne = Math.round(qty * coutUnit);
          coutStockRetourCents += coutLigne;
          if (variantIdRet && Array.isArray(prod.variants)) {
            let sumVar = 0;
            for (const v of prod.variants) {
              if (!v || typeof v !== 'object') continue;
              if (String(v.id || '') === String(variantIdRet)) {
                v.stockQty = Number(((Number(v.stockQty) || 0) + qty).toFixed(3));
              }
              sumVar += Number(v.stockQty) || 0;
            }
            prod.stockQty = Number(sumVar.toFixed(3));
          } else {
            prod.stockQty = Number(((Number(prod.stockQty) || 0) + qty).toFixed(3));
          }
          ctx.comp.inventoryMovements.unshift({
            id: ctx.seed.identifiantSuivantMoteur('mvt'),
            date: dateRetour,
            productId: prod.id,
            type: 'entrée',
            qty,
            unitCostCents: coutUnit,
            totalCostCents: coutLigne,
            reference: numeroNc,
            reason: `Retour POS ${docOrig.number} (${motif})`,
          });
          stockRestoredCount += 1;
        }
        return {
          id: ctx.seed.identifiantSuivantMoteur('line'),
          productId: orig.productId,
          ...(variantIdRet ? { variantId: variantIdRet, variantLabel: orig.variantLabel || '' } : {}),
          description: orig.description,
          quantity: qty,
          unitPriceCents: orig.unitPriceCents,
          discountPercent: orig.discountPercent || 0,
          taxRateId: orig.taxRateId || '',
          subtotalCents: subRet,
          taxCents: taxRet,
          totalCents: totRet,
        };
      });

      // Ajustement proportionnel des points de fidélité sur retour
      const cfDocOrig = docOrig.customFields || {};
      const loyaltyEarnedOrig = Math.max(0, Math.floor(Number(cfDocOrig.loyaltyPointsEarned || 0)));
      const loyaltyRedeemedOrig = Math.max(0, Math.floor(Number(cfDocOrig.loyaltyPointsRedeemed || 0)));
      let loyaltyReversed = 0;
      let loyaltyRestored = 0;
      if (client && String(client.code || '') !== 'CPT-POS' && Number(docOrig.totalCents || 0) > 0 && (loyaltyEarnedOrig > 0 || loyaltyRedeemedOrig > 0)) {
        const retRatio = retourTotalCents / Number(docOrig.totalCents);
        const alreadyRev = retoursExistants.reduce(
          (acc: number, r: any) => acc + Math.max(0, Math.floor(Number(r?.customFields?.loyaltyPointsReversed || 0))),
          0
        );
        const alreadyRes = retoursExistants.reduce(
          (acc: number, r: any) => acc + Math.max(0, Math.floor(Number(r?.customFields?.loyaltyPointsRestored || 0))),
          0
        );
        if (loyaltyEarnedOrig > 0) {
          loyaltyReversed = Math.min(Math.max(0, loyaltyEarnedOrig - alreadyRev), Math.round(loyaltyEarnedOrig * retRatio));
        }
        if (loyaltyRedeemedOrig > 0) {
          loyaltyRestored = Math.min(Math.max(0, loyaltyRedeemedOrig - alreadyRes), Math.round(loyaltyRedeemedOrig * retRatio));
        }
        if (loyaltyReversed > 0 || loyaltyRestored > 0) {
          client.loyaltyPoints = Math.max(0, Math.floor(Number(client.loyaltyPoints || 0)) - loyaltyReversed + loyaltyRestored);
        }
      }

      const docRetourId = ctx.seed.identifiantSuivantMoteur('doc');
      const bankAccounts = Array.isArray(ctx.comp.bankAccounts) ? ctx.comp.bankAccounts : [];
      const typePref = methode === 'especes' ? 'caisse' : methode === 'mobile_money' ? 'mobile_money' : 'courant';
      const bankAccount =
        (body.bankAccountId && bankAccounts.find((b: any) => String(b.id) === String(body.bankAccountId))) ||
        bankAccounts.find((b: any) => b.type === typePref) ||
        bankAccounts[0] ||
        null;
      const bankAccountId = String(bankAccount?.id || 'cash_default');

      const primaryDeviseRet = String(ctx.comp.settings?.primaryCurrency || 'USD').toUpperCase().slice(0, 3);
      const docDeviseRet = String(docOrig.currency || primaryDeviseRet).toUpperCase().slice(0, 3);
      const fxRetBase = docDeviseRet === primaryDeviseRet ? 1 : Math.max(0.000001, Number(docOrig.exchangeRate || 1) || 1);
      const retourTaxBase = docDeviseRet === primaryDeviseRet ? retourTaxCents : Math.round(retourTaxCents * fxRetBase);
      const retourTotalBase = docDeviseRet === primaryDeviseRet ? retourTotalCents : Math.round(retourTotalCents * fxRetBase);
      const retourHtBase = docDeviseRet === primaryDeviseRet ? retourHtCents : Math.max(0, retourTotalBase - retourTaxBase);

      let entryId: string | undefined;
      if (retourTotalCents > 0) {
        const accounts = Array.isArray(ctx.comp.accounts) ? ctx.comp.accounts : [];
        const accTreso =
          (bankAccount?.glAccountId && accounts.find((a: any) => String(a.id) === String(bankAccount.glAccountId))) ||
          accounts.find((a: any) =>
            (methode === 'especes' ? ['1010', '5700', '5300', '1000'] : ['1100', '1020', '5120', '5200', '1010']).includes(
              String(a?.code || '')
            )
          ) ||
          accounts.find((a: any) => a?.type === 'Actif');
        const accVentes =
          accounts.find((a: any) => ['4100', '7010', '7000', '4000'].includes(String(a?.code || ''))) ||
          accounts.find((a: any) => a?.type === 'Produit');
        const accTaxes = accounts.find((a: any) => ['2410', '4457', '4430', '2200'].includes(String(a?.code || '')));
        if (accTreso && accVentes) {
          const jeLines: any[] = [];
          const debitVentes = retourTaxBase > 0 && accTaxes ? retourHtBase : retourTotalBase;
          if (debitVentes > 0) {
            jeLines.push({
              id: ctx.seed.identifiantSuivantMoteur('jel'),
              accountId: String(accVentes.id),
              accountCode: String(accVentes.code || ''),
              accountName: String(accVentes.name || 'Ventes'),
              description: `Retour ventes POS ${docOrig.number}`,
              debitCents: debitVentes,
              creditCents: 0,
              currency: primaryDeviseRet,
              contactId: docOrig.customerId,
              contactName: client?.name || 'Client comptoir',
            });
          }
          if (retourTaxBase > 0 && accTaxes) {
            jeLines.push({
              id: ctx.seed.identifiantSuivantMoteur('jel'),
              accountId: String(accTaxes.id),
              accountCode: String(accTaxes.code || ''),
              accountName: String(accTaxes.name || 'Taxes collectées'),
              description: `Régularisation taxe retour ${docOrig.number}`,
              debitCents: retourTaxBase,
              creditCents: 0,
              currency: primaryDeviseRet,
            });
          }
          jeLines.push({
            id: ctx.seed.identifiantSuivantMoteur('jel'),
            accountId: String(accTreso.id),
            accountCode: String(accTreso.code || ''),
            accountName: String(accTreso.name || 'Caisse / Banque'),
            description: `Remboursement POS ${numeroNc}`,
            debitCents: 0,
            creditCents: retourTotalBase,
            currency: primaryDeviseRet,
          });
          if (coutStockRetourCents > 0) {
            const accStk = accounts.find((a: any) => ['1300', '1400', '3100', '3700'].includes(String(a?.code || '')));
            const accCmv = accounts.find((a: any) => ['5100', '6010', '6031', '5000'].includes(String(a?.code || '')));
            if (accStk && accCmv) {
              jeLines.push(
                {
                  id: ctx.seed.identifiantSuivantMoteur('jel'),
                  accountId: String(accStk.id),
                  accountCode: String(accStk.code || ''),
                  accountName: String(accStk.name || 'Stocks'),
                  description: `Réintégration stock ${numeroNc}`,
                  debitCents: coutStockRetourCents,
                  creditCents: 0,
                  currency: primaryDeviseRet,
                },
                {
                  id: ctx.seed.identifiantSuivantMoteur('jel'),
                  accountId: String(accCmv.id),
                  accountCode: String(accCmv.code || ''),
                  accountName: String(accCmv.name || 'Coût des ventes'),
                  description: `Annulation CMV ${numeroNc}`,
                  debitCents: 0,
                  creditCents: coutStockRetourCents,
                  currency: primaryDeviseRet,
                }
              );
            }
          }
          entryId = ctx.seed.identifiantSuivantMoteur('je');
          ctx.comp.journalEntries = Array.isArray(ctx.comp.journalEntries) ? ctx.comp.journalEntries : [];
          ctx.comp.journalEntries.unshift({
            id: entryId,
            entryNumber: `VE-RET-${numeroNc}`,
            date: dateRetour,
            journal: 'VE',
            reference: numeroNc,
            memo: `Retour POS sur ${docOrig.number} (${motif})`,
            lines: jeLines,
            status: 'validée',
            sourceType: 'document_vente',
            sourceId: docRetourId,
            createdBy: cashierName,
            createdAt: nowIso,
          });
        }

        ctx.comp.bankTransactions = Array.isArray(ctx.comp.bankTransactions) ? ctx.comp.bankTransactions : [];
        ctx.comp.bankTransactions.unshift({
          id: ctx.seed.identifiantSuivantMoteur('btx'),
          bankAccountId,
          date: dateRetour,
          description: `Remboursement POS ${numeroNc} (sur ${docOrig.number})`,
          payeeName: client?.name || 'Client au comptoir',
          amountCents: -retourTotalCents,
          currency: docDeviseRet,
          status: 'catégorisée',
          matchedDocId: docRetourId,
          matchedDocType: 'note_credit',
          journalEntryId: entryId,
          reference: numeroNc,
        });
      }

      const creditNote = {
        id: docRetourId,
        type: 'note_credit',
        number: numeroNc,
        customerId: docOrig.customerId,
        date: dateRetour,
        dueDate: dateRetour,
        currency: docDeviseRet,
        exchangeRate: fxRetBase,
        lines: lignesNc,
        subtotalCents: retourHtCents,
        discountTotalCents: 0,
        taxTotalCents: retourTaxCents,
        withholdingCents: 0,
        shippingCents: 0,
        depositAppliedCents: 0,
        totalCents: retourTotalCents,
        paidCents: retourTotalCents,
        status: 'payée',
        convertedFromId: docOrig.id,
        notes: `Retour POS sur ${docOrig.number} — ${motif}`,
        templateStyle: 'minimal',
        customFields: {
          isPosReturn: 'true',
          returnedFromDocId: docOrig.id,
          returnedFromNumber: docOrig.number,
          returnedByLineId: returnedMap,
          paymentMethod: methode,
          reason: motif,
          cashierName,
          ...(loyaltyReversed > 0 ? { loyaltyPointsReversed: String(loyaltyReversed) } : {}),
          ...(loyaltyRestored > 0 ? { loyaltyPointsRestored: String(loyaltyRestored) } : {}),
        },
        journalEntryId: entryId,
        createdAt: nowIso,
      };
      ctx.comp.salesDocuments.unshift(creditNote);

      let sessionMaj: any = null;
      if (methode === 'especes' && retourTotalCents > 0) {
        const origSid = docOrig.customFields?.sessionId;
        sessionMaj =
          (origSid && ctx.comp.posSessions.find((s: any) => String(s?.id || '') === String(origSid) && s?.status === 'ouverte')) ||
          ctx.comp.posSessions.find((s: any) => s?.status === 'ouverte' && String(s?.cashierId || '') === String(ctx.session.userId)) ||
          ctx.comp.posSessions.find((s: any) => s?.status === 'ouverte') ||
          null;
        if (sessionMaj) {
          sessionMaj.refundsCashCents = Number(sessionMaj.refundsCashCents || 0) + retourTotalBase;
          sessionMaj.expectedCashCents = Number(sessionMaj.expectedCashCents || 0) - retourTotalBase;
          appliquerDeltaBalanceSessionSrv(sessionMaj, docDeviseRet, { refundsCashCents: retourTotalCents });
        }
      }

      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: String(ctx.session.userId || ''),
        userName: cashierName,
        userRole: ctx.member.role,
        action: 'extourne',
        entityType: 'Retour POS',
        entityId: docRetourId,
        entityLabel: numeroNc,
        afterSummary: `Retour sur ${docOrig.number} (${(retourTotalCents / 100).toFixed(2)} ${creditNote.currency})`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({
        ok: true,
        creditNote,
        totalRefundedCents: retourTotalCents,
        stockRestoredCount,
        loyaltyPointsReversed: loyaltyReversed,
        loyaltyPointsRestored: loyaltyRestored,
        session: projeterSessionCaisseSrv(sessionMaj),
      });
    });

    // Annulation directe d'un ticket POS (supervision requise : hors Caissier)
    app.post('/api/v1/ventes/pos/tickets/:id/annuler/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const rolesSupervision = new Set([
        'Propriétaire',
        'Administrateur',
        'Comptable',
        'Gestionnaire de ventes',
      ]);
      if (!ctx.session.isSuperuser && !rolesSupervision.has(String(ctx.member.role || ''))) {
        res.status(403).json({
          ok: false,
          detail: "Accès refusé : seuls les responsables des ventes, comptables et administrateurs peuvent annuler un ticket.",
        });
        return;
      }
      const docId = String(req.params.id || '').trim();
      const salesDocs = Array.isArray(ctx.comp.salesDocuments) ? ctx.comp.salesDocuments : [];
      const docOrig = salesDocs.find((d: any) => String(d?.id || '') === docId);
      if (!docOrig) {
        res.status(404).json({ ok: false, detail: 'Ticket POS introuvable.' });
        return;
      }
      if (docOrig.type !== 'recu_vente') {
        res.status(400).json({ ok: false, detail: "Seuls les reçus de vente POS peuvent être annulés directement." });
        return;
      }
      if (docOrig.status === 'annulée') {
        res.status(400).json({ ok: false, detail: 'Ce ticket est déjà annulé.' });
        return;
      }
      const retourLie = salesDocs.find(
        (d: any) =>
          d?.type === 'note_credit' &&
          d?.status !== 'annulée' &&
          (d?.convertedFromId === docOrig.id || d?.customFields?.returnedFromDocId === docOrig.id)
      );
      if (retourLie) {
        res.status(400).json({
          ok: false,
          detail: `Impossible d'annuler ce ticket : un retour (${retourLie.number}) y est déjà rattaché.`,
        });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const reason = String(body.reason || 'Annulation directe ticket POS').trim().slice(0, 300) || 'Annulation directe ticket POS';
      const nowIso = new Date().toISOString();
      const dateAnnul = nowIso.slice(0, 10);
      const actorName = String(ctx.session.userName || ctx.member.name || 'Responsable');

      // Réintégration du stock, lots & variantes
      ctx.comp.inventoryMovements = Array.isArray(ctx.comp.inventoryMovements) ? ctx.comp.inventoryMovements : [];
      for (const l of docOrig.lines || []) {
        const prod = l?.productId
          ? (ctx.comp.products || []).find((p: any) => String(p.id) === String(l.productId))
          : null;
        if (!prod || !prod.trackInventory || prod.type === 'service') continue;
        const qty = Number(l.quantity || 0);
        if (qty <= 0) continue;
        const allocsLigne = docOrig.customFields?.batchByLineId?.[String(l.id)];
        if (Array.isArray(allocsLigne)) {
          restaurerLotsSrv(ctx.comp, allocsLigne, 1);
        }
        const unitCost = Math.max(0, Math.round(Number(prod.purchaseCostCents || 0)));
        const variantIdAnnul =
          l.variantId || docOrig.customFields?.variantByLineId?.[String(l.id)]?.variantId;
        if (variantIdAnnul && Array.isArray(prod.variants)) {
          let sumVar = 0;
          for (const v of prod.variants) {
            if (!v || typeof v !== 'object') continue;
            if (String(v.id || '') === String(variantIdAnnul)) {
              v.stockQty = Number(((Number(v.stockQty) || 0) + qty).toFixed(3));
            }
            sumVar += Number(v.stockQty) || 0;
          }
          prod.stockQty = Number(sumVar.toFixed(3));
        } else {
          prod.stockQty = Number(((Number(prod.stockQty) || 0) + qty).toFixed(3));
        }
        ctx.comp.inventoryMovements.unshift({
          id: ctx.seed.identifiantSuivantMoteur('mvt'),
          date: dateAnnul,
          productId: prod.id,
          type: 'entrée',
          qty,
          unitCostCents: unitCost,
          totalCostCents: Math.round(qty * unitCost),
          reference: `ANN-${docOrig.number}`,
          reason: `Annulation POS ${docOrig.number} (${reason})`,
        });
      }

      // Contre-passation comptable équilibrée si écriture d'origine présente
      if (docOrig.journalEntryId) {
        const jeOrig = (ctx.comp.journalEntries || []).find(
          (j: any) => String(j?.id || '') === String(docOrig.journalEntryId)
        );
        if (jeOrig && Array.isArray(jeOrig.lines) && jeOrig.lines.length > 0) {
          const revId = ctx.seed.identifiantSuivantMoteur('je');
          ctx.comp.journalEntries.unshift({
            id: revId,
            entryNumber: `OD-ANN-${docOrig.number}`,
            date: dateAnnul,
            journal: 'OD',
            reference: docOrig.number,
            memo: `Annulation ticket POS ${docOrig.number} (${reason})`,
            lines: jeOrig.lines.map((jl: any) => ({
              id: ctx.seed.identifiantSuivantMoteur('jel'),
              accountId: jl.accountId,
              accountCode: jl.accountCode,
              accountName: jl.accountName,
              description: `Extourne ${jl.description || docOrig.number}`,
              debitCents: Number(jl.creditCents || 0),
              creditCents: Number(jl.debitCents || 0),
              currency: jl.currency || docOrig.currency,
              contactId: jl.contactId,
              contactName: jl.contactName,
            })),
            status: 'validée',
            reversesEntryId: jeOrig.id,
            sourceType: 'extourne_pos',
            sourceId: docOrig.id,
            createdBy: actorName,
            createdAt: nowIso,
          });
          jeOrig.reversedById = revId;
        }
      }

      // Restauration/annulation des points de fidélité
      const cfOrigAnn = docOrig.customFields || {};
      const loyaltyEarnedAnn = Math.max(0, Math.floor(Number(cfOrigAnn.loyaltyPointsEarned || 0)));
      const loyaltyRedeemedAnn = Math.max(0, Math.floor(Number(cfOrigAnn.loyaltyPointsRedeemed || 0)));
      if (loyaltyEarnedAnn > 0 || loyaltyRedeemedAnn > 0) {
        const cliAnn = (ctx.comp.customers || []).find((c: any) => String(c.id) === String(docOrig.customerId));
        if (cliAnn && String(cliAnn.code || '') !== 'CPT-POS') {
          cliAnn.loyaltyPoints = Math.max(0, Math.floor(Number(cliAnn.loyaltyPoints || 0)) - loyaltyEarnedAnn + loyaltyRedeemedAnn);
        }
      }

      // Mise à jour session de caisse si encore ouverte
      let sessionMaj: any = null;
      const origSid = docOrig.customFields?.sessionId;
      if (origSid) {
        sessionMaj = ctx.comp.posSessions.find(
          (s: any) => String(s?.id || '') === String(origSid) && s?.status === 'ouverte'
        );
      }
      if (sessionMaj) {
        const primaryDevAnn = String(ctx.comp.settings?.primaryCurrency || 'USD').toUpperCase().slice(0, 3);
        const docDevAnn = String(docOrig.currency || primaryDevAnn).toUpperCase().slice(0, 3);
        const fxAnn = docDevAnn === primaryDevAnn ? 1 : Math.max(0.000001, Number(docOrig.exchangeRate || 1) || 1);
        let cashPaidTx = 0;
        let otherPaidTx = 0;
        let paymentsParsed: any[] = [];
        try {
          const rawPay = docOrig.customFields?.payments;
          paymentsParsed = typeof rawPay === 'string' ? JSON.parse(rawPay) : Array.isArray(rawPay) ? rawPay : [];
        } catch {
          paymentsParsed = [];
        }
        if (paymentsParsed.length > 0) {
          const changeDueOrig = Number(docOrig.customFields?.changeDueCents || 0);
          let cashRaw = 0;
          for (const pItem of paymentsParsed) {
            const amtP = Number(pItem?.amountCents || 0);
            const netOrigP = Number(pItem?.netOrigAmountCents ?? pItem?.originalAmountCents ?? amtP);
            const curP = String(pItem?.currency || docDevAnn).toUpperCase().slice(0, 3);
            if (pItem?.method === 'especes') {
              cashRaw += amtP;
              if (netOrigP > 0) appliquerDeltaBalanceSessionSrv(sessionMaj, curP, { cashSalesCents: -netOrigP });
            } else if (pItem?.method && pItem.method !== 'credit_client') {
              otherPaidTx += amtP;
              if (netOrigP > 0) appliquerDeltaBalanceSessionSrv(sessionMaj, curP, { otherSalesCents: -netOrigP });
            }
          }
          cashPaidTx = Math.max(0, cashRaw - changeDueOrig);
        } else {
          const mOrig = String(docOrig.customFields?.paymentMethod || 'especes');
          if (mOrig === 'especes') {
            cashPaidTx = Number(docOrig.paidCents || 0);
            appliquerDeltaBalanceSessionSrv(sessionMaj, docDevAnn, { cashSalesCents: -cashPaidTx });
          } else if (mOrig !== 'credit_client') {
            otherPaidTx = Number(docOrig.paidCents || 0);
            appliquerDeltaBalanceSessionSrv(sessionMaj, docDevAnn, { otherSalesCents: -otherPaidTx });
          }
        }
        const cashPaidBase = docDevAnn === primaryDevAnn ? cashPaidTx : Math.round(cashPaidTx * fxAnn);
        const otherPaidBase = docDevAnn === primaryDevAnn ? otherPaidTx : Math.round(otherPaidTx * fxAnn);
        sessionMaj.ticketsCount = Math.max(0, Number(sessionMaj.ticketsCount || 0) - 1);
        sessionMaj.cashSalesCents = Math.max(0, Number(sessionMaj.cashSalesCents || 0) - cashPaidBase);
        sessionMaj.expectedCashCents = Number(sessionMaj.expectedCashCents || 0) - cashPaidBase;
        sessionMaj.otherSalesCents = Math.max(0, Number(sessionMaj.otherSalesCents || 0) - otherPaidBase);
      }

      docOrig.status = 'annulée';
      docOrig.customFields = {
        ...(docOrig.customFields || {}),
        voidedAt: nowIso,
        voidedBy: actorName,
        voidReason: reason,
      };

      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: String(ctx.session.userId || ''),
        userName: actorName,
        userRole: ctx.member.role,
        action: 'extourne',
        entityType: 'Annulation ticket POS',
        entityId: docOrig.id,
        entityLabel: docOrig.number,
        afterSummary: `Annulation directe ${docOrig.number} (${reason})`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, receiptNumber: docOrig.number, session: projeterSessionCaisseSrv(sessionMaj) });
    });

    // Mouvements de caisse en session (entrée de fonds, sortie coffre, transfert inter-caisses)
    app.get('/api/v1/ventes/pos/mouvements/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const list = Array.isArray(ctx.comp.posCashMovements) ? ctx.comp.posCashMovements : [];
      const sid = String(req.query.sessionId || '').trim();
      const filtered = sid
        ? list.filter((m: any) => String(m?.sessionId || '') === sid || String(m?.targetSessionId || '') === sid)
        : list;
      res.json({ ok: true, results: filtered.slice(0, 100) });
    });

    app.post('/api/v1/ventes/pos/mouvements/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const sid = String(body.sessionId || '').trim();
      const typeMvt = String(body.type || '').trim().toLowerCase();
      if (!['entree', 'sortie', 'transfert'].includes(typeMvt)) {
        res.status(400).json({ ok: false, detail: 'Type de mouvement de caisse invalide.' });
        return;
      }
      const amountCents = Math.round(Number(body.amountCents || 0));
      if (!Number.isFinite(amountCents) || amountCents <= 0) {
        res.status(400).json({ ok: false, detail: 'Le montant du mouvement doit être strictement positif.' });
        return;
      }
      const reason = String(body.reason || '').trim().slice(0, 300);
      if (reason.length < 3) {
        res.status(400).json({ ok: false, detail: 'Un motif d’au moins 3 caractères est obligatoire.' });
        return;
      }
      const sourceSession = ctx.comp.posSessions.find(
        (s: any) => String(s?.id || '') === sid && s?.status === 'ouverte'
      );
      if (!sourceSession) {
        res.status(404).json({ ok: false, detail: 'Session de caisse source introuvable ou fermée.' });
        return;
      }
      const primaryDevise = String(ctx.comp.settings?.primaryCurrency || 'USD').toUpperCase().slice(0, 3);
      const devise = (String(body.currency || primaryDevise).trim().toUpperCase().slice(0, 3)) || primaryDevise;
      let fxMvt = 1;
      if (devise !== primaryDevise) {
        const foundFx = (ctx.comp.exchangeRates || []).find(
          (r: any) => String(r?.currency || '').trim().toUpperCase() === devise
        );
        fxMvt = foundFx ? Number(foundFx.rateToBase || 0) : 0;
        if (!Number.isFinite(fxMvt) || fxMvt <= 0) {
          res.status(400).json({ ok: false, detail: `Taux de change introuvable pour ${devise}.` });
          return;
        }
      }
      const amountBaseCents = devise === primaryDevise ? amountCents : Math.round(amountCents * fxMvt);

      if (typeMvt === 'sortie' || typeMvt === 'transfert') {
        const balCur = normaliserBalanceDeviseSrv((sourceSession.balancesByCurrency || {})[devise]);
        if (devise === primaryDevise && Number(sourceSession.expectedCashCents || 0) < amountBaseCents) {
          res.status(400).json({
            ok: false,
            detail: 'Solde théorique en caisse insuffisant pour effectuer cette sortie ou ce transfert.',
          });
          return;
        }
        if (
          devise !== primaryDevise &&
          Number(balCur.expectedCashCents || 0) < amountCents &&
          Number(sourceSession.expectedCashCents || 0) < amountBaseCents
        ) {
          res.status(400).json({
            ok: false,
            detail: `Solde théorique en ${devise} insuffisant pour effectuer cette sortie ou ce transfert.`,
          });
          return;
        }
      }
      let targetSession: any = null;
      const targetSid = String(body.targetSessionId || '').trim();
      if (typeMvt === 'transfert') {
        if (!targetSid || targetSid === sid) {
          res.status(400).json({ ok: false, detail: 'Sélectionnez une autre caisse ouverte destinataire.' });
          return;
        }
        targetSession = ctx.comp.posSessions.find(
          (s: any) => String(s?.id || '') === targetSid && s?.status === 'ouverte'
        );
        if (!targetSession) {
          res.status(404).json({ ok: false, detail: 'Caisse destinataire introuvable ou fermée.' });
          return;
        }
      }

      if (typeMvt === 'entree') {
        sourceSession.cashInCents = Number(sourceSession.cashInCents || 0) + amountBaseCents;
        sourceSession.expectedCashCents = Number(sourceSession.expectedCashCents || 0) + amountBaseCents;
        appliquerDeltaBalanceSessionSrv(sourceSession, devise, { cashInCents: amountCents });
      } else if (typeMvt === 'sortie') {
        sourceSession.cashOutCents = Number(sourceSession.cashOutCents || 0) + amountBaseCents;
        sourceSession.expectedCashCents = Number(sourceSession.expectedCashCents || 0) - amountBaseCents;
        appliquerDeltaBalanceSessionSrv(sourceSession, devise, { cashOutCents: amountCents });
      } else if (typeMvt === 'transfert' && targetSession) {
        sourceSession.cashTransfersOutCents = Number(sourceSession.cashTransfersOutCents || 0) + amountBaseCents;
        sourceSession.expectedCashCents = Number(sourceSession.expectedCashCents || 0) - amountBaseCents;
        appliquerDeltaBalanceSessionSrv(sourceSession, devise, { cashTransfersOutCents: amountCents });
        targetSession.cashTransfersInCents = Number(targetSession.cashTransfersInCents || 0) + amountBaseCents;
        targetSession.expectedCashCents = Number(targetSession.expectedCashCents || 0) + amountBaseCents;
        appliquerDeltaBalanceSessionSrv(targetSession, devise, { cashTransfersInCents: amountCents });
      }

      const nowIso = new Date().toISOString();
      const cashierName = String(ctx.session.userName || ctx.member.name || 'Caissier');
      const movement = {
        id: ctx.seed.identifiantSuivantMoteur('posmvt'),
        sessionId: sourceSession.id,
        targetSessionId: targetSession ? targetSession.id : null,
        type: typeMvt,
        amountCents,
        currency: devise,
        reason,
        reference: String(body.reference || '').trim().slice(0, 80) || undefined,
        cashierId: String(ctx.session.userId || ''),
        cashierName,
        createdAt: nowIso,
      };
      ctx.comp.posCashMovements = Array.isArray(ctx.comp.posCashMovements) ? ctx.comp.posCashMovements : [];
      ctx.comp.posCashMovements.unshift(movement);

      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: String(ctx.session.userId || ''),
        userName: cashierName,
        userRole: ctx.member.role,
        action: 'création',
        entityType: 'Mouvement caisse POS',
        entityId: movement.id,
        entityLabel: `${typeMvt.toUpperCase()} ${(amountCents / 100).toFixed(2)} ${devise}`,
        afterSummary: `${reason}${targetSession ? ` -> ${targetSession.cashierName}` : ''}`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, movement, session: projeterSessionCaisseSrv(sourceSession) });
    });

    // Promotions POS (codes promotionnels)
    app.get('/api/v1/ventes/pos/promotions/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const promos = Array.isArray(ctx.comp.posPromotions) ? ctx.comp.posPromotions : [];
      res.json({ ok: true, results: promos });
    });

    app.post('/api/v1/ventes/pos/promotions/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const rolesSupervision = new Set([
        'Propriétaire',
        'Administrateur',
        'Comptable',
        'Gestionnaire de ventes',
      ]);
      if (!ctx.session.isSuperuser && !rolesSupervision.has(String(ctx.member.role || ''))) {
        res.status(403).json({
          ok: false,
          detail: 'Accès refusé : seuls les responsables des ventes, comptables et administrateurs peuvent gérer les promotions.',
        });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 40);
      const name = String(body.name || code).trim().slice(0, 120);
      const promoType = String(body.type || 'PERCENTAGE').trim().toUpperCase();
      if (code.length < 2) {
        res.status(400).json({ ok: false, detail: 'Le code promotionnel doit contenir au moins 2 caractères alphanumériques.' });
        return;
      }
      if (!['PERCENTAGE', 'FIXED_AMOUNT'].includes(promoType)) {
        res.status(400).json({ ok: false, detail: 'Type de promotion invalide.' });
        return;
      }
      const value = Number(body.value || 0);
      if (!Number.isFinite(value) || value <= 0 || (promoType === 'PERCENTAGE' && value > 100)) {
        res.status(400).json({ ok: false, detail: 'Valeur de promotion invalide.' });
        return;
      }
      const minSubtotalCents = Math.max(0, Math.round(Number(body.minSubtotalCents || 0)));
      const devisePromo = String(body.currency || ctx.comp.settings?.primaryCurrency || 'USD').trim().toUpperCase().slice(0, 3);
      const validFrom = body.validFrom ? String(body.validFrom).trim().slice(0, 10) : null;
      const validTo = body.validTo ? String(body.validTo).trim().slice(0, 10) : null;

      ctx.comp.posPromotions = Array.isArray(ctx.comp.posPromotions) ? ctx.comp.posPromotions : [];
      const reqId = String(body.id || '').trim();
      const idx = reqId
        ? ctx.comp.posPromotions.findIndex((pr: any) => String(pr?.id || '') === reqId)
        : ctx.comp.posPromotions.findIndex((pr: any) => String(pr?.code || '').toUpperCase() === code);
      const conflitCode = ctx.comp.posPromotions.find(
        (pr: any, i: number) => i !== idx && String(pr?.code || '').toUpperCase() === code
      );
      if (conflitCode) {
        res.status(409).json({ ok: false, detail: `Le code promotionnel « ${code} » existe déjà.` });
        return;
      }
      const nowIso = new Date().toISOString();
      const existant = idx >= 0 ? ctx.comp.posPromotions[idx] : null;
      const promoObj = {
        id: existant?.id || reqId || ctx.seed.identifiantSuivantMoteur('promo'),
        code,
        name: name || code,
        type: promoType as 'PERCENTAGE' | 'FIXED_AMOUNT',
        value: promoType === 'PERCENTAGE' ? Number(value.toFixed(2)) : Math.round(value),
        currency: devisePromo,
        minSubtotalCents,
        validFrom,
        validTo,
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
        createdAt: existant?.createdAt || nowIso,
      };
      if (idx >= 0) ctx.comp.posPromotions[idx] = promoObj;
      else ctx.comp.posPromotions.unshift(promoObj);

      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: String(ctx.session.userId || ''),
        userName: String(ctx.session.userName || ctx.member.name || 'Responsable'),
        userRole: ctx.member.role,
        action: idx >= 0 ? 'modification' : 'création',
        entityType: 'Promotion POS',
        entityId: promoObj.id,
        entityLabel: promoObj.code,
        afterSummary: `${promoObj.code} (${promoObj.type === 'PERCENTAGE' ? `${promoObj.value}%` : `${(promoObj.value / 100).toFixed(2)} ${promoObj.currency}`})`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(idx >= 0 ? 200 : 201).json({ ok: true, promotion: promoObj });
    });

    app.delete('/api/v1/ventes/pos/promotions/:id/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const rolesSupervision = new Set([
        'Propriétaire',
        'Administrateur',
        'Comptable',
        'Gestionnaire de ventes',
      ]);
      if (!ctx.session.isSuperuser && !rolesSupervision.has(String(ctx.member.role || ''))) {
        res.status(403).json({
          ok: false,
          detail: 'Accès refusé : seuls les responsables des ventes, comptables et administrateurs peuvent supprimer des promotions.',
        });
        return;
      }
      const targetId = decodeURIComponent(String(req.params.id || '')).trim();
      ctx.comp.posPromotions = Array.isArray(ctx.comp.posPromotions) ? ctx.comp.posPromotions : [];
      const idx = ctx.comp.posPromotions.findIndex((pr: any) => String(pr?.id || '') === targetId);
      if (idx < 0) {
        res.status(404).json({ ok: false, detail: 'Promotion POS introuvable.' });
        return;
      }
      const [supprimee] = ctx.comp.posPromotions.splice(idx, 1);
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: String(ctx.session.userId || ''),
        userName: String(ctx.session.userName || ctx.member.name || 'Responsable'),
        userRole: ctx.member.role,
        action: 'suppression',
        entityType: 'Promotion POS',
        entityId: String(supprimee?.id || targetId),
        entityLabel: String(supprimee?.code || targetId),
        afterSummary: `Promotion ${String(supprimee?.code || targetId)} supprimée`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, deletedId: targetId });
    });

    // Grilles tarifaires POS par segment client (RETAIL / B2B / VIP) et devise
    app.get('/api/v1/ventes/pos/grilles-tarifaires/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const results = Array.isArray(ctx.comp.posPriceLists) ? ctx.comp.posPriceLists : [];
      res.json({ ok: true, results });
    });

    app.post('/api/v1/ventes/pos/grilles-tarifaires/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const rolesSupervision = new Set([
        'Propriétaire',
        'Administrateur',
        'Comptable',
        'Gestionnaire de ventes',
      ]);
      if (!ctx.session.isSuperuser && !rolesSupervision.has(String(ctx.member.role || ''))) {
        res.status(403).json({
          ok: false,
          detail:
            'Accès refusé : seuls les responsables des ventes, comptables et administrateurs peuvent gérer les grilles tarifaires.',
        });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const name = String(body.name || '').trim().slice(0, 120);
      if (name.length < 2) {
        res.status(400).json({ ok: false, detail: 'Le nom de la grille tarifaire est requis.' });
        return;
      }
      const seg = String(body.customerSegment || '').trim().toUpperCase();
      if (seg && !['RETAIL', 'B2B', 'VIP'].includes(seg)) {
        res.status(400).json({ ok: false, detail: 'Segment client invalide (RETAIL, B2B, VIP ou vide).' });
        return;
      }
      const cur = String(body.currency || ctx.comp.settings?.primaryCurrency || 'USD').trim().toUpperCase().slice(0, 3);
      const disc = Number(body.discountPercent ?? 0);
      if (!Number.isFinite(disc) || disc < 0 || disc > 100) {
        res.status(400).json({ ok: false, detail: 'La remise par défaut doit être entre 0 et 100 %.' });
        return;
      }
      const itemPricesClean: Record<string, number> = {};
      if (body.itemPrices && typeof body.itemPrices === 'object' && !Array.isArray(body.itemPrices)) {
        for (const [k, v] of Object.entries(body.itemPrices)) {
          const pid = String(k || '').trim();
          if (!pid || v === null || v === undefined || v === '') continue;
          const c = Math.round(Number(v));
          if (Number.isFinite(c) && c >= 0) itemPricesClean[pid] = c;
        }
      }
      const dateRe = /^\d{4}-\d{2}-\d{2}$/;
      const validFrom = body.validFrom ? String(body.validFrom).trim().slice(0, 10) : null;
      if (validFrom && !dateRe.test(validFrom)) {
        res.status(400).json({ ok: false, detail: 'Date de début invalide.' });
        return;
      }
      const validTo = body.validTo ? String(body.validTo).trim().slice(0, 10) : null;
      if (validTo && !dateRe.test(validTo)) {
        res.status(400).json({ ok: false, detail: 'Date de fin invalide.' });
        return;
      }
      const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;
      ctx.comp.posPriceLists = Array.isArray(ctx.comp.posPriceLists) ? ctx.comp.posPriceLists : [];
      const reqId = String(body.id || '').trim();
      const idx = reqId
        ? ctx.comp.posPriceLists.findIndex((g: any) => String(g?.id || '') === reqId)
        : -1;
      const existant = idx >= 0 ? ctx.comp.posPriceLists[idx] : null;
      const nowIso = new Date().toISOString();
      const grilleObj = {
        id: existant?.id || reqId || ctx.seed.identifiantSuivantMoteur('pl'),
        name,
        customerSegment: seg,
        currency: cur,
        discountPercent: Number(disc.toFixed(2)),
        itemPrices: itemPricesClean,
        validFrom,
        validTo,
        isActive,
        createdAt: existant?.createdAt || nowIso,
      };
      if (idx >= 0) ctx.comp.posPriceLists[idx] = grilleObj;
      else ctx.comp.posPriceLists.unshift(grilleObj);

      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: String(ctx.session.userId || ''),
        userName: String(ctx.session.userName || ctx.member.name || 'Responsable'),
        userRole: ctx.member.role,
        action: idx >= 0 ? 'modification' : 'création',
        entityType: 'Grille tarifaire POS',
        entityId: grilleObj.id,
        entityLabel: grilleObj.name,
        afterSummary: `${grilleObj.name} (${grilleObj.customerSegment || 'Tous'}, ${grilleObj.currency}, -${grilleObj.discountPercent}%)`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(idx >= 0 ? 200 : 201).json({ ok: true, priceList: grilleObj });
    });

    app.delete('/api/v1/ventes/pos/grilles-tarifaires/:id/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const rolesSupervision = new Set([
        'Propriétaire',
        'Administrateur',
        'Comptable',
        'Gestionnaire de ventes',
      ]);
      if (!ctx.session.isSuperuser && !rolesSupervision.has(String(ctx.member.role || ''))) {
        res.status(403).json({ ok: false, detail: 'Accès refusé.' });
        return;
      }
      const targetId = decodeURIComponent(String(req.params.id || '')).trim();
      ctx.comp.posPriceLists = Array.isArray(ctx.comp.posPriceLists) ? ctx.comp.posPriceLists : [];
      const idx = ctx.comp.posPriceLists.findIndex((g: any) => String(g?.id || '') === targetId);
      if (idx < 0) {
        res.status(404).json({ ok: false, detail: 'Grille tarifaire introuvable.' });
        return;
      }
      const [supprimee] = ctx.comp.posPriceLists.splice(idx, 1);
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: String(ctx.session.userId || ''),
        userName: String(ctx.session.userName || ctx.member.name || 'Responsable'),
        userRole: ctx.member.role,
        action: 'suppression',
        entityType: 'Grille tarifaire POS',
        entityId: String(supprimee?.id || targetId),
        entityLabel: String(supprimee?.name || targetId),
        afterSummary: `Grille tarifaire ${String(supprimee?.name || targetId)} supprimée`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, deletedId: targetId });
    });

    // Postes / terminaux de caisse POS nommés
    app.get('/api/v1/ventes/pos/postes/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const results = Array.isArray(ctx.comp.posRegisters) ? ctx.comp.posRegisters : [];
      res.json({ ok: true, results });
    });

    app.post('/api/v1/ventes/pos/postes/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const rolesSupervision = new Set([
        'Propriétaire',
        'Administrateur',
        'Comptable',
        'Gestionnaire de ventes',
      ]);
      if (!ctx.session.isSuperuser && !rolesSupervision.has(String(ctx.member.role || ''))) {
        res.status(403).json({
          ok: false,
          detail:
            'Accès refusé : seuls les responsables des ventes, comptables et administrateurs peuvent gérer les postes de caisse.',
        });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
      const name = String(body.name || '').trim().slice(0, 120);
      if (code.length < 2 || name.length < 2) {
        res.status(400).json({ ok: false, detail: 'Le code et le nom du poste de caisse sont obligatoires.' });
        return;
      }
      const whId = body.warehouseId ? String(body.warehouseId).trim() : null;
      if (whId && !(ctx.comp.warehouses || []).some((w: any) => String(w?.id || '') === whId)) {
        res.status(400).json({ ok: false, detail: 'Entrepôt introuvable.' });
        return;
      }
      const bankId = body.bankAccountId ? String(body.bankAccountId).trim() : null;
      if (bankId && !(ctx.comp.bankAccounts || []).some((b: any) => String(b?.id || '') === bankId)) {
        res.status(400).json({ ok: false, detail: 'Compte caisse/banque introuvable.' });
        return;
      }
      const blindCloseDefault = Boolean(body.blindCloseDefault);
      const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;

      ctx.comp.posRegisters = Array.isArray(ctx.comp.posRegisters) ? ctx.comp.posRegisters : [];
      const reqId = String(body.id || '').trim();
      const idx = reqId
        ? ctx.comp.posRegisters.findIndex((r: any) => String(r?.id || '') === reqId)
        : ctx.comp.posRegisters.findIndex((r: any) => String(r?.code || '').toUpperCase() === code);
      const conflit = ctx.comp.posRegisters.find(
        (r: any, i: number) => i !== idx && String(r?.code || '').toUpperCase() === code
      );
      if (conflit) {
        res.status(409).json({ ok: false, detail: `Le code poste « ${code} » existe déjà.` });
        return;
      }
      const existant = idx >= 0 ? ctx.comp.posRegisters[idx] : null;
      const nowIso = new Date().toISOString();
      const regObj = {
        id: existant?.id || reqId || ctx.seed.identifiantSuivantMoteur('reg'),
        code,
        name,
        warehouseId: whId || undefined,
        bankAccountId: bankId || undefined,
        blindCloseDefault,
        isActive,
        createdAt: existant?.createdAt || nowIso,
      };
      if (idx >= 0) ctx.comp.posRegisters[idx] = regObj;
      else ctx.comp.posRegisters.unshift(regObj);

      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: String(ctx.session.userId || ''),
        userName: String(ctx.session.userName || ctx.member.name || 'Responsable'),
        userRole: ctx.member.role,
        action: idx >= 0 ? 'modification' : 'création',
        entityType: 'Poste de caisse POS',
        entityId: regObj.id,
        entityLabel: `${regObj.code} — ${regObj.name}`,
        afterSummary: `${regObj.code} (${regObj.name}, clôture aveugle: ${regObj.blindCloseDefault ? 'oui' : 'non'})`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(idx >= 0 ? 200 : 201).json({ ok: true, register: regObj });
    });

    app.delete('/api/v1/ventes/pos/postes/:id/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const rolesSupervision = new Set([
        'Propriétaire',
        'Administrateur',
        'Comptable',
        'Gestionnaire de ventes',
      ]);
      if (!ctx.session.isSuperuser && !rolesSupervision.has(String(ctx.member.role || ''))) {
        res.status(403).json({ ok: false, detail: 'Accès refusé.' });
        return;
      }
      const targetId = decodeURIComponent(String(req.params.id || '')).trim();
      ctx.comp.posRegisters = Array.isArray(ctx.comp.posRegisters) ? ctx.comp.posRegisters : [];
      const idx = ctx.comp.posRegisters.findIndex((r: any) => String(r?.id || '') === targetId);
      if (idx < 0) {
        res.status(404).json({ ok: false, detail: 'Poste de caisse introuvable.' });
        return;
      }
      const [supprime] = ctx.comp.posRegisters.splice(idx, 1);
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: String(ctx.session.userId || ''),
        userName: String(ctx.session.userName || ctx.member.name || 'Responsable'),
        userRole: ctx.member.role,
        action: 'suppression',
        entityType: 'Poste de caisse POS',
        entityId: String(supprime?.id || targetId),
        entityLabel: String(supprime?.code || targetId),
        afterSummary: `Poste ${String(supprime?.name || targetId)} supprimé`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, deletedId: targetId });
    });

    // Envoi d'un reçu POS par e-mail (webhook si configuré, sinon repli mailto)
    app.post('/api/v1/ventes/pos/tickets/envoyer-email/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesPosSrv(req, res);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const email = String(body.email || '').trim().toLowerCase().slice(0, 254);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ ok: false, detail: 'Adresse e-mail invalide.' });
        return;
      }
      const receiptNumber = String(body.receiptNumber || 'POS').trim().slice(0, 60);
      const summaryText = String(body.summaryText || '').trim().slice(0, 12000);
      const ticketHtml = typeof body.ticketHtml === 'string' ? body.ticketHtml.slice(0, 60000) : undefined;
      const sujet = `${String(ctx.comp.settings?.name || 'ClairLivre').slice(0, 80)} — Reçu ${receiptNumber}`;

      const webhookUrl = (process.env.EMAIL_WEBHOOK_URL || '').trim();
      if (webhookUrl) {
        const estLocalDev = !IS_PRODUCTION && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(webhookUrl);
        if (!webhookUrl.startsWith('https://') && !estLocalDev) {
          res.status(500).json({ ok: false, detail: 'EMAIL_WEBHOOK_URL doit utiliser HTTPS en production.' });
          return;
        }
        try {
          const bearer = (process.env.EMAIL_WEBHOOK_BEARER_TOKEN || '').trim();
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (bearer) headers.Authorization = `Bearer ${bearer}`;
          const resp = await fetch(webhookUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              to: email,
              subject: sujet,
              text: summaryText,
              ...(ticketHtml ? { html: ticketHtml } : {}),
              app: 'ClairLivre',
            }),
          });
          if (resp.ok) {
            res.json({ ok: true, sent: true, fallbackMailto: false });
            return;
          }
        } catch {
          // Repli contrôlé vers mailto client si passerelle injoignable
        }
      }
      if (!IS_PRODUCTION) {
        console.info(`[POS-RECEIPT-EMAIL-DEV -> ${email}] ${sujet}`);
      }
      res.json({ ok: true, sent: false, fallbackMailto: true });
    });

    // =========================================================================
    // ENDPOINTS MÉTIER PÉRIPHÉRIQUES (PARITÉ DJANGO / EXPRESS)
    // =========================================================================
    const ROLES_COMPTA_SRV = new Set(['Propriétaire', 'Administrateur', 'Comptable', 'Comptable externe']);
    const ROLES_GESTION_BANQUE_SRV = new Set(['Propriétaire', 'Administrateur', 'Comptable']);
    const ROLES_PAIE_PROJETS_SRV = new Set(['Propriétaire', 'Administrateur', 'Comptable']);
    const ROLES_VENTES_CRM_SRV = new Set([
      'Propriétaire',
      'Administrateur',
      'Comptable',
      'Gestionnaire de ventes',
    ]);

    const verifierAccesMetierSrv = async (
      req: Request,
      res: Response,
      rolesAutorises: Set<string>,
      featureKey?: string
    ) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, detail: 'Authentification requise.' });
        return null;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const compId = String(
        req.headers['x-company-id'] || req.query.entreprise || session.companyId || ws.activeCompanyId || ''
      );
      const info = trouverEntrepriseEtMembrePourSession(ws, session, compId);
      if (!info) {
        res.status(403).json({ ok: false, detail: 'Accès refusé à cette entreprise.' });
        return null;
      }
      const { comp, member } = info;
      if (comp.subscription) {
        const ev = seed.evaluerExpirationAbonnement({ subscription: comp.subscription });
        if (ev.changed) {
          comp.subscription = ev.subscription;
          if (ev.historyEntry) comp.subscriptionHistory = [ev.historyEntry, ...(comp.subscriptionHistory || [])];
          await sauvegarderEspaceServeur(ws);
        }
        if (seed.estAbonnementVerrouille(comp.subscription)) {
          res.status(402).json(construireErreur402Abonnement(comp.subscription));
          return null;
        }
      }
      if (!session.isSuperuser && !rolesAutorises.has(String(member.role || ''))) {
        res.status(403).json({
          ok: false,
          detail: "Accès refusé : votre rôle ne permet pas d'effectuer cette opération.",
        });
        return null;
      }
      if (featureKey) {
        const acces = seed.verifierAccesFonctionnalite(comp, ws.plans, featureKey);
        if (!acces.allowed) {
          res.status(403).json({
            ok: false,
            detail: acces.reason || 'Cette fonctionnalité nécessite un forfait supérieur.',
          });
          return null;
        }
      }
      return {
        ws,
        seed,
        comp,
        member,
        session,
        actorName: String(member.name || session.userName || 'Utilisateur'),
      };
    };

    // --- NOYAU : Périodes fiscales, Devises & Déclarations fiscales ---
    app.post('/api/v1/noyau/periodes-fiscales/:id/verrouiller/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_COMPTA_SRV);
      if (!ctx) return;
      const pid = String(req.params.id || '').trim();
      ctx.comp.fiscalPeriods = Array.isArray(ctx.comp.fiscalPeriods) ? ctx.comp.fiscalPeriods : [];
      const periode = ctx.comp.fiscalPeriods.find((p: any) => String(p.id) === pid);
      if (!periode) {
        res.status(404).json({ ok: false, detail: 'Période fiscale introuvable.' });
        return;
      }
      periode.isLocked = !periode.isLocked;
      periode.lockedAt = periode.isLocked ? new Date().toISOString() : undefined;
      periode.lockedBy = periode.isLocked ? ctx.actorName : undefined;
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'verrouillage',
        entityType: 'Période fiscale',
        entityId: periode.id,
        entityLabel: periode.name,
        afterSummary: periode.isLocked ? 'Verrouillée' : 'Déverrouillée',
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...periode, isLocked: periode.isLocked });
    });

    app.post('/api/v1/noyau/taux-change/enregistrer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV, 'multiCurrency');
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const devise = String(body.currency || '').trim().toUpperCase();
      const tauxVal = Number(String(body.rateToBase ?? body.rate_to_base ?? '0').replace(',', '.'));
      if (!devise || !/^[A-Z]{3}$/.test(devise)) {
        res.status(400).json({ ok: false, detail: 'Code devise ISO 4217 invalide.' });
        return;
      }
      if (!Number.isFinite(tauxVal) || tauxVal <= 0) {
        res.status(400).json({ ok: false, detail: 'Le taux de change doit être strictement positif.' });
        return;
      }
      ctx.comp.exchangeRates = Array.isArray(ctx.comp.exchangeRates) ? ctx.comp.exchangeRates : [];
      const today = ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone);
      const tauxArrondi = Number(tauxVal.toFixed(6));
      let obj = ctx.comp.exchangeRates.find((r: any) => String(r.currency || '').toUpperCase() === devise);
      const estCreation = !obj;
      if (obj) {
        obj.rateToBase = tauxArrondi;
        obj.updatedAt = today;
      } else {
        obj = {
          id: ctx.seed.identifiantSuivantMoteur('fx'),
          currency: devise,
          rateToBase: tauxArrondi,
          updatedAt: today,
        };
        ctx.comp.exchangeRates.push(obj);
      }
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: estCreation ? 'création' : 'modification',
        entityType: 'Taux de change',
        entityId: obj.id,
        entityLabel: devise,
        afterSummary: `1 ${devise} = ${tauxArrondi} ${ctx.comp.settings?.primaryCurrency || 'USD'}`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(estCreation ? 201 : 200).json({ ok: true, ...obj });
    });

    app.post('/api/v1/noyau/declarations-taxes/preparer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_COMPTA_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const startDate = String(body.startDate || body.start_date || '').slice(0, 10);
      const endDate = String(body.endDate || body.end_date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
        res.status(400).json({ ok: false, detail: 'Les dates de début et de fin sont obligatoires.' });
        return;
      }
      if (endDate < startDate) {
        res.status(400).json({ ok: false, detail: 'La date de fin doit être postérieure ou égale à la date de début.' });
        return;
      }
      const periodLabel = String(body.periodLabel || body.period_label || `${startDate} → ${endDate}`).trim().slice(0, 80);
      const [yy, mm] = endDate.split('-').map(Number);
      const nextMonth = mm === 12 ? `${yy + 1}-01-15` : `${yy}-${String(mm + 1).padStart(2, '0')}-15`;
      const dueDate = String(body.dueDate || body.due_date || nextMonth).slice(0, 10);
      const synthese = ctx.seed.calculerSyntheseTaxes({
        salesDocuments: ctx.comp.salesDocuments || [],
        purchaseDocuments: ctx.comp.purchaseDocuments || [],
        startDate,
        endDate,
      });
      const netPayableCents = Math.max(0, Number(synthese.netTcaPayableCents || 0));
      const decl = {
        id: ctx.seed.identifiantSuivantMoteur('td'),
        periodLabel,
        startDate,
        endDate,
        dueDate,
        taxableSalesCents: synthese.taxableSalesCents,
        tcaCollectedCents: synthese.tcaCollectedCents,
        taxablePurchasesCents: synthese.taxablePurchasesCents,
        tcaDeductibleCents: synthese.tcaDeductibleCents,
        withholdingCents: synthese.withholdingCollectedCents,
        acomptesVersesCents: synthese.withholdingPaidCents,
        netPayableCents,
        status: 'préparée',
      };
      ctx.comp.taxDeclarations = [decl, ...(ctx.comp.taxDeclarations || [])];
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'création',
        entityType: 'Déclaration fiscale',
        entityId: decl.id,
        entityLabel: periodLabel,
        afterSummary: `Net à payer : ${netPayableCents} cts`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, ...decl });
    });

    app.post('/api/v1/noyau/declarations-taxes/:id/declarer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_COMPTA_SRV);
      if (!ctx) return;
      const decl = (ctx.comp.taxDeclarations || []).find((d: any) => String(d.id) === String(req.params.id));
      if (!decl) {
        res.status(404).json({ ok: false, detail: 'Déclaration fiscale introuvable.' });
        return;
      }
      if (decl.status === 'payée') {
        res.status(400).json({ ok: false, detail: 'Cette déclaration est déjà payée.' });
        return;
      }
      decl.status = 'déclarée';
      decl.filedAt = decl.filedAt || new Date().toISOString();
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'validation',
        entityType: 'Déclaration fiscale',
        entityId: decl.id,
        entityLabel: decl.periodLabel,
        afterSummary: 'Déclarée',
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...decl });
    });

    app.post('/api/v1/noyau/declarations-taxes/:id/payer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_COMPTA_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const decl = (ctx.comp.taxDeclarations || []).find((d: any) => String(d.id) === String(req.params.id));
      const bankId = String(body.bankAccountId || body.bank_account_id || '').trim();
      const banque = (ctx.comp.bankAccounts || []).find((b: any) => String(b.id) === bankId);
      if (!decl || !banque) {
        res.status(400).json({ ok: false, detail: 'Déclaration fiscale ou compte bancaire introuvable.' });
        return;
      }
      if (decl.status === 'payée') {
        res.status(400).json({ ok: false, detail: 'Cette déclaration fiscale a déjà été payée.' });
        return;
      }
      const dateOp = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || '').slice(0, 10))
        ? String(body.date).slice(0, 10)
        : ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone);
      const accounts = ctx.comp.accounts || [];
      const compteTcaCol = accounts.find((a: any) => a.code === '2410');
      const compteTcaDed = accounts.find((a: any) => a.code === '1410');
      const compteRetenue = accounts.find((a: any) => a.code === '2420');
      const compteBanqueGl =
        accounts.find((a: any) => a.id === banque.glAccountId) ||
        accounts.find((a: any) => ['1110', '1120', '1130'].includes(a.code));
      if (!compteTcaCol || !compteTcaDed || !compteRetenue || !compteBanqueGl) {
        res.status(400).json({ ok: false, detail: 'Les comptes fiscaux (2410, 1410, 2420) et trésorerie sont requis.' });
        return;
      }
      const deviseBase = ctx.comp.settings?.primaryCurrency || 'USD';
      const libelleTaxe = ctx.comp.settings?.indirectTaxLabel || 'Taxe';
      const autoriteFiscale = ctx.comp.settings?.taxAuthorityName || 'Administration fiscale';
      const lignes: any[] = [];
      if (decl.tcaCollectedCents > 0) {
        lignes.push({
          id: ctx.seed.identifiantSuivantMoteur('jl'),
          accountId: compteTcaCol.id,
          accountCode: compteTcaCol.code,
          accountName: compteTcaCol.name,
          description: `Solde ${libelleTaxe} collectée — ${decl.periodLabel}`,
          debitCents: decl.tcaCollectedCents,
          creditCents: 0,
          currency: deviseBase,
        });
      }
      if (decl.withholdingCents > 0) {
        lignes.push({
          id: ctx.seed.identifiantSuivantMoteur('jl'),
          accountId: compteRetenue.id,
          accountCode: compteRetenue.code,
          accountName: compteRetenue.name,
          description: `Retenues reversées — ${decl.periodLabel}`,
          debitCents: decl.withholdingCents,
          creditCents: 0,
          currency: deviseBase,
        });
      }
      if (decl.tcaDeductibleCents > 0) {
        lignes.push({
          id: ctx.seed.identifiantSuivantMoteur('jl'),
          accountId: compteTcaDed.id,
          accountCode: compteTcaDed.code,
          accountName: compteTcaDed.name,
          description: `Imputation ${libelleTaxe} déductible — ${decl.periodLabel}`,
          debitCents: 0,
          creditCents: decl.tcaDeductibleCents,
          currency: deviseBase,
        });
      }
      const sortieTresorerie = decl.tcaCollectedCents + decl.withholdingCents - decl.tcaDeductibleCents;
      if (sortieTresorerie > 0) {
        lignes.push({
          id: ctx.seed.identifiantSuivantMoteur('jl'),
          accountId: compteBanqueGl.id,
          accountCode: compteBanqueGl.code,
          accountName: compteBanqueGl.name,
          description: `Paiement ${autoriteFiscale} — ${decl.periodLabel}`,
          debitCents: 0,
          creditCents: sortieTresorerie,
          currency: deviseBase,
        });
      }
      try {
        const prefixeRef = autoriteFiscale.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase() || 'TAX';
        const je = ctx.seed.construireEcritureValidee({
          entryNumber: `OD-TAX-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
          date: dateOp,
          journal: 'OD',
          reference: `${prefixeRef}-${decl.periodLabel}`,
          memo: `Règlement déclaration fiscale ${decl.periodLabel} (${autoriteFiscale})`,
          lines: lignes,
          sourceType: 'declaration_taxe',
          sourceId: decl.id,
          createdBy: ctx.actorName,
          periods: ctx.comp.fiscalPeriods || [],
        });
        decl.status = 'payée';
        decl.filedAt = dateOp;
        decl.paidAt = dateOp;
        decl.journalEntryId = je.id;
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
          id: ctx.seed.identifiantSuivantMoteur('aud'),
          timestamp: new Date().toISOString(),
          userId: ctx.session.userId,
          userName: ctx.actorName,
          userRole: ctx.member.role,
          action: 'validation',
          entityType: 'Déclaration fiscale',
          entityId: decl.id,
          entityLabel: decl.periodLabel,
          afterSummary: 'Déclarée et payée',
        });
        await sauvegarderEspaceServeur(ctx.ws);
        res.json({ ok: true, ...decl, journalEntry: je });
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Erreur comptable.' });
      }
    });

    // --- BANQUE : Catégorisation, Ventilation, Exclusion, Association, Virements, Dépôts, Import, Règles, Rapprochements, Chèques ---
    app.post('/api/v1/banque/transactions/:id/categoriser/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV);
      if (!ctx) return;
      const tx = (ctx.comp.bankTransactions || []).find((t: any) => String(t.id) === String(req.params.id));
      if (!tx) {
        res.status(404).json({ ok: false, detail: 'Transaction bancaire introuvable.' });
        return;
      }
      if (tx.status === 'rapprochée') {
        res.status(400).json({ ok: false, detail: 'Impossible de recatégoriser une transaction déjà rapprochée.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const compteId = String(body.accountId || body.category_account_id || '').trim();
      const compteCat = (ctx.comp.accounts || []).find((a: any) => String(a.id) === compteId);
      const banque = (ctx.comp.bankAccounts || []).find((b: any) => String(b.id) === String(tx.bankAccountId));
      if (!compteCat || !banque) {
        res.status(400).json({ ok: false, detail: 'Compte comptable ou compte bancaire introuvable.' });
        return;
      }
      const tauxTaxeId = String(body.taxRateId || body.tax_rate_id || '').trim() || undefined;
      const libelle = String(body.label || body.libelle || '').trim();
      const tr = tauxTaxeId ? (ctx.comp.taxRates || []).find((t: any) => String(t.id) === tauxTaxeId) : undefined;
      const compteBanqueGl =
        (ctx.comp.accounts || []).find((a: any) => a.id === banque.glAccountId) || ctx.comp.accounts[0];
      const taux =
        (ctx.comp.exchangeRates || []).find((r: any) => r.currency === tx.currency)?.rateToBase || 1;
      const absBase = ctx.seed.convertirCentimesVersBase(Math.abs(tx.amountCents), taux);
      const taxeBase =
        tr && tr.ratePercent > 0 ? Math.round((absBase * tr.ratePercent) / (100 + tr.ratePercent)) : 0;
      const netBase = absBase - taxeBase;
      const estEntree = tx.amountCents > 0;
      const lignes: any[] = [];
      if (estEntree) {
        lignes.push(
          {
            id: ctx.seed.identifiantSuivantMoteur('jl'),
            accountId: compteBanqueGl.id,
            accountCode: compteBanqueGl.code,
            accountName: compteBanqueGl.name,
            description: libelle || tx.description,
            debitCents: absBase,
            creditCents: 0,
            currency: tx.currency,
          },
          {
            id: ctx.seed.identifiantSuivantMoteur('jl'),
            accountId: compteCat.id,
            accountCode: compteCat.code,
            accountName: compteCat.name,
            description: tx.description,
            debitCents: 0,
            creditCents: netBase,
            currency: tx.currency,
          }
        );
        if (taxeBase > 0 && tr) {
          const ct = (ctx.comp.accounts || []).find((a: any) => a.id === tr.collectedAccountId) || ctx.comp.accounts[0];
          lignes.push({
            id: ctx.seed.identifiantSuivantMoteur('jl'),
            accountId: ct.id,
            accountCode: ct.code,
            accountName: ct.name,
            description: `${tr.name} — ${tx.description}`,
            debitCents: 0,
            creditCents: taxeBase,
            currency: tx.currency,
          });
        }
      } else {
        lignes.push({
          id: ctx.seed.identifiantSuivantMoteur('jl'),
          accountId: compteCat.id,
          accountCode: compteCat.code,
          accountName: compteCat.name,
          description: libelle || tx.description,
          debitCents: netBase,
          creditCents: 0,
          currency: tx.currency,
        });
        if (taxeBase > 0 && tr) {
          const ct = (ctx.comp.accounts || []).find((a: any) => a.id === tr.deductibleAccountId) || ctx.comp.accounts[0];
          lignes.push({
            id: ctx.seed.identifiantSuivantMoteur('jl'),
            accountId: ct.id,
            accountCode: ct.code,
            accountName: ct.name,
            description: `${tr.name} — ${tx.description}`,
            debitCents: taxeBase,
            creditCents: 0,
            currency: tx.currency,
          });
        }
        lignes.push({
          id: ctx.seed.identifiantSuivantMoteur('jl'),
          accountId: compteBanqueGl.id,
          accountCode: compteBanqueGl.code,
          accountName: compteBanqueGl.name,
          description: tx.description,
          debitCents: 0,
          creditCents: absBase,
          currency: tx.currency,
        });
      }
      try {
        if (!tx.journalEntryId) {
          const je = ctx.seed.construireEcritureValidee({
            entryNumber: `BQ-${tx.date.slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
            date: tx.date,
            journal: 'BQ',
            reference: tx.reference || tx.id.slice(-6).toUpperCase(),
            memo: `Catégorisation bancaire : ${tx.description}`,
            lines: lignes,
            sourceType: 'depense',
            sourceId: tx.id,
            createdBy: ctx.actorName,
            periods: ctx.comp.fiscalPeriods || [],
          });
          tx.journalEntryId = je.id;
          ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        }
        tx.status = 'catégorisée';
        tx.categoryAccountId = compteId;
        tx.taxRateId = tauxTaxeId;
        ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
          id: ctx.seed.identifiantSuivantMoteur('aud'),
          timestamp: new Date().toISOString(),
          userId: ctx.session.userId,
          userName: ctx.actorName,
          userRole: ctx.member.role,
          action: 'validation',
          entityType: 'Transaction bancaire',
          entityId: tx.id,
          entityLabel: tx.description,
          afterSummary: `Catégorisée sur ${compteCat.code} ${compteCat.name}`,
        });
        await sauvegarderEspaceServeur(ctx.ws);
        res.json({ ok: true, ...tx });
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Erreur comptable.' });
      }
    });

    app.post('/api/v1/banque/transactions/:id/ventiler/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV);
      if (!ctx) return;
      const tx = (ctx.comp.bankTransactions || []).find((t: any) => String(t.id) === String(req.params.id));
      if (!tx) {
        res.status(404).json({ ok: false, detail: 'Opération bancaire introuvable.' });
        return;
      }
      if (tx.status === 'rapprochée' || tx.journalEntryId) {
        res.status(400).json({ ok: false, detail: 'Transaction déjà rapprochée ou comptabilisée.' });
        return;
      }
      const banque = (ctx.comp.bankAccounts || []).find((b: any) => String(b.id) === String(tx.bankAccountId));
      if (!banque) {
        res.status(400).json({ ok: false, detail: 'Compte bancaire introuvable.' });
        return;
      }
      const splits = Array.isArray(req.body?.splits) ? req.body.splits : [];
      const taux = (ctx.comp.exchangeRates || []).find((r: any) => r.currency === tx.currency)?.rateToBase || 1;
      try {
        const je = ctx.seed.comptabiliserVentilationBancaire({
          tx,
          bankAccount: banque,
          splits,
          accounts: ctx.comp.accounts || [],
          taxRates: ctx.comp.taxRates || [],
          exchangeRate: taux,
          periods: ctx.comp.fiscalPeriods || [],
          entryNumber: `BQ-${tx.date.slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
          createdBy: ctx.actorName,
        });
        tx.status = 'catégorisée';
        tx.categoryAccountId = splits[0]?.accountId;
        tx.journalEntryId = je.id;
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
          id: ctx.seed.identifiantSuivantMoteur('aud'),
          timestamp: new Date().toISOString(),
          userId: ctx.session.userId,
          userName: ctx.actorName,
          userRole: ctx.member.role,
          action: 'validation',
          entityType: 'Ventilation bancaire',
          entityId: tx.id,
          entityLabel: tx.description,
          afterSummary: `${splits.length} lignes`,
        });
        await sauvegarderEspaceServeur(ctx.ws);
        res.json({ ok: true, ...tx });
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Ventilation refusée.' });
      }
    });

    app.post('/api/v1/banque/transactions/:id/exclure/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV);
      if (!ctx) return;
      const tx = (ctx.comp.bankTransactions || []).find((t: any) => String(t.id) === String(req.params.id));
      if (!tx) {
        res.status(404).json({ ok: false, detail: 'Transaction bancaire introuvable.' });
        return;
      }
      if (tx.status === 'rapprochée') {
        res.status(400).json({ ok: false, detail: "Impossible d'exclure une transaction déjà rapprochée." });
        return;
      }
      tx.status = 'exclue';
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'modification',
        entityType: 'Transaction bancaire',
        entityId: tx.id,
        entityLabel: tx.description,
        afterSummary: 'Transaction exclue du flux bancaire',
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...tx });
    });

    app.post('/api/v1/banque/transactions/:id/associer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV);
      if (!ctx) return;
      const tx = (ctx.comp.bankTransactions || []).find((t: any) => String(t.id) === String(req.params.id));
      if (!tx) {
        res.status(404).json({ ok: false, detail: 'Transaction bancaire introuvable.' });
        return;
      }
      if (tx.status === 'rapprochée') {
        res.status(400).json({ ok: false, detail: 'Transaction déjà rapprochée.' });
        return;
      }
      const docId = String(req.body?.matchedDocId || req.body?.matched_doc_id || '').trim();
      const docType = String(req.body?.matchedDocType || req.body?.matched_doc_type || '').trim();
      if (!docId || !docType) {
        res.status(400).json({ ok: false, detail: 'Le document associé est obligatoire.' });
        return;
      }
      tx.status = 'catégorisée';
      tx.matchedDocId = docId;
      tx.matchedDocType = docType;
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'modification',
        entityType: 'Transaction bancaire',
        entityId: tx.id,
        entityLabel: tx.description,
        afterSummary: `Rapprochée avec ${docType} (${docId})`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...tx });
    });

    app.post('/api/v1/banque/transactions/virement/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const fromId = String(body.fromId || body.from_account_id || '').trim();
      const toId = String(body.toId || body.to_account_id || '').trim();
      const amountBaseCents = Math.round(Number(body.amountBaseCents ?? body.amount_base_cents ?? 0));
      const dateOp = String(body.date || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)).slice(0, 10);
      const memo = String(body.memo || '').trim();
      const fromAcc = (ctx.comp.bankAccounts || []).find((b: any) => String(b.id) === fromId);
      const toAcc = (ctx.comp.bankAccounts || []).find((b: any) => String(b.id) === toId);
      if (!fromAcc || !toAcc || fromId === toId || !Number.isFinite(amountBaseCents) || amountBaseCents <= 0) {
        res.status(400).json({ ok: false, detail: 'Paramètres de virement invalides.' });
        return;
      }
      try {
        const ref = `VIR-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`;
        const je = ctx.seed.comptabiliserVirementBancaire({
          fromAccount: fromAcc,
          toAccount: toAcc,
          amountBaseCents,
          date: dateOp,
          reference: ref,
          memo,
          accounts: ctx.comp.accounts || [],
          periods: ctx.comp.fiscalPeriods || [],
          entryNumber: `BQ-${dateOp.slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
          createdBy: ctx.actorName,
        });
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        ctx.comp.bankTransactions = [
          {
            id: ctx.seed.identifiantSuivantMoteur('bt'),
            bankAccountId: fromAcc.id,
            date: dateOp,
            description: `Virement vers ${toAcc.name}`,
            payeeName: toAcc.name,
            amountCents: -amountBaseCents,
            currency: fromAcc.currency,
            status: 'catégorisée',
            journalEntryId: je.id,
            reference: ref,
          },
          {
            id: ctx.seed.identifiantSuivantMoteur('bt'),
            bankAccountId: toAcc.id,
            date: dateOp,
            description: `Virement depuis ${fromAcc.name}`,
            payeeName: fromAcc.name,
            amountCents: amountBaseCents,
            currency: toAcc.currency,
            status: 'catégorisée',
            journalEntryId: je.id,
            reference: ref,
          },
          ...(ctx.comp.bankTransactions || []),
        ];
        ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
          id: ctx.seed.identifiantSuivantMoteur('aud'),
          timestamp: new Date().toISOString(),
          userId: ctx.session.userId,
          userName: ctx.actorName,
          userRole: ctx.member.role,
          action: 'création',
          entityType: 'Virement interne',
          entityId: je.id,
          entityLabel: ref,
          afterSummary: memo,
        });
        await sauvegarderEspaceServeur(ctx.ws);
        res.status(201).json({ ok: true, reference: ref, journalEntry: je });
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Erreur comptable.' });
      }
    });

    app.post('/api/v1/banque/transactions/depot/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const targetId = String(body.targetBankAccountId || body.target_bank_account_id || '').trim();
      const banqueCible = (ctx.comp.bankAccounts || []).find((b: any) => String(b.id) === targetId);
      if (!banqueCible) {
        res.status(400).json({ ok: false, detail: 'Compte bancaire cible introuvable.' });
        return;
      }
      const items = (Array.isArray(body.items) ? body.items : []).filter(
        (it: any) => it && it.sourceAccountId && Number(it.amountCents) > 0
      );
      if (items.length === 0) {
        res.status(400).json({ ok: false, detail: 'Ajoutez au moins une ligne de remise positive.' });
        return;
      }
      const dateOp = String(body.date || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)).slice(0, 10);
      const memo = String(body.memo || '').trim();
      const taux =
        (ctx.comp.exchangeRates || []).find((r: any) => r.currency === banqueCible.currency)?.rateToBase || 1;
      const totalForeignCents = items.reduce((s: number, it: any) => s + Math.round(Number(it.amountCents)), 0);
      const totalBaseCents = ctx.seed.convertirCentimesVersBase(totalForeignCents, taux);
      const compteBanqueGl =
        (ctx.comp.accounts || []).find((a: any) => a.id === banqueCible.glAccountId) || ctx.comp.accounts[0];
      const lignesCredit = items.map((it: any) => {
        const acc = (ctx.comp.accounts || []).find((a: any) => a.id === it.sourceAccountId) || ctx.comp.accounts[0];
        return {
          id: ctx.seed.identifiantSuivantMoteur('jl'),
          accountId: acc.id,
          accountCode: acc.code,
          accountName: acc.name,
          description: it.description || 'Remise en dépôt groupé',
          debitCents: 0,
          creditCents: ctx.seed.convertirCentimesVersBase(Math.round(Number(it.amountCents)), taux),
          currency: banqueCible.currency,
        };
      });
      const sumCredit = lignesCredit.reduce((s: number, l: any) => s + l.creditCents, 0);
      if (sumCredit !== totalBaseCents && lignesCredit.length > 0) {
        lignesCredit[0].creditCents += totalBaseCents - sumCredit;
      }
      const ref = `DEP-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`;
      try {
        const je = ctx.seed.construireEcritureValidee({
          entryNumber: `BQ-${dateOp.slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
          date: dateOp,
          journal: 'BQ',
          reference: ref,
          memo: memo || `Dépôt bancaire groupé (${items.length} remise(s))`,
          lines: [
            {
              id: ctx.seed.identifiantSuivantMoteur('jl'),
              accountId: compteBanqueGl.id,
              accountCode: compteBanqueGl.code,
              accountName: compteBanqueGl.name,
              description: memo || `Dépôt groupé sur ${banqueCible.name}`,
              debitCents: totalBaseCents,
              creditCents: 0,
              currency: banqueCible.currency,
            },
            ...lignesCredit,
          ],
          sourceType: 'depot_bancaire',
          createdBy: ctx.actorName,
          periods: ctx.comp.fiscalPeriods || [],
        });
        const txsSup: any[] = [
          {
            id: ctx.seed.identifiantSuivantMoteur('bt'),
            bankAccountId: banqueCible.id,
            date: dateOp,
            description: memo || `Dépôt bancaire groupé (${items.length} effets)`,
            payeeName: 'Remise groupée',
            amountCents: totalForeignCents,
            currency: banqueCible.currency,
            status: 'catégorisée',
            journalEntryId: je.id,
            reference: ref,
          },
        ];
        items.forEach((it: any) => {
          const sourceBank = (ctx.comp.bankAccounts || []).find(
            (b: any) => b.glAccountId === it.sourceAccountId && b.id !== banqueCible.id
          );
          if (sourceBank) {
            txsSup.push({
              id: ctx.seed.identifiantSuivantMoteur('bt'),
              bankAccountId: sourceBank.id,
              date: dateOp,
              description: `Remise vers ${banqueCible.name} (${ref})`,
              payeeName: banqueCible.name,
              amountCents: -Math.round(Number(it.amountCents)),
              currency: sourceBank.currency,
              status: 'catégorisée',
              journalEntryId: je.id,
              reference: ref,
            });
          }
        });
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        ctx.comp.bankTransactions = [...txsSup, ...(ctx.comp.bankTransactions || [])];
        ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
          id: ctx.seed.identifiantSuivantMoteur('aud'),
          timestamp: new Date().toISOString(),
          userId: ctx.session.userId,
          userName: ctx.actorName,
          userRole: ctx.member.role,
          action: 'création',
          entityType: 'Dépôt bancaire groupé',
          entityId: je.id,
          entityLabel: ref,
          afterSummary: `${banqueCible.name} · ${items.length} lignes`,
        });
        await sauvegarderEspaceServeur(ctx.ws);
        res.status(201).json({ ok: true, reference: ref, journalEntry: je });
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Dépôt refusé.' });
      }
    });

    app.post('/api/v1/banque/transactions/importer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const bankAccountId = String(body.bankAccountId || body.bank_account_id || '').trim();
      const banque = (ctx.comp.bankAccounts || []).find((b: any) => String(b.id) === bankAccountId);
      if (!banque) {
        res.status(400).json({ ok: false, detail: 'Compte bancaire introuvable.' });
        return;
      }
      const rawTxs = Array.isArray(body.transactions) ? body.transactions : [];
      if (rawTxs.length === 0) {
        res.status(400).json({ ok: false, detail: 'Aucune transaction à importer.' });
        return;
      }
      const rules = ctx.comp.bankRules || [];
      const nouvellesTxs = rawTxs.map((t: any) => {
        const desc = String(t.description || '').trim();
        const regle = rules.find(
          (r: any) => r.isActive && desc.toUpperCase().includes(String(r.matchValue || '').toUpperCase())
        );
        return {
          ...t,
          id: ctx.seed.identifiantSuivantMoteur('bt_imp'),
          bankAccountId,
          status: 'à_catégoriser',
          suggestedAccountId: regle?.assignAccountId || t.suggestedAccountId,
          suggestedTaxRateId: regle?.assignTaxRateId || t.suggestedTaxRateId,
        };
      });
      ctx.comp.bankTransactions = [...nouvellesTxs, ...(ctx.comp.bankTransactions || [])];
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'création',
        entityType: 'Import bancaire',
        entityId: bankAccountId,
        entityLabel: `${nouvellesTxs.length} lignes importées`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, count: nouvellesTxs.length, transactions: nouvellesTxs });
    });

    app.post('/api/v1/banque/regles/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const regle: Record<string, any> = {
        ...body,
        id: String(body.id || '').trim() || ctx.seed.identifiantSuivantMoteur('br'),
        isActive: body.isActive !== false,
      };
      ctx.comp.bankRules = [regle, ...(ctx.comp.bankRules || [])];
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'création',
        entityType: 'Règle bancaire',
        entityId: regle.id,
        entityLabel: String(regle.name || regle.id),
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, ...regle });
    });

    app.post('/api/v1/banque/regles/:id/basculer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV);
      if (!ctx) return;
      const regle = (ctx.comp.bankRules || []).find((r: any) => String(r.id) === String(req.params.id));
      if (!regle) {
        res.status(404).json({ ok: false, detail: 'Règle bancaire introuvable.' });
        return;
      }
      regle.isActive = !regle.isActive;
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...regle });
    });

    app.post('/api/v1/banque/rapprochements/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV, 'bankReconciliation');
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const bankAccountId = String(body.bankAccountId || body.bank_account_id || '').trim();
      const statementDate = String(body.statementDate || body.statement_date || '').slice(0, 10);
      const endingBalanceCents = Math.round(
        Number(body.endingBalanceCents ?? body.statementEndingBalanceCents ?? body.statement_ending_balance_cents ?? 0)
      );
      const banque = (ctx.comp.bankAccounts || []).find((b: any) => String(b.id) === bankAccountId);
      if (!banque || !statementDate) {
        res.status(400).json({ ok: false, detail: 'Compte bancaire et date de relevé requis.' });
        return;
      }
      ctx.comp.bankReconciliations = Array.isArray(ctx.comp.bankReconciliations) ? ctx.comp.bankReconciliations : [];
      const recPrev = [...ctx.comp.bankReconciliations]
        .filter((r: any) => r.bankAccountId === bankAccountId && r.status === 'clôturé')
        .sort((a: any, b: any) => String(b.statementDate).localeCompare(String(a.statementDate)))[0];
      const rec = {
        id: ctx.seed.identifiantSuivantMoteur('rec'),
        bankAccountId,
        statementDate,
        openingBalanceCents: recPrev ? recPrev.statementEndingBalanceCents : banque.openingBalanceCents || 0,
        statementEndingBalanceCents: endingBalanceCents,
        clearedTransactionIds: Array.isArray(body.clearedTransactionIds) ? body.clearedTransactionIds : [],
        status: 'en_cours',
      };
      ctx.comp.bankReconciliations.unshift(rec);
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, ...rec });
    });

    app.patch('/api/v1/banque/rapprochements/:id/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV);
      if (!ctx) return;
      const rec = (ctx.comp.bankReconciliations || []).find((r: any) => String(r.id) === String(req.params.id));
      if (!rec) {
        res.status(404).json({ ok: false, detail: 'Rapprochement introuvable.' });
        return;
      }
      if (rec.status === 'clôturé') {
        res.status(400).json({ ok: false, detail: 'Rapprochement clôturé non modifiable.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      if (Array.isArray(body.clearedTransactionIds)) {
        rec.clearedTransactionIds = body.clearedTransactionIds.map(String);
      }
      if (body.statementEndingBalanceCents !== undefined || body.statement_ending_balance_cents !== undefined) {
        rec.statementEndingBalanceCents = Math.round(
          Number(body.statementEndingBalanceCents ?? body.statement_ending_balance_cents ?? 0)
        );
      }
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...rec });
    });

    app.post('/api/v1/banque/rapprochements/:id/cloturer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV, 'bankReconciliation');
      if (!ctx) return;
      const rec = (ctx.comp.bankReconciliations || []).find((r: any) => String(r.id) === String(req.params.id));
      if (!rec) {
        res.status(404).json({ ok: false, detail: 'Rapprochement bancaire introuvable.' });
        return;
      }
      const clearedIds: string[] = Array.isArray(req.body?.clearedTransactionIds)
        ? req.body.clearedTransactionIds.map(String)
        : rec.clearedTransactionIds || [];
      rec.clearedTransactionIds = clearedIds;
      const clearedSet = new Set(clearedIds);
      const sommePointees = (ctx.comp.bankTransactions || [])
        .filter((t: any) => t.bankAccountId === rec.bankAccountId && clearedSet.has(t.id))
        .reduce((s: number, t: any) => s + Number(t.amountCents || 0), 0);
      const ecart = Number(rec.statementEndingBalanceCents) - (Number(rec.openingBalanceCents) + sommePointees);
      if (ecart !== 0) {
        res.status(400).json({ ok: false, detail: "L'écart de rapprochement doit être nul avant la clôture." });
        return;
      }
      rec.status = 'clôturé';
      rec.closedAt = new Date().toISOString();
      rec.closedBy = ctx.actorName;
      ctx.comp.bankTransactions = (ctx.comp.bankTransactions || []).map((t: any) =>
        clearedSet.has(t.id) ? { ...t, status: 'rapprochée', reconciliationId: rec.id } : t
      );
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'validation',
        entityType: 'Rapprochement bancaire',
        entityId: rec.id,
        entityLabel: `Relevé ${rec.statementDate}`,
        afterSummary: 'Clôturé avec écart 0,00',
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...rec });
    });

    app.post('/api/v1/banque/rapprochements/:id/rouvrir/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV);
      if (!ctx) return;
      const rec = (ctx.comp.bankReconciliations || []).find((r: any) => String(r.id) === String(req.params.id));
      if (!rec) {
        res.status(404).json({ ok: false, detail: 'Rapprochement bancaire introuvable.' });
        return;
      }
      rec.status = 'en_cours';
      rec.closedAt = undefined;
      ctx.comp.bankTransactions = (ctx.comp.bankTransactions || []).map((t: any) =>
        t.reconciliationId === rec.id ? { ...t, status: 'catégorisée', reconciliationId: undefined } : t
      );
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...rec });
    });

    app.post('/api/v1/banque/cheques/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_GESTION_BANQUE_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const bankAccountId = String(body.bankAccountId || body.bank_account || '').trim();
      const banque = (ctx.comp.bankAccounts || []).find((b: any) => String(b.id) === bankAccountId);
      if (!banque) {
        res.status(400).json({ ok: false, detail: 'Compte bancaire introuvable.' });
        return;
      }
      const amountCents = Math.round(Number(body.amountCents ?? body.amount_cents ?? 0));
      const checkNumber = String(body.checkNumber || body.check_number || '').trim();
      const payeeName = String(body.payeeName || body.payee_name || '').trim();
      const dateOp = String(body.date || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)).slice(0, 10);
      const vendorId = String(body.vendorId || body.vendor_id || '').trim() || undefined;
      const memo = String(body.memo || '').trim();
      if (!checkNumber || !payeeName || !Number.isFinite(amountCents) || amountCents <= 0) {
        res.status(400).json({ ok: false, detail: 'Numéro de chèque, bénéficiaire et montant positif requis.' });
        return;
      }
      const accounts = ctx.comp.accounts || [];
      const compteBanqueGl = accounts.find((a: any) => a.id === banque.glAccountId) || accounts[0];
      const compteCible = vendorId
        ? accounts.find((a: any) => a.code === '2100') || accounts[0]
        : accounts.find((a: any) => a.code === '6200') || accounts[0];
      try {
        const je = ctx.seed.construireEcritureValidee({
          entryNumber: `BQ-${dateOp.slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
          date: dateOp,
          journal: 'BQ',
          reference: `CHQ-${checkNumber}`,
          memo: `Chèque N° ${checkNumber} — ${payeeName}`,
          lines: [
            {
              id: ctx.seed.identifiantSuivantMoteur('jl'),
              accountId: compteCible.id,
              accountCode: compteCible.code,
              accountName: compteCible.name,
              description: memo || `Chèque N° ${checkNumber}`,
              debitCents: amountCents,
              creditCents: 0,
              currency: banque.currency,
            },
            {
              id: ctx.seed.identifiantSuivantMoteur('jl'),
              accountId: compteBanqueGl.id,
              accountCode: compteBanqueGl.code,
              accountName: compteBanqueGl.name,
              description: `Chèque N° ${checkNumber}`,
              debitCents: 0,
              creditCents: amountCents,
              currency: banque.currency,
            },
          ],
          sourceType: 'depense',
          createdBy: ctx.actorName,
          periods: ctx.comp.fiscalPeriods || [],
        });
        const chk = {
          id: ctx.seed.identifiantSuivantMoteur('chk'),
          checkNumber,
          date: dateOp,
          bankAccountId,
          payeeName,
          ...(vendorId ? { vendorId } : {}),
          amountCents,
          memo,
          status: 'émis',
          journalEntryId: je.id,
        };
        ctx.comp.checks = [chk, ...(ctx.comp.checks || [])];
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
          id: ctx.seed.identifiantSuivantMoteur('aud'),
          timestamp: new Date().toISOString(),
          userId: ctx.session.userId,
          userName: ctx.actorName,
          userRole: ctx.member.role,
          action: 'création',
          entityType: 'Chèque',
          entityId: chk.id,
          entityLabel: `CHQ-${checkNumber}`,
          afterSummary: payeeName,
        });
        await sauvegarderEspaceServeur(ctx.ws);
        res.status(201).json({ ok: true, ...chk });
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Erreur comptable.' });
      }
    });

    // --- COMPTABILITÉ : Comptes, Écritures/Extournes, Immobilisations, Budgets ---
    app.post('/api/v1/comptabilite/comptes/enregistrer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_COMPTA_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const code = String(body.code || '').trim();
      const name = String(body.name || '').trim();
      if (!code || !name) {
        res.status(400).json({ ok: false, detail: 'Code et intitulé du compte requis.' });
        return;
      }
      ctx.comp.accounts = Array.isArray(ctx.comp.accounts) ? ctx.comp.accounts : [];
      const idCible = String(body.id || '').trim() || `acc_${code}`;
      const idx = ctx.comp.accounts.findIndex(
        (a: any) => String(a.id) === idCible || String(a.code) === code
      );
      const estCreation = idx < 0;
      const compte = {
        ...(idx >= 0 ? ctx.comp.accounts[idx] : {}),
        ...body,
        id: idx >= 0 ? ctx.comp.accounts[idx].id : idCible,
        code,
        name,
        isActive: body.isActive !== false,
      };
      if (estCreation) {
        ctx.comp.accounts.push(compte);
      } else {
        ctx.comp.accounts[idx] = compte;
      }
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: estCreation ? 'création' : 'modification',
        entityType: 'Compte comptable',
        entityId: compte.id,
        entityLabel: `${code} ${name}`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(estCreation ? 201 : 200).json({ ok: true, ...compte });
    });

    app.post('/api/v1/comptabilite/comptes/:id/fusionner/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_COMPTA_SRV);
      if (!ctx) return;
      const sourceId = String(req.params.id || '').trim();
      const targetId = String(req.body?.targetId || req.body?.target_id || '').trim();
      if (!targetId || sourceId === targetId) {
        res.status(400).json({ ok: false, detail: 'Compte cible distinct requis.' });
        return;
      }
      const cible = (ctx.comp.accounts || []).find((a: any) => String(a.id) === targetId);
      if (!cible) {
        res.status(404).json({ ok: false, detail: 'Compte cible introuvable.' });
        return;
      }
      const utilise = (ctx.comp.journalEntries || []).some((je: any) =>
        (je.lines || []).some((l: any) => String(l.accountId) === sourceId)
      );
      if (utilise) {
        res.status(400).json({
          ok: false,
          detail: "Impossible de fusionner un compte déjà utilisé dans des écritures comptables validées.",
        });
        return;
      }
      ctx.comp.accounts = (ctx.comp.accounts || []).filter((a: any) => String(a.id) !== sourceId);
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'modification',
        entityType: 'Fusion comptes',
        entityId: sourceId,
        entityLabel: `Fusionné vers ${cible.code}`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true });
    });

    app.post('/api/v1/comptabilite/ecritures/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_COMPTA_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const dateOp = String(body.date || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)).slice(0, 10);
      const journal = String(body.journal || 'OD');
      const linesRaw = Array.isArray(body.lines) ? body.lines : [];
      const lines = linesRaw.map((l: any) => {
        const code = String(l.account_code || l.accountCode || '');
        const acc =
          (ctx.comp.accounts || []).find((a: any) => a.id === l.accountId || a.code === code) ||
          ctx.comp.accounts?.[0];
        return {
          id: ctx.seed.identifiantSuivantMoteur('jl'),
          accountId: acc?.id || String(l.accountId || ''),
          accountCode: acc?.code || code,
          accountName: acc?.name || String(l.account_name || l.accountName || ''),
          description: String(l.description || ''),
          debitCents: Math.round(Number(l.debit_cents ?? l.debitCents ?? 0)),
          creditCents: Math.round(Number(l.credit_cents ?? l.creditCents ?? 0)),
          currency: String(l.currency || ctx.comp.settings?.primaryCurrency || 'USD'),
          costCenterId: l.cost_center_id || l.costCenterId || undefined,
          projectId: l.project_id || l.projectId || undefined,
        };
      });
      try {
        const entryNumber = String(
          body.entry_number ||
            body.entryNumber ||
            `${journal}-${dateOp.slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`
        );
        const je = ctx.seed.construireEcritureValidee({
          entryNumber,
          date: dateOp,
          journal,
          reference: String(body.reference || ''),
          memo: String(body.memo || ''),
          lines,
          sourceType: String(body.source_type || 'ecriture_manuelle'),
          createdBy: String(body.created_by || ctx.actorName),
          periods: ctx.comp.fiscalPeriods || [],
        });
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
          id: ctx.seed.identifiantSuivantMoteur('aud'),
          timestamp: new Date().toISOString(),
          userId: ctx.session.userId,
          userName: ctx.actorName,
          userRole: ctx.member.role,
          action: 'création',
          entityType: 'Écriture comptable',
          entityId: je.id,
          entityLabel: je.entryNumber,
          afterSummary: je.memo,
        });
        await sauvegarderEspaceServeur(ctx.ws);
        res.status(201).json({ ok: true, ...je, entry_number: je.entryNumber });
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Écriture invalide.' });
      }
    });

    app.post('/api/v1/comptabilite/ecritures/:id/extourner/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_COMPTA_SRV);
      if (!ctx) return;
      const orig = (ctx.comp.journalEntries || []).find((j: any) => String(j.id) === String(req.params.id));
      if (!orig) {
        res.status(404).json({ ok: false, detail: 'Écriture introuvable.' });
        return;
      }
      if (orig.status === 'extournée') {
        res.status(400).json({ ok: false, detail: 'Cette écriture est déjà extournée.' });
        return;
      }
      const reversalDate = String(
        req.body?.reversalDate || req.body?.reversal_date || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)
      ).slice(0, 10);
      const reason = String(req.body?.reason || 'Contre-passation').trim();
      try {
        const ext = ctx.seed.creerEcritureExtourne({
          original: orig,
          reversalDate,
          entryNumber: `OD-EXT-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
          reason,
          createdBy: ctx.actorName,
          periods: ctx.comp.fiscalPeriods || [],
        });
        orig.status = 'extournée';
        orig.reversedById = ext.id;
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], ext);
        ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
          id: ctx.seed.identifiantSuivantMoteur('aud'),
          timestamp: new Date().toISOString(),
          userId: ctx.session.userId,
          userName: ctx.actorName,
          userRole: ctx.member.role,
          action: 'extourne',
          entityType: 'Écriture comptable',
          entityId: orig.id,
          entityLabel: orig.entryNumber,
          afterSummary: reason,
        });
        await sauvegarderEspaceServeur(ctx.ws);
        res.status(201).json({ ok: true, original: orig, reversal: ext });
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Extourne impossible.' });
      }
    });

    app.post('/api/v1/comptabilite/immobilisations/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_COMPTA_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const immo: Record<string, any> = {
        ...body,
        id: String(body.id || '').trim() || ctx.seed.identifiantSuivantMoteur('fa'),
        accumulatedDepCents: Number(body.accumulatedDepCents ?? 0),
        status: body.status || 'en_service',
      };
      ctx.comp.fixedAssets = [immo, ...(ctx.comp.fixedAssets || [])];
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'création',
        entityType: 'Immobilisation',
        entityId: immo.id,
        entityLabel: `${immo.code || ''} ${immo.name || ''}`.trim(),
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, ...immo });
    });

    app.post('/api/v1/comptabilite/immobilisations/:id/amortir/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_COMPTA_SRV);
      if (!ctx) return;
      const immo = (ctx.comp.fixedAssets || []).find((a: any) => String(a.id) === String(req.params.id));
      if (!immo) {
        res.status(404).json({ ok: false, detail: 'Immobilisation introuvable.' });
        return;
      }
      if (immo.status === 'cédée') {
        res.status(400).json({ ok: false, detail: 'Cette immobilisation est déjà cédée.' });
        return;
      }
      const amortissable = Math.max(
        0,
        Number(immo.acquisitionCostCents) - Number(immo.residualValueCents || 0) - Number(immo.accumulatedDepCents || 0)
      );
      if (amortissable <= 0) {
        res.status(400).json({ ok: false, detail: 'Cette immobilisation est déjà totalement amortie.' });
        return;
      }
      const dateOp = String(req.body?.date || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)).slice(0, 10);
      const mensuel = Math.min(
        amortissable,
        Math.round(
          (Number(immo.acquisitionCostCents) - Number(immo.residualValueCents || 0)) /
            Math.max(1, Number(immo.usefulLifeYears || 1) * 12)
        )
      );
      try {
        const je = ctx.seed.comptabiliserAmortissement({
          asset: immo,
          amountCents: mensuel,
          date: dateOp,
          accounts: ctx.comp.accounts || [],
          periods: ctx.comp.fiscalPeriods || [],
          entryNumber: `IM-${dateOp.slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
          createdBy: ctx.actorName,
        });
        immo.accumulatedDepCents = Number(immo.accumulatedDepCents || 0) + mensuel;
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
          id: ctx.seed.identifiantSuivantMoteur('aud'),
          timestamp: new Date().toISOString(),
          userId: ctx.session.userId,
          userName: ctx.actorName,
          userRole: ctx.member.role,
          action: 'validation',
          entityType: 'Amortissement',
          entityId: immo.id,
          entityLabel: immo.code,
          afterSummary: `${mensuel} cts`,
        });
        await sauvegarderEspaceServeur(ctx.ws);
        res.json({ ok: true, asset: immo, journalEntry: je });
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Erreur comptable.' });
      }
    });

    app.post('/api/v1/comptabilite/immobilisations/:id/ceder/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_COMPTA_SRV);
      if (!ctx) return;
      const immo = (ctx.comp.fixedAssets || []).find((a: any) => String(a.id) === String(req.params.id));
      if (!immo) {
        res.status(404).json({ ok: false, detail: 'Immobilisation introuvable.' });
        return;
      }
      const disposalDate = String(
        req.body?.disposalDate || req.body?.disposal_date || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)
      ).slice(0, 10);
      const disposalAmountCents = Math.round(
        Number(req.body?.disposalAmountCents ?? req.body?.disposal_amount_cents ?? 0)
      );
      const bankAccountId = String(req.body?.bankAccountId || req.body?.bank_account_id || '').trim();
      const compteBanque = bankAccountId
        ? (ctx.comp.bankAccounts || []).find((b: any) => String(b.id) === bankAccountId)
        : (ctx.comp.bankAccounts || [])[0];
      try {
        const je = ctx.seed.comptabiliserCessionImmobilisation({
          asset: immo,
          disposalDate,
          disposalAmountCents,
          bankAccount: compteBanque,
          accounts: ctx.comp.accounts || [],
          periods: ctx.comp.fiscalPeriods || [],
          entryNumber: `IM-${disposalDate.slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
          createdBy: ctx.actorName,
        });
        immo.status = 'cédée';
        immo.disposalDate = disposalDate;
        immo.disposalAmountCents = disposalAmountCents;
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
          id: ctx.seed.identifiantSuivantMoteur('aud'),
          timestamp: new Date().toISOString(),
          userId: ctx.session.userId,
          userName: ctx.actorName,
          userRole: ctx.member.role,
          action: 'validation',
          entityType: 'Cession immobilisation',
          entityId: immo.id,
          entityLabel: immo.code,
          afterSummary: `Prix : ${disposalAmountCents} cts`,
        });
        await sauvegarderEspaceServeur(ctx.ws);
        res.json({ ok: true, asset: immo, journalEntry: je });
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Cession refusée.' });
      }
    });

    app.post('/api/v1/comptabilite/budgets/enregistrer/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_COMPTA_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      ctx.comp.budgets = Array.isArray(ctx.comp.budgets) ? ctx.comp.budgets : [];
      const ligneId = String(body.id || '').trim() || ctx.seed.identifiantSuivantMoteur('bdg');
      const ligne = { ...body, id: ligneId };
      const idx = ctx.comp.budgets.findIndex((b: any) => String(b.id) === ligneId);
      if (idx >= 0) ctx.comp.budgets[idx] = ligne;
      else ctx.comp.budgets.push(ligne);
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(idx >= 0 ? 200 : 201).json({ ok: true, ...ligne });
    });

    app.post('/api/v1/achats/bons-commande/:id/retour-fournisseur/', async (req: Request, res: Response) => {
      const rolesAchats = new Set(['Propriétaire', 'Administrateur', 'Comptable', "Gestionnaire d'achats"]);
      const ctx = await verifierAccesMetierSrv(req, res, rolesAchats);
      if (!ctx) return;
      const poId = String(req.params.id || '').trim();
      const po = (ctx.comp.purchaseOrders || []).find((p: any) => String(p?.id || '') === poId);
      if (!po) {
        res.status(404).json({ ok: false, detail: 'Bon de commande introuvable.' });
        return;
      }
      if (po.status === 'brouillon' || po.status === 'annulé') {
        res.status(400).json({ ok: false, detail: "Ce bon de commande ne peut pas faire l'objet d'un retour fournisseur." });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const rawLineId = String(body.lineId || body.line_id || '').trim();
      const rawProductId = String(body.productId || body.product_id || '').trim();
      const poLines = Array.isArray(po.lines) ? po.lines : [];
      const ligneCible = poLines.find(
        (l: any) =>
          (rawLineId && String(l?.id || '') === rawLineId) ||
          (rawProductId && l?.productId && String(l.productId) === rawProductId)
      );
      if (!ligneCible) {
        res.status(400).json({ ok: false, detail: 'Ligne de bon de commande introuvable.' });
        return;
      }
      const qteRetour = Number(body.quantity || 0);
      const qteRecue = Number(ligneCible.qtyReceived || 0);
      if (!Number.isFinite(qteRetour) || qteRetour <= 0) {
        res.status(400).json({ ok: false, detail: 'La quantité retournée doit être strictement positive.' });
        return;
      }
      if (qteRetour > qteRecue) {
        res.status(400).json({
          ok: false,
          detail: `Quantité retournée (${qteRetour}) supérieure à la quantité reçue (${qteRecue}).`,
        });
        return;
      }

      const reason = String(body.reason || 'Retour fournisseur marchandise').trim().slice(0, 255);
      const dateRetour = String(body.date || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)).slice(0, 10);
      const whId = String(body.warehouseId || body.warehouse_id || po.warehouseId || '').trim() || undefined;
      const prod = ligneCible.productId
        ? (ctx.comp.products || []).find((p: any) => String(p?.id || '') === String(ligneCible.productId))
        : null;
      if (prod && prod.trackInventory && prod.type !== 'service') {
        const dispo = Number(prod.stockQty || 0) - Number(prod.reservedQty || 0);
        if (dispo < qteRetour) {
          res.status(400).json({
            ok: false,
            detail: `Stock disponible insuffisant (${dispo}) pour retourner ${qteRetour} unité(s).`,
          });
          return;
        }
      }

      const unitCostCents = Math.max(0, Math.round(Number(ligneCible.unitCostCents || 0)));
      const subRet = Math.round(qteRetour * unitCostCents);
      const taxRate = (ctx.comp.taxRates || []).find((t: any) => String(t?.id || '') === String(ligneCible.taxRateId || ''));
      const taxPct = Number(taxRate?.ratePercent || 0);
      const taxRet = Math.round((subRet * taxPct) / 100);
      const totRet = subRet + taxRet;
      const numRfa = `AVF-${dateRetour.slice(0, 4)}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const fx = Number(po.exchangeRate || 1) > 0 ? Number(po.exchangeRate || 1) : 1;

      const avoir = {
        id: ctx.seed.identifiantSuivantMoteur('avf'),
        type: 'avoir_fournisseur',
        number: numRfa,
        vendorId: po.vendorId,
        purchaseOrderId: po.id,
        locationId: po.locationId,
        date: dateRetour,
        dueDate: dateRetour,
        currency: po.currency || ctx.comp.settings?.primaryCurrency || 'USD',
        exchangeRate: fx,
        lines: [
          {
            id: ctx.seed.identifiantSuivantMoteur('pl'),
            productId: prod?.id || ligneCible.productId,
            description: ligneCible.description,
            quantity: qteRetour,
            unitPriceCents: unitCostCents,
            discountPercent: 0,
            taxRateId: ligneCible.taxRateId,
            accountId: ligneCible.accountId,
            locationId: po.locationId,
            subtotalCents: subRet,
            taxCents: taxRet,
            totalCents: totRet,
          },
        ],
        subtotalCents: subRet,
        taxTotalCents: taxRet,
        withholdingCents: 0,
        totalCents: totRet,
        paidCents: 0,
        status: 'approuvée',
        notes: `Retour fournisseur sur BC ${po.number} — ${reason}`,
        createdAt: nowIso,
      } as any;

      const accounts = Array.isArray(ctx.comp.accounts) ? ctx.comp.accounts : [];
      const vendor = (ctx.comp.vendors || []).find((v: any) => String(v?.id || '') === String(po.vendorId));
      const compteDebit =
        po.status === 'facturé'
          ? accounts.find((a: any) => ['2100', 'P4-2100'].includes(String(a?.code || '')))
          : accounts.find((a: any) => ['2180', 'P4-2180', '2100', 'P4-2100'].includes(String(a?.code || '')));
      const compteStock =
        (prod?.trackInventory && prod?.inventoryAccountId
          ? accounts.find((a: any) => String(a?.id || '') === String(prod.inventoryAccountId))
          : null) ||
        accounts.find((a: any) => ['1300', 'P4-1300', '1400', '3100', '6140'].includes(String(a?.code || '')));
      let ecriture: any = null;
      if (compteDebit && compteStock && totRet > 0) {
        const subBase = Math.round(subRet * fx);
        const taxBase = Math.round(taxRet * fx);
        const totBase = subBase + taxBase;
        const primaryCur = String(ctx.comp.settings?.primaryCurrency || po.currency || 'USD');
        const lignesGl: any[] = [
          {
            id: ctx.seed.identifiantSuivantMoteur('jel'),
            accountId: String(compteDebit.id),
            accountCode: String(compteDebit.code || ''),
            accountName: String(compteDebit.name || ''),
            description: `Retour fournisseur ${numRfa} — BC ${po.number}`,
            debitCents: totBase,
            creditCents: 0,
            currency: primaryCur,
            contactId: po.vendorId,
            contactName: vendor?.name || '',
          },
          {
            id: ctx.seed.identifiantSuivantMoteur('jel'),
            accountId: String(compteStock.id),
            accountCode: String(compteStock.code || ''),
            accountName: String(compteStock.name || ''),
            description: `Sortie retour ${ligneCible.description}`,
            debitCents: 0,
            creditCents: subBase,
            currency: primaryCur,
            contactId: po.vendorId,
            contactName: vendor?.name || '',
          },
        ];
        if (taxBase > 0) {
          const compteTaxe = accounts.find((a: any) => ['1410', 'P4-1410'].includes(String(a?.code || '')));
          if (compteTaxe) {
            lignesGl.push({
              id: ctx.seed.identifiantSuivantMoteur('jel'),
              accountId: String(compteTaxe.id),
              accountCode: String(compteTaxe.code || ''),
              accountName: String(compteTaxe.name || ''),
              description: `Régularisation TVA retour ${numRfa}`,
              debitCents: 0,
              creditCents: taxBase,
              currency: primaryCur,
            });
          } else {
            lignesGl[1].creditCents = totBase;
          }
        }
        ecriture = {
          id: ctx.seed.identifiantSuivantMoteur('je'),
          entryNumber: `AC-${numRfa}`,
          date: dateRetour,
          journal: 'AC',
          reference: numRfa,
          memo: `Retour fournisseur ${numRfa} sur BC ${po.number} (${vendor?.name || 'Fournisseur'})`,
          lines: lignesGl,
          status: 'validée',
          sourceType: 'avoir_fournisseur',
          sourceId: avoir.id,
          createdBy: ctx.actorName,
          createdAt: nowIso,
        };
        avoir.journalEntryId = ecriture.id;
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], ecriture);
      }

      ligneCible.qtyReceived = Math.max(0, Number((qteRecue - qteRetour).toFixed(3)));
      const totalOrdered = poLines.reduce((acc: number, l: any) => acc + Number(l?.qtyOrdered || 0), 0);
      const totalRecuApres = poLines.reduce((acc: number, l: any) => acc + Number(l?.qtyReceived || 0), 0);
      if (po.status !== 'facturé') {
        po.status = totalRecuApres <= 0 ? 'envoyé' : totalRecuApres < totalOrdered ? 'partiellement_reçu' : 'reçu';
      }

      if (prod && prod.trackInventory && prod.type !== 'service') {
        const beforeStock = Number(prod.stockQty || 0);
        const afterStock = Number((beforeStock - qteRetour).toFixed(3));
        prod.stockQty = afterStock;
        if (whId) {
          prod.stockByWarehouse = prod.stockByWarehouse && typeof prod.stockByWarehouse === 'object' ? prod.stockByWarehouse : {};
          const prevWh = Number(prod.stockByWarehouse[whId] || 0);
          prod.stockByWarehouse[whId] = Number(Math.max(0, prevWh - qteRetour).toFixed(3));
        }
        ctx.comp.inventoryMovements = Array.isArray(ctx.comp.inventoryMovements) ? ctx.comp.inventoryMovements : [];
        ctx.comp.inventoryMovements.unshift({
          id: ctx.seed.identifiantSuivantMoteur('mvt'),
          date: dateRetour,
          productId: prod.id,
          warehouseId: whId,
          type: 'sortie',
          quantity: qteRetour,
          unitCostCents: Math.round(unitCostCents * fx),
          totalCostCents: Math.round(subRet * fx),
          stockAfter: afterStock,
          reference: numRfa,
          reason: `Retour fournisseur BC ${po.number} : ${reason}`,
          journalEntryId: ecriture?.id,
        });
      }

      ctx.comp.purchaseDocuments = Array.isArray(ctx.comp.purchaseDocuments) ? ctx.comp.purchaseDocuments : [];
      ctx.comp.purchaseDocuments.unshift(avoir);
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'création',
        entityType: 'Retour fournisseur',
        entityId: avoir.id,
        entityLabel: numRfa,
        afterSummary: `BC ${po.number} · -${qteRetour} ${ligneCible.description}`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({
        ok: true,
        returnNumber: numRfa,
        creditNote: avoir,
        purchaseOrder: po,
        journalEntryId: ecriture?.id || null,
      });
    });

    // --- ACHATS : Notes de frais ---
    app.post('/api/v1/achats/notes-frais/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_PAIE_PROJETS_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      ctx.comp.expenseClaims = Array.isArray(ctx.comp.expenseClaims) ? ctx.comp.expenseClaims : [];
      const an = String(body.date || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)).slice(0, 4);
      const creee = {
        ...body,
        id: String(body.id || '').trim() || ctx.seed.identifiantSuivantMoteur('ec'),
        number: `NDF-${an}-${String(ctx.comp.expenseClaims.length + 16).padStart(3, '0')}`,
        status: 'soumise',
      };
      ctx.comp.expenseClaims.unshift(creee);
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'création',
        entityType: 'Note de frais employé',
        entityId: creee.id,
        entityLabel: creee.number,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, ...creee });
    });

    app.post('/api/v1/achats/notes-frais/:id/approuver/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_PAIE_PROJETS_SRV);
      if (!ctx) return;
      const note = (ctx.comp.expenseClaims || []).find((x: any) => String(x.id) === String(req.params.id));
      if (!note) {
        res.status(404).json({ ok: false, detail: 'Note de frais introuvable.' });
        return;
      }
      try {
        const je = ctx.seed.comptabiliserProvisionNoteFrais({
          claim: note,
          accounts: ctx.comp.accounts || [],
          taxRates: ctx.comp.taxRates || [],
          periods: ctx.comp.fiscalPeriods || [],
          entryNumber: `OD-${String(note.date).slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
          createdBy: ctx.actorName,
        });
        note.status = 'approuvée';
        note.accrualEntryId = je.id;
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
          id: ctx.seed.identifiantSuivantMoteur('aud'),
          timestamp: new Date().toISOString(),
          userId: ctx.session.userId,
          userName: ctx.actorName,
          userRole: ctx.member.role,
          action: 'validation',
          entityType: 'Note de frais employé',
          entityId: note.id,
          entityLabel: note.number,
        });
        await sauvegarderEspaceServeur(ctx.ws);
        res.json({ ok: true, ...note });
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Approbation refusée.' });
      }
    });

    app.post('/api/v1/achats/notes-frais/:id/refuser/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_PAIE_PROJETS_SRV);
      if (!ctx) return;
      const note = (ctx.comp.expenseClaims || []).find((x: any) => String(x.id) === String(req.params.id));
      if (!note) {
        res.status(404).json({ ok: false, detail: 'Note de frais introuvable.' });
        return;
      }
      note.status = 'refusée';
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...note });
    });

    app.post('/api/v1/achats/notes-frais/:id/rembourser/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_PAIE_PROJETS_SRV);
      if (!ctx) return;
      const note = (ctx.comp.expenseClaims || []).find((x: any) => String(x.id) === String(req.params.id));
      const bankAccountId = String(req.body?.bankAccountId || req.body?.bank_account_id || '').trim();
      const banque = (ctx.comp.bankAccounts || []).find((b: any) => String(b.id) === bankAccountId);
      if (!note || !banque) {
        res.status(400).json({ ok: false, detail: 'Note de frais ou compte bancaire introuvable.' });
        return;
      }
      const dateOp = String(req.body?.date || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)).slice(0, 10);
      try {
        const je = ctx.seed.comptabiliserRemboursementNoteFrais({
          claim: note,
          bankAccount: banque,
          date: dateOp,
          accounts: ctx.comp.accounts || [],
          periods: ctx.comp.fiscalPeriods || [],
          entryNumber: `BQ-${dateOp.slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
          createdBy: ctx.actorName,
        });
        note.status = 'remboursée';
        note.reimbursementEntryId = je.id;
        note.reimbursedBankAccountId = bankAccountId;
        note.reimbursedAt = dateOp;
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        ctx.comp.bankTransactions = [
          {
            id: ctx.seed.identifiantSuivantMoteur('btx'),
            bankAccountId,
            date: dateOp,
            description: `Remboursement note de frais ${note.number}`,
            payeeName: note.employeeName || 'Employé',
            amountCents: -Number(note.totalCents || 0),
            currency: banque.currency || ctx.comp.settings?.primaryCurrency || 'USD',
            status: 'catégorisée',
            journalEntryId: je.id,
            reference: note.number,
          },
          ...(ctx.comp.bankTransactions || []),
        ];
        ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
          id: ctx.seed.identifiantSuivantMoteur('aud'),
          timestamp: new Date().toISOString(),
          userId: ctx.session.userId,
          userName: ctx.actorName,
          userRole: ctx.member.role,
          action: 'validation',
          entityType: 'Remboursement frais',
          entityId: note.id,
          entityLabel: note.number,
        });
        await sauvegarderEspaceServeur(ctx.ws);
        res.json({ ok: true, ...note });
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Remboursement refusé.' });
      }
    });

    // --- PAIE & PROJETS ---
    app.post('/api/v1/paie-projets/employes/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_PAIE_PROJETS_SRV, 'payroll');
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      ctx.comp.employees = Array.isArray(ctx.comp.employees) ? ctx.comp.employees : [];
      const emp: Record<string, any> = {
        ...body,
        id: String(body.id || '').trim() || ctx.seed.identifiantSuivantMoteur('emp'),
        code: String(body.code || '').trim() || `EMP-${String(ctx.comp.employees.length + 1).padStart(3, '0')}`,
        isActive: body.isActive !== false,
      };
      ctx.comp.employees.unshift(emp);
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'création',
        entityType: 'Employé',
        entityId: emp.id,
        entityLabel: `${emp.firstName || ''} ${emp.lastName || ''}`.trim(),
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, ...emp });
    });

    app.post('/api/v1/paie-projets/cycles-paie/executer-snapshot/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_PAIE_PROJETS_SRV, 'payroll');
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const periodLabel = String(body.periodLabel || '').trim();
      const payDate = String(body.payDate || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)).slice(0, 10);
      const payImmediately = Boolean(body.payImmediately);
      const bankAccountId = String(body.bankAccountId || '').trim();
      const bankAccount = bankAccountId
        ? (ctx.comp.bankAccounts || []).find((b: any) => String(b.id) === bankAccountId)
        : undefined;
      const actifs = (ctx.comp.employees || []).filter((e: any) => e.isActive !== false);
      if (actifs.length === 0) {
        res.status(400).json({ ok: false, detail: 'Aucun employé actif pour exécuter la paie.' });
        return;
      }
      try {
        const resPaie = ctx.seed.comptabiliserCyclePaie({
          periodLabel,
          payDate,
          employees: actifs,
          accounts: ctx.comp.accounts || [],
          periods: ctx.comp.fiscalPeriods || [],
          countryPackCode: ctx.comp.settings?.countryPackCode,
          primaryCurrency: ctx.comp.settings?.primaryCurrency || 'USD',
          bankAccount,
          payImmediately,
          entryNumber: `PA-${payDate.slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
          createdBy: ctx.actorName,
        });
        ctx.comp.payRuns = [resPaie.payRun, ...(ctx.comp.payRuns || [])];
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], resPaie.journalEntry);
        await sauvegarderEspaceServeur(ctx.ws);
        res.status(201).json({ ok: true, payRun: resPaie.payRun, journalEntry: resPaie.journalEntry });
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Erreur paie.' });
      }
    });

    app.post('/api/v1/paie-projets/conges/:id/approuver/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_PAIE_PROJETS_SRV);
      if (!ctx) return;
      const conge = (ctx.comp.leaveRequests || []).find((l: any) => String(l.id) === String(req.params.id));
      if (!conge) {
        res.status(404).json({ ok: false, detail: 'Demande de congé introuvable.' });
        return;
      }
      if (conge.status !== 'approuvé' && conge.type === 'annuel') {
        const emp = (ctx.comp.employees || []).find((e: any) => String(e.id) === String(conge.employeeId));
        if (emp) {
          emp.leaveBalanceDays = Math.max(0, Number(emp.leaveBalanceDays || 0) - Number(conge.daysCount || 0));
        }
      }
      conge.status = 'approuvé';
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...conge });
    });

    app.post('/api/v1/paie-projets/conges/:id/refuser/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_PAIE_PROJETS_SRV);
      if (!ctx) return;
      const conge = (ctx.comp.leaveRequests || []).find((l: any) => String(l.id) === String(req.params.id));
      if (!conge) {
        res.status(404).json({ ok: false, detail: 'Demande de congé introuvable.' });
        return;
      }
      conge.status = 'refusé';
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...conge });
    });

    app.post('/api/v1/paie-projets/projets/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_PAIE_PROJETS_SRV, 'projects');
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const code = String(body.code || '').trim().toUpperCase();
      const name = String(body.name || '').trim();
      const customerId = String(body.customerId || '').trim();
      if (!code || !name || !customerId) {
        res.status(400).json({ ok: false, detail: 'Code, nom et client requis pour créer un projet.' });
        return;
      }
      ctx.comp.projects = Array.isArray(ctx.comp.projects) ? ctx.comp.projects : [];
      if (ctx.comp.projects.some((p: any) => String(p.code || '').trim().toUpperCase() === code && p.id !== body.id)) {
        res.status(400).json({ ok: false, detail: `Un projet utilise déjà le code « ${code} ».` });
        return;
      }
      const proj = {
        ...body,
        id: String(body.id || '').trim() || ctx.seed.identifiantSuivantMoteur('prj'),
        code,
        name,
        tasks: Array.isArray(body.tasks) ? body.tasks : [],
      };
      ctx.comp.projects.unshift(proj);
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'création',
        entityType: 'Projet',
        entityId: proj.id,
        entityLabel: `${code} — ${name}`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, ...proj, project: proj });
    });

    app.post('/api/v1/paie-projets/projets/:id/taches/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_PAIE_PROJETS_SRV);
      if (!ctx) return;
      const proj = (ctx.comp.projects || []).find((p: any) => String(p.id) === String(req.params.id));
      if (!proj) {
        res.status(404).json({ ok: false, detail: 'Projet introuvable.' });
        return;
      }
      const title = String(req.body?.title || '').trim();
      if (!title) {
        res.status(400).json({ ok: false, detail: 'Le titre de la tâche est obligatoire.' });
        return;
      }
      const tache = { ...(req.body || {}), id: ctx.seed.identifiantSuivantMoteur('pt'), title };
      proj.tasks = Array.isArray(proj.tasks) ? [...proj.tasks, tache] : [tache];
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, task: tache, project: proj });
    });

    app.post('/api/v1/paie-projets/projets/:id/facturer_heures/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_PAIE_PROJETS_SRV, 'projects');
      if (!ctx) return;
      const proj = (ctx.comp.projects || []).find((p: any) => String(p.id) === String(req.params.id));
      if (!proj) {
        res.status(404).json({ ok: false, detail: 'Projet introuvable.' });
        return;
      }
      const client = (ctx.comp.customers || []).find((c: any) => String(c.id) === String(proj.customerId));
      if (!client) {
        res.status(400).json({ ok: false, detail: 'Client associé au projet introuvable.' });
        return;
      }
      const ids = new Set(
        (Array.isArray(req.body?.timeEntryIds) ? req.body.timeEntryIds : []).map(String)
      );
      const saisies = (ctx.comp.timeEntries || []).filter(
        (t: any) => t.projectId === proj.id && t.isBillable && !t.isBilled && (ids.size === 0 || ids.has(String(t.id)))
      );
      if (saisies.length === 0) {
        res.status(400).json({ ok: false, detail: 'Aucune heure facturable sélectionnée.' });
        return;
      }
      const mode = req.body?.mode === 'validee' ? 'validee' : 'brouillon';
      const dateFacture = ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone);
      const [a, m, j] = dateFacture.split('-').map(Number);
      const dueDt = new Date(Date.UTC(a, (m || 1) - 1, (j || 1) + Math.max(0, Number(client.paymentTermsDays ?? 30))))
        .toISOString()
        .slice(0, 10);
      const prefixe = ctx.comp.settings?.invoicePrefix || 'FAC';
      const annee = dateFacture.slice(0, 4);
      const numFacture = `${prefixe}-${annee}-${String((ctx.comp.salesDocuments || []).length + 1).padStart(4, '0')}`;
      const taxRate =
        (client.defaultTaxId && (ctx.comp.taxRates || []).find((tr: any) => tr.id === client.defaultTaxId)) ||
        (ctx.comp.taxRates || []).find((tr: any) => tr.isActive && tr.ratePercent === 0) ||
        null;
      const tauxPct = Number(taxRate?.ratePercent || 0);
      const compteProduit =
        (ctx.comp.accounts || []).find((ac: any) => ['4120', '7060', '706'].includes(ac.code)) ||
        (ctx.comp.accounts || []).find((ac: any) => ac.type === 'produits') ||
        ctx.comp.accounts[0];
      const lignes = saisies.map((te: any) => {
        const sub = Math.round(Number(te.hours) * Number(te.hourlyRateCents || proj.hourlyRateCents || 0));
        const tax = tauxPct > 0 ? ctx.seed.pourcentageDeCentimes(sub, tauxPct) : 0;
        return {
          id: ctx.seed.identifiantSuivantMoteur('sl'),
          description: `${proj.code} — ${te.description} (${te.hours} h · ${te.date})`,
          quantity: Number(te.hours),
          unitPriceCents: Number(te.hourlyRateCents || proj.hourlyRateCents || 0),
          discountPercent: 0,
          taxRateId: taxRate?.id || '',
          accountId: compteProduit?.id || '',
          projectId: proj.id,
          subtotalCents: sub,
          taxCents: tax,
          totalCents: sub + tax,
        };
      });
      const statutFinal = mode === 'validee' ? 'envoyée' : 'brouillon';
      const doc: any = {
        id: ctx.seed.identifiantSuivantMoteur('inv'),
        type: 'facture',
        number: numFacture,
        customerId: client.id,
        date: dateFacture,
        dueDate: dueDt,
        currency: client.currency || ctx.comp.settings?.primaryCurrency || 'USD',
        exchangeRate: 1,
        lines: lignes,
        shippingCents: 0,
        depositAppliedCents: 0,
        subtotalCents: lignes.reduce((s: number, l: any) => s + l.subtotalCents, 0),
        discountTotalCents: 0,
        taxTotalCents: lignes.reduce((s: number, l: any) => s + l.taxCents, 0),
        withholdingCents: 0,
        totalCents: lignes.reduce((s: number, l: any) => s + l.totalCents, 0),
        paidCents: 0,
        status: statutFinal,
        templateStyle: 'moderne',
        shareToken: `pub_${Date.now().toString(36)}`,
        createdAt: new Date().toISOString(),
      };
      if (mode === 'validee') {
        try {
          const je = ctx.seed.comptabiliserDocumentVente({
            doc,
            customerName: client.name,
            accounts: ctx.comp.accounts || [],
            taxRates: ctx.comp.taxRates || [],
            products: ctx.comp.products || [],
            periods: ctx.comp.fiscalPeriods || [],
            entryNumber: `EC-${annee}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
            createdBy: ctx.actorName,
          });
          doc.journalEntryId = je.id;
          ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        } catch (err) {
          res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Facturation refusée.' });
          return;
        }
      }
      ctx.comp.salesDocuments = [doc, ...(ctx.comp.salesDocuments || [])];
      const billedIds = new Set(saisies.map((s: any) => s.id));
      ctx.comp.timeEntries = (ctx.comp.timeEntries || []).map((te: any) =>
        billedIds.has(te.id) ? { ...te, isBilled: true, invoiceId: doc.id } : te
      );
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({
        ok: true,
        invoiceId: doc.id,
        invoiceNumber: doc.number,
        status: statutFinal,
      });
    });

    app.post('/api/v1/paie-projets/saisies-temps/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_PAIE_PROJETS_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const te = {
        ...body,
        id: ctx.seed.identifiantSuivantMoteur('te'),
        isBilled: false,
      };
      ctx.comp.timeEntries = [te, ...(ctx.comp.timeEntries || [])];
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, ...te });
    });

    app.post('/api/v1/paie-projets/saisies-temps/feuille-hebdo/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_PAIE_PROJETS_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const proj = (ctx.comp.projects || []).find((p: any) => String(p.id) === String(body.projectId));
      const emp = (ctx.comp.employees || []).find((e: any) => String(e.id) === String(body.employeeId));
      if (!proj || !emp) {
        res.status(400).json({ ok: false, detail: 'Projet ou collaborateur invalide.' });
        return;
      }
      const entries = (Array.isArray(body.entries) ? body.entries : []).filter(
        (e: any) => Number.isFinite(Number(e.hours)) && Number(e.hours) > 0
      );
      if (entries.length === 0) {
        res.status(400).json({ ok: false, detail: 'Saisissez au moins une journée avec des heures positives.' });
        return;
      }
      const creees = entries.map((e: any) => ({
        id: ctx.seed.identifiantSuivantMoteur('te'),
        projectId: proj.id,
        employeeId: emp.id,
        date: String(e.date).slice(0, 10),
        hours: Math.round(Number(e.hours) * 100) / 100,
        hourlyRateCents: Number(proj.hourlyRateCents || 0),
        description: String(e.description || 'Feuille de temps hebdomadaire').trim(),
        isBillable: Boolean(e.isBillable),
        isBilled: false,
      }));
      ctx.comp.timeEntries = [...creees, ...(ctx.comp.timeEntries || [])];
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, createdCount: creees.length, entries: creees });
    });

    // --- VENTES : Documents (envoi/statut) & CRM (Opportunités, Contrats, Avis) ---
    app.post('/api/v1/ventes/documents/:id/marquer-envoi/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_VENTES_CRM_SRV);
      if (!ctx) return;
      const doc = (ctx.comp.salesDocuments || []).find((d: any) => String(d.id) === String(req.params.id));
      if (!doc) {
        res.status(404).json({ ok: false, detail: 'Document de vente introuvable.' });
        return;
      }
      if (doc.status === 'annulée') {
        res.status(400).json({ ok: false, detail: 'Un document annulé ne peut plus changer de statut.' });
        return;
      }
      const cible = String(req.body?.status || 'envoyée').trim();
      const nowIso = new Date().toISOString();
      if (doc.status === 'brouillon' && !doc.journalEntryId && ['facture', 'note_credit', 'recu_vente'].includes(doc.type)) {
        const client = (ctx.comp.customers || []).find((c: any) => String(c.id) === String(doc.customerId));
        try {
          const je = ctx.seed.comptabiliserDocumentVente({
            doc,
            customerName: client?.name || 'Client',
            accounts: ctx.comp.accounts || [],
            taxRates: ctx.comp.taxRates || [],
            products: ctx.comp.products || [],
            periods: ctx.comp.fiscalPeriods || [],
            entryNumber: `EC-${String(doc.date).slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
            createdBy: ctx.actorName,
          });
          doc.journalEntryId = je.id;
          ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        } catch (err) {
          res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Validation refusée.' });
          return;
        }
      }
      doc.status = cible;
      if (cible === 'envoyée' && !doc.sentAt) doc.sentAt = nowIso;
      if (cible === 'vue' && !doc.viewedAt) doc.viewedAt = nowIso;
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'modification',
        entityType: 'Document de vente',
        entityId: doc.id,
        entityLabel: doc.number,
        afterSummary: `Statut → ${cible}`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...doc });
    });

    app.post('/api/v1/ventes/opportunites/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_VENTES_CRM_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      ctx.comp.crmOpportunities = Array.isArray(ctx.comp.crmOpportunities) ? ctx.comp.crmOpportunities : [];
      const oppId = String(body.id || '').trim() || ctx.seed.identifiantSuivantMoteur('opp');
      const idx = ctx.comp.crmOpportunities.findIndex((o: any) => String(o.id) === oppId);
      const estCreation = idx < 0;
      const opp = {
        ...(idx >= 0 ? ctx.comp.crmOpportunities[idx] : {}),
        ...body,
        id: oppId,
        code: String(body.code || (idx >= 0 ? ctx.comp.crmOpportunities[idx].code : '') || `OPP-${String(ctx.comp.crmOpportunities.length + 1).padStart(3, '0')}`),
      };
      if (estCreation) ctx.comp.crmOpportunities.unshift(opp);
      else ctx.comp.crmOpportunities[idx] = opp;
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: estCreation ? 'création' : 'modification',
        entityType: 'Opportunité CRM',
        entityId: opp.id,
        entityLabel: opp.title,
        afterSummary: `Étape : ${opp.stage}`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(estCreation ? 201 : 200).json({ ok: true, ...opp });
    });

    app.patch('/api/v1/ventes/opportunites/:id/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_VENTES_CRM_SRV);
      if (!ctx) return;
      const idx = (ctx.comp.crmOpportunities || []).findIndex((o: any) => String(o.id) === String(req.params.id));
      if (idx < 0) {
        res.status(404).json({ ok: false, detail: 'Opportunité CRM introuvable.' });
        return;
      }
      ctx.comp.crmOpportunities[idx] = { ...ctx.comp.crmOpportunities[idx], ...(req.body || {}) };
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...ctx.comp.crmOpportunities[idx] });
    });

    app.post('/api/v1/ventes/opportunites/:id/convertir_en_devis/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_VENTES_CRM_SRV);
      if (!ctx) return;
      const opp = (ctx.comp.crmOpportunities || []).find((o: any) => String(o.id) === String(req.params.id));
      if (!opp) {
        res.status(404).json({ ok: false, detail: 'Opportunité CRM introuvable.' });
        return;
      }
      const client =
        (ctx.comp.customers || []).find((c: any) => String(c.id) === String(opp.customerId)) ||
        (ctx.comp.customers || [])[0];
      if (!client) {
        res.status(400).json({ ok: false, detail: 'Aucun client associé.' });
        return;
      }
      const dateStr = ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone);
      const numero = `${ctx.comp.settings?.quotePrefix || 'DEV'}-${dateStr.slice(0, 4)}-${String((ctx.comp.salesDocuments || []).length + 1).padStart(4, '0')}`;
      const tr = (ctx.comp.taxRates || []).find((t: any) => t.id === (client.defaultTaxId || 'tax_tca10'));
      const sub = Math.max(0, Math.round(Number(opp.estimatedAmountCents || 0)));
      const taxe = ctx.seed.pourcentageDeCentimes(sub, tr?.ratePercent || 0);
      const devis = {
        id: ctx.seed.identifiantSuivantMoteur('quo'),
        type: 'devis',
        number: numero,
        customerId: client.id,
        date: dateStr,
        dueDate: opp.expectedCloseDate || dateStr,
        currency: opp.currency || client.currency || ctx.comp.settings?.primaryCurrency || 'USD',
        exchangeRate: 1,
        lines: [
          {
            id: ctx.seed.identifiantSuivantMoteur('sl'),
            description: opp.title,
            quantity: 1,
            unitPriceCents: sub,
            discountPercent: 0,
            taxRateId: tr?.id || '',
            accountId: 'acc_4100',
            subtotalCents: sub,
            taxCents: taxe,
            totalCents: sub + taxe,
          },
        ],
        shippingCents: 0,
        depositAppliedCents: 0,
        subtotalCents: sub,
        discountTotalCents: 0,
        taxTotalCents: taxe,
        withholdingCents: 0,
        totalCents: sub + taxe,
        paidCents: 0,
        status: 'envoyée',
        notes: opp.notes || `Devis issu de l'opportunité CRM : ${opp.title}`,
        templateStyle: 'moderne',
        shareToken: `pub_${Date.now().toString(36)}`,
        createdAt: new Date().toISOString(),
      };
      ctx.comp.salesDocuments = [devis, ...(ctx.comp.salesDocuments || [])];
      if (opp.stage === 'prospect' || opp.stage === 'qualification') {
        opp.stage = 'offre_envoyee';
      }
      opp.convertedDocId = devis.id;
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, devis, opportunity: opp });
    });

    app.post('/api/v1/ventes/contrats/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_VENTES_CRM_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      ctx.comp.crmContracts = Array.isArray(ctx.comp.crmContracts) ? ctx.comp.crmContracts : [];
      const cId = String(body.id || '').trim() || ctx.seed.identifiantSuivantMoteur('ctr');
      const idx = ctx.comp.crmContracts.findIndex((c: any) => String(c.id) === cId);
      const estCreation = idx < 0;
      const contrat = {
        ...(idx >= 0 ? ctx.comp.crmContracts[idx] : {}),
        ...body,
        id: cId,
        number: String(body.number || (idx >= 0 ? ctx.comp.crmContracts[idx].number : '') || `CTR-${new Date().getFullYear()}-${String(ctx.comp.crmContracts.length + 1).padStart(3, '0')}`),
      };
      if (estCreation) ctx.comp.crmContracts.unshift(contrat);
      else ctx.comp.crmContracts[idx] = contrat;
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: estCreation ? 'création' : 'modification',
        entityType: 'Contrat client',
        entityId: contrat.id,
        entityLabel: contrat.number,
        afterSummary: contrat.title,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(estCreation ? 201 : 200).json({ ok: true, ...contrat });
    });

    app.patch('/api/v1/ventes/contrats/:id/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_VENTES_CRM_SRV);
      if (!ctx) return;
      const idx = (ctx.comp.crmContracts || []).findIndex((c: any) => String(c.id) === String(req.params.id));
      if (idx < 0) {
        res.status(404).json({ ok: false, detail: 'Contrat client introuvable.' });
        return;
      }
      ctx.comp.crmContracts[idx] = { ...ctx.comp.crmContracts[idx], ...(req.body || {}) };
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...ctx.comp.crmContracts[idx] });
    });

    app.post('/api/v1/ventes/avis/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_VENTES_CRM_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const avis = { ...body, id: String(body.id || '').trim() || ctx.seed.identifiantSuivantMoteur('rev') };
      ctx.comp.customerReviews = [avis, ...(ctx.comp.customerReviews || [])];
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, ...avis });
    });

    app.post('/api/v1/ventes/avis/:id/basculer-publication/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_VENTES_CRM_SRV);
      if (!ctx) return;
      const avis = (ctx.comp.customerReviews || []).find((r: any) => String(r.id) === String(req.params.id));
      if (!avis) {
        res.status(404).json({ ok: false, detail: 'Avis client introuvable.' });
        return;
      }
      avis.isPublished = !avis.isPublished;
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...avis });
    });

    app.post('/api/v1/ventes/documents/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_VENTES_CRM_SRV);
      if (!ctx) return;
      const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const customerId = String(b.customer || b.customerId || '').trim();
      const client = (ctx.comp.customers || []).find((c: any) => String(c.id) === customerId);
      if (!client) {
        res.status(400).json({ ok: false, detail: 'Client introuvable dans cette entreprise.' });
        return;
      }
      const docType = String(b.type || 'facture').trim();
      const dateStr = String(b.date || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)).slice(0, 10);
      const dueDate = String(b.due_date || b.dueDate || dateStr).slice(0, 10);
      const linesRaw = Array.isArray(b.lines) ? b.lines : [];
      const lines = linesRaw.map((l: any) => ({
        id: ctx.seed.identifiantSuivantMoteur('sl'),
        productId: l.product || l.productId || undefined,
        description: String(l.description || ''),
        quantity: Number(l.quantity || 1),
        unitPriceCents: Math.round(Number(l.unit_price_cents ?? l.unitPriceCents ?? 0)),
        discountPercent: Number(l.discount_percent ?? l.discountPercent ?? 0),
        taxRateId: String(l.tax_rate_id || l.taxRateId || ''),
        accountId: String(l.account_id || l.accountId || 'acc_4100'),
        costCenterId: l.cost_center_id || l.costCenterId || undefined,
        locationId: l.location_id || l.locationId || undefined,
        projectId: l.project_id || l.projectId || undefined,
        billableCustomerId: l.billable_customer_id || l.billableCustomerId || undefined,
        subtotalCents: Math.round(Number(l.subtotal_cents ?? l.subtotalCents ?? 0)),
        taxCents: Math.round(Number(l.tax_cents ?? l.taxCents ?? 0)),
        totalCents: Math.round(Number(l.total_cents ?? l.totalCents ?? 0)),
      }));
      const docId = String(b.id || '').trim() || ctx.seed.identifiantSuivantMoteur(docType === 'devis' ? 'quo' : 'inv');
      const numero = String(b.number || '').trim() || `FAC-${dateStr.slice(0, 4)}-${String((ctx.comp.salesDocuments || []).length + 1).padStart(4, '0')}`;
      const statusInit = String(b.status || 'brouillon').trim();
      const doc: any = {
        id: docId,
        type: docType,
        number: numero,
        customerId: client.id,
        date: dateStr,
        dueDate,
        currency: String(b.currency || client.currency || ctx.comp.settings?.primaryCurrency || 'USD'),
        exchangeRate: Number(b.exchange_rate ?? b.exchangeRate ?? 1) || 1,
        lines,
        shippingCents: Math.round(Number(b.shipping_cents ?? b.shippingCents ?? 0)),
        depositAppliedCents: Math.round(Number(b.deposit_applied_cents ?? b.depositAppliedCents ?? 0)),
        subtotalCents: Math.round(Number(b.subtotal_cents ?? b.subtotalCents ?? 0)),
        discountTotalCents: Math.round(Number(b.discount_total_cents ?? b.discountTotalCents ?? 0)),
        taxTotalCents: Math.round(Number(b.tax_total_cents ?? b.taxTotalCents ?? 0)),
        withholdingCents: Math.round(Number(b.withholding_cents ?? b.withholdingCents ?? 0)),
        totalCents: Math.round(Number(b.total_cents ?? b.totalCents ?? 0)),
        paidCents: 0,
        status: statusInit,
        notes: String(b.notes || ''),
        legalMentions: String(b.legal_mentions || b.legalMentions || ''),
        templateStyle: String(b.template_style || b.templateStyle || 'moderne'),
        shareToken: `pub_${Date.now().toString(36)}`,
        createdAt: new Date().toISOString(),
      };
      if (statusInit !== 'brouillon' && ['facture', 'note_credit', 'recu_vente'].includes(docType)) {
        try {
          const je = ctx.seed.comptabiliserDocumentVente({
            doc,
            customerName: client.name,
            accounts: ctx.comp.accounts || [],
            taxRates: ctx.comp.taxRates || [],
            products: ctx.comp.products || [],
            periods: ctx.comp.fiscalPeriods || [],
            entryNumber: `EC-${dateStr.slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
            createdBy: ctx.actorName,
          });
          doc.journalEntryId = je.id;
          ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        } catch (err) {
          res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Comptabilisation refusée.' });
          return;
        }
      }
      ctx.comp.salesDocuments = [doc, ...(ctx.comp.salesDocuments || [])];
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, ...doc });
    });

    app.patch('/api/v1/ventes/documents/:id/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_VENTES_CRM_SRV);
      if (!ctx) return;
      const doc = (ctx.comp.salesDocuments || []).find((d: any) => String(d.id) === String(req.params.id));
      if (!doc) {
        res.status(404).json({ ok: false, detail: 'Document de vente introuvable.' });
        return;
      }
      const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      if (b.status !== undefined) doc.status = String(b.status);
      if (b.notes !== undefined) doc.notes = String(b.notes);
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...doc });
    });

    app.post('/api/v1/ventes/documents/:id/valider/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_VENTES_CRM_SRV);
      if (!ctx) return;
      const doc = (ctx.comp.salesDocuments || []).find((d: any) => String(d.id) === String(req.params.id));
      if (!doc) {
        res.status(404).json({ ok: false, detail: 'Document introuvable.' });
        return;
      }
      const client = (ctx.comp.customers || []).find((c: any) => String(c.id) === String(doc.customerId));
      if (doc.status === 'brouillon' && !doc.journalEntryId && ['facture', 'note_credit', 'recu_vente'].includes(doc.type)) {
        try {
          const je = ctx.seed.comptabiliserDocumentVente({
            doc,
            customerName: client?.name || 'Client',
            accounts: ctx.comp.accounts || [],
            taxRates: ctx.comp.taxRates || [],
            products: ctx.comp.products || [],
            periods: ctx.comp.fiscalPeriods || [],
            entryNumber: `EC-${String(doc.date).slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
            createdBy: ctx.actorName,
          });
          doc.journalEntryId = je.id;
          ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        } catch (err) {
          res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Validation refusée.' });
          return;
        }
      }
      doc.status = 'envoyée';
      doc.sentAt = doc.sentAt || new Date().toISOString();
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...doc });
    });

    app.post('/api/v1/ventes/documents/:id/annuler/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_VENTES_CRM_SRV);
      if (!ctx) return;
      const doc = (ctx.comp.salesDocuments || []).find((d: any) => String(d.id) === String(req.params.id));
      if (!doc) {
        res.status(404).json({ ok: false, detail: 'Document introuvable.' });
        return;
      }
      if (doc.journalEntryId) {
        const orig = (ctx.comp.journalEntries || []).find((j: any) => j.id === doc.journalEntryId);
        if (orig && orig.status !== 'extournée') {
          try {
            const ext = ctx.seed.creerEcritureExtourne({
              original: orig,
              reversalDate: ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone),
              entryNumber: `OD-EXT-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
              reason: `Annulation ${doc.number}`,
              createdBy: ctx.actorName,
              periods: ctx.comp.fiscalPeriods || [],
            });
            orig.status = 'extournée';
            orig.reversedById = ext.id;
            ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], ext);
          } catch (err) {
            res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Annulation refusée.' });
            return;
          }
        }
      }
      doc.status = 'annulée';
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, ...doc });
    });

    app.post('/api/v1/ventes/documents/:id/convertir_en_facture/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_VENTES_CRM_SRV);
      if (!ctx) return;
      const devis = (ctx.comp.salesDocuments || []).find((d: any) => String(d.id) === String(req.params.id));
      if (!devis) {
        res.status(404).json({ ok: false, detail: 'Devis introuvable.' });
        return;
      }
      const client = (ctx.comp.customers || []).find((c: any) => String(c.id) === String(devis.customerId));
      const dateStr = ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone);
      const numero = `${ctx.comp.settings?.invoicePrefix || 'FAC'}-${dateStr.slice(0, 4)}-${String((ctx.comp.salesDocuments || []).length + 1).padStart(4, '0')}`;
      const facture: any = {
        ...devis,
        id: ctx.seed.identifiantSuivantMoteur('inv'),
        type: 'facture',
        number: numero,
        date: dateStr,
        status: 'envoyée',
        paidCents: 0,
        sourceQuoteId: devis.id,
        createdAt: new Date().toISOString(),
      };
      try {
        const je = ctx.seed.comptabiliserDocumentVente({
          doc: facture,
          customerName: client?.name || 'Client',
          accounts: ctx.comp.accounts || [],
          taxRates: ctx.comp.taxRates || [],
          products: ctx.comp.products || [],
          periods: ctx.comp.fiscalPeriods || [],
          entryNumber: `EC-${dateStr.slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
          createdBy: ctx.actorName,
        });
        facture.journalEntryId = je.id;
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Conversion refusée.' });
        return;
      }
      devis.status = 'acceptée';
      ctx.comp.salesDocuments = [facture, ...(ctx.comp.salesDocuments || [])];
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, ...facture });
    });

    app.post('/api/v1/ventes/encaissements/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_VENTES_CRM_SRV);
      if (!ctx) return;
      const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const customerId = String(b.customer || b.customerId || '').trim();
      const bankAccountId = String(b.bank_account_id || b.bankAccountId || '').trim();
      const client = (ctx.comp.customers || []).find((c: any) => String(c.id) === customerId);
      const banque = (ctx.comp.bankAccounts || []).find((bk: any) => String(bk.id) === bankAccountId);
      if (!client || !banque) {
        res.status(400).json({ ok: false, detail: 'Client ou compte bancaire introuvable.' });
        return;
      }
      const allocations = Array.isArray(b.allocations) ? b.allocations : [];
      const dateStr = String(b.date || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)).slice(0, 10);
      const paiement: any = {
        id: ctx.seed.identifiantSuivantMoteur('cpay'),
        number: String(b.number || `ENC-${dateStr.slice(0, 4)}-${String((ctx.comp.customerPayments || []).length + 1).padStart(4, '0')}`),
        customerId: client.id,
        date: dateStr,
        bankAccountId: banque.id,
        method: b.method || 'virement',
        currency: String(b.currency || banque.currency || ctx.comp.settings?.primaryCurrency || 'USD'),
        exchangeRate: Number(b.exchange_rate ?? b.exchangeRate ?? 1) || 1,
        amountCents: Math.round(Number(b.amount_cents ?? b.amountCents ?? 0)),
        isDeposit: Boolean(b.is_deposit ?? b.isDeposit),
        allocations,
        reference: String(b.reference || ''),
        notes: String(b.notes || ''),
        createdAt: new Date().toISOString(),
      };
      try {
        const je = ctx.seed.comptabiliserEncaissementClient({
          payment: paiement,
          customerName: client.name,
          bankAccount: banque,
          invoices: ctx.comp.salesDocuments || [],
          accounts: ctx.comp.accounts || [],
          periods: ctx.comp.fiscalPeriods || [],
          entryNumber: `BQ-${dateStr.slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
          createdBy: ctx.actorName,
        });
        paiement.journalEntryId = je.id;
        ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], je);
        for (const al of allocations) {
          const doc = (ctx.comp.salesDocuments || []).find((d: any) => String(d.id) === String(al.documentId));
          if (doc) {
            doc.paidCents = Number(doc.paidCents || 0) + Math.round(Number(al.amountCents || 0));
            const netDue = Number(doc.totalCents || 0) - Number(doc.withholdingCents || 0);
            doc.status = doc.paidCents >= netDue ? 'payée' : 'partiellement_payée';
          }
        }
        ctx.comp.customerPayments = [paiement, ...(ctx.comp.customerPayments || [])];
        await sauvegarderEspaceServeur(ctx.ws);
        res.status(201).json({ ok: true, ...paiement });
      } catch (err) {
        res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Encaissement refusé.' });
        return;
      }
    });

    // =========================================================================
    // TRANSFERTS INTER-ENTREPÔTS & CAMPAGNES D'INVENTAIRE PHYSIQUE
    // =========================================================================
    const ROLES_TOUS_STOCKS_SRV = new Set([
      'Propriétaire',
      'Administrateur',
      'Comptable',
      'Comptable externe',
      'Gestionnaire de ventes',
      "Gestionnaire d'achats",
      'Caissier',
      'Employé',
      'Lecture seule',
    ]);
    const ROLES_STOCKS_AVANCES_SRV = new Set([
      'Propriétaire',
      'Administrateur',
      'Comptable',
      'Gestionnaire de ventes',
      "Gestionnaire d'achats",
    ]);

    const obtenirQteEntrepotSrv = (prod: any, wh: any): number => {
      const sbw = prod?.stockByWarehouse && typeof prod.stockByWarehouse === 'object' ? prod.stockByWarehouse : null;
      if (sbw && Object.prototype.hasOwnProperty.call(sbw, String(wh.id))) {
        return Number(sbw[String(wh.id)] || 0);
      }
      if ((!sbw || Object.keys(sbw).length === 0) && wh?.isDefault) {
        return Number(prod?.stockQty || 0);
      }
      return 0;
    };

    const appliquerMvtEntrepotSrv = (
      comp: any,
      prod: any,
      wh: any,
      deltaQty: number,
      mvt: {
        type: 'entree' | 'sortie' | 'ajustement';
        date: string;
        reference: string;
        reason: string;
        journalEntryId?: string;
        unitCostCents?: number;
      },
      seed: any
    ) => {
      const sbw = prod.stockByWarehouse && typeof prod.stockByWarehouse === 'object' ? { ...prod.stockByWarehouse } : {};
      if (Object.keys(sbw).length === 0 && wh?.isDefault) {
        sbw[String(wh.id)] = Number(prod.stockQty || 0);
      }
      const prevWh = Number(sbw[String(wh.id)] || 0);
      const nextWh = Number((prevWh + deltaQty).toFixed(4));
      sbw[String(wh.id)] = nextWh;
      prod.stockByWarehouse = sbw;
      prod.stockQty = Number((Number(prod.stockQty || 0) + deltaQty).toFixed(4));
      const unitCostCents = Math.max(0, Math.round(Number(mvt.unitCostCents ?? prod.purchaseCostCents ?? 0)));
      const qteAbs = Math.abs(deltaQty);
      const movementObj = {
        id: seed.identifiantSuivantMoteur('mvt'),
        productId: String(prod.id),
        date: mvt.date,
        type: mvt.type,
        quantity: mvt.type === 'ajustement' ? deltaQty : qteAbs,
        unitCostCents,
        totalCostCents: Math.round(qteAbs * unitCostCents),
        reference: mvt.reference,
        reason: mvt.reason,
        warehouseId: String(wh.id),
        journalEntryId: mvt.journalEntryId,
        createdAt: new Date().toISOString(),
      };
      comp.inventoryMovements = Array.isArray(comp.inventoryMovements) ? comp.inventoryMovements : [];
      comp.inventoryMovements.unshift(movementObj);
      return movementObj;
    };

    app.get('/api/v1/ventes/transferts-stock/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_TOUS_STOCKS_SRV);
      if (!ctx) return;
      const results = Array.isArray(ctx.comp.stockTransfers) ? ctx.comp.stockTransfers : [];
      res.json({ ok: true, results });
    });

    app.post('/api/v1/ventes/transferts-stock/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_STOCKS_AVANCES_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const warehouses = Array.isArray(ctx.comp.warehouses) ? ctx.comp.warehouses : [];
      const srcWh = warehouses.find((w: any) => String(w.id) === String(body.sourceWarehouseId || ''));
      const dstWh = warehouses.find((w: any) => String(w.id) === String(body.destWarehouseId || ''));
      if (!srcWh || !dstWh) {
        res.status(400).json({ ok: false, detail: 'Sélectionnez un entrepôt source et un entrepôt destination valides.' });
        return;
      }
      if (String(srcWh.id) === String(dstWh.id)) {
        res.status(400).json({ ok: false, detail: "L'entrepôt destination doit être différent de l'entrepôt source." });
        return;
      }
      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      if (rawLines.length === 0) {
        res.status(400).json({ ok: false, detail: 'Ajoutez au moins un article à transférer.' });
        return;
      }
      const products = Array.isArray(ctx.comp.products) ? ctx.comp.products : [];
      const resolvedLines: Array<{ prod: any; qty: number; line: any }> = [];
      for (const item of rawLines) {
        if (!item || typeof item !== 'object') continue;
        const qty = Number(item.quantity || 0);
        if (!Number.isFinite(qty) || qty <= 0) {
          res.status(400).json({ ok: false, detail: 'Chaque quantité transférée doit être strictement positive.' });
          return;
        }
        const prod = products.find((p: any) => String(p.id) === String(item.productId || ''));
        if (!prod) {
          res.status(400).json({ ok: false, detail: 'Un article sélectionné pour le transfert est introuvable.' });
          return;
        }
        resolvedLines.push({
          prod,
          qty,
          line: {
            productId: String(prod.id),
            productName: prod.name,
            sku: prod.sku,
            quantity: qty,
            unitCostCents: Math.max(0, Math.round(Number(prod.purchaseCostCents || 0))),
          },
        });
      }
      if (resolvedLines.length === 0) {
        res.status(400).json({ ok: false, detail: 'Ajoutez au moins un article valide à transférer.' });
        return;
      }
      const statusReq = body.status === 'brouillon' ? 'brouillon' : 'en_transit';
      const dateStr = String(body.date || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)).slice(0, 10);
      ctx.comp.stockTransfers = Array.isArray(ctx.comp.stockTransfers) ? ctx.comp.stockTransfers : [];
      const numero = `TRF-${dateStr.slice(0, 4)}-${String(ctx.comp.stockTransfers.length + 1).padStart(4, '0')}`;
      const nowIso = new Date().toISOString();

      if (statusReq === 'en_transit') {
        for (const { prod, qty } of resolvedLines) {
          const dispo = obtenirQteEntrepotSrv(prod, srcWh);
          if (prod.trackInventory && (dispo < qty || Number(prod.stockQty || 0) < qty)) {
            res.status(400).json({
              ok: false,
              detail: `Stock insuffisant dans « ${srcWh.name} » pour « ${prod.name} » (disponible : ${dispo}).`,
            });
            return;
          }
        }
        for (const { prod, qty } of resolvedLines) {
          appliquerMvtEntrepotSrv(
            ctx.comp,
            prod,
            srcWh,
            -qty,
            {
              type: 'sortie',
              date: dateStr,
              reference: numero,
              reason: `Transfert vers ${dstWh.name}`,
            },
            ctx.seed
          );
        }
      }

      const tr = {
        id: ctx.seed.identifiantSuivantMoteur('trf'),
        number: numero,
        date: dateStr,
        sourceWarehouseId: String(srcWh.id),
        destWarehouseId: String(dstWh.id),
        status: statusReq,
        lines: resolvedLines.map((x) => x.line),
        notes: String(body.notes || '').trim().slice(0, 1000),
        createdBy: ctx.actorName,
        dispatchedAt: statusReq === 'en_transit' ? nowIso : null,
        receivedAt: null,
        cancelledAt: null,
        createdAt: nowIso,
      };
      ctx.comp.stockTransfers.unshift(tr);
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'création',
        entityType: 'Transfert de stock',
        entityId: tr.id,
        entityLabel: tr.number,
        afterSummary: `${srcWh.code} → ${dstWh.code} (${tr.lines.length} article(s), ${tr.status})`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, transfer: tr });
    });

    app.post('/api/v1/ventes/transferts-stock/:id/dispatch/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_STOCKS_AVANCES_SRV);
      if (!ctx) return;
      const tr = (ctx.comp.stockTransfers || []).find((x: any) => String(x.id) === String(req.params.id));
      if (!tr) {
        res.status(404).json({ ok: false, detail: 'Transfert introuvable.' });
        return;
      }
      if (tr.status !== 'brouillon') {
        res.status(400).json({ ok: false, detail: 'Seul un transfert en brouillon peut être expédié.' });
        return;
      }
      const warehouses = Array.isArray(ctx.comp.warehouses) ? ctx.comp.warehouses : [];
      const srcWh = warehouses.find((w: any) => String(w.id) === String(tr.sourceWarehouseId));
      const dstWh = warehouses.find((w: any) => String(w.id) === String(tr.destWarehouseId));
      if (!srcWh || !dstWh) {
        res.status(400).json({ ok: false, detail: 'Entrepôt source ou destination introuvable.' });
        return;
      }
      const products = Array.isArray(ctx.comp.products) ? ctx.comp.products : [];
      for (const line of tr.lines || []) {
        const prod = products.find((p: any) => String(p.id) === String(line.productId));
        if (!prod) {
          res.status(400).json({ ok: false, detail: 'Un article du transfert est introuvable.' });
          return;
        }
        const qty = Number(line.quantity || 0);
        const dispo = obtenirQteEntrepotSrv(prod, srcWh);
        if (prod.trackInventory && (dispo < qty || Number(prod.stockQty || 0) < qty)) {
          res.status(400).json({ ok: false, detail: `Stock insuffisant dans « ${srcWh.name} » pour « ${prod.name} » (disponible : ${dispo}).` });
          return;
        }
      }
      const dateStr = ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone);
      for (const line of tr.lines || []) {
        const prod = products.find((p: any) => String(p.id) === String(line.productId));
        if (prod) {
          appliquerMvtEntrepotSrv(
            ctx.comp,
            prod,
            srcWh,
            -Number(line.quantity || 0),
            {
              type: 'sortie',
              date: dateStr,
              reference: tr.number,
              reason: `Expédition transfert vers ${dstWh.name}`,
              unitCostCents: line.unitCostCents,
            },
            ctx.seed
          );
        }
      }
      tr.status = 'en_transit';
      tr.dispatchedAt = new Date().toISOString();
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, transfer: tr });
    });

    app.post('/api/v1/ventes/transferts-stock/:id/recevoir/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_STOCKS_AVANCES_SRV);
      if (!ctx) return;
      const tr = (ctx.comp.stockTransfers || []).find((x: any) => String(x.id) === String(req.params.id));
      if (!tr) {
        res.status(404).json({ ok: false, detail: 'Transfert introuvable.' });
        return;
      }
      if (tr.status !== 'en_transit') {
        res.status(400).json({ ok: false, detail: 'Seul un transfert en transit peut être réceptionné.' });
        return;
      }
      const warehouses = Array.isArray(ctx.comp.warehouses) ? ctx.comp.warehouses : [];
      const srcWh = warehouses.find((w: any) => String(w.id) === String(tr.sourceWarehouseId));
      const dstWh = warehouses.find((w: any) => String(w.id) === String(tr.destWarehouseId));
      if (!dstWh) {
        res.status(400).json({ ok: false, detail: 'Entrepôt destination introuvable.' });
        return;
      }
      const products = Array.isArray(ctx.comp.products) ? ctx.comp.products : [];
      const dateStr = ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone);
      for (const line of tr.lines || []) {
        const prod = products.find((p: any) => String(p.id) === String(line.productId));
        if (prod) {
          appliquerMvtEntrepotSrv(
            ctx.comp,
            prod,
            dstWh,
            Number(line.quantity || 0),
            {
              type: 'entree',
              date: dateStr,
              reference: tr.number,
              reason: `Réception transfert depuis ${srcWh?.name || 'source'}`,
              unitCostCents: line.unitCostCents,
            },
            ctx.seed
          );
        }
      }
      tr.status = 'recu';
      tr.receivedAt = new Date().toISOString();
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: tr.receivedAt,
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'validation',
        entityType: 'Transfert de stock',
        entityId: tr.id,
        entityLabel: tr.number,
        afterSummary: `Réceptionné dans ${dstWh.code}`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, transfer: tr });
    });

    app.post('/api/v1/ventes/transferts-stock/:id/annuler/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_STOCKS_AVANCES_SRV);
      if (!ctx) return;
      const tr = (ctx.comp.stockTransfers || []).find((x: any) => String(x.id) === String(req.params.id));
      if (!tr) {
        res.status(404).json({ ok: false, detail: 'Transfert introuvable.' });
        return;
      }
      if (tr.status === 'recu' || tr.status === 'annule') {
        res.status(400).json({ ok: false, detail: 'Ce transfert est déjà réceptionné ou annulé.' });
        return;
      }
      const warehouses = Array.isArray(ctx.comp.warehouses) ? ctx.comp.warehouses : [];
      const srcWh = warehouses.find((w: any) => String(w.id) === String(tr.sourceWarehouseId));
      const products = Array.isArray(ctx.comp.products) ? ctx.comp.products : [];
      const dateStr = ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone);
      if (tr.status === 'en_transit' && srcWh) {
        for (const line of tr.lines || []) {
          const prod = products.find((p: any) => String(p.id) === String(line.productId));
          if (prod) {
            appliquerMvtEntrepotSrv(
              ctx.comp,
              prod,
              srcWh,
              Number(line.quantity || 0),
              {
                type: 'entree',
                date: dateStr,
                reference: tr.number,
                reason: `Annulation transfert (${srcWh.name})`,
                unitCostCents: line.unitCostCents,
              },
              ctx.seed
            );
          }
        }
      }
      tr.status = 'annule';
      tr.cancelledAt = new Date().toISOString();
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: tr.cancelledAt,
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'extourne',
        entityType: 'Transfert de stock',
        entityId: tr.id,
        entityLabel: tr.number,
        afterSummary: 'Transfert annulé et stock source restauré',
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, transfer: tr });
    });

    app.get('/api/v1/ventes/inventaires-physiques/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_TOUS_STOCKS_SRV);
      if (!ctx) return;
      const results = Array.isArray(ctx.comp.inventoryCounts) ? ctx.comp.inventoryCounts : [];
      res.json({ ok: true, results });
    });

    app.post('/api/v1/ventes/inventaires-physiques/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_STOCKS_AVANCES_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const warehouses = Array.isArray(ctx.comp.warehouses) ? ctx.comp.warehouses : [];
      const wh =
        warehouses.find((w: any) => String(w.id) === String(body.warehouseId || '')) ||
        warehouses.find((w: any) => w.isDefault) ||
        warehouses[0];
      if (!wh) {
        res.status(400).json({ ok: false, detail: 'Aucun entrepôt actif trouvé pour cette entreprise.' });
        return;
      }
      const dateStr = String(body.date || ctx.seed.dateDuJourDansFuseau(ctx.comp.settings?.timezone)).slice(0, 10);
      ctx.comp.inventoryCounts = Array.isArray(ctx.comp.inventoryCounts) ? ctx.comp.inventoryCounts : [];
      const numero = `INV-${dateStr.slice(0, 4)}-${String(ctx.comp.inventoryCounts.length + 1).padStart(4, '0')}`;
      const products = (Array.isArray(ctx.comp.products) ? ctx.comp.products : []).filter(
        (p: any) => p.trackInventory && p.isActive !== false
      );
      const rawLines = Array.isArray(body.lines) ? body.lines : null;
      const lines: any[] = [];
      if (rawLines && rawLines.length > 0) {
        for (const item of rawLines) {
          const prod = products.find((p: any) => String(p.id) === String(item?.productId || ''));
          if (!prod) continue;
          const expectedQty = obtenirQteEntrepotSrv(prod, wh);
          const countedQty = item.countedQty !== undefined && item.countedQty !== null ? Number(item.countedQty) : expectedQty;
          if (!Number.isFinite(countedQty) || countedQty < 0) {
            res.status(400).json({ ok: false, detail: `La quantité comptée pour « ${prod.name} » ne peut pas être négative.` });
            return;
          }
          lines.push({
            productId: String(prod.id),
            productName: prod.name,
            sku: prod.sku,
            expectedQty,
            countedQty,
            varianceQty: Number((countedQty - expectedQty).toFixed(4)),
            unitCostCents: Math.max(0, Math.round(Number(prod.purchaseCostCents || 0))),
          });
        }
      } else {
        for (const prod of products) {
          const expectedQty = obtenirQteEntrepotSrv(prod, wh);
          lines.push({
            productId: String(prod.id),
            productName: prod.name,
            sku: prod.sku,
            expectedQty,
            countedQty: expectedQty,
            varianceQty: 0,
            unitCostCents: Math.max(0, Math.round(Number(prod.purchaseCostCents || 0))),
          });
        }
      }
      if (lines.length === 0) {
        res.status(400).json({ ok: false, detail: 'Aucun article suivi en stock à inventorier.' });
        return;
      }
      const nowIso = new Date().toISOString();
      const inv = {
        id: ctx.seed.identifiantSuivantMoteur('invc'),
        number: numero,
        date: dateStr,
        warehouseId: String(wh.id),
        status: 'en_cours',
        lines,
        notes: String(body.notes || '').trim().slice(0, 1000),
        createdBy: ctx.actorName,
        reconciledAt: null,
        journalEntryId: null,
        createdAt: nowIso,
      };
      ctx.comp.inventoryCounts.unshift(inv);
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'création',
        entityType: "Campagne d'inventaire",
        entityId: inv.id,
        entityLabel: inv.number,
        afterSummary: `Entrepôt ${wh.code} · ${lines.length} article(s)`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.status(201).json({ ok: true, campaign: inv });
    });

    app.patch('/api/v1/ventes/inventaires-physiques/:id/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_STOCKS_AVANCES_SRV);
      if (!ctx) return;
      const inv = (ctx.comp.inventoryCounts || []).find((x: any) => String(x.id) === String(req.params.id));
      if (!inv) {
        res.status(404).json({ ok: false, detail: "Campagne d'inventaire introuvable." });
        return;
      }
      if (inv.status !== 'en_cours') {
        res.status(400).json({ ok: false, detail: 'Cette campagne est déjà clôturée ou annulée.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      if (typeof body.notes === 'string') {
        inv.notes = body.notes.trim().slice(0, 1000);
      }
      if (Array.isArray(body.lines)) {
        const parId = new Map<string, any>();
        for (const item of body.lines) {
          if (item && item.productId) parId.set(String(item.productId), item);
        }
        for (const l of inv.lines || []) {
          const maj = parId.get(String(l.productId));
          if (maj && maj.countedQty !== undefined && maj.countedQty !== null) {
            const counted = Number(maj.countedQty);
            if (!Number.isFinite(counted) || counted < 0) {
              res.status(400).json({ ok: false, detail: `Quantité comptée négative interdite pour ${l.productName}.` });
              return;
            }
            l.countedQty = counted;
            l.varianceQty = Number((counted - Number(l.expectedQty || 0)).toFixed(4));
          }
        }
      }
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, campaign: inv });
    });

    app.post('/api/v1/ventes/inventaires-physiques/:id/reconcilier/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_STOCKS_AVANCES_SRV);
      if (!ctx) return;
      const inv = (ctx.comp.inventoryCounts || []).find((x: any) => String(x.id) === String(req.params.id));
      if (!inv) {
        res.status(404).json({ ok: false, detail: "Campagne d'inventaire introuvable." });
        return;
      }
      if (inv.status !== 'en_cours') {
        res.status(400).json({ ok: false, detail: 'Cette campagne est déjà réconciliée ou annulée.' });
        return;
      }
      const warehouses = Array.isArray(ctx.comp.warehouses) ? ctx.comp.warehouses : [];
      const wh = warehouses.find((w: any) => String(w.id) === String(inv.warehouseId)) || warehouses[0];
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const saisies = new Map<string, any>();
      if (Array.isArray(body.lines)) {
        for (const item of body.lines) {
          if (item && item.productId) saisies.set(String(item.productId), item);
        }
      }
      const products = Array.isArray(ctx.comp.products) ? ctx.comp.products : [];
      const lignesFinales: any[] = [];
      const ecarts: Array<{ prod: any; delta: number }> = [];

      for (const l of inv.lines || []) {
        const prod = products.find((p: any) => String(p.id) === String(l.productId));
        if (!prod) continue;
        const expectedQty = wh ? obtenirQteEntrepotSrv(prod, wh) : Number(prod.stockQty || 0);
        const maj = saisies.get(String(prod.id));
        const rawCounted = maj && maj.countedQty !== undefined && maj.countedQty !== null ? maj.countedQty : l.countedQty;
        const countedQty = Number(rawCounted ?? expectedQty);
        if (!Number.isFinite(countedQty) || countedQty < 0) {
          res.status(400).json({ ok: false, detail: `La quantité comptée pour « ${prod.name} » ne peut pas être négative.` });
          return;
        }
        const delta = Number((countedQty - expectedQty).toFixed(4));
        if (Number(prod.stockQty || 0) + delta < 0) {
          res.status(400).json({ ok: false, detail: `La réconciliation rendrait le stock global négatif pour « ${prod.name} ».` });
          return;
        }
        lignesFinales.push({
          productId: String(prod.id),
          productName: prod.name,
          sku: prod.sku,
          expectedQty,
          countedQty,
          varianceQty: delta,
          unitCostCents: Math.max(0, Math.round(Number(prod.purchaseCostCents || 0))),
        });
        if (delta !== 0) ecarts.push({ prod, delta });
      }

      const accounts = Array.isArray(ctx.comp.accounts) ? ctx.comp.accounts : [];
      const comptePerte = accounts.find((a: any) => ['6185', 'P4-6185', '6140', 'P4-6140', '5100'].includes(a.code));
      const compteGain = accounts.find((a: any) => ['7180', 'P4-7180', '4100', 'P4-4100'].includes(a.code));
      const devise = ctx.comp.settings?.primaryCurrency || 'USD';
      const lignesGl: any[] = [];

      for (const { prod, delta } of ecarts) {
        if (!prod.trackInventory) continue;
        const val = Math.round(Math.abs(delta) * Math.max(0, Number(prod.purchaseCostCents || 0)));
        if (val <= 0) continue;
        const compteStk =
          accounts.find((a: any) => a.id === prod.inventoryAccountId) ||
          accounts.find((a: any) => ['1300', 'P4-1300', '1400', '3100', '3700'].includes(a.code));
        if (!compteStk || !comptePerte || !compteGain) {
          res.status(400).json({ ok: false, detail: 'Comptes comptables de stock ou de régularisation (1300 / 6185 / 7180) non configurés.' });
          return;
        }
        if (delta > 0) {
          lignesGl.push(
            {
              accountId: compteStk.id,
              accountCode: compteStk.code,
              accountName: compteStk.name,
              description: `Entrée stock (+${delta}) — ${prod.name}`,
              debitCents: val,
              creditCents: 0,
              currency: devise,
            },
            {
              accountId: compteGain.id,
              accountCode: compteGain.code,
              accountName: compteGain.name,
              description: `Régularisation inventaire ${inv.number}`,
              debitCents: 0,
              creditCents: val,
              currency: devise,
            }
          );
        } else {
          lignesGl.push(
            {
              accountId: comptePerte.id,
              accountCode: comptePerte.code,
              accountName: comptePerte.name,
              description: `Écart inventaire ${inv.number} (${delta})`,
              debitCents: val,
              creditCents: 0,
              currency: devise,
            },
            {
              accountId: compteStk.id,
              accountCode: compteStk.code,
              accountName: compteStk.name,
              description: `Sortie stock (${delta}) — ${prod.name}`,
              debitCents: 0,
              creditCents: val,
              currency: devise,
            }
          );
        }
      }

      let ecriture: any = null;
      if (lignesGl.length > 0) {
        try {
          ecriture = ctx.seed.construireEcritureValidee({
            id: ctx.seed.identifiantSuivantMoteur('je'),
            entryNumber: `IM-${inv.date.slice(0, 4)}-${String((ctx.comp.journalEntries || []).length + 1).padStart(4, '0')}`,
            date: inv.date,
            journal: 'IM',
            reference: inv.number,
            memo: `Ajustement d'inventaire (${inv.number})`,
            sourceType: 'ajustement_stock',
            createdBy: ctx.actorName,
            lines: lignesGl,
            periods: ctx.comp.fiscalPeriods || [],
          });
          ctx.comp.journalEntries = ctx.seed.ajouterEcritureScellee(ctx.comp.journalEntries || [], ecriture);
        } catch (err) {
          res.status(400).json({ ok: false, detail: err instanceof Error ? err.message : 'Erreur comptable lors de la réconciliation.' });
          return;
        }
      }

      for (const { prod, delta } of ecarts) {
        if (wh) {
          appliquerMvtEntrepotSrv(
            ctx.comp,
            prod,
            wh,
            delta,
            {
              type: 'ajustement',
              date: inv.date,
              reference: inv.number,
              reason: `Réconciliation inventaire ${inv.number}`,
              journalEntryId: ecriture?.id,
            },
            ctx.seed
          );
        } else {
          prod.stockQty = Number((Number(prod.stockQty || 0) + delta).toFixed(4));
        }
      }

      inv.lines = lignesFinales;
      inv.status = 'reconcilie';
      inv.reconciledAt = new Date().toISOString();
      inv.journalEntryId = ecriture?.id || null;
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: inv.reconciledAt,
        userId: ctx.session.userId,
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'validation',
        entityType: "Campagne d'inventaire",
        entityId: inv.id,
        entityLabel: inv.number,
        afterSummary: `Réconciliée (${ecarts.length} écart(s) comptabilisé(s))`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({
        ok: true,
        campaign: inv,
        adjustmentsCount: ecarts.length,
        journalEntryId: ecriture?.id || null,
      });
    });

    app.post('/api/v1/ventes/inventaires-physiques/:id/annuler/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_STOCKS_AVANCES_SRV);
      if (!ctx) return;
      const inv = (ctx.comp.inventoryCounts || []).find((x: any) => String(x.id) === String(req.params.id));
      if (!inv) {
        res.status(404).json({ ok: false, detail: "Campagne d'inventaire introuvable." });
        return;
      }
      if (inv.status !== 'en_cours') {
        res.status(400).json({ ok: false, detail: 'Seule une campagne en cours peut être annulée.' });
        return;
      }
      inv.status = 'annule';
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, campaign: inv });
    });

    // Lots et dates de péremption par produit/entrepôt (FEFO)
    app.get('/api/v1/ventes/lots-stock/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_TOUS_STOCKS_SRV);
      if (!ctx) return;
      const pid = String(req.query.productId || '').trim();
      const lots = Array.isArray(ctx.comp.stockBatches) ? [...ctx.comp.stockBatches] : [];
      const filtres = pid ? lots.filter((b: any) => String(b?.productId || '') === pid) : lots;
      filtres.sort((a: any, b: any) => {
        const ea = String(a?.expiryDate || '9999-12-31');
        const eb = String(b?.expiryDate || '9999-12-31');
        if (ea !== eb) return ea.localeCompare(eb);
        return String(a?.createdAt || '').localeCompare(String(b?.createdAt || ''));
      });
      res.json({ ok: true, results: filtres });
    });

    app.post('/api/v1/ventes/lots-stock/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_STOCKS_AVANCES_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const productId = String(body.productId || body.product_id || '').trim();
      const prod = (ctx.comp.products || []).find((p: any) => String(p?.id || '') === productId);
      if (!prod) {
        res.status(400).json({ ok: false, detail: "Produit introuvable dans l'entreprise active." });
        return;
      }
      const batchNumber = String(body.batchNumber || body.batch_number || '').trim().slice(0, 64);
      if (!batchNumber) {
        res.status(400).json({ ok: false, detail: 'Le numéro de lot est obligatoire.' });
        return;
      }
      const whRaw = String(body.warehouseId || body.warehouse_id || '').trim();
      const whObj = whRaw ? (ctx.comp.warehouses || []).find((w: any) => String(w?.id || '') === whRaw) : null;
      const warehouseId = whObj ? String(whObj.id) : (whRaw || undefined);
      const qty = Number(body.qty ?? 0);
      if (!Number.isFinite(qty) || qty < 0) {
        res.status(400).json({ ok: false, detail: 'La quantité du lot ne peut pas être négative.' });
        return;
      }
      const expiryRaw = body.expiryDate ?? body.expiry_date;
      const expiryDate = expiryRaw ? String(expiryRaw).trim().slice(0, 10) : null;
      if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
        res.status(400).json({ ok: false, detail: 'Date de péremption invalide (AAAA-MM-JJ).' });
        return;
      }
      const unitCostCents = Math.max(0, Math.round(Number(body.unitCostCents ?? prod.purchaseCostCents ?? 0)));
      const notes = String(body.notes || '').trim().slice(0, 500);

      ctx.comp.stockBatches = Array.isArray(ctx.comp.stockBatches) ? ctx.comp.stockBatches : [];
      const idx = ctx.comp.stockBatches.findIndex(
        (b: any) =>
          String(b?.productId || '') === productId &&
          String(b?.warehouseId || '') === String(warehouseId || '') &&
          String(b?.batchNumber || '').toLowerCase() === batchNumber.toLowerCase()
      );
      const existant = idx >= 0 ? ctx.comp.stockBatches[idx] : null;
      const nowIso = new Date().toISOString();
      const lotObj = {
        id: existant?.id || ctx.seed.identifiantSuivantMoteur('lot'),
        productId,
        warehouseId,
        batchNumber,
        expiryDate,
        qty: Number(qty.toFixed(4)),
        unitCostCents,
        notes,
        createdAt: existant?.createdAt || nowIso,
      };
      if (idx >= 0) ctx.comp.stockBatches[idx] = lotObj;
      else ctx.comp.stockBatches.unshift(lotObj);
      if (!prod.trackBatches) prod.trackBatches = true;

      await sauvegarderEspaceServeur(ctx.ws);
      res.status(idx >= 0 ? 200 : 201).json({ ok: true, batch: lotObj });
    });

    app.patch('/api/v1/ventes/lots-stock/:id/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_STOCKS_AVANCES_SRV);
      if (!ctx) return;
      const targetId = decodeURIComponent(String(req.params.id || '')).trim();
      ctx.comp.stockBatches = Array.isArray(ctx.comp.stockBatches) ? ctx.comp.stockBatches : [];
      const lot = ctx.comp.stockBatches.find((b: any) => String(b?.id || '') === targetId);
      if (!lot) {
        res.status(404).json({ ok: false, detail: 'Lot de stock introuvable.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      if ('qty' in body) {
        const q = Number(body.qty);
        if (!Number.isFinite(q) || q < 0) {
          res.status(400).json({ ok: false, detail: 'La quantité du lot ne peut pas être négative.' });
          return;
        }
        lot.qty = Number(q.toFixed(4));
      }
      if ('expiryDate' in body || 'expiry_date' in body) {
        const expRaw = 'expiryDate' in body ? body.expiryDate : body.expiry_date;
        const exp = expRaw ? String(expRaw).trim().slice(0, 10) : null;
        if (exp && !/^\d{4}-\d{2}-\d{2}$/.test(exp)) {
          res.status(400).json({ ok: false, detail: 'Date de péremption invalide (AAAA-MM-JJ).' });
          return;
        }
        lot.expiryDate = exp;
      }
      if ('notes' in body) lot.notes = String(body.notes || '').trim().slice(0, 500);
      if ('unitCostCents' in body) {
        const uc = Math.round(Number(body.unitCostCents));
        if (Number.isFinite(uc) && uc >= 0) lot.unitCostCents = uc;
      }
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, batch: lot });
    });

    app.delete('/api/v1/ventes/lots-stock/:id/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_STOCKS_AVANCES_SRV);
      if (!ctx) return;
      const targetId = decodeURIComponent(String(req.params.id || '')).trim();
      ctx.comp.stockBatches = Array.isArray(ctx.comp.stockBatches) ? ctx.comp.stockBatches : [];
      const idx = ctx.comp.stockBatches.findIndex((b: any) => String(b?.id || '') === targetId);
      if (idx < 0) {
        res.status(404).json({ ok: false, detail: 'Lot de stock introuvable.' });
        return;
      }
      ctx.comp.stockBatches.splice(idx, 1);
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, deletedId: targetId });
    });

    // Réservation ou libération de stock (globale et par entrepôt)
    app.post('/api/v1/ventes/stocks/reserver/', async (req: Request, res: Response) => {
      const ctx = await verifierAccesMetierSrv(req, res, ROLES_STOCKS_AVANCES_SRV);
      if (!ctx) return;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const actionOp = String(body.action || 'reserver').trim().toLowerCase();
      if (!['reserver', 'liberer'].includes(actionOp)) {
        res.status(400).json({ ok: false, detail: 'Action invalide (attendu : reserver ou liberer).' });
        return;
      }
      const productId = String(body.productId || body.product_id || '').trim();
      const prod = (ctx.comp.products || []).find((p: any) => String(p?.id || '') === productId);
      if (!prod) {
        res.status(400).json({ ok: false, detail: "Produit introuvable dans l'entreprise active." });
        return;
      }
      if (!prod.trackInventory || prod.type === 'service') {
        res.status(400).json({ ok: false, detail: "Cet article n'est pas suivi en stock." });
        return;
      }
      const qty = Number(body.qty ?? 0);
      if (!Number.isFinite(qty) || qty <= 0) {
        res.status(400).json({ ok: false, detail: 'La quantité doit être strictement positive.' });
        return;
      }
      const whRaw = String(body.warehouseId || body.warehouse_id || '').trim();
      const whObj = whRaw ? (ctx.comp.warehouses || []).find((w: any) => String(w?.id || '') === whRaw) : null;
      const whKey = whObj ? String(whObj.id) : (whRaw || '');
      const ref = String(body.reference || '').trim().slice(0, 120);

      const curReserved = Number(prod.reservedQty || 0);
      const stockTotal = Number(prod.stockQty || 0);
      const rbw = prod.reservedByWarehouse && typeof prod.reservedByWarehouse === 'object'
        ? { ...prod.reservedByWarehouse }
        : {};

      if (actionOp === 'reserver') {
        const dispoGlobal = Number((stockTotal - curReserved).toFixed(4));
        if (qty > dispoGlobal) {
          res.status(400).json({
            ok: false,
            detail: `Stock disponible insuffisant pour « ${prod.name} » (disponible : ${dispoGlobal}).`,
          });
          return;
        }
        if (whKey) {
          const sbwWh = whObj
            ? obtenirQteEntrepotSrv(prod, whObj)
            : Number((prod.stockByWarehouse || {})[whKey] || 0);
          const resWh = Number(rbw[whKey] || 0);
          const dispoWh = Number((sbwWh - resWh).toFixed(4));
          if (qty > dispoWh) {
            res.status(400).json({
              ok: false,
              detail: `Stock disponible insuffisant sur l'entrepôt sélectionné (disponible : ${dispoWh}).`,
            });
            return;
          }
          rbw[whKey] = Number((resWh + qty).toFixed(4));
        }
        prod.reservedQty = Number((curReserved + qty).toFixed(4));
      } else {
        if (qty > curReserved) {
          res.status(400).json({
            ok: false,
            detail: `Quantité à libérer supérieure au stock réservé (${curReserved}).`,
          });
          return;
        }
        if (whKey) {
          const resWh = Number(rbw[whKey] || 0);
          if (qty > resWh) {
            res.status(400).json({
              ok: false,
              detail: `Quantité à libérer supérieure à la réservation sur cet entrepôt (${resWh}).`,
            });
            return;
          }
          const nouvWh = Number((resWh - qty).toFixed(4));
          if (nouvWh <= 0) delete rbw[whKey];
          else rbw[whKey] = nouvWh;
        }
        prod.reservedQty = Number(Math.max(0, curReserved - qty).toFixed(4));
      }

      prod.reservedByWarehouse = rbw;
      ctx.comp.auditLogs = ctx.seed.ajouterJournalAuditScelle(ctx.comp.auditLogs || [], {
        id: ctx.seed.identifiantSuivantMoteur('aud'),
        timestamp: new Date().toISOString(),
        userId: String(ctx.session.userId || ''),
        userName: ctx.actorName,
        userRole: ctx.member.role,
        action: 'modification',
        entityType: 'Réservation stock',
        entityId: String(prod.id),
        entityLabel: String(prod.sku || prod.name),
        afterSummary: `${actionOp === 'reserver' ? 'Réservation' : 'Libération'} ${qty}${ref ? ` (${ref})` : ''}`,
      });
      await sauvegarderEspaceServeur(ctx.ws);
      res.json({ ok: true, product: prod });
    });

    app.post('/api/v1/abonnements/changer/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const p = req.body || {};
      const idempotencyKey = String(p.idempotencyKey || p.idempotency_key || req.headers['x-idempotency-key'] || '').trim();
      if (idempotencyKey) {
        const hit = lireIdempotency(`change:${session.userId}:${idempotencyKey}`);
        if (hit) {
          res.status(hit.status).json(hit.body);
          return;
        }
      }

      const compId = String(p.companyId || req.headers['x-company-id'] || ws.activeCompanyId || '');
      const info = trouverEntrepriseEtMembrePourSession(ws, session, compId);
      if (!info) {
        res.status(403).json({ ok: false, error: 'Accès refusé à cette entreprise.' });
        return;
      }
      if (info.member.role !== 'Propriétaire') {
        res.status(403).json({ ok: false, error: "Seul le propriétaire de l'entreprise peut modifier l'abonnement." });
        return;
      }

      const { comp, member } = info;
      const planCode = String(p.planCode || p.plan_code || '').trim();
      const planCible = seed.trouverPlanParCode(ws.plans, planCode);
      if (!planCible || !planCible.isActive) {
        res.status(404).json({ ok: false, error: 'Forfait cible introuvable ou inactif.' });
        return;
      }

      const subActuel = comp.subscription;
      const essaiElig = verifierEligibiliteEssaiServeur(ws, seed, {
        comp,
        plan: planCible,
        userId: member.id || session.userId,
        email: member.email || session.userEmail,
      });
      const modalityDemandee: 'gratuit' | 'essai' | 'achat' = planCible.isFree
        ? 'gratuit'
        : p.modality === 'essai' && planCible.trialEligible
          ? 'essai'
          : 'achat';

      if ((planCible.isFree || modalityDemandee === 'essai') && !essaiElig.eligible) {
        res.status(403).json({
          ok: false,
          code: 'trial_already_used',
          trialEligibility: essaiElig,
          error:
            essaiElig.message ||
            "Cette entreprise ou ce compte a déjà utilisé sa période gratuite limitée de 30 jours. Choisissez la Formule Pro PME.",
        });
        return;
      }

      const billingCycle: 'aucun' | 'mensuel' | 'annuel' = planCible.isFree
        ? 'aucun'
        : p.billingCycle === 'annuel' || p.billing_cycle === 'annuel'
          ? 'annuel'
          : 'mensuel';

      const nowIso = new Date().toISOString();
      const devisRes = seed.calculerDevisSouscription({
        plan: planCible,
        modality: modalityDemandee,
        billingCycle,
        nowIso,
      });
      if (!devisRes.ok) {
        res.status(400).json({ ok: false, error: devisRes.error });
        return;
      }
      const devis = devisRes.devis;

      const errFalsif = verifierMontantNonFalsifieClient(p, devis.immediateAmountCents);
      if (errFalsif) {
        res.status(400).json({ ok: false, error: errFalsif });
        return;
      }

      // Démarrage exceptionnel d'un tout premier essai gratuit (verrouillé à vie ensuite)
      if (!planCible.isFree && modalityDemandee === 'essai') {
        const prevPlan = subActuel?.planCode;
        const prevStatus = subActuel?.status;
        const prevCycle = subActuel?.billingCycle;
        comp.subscription = {
          ...(subActuel || { id: `sub_${comp.settings.id}`, companyId: comp.settings.id, startedAt: nowIso }),
          planCode: planCible.code,
          planNameSnapshot: planCible.name,
          status: 'essai',
          modality: 'essai',
          billingCycle,
          unitPriceCentsSnapshot: devis.unitPriceCents,
          currencySnapshot: devis.currency,
          trialDaysSnapshot: devis.trialDays,
          trialStartAt: nowIso,
          trialEndAt: devis.trialEndDate,
          hasUsedTrial: true,
          trialUsedAt: nowIso,
          currentPeriodStart: nowIso,
          currentPeriodEnd: devis.trialEndDate,
          nextBillingAt: devis.nextBillingDate,
          autoRenew: true,
          cancelAtPeriodEnd: false,
          cancelledAt: null,
          pendingUpgradePlanCode: undefined,
          pendingUpgradeCycle: undefined,
          updatedAt: nowIso,
        };
        enregistrerEssaiDansRegistre(ws, seed, {
          companyId: comp.settings.id,
          userId: member.id || session.userId,
          email: member.email || session.userEmail,
          phoneE164: member.phoneE164,
          googleSub: member.googleSub,
          nif: comp.settings?.nif,
          planCode: planCible.code,
          usedAt: nowIso,
        });
        comp.users = (comp.users || []).map((u: any) =>
          u.role === 'Propriétaire' ? { ...u, planTier: 'essai_30j' } : u
        );
        comp.subscriptionHistory = [
          {
            id: `subh_${Date.now().toString(36)}_tr`,
            companyId: comp.settings.id,
            subscriptionId: comp.subscription.id,
            action: 'essai_demarre',
            previousPlanCode: prevPlan,
            newPlanCode: planCible.code,
            previousStatus: prevStatus,
            newStatus: 'essai',
            previousCycle: prevCycle,
            newCycle: billingCycle,
            amountCents: 0,
            currency: devis.currency,
            actorUserId: member.id,
            actorName: member.name,
            reason: `Essai gratuit unique de ${devis.trialDays} jours activé (${planCible.name}) — non renouvelable`,
            createdAt: nowIso,
          },
          ...(comp.subscriptionHistory || []),
        ];
        comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs || [], {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: nowIso,
          userId: member.id,
          userName: member.name,
          userRole: member.role,
          action: 'modification',
          entityType: 'Abonnement',
          entityId: comp.subscription.id,
          entityLabel: planCible.name,
          afterSummary: `Essai gratuit unique activé (${devis.trialDays} j, verrouillé dans le registre)`,
        });
        sauvegarderEspaceServeur(ws);
        const trialEligibilityMaj = verifierEligibiliteEssaiServeur(ws, seed, {
          comp,
          plan: planCible,
          userId: member.id || session.userId,
          email: member.email || session.userEmail,
        });
        const body = {
          ok: true,
          requiresPayment: false,
          subscription: comp.subscription,
          trialEligibility: trialEligibilityMaj,
          workspace: assainirEspacePourReponse(ws, session),
        };
        if (idempotencyKey) enregistrerIdempotency(`change:${session.userId}:${idempotencyKey}`, 200, body);
        res.json(body);
        return;
      }

      // Démarrage unique du forfait Gratuit limité (30 jours, verrouillé à vie ensuite)
      if (planCible.isFree) {
        const prevPlan = subActuel?.planCode;
        const prevStatus = subActuel?.status;
        const prevCycle = subActuel?.billingCycle;
        comp.subscription = {
          ...(subActuel || { id: `sub_${comp.settings.id}`, companyId: comp.settings.id, startedAt: nowIso }),
          planCode: planCible.code,
          planNameSnapshot: planCible.name,
          status: 'essai',
          modality: 'gratuit',
          billingCycle: 'aucun',
          unitPriceCentsSnapshot: 0,
          currencySnapshot: planCible.currency,
          trialDaysSnapshot: devis.trialDays,
          trialStartAt: nowIso,
          trialEndAt: devis.trialEndDate,
          hasUsedTrial: true,
          trialUsedAt: nowIso,
          currentPeriodStart: nowIso,
          currentPeriodEnd: devis.trialEndDate,
          nextBillingAt: devis.trialEndDate,
          autoRenew: false,
          cancelAtPeriodEnd: false,
          cancelledAt: null,
          pendingUpgradePlanCode: undefined,
          pendingUpgradeCycle: undefined,
          updatedAt: nowIso,
        };
        enregistrerEssaiDansRegistre(ws, seed, {
          companyId: comp.settings.id,
          userId: member.id || session.userId,
          email: member.email || session.userEmail,
          phoneE164: member.phoneE164,
          googleSub: member.googleSub,
          nif: comp.settings?.nif,
          planCode: planCible.code,
          usedAt: nowIso,
        });
        comp.users = (comp.users || []).map((u: any) =>
          u.role === 'Propriétaire' ? { ...u, planTier: 'gratuit_limite' } : u
        );
        comp.subscriptionHistory = [
          {
            id: `subh_${Date.now().toString(36)}`,
            companyId: comp.settings.id,
            subscriptionId: comp.subscription.id,
            action: 'essai_demarre',
            previousPlanCode: prevPlan,
            newPlanCode: planCible.code,
            previousStatus: prevStatus,
            newStatus: 'essai',
            previousCycle: prevCycle,
            newCycle: 'aucun',
            amountCents: 0,
            currency: planCible.currency,
            actorUserId: member.id,
            actorName: member.name,
            reason: `Essai Gratuit limité de ${devis.trialDays} jours activé (non renouvelable, données conservées)`,
            createdAt: nowIso,
          },
          ...(comp.subscriptionHistory || []),
        ];
        comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs || [], {
          id: seed.identifiantSuivantMoteur('aud'),
          timestamp: nowIso,
          userId: member.id,
          userName: member.name,
          userRole: member.role,
          action: 'modification',
          entityType: 'Abonnement',
          entityId: comp.subscription.id,
          entityLabel: planCible.name,
          afterSummary: `Essai Gratuit limité (${devis.trialDays} j, verrouillé dans le registre)`,
        });
        sauvegarderEspaceServeur(ws);
        const trialEligibilityMaj = verifierEligibiliteEssaiServeur(ws, seed, {
          comp,
          plan: planCible,
          userId: member.id || session.userId,
          email: member.email || session.userEmail,
        });
        const body = {
          ok: true,
          requiresPayment: false,
          subscription: comp.subscription,
          trialEligibility: trialEligibilityMaj,
          workspace: assainirEspacePourReponse(ws, session),
        };
        if (idempotencyKey) enregistrerIdempotency(`change:${session.userId}:${idempotencyKey}`, 200, body);
        res.json(body);
        return;
      }

      // Changement sur forfait payant :
      // Si l'entreprise a déjà un abonnement payant 'actif' sur le même forfait et change simplement sa fréquence de facturation
      if (subActuel && subActuel.status === 'actif' && subActuel.planCode === planCible.code && subActuel.billingCycle !== billingCycle) {
        const prevCycle = subActuel.billingCycle;
        subActuel.billingCycle = billingCycle;
        subActuel.unitPriceCentsSnapshot = devis.unitPriceCents;
        subActuel.currencySnapshot = devis.currency;
        subActuel.updatedAt = nowIso;
        comp.subscriptionHistory = [
          {
            id: `subh_${Date.now().toString(36)}`,
            companyId: comp.settings.id,
            subscriptionId: subActuel.id,
            action: 'changement_cycle',
            previousPlanCode: subActuel.planCode,
            newPlanCode: planCible.code,
            previousStatus: 'actif',
            newStatus: 'actif',
            previousCycle: prevCycle,
            newCycle: billingCycle,
            amountCents: devis.unitPriceCents,
            currency: devis.currency,
            actorUserId: member.id,
            actorName: member.name,
            reason: `Fréquence modifiée (${prevCycle} -> ${billingCycle}) pour le prochain renouvellement`,
            createdAt: nowIso,
          },
          ...(comp.subscriptionHistory || []),
        ];
        sauvegarderEspaceServeur(ws);
        const body = { ok: true, requiresPayment: false, subscription: subActuel, workspace: assainirEspacePourReponse(ws, session) };
        if (idempotencyKey) enregistrerIdempotency(`change:${session.userId}:${idempotencyKey}`, 200, body);
        res.json(body);
        return;
      }

      // Bloquer les demandes répétées sur le même forfait déjà actif et payé (> 7 jours avant échéance)
      if (
        subActuel &&
        subActuel.status === 'actif' &&
        subActuel.planCode === planCible.code &&
        subActuel.billingCycle === billingCycle
      ) {
        const echeanceRaw = subActuel.currentPeriodEnd || subActuel.nextBillingAt || '';
        const echeanceMs = echeanceRaw ? Date.parse(String(echeanceRaw)) : Number.NaN;
        const FENETRE_RENOUVELLEMENT_MS = 7 * 24 * 60 * 60 * 1000;
        if (!Number.isNaN(echeanceMs) && echeanceMs - Date.now() > FENETRE_RENOUVELLEMENT_MS) {
          res.status(409).json({
            ok: false,
            code: 'subscription_already_active',
            error: `Ce forfait est déjà actif et payé jusqu'au ${String(echeanceRaw).slice(0, 10)}. Le renouvellement sera disponible 7 jours avant l'échéance.`,
          });
          return;
        }
      }

      if (!devis.pricingConfigured) {
        res.status(400).json({
          ok: false,
          error:
            "Le tarif de ce forfait n'est pas encore configuré par l'administrateur. Configurez le prix mensuel ou annuel avant de souscrire.",
        });
        return;
      }

      // Vérifier s'il existe déjà un paiement EN_ATTENTE avec la même clé d'idempotence
      const dejaEnAttente = (comp.payments || []).find(
        (pay: any) => idempotencyKey && pay.idempotencyKey === idempotencyKey
      );
      if (dejaEnAttente) {
        res.json({
          ok: true,
          requiresPayment: true,
          subscription: comp.subscription,
          payment: dejaEnAttente,
          workspace: assainirEspacePourReponse(ws, session),
        });
        return;
      }

      const cree = creerEnregistrementPaiementServeur({
        seed,
        companyId: comp.settings.id,
        subscriptionId: subActuel?.id || `sub_${comp.settings.id}`,
        plan: planCible,
        billingCycle: billingCycle === 'annuel' ? 'annuel' : 'mensuel',
        amountCents: devis.immediateAmountCents,
        userId: member.id,
        userName: member.name,
        customerEmail: member.email,
        companyName: comp.settings.name,
        targetAction: subActuel?.status === 'gratuit' || subActuel?.status === 'essai' || subActuel?.status === 'expire'
          ? 'upgrade'
          : 'renewal',
        idempotencyKey: idempotencyKey || undefined,
        nowIso,
      });
      comp.payments = [cree.payment, ...(comp.payments || [])];
      if (comp.subscription) {
        comp.subscription.pendingUpgradePlanCode = planCible.code;
        comp.subscription.pendingUpgradeCycle = billingCycle;
        if (comp.subscription.status !== 'essai' && comp.subscription.status !== 'actif') {
          comp.subscription.status = 'en_attente_paiement';
        }
        comp.subscription.updatedAt = nowIso;
      }
      comp.subscriptionHistory = [
        {
          id: `subh_${Date.now().toString(36)}_up`,
          companyId: comp.settings.id,
          subscriptionId: comp.subscription?.id || `sub_${comp.settings.id}`,
          action: 'paiement_initie',
          previousPlanCode: comp.subscription?.planCode,
          newPlanCode: planCible.code,
          previousStatus: comp.subscription?.status,
          newStatus: comp.subscription?.status || 'en_attente_paiement',
          previousCycle: comp.subscription?.billingCycle,
          newCycle: billingCycle,
          amountCents: devis.immediateAmountCents,
          currency: devis.currency,
          actorUserId: member.id,
          actorName: member.name,
          reason: `Paiement ${cree.payment.transactionReference} initié pour ${planCible.name} (${billingCycle})`,
          createdAt: nowIso,
        },
        ...(comp.subscriptionHistory || []),
      ];
      sauvegarderEspaceServeur(ws);
      const body = {
        ok: true,
        requiresPayment: true,
        subscription: comp.subscription,
        payment: cree.payment,
        gatewayResponse: cree.gatewayResponse,
        quote: devis,
        workspace: assainirEspacePourReponse(ws, session),
      };
      if (idempotencyKey) enregistrerIdempotency(`change:${session.userId}:${idempotencyKey}`, 200, body);
      res.json(body);
    });

    app.post('/api/v1/abonnements/annuler-renouvellement/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const compId = String(req.body?.companyId || req.headers['x-company-id'] || ws.activeCompanyId || '');
      const info = trouverEntrepriseEtMembrePourSession(ws, session, compId);
      if (!info || info.member.role !== 'Propriétaire') {
        res.status(403).json({ ok: false, error: 'Seul le propriétaire peut gérer le renouvellement.' });
        return;
      }
      const { comp, member } = info;
      const sub = comp.subscription;
      if (!sub) {
        res.status(404).json({ ok: false, error: 'Aucun abonnement trouvé.' });
        return;
      }
      const reactiver = req.body?.cancel === false;
      const nowIso = new Date().toISOString();
      sub.autoRenew = reactiver;
      sub.cancelAtPeriodEnd = !reactiver;
      sub.cancelledAt = reactiver ? null : nowIso;
      sub.updatedAt = nowIso;

      comp.subscriptionHistory = [
        {
          id: `subh_${Date.now().toString(36)}`,
          companyId: comp.settings.id,
          subscriptionId: sub.id,
          action: reactiver ? 'reactivation' : 'annulation_renouvellement',
          previousPlanCode: sub.planCode,
          newPlanCode: sub.planCode,
          previousStatus: sub.status,
          newStatus: sub.status,
          previousCycle: sub.billingCycle,
          newCycle: sub.billingCycle,
          amountCents: 0,
          currency: sub.currencySnapshot,
          actorUserId: member.id,
          actorName: member.name,
          reason: reactiver
            ? 'Renouvellement automatique réactivé'
            : "Renouvellement automatique annulé (accès maintenu jusqu'à fin de période)",
          createdAt: nowIso,
        },
        ...(comp.subscriptionHistory || []),
      ];
      comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs || [], {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: member.id,
        userName: member.name,
        userRole: member.role,
        action: 'modification',
        entityType: 'Abonnement',
        entityId: sub.id,
        entityLabel: sub.planNameSnapshot,
        afterSummary: reactiver ? 'Renouvellement réactivé' : 'Renouvellement annulé',
      });
      sauvegarderEspaceServeur(ws);
      res.json({ ok: true, subscription: sub, workspace: assainirEspacePourReponse(ws, session) });
    });

    app.post('/api/v1/abonnements/initier-paiement/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const p = req.body || {};
      const idempotencyKey = String(p.idempotencyKey || p.idempotency_key || req.headers['x-idempotency-key'] || '').trim();
      const compId = String(p.companyId || req.headers['x-company-id'] || ws.activeCompanyId || '');
      const info = trouverEntrepriseEtMembrePourSession(ws, session, compId);
      if (!info || info.member.role !== 'Propriétaire') {
        res.status(403).json({ ok: false, error: 'Seul le propriétaire peut initier un paiement.' });
        return;
      }
      const { comp, member } = info;
      const sub = comp.subscription;
      if (!sub) {
        res.status(404).json({ ok: false, error: 'Aucun abonnement associé.' });
        return;
      }

      if (idempotencyKey) {
        const deja = (comp.payments || []).find((pay: any) => pay.idempotencyKey === idempotencyKey);
        if (deja) {
          res.json({ ok: true, payment: deja, subscription: sub, workspace: assainirEspacePourReponse(ws, session) });
          return;
        }
      }

      const planCode = String(p.planCode || sub.pendingUpgradePlanCode || sub.planCode || 'pro');
      const billingCycle: 'mensuel' | 'annuel' =
        (p.billingCycle || sub.pendingUpgradeCycle || sub.billingCycle) === 'annuel' ? 'annuel' : 'mensuel';
      const plan = seed.trouverPlanParCode(ws.plans, planCode);
      if (!plan || plan.isFree) {
        res.status(400).json({ ok: false, error: 'Aucun paiement requis pour ce forfait.' });
        return;
      }
      const nowIso = new Date().toISOString();
      const devisRes = seed.calculerDevisSouscription({
        plan,
        modality: 'achat',
        billingCycle,
        nowIso,
      });
      if (!devisRes.ok || !devisRes.devis.pricingConfigured) {
        res.status(400).json({
          ok: false,
          error: devisRes.ok
            ? "Le tarif commercial n'est pas encore configuré par l'administrateur."
            : devisRes.error,
        });
        return;
      }
      const errFalsif = verifierMontantNonFalsifieClient(p, devisRes.devis.immediateAmountCents);
      if (errFalsif) {
        res.status(400).json({ ok: false, error: errFalsif });
        return;
      }

      const cree = creerEnregistrementPaiementServeur({
        seed,
        companyId: comp.settings.id,
        subscriptionId: sub.id,
        plan,
        billingCycle,
        amountCents: devisRes.devis.immediateAmountCents,
        userId: member.id,
        userName: member.name,
        customerEmail: member.email,
        companyName: comp.settings.name,
        targetAction: 'renewal',
        idempotencyKey: idempotencyKey || undefined,
        nowIso,
      });
      comp.payments = [cree.payment, ...(comp.payments || [])];
      sauvegarderEspaceServeur(ws);
      res.status(201).json({
        ok: true,
        payment: cree.payment,
        gatewayResponse: cree.gatewayResponse,
        subscription: sub,
        workspace: assainirEspacePourReponse(ws, session),
      });
    });

    app.post('/api/v1/abonnements/paiements/webhook/', async (req: Request, res: Response) => {
      const seed = await obtenirSeedModule();
      const passerelle = seed.obtenirPasserellePaiementServeur();
      const rawBody = (req as any).rawBody || JSON.stringify(req.body || {});
      const sig = String(req.headers['x-clairlivre-signature'] || '');
      if (!passerelle.estConfiguree || !passerelle.verifierSignatureWebhook(rawBody, sig)) {
        res.status(401).json({ ok: false, error: 'Signature webhook invalide ou passerelle non configurée.' });
        return;
      }

      const p = req.body || {};
      const ref = String(p.transactionReference || p.transaction_reference || '').trim();
      const statusCible = String(p.status || '').trim().toUpperCase();
      if (!ref || !['REUSSI', 'ECHOUE', 'REMBOURSE'].includes(statusCible)) {
        res.status(400).json({ ok: false, error: 'Événement webhook invalide.' });
        return;
      }

      const ws = await chargerEspaceServeur();
      let compTrouvee: any = null;
      let paymentTrouve: any = null;
      for (const comp of Object.values(ws.companies || {}) as any[]) {
        const pay = (comp.payments || []).find((item: any) => item.transactionReference === ref);
        if (pay) {
          compTrouvee = comp;
          paymentTrouve = pay;
          break;
        }
      }
      if (!compTrouvee || !paymentTrouve) {
        res.status(404).json({ ok: false, error: 'Transaction introuvable.' });
        return;
      }

      // Vérifier l'intégrité du montant annoncé par le webhook vs le montant enregistré en base
      if (p.amountCents !== undefined && Number(p.amountCents) !== paymentTrouve.amountCents) {
        res.status(400).json({ ok: false, error: 'Montant webhook incohérent avec la transaction.' });
        return;
      }
      if (p.currency && String(p.currency).toUpperCase() !== paymentTrouve.currency) {
        res.status(400).json({ ok: false, error: 'Devise webhook incohérente.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const trans = appliquerTransitionPaiementServeur({
        ws,
        seed,
        comp: compTrouvee,
        payment: paymentTrouve,
        newStatus: statusCible as 'REUSSI' | 'ECHOUE' | 'REMBOURSE',
        providerTransactionId: p.providerTransactionId ? String(p.providerTransactionId) : undefined,
        reason: p.reason ? String(p.reason) : undefined,
        actorName: `Webhook ${passerelle.code}`,
        nowIso,
      });

      if (!trans.alreadyFinalized) {
        sauvegarderEspaceServeur(ws);
      }
      res.json({
        ok: true,
        idempotent: trans.alreadyFinalized,
        payment: paymentTrouve,
        subscription: compTrouvee.subscription,
      });
    });

    const MOYENS_PAIEMENT_EXPRESS: Record<
      string,
      { code: string; name: string; currency: 'HTG' | 'USD'; ratePerUsd: number; rateDisplay: string }
    > = {
      moncash: { code: 'moncash', name: 'Moncash', currency: 'HTG', ratePerUsd: 133.5, rateDisplay: '1 USD = 133,50 HTG' },
      natcash_agent: { code: 'natcash_agent', name: 'Agent Natcash', currency: 'HTG', ratePerUsd: 135.0, rateDisplay: '1 USD = 135,00 HTG' },
      sogebank_gds: { code: 'sogebank_gds', name: 'Sogebank GDS', currency: 'HTG', ratePerUsd: 133.0, rateDisplay: '1 USD = 133,00 HTG' },
      sogebank_usd: { code: 'sogebank_usd', name: 'Sogebank US', currency: 'USD', ratePerUsd: 1.0, rateDisplay: '1 USD = 1,00 USD' },
      unibank_usd: { code: 'unibank_usd', name: 'Unibank USD', currency: 'USD', ratePerUsd: 1.0, rateDisplay: '1 USD = 1,00 USD' },
      unibank_gds: { code: 'unibank_gds', name: 'Unibank GDS', currency: 'HTG', ratePerUsd: 133.0, rateDisplay: '1 USD = 133,00 HTG' },
      zelle_usd: { code: 'zelle_usd', name: 'ZELLE USD', currency: 'USD', ratePerUsd: 1.0, rateDisplay: '1 USD = 1,00 USD' },
    };

    const calculerConversionExpress = (amountCents: number, baseCurrency: string, methodCode: string) => {
      const m = MOYENS_PAIEMENT_EXPRESS[methodCode];
      if (!m) return null;
      const base = String(baseCurrency || 'USD').trim().toUpperCase();
      const baseUnits = Math.max(0, Number(amountCents) || 0) / 100;
      let convertedUnits = baseUnits;
      let rateApplied = m.ratePerUsd;
      if (base === m.currency) {
        convertedUnits = baseUnits;
        rateApplied = base === 'USD' ? m.ratePerUsd : 1;
      } else if (base === 'USD' && m.currency === 'HTG') {
        convertedUnits = baseUnits * m.ratePerUsd;
        rateApplied = m.ratePerUsd;
      } else if (base === 'HTG' && m.currency === 'USD') {
        convertedUnits = baseUnits / 133;
        rateApplied = Number((1 / 133).toFixed(6));
      } else if (m.currency === 'HTG') {
        convertedUnits = baseUnits * m.ratePerUsd;
        rateApplied = m.ratePerUsd;
      }
      return {
        method: m,
        convertedAmountCents: Math.round(convertedUnits * 100),
        convertedCurrency: m.currency,
        exchangeRateApplied: rateApplied,
      };
    };

    app.post('/api/v1/abonnements/paiements/soumettre-preuve/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const p = req.body || {};
      const compId = String(p.companyId || req.headers['x-company-id'] || ws.activeCompanyId || '');
      const info = trouverEntrepriseEtMembrePourSession(ws, session, compId);
      if (!info || (info.member.role !== 'Propriétaire' && !session.isSuperuser)) {
        res.status(403).json({
          ok: false,
          error: "Seul le propriétaire de l'entreprise peut soumettre une preuve de paiement.",
        });
        return;
      }
      const ref = String(p.transactionReference || p.paymentId || '').trim();
      const payment = (info.comp.payments || []).find(
        (item: any) => item.transactionReference === ref || item.id === ref
      );
      if (!payment) {
        res.status(404).json({ ok: false, error: 'Paiement introuvable.' });
        return;
      }
      if (['REUSSI', 'ECHOUE', 'REMBOURSE'].includes(String(payment.status))) {
        res.status(400).json({ ok: false, error: 'Cette transaction est déjà finalisée.' });
        return;
      }
      const methodCode = String(p.paymentMethod || p.payment_method || '').trim().toLowerCase();
      if (methodCode === 'carte_en_ligne' || methodCode === 'stripe' || methodCode === 'paypal') {
        res.status(400).json({
          ok: false,
          error: 'Ce moyen de paiement en ligne est confirmé automatiquement par la passerelle et ne nécessite pas de preuve manuelle.',
        });
        return;
      }
      const conv = calculerConversionExpress(payment.amountCents, payment.currency, methodCode);
      if (!conv) {
        res.status(400).json({ ok: false, error: 'Moyen de paiement non reconnu.' });
        return;
      }
      const proofRef = String(p.proofReference || p.proof_reference || p.providerTransactionId || '')
        .replace(/[\r\n]+/g, ' ')
        .trim();
      if (proofRef.length < 3 || proofRef.length > 120) {
        res.status(400).json({
          ok: false,
          error: 'Veuillez saisir une référence de transfert valide (entre 3 et 120 caractères).',
        });
        return;
      }
      const proofNote = String(p.proofNote || p.proof_note || '').trim().slice(0, 500);
      const rawImage = p.proofImageDataUrl || p.proof_image_data_url || '';
      let proofImageDataUrl = '';
      if (typeof rawImage === 'string' && rawImage.trim()) {
        if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(rawImage.trim()) || rawImage.length > 750_000) {
          res.status(400).json({ ok: false, error: 'Image justificative invalide ou trop volumineuse (max 500 Ko).' });
          return;
        }
        proofImageDataUrl = rawImage.trim();
      }
      const nowIso = new Date().toISOString();

      payment.paymentMethod = conv.method.code;
      payment.gatewayCode = conv.method.code;
      payment.provider = conv.method.name;
      payment.exchangeRateApplied = conv.exchangeRateApplied;
      payment.convertedAmountCents = conv.convertedAmountCents;
      payment.convertedCurrency = conv.convertedCurrency;
      payment.proofReference = proofRef;
      payment.providerTransactionId = proofRef;
      payment.proofNote = proofNote;
      if (proofImageDataUrl) payment.proofImageDataUrl = proofImageDataUrl;
      payment.proofSubmittedAt = nowIso;
      payment.status = 'EN_VERIFICATION';
      payment.updatedAt = nowIso;

      info.comp.subscriptionHistory = [
        {
          id: `subh_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
          companyId: info.comp.settings.id,
          subscriptionId: info.comp.subscription?.id || '',
          action: 'preuve_paiement_soumise',
          previousPlanCode: info.comp.subscription?.planCode,
          newPlanCode: payment.planCode,
          previousStatus: info.comp.subscription?.status,
          newStatus: info.comp.subscription?.status || 'en_attente_paiement',
          previousCycle: info.comp.subscription?.billingCycle,
          newCycle: payment.billingCycle,
          amountCents: payment.amountCents,
          currency: payment.currency,
          actorUserId: info.member.id,
          actorName: info.member.name,
          reason: `Preuve soumise via ${conv.method.name} (${conv.method.rateDisplay} · ${(conv.convertedAmountCents / 100).toFixed(2)} ${conv.convertedCurrency}) — réf. : ${proofRef}`,
          createdAt: nowIso,
        },
        ...(info.comp.subscriptionHistory || []),
      ];

      sauvegarderEspaceServeur(ws);
      res.json({
        ok: true,
        payment,
        subscription: info.comp.subscription,
        workspace: assainirEspacePourReponse(ws, session),
      });
    });

    app.post('/api/v1/abonnements/paiements/session-en-ligne/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      res.status(503).json({
        ok: false,
        configured: false,
        detail:
          'Les passerelles en ligne Stripe et PayPal nécessitent le backend Django configuré avec vos clés API.',
      });
    });

    app.post('/api/v1/abonnements/paiements/paypal/capturer/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      res.status(503).json({
        ok: false,
        configured: false,
        detail:
          'La capture PayPal serveur nécessite le backend Django configuré avec vos identifiants PayPal.',
      });
    });

    app.get('/api/v1/ventes/passerelles-factures/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const origin = `${req.protocol}://${req.get('host')}`;
      const companyId = String(req.headers['x-company-id'] || '');
      res.json({
        ok: true,
        config: {
          stripeEnabled: false,
          stripePublishableKey: '',
          hasStripeSecret: false,
          stripeSecretHint: '',
          hasStripeWebhookSecret: false,
          stripeWebhookHint: '',
          paypalEnabled: false,
          paypalEnv: 'sandbox',
          paypalClientId: '',
          hasPayPalSecret: false,
          paypalSecretHint: '',
          paypalWebhookId: '',
          defaultBankAccountId: null,
          supportedCurrencies: ['USD'],
          stripeWebhookUrl: `${origin}/api/v1/ventes/portail/webhook/stripe/${companyId}/`,
          paypalWebhookUrl: `${origin}/api/v1/ventes/portail/webhook/paypal/${companyId}/`,
        },
      });
    });

    app.put('/api/v1/ventes/passerelles-factures/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      res.status(503).json({
        ok: false,
        detail:
          'Le stockage chiffré des clés Stripe/PayPal par entreprise nécessite le backend Django.',
      });
    });

    app.get('/api/v1/ventes/portail/:shareToken/', async (req: Request, res: Response) => {
      const shareToken = String(req.params.shareToken || '').trim();
      const ws = await chargerEspaceServeur();
      let foundComp: any = null;
      let foundDoc: any = null;
      for (const comp of Object.values(ws.companies || {}) as any[]) {
        const doc = (comp.salesDocuments || []).find((d: any) => d.shareToken === shareToken);
        if (doc) {
          foundComp = comp;
          foundDoc = doc;
          break;
        }
      }
      if (!foundComp || !foundDoc) {
        res.status(404).json({ ok: false, detail: 'Facture introuvable.' });
        return;
      }
      if (!['facture', 'recu_vente'].includes(foundDoc.type) || ['brouillon', 'annulée', 'converti'].includes(foundDoc.status)) {
        res.status(400).json({ ok: false, detail: 'Ce document n’est pas payable en ligne.' });
        return;
      }
      const customer = (foundComp.customers || []).find((c: any) => c.id === foundDoc.customerId);
      const net = Math.max(0, Number(foundDoc.totalCents || 0) - Number(foundDoc.withholdingCents || 0));
      const openBalanceCents = Math.max(0, net - Number(foundDoc.paidCents || 0));
      res.json({
        ok: true,
        issuer: {
          name: foundComp.settings?.name || '',
          address: foundComp.settings?.address || '',
          city: foundComp.settings?.city || '',
          country: foundComp.settings?.country || '',
          phone: foundComp.settings?.phone || '',
          email: foundComp.settings?.email || '',
          website: '',
          logoUrl: foundComp.settings?.logoDataUrl || '',
        },
        customer: {
          name: customer?.companyName || customer?.name || '',
          city: customer?.city || '',
        },
        document: {
          id: foundDoc.id,
          number: foundDoc.number,
          type: foundDoc.type,
          status: foundDoc.status,
          date: foundDoc.date,
          dueDate: foundDoc.dueDate,
          currency: foundDoc.currency,
          subtotalCents: foundDoc.subtotalCents,
          discountTotalCents: foundDoc.discountTotalCents,
          taxTotalCents: foundDoc.taxTotalCents,
          withholdingCents: foundDoc.withholdingCents || 0,
          totalCents: foundDoc.totalCents,
          paidCents: foundDoc.paidCents,
          openBalanceCents,
          notes: foundDoc.notes || '',
          legalMentions: foundDoc.legalMentions || '',
          templateStyle: foundDoc.templateStyle || 'moderne',
          shareToken: foundDoc.shareToken,
        },
        lines: foundDoc.lines || [],
        onlineGateways: {
          supportedCurrencies: ['USD'],
          stripe: { enabled: false, publishableKey: '', wallets: ['apple_pay', 'google_pay'] },
          paypal: { enabled: false, clientId: '', env: 'sandbox' },
        },
        recentPayments: [],
      });
    });

    app.post('/api/v1/ventes/portail/:shareToken/session-en-ligne/', async (_req: Request, res: Response) => {
      res.status(503).json({
        ok: false,
        configured: false,
        detail:
          'Les paiements en ligne Stripe et PayPal des factures nécessitent le backend Django configuré.',
      });
    });

    app.post('/api/v1/ventes/portail/:shareToken/paypal/capturer/', async (_req: Request, res: Response) => {
      res.status(503).json({
        ok: false,
        configured: false,
        detail:
          'La capture PayPal serveur des factures nécessite le backend Django configuré.',
      });
    });

    app.get('/api/v1/plateforme/dons/passerelles/', async (_req: Request, res: Response) => {
      res.json({
        ok: true,
        onlineGateways: {
          supportedCurrencies: ['USD'],
          stripe: { enabled: false, publishableKey: '', wallets: ['apple_pay', 'google_pay'] },
          paypal: { enabled: false, clientId: '', env: 'sandbox' },
        },
      });
    });

    app.post('/api/v1/plateforme/dons/', async (req: Request, res: Response) => {
      const b = req.body || {};
      const method = String(b.paymentMethod || '').trim().toLowerCase();
      if (method === 'carte_en_ligne' || method === 'paypal') {
        res.status(503).json({
          ok: false,
          detail: 'Les dons en ligne Stripe et PayPal nécessitent le backend Django configuré.',
        });
        return;
      }
      const amountCents = Math.max(100, Math.round(Number(b.amountCents || 0)));
      const txRef = `DON-${Date.now().toString(36).toUpperCase().slice(-5)}${crypto
        .randomBytes(2)
        .toString('hex')
        .toUpperCase()}`;
      res.status(201).json({
        ok: true,
        donation: {
          id: crypto.randomUUID(),
          transactionReference: txRef,
          donorName: String(b.donorName || ''),
          companyName: String(b.companyName || ''),
          message: String(b.message || ''),
          amountCents,
          currency: 'USD',
          status: b.proofReference ? 'EN_VERIFICATION' : 'EN_ATTENTE',
          gatewayCode: method || 'moncash',
          paymentMethod: method || 'moncash',
          paymentSubBrand: '',
          paymentLast4: '',
          walletType: '',
          exchangeRateApplied: 1,
          convertedAmountCents: amountCents,
          convertedCurrency: 'USD',
          proofReference: String(b.proofReference || ''),
          providerTransactionId: '',
          failureReason: '',
          refundReason: '',
          paidAt: null,
          refundedAt: null,
          createdAt: new Date().toISOString(),
        },
      });
    });

    app.get('/api/v1/ventes/pos/paiement-en-ligne/config/', async (_req: Request, res: Response) => {
      res.json({
        ok: true,
        onlineGateways: {
          supportedCurrencies: ['USD'],
          currencySupported: true,
          configuredBankAvailable: true,
          stripe: { enabled: false, publishableKey: '', wallets: ['apple_pay', 'google_pay'] },
          paypal: { enabled: false, clientId: '', env: 'sandbox' },
        },
      });
    });

    app.post('/api/v1/ventes/pos/paiement-en-ligne/session/', async (_req: Request, res: Response) => {
      res.status(503).json({
        ok: false,
        configured: false,
        detail: 'Le paiement en ligne POS Stripe/PayPal nécessite le backend Django configuré.',
      });
    });

    app.post('/api/v1/ventes/pos/paiement-en-ligne/paypal/capturer/', async (_req: Request, res: Response) => {
      res.status(503).json({
        ok: false,
        configured: false,
        detail: 'La capture PayPal POS nécessite le backend Django configuré.',
      });
    });

    app.post('/api/v1/abonnements/annuler-changement/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const p = req.body || {};
      const compId = String(p.companyId || req.headers['x-company-id'] || ws.activeCompanyId || '');
      const info = trouverEntrepriseEtMembrePourSession(ws, session, compId);
      if (!info || info.member.role !== 'Propriétaire') {
        res.status(403).json({
          ok: false,
          error: "Seul le propriétaire de l'entreprise peut annuler un changement en attente.",
        });
        return;
      }
      const { comp, member } = info;
      const sub = comp.subscription;
      if (!sub) {
        res.status(404).json({ ok: false, error: 'Abonnement introuvable.' });
        return;
      }
      const ref = String(p.transactionReference || p.paymentId || '').trim().slice(0, 120);
      const reason =
        String(p.reason || '').trim().slice(0, 300) ||
        'Demande de changement de forfait/fréquence annulée par le propriétaire';
      const nowIso = new Date().toISOString();
      const paiements = Array.isArray(comp.payments) ? comp.payments : [];
      const enAttente = paiements.filter(
        (item: any) => item.status === 'EN_ATTENTE' || item.status === 'EN_VERIFICATION'
      );
      const cibles = ref
        ? enAttente.filter((item: any) => item.transactionReference === ref || item.id === ref)
        : enAttente;

      if (cibles.length === 0 && !sub.pendingUpgradePlanCode && sub.status !== 'en_attente_paiement') {
        res.status(400).json({ ok: false, error: 'Aucune demande de changement en attente à annuler.' });
        return;
      }

      const prevStatus = sub.status;
      const prevPendingPlan = sub.pendingUpgradePlanCode || sub.planCode;
      const prevPendingCycle = sub.pendingUpgradeCycle || sub.billingCycle;
      for (const item of cibles) {
        item.status = 'ECHOUE';
        item.failureReason = reason;
        item.updatedAt = nowIso;
      }
      restaurerStatutAbonnementSansAttente(comp, seed, ws, nowIso);
      const refsTxt = cibles.map((c: any) => c.transactionReference).join(', ');
      comp.subscriptionHistory = [
        {
          id: `subh_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
          companyId: comp.settings.id,
          subscriptionId: sub.id,
          action: 'changement_annule',
          previousPlanCode: prevPendingPlan,
          newPlanCode: sub.planCode,
          previousStatus: prevStatus,
          newStatus: sub.status,
          previousCycle: prevPendingCycle,
          newCycle: sub.billingCycle,
          amountCents: cibles.reduce((acc: number, item: any) => acc + Number(item.amountCents || 0), 0),
          currency: cibles[0]?.currency || sub.currencySnapshot,
          actorName: member.name || session.userName || 'Propriétaire',
          reason: `${reason}${refsTxt ? ` (${refsTxt})` : ''}`,
          createdAt: nowIso,
        },
        ...(comp.subscriptionHistory || []),
      ];
      comp.auditLogs = seed.ajouterJournalAuditScelle(comp.auditLogs || [], {
        id: seed.identifiantSuivantMoteur('aud'),
        timestamp: nowIso,
        userId: session.userId,
        userName: member.name || session.userName || 'Propriétaire',
        userRole: member.role,
        action: 'modification',
        entityType: 'Abonnement',
        entityId: sub.id,
        entityLabel: refsTxt || sub.planCode,
        afterSummary: `Annulation demande (${prevPendingPlan} · ${prevPendingCycle})${refsTxt ? ` — ${refsTxt}` : ''}`,
      });
      await sauvegarderEspaceServeur(ws);
      res.json({
        ok: true,
        cancelledCount: cibles.length,
        cancelledPayments: cibles,
        subscription: comp.subscription,
        workspace: assainirEspacePourReponse(ws, session),
      });
    });

    app.post('/api/v1/abonnements/paiements/valider-admin/', async (req: Request, res: Response) => {
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      if (!aDroitPlateforme(ws, session, 'payments_validate')) {
        res.status(403).json({ ok: false, error: 'Action réservée au superadministrateur ou rôle Finance.' });
        return;
      }
      const p = req.body || {};
      const ref = String(p.transactionReference || p.paymentId || '').trim();
      const outcome = String(p.outcome || '').trim().toUpperCase();
      const reasonInput = String(p.reason || '').trim().slice(0, 300);
      if (!ref || !['REUSSI', 'ECHOUE', 'REMBOURSE'].includes(outcome)) {
        res.status(400).json({ ok: false, error: 'Paramètres invalides.' });
        return;
      }
      if ((outcome === 'ECHOUE' || outcome === 'REMBOURSE') && !reasonInput) {
        res.status(400).json({
          ok: false,
          error:
            outcome === 'ECHOUE'
              ? 'Un motif de refus visible par le client est obligatoire.'
              : 'Un motif de remboursement est obligatoire.',
        });
        return;
      }
      const seed = await obtenirSeedModule();
      let compTrouvee: any = null;
      let paymentTrouve: any = null;
      for (const comp of Object.values(ws.companies || {}) as any[]) {
        const pay = (comp.payments || []).find(
          (item: any) => item.transactionReference === ref || item.id === ref
        );
        if (pay) {
          compTrouvee = comp;
          paymentTrouve = pay;
          break;
        }
      }
      if (!compTrouvee || !paymentTrouve) {
        res.status(404).json({ ok: false, error: 'Paiement introuvable.' });
        return;
      }
      const nowIso = new Date().toISOString();
      const cancelSub = p.cancelSubscription === undefined ? true : Boolean(p.cancelSubscription);
      const actorDisplay = `${session.userName || 'Superadmin'} (Admin plateforme)`;
      const trans = appliquerTransitionPaiementServeur({
        ws,
        seed,
        comp: compTrouvee,
        payment: paymentTrouve,
        newStatus: outcome as 'REUSSI' | 'ECHOUE' | 'REMBOURSE',
        providerTransactionId: String(p.providerTransactionId || paymentTrouve.proofReference || '').slice(0, 120),
        reason: reasonInput || undefined,
        actorName: actorDisplay,
        nowIso,
        cancelSubscription: cancelSub,
      });
      if (trans.error) {
        res.status(400).json({ ok: false, error: trans.error });
        return;
      }
      if (!trans.alreadyFinalized) {
        paymentTrouve.reviewedById = session.userId;
        paymentTrouve.reviewedByName = session.userName;
        paymentTrouve.reviewedAt = nowIso;
        enregistrerAuditPlateformeExpress(ws, req, session, {
          action: `paiement_${outcome.toLowerCase()}`,
          targetType: 'PaiementAbonnement',
          targetId: paymentTrouve.id,
          targetLabel: paymentTrouve.transactionReference,
          companyId: compTrouvee.settings.id,
          companyName: compTrouvee.settings.name,
          reason: reasonInput || `Décision admin : ${outcome}`,
        });
        await sauvegarderEspaceServeur(ws);
      }
      res.json({
        ok: true,
        idempotent: trans.alreadyFinalized,
        payment: paymentTrouve,
        subscription: compTrouvee.subscription,
        workspace: assainirEspacePourReponse(ws, session),
      });
    });

    app.post('/api/v1/abonnements/paiements/confirmer-dev/', async (req: Request, res: Response) => {
      if (IS_PRODUCTION || process.env.ALLOW_DEV_PAYMENT_SIMULATION === 'false') {
        res.status(403).json({
          ok: false,
          error: 'La simulation de paiement est strictement désactivée en production.',
        });
        return;
      }
      const session = extraireSession(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentification requise.' });
        return;
      }
      const ws = await chargerEspaceServeur();
      const seed = await obtenirSeedModule();
      const p = req.body || {};
      const compId = String(p.companyId || req.headers['x-company-id'] || ws.activeCompanyId || '');
      const info = trouverEntrepriseEtMembrePourSession(ws, session, compId);
      if (!info || info.member.role !== 'Propriétaire') {
        res.status(403).json({ ok: false, error: 'Action réservée au propriétaire.' });
        return;
      }
      const ref = String(p.transactionReference || p.paymentId || '').trim();
      const payment = (info.comp.payments || []).find(
        (item: any) => item.transactionReference === ref || item.id === ref
      );
      if (!payment) {
        res.status(404).json({ ok: false, error: 'Paiement introuvable.' });
        return;
      }
      const methodCode = String(p.paymentMethod || p.payment_method || '').trim().toLowerCase();
      if (methodCode) {
        const conv = calculerConversionExpress(payment.amountCents, payment.currency, methodCode);
        if (!conv) {
          res.status(400).json({ ok: false, error: 'Moyen de paiement non reconnu.' });
          return;
        }
        payment.paymentMethod = conv.method.code;
        payment.gatewayCode = conv.method.code;
        payment.provider = conv.method.name;
        payment.exchangeRateApplied = conv.exchangeRateApplied;
        payment.convertedAmountCents = conv.convertedAmountCents;
        payment.convertedCurrency = conv.convertedCurrency;
      }
      const proofRef = String(p.proofReference || p.proof_reference || '').trim().slice(0, 120);
      const proofNote = String(p.proofNote || p.proof_note || '').trim().slice(0, 500);
      if (proofRef) payment.proofReference = proofRef;
      if (proofNote) payment.proofNote = proofNote;
      const nowIso = new Date().toISOString();
      if (methodCode || proofRef || proofNote) {
        payment.proofSubmittedAt = payment.proofSubmittedAt || nowIso;
      }

      const outcome = p.outcome === 'ECHOUE' ? 'ECHOUE' : 'REUSSI';
      const trans = appliquerTransitionPaiementServeur({
        ws,
        seed,
        comp: info.comp,
        payment,
        newStatus: outcome,
        providerTransactionId: proofRef || payment.proofReference || `dev_cb_${payment.transactionReference}`,
        reason: outcome === 'ECHOUE' ? String(p.reason || 'Paiement refusé (test développement)') : undefined,
        actorName: `${info.member.name} (Callback dev)`,
        nowIso,
      });
      if (!trans.alreadyFinalized) {
        sauvegarderEspaceServeur(ws);
      }
      res.json({
        ok: true,
        idempotent: trans.alreadyFinalized,
        payment,
        subscription: info.comp.subscription,
        workspace: assainirEspacePourReponse(ws, session),
      });
    });
  }

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (base === 'sw.js' || base === 'registerSW.js') {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Service-Worker-Allowed', '/');
          } else if (base.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          } else if (base === 'index.html' || base === 'offline.html') {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (
        (req.method !== 'GET' && req.method !== 'HEAD') ||
        req.path.startsWith('/api/') ||
        req.path === '/clairLivre' ||
        req.path.startsWith('/clairLivre/') ||
        req.path.startsWith('/static/') ||
        req.path.startsWith('/media/')
      ) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    viteInstance = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(viteInstance.middlewares);
  }

  httpServer.listen(PORT, HOST, () => {
    console.log(
      `ClairLivre API + Frontend prêt sur http://${HOST}:${PORT}` +
        (DJANGO_API_TARGET ? ` (proxy API -> ${DJANGO_API_TARGET})` : ' (API Express locale active)')
    );
    if (!DJANGO_API_TARGET) {
      const lancerBalayageEcheances = () => {
        void (async () => {
          try {
            const ws = await chargerEspaceServeur();
            const seed = await obtenirSeedModule();
            await traiterEmailsEcheanceEspace(ws, seed);
          } catch (err) {
            console.warn('[DUE-EMAIL] Erreur balayage périodique :', err);
          }
        })();
      };
      lancerBalayageEcheances();
      const timerEcheances = setInterval(lancerBalayageEcheances, 15 * 60 * 1000);
      timerEcheances.unref?.();
    }
  });
}

demarrerServeur().catch((err) => {
  console.error('Erreur critique au démarrage du serveur ClairLivre :', err);
  process.exit(1);
});
