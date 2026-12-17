// ============================================================================
// MODULE 3.12 — ESPACE EXPERT-COMPTABLE EXTERNE
// ============================================================================

import React, { useState } from 'react';
import { Check, Copy, Lock, Mail, Plus, ShieldCheck, Unlock, XCircle } from 'lucide-react';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  EntetePage,
} from '../composants/interface/ComposantsCommuns';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { utiliserTraduction } from '../traductions';
import type { InvitationUtilisateur } from '../types/comptabilite';
import { formaterDateFr } from '../utilitaires/monnaie';

export function PageEspaceComptable() {
  const {
    obtenirEntrepriseActive,
    basculerChecklistComptable,
    ajouterCommentaireComptable,
    resoudreCommentaireComptable,
    basculerVerrouillagePeriode,
    creerInvitationUtilisateur,
    revoquerInvitationUtilisateur,
    definirModaleRapide,
    definirRoute,
    currentUserName,
    currentUserRole,
    isSuperuser,
  } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const ec = dict.espaceComptablePage;
  const company = obtenirEntrepriseActive();

  const peutInviterCabinet =
    isSuperuser || currentUserRole === 'Propriétaire' || currentUserRole === 'Administrateur';

  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteEnCours, setInviteEnCours] = useState(false);
  const [erreurInvite, setErreurInvite] = useState<string | null>(null);
  const [derniereInvite, setDerniereInvite] = useState<{
    invitation: InvitationUtilisateur;
    emailSent: boolean;
  } | null>(null);
  const [codeCopie, setCodeCopie] = useState<string | null>(null);
  const [revocationEnCoursId, setRevocationEnCoursId] = useState<string | null>(null);

  const [commentTarget, setCommentTarget] = useState('');
  const [commentMsg, setCommentMsg] = useState('');

  const completed = company.accountantChecklist.filter((c) => c.isCompleted).length;
  const invitationsCabinet = (company.invitations || []).filter(
    (inv) => inv.role === 'Comptable externe'
  );

  const copierCode = (code: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(code);
    }
    setCodeCopie(code);
    setTimeout(() => setCodeCopie((actuel) => (actuel === code ? null : actuel)), 2000);
  };

  const gererInvitationCabinet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!peutInviterCabinet || inviteEnCours) return;
    setErreurInvite(null);
    setDerniereInvite(null);
    const emailNet = inviteEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNet)) {
      setErreurInvite('Veuillez saisir une adresse courriel valide pour le cabinet comptable.');
      return;
    }
    setInviteEnCours(true);
    try {
      const res = await creerInvitationUtilisateur({
        recipientName: inviteName.trim() || undefined,
        email: emailNet,
        role: 'Comptable externe',
      });
      if (!res.ok || !res.invitation) {
        setErreurInvite(
          res.error || "Impossible d'enregistrer l'invitation sur le serveur. Rien n'a été envoyé."
        );
        return;
      }
      setDerniereInvite({ invitation: res.invitation, emailSent: Boolean(res.emailSent) });
      setInviteName('');
      setInviteEmail('');
    } finally {
      setInviteEnCours(false);
    }
  };

  const gererRevocation = async (invId: string) => {
    if (!peutInviterCabinet || revocationEnCoursId) return;
    setErreurInvite(null);
    setRevocationEnCoursId(invId);
    try {
      const res = await revoquerInvitationUtilisateur(invId);
      if (!res.ok) {
        setErreurInvite(res.error || "Impossible de révoquer l'invitation sur le serveur.");
      }
    } finally {
      setRevocationEnCoursId(null);
    }
  };

  return (
    <div className="space-y-6">
      <EntetePage
        title={ec.titre}
        subtitle={ec.sousTitre}
        actions={
          <>
            <BoutonSecondaire onClick={() => definirRoute('rapports')}>
              {ec.ouvrirBilanResultat}
            </BoutonSecondaire>
            <BoutonPrincipal onClick={() => definirModaleRapide('journal')}>
              <Plus className="w-4 h-4" /> {ec.ecritureRegularisation}
            </BoutonPrincipal>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Carte
          className="lg:col-span-7"
          title={t('espaceComptablePage.checklistTitre', {
            done: completed,
            total: company.accountantChecklist.length,
          })}
        >
          {company.accountantChecklist.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">
              Aucun point de contrôle de clôture configuré pour le moment.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {company.accountantChecklist.map((item) => (
                <label
                  key={item.id}
                  className="flex items-start justify-between gap-3 py-3 cursor-pointer"
                >
                  <span className="flex items-start gap-2.5 text-xs">
                    <input
                      type="checkbox"
                      checked={item.isCompleted}
                      onChange={() => basculerChecklistComptable(item.id)}
                      className="mt-0.5 rounded border-slate-300 text-emerald-600"
                    />
                    <span>
                      <span
                        className={`font-semibold block ${
                          item.isCompleted ? 'line-through text-slate-400' : ''
                        }`}
                      >
                        {item.title}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {item.category} ·{' '}
                        {t('espaceComptablePage.assigneA', { nom: item.assignedTo })} ·{' '}
                        {t('espaceComptablePage.echeance', { date: formaterDateFr(item.dueDate) })}
                      </span>
                    </span>
                  </span>
                  <BadgeStatut status={item.isCompleted ? 'validée' : 'en_cours'} />
                </label>
              ))}
            </div>
          )}
        </Carte>

        <div className="lg:col-span-5 space-y-4">
          <Carte title={ec.inviterCabinetTitre}>
            <div className="space-y-3 text-xs">
              <div className="flex items-start gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] text-slate-600 dark:text-slate-300">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  Rôle attribué : <strong>Comptable externe</strong> — limité à la révision
                  comptable (aucun accès à la gestion des utilisateurs ni à la facturation).
                </span>
              </div>

              {!peutInviterCabinet ? (
                <div className="p-2.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-[11px] text-amber-800 dark:text-amber-200">
                  Seuls le propriétaire et les administrateurs du dossier peuvent inviter ou
                  révoquer un cabinet comptable externe.
                </div>
              ) : (
                <form onSubmit={gererInvitationCabinet} className="space-y-2">
                  <input
                    type="text"
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder="Nom du cabinet ou de l'expert (optionnel)"
                    disabled={inviteEnCours}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <div className="flex gap-2">
                    <input
                      type="email"
                      required
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      placeholder={ec.invitePlaceholder}
                      disabled={inviteEnCours}
                      className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <BoutonPrincipal type="submit" disabled={inviteEnCours}>
                      <Mail className="w-3.5 h-3.5" />{' '}
                      {inviteEnCours ? 'Envoi…' : ec.inviterBtn}
                    </BoutonPrincipal>
                  </div>
                </form>
              )}

              {erreurInvite && (
                <div
                  role="alert"
                  className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300"
                >
                  {erreurInvite}
                </div>
              )}

              {derniereInvite && (
                <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-1.5">
                  <div className="font-semibold text-emerald-900 dark:text-emerald-100">
                    {derniereInvite.emailSent
                      ? `Invitation enregistrée et courriel envoyé à ${derniereInvite.invitation.email}`
                      : `Invitation enregistrée pour ${derniereInvite.invitation.email}`}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {derniereInvite.invitation.code}
                    </span>
                    <button
                      type="button"
                      onClick={() => copierCode(derniereInvite.invitation.code)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-300 dark:border-emerald-700 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer"
                    >
                      {codeCopie === derniereInvite.invitation.code ? (
                        <>
                          <Check className="w-3 h-3" /> Copié
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" /> Copier le code
                        </>
                      )}
                    </button>
                  </div>
                  {!derniereInvite.emailSent && (
                    <p className="text-[11px] text-emerald-800 dark:text-emerald-300">
                      Transmettez ce code (ou le courriel invité) à votre comptable : il pourra
                      rejoindre le dossier depuis « Rejoindre sur invitation ».
                    </p>
                  )}
                </div>
              )}

              {invitationsCabinet.length > 0 && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500">
                    Invitations cabinet ({invitationsCabinet.length})
                  </div>
                  {invitationsCabinet.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between gap-2 py-1.5 px-2 rounded-md border border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-950"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{inv.email}</div>
                        <div className="text-[11px] font-mono text-slate-500 flex items-center gap-1.5">
                          <span>{inv.code}</span>
                          <span>·</span>
                          <span>exp. {formaterDateFr(inv.expiresAt)}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <BadgeStatut status={inv.status} />
                        {peutInviterCabinet && inv.status === 'en_attente' && (
                          <button
                            type="button"
                            disabled={revocationEnCoursId === inv.id}
                            onClick={() => void gererRevocation(inv.id)}
                            className="p-1 rounded text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-50"
                            title="Révoquer l'invitation"
                            aria-label={`Révoquer l'invitation ${inv.code}`}
                          >
                            <XCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Carte>

          <Carte title={ec.verrouillageRapideTitre}>
            {company.fiscalPeriods.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-500">
                Aucune période fiscale définie.
              </div>
            ) : (
              <div className="space-y-2 text-xs">
                {company.fiscalPeriods.map((fp) => (
                  <div key={fp.id} className="flex items-center justify-between py-1.5">
                    <div>
                      <div className="font-semibold">{fp.name}</div>
                      <div className="text-[11px] text-slate-400">
                        {formaterDateFr(fp.startDate)} → {formaterDateFr(fp.endDate)}
                      </div>
                    </div>
                    <BoutonSecondaire onClick={() => void basculerVerrouillagePeriode(fp.id)}>
                      {fp.isLocked ? (
                        <Unlock className="w-3.5 h-3.5" />
                      ) : (
                        <Lock className="w-3.5 h-3.5" />
                      )}
                      {fp.isLocked ? ec.deverrouiller : ec.verrouiller}
                    </BoutonSecondaire>
                  </div>
                ))}
              </div>
            )}
          </Carte>
        </div>
      </div>

      <Carte title={ec.commentairesTitre}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!commentMsg.trim()) return;
            ajouterCommentaireComptable({
              targetType: 'Transaction',
              targetId: commentTarget.trim() || 'GÉNÉRAL',
              targetLabel: commentTarget.trim() || 'Général',
              authorName: currentUserName || ec.auteurDefaut,
              message: commentMsg.trim(),
            });
            setCommentMsg('');
          }}
          className="flex flex-wrap gap-2 mb-4"
        >
          <input
            value={commentTarget}
            onChange={(e) => setCommentTarget(e.target.value)}
            placeholder={ec.refPiecePlaceholder}
            className="w-48 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <input
            value={commentMsg}
            onChange={(e) => setCommentMsg(e.target.value)}
            placeholder={ec.ajouterNotePlaceholder}
            className="flex-1 min-w-[200px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <BoutonPrincipal type="submit">{ec.publierBtn}</BoutonPrincipal>
        </form>

        {company.accountantComments.length === 0 ? (
          <div className="py-4 text-center text-xs text-slate-500">
            Aucun commentaire de révision pour le moment.
          </div>
        ) : (
          <div className="space-y-2 text-xs">
            {company.accountantComments.map((cm) => (
              <div
                key={cm.id}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3"
              >
                <div>
                  <div className="font-semibold">
                    <span className="font-mono text-emerald-700 dark:text-emerald-400">
                      {cm.targetLabel}
                    </span>{' '}
                    · {cm.authorName}
                  </div>
                  <p className="mt-1 text-slate-600 dark:text-slate-300">{cm.message}</p>
                </div>
                <BoutonSecondaire onClick={() => resoudreCommentaireComptable(cm.id)}>
                  {cm.isResolved ? ec.resolu : ec.marquerResolu}
                </BoutonSecondaire>
              </div>
            ))}
          </div>
        )}
      </Carte>
    </div>
  );
}
