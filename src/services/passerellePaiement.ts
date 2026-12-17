// ============================================================================
// ARCHITECTURE EXTENSIBLE DE PASSERELLE DE PAIEMENT (SERVEUR) — CLAIRLIVRE
// Aucune passerelle externe n'est configurée par défaut : les paiements restent
// EN_ATTENTE jusqu'à confirmation vérifiée côté serveur (webhook signé HMAC ou
// adaptateur réel ajouté ultérieurement).
// ============================================================================

import crypto from 'node:crypto';
import type { CodeDevise, FrequenceFacturation } from '../types/comptabilite';

export interface RequeteInitiationPaiement {
  transactionReference: string;
  companyId: string;
  companyName: string;
  planCode: string;
  planName: string;
  billingCycle: FrequenceFacturation;
  amountCents: number;
  currency: CodeDevise;
  customerEmail: string;
}

export interface ResultatInitiationPaiement {
  gatewayName: string;
  gatewayConfigured: boolean;
  providerTransactionId?: string;
  checkoutUrl?: string;
  message: string;
}

export interface EvenementWebhookPaiement {
  provider: string;
  transactionReference: string;
  providerTransactionId?: string;
  status: 'REUSSI' | 'ECHOUE' | 'REMBOURSE';
  amountCents?: number;
  currency?: string;
  reason?: string;
}

export interface PasserellePaiementAdapter {
  readonly code: string;
  readonly estConfiguree: boolean;
  initierPaiement(req: RequeteInitiationPaiement): ResultatInitiationPaiement;
  verifierSignatureWebhook(rawBody: string, signatureHeader: string): boolean;
}

export class PasserelleNonConfigureeAdapter implements PasserellePaiementAdapter {
  readonly code = 'passerelle_non_configuree';
  readonly estConfiguree = false;

  initierPaiement(req: RequeteInitiationPaiement): ResultatInitiationPaiement {
    return {
      gatewayName: this.code,
      gatewayConfigured: false,
      message:
        `Demande de paiement ${req.transactionReference} enregistrée en attente. Aucune passerelle de paiement externe n'est encore configurée sur le serveur.`,
    };
  }

  verifierSignatureWebhook(): boolean {
    return false;
  }
}

export class PasserelleWebhookHmacAdapter implements PasserellePaiementAdapter {
  readonly code: string;
  readonly estConfiguree: boolean;
  private readonly secret: string;

  constructor(code = 'webhook_externe', secret = '') {
    this.code = code;
    this.secret = secret;
    this.estConfiguree = Boolean(secret && secret.trim().length >= 16);
  }

  initierPaiement(req: RequeteInitiationPaiement): ResultatInitiationPaiement {
    return {
      gatewayName: this.code,
      gatewayConfigured: this.estConfiguree,
      providerTransactionId: `ext_${req.transactionReference}`,
      message: this.estConfiguree
        ? `Session de paiement ${req.transactionReference} prête pour règlement externe.`
        : `Paiement ${req.transactionReference} en attente de configuration des clés passerelle.`,
    };
  }

  verifierSignatureWebhook(rawBody: string, signatureHeader: string): boolean {
    if (!this.estConfiguree || !signatureHeader) return false;
    const nettoyee = signatureHeader.trim().replace(/^sha256=/i, '');
    const attenduHex = crypto.createHmac('sha256', this.secret).update(rawBody, 'utf8').digest('hex');
    const bufRecu = Buffer.from(nettoyee, 'utf8');
    const bufAttendu = Buffer.from(attenduHex, 'utf8');
    if (bufRecu.length !== bufAttendu.length) return false;
    return crypto.timingSafeEqual(bufRecu, bufAttendu);
  }
}

export function obtenirPasserellePaiementServeur(): PasserellePaiementAdapter {
  const provider = (
    process.env.PAYMENT_GATEWAY?.trim() ||
    process.env.PAYMENT_GATEWAY_DEFAULT?.trim() ||
    ''
  ).toLowerCase();
  const secret = (process.env.PAYMENT_WEBHOOK_SECRET || '').trim();
  if (secret.length >= 16) {
    return new PasserelleWebhookHmacAdapter(provider || 'webhook_externe', secret);
  }
  return new PasserelleNonConfigureeAdapter();
}

export function genererSignatureWebhookHmac(rawBody: string, secret: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`;
}
