import crypto from 'node:crypto';
import type { Request, Response } from 'express';

const TAUX_USD_HTG = 133.5;

export const DROITS_PLATEFORME: Record<string, Set<string>> = {
  support: new Set(['overview', 'companies_read', 'tickets', 'announcements', 'gdpr_read', 'exceptional_access']),
  finance: new Set(['overview', 'companies_read', 'payments_validate', 'subscriptions_manage', 'plans_read', 'coupons']),
  technique: new Set(['overview', 'companies_read', 'health', 'feature_flags', 'sessions', 'audit_read', 'email_templates']),
};

export const MODELES_EMAIL_DEFAUT = [
  {
    id: 'tpl_bienvenue',
    key: 'bienvenue',
    name: 'Bienvenue sur ClairLivre',
    subject: 'Bienvenue sur {{platform_name}} — Dossier {{company_name}}',
    bodyText:
      "Bonjour {{owner_name}},\n\nVotre espace {{company_name}} est prêt sur {{platform_name}}.\nForfait initial : {{plan_name}}.\n\nL'équipe {{platform_name}}",
    variablesHelp: '{{platform_name}}, {{company_name}}, {{owner_name}}, {{plan_name}}',
  },
  {
    id: 'tpl_rappel_essai',
    key: 'rappel_essai',
    name: "Relance fin d'essai gratuit",
    subject: 'Votre essai {{company_name}} expire bientôt — {{platform_name}}',
    bodyText:
      "Bonjour {{owner_name}},\n\nLa période d'essai de {{company_name}} ({{plan_name}}) arrive à échéance le {{due_date}}.\nActivez votre abonnement pour éviter toute interruption de service.\n\nL'équipe {{platform_name}}",
    variablesHelp: '{{platform_name}}, {{company_name}}, {{owner_name}}, {{plan_name}}, {{due_date}}',
  },
  {
    id: 'tpl_paiement_valide',
    key: 'paiement_valide',
    name: 'Confirmation de paiement validé',
    subject: 'Paiement validé ({{reference}}) — {{company_name}}',
    bodyText:
      'Bonjour {{owner_name}},\n\nVotre paiement {{reference}} de {{amount}} pour {{company_name}} ({{plan_name}} · {{cycle}}) a été validé.\nNouvelle échéance : {{due_date}}.\n\nMerci pour votre confiance,\n{{platform_name}}',
    variablesHelp: '{{platform_name}}, {{company_name}}, {{owner_name}}, {{reference}}, {{amount}}, {{plan_name}}, {{cycle}}, {{due_date}}',
  },
  {
    id: 'tpl_paiement_refuse',
    key: 'paiement_refuse',
    name: 'Notification de paiement refusé',
    subject: 'Paiement refusé ({{reference}}) — {{company_name}}',
    bodyText:
      "Bonjour {{owner_name}},\n\nVotre justificatif de paiement {{reference}} ({{amount}}) pour {{company_name}} n'a pas pu être validé.\nMotif : {{reason}}\n\nVous pouvez soumettre une nouvelle preuve depuis Paramètres -> Abonnement.\n{{platform_name}}",
    variablesHelp: '{{platform_name}}, {{company_name}}, {{owner_name}}, {{reference}}, {{amount}}, {{reason}}',
  },
  {
    id: 'tpl_paiement_rembourse',
    key: 'paiement_rembourse',
    name: 'Confirmation de remboursement',
    subject: 'Remboursement effectué ({{reference}}) — {{company_name}}',
    bodyText:
      "Bonjour {{owner_name}},\n\nLe paiement {{reference}} ({{amount}}) pour {{company_name}} a été remboursé.\nMotif : {{reason}}\n\nStatut de l'abonnement : {{status}}.\n{{platform_name}}",
    variablesHelp: '{{platform_name}}, {{company_name}}, {{owner_name}}, {{reference}}, {{amount}}, {{reason}}, {{status}}',
  },
  {
    id: 'tpl_invitation',
    key: 'invitation',
    name: 'Invitation propriétaire / membre',
    subject: 'Invitation à rejoindre {{company_name}} sur {{platform_name}}',
    bodyText:
      "Bonjour {{recipient_name}},\n\nVous avez été invité(e) en tant que {{role}} sur le dossier {{company_name}}.\nCode d'invitation : {{invite_code}}\n\nL'équipe {{platform_name}}",
    variablesHelp: '{{platform_name}}, {{company_name}}, {{recipient_name}}, {{role}}, {{invite_code}}',
  },
];

