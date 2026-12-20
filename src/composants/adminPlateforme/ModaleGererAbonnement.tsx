// ============================================================================
// MODALE « GÉRER » ABONNEMENT, PAIEMENTS, PROPRIÉTAIRE & ACTIONS SENSIBLES
// ============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  Image as ImageIcon,
  KeyRound,
  Lock,
  MailPlus,
  RotateCcw,
  Send,
  ShieldAlert,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Modale,
  OngletsSegmentes,
} from '../interface/ComposantsCommuns';
import { formaterMontantAbonnement } from '../../services/serviceAbonnement';
import type {
  EntrepriseResumePlateforme,
  FrequenceFacturation,
  PaiementAbonnement,
  PlanAbonnement,
  StatutAbonnement,
  UtilisateurResumePlateforme,
} from '../../types/comptabilite';
import { formaterDateLongue } from '../../utilitaires/monnaie';

interface PropsModaleGerer {
  company: EntrepriseResumePlateforme | null;
  plans: PlanAbonnement[];
  users: UtilisateurResumePlateforme[];
  currentActorRole: string;
  onClose: () => void;
  onUpdateSubscription: (
    companyId: string,
    payload: {
      planCode: string;
      status: StatutAbonnement;
      billingCycle?: FrequenceFacturation;
      extendTrialDays?: number;
      reason: string;
      commercialJustification?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  onValidatePayment: (payload: {
    transactionReference: string;
    outcome: 'REUSSI' | 'ECHOUE' | 'REMBOURSE';
    reason?: string;
    cancelSubscription?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  onInviteOwner: (
    companyId: string,
    payload: { email: string; name?: string; reason: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  onTransferOwnership: (
    companyId: string,
    payload: { targetUserId: string; reason: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  onResetOwnerAccess: (
    companyId: string,
    payload: { reason: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  onToggleSuspend: (
    companyId: string,
    payload: { action: 'suspend' | 'reactivate'; reason: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  onSoftDelete: (
    companyId: string,
    payload: { action: 'soft_delete' | 'restore'; confirmCompanyName?: string; reason: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  onRemind: (companyId: string, payload?: { reason?: string }) => Promise<{ ok: boolean; error?: string }>;
}

export function ModaleGererAbonnement({
  company,
  plans,
  users,
  currentActorRole,
  onClose,
  onUpdateSubscription,
  onValidatePayment,
  onInviteOwner,
  onTransferOwnership,
  onResetOwnerAccess,
  onToggleSuspend,
  onSoftDelete,
  onRemind,
}: PropsModaleGerer) {
  const [onglet, setOnglet] = useState<'abonnement' | 'paiements' | 'historique'>('abonnement');
  const [planCode, setPlanCode] = useState('pro');
  const [cycle, setCycle] = useState<FrequenceFacturation>('mensuel');
  const [status, setStatus] = useState<StatutAbonnement>('essai');
  const [extendDays, setExtendDays] = useState('');
  const [reason, setReason] = useState('');
  const [commercialJustification, setCommercialJustification] = useState('');
  const [saving, setSaving] = useState(false);

  // Onglet Paiements
  const [filtreStatutPaiement, setFiltreStatutPaiement] = useState<string>('tous');
  const [voirTousPaiements, setVoirTousPaiements] = useState(false);
  const [preuveLightboxUrl, setPreuveLightboxUrl] = useState<string | null>(null);
  const [actionPaiementEnCours, setActionPaiementEnCours] = useState<string | null>(null);
  const [refusEnCoursId, setRefusEnCoursId] = useState<string | null>(null);
  const [refusMotif, setRefusMotif] = useState('');
  const [remboursementId, setRemboursementId] = useState<string | null>(null);
  const [remboursementMotif, setRemboursementMotif] = useState('');
  const [annulerAboAvecRemboursement, setAnnulerAboAvecRemboursement] = useState(true);

  // Propriétaire & Orpheline
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteMotif, setInviteMotif] = useState('');
  const [transferUserId, setTransferUserId] = useState('');
  const [transferMotif, setTransferMotif] = useState('');
  const [resetAccessMotif, setResetAccessMotif] = useState('');

  // Actions sensibles
  const [confirmSuspendOuvert, setConfirmSuspendOuvert] = useState(false);
  const [suspendMotif, setSuspendMotif] = useState('');
  const [confirmDeleteOuvert, setConfirmDeleteOuvert] = useState(false);
  const [deleteConfirmNom, setDeleteConfirmNom] = useState('');
  const [deleteMotif, setDeleteMotif] = useState('');

  useEffect(() => {
    if (!company) return;
    setOnglet('abonnement');
    setPlanCode(company.subscription?.planCode || 'pro');
    setCycle(
      company.subscription?.billingCycle && company.subscription.billingCycle !== 'aucun'
        ? company.subscription.billingCycle
        : 'mensuel'
    );
    setStatus(company.subscription?.status || 'essai');
    setExtendDays('');
    setReason('');
    setCommercialJustification('');
    setFiltreStatutPaiement('tous');
    setVoirTousPaiements(false);
    setPreuveLightboxUrl(null);
    setRefusEnCoursId(null);
    setRefusMotif('');
    setRemboursementId(null);
    setRemboursementMotif('');
    setAnnulerAboAvecRemboursement(true);
    setInviteEmail('');
    setInviteName('');
    setInviteMotif('');
    setTransferUserId('');
    setTransferMotif('');
    setResetAccessMotif('');
    setConfirmSuspendOuvert(false);
    setSuspendMotif('');
    setConfirmDeleteOuvert(false);
    setDeleteConfirmNom('');
    setDeleteMotif('');
  }, [company?.id]);

  const paiements = company?.payments || [];
  const historique = company?.history || [];

  const paiementsFiltres = useMemo(() => {
    if (filtreStatutPaiement === 'tous') return paiements;
    return paiements.filter((p) => p.status === filtreStatutPaiement);
  }, [paiements, filtreStatutPaiement]);

  const paiementsAffiches = voirTousPaiements
    ? paiementsFiltres
    : paiementsFiltres.slice(0, 5);

  if (!company) return null;

  const subActuel = company.subscription;
  const estEnEssai = subActuel?.status === 'essai';
  const aPaiementReussi = paiements.some((p) => p.status === 'REUSSI');
  const planSelectionnePayant = planCode !== 'gratuit_limite';
  const avertissementActifSansPaiement =
    status === 'actif' && planSelectionnePayant && !aPaiementReussi;

  const motifValide = reason.trim().length >= 3;
  const justifCommercialeManquante =
    avertissementActifSansPaiement && commercialJustification.trim().length < 3;
  const peutAppliquer = !saving && motifValide && !justifCommercialeManquante;

  const peutModifierAbo =
    currentActorRole === 'superutilisateur' || currentActorRole === 'finance';
  const peutValiderPaiements =
    currentActorRole === 'superutilisateur' || currentActorRole === 'finance';
  const estSuperadminComplet = currentActorRole === 'superutilisateur';

  const dateEcheanceOuEssai =
    subActuel?.status === 'essai'
      ? subActuel.trialEndAt
      : subActuel?.currentPeriodEnd || subActuel?.trialEndAt;

  const soumettreAbonnement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!peutAppliquer) return;
    setSaving(true);
    const joursEssai = estEnEssai ? parseInt(extendDays, 10) || 0 : 0;
    const res = await onUpdateSubscription(company.id, {
      planCode,
      status,
      billingCycle: planCode === 'gratuit_limite' ? 'aucun' : cycle,
      extendTrialDays: estEnEssai && joursEssai > 0 ? joursEssai : undefined,
      reason: reason.trim(),
      commercialJustification: avertissementActifSansPaiement
        ? commercialJustification.trim()
        : undefined,
    });
    setSaving(false);
    if (res.ok) {
      onClose();
    }
  };

  const validerPaiement = async (pay: PaiementAbonnement) => {
    setActionPaiementEnCours(pay.id);
    await onValidatePayment({
      transactionReference: pay.transactionReference,
      outcome: 'REUSSI',
    });
    setActionPaiementEnCours(null);
  };

  const confirmerRefus = async (pay: PaiementAbonnement) => {
    if (refusMotif.trim().length < 3) return;
    setActionPaiementEnCours(pay.id);
    const res = await onValidatePayment({
      transactionReference: pay.transactionReference,
      outcome: 'ECHOUE',
      reason: refusMotif.trim(),
    });
    setActionPaiementEnCours(null);
    if (res.ok) {
      setRefusEnCoursId(null);
      setRefusMotif('');
    }
  };

  const confirmerRemboursement = async (pay: PaiementAbonnement) => {
    if (remboursementMotif.trim().length < 3) return;
    setActionPaiementEnCours(pay.id);
    const res = await onValidatePayment({
      transactionReference: pay.transactionReference,
      outcome: 'REMBOURSE',
      reason: remboursementMotif.trim(),
      cancelSubscription: annulerAboAvecRemboursement,
    });
    setActionPaiementEnCours(null);
    if (res.ok) {
      setRemboursementId(null);
      setRemboursementMotif('');
    }
  };

  return (
    <>
      <Modale
        open={Boolean(company)}
        onClose={() => !saving && !actionPaiementEnCours && onClose()}
        title={`Gestion · ${company.name}`}
        subtitle={`${company.country || 'International'} · ${company.city || '—'} · ${company.primaryCurrency}`}
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-4 text-xs">
          {/* Contexte actuel toujours visible en haut */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/60 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                  {subActuel?.planNameSnapshot || subActuel?.planCode || 'Pro'}
                </span>
                <span className="text-slate-400">·</span>
                <span className="font-mono text-slate-600 dark:text-slate-300">
                  Cycle {subActuel?.billingCycle || 'aucun'}
                </span>
                {subActuel && <BadgeStatut status={subActuel.status} />}
                {company.isSuspended && <BadgeStatut status="suspendu" />}
              </div>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                Échéance : {dateEcheanceOuEssai ? formaterDateLongue(dateEcheanceOuEssai) : '—'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
              <span>
                Membres actifs :{' '}
                <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {company.membersCount}
                </strong>
              </span>
              <span className="text-slate-300 dark:text-slate-700">|</span>
              <span>
                Propriétaire :{' '}
                {company.ownerName ? (
                  <strong className="text-slate-900 dark:text-slate-100">
                    {company.ownerName} ({company.ownerEmail || '—'})
                  </strong>
                ) : (
                  <strong className="text-red-600 dark:text-red-400">
                    Aucun propriétaire rattaché
                  </strong>
                )}
              </span>
            </div>

            {company.anomalies && company.anomalies.length > 0 && (
              <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/80 flex flex-wrap items-center gap-2">
                <BadgeStatut status="anomalie" />
                <div className="text-[11px] text-red-700 dark:text-red-300">
                  {company.anomalies.map((a) => a.label).join(' · ')}
                </div>
              </div>
            )}
          </div>

          {/* Onglets */}
          <OngletsSegmentes
            activeTab={onglet}
            onChange={(id) => setOnglet(id as 'abonnement' | 'paiements' | 'historique')}
            tabs={[
              { id: 'abonnement', label: 'Abonnement' },
              { id: 'paiements', label: `Paiements (${paiements.length})` },
              { id: 'historique', label: `Historique (${historique.length})` },
            ]}
          />

          {/* ONGLET 1 : ABONNEMENT, PROPRIÉTAIRE & ACTIONS SENSIBLES */}
          {onglet === 'abonnement' && (
            <div className="space-y-4">
              <form onSubmit={soumettreAbonnement} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Forfait</label>
                    <select
                      value={planCode}
                      disabled={!peutModifierAbo}
                      onChange={(e) => setPlanCode(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                    >
                      {plans.map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">Cycle de facturation</label>
                    <select
                      value={planCode === 'gratuit_limite' ? 'aucun' : cycle}
                      disabled={!peutModifierAbo || planCode === 'gratuit_limite'}
                      onChange={(e) => setCycle(e.target.value as FrequenceFacturation)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                    >
                      <option value="mensuel">Mensuel</option>
                      <option value="annuel">Annuel</option>
                      {planCode === 'gratuit_limite' && <option value="aucun">Aucun (gratuit)</option>}
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold mb-1">Statut</label>
                    <select
                      value={status}
                      disabled={!peutModifierAbo}
                      onChange={(e) => setStatus(e.target.value as StatutAbonnement)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                    >
                      <option value="essai">Essai gratuit</option>
                      <option value="actif">Actif payant</option>
                      {status === 'gratuit' && (
                        <option value="gratuit" disabled>Gratuit (historique)</option>
                      )}
                      <option value="en_attente_paiement">En attente paiement</option>
                      <option value="expire">Expiré</option>
                      <option value="annule">Annulé</option>
                      <option value="suspendu">Suspendu</option>
                    </select>
                  </div>
                </div>

                {Boolean(subActuel?.hasUsedTrial || subActuel?.trialUsedAt || subActuel?.trialStartAt) && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      Essai gratuit unique déjà consommé (verrouillé côté utilisateur)
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                      {String(subActuel?.trialUsedAt || subActuel?.trialStartAt || '').slice(0, 10)}
                    </span>
                  </div>
                )}

                {/* Bloc Prolonger l'essai uniquement si statut actuel === 'essai' */}
                {estEnEssai && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        Prolonger l’essai gratuit
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!peutModifierAbo}
                          onClick={() => setExtendDays('14')}
                          className={`px-2.5 py-1 rounded-md border text-[11px] font-mono font-semibold cursor-pointer ${
                            extendDays === '14'
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950'
                          }`}
                        >
                          +14 j
                        </button>
                        <button
                          type="button"
                          disabled={!peutModifierAbo}
                          onClick={() => setExtendDays('30')}
                          className={`px-2.5 py-1 rounded-md border text-[11px] font-mono font-semibold cursor-pointer ${
                            extendDays === '30'
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950'
                          }`}
                        >
                          +30 j
                        </button>
                        <input
                          type="number"
                          min={0}
                          max={365}
                          disabled={!peutModifierAbo}
                          value={extendDays}
                          onChange={(e) => setExtendDays(e.target.value)}
                          placeholder="Jours"
                          className="w-20 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Avertissement visible si passage en Actif payant sans paiement REUSSI */}
                {avertissementActifSansPaiement && (
                  <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-2 text-amber-950 dark:text-amber-100">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold">
                          Passage en « Actif payant » sans paiement réussi enregistré
                        </div>
                        <p className="text-[11px] text-amber-800 dark:text-amber-200 mt-0.5">
                          Sélectionnez ou saisissez une justification spécifique (geste commercial ou paiement reçu hors plateforme).
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCommercialJustification('Geste commercial accordé')}
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
                          commercialJustification === 'Geste commercial accordé'
                            ? 'border-amber-700 bg-amber-200/70 dark:bg-amber-900/60'
                            : 'border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-950'
                        }`}
                      >
                        Geste commercial
                      </button>
                      <button
                        type="button"
                        onClick={() => setCommercialJustification('Paiement reçu hors plateforme')}
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
                          commercialJustification === 'Paiement reçu hors plateforme'
                            ? 'border-amber-700 bg-amber-200/70 dark:bg-amber-900/60'
                            : 'border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-950'
                        }`}
                      >
                        Paiement reçu hors plateforme
                      </button>
                      <input
                        type="text"
                        value={commercialJustification}
                        onChange={(e) => setCommercialJustification(e.target.value)}
                        placeholder="Précisez la justification commerciale…"
                        className="flex-1 min-w-[180px] px-2.5 py-1 rounded-md border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-950 text-xs"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block font-semibold mb-1">
                    Motif administratif obligatoire *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    disabled={!peutModifierAbo}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Ex : Extension commerciale validée suite à échange téléphonique"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {!motifValide && (
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      Saisissez au moins 3 caractères pour débloquer l’enregistrement.
                    </p>
                  )}
                </div>

                {peutModifierAbo && (
                  <div className="flex justify-end gap-2">
                    <BoutonSecondaire
                      onClick={() =>
                        void onRemind(company.id, {
                          reason: reason.trim() || 'Relance manuelle depuis fenêtre Gérer',
                        })
                      }
                    >
                      <Send className="w-3.5 h-3.5" /> Relancer par e-mail
                    </BoutonSecondaire>
                    <BoutonPrincipal type="submit" disabled={!peutAppliquer}>
                      {saving ? 'Application…' : 'Appliquer'}
                    </BoutonPrincipal>
                  </div>
                )}
              </form>

              {/* Gestion propriétaire / Entreprise orpheline */}
              {estSuperadminComplet && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3.5 space-y-3">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Propriétaire, invitation et transfert de propriété
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {/* Inviter un propriétaire */}
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2 bg-slate-50/50 dark:bg-slate-900/30">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                        <MailPlus className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Inviter un propriétaire</span>
                      </div>
                      <input
                        type="email"
                        value={inviteEmail}
                        onChange={(e) => setInviteEmail(e.target.value)}
                        placeholder="Courriel du propriétaire *"
                        className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <input
                        type="text"
                        value={inviteName}
                        onChange={(e) => setInviteName(e.target.value)}
                        placeholder="Nom complet (optionnel)"
                        className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <input
                        type="text"
                        value={inviteMotif}
                        onChange={(e) => setInviteMotif(e.target.value)}
                        placeholder="Motif administratif *"
                        className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <BoutonSecondaire
                        disabled={!inviteEmail.includes('@') || inviteMotif.trim().length < 3 || saving}
                        onClick={async () => {
                          setSaving(true);
                          const res = await onInviteOwner(company.id, {
                            email: inviteEmail.trim(),
                            name: inviteName.trim() || undefined,
                            reason: inviteMotif.trim(),
                          });
                          setSaving(false);
                          if (res.ok) {
                            setInviteEmail('');
                            setInviteName('');
                            setInviteMotif('');
                          }
                        }}
                      >
                        <UserPlus className="w-3.5 h-3.5" /> Envoyer l’invitation
                      </BoutonSecondaire>
                    </div>

                    {/* Transférer la propriété */}
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2 bg-slate-50/50 dark:bg-slate-900/30">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                        <ArrowRightLeft className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Transférer la propriété</span>
                      </div>
                      <select
                        value={transferUserId}
                        onChange={(e) => setTransferUserId(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="">Sélectionner un utilisateur actif…</option>
                        {users
                          .filter((u) => u.isActive)
                          .map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.fullName} ({u.email || u.username})
                            </option>
                          ))}
                      </select>
                      <input
                        type="text"
                        value={transferMotif}
                        onChange={(e) => setTransferMotif(e.target.value)}
                        placeholder="Motif du transfert *"
                        className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <BoutonSecondaire
                        disabled={!transferUserId || transferMotif.trim().length < 3 || saving}
                        onClick={async () => {
                          setSaving(true);
                          const res = await onTransferOwnership(company.id, {
                            targetUserId: transferUserId,
                            reason: transferMotif.trim(),
                          });
                          setSaving(false);
                          if (res.ok) {
                            setTransferUserId('');
                            setTransferMotif('');
                          }
                        }}
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" /> Transférer
                      </BoutonSecondaire>
                    </div>
                  </div>

                  {/* Réinitialisation accès propriétaire */}
                  {company.ownerEmail && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <KeyRound className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <input
                        type="text"
                        value={resetAccessMotif}
                        onChange={(e) => setResetAccessMotif(e.target.value)}
                        placeholder="Motif de réinitialisation d'accès propriétaire *"
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <BoutonSecondaire
                        disabled={resetAccessMotif.trim().length < 3 || saving}
                        onClick={async () => {
                          setSaving(true);
                          const res = await onResetOwnerAccess(company.id, {
                            reason: resetAccessMotif.trim(),
                          });
                          setSaving(false);
                          if (res.ok) setResetAccessMotif('');
                        }}
                      >
                        Réinitialiser accès propriétaire
                      </BoutonSecondaire>
                    </div>
                  )}
                </div>
              )}

              {/* Zone Actions sensibles visuellement distincte (sans border-l-4) */}
              {estSuperadminComplet && (
                <div className="rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50/75 dark:bg-red-950/25 p-3.5 space-y-3">
                  <div className="flex items-center gap-2 font-bold text-red-800 dark:text-red-300">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>Actions sensibles</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <BoutonSecondaire
                      onClick={() => {
                        setConfirmSuspendOuvert((o) => !o);
                        setConfirmDeleteOuvert(false);
                      }}
                    >
                      {company.isSuspended ? 'Réactiver le dossier' : 'Suspendre le dossier'}
                    </BoutonSecondaire>

                    {!company.isDeleted ? (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteOuvert((o) => !o);
                          setConfirmSuspendOuvert(false);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Suppression logique
                      </button>
                    ) : (
                      <BoutonSecondaire
                        onClick={() => {
                          setConfirmDeleteOuvert((o) => !o);
                          setConfirmSuspendOuvert(false);
                        }}
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Restaurer le dossier
                      </BoutonSecondaire>
                    )}
                  </div>

                  {confirmSuspendOuvert && (
                    <div className="p-3 rounded-lg border border-red-200 dark:border-red-800 bg-white dark:bg-slate-950 space-y-2">
                      <div className="font-semibold text-red-900 dark:text-red-200">
                        {company.isSuspended
                          ? 'Confirmer la réactivation du dossier'
                          : 'Confirmer la suspension immédiate du dossier'}
                      </div>
                      <input
                        type="text"
                        value={suspendMotif}
                        onChange={(e) => setSuspendMotif(e.target.value)}
                        placeholder="Motif administratif obligatoire *"
                        className="w-full px-2.5 py-1.5 rounded-md border border-red-200 dark:border-red-800 bg-white dark:bg-slate-950"
                      />
                      <div className="flex justify-end gap-2">
                        <BoutonSecondaire onClick={() => setConfirmSuspendOuvert(false)}>
                          Annuler
                        </BoutonSecondaire>
                        <button
                          type="button"
                          disabled={suspendMotif.trim().length < 3 || saving}
                          onClick={async () => {
                            setSaving(true);
                            const res = await onToggleSuspend(company.id, {
                              action: company.isSuspended ? 'reactivate' : 'suspend',
                              reason: suspendMotif.trim(),
                            });
                            setSaving(false);
                            if (res.ok) setConfirmSuspendOuvert(false);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          Confirmer
                        </button>
                      </div>
                    </div>
                  )}

                  {confirmDeleteOuvert && (
                    <div className="p-3 rounded-lg border border-red-200 dark:border-red-800 bg-white dark:bg-slate-950 space-y-2">
                      <div className="font-semibold text-red-900 dark:text-red-200">
                        {company.isDeleted
                          ? 'Restaurer cette entreprise'
                          : `Confirmer la suppression logique — saisissez « ${company.name} »`}
                      </div>
                      {!company.isDeleted && (
                        <input
                          type="text"
                          value={deleteConfirmNom}
                          onChange={(e) => setDeleteConfirmNom(e.target.value)}
                          placeholder={company.name}
                          className="w-full px-2.5 py-1.5 rounded-md border border-red-200 dark:border-red-800 bg-white dark:bg-slate-950"
                        />
                      )}
                      <input
                        type="text"
                        value={deleteMotif}
                        onChange={(e) => setDeleteMotif(e.target.value)}
                        placeholder="Motif administratif obligatoire *"
                        className="w-full px-2.5 py-1.5 rounded-md border border-red-200 dark:border-red-800 bg-white dark:bg-slate-950"
                      />
                      <div className="flex justify-end gap-2">
                        <BoutonSecondaire onClick={() => setConfirmDeleteOuvert(false)}>
                          Annuler
                        </BoutonSecondaire>
                        <button
                          type="button"
                          disabled={
                            deleteMotif.trim().length < 3 ||
                            (!company.isDeleted &&
                              deleteConfirmNom.trim().toLowerCase() !== company.name.trim().toLowerCase()) ||
                            saving
                          }
                          onClick={async () => {
                            setSaving(true);
                            const res = await onSoftDelete(company.id, {
                              action: company.isDeleted ? 'restore' : 'soft_delete',
                              confirmCompanyName: deleteConfirmNom.trim(),
                              reason: deleteMotif.trim(),
                            });
                            setSaving(false);
                            if (res.ok) setConfirmDeleteOuvert(false);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {company.isDeleted ? 'Restaurer' : 'Supprimer définitivement (logique)'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ONGLET 2 : PAIEMENTS & PREUVES */}
          {onglet === 'paiements' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold text-slate-500">Filtrer :</span>
                  <select
                    value={filtreStatutPaiement}
                    onChange={(e) => setFiltreStatutPaiement(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="tous">Tous ({paiements.length})</option>
                    <option value="EN_VERIFICATION">En vérification</option>
                    <option value="EN_ATTENTE">En attente</option>
                    <option value="REUSSI">Réussis</option>
                    <option value="ECHOUE">Refusés / Échoués</option>
                    <option value="REMBOURSE">Remboursés</option>
                  </select>
                </div>
                {paiementsFiltres.length > 5 && (
                  <button
                    type="button"
                    onClick={() => setVoirTousPaiements((v) => !v)}
                    className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    {voirTousPaiements
                      ? 'Réduire à 5'
                      : `Voir tout (${paiementsFiltres.length})`}
                  </button>
                )}
              </div>

              {paiementsAffiches.length === 0 ? (
                <div className="py-8 text-center text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                  Aucun paiement enregistré pour ce filtre.
                </div>
              ) : (
                <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                  {paiementsAffiches.map((pay) => {
                    const enAttente =
                      pay.status === 'EN_ATTENTE' || pay.status === 'EN_VERIFICATION';
                    const occupe = actionPaiementEnCours === pay.id;
                    return (
                      <div
                        key={pay.id}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                {pay.transactionReference}
                              </span>
                              <BadgeStatut status={pay.status} />
                              {pay.duplicateAttemptSameDay && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-[10px] font-semibold">
                                  Tentatives multiples
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                                {formaterMontantAbonnement(pay.amountCents, pay.currency)}
                              </span>
                              {' · '}
                              {pay.paymentMethod || pay.provider}
                              {' · '}
                              Cycle {pay.billingCycle}
                              {' · '}
                              {formaterDateLongue(pay.createdAt)}
                            </div>
                            {pay.proofReference && (
                              <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                                Preuve : {pay.proofReference}
                              </div>
                            )}
                            {pay.proofNote && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Note : {pay.proofNote}
                              </div>
                            )}
                            {pay.reviewedByName && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Traité par <strong>{pay.reviewedByName}</strong>
                                {pay.reviewedAt ? ` le ${formaterDateLongue(pay.reviewedAt)}` : ''}
                              </div>
                            )}
                            {(pay.refundReason || pay.failureReason) && (
                              <div className="text-[11px] text-red-700 dark:text-red-400">
                                Motif : {pay.refundReason || pay.failureReason}
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {pay.proofImageDataUrl && (
                              <button
                                type="button"
                                onClick={() => setPreuveLightboxUrl(pay.proofImageDataUrl || null)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Voir preuve</span>
                              </button>
                            )}
                            {peutValiderPaiements && enAttente && (
                              <>
                                <button
                                  type="button"
                                  disabled={occupe}
                                  onClick={() => void validerPaiement(pay)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  <Check className="w-3 h-3" /> Valider
                                </button>
                                <button
                                  type="button"
                                  disabled={occupe}
                                  onClick={() => {
                                    setRefusEnCoursId(refusEnCoursId === pay.id ? null : pay.id);
                                    setRefusMotif('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 bg-white dark:bg-slate-950 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  <X className="w-3 h-3" /> Refuser
                                </button>
                              </>
                            )}
                            {peutValiderPaiements && pay.status === 'REUSSI' && (
                              <button
                                type="button"
                                disabled={occupe}
                                onClick={() => {
                                  setRemboursementId(remboursementId === pay.id ? null : pay.id);
                                  setRemboursementMotif('');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 bg-white dark:bg-slate-950 text-[11px] font-semibold cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" /> Rembourser
                              </button>
                            )}
                          </div>
                        </div>

                        {refusEnCoursId === pay.id && (
                          <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
                            <input
                              type="text"
                              value={refusMotif}
                              onChange={(e) => setRefusMotif(e.target.value)}
                              placeholder="Motif obligatoire du refus (visible par le client) *"
                              className="w-full px-2.5 py-1.5 rounded-md border border-red-200 dark:border-red-800 bg-white dark:bg-slate-950 text-xs"
                            />
                            <div className="flex justify-end gap-2">
                              <BoutonSecondaire onClick={() => setRefusEnCoursId(null)}>
                                Annuler
                              </BoutonSecondaire>
                              <button
                                type="button"
                                disabled={refusMotif.trim().length < 3 || occupe}
                                onClick={() => void confirmerRefus(pay)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                              >
                                Confirmer le refus
                              </button>
                            </div>
                          </div>
                        )}

                        {remboursementId === pay.id && (
                          <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
                            <input
                              type="text"
                              value={remboursementMotif}
                              onChange={(e) => setRemboursementMotif(e.target.value)}
                              placeholder="Motif obligatoire du remboursement *"
                              className="w-full px-2.5 py-1.5 rounded-md border border-red-200 dark:border-red-800 bg-white dark:bg-slate-950 text-xs"
                            />
                            <label className="inline-flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={annulerAboAvecRemboursement}
                                onChange={(e) => setAnnulerAboAvecRemboursement(e.target.checked)}
                                className="rounded border-slate-300 text-emerald-600"
                              />
                              <span>Annuler aussi l’abonnement (ne pas laisser Actif)</span>
                            </label>
                            <div className="flex justify-end gap-2">
                              <BoutonSecondaire onClick={() => setRemboursementId(null)}>
                                Annuler
                              </BoutonSecondaire>
                              <button
                                type="button"
                                disabled={remboursementMotif.trim().length < 3 || occupe}
                                onClick={() => void confirmerRemboursement(pay)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                              >
                                Confirmer le remboursement
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ONGLET 3 : HISTORIQUE DES CHANGEMENTS */}
          {onglet === 'historique' && (
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {historique.length === 0 ? (
                <div className="py-8 text-center text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                  Aucun changement d’abonnement enregistré pour cette entreprise.
                </div>
              ) : (
                historique.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {ev.actorName || 'Système'}
                        <span className="font-normal text-slate-500"> · {ev.action}</span>
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-500">
                        {formaterDateLongue(ev.createdAt)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap gap-x-3 gap-y-0.5">
                      {(ev.previousPlanCode || ev.newPlanCode) && (
                        <span>
                          Forfait : <strong>{ev.previousPlanCode || '—'}</strong> →{' '}
                          <strong>{ev.newPlanCode || '—'}</strong>
                        </span>
                      )}
                      {(ev.previousStatus || ev.newStatus) && (
                        <span>
                          Statut : <strong>{ev.previousStatus || '—'}</strong> →{' '}
                          <strong>{ev.newStatus || '—'}</strong>
                        </span>
                      )}
                      {(ev.previousCycle || ev.newCycle) && (
                        <span>
                          Cycle : <strong>{ev.previousCycle || '—'}</strong> →{' '}
                          <strong>{ev.newCycle || '—'}</strong>
                        </span>
                      )}
                    </div>
                    {ev.reason && (
                      <div className="text-[11px] text-slate-700 dark:text-slate-200">
                        Motif : {ev.reason}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
            <BoutonSecondaire onClick={onClose}>Fermer</BoutonSecondaire>
          </div>
        </div>
      </Modale>

      {/* Aperçu image preuve de paiement */}
      <Modale
        open={Boolean(preuveLightboxUrl)}
        onClose={() => setPreuveLightboxUrl(null)}
        title="Justificatif de paiement soumis"
        maxWidthClass="max-w-xl"
      >
        {preuveLightboxUrl && (
          <div className="space-y-3">
            <img
              src={preuveLightboxUrl}
              alt="Preuve de paiement soumise"
              className="w-full max-h-[65vh] object-contain rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
            <div className="flex justify-end">
              <BoutonSecondaire onClick={() => setPreuveLightboxUrl(null)}>Fermer</BoutonSecondaire>
            </div>
          </div>
        )}
      </Modale>
    </>
  );
}
