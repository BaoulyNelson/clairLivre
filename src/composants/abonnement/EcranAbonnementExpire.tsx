// ============================================================================
// ÉCRAN DE VERROUILLAGE COMPLET À L'ÉCHÉANCE (J+0) — CLAIRLIVRE
// Bloque l'interface métier dès expiration/annulation tout en préservant les données.
// ============================================================================

import React, { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CircleHelp,
  CreditCard,
  Lock,
  LogOut,
  RefreshCw,
  Settings,
  Shield,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import {
  estAbonnementVerrouille,
  obtenirDateEcheanceAbonnement,
} from '../../services/serviceAbonnement';
import { utiliserTraduction } from '../../traductions';
import { BoutonPrincipal, BoutonSecondaire } from '../interface/ComposantsCommuns';

export function EcranAbonnementExpire() {
  const { dict, t, langue } = utiliserTraduction();
  const v = dict.verrouillageAbonnement;
  const {
    workspace,
    subscriptionSummary,
    currentUserRole,
    currentUserId,
    isSuperuser,
    definirRoute,
    changerEntreprise,
    rafraichirMonAbonnement,
    initialiserDepuisApi,
    definirModaleDeconnexionOuverte,
    afficherNotification,
    obtenirUtilisateurConnecte,
  } = utiliserMagasinApplication();

  const [verifEnCours, setVerifEnCours] = useState(false);

  const entreprise = workspace.companies[workspace.activeCompanyId];
  const abonnement = subscriptionSummary?.subscription || entreprise?.subscription;
  const paiements = subscriptionSummary?.payments || entreprise?.payments || [];
  const estAnnule = abonnement?.status === 'annule';
  const estEnAttentePaiement = abonnement?.status === 'en_attente_paiement';
  const dernierPaiementRefuse = paiements.find((p) => p.status === 'ECHOUE');
  const peutGererFacturation =
    currentUserRole === 'Propriétaire' || currentUserRole === 'Administrateur' || isSuperuser;

  const utilisateurActif = obtenirUtilisateurConnecte();
  const emailNorm = (utilisateurActif?.email || '').trim().toLowerCase();
  const autresEntreprises = Object.values(workspace.companies).filter((c) => {
    if (c.settings.id === workspace.activeCompanyId) return false;
    return (c.users || []).some(
      (u) =>
        u.isActive &&
        (u.id === currentUserId ||
          (emailNorm !== '' && u.email.trim().toLowerCase() === emailNorm))
    );
  });

  const dateEcheanceIso = obtenirDateEcheanceAbonnement(abonnement);
  const dateEcheanceAff = (() => {
    if (!dateEcheanceIso) return '—';
    const d = new Date(dateEcheanceIso);
    if (Number.isNaN(d.getTime())) return dateEcheanceIso.slice(0, 10);
    const locale =
      langue === 'en' ? 'en-US' : langue === 'es' ? 'es-ES' : langue === 'ht' ? 'fr-HT' : 'fr-FR';
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(d);
  })();

  const gererVerification = async () => {
    setVerifEnCours(true);
    try {
      await rafraichirMonAbonnement();
      await initialiserDepuisApi();
      const etatMaj = utiliserMagasinApplication.getState();
      const entMaj = etatMaj.workspace.companies[etatMaj.workspace.activeCompanyId];
      const subMaj = etatMaj.subscriptionSummary?.subscription || entMaj?.subscription;
      if (!estAbonnementVerrouille(subMaj)) {
        afficherNotification({
          title: v.debloqueSucces,
          variant: 'succes',
        });
      } else {
        afficherNotification({
          title: subMaj?.status === 'en_attente_paiement' ? v.toujoursAttentePaiement : v.toujoursExpire,
          variant: 'info',
        });
      }
    } finally {
      setVerifEnCours(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-8rem)] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-6">
        <div className="flex items-start gap-4">
          <div className="w-11 h-11 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <h1 className="text-xl font-display font-bold text-slate-900 dark:text-slate-100 tracking-tight">
              {estEnAttentePaiement
                ? v.titrePaiementAttente
                : estAnnule
                  ? v.titreAnnule
                  : v.titreExpire}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {t('verrouillageAbonnement.sousTitreDossier', undefined, {
                entreprise: entreprise?.settings.name || 'ClairLivre',
              })}
            </p>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800 py-3.5 text-sm">
          <div className="py-2 sm:py-0 sm:pr-4">
            <dt className="text-xs text-slate-500 dark:text-slate-400">{v.forfaitLabel}</dt>
            <dd className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100 truncate">
              {abonnement?.planNameSnapshot || abonnement?.planCode || '—'}
            </dd>
          </div>
          <div className="py-2 sm:py-0 sm:px-4">
            <dt className="text-xs text-slate-500 dark:text-slate-400">{v.statutLabel}</dt>
            <dd
              className={`mt-0.5 font-semibold ${
                estEnAttentePaiement
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {estEnAttentePaiement
                ? v.statutPaiementAttente
                : estAnnule
                  ? v.statutAnnule
                  : v.statutExpire}
            </dd>
          </div>
          <div className="py-2 sm:py-0 sm:pl-4">
            <dt className="text-xs text-slate-500 dark:text-slate-400">{v.echeanceLabel}</dt>
            <dd className="mt-0.5 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              {dateEcheanceAff}
            </dd>
          </div>
        </dl>

        {dernierPaiementRefuse && (
          <div className="rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 px-4 py-3 text-xs sm:text-sm text-rose-900 dark:text-rose-200 flex items-start gap-2.5 leading-relaxed">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <span>
              {t('verrouillageAbonnement.dernierPaiementRefuse', undefined, {
                ref: dernierPaiementRefuse.transactionReference,
                motif: dernierPaiementRefuse.failureReason || '—',
              })}
            </span>
          </div>
        )}

        <div className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <p>{v.donneesConservees}</p>
        </div>

        {!peutGererFacturation && (
          <div className="rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3 text-xs sm:text-sm text-amber-900 dark:text-amber-200 leading-relaxed">
            {t('verrouillageAbonnement.messageCollaborateur', undefined, {
              role: currentUserRole,
              entreprise: entreprise?.settings.name || 'ClairLivre',
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          {peutGererFacturation && (
            <BoutonPrincipal onClick={() => definirRoute('abonnement')}>
              <CreditCard className="w-4 h-4" />
              {dernierPaiementRefuse
                ? v.reessayerPaiement
                : estEnAttentePaiement
                  ? v.boutonFinaliserPaiement
                  : v.boutonRenouveler}
            </BoutonPrincipal>
          )}
          <BoutonSecondaire onClick={() => void gererVerification()} disabled={verifEnCours}>
            <RefreshCw className={`w-4 h-4 ${verifEnCours ? 'animate-spin' : ''}`} />
            {verifEnCours ? v.verificationEnCours : v.boutonVerifier}
          </BoutonSecondaire>
          {isSuperuser && (
            <BoutonSecondaire onClick={() => definirRoute('admin-plateforme')}>
              <Shield className="w-4 h-4" />
              {v.ouvrirAdminPlateforme}
            </BoutonSecondaire>
          )}
        </div>

        {autresEntreprises.length > 0 && (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {v.changerEntrepriseLabel}
            </p>
            <div className="flex flex-wrap gap-2">
              {autresEntreprises.map((c) => {
                const lockedAutre = estAbonnementVerrouille(c.subscription);
                return (
                  <button
                    key={c.settings.id}
                    type="button"
                    onClick={() => changerEntreprise(c.settings.id)}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Building2 className="w-3.5 h-3.5 text-slate-400" />
                    <span className="truncate max-w-[180px]">{c.settings.name}</span>
                    {lockedAutre && <Lock className="w-3 h-3 text-rose-500" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => definirRoute('profil')}
              className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            >
              <span className="inline-flex items-center gap-1" aria-hidden="true">
                <UserCheck className="w-3.5 h-3.5" />
                <Settings className="w-3 h-3 opacity-80" />
              </span>
              {v.ouvrirProfil}
            </button>
            <button
              type="button"
              onClick={() => definirRoute('aide')}
              className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            >
              <CircleHelp className="w-3.5 h-3.5" />
              {v.ouvrirAide}
            </button>
          </div>
          <button
            type="button"
            onClick={() => definirModaleDeconnexionOuverte(true)}
            className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400 hover:text-rose-700 dark:hover:text-rose-300 font-medium transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            {v.seDeconnecter}
          </button>
        </div>
      </div>
    </div>
  );
}