export function assurerStructuresPlateforme(ws: any) {
  if (!Array.isArray(ws.platformAuditLogs)) ws.platformAuditLogs = [];
  if (!Array.isArray(ws.platformCoupons)) ws.platformCoupons = [];
  if (!Array.isArray(ws.platformFeatureFlags)) {
    ws.platformFeatureFlags = [
      {
        id: 'ff_pos_offline',
        key: 'pos_hors_ligne',
        name: 'Caisse POS hors ligne (PWA)',
        description: "Autorise l'encaissement hors connexion avec file de synchronisation.",
        enabledGlobally: true,
        planCodes: ['pro'],
        companyIds: [],
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'ff_ai_ocr',
        key: 'ocr_justificatifs',
        name: 'Extraction intelligente de justificatifs',
        description: "Lecture assistée des reçus et factures d'achat.",
        enabledGlobally: false,
        planCodes: ['pro'],
        companyIds: [],
        updatedAt: new Date().toISOString(),
      },
    ];
  }
  if (!Array.isArray(ws.platformTickets)) ws.platformTickets = [];
  if (!Array.isArray(ws.platformAnnouncements)) ws.platformAnnouncements = [];
  if (!Array.isArray(ws.platformGdprRequests)) ws.platformGdprRequests = [];
  if (!Array.isArray(ws.platformEmailTemplates) || ws.platformEmailTemplates.length === 0) {
    ws.platformEmailTemplates = MODELES_EMAIL_DEFAUT.map((t) => ({ ...t, updatedAt: new Date().toISOString() }));
  }
  if (!Array.isArray(ws.platformExceptionalAccesses)) ws.platformExceptionalAccesses = [];
  if (!Array.isArray(ws.platformFailedLogins)) ws.platformFailedLogins = [];
}

export function trouverRolePlateformeSession(ws: any, session: any): string {
  if (!session) return '';
  if (session.isSuperuser) return 'superutilisateur';
  const su = (ws.platformSuperusers || []).find((u: any) => u.id === session.userId);
  const r = String(su?.platformRole || '').trim().toLowerCase();
  if (r && DROITS_PLATEFORME[r]) return r;
  for (const comp of Object.values(ws.companies || {}) as any[]) {
    const u = (comp.users || []).find((m: any) => m.id === session.userId && m.isActive);
    const ur = String(u?.platformRole || '').trim().toLowerCase();
    if (ur && DROITS_PLATEFORME[ur]) return ur;
  }
  return '';
}

export function aDroitPlateforme(ws: any, session: any, section: string): boolean {
  if (!session) return false;
  if (session.isSuperuser) return true;
  const role = trouverRolePlateformeSession(ws, session);
  if (!role) return false;
  return Boolean(DROITS_PLATEFORME[role]?.has(section));
}

export function enregistrerAuditPlateformeExpress(
  ws: any,
  req: Request,
  session: any,
  params: {
    action: string;
    targetType: string;
    targetId?: string;
    targetLabel?: string;
    companyId?: string;
    companyName?: string;
    reason?: string;
    metadata?: Record<string, any>;
  }
) {
  assurerStructuresPlateforme(ws);
  const role = trouverRolePlateformeSession(ws, session) || 'Superutilisateur plateforme';
  const ip =
    String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    String(req.socket?.remoteAddress || '') ||
    '';
  ws.platformAuditLogs.unshift({
    id: `audp_${crypto.randomBytes(6).toString('hex')}`,
    actorUserId: session.userId,
    actorEmail: session.userEmail || '',
    actorName: session.userName || session.userEmail || 'Admin plateforme',
    actorRole: role,
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId || '',
    targetLabel: params.targetLabel || '',
    companyId: params.companyId || '',
    companyName: params.companyName || '',
    reason: String(params.reason || '').trim(),
    ipAddress: ip,
    metadata: params.metadata || {},
    createdAt: new Date().toISOString(),
  });
  if (ws.platformAuditLogs.length > 500) {
    ws.platformAuditLogs = ws.platformAuditLogs.slice(0, 500);
  }
}

