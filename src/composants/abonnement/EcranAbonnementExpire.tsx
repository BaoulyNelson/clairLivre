// ============================================================================
// ÉCRAN DE VERROUILLAGE COMPLET À L'ÉCHÉANCE (J+0) — CLAIRLIVRE
// Mise en page plein écran (largeur totale) préservant les données métier.
// ============================================================================

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CircleHelp,
  CreditCard,
  Lock,
  LogOut,
  RefreshCw,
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
import type { StatutPaiementAbonnement } from '../../types/comptabilite';
import { formaterMontant } from '../../utilitaires/monnaie';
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

  const locale =
    langue === 'en' ? 'en-US' : langue === 'es' ? 'es-ES' : langue === 'ht' ? 'fr-HT' : 'fr-FR';

  const formaterDateLocale = (iso?: string | null) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(d);
  };

  const formaterDateCourte = (iso?: string | null) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(d);
  };

  const dateEcheanceIso = obtenirDateEcheanceAbonnement(abonnement);
  const dateEcheanceAff = formaterDateLocale(dateEcheanceIso);

  const cycleLabel =
    abonnement?.billingCycle === 'annuel'
      ? v.cycleAnnuel
      : abonnement?.billingCycle === 'mensuel'
        ? v.cycleMensuel
        : null;

  const derniersPaiements = useMemo(() => paiements.slice(0, 6), [paiements]);

  const obtenirMetaStatutPaiement = (
    statut: StatutPaiementAbonnement
  ): { label: string; classe: string } => {
    switch (statut) {
      case 'REUSSI':
        return { label: v.paiementReussi, classe: 'text-emerald-700 dark:text-emerald-400' };
      case 'EN_ATTENTE':
        return { label: v.paiementEnAttente, classe: 'text-amber-700 dark:text-amber-400' };
      case 'EN_VERIFICATION':
        return { label: v.paiementEnVerification, classe: 'text-sky-700 dark:text-sky-400' };
      case 'ECHOUE':
        return { label: v.paiementEchoue, classe: 'text-rose-700 dark:text-rose-400' };
      case 'REMBOURSE':
        return { label: v.paiementRembourse, classe: 'text-slate-600 dark:text-slate-400' };
      default:
        return { label: statut, classe: 'text-slate-600 dark:text-slate-400' };
    }
  };

  const modulesSuspendus = [
    v.moduleCompta,
    v.moduleVentes,
    v.moduleStocks,
    v.moduleEquipe,
  ];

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
          title:
            subMaj?.status === 'en_attente_paiement'
              ? v.toujoursAttentePaiement
              : v.toujoursExpire,
          variant: 'info',
        });
      }
    } finally {
      setVerifEnCours(false);
    }
  };

  return (
    <div className="w-full space-y-6 pb-4">
      {/* En-tête pleine largeur */}
      <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-start gap-3.5 min-w-0">
          <div
            className={`w-11 h-11 rounded-lg border flex items-center justify-center shrink-0 ${
              estEnAttentePaiement
                ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-900 text-amber-600 dark:text-amber-400'
                : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400'
            }`}
          >
            <Lock className="w-5 h-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-slate-100 tracking-tight">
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

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {peutGererFacturation && (
            <BoutonPrincipal
              onClick={() => definirRoute('abonnement')}
              className="whitespace-nowrap shrink-0"
            >
              <CreditCard className="w-4 h-4" />
              {dernierPaiementRefuse
                ? v.reessayerPaiement
                : estEnAttentePaiement
                  ? v.boutonFinaliserPaiement
                  : v.boutonRenouveler}
            </BoutonPrincipal>
          )}
          <BoutonSecondaire
            onClick={() => void gererVerification()}
            disabled={verifEnCours}
            className="whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${verifEnCours ? 'animate-spin' : ''}`} />
            {verifEnCours ? v.verificationEnCours : v.boutonVerifier}
          </BoutonSecondaire>
          {isSuperuser && (
            <BoutonSecondaire
              onClick={() => definirRoute('admin-plateforme')}
              className="whitespace-nowrap shrink-0"
            >
              <Shield className="w-4 h-4" />
              {v.ouvrirAdminPlateforme}
            </BoutonSecondaire>
          )}
        </div>
      </header>

      {/* Alertes contextuelles pleine largeur */}
      {dernierPaiementRefuse && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 px-4 py-3.5 text-sm text-rose-900 dark:text-rose-200 flex items-start gap-3 leading-relaxed">
          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <span>
            {t('verrouillageAbonnement.dernierPaiementRefuse', undefined, {
              ref: dernierPaiementRefuse.transactionReference,
              motif: dernierPaiementRefuse.failureReason || '—',
            })}
          </span>
        </div>
      )}

      {!peutGererFacturation && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3.5 text-sm text-amber-900 dark:text-amber-200 flex items-start gap-3 leading-relaxed">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <span>
            {t('verrouillageAbonnement.messageCollaborateur', undefined, {
              role: currentUserRole,
              entreprise: entreprise?.settings.name || 'ClairLivre',
            })}
          </span>
        </div>
      )}

      {/* Bandeau de synthèse 4 colonnes pleine largeur */}
      <dl className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="p-5 min-w-0">
          <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {v.dossierLabel}
          </dt>
          <dd className="mt-1.5 text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
            {entreprise?.settings.name || 'ClairLivre'}
          </dd>
        </div>

        <div className="p-5 min-w-0">
          <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {v.forfaitLabel}
          </dt>
          <dd className="mt-1.5 flex items-baseline gap-2 min-w-0">
            <span className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
              {abonnement?.planNameSnapshot || abonnement?.planCode || '—'}
            </span>
            {cycleLabel && (
              <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                · {cycleLabel}
              </span>
            )}
          </dd>
        </div>

        <div className="p-5 min-w-0 sm:border-t xl:border-t-0 border-slate-200 dark:border-slate-800">
          <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {v.statutLabel}
          </dt>
          <dd
            className={`mt-1.5 text-base font-semibold ${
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

        <div className="p-5 min-w-0 sm:border-t xl:border-t-0 border-slate-200 dark:border-slate-800">
          <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {v.echeanceLabel}
          </dt>
          <dd className="mt-1.5 text-base font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
            {dateEcheanceAff}
          </dd>
        </div>
      </dl>

      {/* Grille principale pleine largeur (12 colonnes équilibrées) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Colonne gauche : Protection des données + Modules + Accès maintenus */}
        <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
          <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 flex items-start gap-3.5">
            <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {v.protectionTitre}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">
                {v.donneesConservees}
              </p>
            </div>
          </div>

          <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 space-y-3">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {v.modulesSuspendusTitre}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {v.modulesSuspendusDesc}
              </p>
            </div>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 border-t border-slate-100 dark:border-slate-800/80">
              {modulesSuspendus.map((libelle) => (
                <li
                  key={libelle}
                  className="py-2.5 flex items-center justify-between gap-4 text-sm"
                >
                  <span className="text-slate-700 dark:text-slate-300 min-w-0 truncate">
                    {libelle}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                    {v.statutSuspendu}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="p-5 sm:p-6 mt-auto space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {v.accesMaintenusTitre}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {peutGererFacturation && (
                <button
                  type="button"
                  onClick={() => definirRoute('abonnement')}
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-sm font-medium text-slate-800 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <CreditCard className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span className="truncate">{v.ouvrirFacturation}</span>
                  </span>
                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
                </button>
              )}
              <button
                type="button"
                onClick={() => definirRoute('profil')}
                className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium text-slate-800 dark:text-slate-200 transition-colors"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <UserCheck className="w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400" />
                  <span className="truncate">{v.ouvrirProfil}</span>
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
              </button>
              <button
                type="button"
                onClick={() => definirRoute('aide')}
                className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium text-slate-800 dark:text-slate-200 transition-colors"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <CircleHelp className="w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400" />
                  <span className="truncate">{v.ouvrirAide}</span>
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
              </button>
            </div>
          </div>
        </section>

        {/* Colonne droite : Historique des paiements + Changement de dossier */}
        <section className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
          <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {v.historiquePaiementsTitre}
            </h2>
            {derniersPaiements.length > 0 && (
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                {derniersPaiements.length}
              </span>
            )}
          </div>

          {derniersPaiements.length === 0 ? (
            <div className="p-5 sm:p-6 flex-1 flex flex-col justify-center items-start gap-3">
              <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                {v.historiquePaiementsVide}
              </p>
              {peutGererFacturation && (
                <button
                  type="button"
                  onClick={() => definirRoute('abonnement')}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
                >
                  {v.boutonRenouveler}
                  <ArrowUpRight className="w-4 h-4" />
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 pl-5 sm:pl-6 pr-3">{v.colReference}</th>
                    <th className="py-2.5 px-3 text-right">{v.colMontant}</th>
                    <th className="py-2.5 pl-3 pr-5 sm:pr-6 text-right">{v.colStatut}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                  {derniersPaiements.map((p) => {
                    const meta = obtenirMetaStatutPaiement(p.status);
                    return (
                      <tr
                        key={p.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 pl-5 sm:pl-6 pr-3 min-w-0">
                          <div className="font-mono text-xs text-slate-800 dark:text-slate-200 truncate max-w-[160px]">
                            {p.transactionReference}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                            {formaterDateCourte(p.paidAt || p.createdAt)}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-xs font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {formaterMontant(p.amountCents, p.currency)}
                        </td>
                        <td
                          className={`py-3 pl-3 pr-5 sm:pr-6 text-right text-xs font-medium whitespace-nowrap ${meta.classe}`}
                        >
                          {meta.label}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {autresEntreprises.length > 0 && (
            <div className="p-5 sm:p-6 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {v.changerEntrepriseLabel}
              </p>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {autresEntreprises.map((c) => {
                  const lockedAutre = estAbonnementVerrouille(c.subscription);
                  return (
                    <button
                      key={c.settings.id}
                      type="button"
                      onClick={() => changerEntreprise(c.settings.id)}
                      className="w-full py-2.5 flex items-center justify-between gap-3 text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors text-left"
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <Building2 className="w-4 h-4 text-slate-400 shrink-0" />
                        <span className="truncate">{c.settings.name}</span>
                      </span>
                      {lockedAutre ? (
                        <Lock className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                      ) : (
                        <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Barre d'actions secondaire pleine largeur */}
      <footer className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm">
        <div className="flex flex-wrap items-center gap-5">
          <span className="text-slate-500 dark:text-slate-400">{v.actionsCompteLabel}</span>
          <button
            type="button"
            onClick={() => definirRoute('profil')}
            className="text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 font-medium transition-colors whitespace-nowrap"
          >
            {v.ouvrirProfil}
          </button>
          <button
            type="button"
            onClick={() => definirRoute('aide')}
            className="text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 font-medium transition-colors whitespace-nowrap"
          >
            {v.ouvrirAide}
          </button>
        </div>
        <button
          type="button"
          onClick={() => definirModaleDeconnexionOuverte(true)}
          className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400 hover:text-rose-700 dark:hover:text-rose-300 font-medium transition-colors whitespace-nowrap"
        >
          <LogOut className="w-4 h-4" />
          {v.seDeconnecter}
        </button>
      </footer>
    </div>
  );
}
