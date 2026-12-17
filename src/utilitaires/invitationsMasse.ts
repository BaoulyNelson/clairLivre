// ============================================================================
// UTILITAIRES — PARSING, VALIDATION ET SUIVI DES INVITATIONS MASSIVES
// ============================================================================

import type { CompteUtilisateur, InvitationUtilisateur, TypeRole } from '../types/comptabilite';

export const MODULES_PERMISSIONS_CUSTOM = [
  { id: 'ventes', label: 'Ventes & Facturation' },
  { id: 'depenses', label: 'Achats & Dépenses' },
  { id: 'banque', label: 'Banque & Rapprochement' },
  { id: 'comptabilite', label: 'Comptabilité & Clôtures' },
  { id: 'paie', label: 'Paie & Notes de frais' },
  { id: 'projets', label: 'Projets & Temps' },
  { id: 'rapports', label: 'Rapports financiers' },
  { id: 'caisse-pos', label: 'Caisse POS' },
] as const;

export interface DestinataireInvitationBrut {
  email: string;
  recipientName?: string;
  role?: TypeRole;
}

export type MotifRejetInvitation =
  | 'invalid_email'
  | 'duplicate_input'
  | 'already_member'
  | 'already_invited';

export interface RejetInvitationValidation {
  email: string;
  recipientName?: string;
  reasonCode: MotifRejetInvitation;
}

const REGEX_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function estEmailInvitationValide(email: string): boolean {
  return REGEX_EMAIL.test(email.trim().toLowerCase());
}

export function estInvitationExpiree(
  inv: Pick<InvitationUtilisateur, 'status' | 'expiresAt'>,
  nowMs = Date.now()
): boolean {
  if (inv.status !== 'en_attente') return false;
  const expMs = Date.parse(inv.expiresAt);
  return !Number.isNaN(expMs) && expMs < nowMs;
}

export function statutEffectifInvitation(
  inv: Pick<InvitationUtilisateur, 'status' | 'expiresAt'>,
  nowMs = Date.now()
): InvitationUtilisateur['status'] {
  if (estInvitationExpiree(inv, nowMs)) return 'expirée';
  return inv.status;
}

export function construireLienActivationInvitation(code: string, origin = ''): string {
  const base = origin ? origin.replace(/\/+$/, '') : '';
  return `${base}/?invitation=${encodeURIComponent(code)}#acces-espace`;
}

export function parserDestinatairesInvitations(texte: string): DestinataireInvitationBrut[] {
  if (!texte || !texte.trim()) return [];
  const tokens = texte
    .split(/[\n\r;,]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  return tokens.map((token) => {
    const matchAngle = /^(.+?)\s*<([^<>]+)>$/.exec(token);
    if (matchAngle) {
      return {
        recipientName: matchAngle[1].replace(/^["']|["']$/g, '').trim(),
        email: matchAngle[2].trim().toLowerCase(),
      };
    }
    return {
      email: token.toLowerCase(),
    };
  });
}

export function extraireDestinatairesDepuisTableur(
  rows: Record<string, unknown>[]
): DestinataireInvitationBrut[] {
  const out: DestinataireInvitationBrut[] = [];
  for (const row of rows) {
    const entries = Object.entries(row);
    const trouver = (cles: string[]) => {
      for (const [k, v] of entries) {
        const kn = k.trim().toLowerCase();
        if (cles.includes(kn) && v !== undefined && v !== null && String(v).trim() !== '') {
          return String(v).trim();
        }
      }
      return '';
    };
    const email = (
      trouver(['email', 'courriel', 'e-mail', 'mail', 'adresse email', 'adresse courriel']) ||
      String(Object.values(row).find((v) => typeof v === 'string' && v.includes('@')) || '')
    )
      .trim()
      .toLowerCase();
    const recipientName = trouver(['nom', 'name', 'nom complet', 'destinataire', 'recipient', 'fullname']);
    const roleRaw = trouver(['role', 'rôle']);
    if (!email && !recipientName) continue;
    out.push({
      email,
      ...(recipientName ? { recipientName } : {}),
      ...(roleRaw ? { role: roleRaw as TypeRole } : {}),
    });
  }
  return out;
}

export function validerDestinatairesInvitations(
  items: DestinataireInvitationBrut[],
  companyUsers: Pick<CompteUtilisateur, 'email' | 'isActive'>[],
  companyInvitations: Pick<InvitationUtilisateur, 'email' | 'status' | 'expiresAt'>[],
  nowMs = Date.now()
): {
  valides: DestinataireInvitationBrut[];
  rejetes: RejetInvitationValidation[];
} {
  const membresActifs = new Set(
    companyUsers
      .filter((u) => u.isActive)
      .map((u) => u.email.trim().toLowerCase())
  );
  const attentesActives = new Set(
    companyInvitations
      .filter((i) => i.status === 'en_attente' && !estInvitationExpiree(i, nowMs))
      .map((i) => i.email.trim().toLowerCase())
  );
  const vus = new Set<string>();
  const valides: DestinataireInvitationBrut[] = [];
  const rejetes: RejetInvitationValidation[] = [];

  for (const item of items) {
    const email = item.email.trim().toLowerCase();
    if (!estEmailInvitationValide(email)) {
      rejetes.push({
        email: email || '—',
        recipientName: item.recipientName,
        reasonCode: 'invalid_email',
      });
      continue;
    }
    if (vus.has(email)) {
      rejetes.push({
        email,
        recipientName: item.recipientName,
        reasonCode: 'duplicate_input',
      });
      continue;
    }
    vus.add(email);
    if (membresActifs.has(email)) {
      rejetes.push({
        email,
        recipientName: item.recipientName,
        reasonCode: 'already_member',
      });
      continue;
    }
    if (attentesActives.has(email)) {
      rejetes.push({
        email,
        recipientName: item.recipientName,
        reasonCode: 'already_invited',
      });
      continue;
    }
    valides.push({
      ...item,
      email,
    });
  }

  return { valides, rejetes };
}