export function construireResumeEntreprisePlateformeEnrichi(comp: any, seed: any, plans: any[]) {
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

  const anomalies: { code: string; severity: 'error' | 'warning'; label: string; detail: string }[] = [];
  if (usersActifs.length === 0) {
    anomalies.push({
      code: 'zero_members',
      severity: 'error',
      label: '0 membre actif',
      detail: 'Entreprise orpheline sans aucun utilisateur actif.',
    });
  }
  if (!owner) {
    anomalies.push({
      code: 'missing_owner',
      severity: 'error',
      label: 'Aucun propriétaire actif',
      detail: "Aucun membre actif n'a le rôle Propriétaire sur ce dossier.",
    });
  }

  const paiementsReussis = paiements.filter((p: any) => p.status === 'REUSSI');
  const paiementsRembourses = paiements.filter((p: any) => p.status === 'REMBOURSE');
  const estGratuit = String(sub?.planCode || '').toLowerCase() === 'gratuit_limite';

  if (sub?.status === 'actif' && !estGratuit) {
    if (paiementsReussis.length === 0) {
      const dernierActif = (comp.subscriptionHistory || []).find((h: any) => h.newStatus === 'actif');
      const motifAdmin = String(dernierActif?.reason || '').toLowerCase();
      if (!motifAdmin.includes('commercial') && !motifAdmin.includes('hors plateforme')) {
        anomalies.push({
          code: 'active_without_payment',
          severity: 'warning',
          label: 'Abonnement actif sans paiement valide',
          detail: 'Statut Actif sans transaction REUSSI ni justificatif hors plateforme.',
        });
      }
    }
    if (paiementsRembourses.length > 0 && paiementsReussis.length === 0) {
      anomalies.push({
        code: 'refunded_payment_still_active',
        severity: 'error',
        label: 'Paiement remboursé avec abonnement actif',
        detail: "Un paiement remboursé laisse l'abonnement Actif sans autre paiement valide.",
      });
    }
  }

  const compteurJourMontant = new Map<string, number>();
  for (const p of paiements) {
    const jour = String(p.createdAt || '').slice(0, 10);
    const k = `${jour}|${Number(p.amountCents || 0)}|${p.currency || 'USD'}`;
    compteurJourMontant.set(k, (compteurJourMontant.get(k) || 0) + 1);
  }
  const hasDuplicates = Array.from(compteurJourMontant.values()).some((v) => v > 1);
  if (hasDuplicates) {
    anomalies.push({
      code: 'duplicate_payment_attempts',
      severity: 'warning',
      label: 'Tentatives multiples détectées',
      detail: 'Plusieurs paiements identiques initiés le même jour.',
    });
  }

  const paymentsEnriched = paiements.slice(0, 50).map((p: any) => {
    const jour = String(p.createdAt || '').slice(0, 10);
    const k = `${jour}|${Number(p.amountCents || 0)}|${p.currency || 'USD'}`;
    return {
      ...p,
      companyName: comp.settings?.name || '',
      duplicateAttemptSameDay: (compteurJourMontant.get(k) || 0) > 1,
    };
  });

  // Compteurs uniquement (strict respect de l'isolation comptable)
  const settings = comp.settings || {};
  const profilRempli = Boolean(settings.name && (settings.city || settings.address || settings.phone || settings.nif));
  const nbClients = Array.isArray(comp.customers) ? comp.customers.length : 0;
  const nbFacturesTotal = Array.isArray(comp.salesDocuments) ? comp.salesDocuments.length : 0;
  const moisCourant = new Date().toISOString().slice(0, 7);
  const nbFacturesMois = Array.isArray(comp.salesDocuments)
    ? comp.salesDocuments.filter((d: any) => String(d?.date || '').startsWith(moisCourant)).length
    : 0;
  const firstCustomerCreated = nbClients > 0 || Boolean(settings.onboardingSteps?.firstCustomer);
  const firstInvoiceIssued = nbFacturesTotal > 0 || Boolean(settings.onboardingSteps?.firstInvoice);

  const planObj = plans.find((p: any) => p.code === sub?.planCode);
  const limites = planObj?.limits || {};
  const attachmentsBytes = Array.isArray(comp.attachments)
    ? comp.attachments.reduce((acc: number, a: any) => acc + Number(a?.sizeBytes || 0), 0)
    : 0;
  const approxCompBytes = Buffer.byteLength(JSON.stringify(comp), 'utf8');
  const maxStorageMb = Number(limites.maxStorageMb || (sub?.planCode === 'pro' ? 500 : 50));

  const lastActivityAt = comp.lastActivityAt || owner?.lastLoginAt || comp.createdAt || settings.createdAt || null;

  return {
    id: settings.id,
    name: settings.name,
    logoDataUrl: settings.logoDataUrl || '',
    sector: settings.sector,
    countryCode: settings.countryCode || '',
    country: settings.country || '',
    city: settings.city || '',
    primaryCurrency: settings.primaryCurrency || 'USD',
    countryPackCode: settings.countryPackCode || 'INTL_IFRS',
    timezone: settings.timezone || 'UTC',
    language: settings.language || 'fr',
    nif: settings.nif || '',
    createdAt: comp.createdAt || settings.createdAt || sub?.startedAt || null,
    lastActivityAt,
    isSuspended: Boolean(comp.isSuspended || sub?.status === 'suspendu'),
    suspendedAt: comp.suspendedAt || null,
    suspensionReason: comp.suspensionReason || '',
    isDeleted: Boolean(comp.isDeleted),
    deletedAt: comp.deletedAt || null,
    deletionScheduledPurgeAt: comp.deletionScheduledPurgeAt || null,
    deletionReason: comp.deletionReason || '',
    membersCount: usersActifs.length,
    ownerId: owner ? owner.id : null,
    ownerName: owner ? owner.name || owner.email : null,
    ownerEmail: owner ? owner.email : null,
    ownerLastLogin: owner ? owner.lastLoginAt || null : null,
    pendingPaymentsCount,
    payments: paymentsEnriched,
    history: Array.isArray(comp.subscriptionHistory) ? comp.subscriptionHistory.slice(0, 50) : [],
    onboardingCounters: {
      profileCompleted: profilRempli,
      firstCustomerCreated,
      firstInvoiceIssued,
      completedCount: Number(profilRempli) + Number(firstCustomerCreated) + Number(firstInvoiceIssued),
      totalSteps: 3,
    },
    usageMetrics: {
      usersCount: usersActifs.length,
      maxUsers: typeof limites.maxUsers === 'number' ? limites.maxUsers : null,
      invoicesCount: nbFacturesMois,
      maxInvoices: typeof limites.maxInvoicesPerMonth === 'number' ? limites.maxInvoicesPerMonth : null,
      storageBytes: attachmentsBytes > 0 ? attachmentsBytes : approxCompBytes,
      maxStorageBytes: maxStorageMb * 1024 * 1024,
    },
    anomalies,
    hasAnomaly: anomalies.length > 0,
    subscription: sub || null,
  };
}

