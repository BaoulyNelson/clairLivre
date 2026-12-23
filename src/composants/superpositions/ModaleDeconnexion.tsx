// ============================================================================
// MODALE DE CONFIRMATION DE DÉCONNEXION — CLAIRLIVRE
// ============================================================================

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Download,
  LogOut,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { serviceDonnees } from '../../services/serviceDonnees';
import { utiliserTraduction } from '../../traductions';
import { telechargerBlob } from '../../utilitaires/exportations';
import { formaterDateFr } from '../../utilitaires/monnaie';
import { AvatarUtilisateur, BoutonSecondaire } from '../interface/ComposantsCommuns';

export function ModaleDeconnexion() {
  const { dict } = utiliserTraduction();
  const {
    workspace,
    logoutModalOpen,
    definirModaleDeconnexionOuverte,
    obtenirUtilisateurConnecte,
    currentUserId,
    currentUserName,
    currentUserRole,
    currentUserAvatarDataUrl,
    currentUserGooglePictureUrl,
    isSuperuser,
    attachedCompaniesCount,
    definirRoute,
    marquerSauvegardeTelechargee,
    afficherNotification,
    seDeconnecter,
  } = utiliserMagasinApplication();

  const [deconnexionEnCours, setDeconnexionEnCours] = useState(false);
  const entreprise = workspace.companies[workspace.activeCompanyId];

  useEffect(() => {
    if (!logoutModalOpen) return;
    setDeconnexionEnCours(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        definirModaleDeconnexionOuverte(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [logoutModalOpen, definirModaleDeconnexionOuverte]);

  if (!logoutModalOpen) return null;

  const estSuperuserSansDossier = isSuperuser && attachedCompaniesCount === 0;
  const utilisateur = estSuperuserSansDossier ? undefined : obtenirUtilisateurConnecte();
  const superuser = isSuperuser
    ? (workspace.platformSuperusers || []).find((u) => u.id === currentUserId)
    : undefined;
  const nomAffiche = utilisateur?.name || superuser?.name || currentUserName;
  const roleAffiche = utilisateur?.role || superuser?.role || currentUserRole;
  const emailAffiche = utilisateur?.email || superuser?.email;
  const avatarAffiche =
    utilisateur?.avatarDataUrl ||
    superuser?.avatarDataUrl ||
    currentUserAvatarDataUrl ||
    currentUserGooglePictureUrl ||
    '';
  const txBancairesEnAttente = estSuperuserSansDossier
    ? 0
    : entreprise?.bankTransactions.filter((t) => t.status === 'à_catégoriser').length || 0;

  const exporterCopieSecurite = () => {
    const json = serviceDonnees.exporterSauvegardeJson(workspace);
    const blob = new Blob([json], { type: 'application/json' });
    telechargerBlob(blob, `clairlivre_sauvegarde_${new Date().toISOString().slice(0, 10)}.json`);
    marquerSauvegardeTelechargee();
    afficherNotification({
      title: dict.deconnexion.toastTitre,
      description: dict.deconnexion.toastDesc,
      variant: 'succes',
    });
  };

  const confirmerDeconnexion = async () => {
    if (deconnexionEnCours) return;
    setDeconnexionEnCours(true);
    try {
      await seDeconnecter();
    } finally {
      setDeconnexionEnCours(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-[2px] overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="titre-modale-deconnexion"
      onClick={() => definirModaleDeconnexionOuverte(false)}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* En-tête */}
        <div className="px-6 pt-6 pb-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/70 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
              <LogOut className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="titre-modale-deconnexion"
                className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100"
              >
                {dict.deconnexion.titre}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {dict.deconnexion.sousTitre}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => definirModaleDeconnexionOuverte(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label={dict.actions.fermer}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Corps informatif */}
        <div className="px-6 py-5 space-y-5">
          {/* Session active */}
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-3 min-w-0">
              <AvatarUtilisateur
                name={nomAffiche}
                avatarDataUrl={avatarAffiche}
                size="md"
              />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {nomAffiche}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {(dict.roles as Record<string, string>)[roleAffiche] || roleAffiche}
                  {emailAffiche ? ` · ${emailAffiche}` : ''}
                </div>
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-[11px] text-slate-400 dark:text-slate-500">
                {estSuperuserSansDossier ? dict.deconnexion.espaceActif : dict.deconnexion.entrepriseActive}
              </div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 max-w-[160px] truncate">
                {estSuperuserSansDossier
                  ? dict.deconnexion.consolePlateforme
                  : entreprise?.settings.name || dict.deconnexion.aucuneEntreprise}
              </div>
            </div>
          </div>

          {/* État des données et de l'intégrité */}
          <div className="space-y-3 text-xs">
            <div className="flex items-start gap-2.5 text-slate-700 dark:text-slate-300">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {estSuperuserSansDossier
                    ? dict.deconnexion.plateformePersistee
                    : entreprise
                      ? dict.deconnexion.donneesPersistees
                      : dict.deconnexion.comptePersiste}
                </span>
                <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                  {estSuperuserSansDossier ? (
                    <>
                      <span className="font-mono tabular-nums">
                        {Object.keys(workspace.companies || {}).length}
                      </span>{' '}
                      {dict.deconnexion.entreprisesSupervisees}
                    </>
                  ) : !entreprise ? (
                    dict.deconnexion.aucuneEntrepriseLiee
                  ) : (
                    <>
                      <span className="font-mono tabular-nums">{entreprise.journalEntries.length}</span>{' '}
                      {dict.deconnexion.ecrituresScellees}
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="text-slate-500 dark:text-slate-400">
                {dict.deconnexion.derniereSauvegarde}{' '}
                <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                  {workspace.lastBackupAt ? formaterDateFr(workspace.lastBackupAt) : dict.deconnexion.jamaisExportee}
                </span>
              </div>
              <button
                type="button"
                onClick={exporterCopieSecurite}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> {dict.deconnexion.exporterJson}
              </button>
            </div>

            {txBancairesEnAttente > 0 && (
              <div className="flex items-start gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-amber-800 dark:text-amber-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  <strong className="font-mono tabular-nums">{txBancairesEnAttente}</strong>{' '}
                  {dict.deconnexion.txRestantes}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Pied d'actions */}
        <div className="px-6 py-4 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              definirModaleDeconnexionOuverte(false);
              definirRoute('profil');
            }}
            className="inline-flex items-center justify-center sm:justify-start gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <UserCheck className="w-3.5 h-3.5" />{' '}
            {estSuperuserSansDossier || !entreprise
              ? dict.deconnexion.monProfilPhoto
              : dict.deconnexion.changerUtilisateur}
          </button>

          <div className="flex items-center justify-end gap-2">
            <BoutonSecondaire onClick={() => definirModaleDeconnexionOuverte(false)}>
              {dict.deconnexion.resterConnecte}
            </BoutonSecondaire>
            <button
              type="button"
              disabled={deconnexionEnCours}
              onClick={confirmerDeconnexion}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              {deconnexionEnCours ? dict.deconnexion.fermeture : dict.deconnexion.seDeconnecter}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
