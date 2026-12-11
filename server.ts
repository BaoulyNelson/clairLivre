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

interface SessionServeur {
  id: string;
  userId: string;
  userName: string;
  userRole: string;
  companyId: string | null;
  isSuperuser?: boolean;
  isStaff?: boolean;
  createdAt: string;
}

interface DefiOtpServeur {
  challengeId: string;
  userId: string;
  purpose: 'login' | 'verify_phone' | 'password_reset';
  phoneE164: string;
  channel?: 'email' | 'sms';
  destinationMasked?: string;
  codeHash: string;
  salt: string;
  expiresAtMs: number;
  usedAtMs?: number;
  invalidatedAtMs?: number;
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
  ajouterJournalAuditScelle: (logs: any[], entry: any) => any[];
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
  estAbonnementVerrouille: (sub: any, nowIso?: string) => boolean;
  evaluerExpirationAbonnement: (params: any) => { changed: boolean; subscription: any; historyEntry?: any };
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
  const session: SessionServeur = {
    id,
    ...donnees,
    createdAt: new Date().toISOString(),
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

function synchroniserExpirationsEspace(ws: any, seed: SeedModule, nowIso?: string): boolean {
  let modifie = false;
  if (!Array.isArray(ws.plans) || ws.plans.length === 0) {
    ws.plans = seed.construirePlansAbonnementParDefaut(nowIso);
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
  purpose: 'login' | 'verify_phone' | 'password_reset';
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
  for (const su of (ws.platformSuperusers || []) as any[]) {
    if (su.id === session.userId && su.email) {
      return String(su.email).trim().toLowerCase();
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
  return {
    ...ws,
    activeCompanyId,
    companies: companiesScopee,
    platformSuperusers,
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
  return (ws.platformSuperusers || []).find((su: any) => su.id === userId) || null;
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
  let sub = comp.subscription;
  if (sub) {
    const evalExp = seed.evaluerExpirationAbonnement({
      companyId: comp.settings.id,
      subscription: sub,
      plans,
    });
    sub = evalExp.subscription;
  }
  const usersActifs = Array.isArray(comp.users) ? comp.users.filter((u: any) => u.isActive) : [];
  const owner = usersActifs.find((u: any) => u.role === 'Propriétaire') || null;
  const paiements = Array.isArray(comp.payments) ? comp.payments : [];
  const pendingPaymentsCount = paiements.filter(
    (p: any) => p.status === 'EN_ATTENTE' || p.status === 'EN_VERIFICATION'
  ).length;
  return {
    id: comp.settings.id,
    name: comp.settings.name,
    sector: comp.settings.sector,
    countryCode: comp.settings.countryCode || '',
    country: comp.settings.country || '',
    city: comp.settings.city || '',
    primaryCurrency: comp.settings.primaryCurrency || 'USD',
    countryPackCode: comp.settings.countryPackCode || 'INTL_IFRS',
    timezone: comp.settings.timezone || 'UTC',
    language: comp.settings.language || 'fr',
    nif: comp.settings.nif || '',
    createdAt: comp.createdAt || comp.settings?.createdAt || sub?.startedAt || null,
    membersCount: usersActifs.length,
    ownerId: owner ? owner.id : null,
    ownerName: owner ? owner.name || owner.email : null,
    ownerEmail: owner ? owner.email : null,
    pendingPaymentsCount,
    payments: paiements.slice(0, 10),
    subscription: sub || null,
  };
}

function construireUtilisateursGlobauxPlateforme(ws: any) {
  const parId = new Map<string, any>();
  const enregistrer = (u: any, roleEntreprise?: string, compCreatedAt?: string | null) => {
    const dateCreation = u.createdAt || u.joinedAt || compCreatedAt || u.lastLoginAt || null;
    const existant = parId.get(u.id);
    if (!existant) {
      parId.set(u.id, {
        id: u.id,
        email: u.email,
        username: u.username || u.email,
        fullName: u.name || u.email,
        phoneE164: u.phoneE164 || '',
        phoneVerified: Boolean(u.phoneVerified),
        isActive: Boolean(u.isActive),
        isStaff: Boolean(u.isStaff || u.isSuperuser),
        isSuperuser: Boolean(u.isSuperuser),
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
      existant.isStaff = existant.isStaff || Boolean(u.isStaff || u.isSuperuser);
    }
  };

  for (const su of (ws.platformSuperusers || []) as any[]) {
    enregistrer(su);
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
        phoneE164: u.phoneE164,
        phoneVerified: u.phoneVerified,
        isActive: u.isActive,
        isStaff: u.isStaff,
        isSuperuser: u.isSuperuser,
        authProvider: u.authProvider,
        createdAt: u.createdAt,
        lastLogin: u.lastLogin,
        companiesCount: u.companiesCount,
        rolesSummary:
          rolesArr.length > 0
            ? rolesArr.join(', ')
            : u.isSuperuser
              ? 'Superutilisateur plateforme'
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
    const cancelSub = parametres.cancelSubscription !== false;
    const motif = (parametres.reason || '').trim() || `Annulé — remboursé (${payment.transactionReference})`;
    payment.failureReason = motif;
    if (cancelSub) {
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
        action: cancelSub ? 'annulation_remboursement' : 'remboursement',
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
      afterSummary: `Paiement annulé — remboursé (${motif})${cancelSub ? ' · abonnement annulé' : ' · statut conservé'}`,
    });
  }

  return { alreadyFinalized: false };
}

async function demarrerServeur(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);

  // Relais brut AVANT express.json() pour conserver les formulaires URL-encoded / multipart de l'admin Django et les fichiers statiques.
  if (DJANGO_API_TARGET) {
    app.use(['/clairLivre', '/static', '/media'], proxyBrutVersDjango);
  } else {
    const djangoStaticDir = path.resolve(__dirname, 'backend_django', 'static');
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

    app.get('/api/v1/noyau/plateforme-admin/apercu/', async (req: Request, res: Response) => {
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
      const plans = seed.obtenirCataloguePlans(ws.plans);
      const companies = (Object.values(ws.companies || {}) as any[])
        .map((c) => construireResumeEntreprisePlateforme(c, seed, plans))
        .sort((a, b) =>
          comparerDatesChronoDescServeur(a.createdAt, b.createdAt, a.name.localeCompare(b.name))
        );
      const users = construireUtilisateursGlobauxPlateforme(ws);

      let trialsCount = 0;
      let activePaidCount = 0;
      let pendingPaymentsCount = 0;
      let freeCount = 0;
      let expiredCount = 0;
      for (const c of companies) {
        const st = c.subscription?.status;
        const nbEnAttente = Number(c.pendingPaymentsCount || 0);
        if (nbEnAttente > 0) pendingPaymentsCount += nbEnAttente;
        else if (st === 'en_attente_paiement') pendingPaymentsCount += 1;
        if (st === 'essai') trialsCount += 1;
        else if (st === 'actif') activePaidCount += 1;
        else if (st === 'gratuit') freeCount += 1;
        else if (st === 'expire' || st === 'annule') expiredCount += 1;
      }

      res.json({
        ok: true,
        kpis: {
          totalCompanies: companies.length,
          activeUsers: users.filter((u) => u.isActive).length,
          totalUsers: users.length,
          trialsCount,
          activePaidCount,
          pendingPaymentsCount,
          freeCount,
          expiredCount,
        },
        platform: { ...seed.CONFIG_PLATEFORME_DEFAUT, ...(ws.platform || {}) },
        plans,
        companies,
        users,
      });
    });

    app.patch('/api/v1/noyau/plateforme-admin/entreprises/:companyId/abonnement/', async (req: Request, res: Response) => {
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

      const plans = seed.obtenirCataloguePlans(ws.plans);
      const maintenantIso = new Date().toISOString();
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

      const body = req.body || {};
      const ancienPlan = sub.planCode;
      const ancienStatut = sub.status;
      const ancienCycle = sub.billingCycle;

      if (body.planCode) {
        const planCible = plans.find((p: any) => String(p.code).toLowerCase() === String(body.planCode).trim().toLowerCase());
        if (!planCible) {
          res.status(400).json({ detail: 'Forfait introuvable.' });
          return;
        }
        sub = {
          ...sub,
          planCode: planCible.code,
          planNameSnapshot: planCible.name,
          currencySnapshot: planCible.currency,
          unitPriceCentsSnapshot: planCible.isFree
            ? 0
            : sub.billingCycle === 'annuel'
              ? planCible.annualPriceCents
              : planCible.monthlyPriceCents,
          ...(planCible.isFree ? { billingCycle: 'aucun', modality: 'gratuit' } : {}),
        };
      }

      const statutsAutorises = new Set(['gratuit', 'essai', 'en_attente_paiement', 'actif', 'expire', 'annule']);
      if (body.status) {
        const st = String(body.status).trim();
        if (!statutsAutorises.has(st)) {
          res.status(400).json({ detail: 'Statut d’abonnement invalide.' });
          return;
        }
        sub.status = st;
        if (st === 'gratuit') {
          sub.modality = 'gratuit';
          sub.billingCycle = 'aucun';
        } else if (st === 'essai') {
          sub.modality = 'essai';
          if (!sub.trialStartAt) sub.trialStartAt = maintenantIso;
          if (!sub.trialEndAt || sub.trialEndAt < maintenantIso) {
            sub.trialEndAt = seed.ajouterJoursIso(maintenantIso, sub.trialDaysSnapshot || 30);
            sub.currentPeriodEnd = sub.trialEndAt;
          }
        } else if (st === 'en_attente_paiement') {
          sub.modality = 'achat';
          if (sub.billingCycle === 'aucun') sub.billingCycle = 'mensuel';
          sub.cancelledAt = null;
          sub.autoRenew = false;
        } else if (st === 'actif') {
          sub.modality = 'achat';
          if (sub.billingCycle === 'aucun') sub.billingCycle = 'mensuel';
          const fin = sub.billingCycle === 'annuel' ? seed.ajouterMoisIso(maintenantIso, 12) : seed.ajouterMoisIso(maintenantIso, 1);
          sub.currentPeriodStart = maintenantIso;
          if (!sub.currentPeriodEnd || sub.currentPeriodEnd < maintenantIso) {
            sub.currentPeriodEnd = fin;
          }
          sub.nextBillingAt = sub.currentPeriodEnd;
          sub.cancelledAt = null;
        } else if (st === 'annule') {
          sub.cancelledAt = maintenantIso;
          sub.autoRenew = false;
        }
      }

      if (body.extendTrialDays !== undefined && body.extendTrialDays !== null && String(body.extendTrialDays).trim() !== '') {
        const jours = Number(body.extendTrialDays);
        if (!Number.isInteger(jours) || jours <= 0 || jours > 365) {
          res.status(400).json({ detail: 'La prolongation doit être un entier compris entre 1 et 365 jours.' });
          return;
        }
        const base = sub.trialEndAt && sub.trialEndAt > maintenantIso ? sub.trialEndAt : maintenantIso;
        const nouvelleFin = seed.ajouterJoursIso(base, jours);
        sub.status = 'essai';
        sub.modality = 'essai';
        if (!sub.trialStartAt) sub.trialStartAt = maintenantIso;
        sub.trialEndAt = nouvelleFin;
        sub.currentPeriodEnd = nouvelleFin;
        sub.nextBillingAt = nouvelleFin;
      }

      sub.updatedAt = maintenantIso;
      comp.subscription = sub;

      const raison = String(body.reason || '').trim() || 'Ajustement manuel par le superutilisateur plateforme';
      comp.subscriptionHistory = [
        {
          id: seed.identifiantSuivantMoteur('subh'),
          companyId,
          subscriptionId: sub.id,
          action: 'changement_forfait',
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
        userRole: 'Superutilisateur plateforme',
        action: 'modification',
        entityType: 'Abonnement plateforme',
        entityId: sub.id,
        entityLabel: comp.settings.name,
        afterSummary: `${sub.planCode} · ${sub.status} (${raison})`,
      });
      sauvegarderEspaceServeur(ws);
      res.json({ ok: true, company: construireResumeEntreprisePlateforme(comp, seed, plans) });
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

      if (Array.isArray(ws.platformSuperusers)) {
        ws.platformSuperusers = ws.platformSuperusers.map((u: any) =>
          u.id === userId
            ? {
                ...u,
                ...(aIsActive ? { isActive: valActive } : {}),
                ...(aIsStaff ? { isStaff: valStaff } : {}),
              }
            : u
        );
      }
      for (const comp of Object.values(ws.companies || {}) as any[]) {
        if (Array.isArray(comp.users)) {
          comp.users = comp.users.map((u: any) =>
            u.id === userId
              ? {
                  ...u,
                  ...(aIsActive ? { isActive: valActive } : {}),
                  ...(aIsStaff ? { isStaff: valStaff } : {}),
                }
              : u
          );
        }
      }
      sauvegarderEspaceServeur(ws);
      const userMisAJour = construireUtilisateursGlobauxPlateforme(ws).find((u) => u.id === userId);
      res.json({ ok: true, user: userMisAJour });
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
          if (brut.length > 700_000) {
            res.status(400).json({ detail: 'Image trop volumineuse (max 500 Ko encodé).' });
            return;
          }
          if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(brut)) {
            res.status(400).json({ detail: 'Format d’image non pris en charge (PNG, JPEG, WebP ou GIF requis).' });
            return;
          }
          modifs.avatarDataUrl = brut;
        } else {
          res.status(400).json({ detail: 'Valeur avatarDataUrl invalide.' });
          return;
        }
      }

      if (body.name !== undefined) {
        const nom = String(body.name || '').trim();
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
      for (const comp of Object.values(ws.companies || {}) as any[]) {
        if (Array.isArray(comp.users)) {
          comp.users = comp.users.map((u: any) =>
            u.id === session.userId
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
      const planCible = seed.trouverPlanParCode(plans, session.isSuperuser ? 'pro' : 'gratuit_limite');
      const devisRes = seed.calculerDevisSouscription({
        plan: planCible,
        modality: session.isSuperuser ? 'essai' : 'gratuit',
        billingCycle: session.isSuperuser ? 'mensuel' : 'aucun',
      });
      let subscription: any;
      let subscriptionHistory: any[] = [];
      if (devisRes.ok) {
        const initSub = seed.creerAbonnementInitial({
          companyId: compId,
          plan: planCible,
          devis: devisRes.devis,
          actorUserId: session.userId,
          actorName: ownerProfile?.name || session.userName,
        });
        subscription = initSub.subscription;
        subscriptionHistory = [initSub.historyEntry];
      }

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
        payments: [],
        subscriptionHistory,
        owner: {
          id: session.userId,
          name: ownerProfile?.name || session.userName,
          username: ownerProfile?.username,
          email: ownerProfile?.email || 'owner@company.example',
          phone: ownerProfile?.phone,
          phoneE164: ownerProfile?.phoneE164,
          phoneVerified: Boolean(ownerProfile?.phoneVerified),
          passwordHash: ownerProfile?.passwordHash,
          planTier: session.isSuperuser ? 'essai_30j' : 'gratuit_limite',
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
      sauvegarderEspaceServeur(ws);

      const sessionsActuelles = chargerSessions();
      if (sessionsActuelles[session.id]) {
        sessionsActuelles[session.id] = {
          ...sessionsActuelles[session.id],
          companyId: compId,
        };
        sauvegarderSessions(sessionsActuelles);
      }

      const attachedCompaniesCount = compterEntreprisesRattacheesUtilisateur(ws, session.userId);
      res.status(201).json({
        ok: true,
        companyId: compId,
        attachedCompaniesCount,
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
      res.json({
        authenticated: Boolean(session),
        sessionToken: session?.id,
        currentUserId: session?.userId,
        currentUserName: session?.userName,
        currentUserRole: roleCourant,
        isSuperuser: Boolean(session?.isSuperuser),
        isStaff: Boolean(session?.isStaff),
        attachedCompaniesCount,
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

    app.post('/api/v1/paie/import-masse/', async (req: Request, res: Response) => {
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
    });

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

      if (
        !utilisateurTrouve ||
        (!entrepriseTrouvee && !utilisateurTrouve.isSuperuser) ||
        !utilisateurTrouve.isActive
      ) {
        enregistrerEvenementLimite('auth_ip', ip);
        enregistrerEvenementLimite('auth_ident', identNorm);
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

      if (
        REQUIRE_EMAIL_VERIFICATION &&
        !utilisateurTrouve.isSuperuser &&
        utilisateurTrouve.emailVerified === false
      ) {
        res.status(403).json({
          ok: false,
          code: 'EMAIL_NOT_VERIFIED',
          requiresEmailVerification: true,
          email: utilisateurTrouve.email,
          error:
            "Votre adresse e-mail n'est pas encore confirmée. Cliquez sur le lien reçu par e-mail ou demandez un nouvel envoi.",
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
      sauvegarderEspaceServeur(ws);

      const isSuperuser = Boolean(utilisateurTrouve.isSuperuser);
      const isStaff = Boolean(utilisateurTrouve.isStaff || utilisateurTrouve.isSuperuser);
      const attachedCompaniesCount = compterEntreprisesRattacheesUtilisateur(ws, utilisateurTrouve.id);
      const roleAffiche = utilisateurTrouve.role || (isSuperuser ? 'Superutilisateur plateforme' : 'Employé');

      const session = creerSession(req, res, {
        userId: utilisateurTrouve.id,
        userName: utilisateurTrouve.name,
        userRole: roleAffiche,
        companyId: entrepriseTrouvee ? entrepriseTrouvee.settings.id : null,
        isSuperuser,
        isStaff,
      });

      res.json({
        ok: true,
        sessionToken: session.id,
        currentUserId: utilisateurTrouve.id,
        currentUserName: utilisateurTrouve.name,
        currentUserRole: roleAffiche,
        isSuperuser,
        isStaff,
        attachedCompaniesCount,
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
      sauvegarderEspaceServeur(ws);

      const isSuperuser = Boolean(user.isSuperuser);
      const isStaff = Boolean(user.isStaff || user.isSuperuser);
      const attachedCompaniesCount = compterEntreprisesRattacheesUtilisateur(ws, user.id);
      const roleAffiche = user.role || (isSuperuser ? 'Superutilisateur plateforme' : 'Employé');

      const session = creerSession(req, res, {
        userId: user.id,
        userName: user.name,
        userRole: roleAffiche,
        companyId: comp ? comp.settings.id : null,
        isSuperuser,
        isStaff,
      });

      res.json({
        ok: true,
        sessionToken: session.id,
        currentUserId: user.id,
        currentUserName: user.name,
        currentUserRole: roleAffiche,
        isSuperuser,
        isStaff,
        attachedCompaniesCount,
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
            "Le tarif commercial de l'achat immédiat n'est pas encore configuré par l'administrateur. Choisissez l'essai gratuit de 30 jours ou configurez les prix du forfait.",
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
          ...(REQUIRE_EMAIL_VERIFICATION && u.id === ownerId
            ? { emailVerified: false, emailVerifiedAt: null }
            : {}),
        }));
      }
      ws.activeCompanyId = compId;
      ws.companies[compId] = jeuDonnees;
      sauvegarderEspaceServeur(ws);

      if (REQUIRE_EMAIL_VERIFICATION) {
        const envoi = emettreJetonVerifEmailExpress(ownerId, email, true);
        const corpsVerif = {
          ok: true,
          status: 'email_verification_required',
          requiresEmailVerification: true,
          email,
          emailSent: Boolean(envoi.devVerificationUrl),
          resendCooldownSeconds: envoi.resendCooldownSeconds,
          expiresInSeconds: envoi.expiresInSeconds,
          message: `Compte créé ! Un lien de confirmation a été préparé pour ${email}. Confirmez votre adresse avant de vous connecter.`,
          subscription,
          pendingPayment,
          gatewayResponse,
          quote: devis,
          ...(envoi.devVerificationUrl ? { devVerificationUrl: envoi.devVerificationUrl } : {}),
        };
        if (idempotencyKey) {
          enregistrerIdempotency(`signup:${idempotencyKey}`, 201, corpsVerif);
        }
        res.status(201).json(corpsVerif);
        return;
      }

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
      const entreprises = Object.values(ws.companies) as any[];
      const activeComp = entreprises.find((c) => c.settings.id === ws.activeCompanyId);
      const ordonnees = activeComp
        ? [activeComp, ...entreprises.filter((c) => c.settings.id !== ws.activeCompanyId)]
        : entreprises;

      const trouverUtilisateur = (): { comp: any | null; user: any } | null => {
        for (const comp of ordonnees) {
          const match = (comp.users || []).find(
            (u: any) =>
              (u.googleSub && String(u.googleSub) === googleSub) ||
              String(u.email || '').trim().toLowerCase() === email ||
              String(u.googleEmail || '').trim().toLowerCase() === email
          );
          if (match) return { comp, user: match };
        }
        const su = (ws.platformSuperusers || []).find(
          (u: any) =>
            (u.googleSub && String(u.googleSub) === googleSub) ||
            String(u.email || '').trim().toLowerCase() === email ||
            String(u.googleEmail || '').trim().toLowerCase() === email
        );
        if (su) return { comp: null, user: su };
        return null;
      };

      // PARCOURS 1 : SE CONNECTER
      if (flow === 'login') {
        const trouve = trouverUtilisateur();
        if (!trouve) {
          res.status(200).json({
            ok: true,
            status: 'onboarding_required',
            email,
            name: fullName,
            googleSub,
            googleIdToken: idToken || undefined,
          });
          return;
        }

        const { comp, user: match } = trouve;
        if (!match.isActive) {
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
        sauvegarderEspaceServeur(ws);
        const isSuperuser = Boolean(match.isSuperuser);
        const isStaff = Boolean(match.isStaff || match.isSuperuser);
        const attachedCompaniesCount = compterEntreprisesRattacheesUtilisateur(ws, match.id);
        const roleAffiche = match.role || (isSuperuser ? 'Superutilisateur plateforme' : 'Employé');

        const session = creerSession(req, res, {
          userId: match.id,
          userName: match.name,
          userRole: roleAffiche,
          companyId: comp ? comp.settings.id : null,
          isSuperuser,
          isStaff,
        });
        res.json({
          ok: true,
          status: 'authenticated',
          mode: 'existing',
          sessionToken: session.id,
          currentUserId: match.id,
          currentUserName: match.name,
          currentUserRole: roleAffiche,
          isSuperuser,
          isStaff,
          attachedCompaniesCount,
          mustChangePassword: Boolean(match.mustChangePassword),
          passwordUpdatedAt: match.passwordUpdatedAt || null,
          pendingInvitations: collecterInvitationsEnAttenteUtilisateur(ws, match.email),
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
        if (trouverUtilisateur()) {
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
              "Le tarif commercial de l'achat immédiat n'est pas encore configuré par l'administrateur. Choisissez l'essai gratuit de 30 jours.",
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
        sauvegarderEspaceServeur(ws);

        const session = creerSession(req, res, {
          userId: ownerId,
          userName: fullName,
          userRole: 'Propriétaire',
          companyId: compId,
        });
        const corpsReponse = {
          ok: true,
          status: 'authenticated',
          mode: 'created',
          sessionToken: session.id,
          currentUserId: ownerId,
          currentUserName: fullName,
          currentUserRole: 'Propriétaire',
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
      sauvegarderEspaceServeur(ws);

      const utilisateurInvite = (compInv.users || []).find((u: any) => u.id === userIdFinal);
      const isSuperuser = Boolean(utilisateurInvite?.isSuperuser);
      const isStaff = Boolean(utilisateurInvite?.isStaff || isSuperuser);
      const attachedCompaniesCount = compterEntreprisesRattacheesUtilisateur(ws, userIdFinal);

      const session = creerSession(req, res, {
        userId: userIdFinal,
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
        sessionToken: session.id,
        currentUserId: userIdFinal,
        currentUserName: userNameFinal,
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
        updatedAt: new Date().toISOString(),
      };
      // Remarque : la modification d'un tarif n'altère jamais rétroactivement les abonnements déjà enregistrés
      ws.plans[idx] = majPlan;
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
      res.json({ ok: true, quote: devisRes.devis });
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
      }
      const sub = comp.subscription;
      const planActuel = seed.trouverPlanParCode(plans, sub?.planCode);
      const trialAlert = seed.obtenirAlertePreExpiration(sub);
      const userLimit = seed.verifierLimiteUtilisateurs(comp, plans);
      const passerelle = seed.obtenirPasserellePaiementServeur();

      res.json({
        ok: true,
        canManage: member.role === 'Propriétaire',
        canManagePricing: Boolean(session.isSuperuser),
        subscription: sub,
        plan: planActuel,
        plans: plans.filter((p: any) => p.isActive),
        trialAlert,
        userLimit,
        payments: comp.payments || [],
        history: comp.subscriptionHistory || [],
        gateway: {
          code: passerelle.code,
          configured: passerelle.estConfiguree,
          devSimulationAllowed: !IS_PRODUCTION && process.env.ALLOW_DEV_PAYMENT_SIMULATION !== 'false',
        },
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
      return Array.from(s);
    };
    const trouverProduitParCbSrv = (comp: any, rawCode: string, exclureId?: string): any | null => {
      const vars = new Set(variantesCbSrv(rawCode));
      if (vars.size === 0) return null;
      for (const p of comp.products || []) {
        if (exclureId && String(p.id) === exclureId) continue;
        const codes = collecterCodesProduitSrv(p);
        for (const cp of codes) {
          if (variantesCbSrv(cp).some((v) => vars.has(v))) return p;
        }
      }
      return null;
    };
    const allouerProchainEan13InterneSrv = (comp: any): { code: string; sequence: number } => {
      let maxSeq = Number(comp.barcodeSequence || 0);
      if (!Number.isFinite(maxSeq) || maxSeq < 0) maxSeq = 0;
      const existants = new Set<string>();
      for (const p of comp.products || []) {
        for (const c of collecterCodesProduitSrv(p)) {
          existants.add(c);
          if (/^20\d{11}$/.test(c)) {
            const n = Number.parseInt(c.slice(2, 12), 10);
            if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
          }
        }
      }
      let seq = maxSeq + 1;
      let base12 = `20${String(seq).padStart(10, '0')}`;
      let code = `${base12}${calculerCleEan13Srv(base12)}`;
      while (existants.has(code)) {
        seq += 1;
        base12 = `20${String(seq).padStart(10, '0')}`;
        code = `${base12}${calculerCleEan13Srv(base12)}`;
      }
      comp.barcodeSequence = seq;
      return { code, sequence: seq };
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
      const resultat = await executerAvecVerrouCodeBarre(ctx.compId, async () => {
        const ws = await chargerEspaceServeur();
        const comp = ws.companies?.[ctx.compId];
        if (!comp) return { status: 404, body: { ok: false, detail: 'Entreprise introuvable.' } };
        let prod: any = null;
        if (produitId) {
          prod = (comp.products || []).find((p: any) => String(p.id) === produitId);
          if (!prod) return { status: 404, body: { ok: false, detail: 'Produit introuvable dans votre entreprise.' } };
        }
        const { code, sequence } = allouerProchainEan13InterneSrv(comp);
        if (prod) {
          const dejaPrincipal = Array.isArray(prod.barcodes) && prod.barcodes.some((b: any) => b.principal);
          const principal = body.principal !== undefined ? Boolean(body.principal) : !dejaPrincipal;
          const liste = Array.isArray(prod.barcodes) ? [...prod.barcodes] : [];
          if (principal) liste.forEach((b: any) => { b.principal = false; });
          liste.unshift({ id: `cb_${Date.now().toString(36)}_${sequence}`, code, type: 'EAN13', source: 'GENERE', principal, createdAt: new Date().toISOString() });
          prod.barcodes = liste;
          if (principal || !prod.barcode) {
            prod.barcode = code;
            prod.barcodeType = 'EAN13';
            prod.barcodeSource = 'GENERE';
          }
        }
        await sauvegarderEspaceServeur(ws);
        return { status: 201, body: { ok: true, code, type: 'EAN13', source: 'GENERE', sequence, ...(prod ? { produit_id: prod.id } : {}) } };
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
      const prod = trouverProduitParCbSrv(ctx.comp, codeBrut);
      if (!prod) {
        res.status(404).json({ ok: false, detail: `Aucun produit trouvé pour le code-barres « ${codeBrut} ».` });
        return;
      }
      res.json({ ok: true, ...prod });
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
      const methodesValides = new Set(['especes', 'carte', 'mobile_money', 'virement', 'cheque']);
      const methode = String(body.paymentMethod || 'especes').trim().toLowerCase();
      if (!methodesValides.has(methode)) {
        res.status(400).json({ ok: false, detail: 'Mode de paiement non supporté.' });
        return;
      }
      const canalLabel = String(body.paymentChannelLabel || '').trim().slice(0, 60);
      const cartDiscountPercent = Number(body.cartDiscountPercent || 0);
      if (!Number.isFinite(cartDiscountPercent) || cartDiscountPercent < 0 || cartDiscountPercent > 100) {
        res.status(400).json({ ok: false, detail: 'Remise globale invalide (0 à 100 %).' });
        return;
      }
      const dateStrRaw = String(body.date || body.occurredAt || '').trim().slice(0, 10);
      const dateVente = /^\d{4}-\d{2}-\d{2}$/.test(dateStrRaw)
        ? dateStrRaw
        : new Date().toISOString().slice(0, 10);
      const devise = String(comp.settings?.primaryCurrency || 'USD').toUpperCase();
      const tag = `[POS:${posTxId}]`;

      // Idempotence pour la synchro hors-ligne
      const dejaSync = (comp.salesDocuments || []).find(
        (d: any) => d?.customFields?.posTxId === posTxId || String(d?.notes || '').includes(tag)
      );
      if (dejaSync) {
        res.status(200).json({
          ok: true,
          alreadySynced: true,
          posTxId,
          documentId: dejaSync.id,
          receiptNumber: dejaSync.number,
          date: dejaSync.date,
          subtotalCents: dejaSync.subtotalCents,
          discountTotalCents: dejaSync.discountTotalCents,
          taxTotalCents: dejaSync.taxTotalCents,
          totalCents: dejaSync.totalCents,
          paidCents: dejaSync.paidCents,
          currency: dejaSync.currency || devise,
        });
        return;
      }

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
          currency: devise,
          defaultTaxId: '',
          category: 'particulier',
          isActive: true,
          createdAt: new Date().toISOString(),
        };
        comp.customers.push(client);
      }

      comp.products = Array.isArray(comp.products) ? comp.products : [];
      const taxesParId = new Map<string, any>();
      for (const tx of comp.taxRates || []) {
        if (tx?.id) taxesParId.set(String(tx.id), tx);
      }

      const lignesCalculees: any[] = [];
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
        const unitPriceCents = prod
          ? Math.max(0, Math.round(Number(prod.salePriceCents || 0)))
          : Math.max(0, Math.round(Number(lb.unitPriceCents || 0)));
        const unitCostCents = prod ? Math.max(0, Math.round(Number(prod.purchaseCostCents || 0))) : 0;
        const description = String(lb.description || prod?.name || 'Article').trim().slice(0, 255);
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
          description,
          quantity: qty,
          unitPriceCents,
          unitCostCents,
          discountPercent: discPct,
          taxRateId,
          ratePercent,
          trackInv: Boolean(prod && prod.trackInventory && prod.type !== 'service'),
          netAvantPanier,
        });
      }

      const netAvantRemisePanier = Math.max(0, subtotalCents - discountLignesCents);
      const remisePanierCents = Math.round((netAvantRemisePanier * cartDiscountPercent) / 100);
      const discountTotalCents = discountLignesCents + remisePanierCents;
      let taxTotalCents = 0;

      const lignesDoc = lignesCalculees.map((lc) => {
        const partRem =
          netAvantRemisePanier > 0 && remisePanierCents > 0
            ? Math.round((lc.netAvantPanier * remisePanierCents) / netAvantRemisePanier)
            : 0;
        const baseHt = Math.max(0, lc.netAvantPanier - partRem);
        const taxCents = Math.round((baseHt * lc.ratePercent) / 100);
        taxTotalCents += taxCents;
        return {
          id: lc.id,
          productId: lc.productId || undefined,
          description: lc.description,
          quantity: lc.quantity,
          unitPriceCents: lc.unitPriceCents,
          discountPercent: lc.discountPercent,
          taxRateId: lc.taxRateId,
          subtotalCents: baseHt,
          taxCents,
          totalCents: baseHt + taxCents,
        };
      });

      const netHtCents = Math.max(0, subtotalCents - discountTotalCents);
      const totalCents = netHtCents + taxTotalCents;
      const amountTenderedCents =
        body.amountTenderedCents !== undefined && body.amountTenderedCents !== null
          ? Math.round(Number(body.amountTenderedCents))
          : totalCents;
      if (methode === 'especes' && (!Number.isFinite(amountTenderedCents) || amountTenderedCents < totalCents)) {
        res.status(400).json({ ok: false, detail: 'Le montant remis en espèces est inférieur au total du ticket.' });
        return;
      }
      const changeDueCents = methode === 'especes' ? Math.max(0, amountTenderedCents - totalCents) : 0;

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

      // Compte caisse / banque
      const reqBankId = String(body.bankAccountId || '').trim();
      const bankAccounts = Array.isArray(comp.bankAccounts) ? comp.bankAccounts : [];
      const typePref = methode === 'especes' ? 'caisse' : methode === 'mobile_money' ? 'mobile_money' : 'courant';
      const bankAccount =
        (reqBankId && bankAccounts.find((b: any) => String(b.id) === reqBankId)) ||
        bankAccounts.find((b: any) => b.type === typePref) ||
        bankAccounts[0] ||
        null;
      const bankAccountId = String(bankAccount?.id || 'cash_default');

      // Sorties de stock
      comp.inventoryMovements = Array.isArray(comp.inventoryMovements) ? comp.inventoryMovements : [];
      let stockMovementsCount = 0;
      for (const lc of lignesCalculees) {
        if (!lc.trackInv || !lc.prod) continue;
        const coutLigne = Math.round(lc.quantity * lc.unitCostCents);
        coutStockTotalCents += coutLigne;
        lc.prod.stockQty = Number(((Number(lc.prod.stockQty) || 0) - lc.quantity).toFixed(3));
        comp.inventoryMovements.unshift({
          id: seed.identifiantSuivantMoteur('mvt'),
          date: dateVente,
          productId: lc.productId,
          type: 'sortie',
          qty: lc.quantity,
          unitCostCents: lc.unitCostCents,
          totalCostCents: coutLigne,
          reference: receiptNumber,
          reason: `Vente comptoir POS (${client.name})`,
        });
        stockMovementsCount += 1;
      }

      // Écriture comptable équilibrée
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
        const accTreso =
          (bankAccount?.glAccountId && accounts.find((a: any) => String(a.id) === String(bankAccount.glAccountId))) ||
          trouverCompte(
            methode === 'especes'
              ? ['1010', '5700', '5300', '1000', '1100', '5120']
              : ['1100', '1020', '5120', '5200', '1010'],
            'Actif',
            methode === 'especes' ? 'caisse' : 'banque'
          );
        const accVentes = trouverCompte(['4100', '7010', '7000', '4000'], 'Produit', 'vente');
        const accTaxes = trouverCompte(['2410', '4457', '4430', '2200'], 'Passif', 'tax');
        if (accTreso && accVentes) {
          const jeLines: any[] = [
            {
              id: seed.identifiantSuivantMoteur('jel'),
              accountId: String(accTreso.id),
              accountCode: String(accTreso.code || ''),
              accountName: String(accTreso.name || 'Caisse / Banque'),
              description: `Encaissement POS ${receiptNumber} (${canalLabel || methode})`,
              debitCents: totalCents,
              creditCents: 0,
              currency: devise,
              contactId: client.id,
              contactName: client.name,
            },
            {
              id: seed.identifiantSuivantMoteur('jel'),
              accountId: String(accVentes.id),
              accountCode: String(accVentes.code || ''),
              accountName: String(accVentes.name || 'Ventes'),
              description: `Vente comptoir ${receiptNumber}`,
              debitCents: 0,
              creditCents: taxTotalCents > 0 && accTaxes ? netHtCents : totalCents,
              currency: devise,
              contactId: client.id,
              contactName: client.name,
            },
          ];
          if (taxTotalCents > 0 && accTaxes) {
            jeLines.push({
              id: seed.identifiantSuivantMoteur('jel'),
              accountId: String(accTaxes.id),
              accountCode: String(accTaxes.code || ''),
              accountName: String(accTaxes.name || 'Taxes collectées'),
              description: `Taxe collectée POS ${receiptNumber}`,
              debitCents: 0,
              creditCents: taxTotalCents,
              currency: devise,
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
                  currency: devise,
                },
                {
                  id: seed.identifiantSuivantMoteur('jel'),
                  accountId: String(accStk.id),
                  accountCode: String(accStk.code || ''),
                  accountName: String(accStk.name || 'Stocks'),
                  description: `Sortie de stock ${receiptNumber}`,
                  debitCents: 0,
                  creditCents: coutStockTotalCents,
                  currency: devise,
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

      comp.salesDocuments = Array.isArray(comp.salesDocuments) ? comp.salesDocuments : [];
      comp.salesDocuments.unshift({
        id: docId,
        type: 'recu_vente',
        number: receiptNumber,
        customerId: client.id,
        date: dateVente,
        dueDate: dateVente,
        currency: devise,
        exchangeRate: 1,
        lines: lignesDoc,
        subtotalCents,
        discountTotalCents,
        taxTotalCents,
        withholdingCents: 0,
        shippingCents: 0,
        depositAppliedCents: 0,
        totalCents,
        paidCents: totalCents,
        status: 'payée',
        notes: noteFinale,
        templateStyle: 'minimal',
        customFields: {
          isPos: 'true',
          posTxId,
          paymentMethod: methode,
          paymentChannelLabel: canalLabel,
          amountTenderedCents: String(amountTenderedCents),
          changeDueCents: String(changeDueCents),
          cashierName,
        },
        journalEntryId: entryId,
        createdAt: nowIso,
      });

      if (totalCents > 0) {
        comp.customerPayments = Array.isArray(comp.customerPayments) ? comp.customerPayments : [];
        comp.customerPayments.unshift({
          id: seed.identifiantSuivantMoteur('cpay'),
          number: `ENC-${receiptNumber}`,
          customerId: client.id,
          date: dateVente,
          bankAccountId,
          method: methode,
          currency: devise,
          exchangeRate: 1,
          amountCents: totalCents,
          allocations: [{ documentId: docId, documentNumber: receiptNumber, amountCents: totalCents }],
          reference: receiptNumber,
          notes: `Encaissement POS (${canalLabel || methode})`,
          journalEntryId: entryId,
          createdAt: nowIso,
        });

        comp.bankTransactions = Array.isArray(comp.bankTransactions) ? comp.bankTransactions : [];
        comp.bankTransactions.unshift({
          id: seed.identifiantSuivantMoteur('btx'),
          bankAccountId,
          date: dateVente,
          description: `Vente POS ${receiptNumber} — ${client.name}`,
          payeeName: client.name,
          amountCents: totalCents,
          currency: devise,
          status: 'catégorisée',
          matchedDocId: docId,
          matchedDocType: 'recu_vente',
          journalEntryId: entryId,
          reference: receiptNumber,
        });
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
        afterSummary: `Ticket ${receiptNumber} encaissé (${(totalCents / 100).toFixed(2)} ${devise}, ${canalLabel || methode})`,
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
        paymentMethod: methode,
        paymentChannelLabel: canalLabel,
        subtotalCents,
        discountTotalCents,
        taxTotalCents,
        totalCents,
        paidCents: totalCents,
        amountTenderedCents,
        changeDueCents,
        currency: devise,
        stockMovementsCount,
        journalEntryNumber: totalCents > 0 ? entryNumber : null,
      });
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
      const modalityDemandee = planCible.isFree
        ? 'gratuit'
        : p.modality === 'essai' && subActuel?.status !== 'essai' && subActuel?.status !== 'expire' && !subActuel?.trialStartAt
          ? 'essai'
          : 'achat';

      if (p.modality === 'essai' && modalityDemandee !== 'essai') {
        res.status(400).json({
          ok: false,
          error: "Cette entreprise a déjà utilisé sa période d'essai gratuit.",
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

      // Changement vers forfait gratuit : effectif immédiatement, conservation intégrale des données
      if (planCible.isFree) {
        const prevPlan = subActuel?.planCode;
        const prevStatus = subActuel?.status;
        const prevCycle = subActuel?.billingCycle;
        comp.subscription = {
          ...(subActuel || { id: `sub_${comp.settings.id}`, companyId: comp.settings.id, startedAt: nowIso }),
          planCode: planCible.code,
          planNameSnapshot: planCible.name,
          status: 'gratuit',
          modality: 'gratuit',
          billingCycle: 'aucun',
          unitPriceCentsSnapshot: 0,
          currencySnapshot: planCible.currency,
          trialDaysSnapshot: 0,
          currentPeriodStart: nowIso,
          currentPeriodEnd: null,
          nextBillingAt: null,
          autoRenew: false,
          cancelAtPeriodEnd: false,
          cancelledAt: null,
          pendingUpgradePlanCode: undefined,
          pendingUpgradeCycle: undefined,
          updatedAt: nowIso,
        };
        comp.users = (comp.users || []).map((u: any) =>
          u.role === 'Propriétaire' ? { ...u, planTier: 'gratuit_limite' } : u
        );
        comp.subscriptionHistory = [
          {
            id: `subh_${Date.now().toString(36)}`,
            companyId: comp.settings.id,
            subscriptionId: comp.subscription.id,
            action: 'changement_forfait',
            previousPlanCode: prevPlan,
            newPlanCode: planCible.code,
            previousStatus: prevStatus,
            newStatus: 'gratuit',
            previousCycle: prevCycle,
            newCycle: 'aucun',
            amountCents: 0,
            currency: planCible.currency,
            actorUserId: member.id,
            actorName: member.name,
            reason: 'Passage au forfait Gratuit limité (données comptables conservées)',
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
          afterSummary: 'Passage au forfait Gratuit limité',
        });
        sauvegarderEspaceServeur(ws);
        const body = { ok: true, requiresPayment: false, subscription: comp.subscription, workspace: assainirEspacePourReponse(ws, session) };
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
      if (!session.isSuperuser) {
        res.status(403).json({ ok: false, error: 'Action réservée au superadministrateur de la plateforme.' });
        return;
      }
      const p = req.body || {};
      const ref = String(p.transactionReference || p.paymentId || '').trim();
      const outcome = String(p.outcome || '').trim().toUpperCase();
      if (!ref || !['REUSSI', 'ECHOUE', 'REMBOURSE'].includes(outcome)) {
        res.status(400).json({ ok: false, error: 'Paramètres invalides.' });
        return;
      }
      const ws = await chargerEspaceServeur();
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
      const trans = appliquerTransitionPaiementServeur({
        ws,
        seed,
        comp: compTrouvee,
        payment: paymentTrouve,
        newStatus: outcome as 'REUSSI' | 'ECHOUE' | 'REMBOURSE',
        providerTransactionId: String(p.providerTransactionId || paymentTrouve.proofReference || '').slice(0, 120),
        reason:
          outcome === 'ECHOUE'
            ? String(p.reason || 'Preuve refusée par administrateur').slice(0, 300)
            : outcome === 'REMBOURSE'
              ? String(p.reason || 'Annulé — remboursé par administrateur').slice(0, 300)
              : undefined,
        actorName: `${session.userName || 'Superadmin'} (Admin plateforme)`,
        nowIso,
        cancelSubscription: cancelSub,
      });
      if (trans.error) {
        res.status(400).json({ ok: false, error: trans.error });
        return;
      }
      if (!trans.alreadyFinalized) {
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
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(viteInstance.middlewares);
  }

  app.listen(PORT, HOST, () => {
    console.log(
      `ClairLivre API + Frontend prêt sur http://${HOST}:${PORT}` +
        (DJANGO_API_TARGET ? ` (proxy API -> ${DJANGO_API_TARGET})` : ' (API Express locale active)')
    );
  });
}

demarrerServeur().catch((err) => {
  console.error('Erreur critique au démarrage du serveur ClairLivre :', err);
  process.exit(1);
});