export function calculerKpisEtAnalytiqueExpress(companies: any[], users: any[], period = 'week') {
  const now = Date.now();
  const ilYa30J = now - 30 * 86400_000;
  let trialsCount = 0;
  let activePaidCount = 0;
  let pendingPaymentsCount = 0;
  let freeCount = 0;
  let suspendedCount = 0;
  let expiredCount = 0;
  let anomaliesCount = 0;
  let mrrUsdCents = 0;
  let mrrHtgCents = 0;

  const expiringTrials7d: any[] = [];
  const expiringSubscriptions14d: any[] = [];
  const unpaidOverdueInvoices: any[] = [];
  const planMap = new Map<string, number>();
  const statusMap = new Map<string, number>();

  for (const c of companies) {
    if (c.isDeleted) continue;
    const sub = c.subscription || {};
    const st = sub.status || 'inconnu';
    const planCode = sub.planCode || 'gratuit_limite';
    statusMap.set(st, (statusMap.get(st) || 0) + 1);
    planMap.set(planCode, (planMap.get(planCode) || 0) + 1);
    if (c.hasAnomaly) anomaliesCount += 1;

    const nbEnAttente = Number(c.pendingPaymentsCount || 0);
    if (nbEnAttente > 0) pendingPaymentsCount += nbEnAttente;
    else if (st === 'en_attente_paiement') pendingPaymentsCount += 1;

    if (st === 'essai') {
      trialsCount += 1;
      if (sub.trialEndAt) {
        const ts = Date.parse(sub.trialEndAt);
        if (Number.isFinite(ts)) {
          const daysRemaining = Math.max(0, Math.ceil((ts - now) / 86400_000));
          if (daysRemaining <= 7) {
            expiringTrials7d.push({
              companyId: c.id,
              companyName: c.name,
              ownerEmail: c.ownerEmail,
              ownerName: c.ownerName,
              trialEndAt: sub.trialEndAt,
              daysRemaining,
              planName: sub.planNameSnapshot || planCode,
            });
          }
        }
      }
    } else if (st === 'actif') {
      activePaidCount += 1;
      const prix = Number(sub.unitPriceCentsSnapshot || 0);
      const mensuelEquiv = sub.billingCycle === 'annuel' ? Math.round(prix / 12) : prix;
      if (String(sub.currencySnapshot || 'USD').toUpperCase() === 'HTG') {
        mrrHtgCents += mensuelEquiv;
      } else {
        mrrUsdCents += mensuelEquiv;
      }
      if (sub.currentPeriodEnd) {
        const ts = Date.parse(sub.currentPeriodEnd);
        if (Number.isFinite(ts)) {
          const daysRemaining = Math.floor((ts - now) / 86400_000);
          if (daysRemaining >= 0 && daysRemaining <= 14) {
            expiringSubscriptions14d.push({
              companyId: c.id,
              companyName: c.name,
              ownerEmail: c.ownerEmail,
              currentPeriodEnd: sub.currentPeriodEnd,
              daysRemaining,
              planName: sub.planNameSnapshot || planCode,
            });
          }
        }
      }
    } else if (st === 'gratuit') {
      freeCount += 1;
    } else if (st === 'suspendu' || c.isSuspended) {
      suspendedCount += 1;
    } else if (st === 'expire' || st === 'annule') {
      expiredCount += 1;
    }

    for (const p of c.payments || []) {
      if (p.status === 'EN_ATTENTE' || p.status === 'EN_VERIFICATION' || p.status === 'ECHOUE') {
        const ts = p.createdAt ? Date.parse(p.createdAt) : now;
        const daysOverdue = Math.max(0, Math.floor((now - (Number.isFinite(ts) ? ts : now)) / 86400_000));
        if (p.status !== 'ECHOUE' || daysOverdue >= 1) {
          unpaidOverdueInvoices.push({
            paymentId: p.id,
            transactionReference: p.transactionReference,
            companyId: c.id,
            companyName: c.name,
            ownerEmail: c.ownerEmail,
            amountCents: p.amountCents || 0,
            currency: p.currency || 'USD',
            status: p.status,
            daysOverdue,
            createdAt: p.createdAt,
          });
        }
      }
    }
  }

  const consolidatedMrrUsd = mrrUsdCents + Math.round(mrrHtgCents / TAUX_USD_HTG);
  const consolidatedMrrHtg = mrrHtgCents + Math.round(mrrUsdCents * TAUX_USD_HTG);

  const nowDate = new Date();
  const debutMoisCourant = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime();
  const debutMoisPrec = new Date(nowDate.getFullYear(), nowDate.getMonth() - 1, 1).getTime();
  let revCourant = 0;
  let revPrec = 0;
  let resiliesMois = 0;

  for (const c of companies) {
    for (const p of c.payments || []) {
      if (p.status !== 'REUSSI') continue;
      const ts = Date.parse(p.paidAt || p.createdAt || '');
      if (!Number.isFinite(ts)) continue;
      let amt = Number(p.amountCents || 0);
      if (String(p.currency || 'USD').toUpperCase() === 'HTG') amt = Math.round(amt / TAUX_USD_HTG);
      if (ts >= debutMoisCourant) revCourant += amt;
      else if (ts >= debutMoisPrec && ts < debutMoisCourant) revPrec += amt;
    }
    for (const h of c.history || []) {
      const ts = Date.parse(h.createdAt || '');
      if (
        Number.isFinite(ts) &&
        ts >= debutMoisCourant &&
        h.previousStatus === 'actif' &&
        (h.newStatus === 'annule' || h.newStatus === 'expire')
      ) {
        resiliesMois += 1;
      }
    }
  }

  const mrrGrowthPercent =
    revPrec > 0 ? Number((((revCourant - revPrec) / revPrec) * 100).toFixed(1)) : revCourant > 0 ? 100 : 0;
  const totalEligible = trialsCount + activePaidCount + expiredCount;
  const trialConversionPercent =
    totalEligible > 0 ? Number(((activePaidCount / totalEligible) * 100).toFixed(1)) : 0;
  const monthlyChurnPercent =
    activePaidCount + resiliesMois > 0
      ? Number(((resiliesMois / (activePaidCount + resiliesMois)) * 100).toFixed(1))
      : 0;

  const activeUsers30d = users.filter((u) => {
    const ts = u.lastLogin ? Date.parse(u.lastLogin) : Number.NaN;
    return Number.isFinite(ts) && ts >= ilYa30J;
  }).length;

  const buckets = new Map<string, number>();
  if (period === 'day') {
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now - i * 86400_000).toISOString().slice(0, 10);
      buckets.set(d, 0);
    }
    for (const c of companies) {
      const k = String(c.createdAt || '').slice(0, 10);
      if (buckets.has(k)) buckets.set(k, (buckets.get(k) || 0) + 1);
    }
  } else if (period === 'month') {
    for (let i = 5; i >= 0; i--) {
      const d = new Date(nowDate.getFullYear(), nowDate.getMonth() - i, 1);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      buckets.set(k, 0);
    }
    for (const c of companies) {
      const k = String(c.createdAt || '').slice(0, 7);
      if (buckets.has(k)) buckets.set(k, (buckets.get(k) || 0) + 1);
    }
  } else {
    for (let i = 7; i >= 0; i--) {
      const d = new Date(now - i * 7 * 86400_000);
      const label = `S-${i === 0 ? 'act.' : i}`;
      const key = `${d.toISOString().slice(0, 10)}|${label}`;
      buckets.set(key, 0);
    }
    const keys = Array.from(buckets.keys());
    for (const c of companies) {
      const ts = c.createdAt ? Date.parse(c.createdAt) : Number.NaN;
      if (!Number.isFinite(ts)) continue;
      const diffWeeks = Math.floor((now - ts) / (7 * 86400_000));
      const idx = 7 - diffWeeks;
      if (idx >= 0 && idx < keys.length) {
        const k = keys[idx];
        buckets.set(k, (buckets.get(k) || 0) + 1);
      }
    }
  }

  const signupSeries = Array.from(buckets.entries()).map(([k, count]) => ({
    label: k.includes('|') ? k.split('|')[1] : k,
    count,
  }));

  return {
    kpis: {
      totalCompanies: companies.filter((c) => !c.isDeleted).length,
      activeUsers: users.filter((u) => u.isActive).length,
      activeUsers30d,
      totalUsers: users.length,
      trialsCount,
      activePaidCount,
      pendingPaymentsCount,
      freeCount,
      suspendedCount,
      expiredCount,
      anomaliesCount,
      mrrUsdCents: consolidatedMrrUsd,
      mrrHtgCents: consolidatedMrrHtg,
      mrrNativeUsdCents: mrrUsdCents,
      mrrNativeHtgCents: mrrHtgCents,
      arrUsdCents: consolidatedMrrUsd * 12,
      arrHtgCents: consolidatedMrrHtg * 12,
      mrrGrowthPercent,
      trialConversionPercent,
      monthlyChurnPercent,
    },
    analytics: {
      period,
      signupSeries,
      planDistribution: Array.from(planMap.entries()).map(([planCode, count]) => ({ planCode, count })),
      statusDistribution: Array.from(statusMap.entries()).map(([status, count]) => ({ status, count })),
      expiringTrials7d: expiringTrials7d.sort((a, b) => a.daysRemaining - b.daysRemaining),
      expiringSubscriptions14d: expiringSubscriptions14d.sort((a, b) => a.daysRemaining - b.daysRemaining),
      unpaidOverdueInvoices: unpaidOverdueInvoices.slice(0, 30),
    },
  };
}
