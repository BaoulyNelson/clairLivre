// ============================================================================
// MODALE BLOQUANTE DE RENOUVELLEMENT OBLIGATOIRE DE MOT DE PASSE — CLAIRLIVRE
// Affichée lorsque mustChangePassword === true après attribution d'un mot de
// passe temporaire par un administrateur.
// ============================================================================

import React, { useEffect, useState } from 'react';
import { KeyRound, LogOut, ShieldAlert } from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { utiliserTraduction } from '../../traductions';
import { evaluerRobustesseMotDePasse } from '../../utilitaires/validationMotDePasse';
import { ChampMotDePasse } from '../interface/ChampMotDePasse';
import { BoutonPrincipal } from '../interface/ComposantsCommuns';
import { IndicateurRobustesseMotDePasse } from '../interface/IndicateurRobustesseMotDePasse';

export function ModaleChangementMotDePasseRequis() {
  const { dict } = utiliserTraduction();
  const {
    workspace,
    isAuthenticated,
    mustChangePassword,
    isSuperuser,
    attachedCompaniesCount,
    currentUserId,
    obtenirUtilisateurConnecte,
    definirMotDePasse,
    seDeconnecter,
  } = utiliserMagasinApplication();

  const [motDePasseActuel, setMotDePasseActuel] = useState('');
  const [nouveauMotDePasse, setNouveauMotDePasse] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoiEnCours, setEnvoiEnCours] = useState(false);

  const utilisateur = obtenirUtilisateurConnecte();
  const superuser = isSuperuser
    ? (workspace.platformSuperusers || []).find((su) => su.id === currentUserId)
    : undefined;
  const estSuperuserSansDossier = isSuperuser && attachedCompaniesCount === 0;
  const compte = estSuperuserSansDossier ? superuser : utilisateur || superuser;

  const aMotDePasseActuel = compte?.hasUsablePassword ?? true;

  useEffect(() => {
    if (!mustChangePassword) return;
    setMotDePasseActuel('');
    setNouveauMotDePasse('');
    setConfirmation('');
    setErreur(null);
  }, [mustChangePassword, currentUserId]);

  if (!isAuthenticated || !mustChangePassword) return null;

  const evalMdp = evaluerRobustesseMotDePasse(nouveauMotDePasse, {
    email: compte?.email,
    username: compte?.username,
    fullName: compte?.name,
  });

  const gererSoumission = async (e: React.FormEvent) => {
    e.preventDefault();
    setErreur(null);

    if (aMotDePasseActuel && !motDePasseActuel) {
      setErreur(dict.mdpRequis.errActuelRequis);
      return;
    }
    if (!evalMdp.valide) {
      setErreur(evalMdp.erreurs[0] || dict.mdpRequis.errFaible);
      return;
    }
    if (nouveauMotDePasse !== confirmation) {
      setErreur(dict.mdpRequis.errConfirmation);
      return;
    }
    if (aMotDePasseActuel && motDePasseActuel === nouveauMotDePasse) {
      setErreur(dict.mdpRequis.errIdentique);
      return;
    }

    setEnvoiEnCours(true);
    try {
      const res = await definirMotDePasse({
        currentPassword: aMotDePasseActuel ? motDePasseActuel : undefined,
        newPassword: nouveauMotDePasse,
        revokeOtherSessions: true,
      });
      if (!res.ok) {
        setErreur(res.error || dict.mdpRequis.errMaj);
      }
    } finally {
      setEnvoiEnCours(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="titre-mdp-requis"
    >
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden my-auto">
        <div className="px-6 pt-6 pb-4 border-b border-slate-200 dark:border-slate-800 flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900/70 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h2
              id="titre-mdp-requis"
              className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100"
            >
              {dict.mdpRequis.titre}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {dict.mdpRequis.descDebut}
              {compte?.email ? ` (${compte.email})` : ''}
              {dict.mdpRequis.descFin}
            </p>
          </div>
        </div>

        <form onSubmit={gererSoumission} className="px-6 py-5 space-y-4">
          {aMotDePasseActuel && (
            <div>
              <label htmlFor="req-mdp-actuel" className="block text-xs font-semibold mb-1">
                {dict.mdpRequis.actuelLabel}
              </label>
              <ChampMotDePasse
                id="req-mdp-actuel"
                autoComplete="current-password"
                required
                autoFocus
                value={motDePasseActuel}
                onChange={(e) => setMotDePasseActuel(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          )}

          <div>
            <label htmlFor="req-mdp-nouveau" className="block text-xs font-semibold mb-1">
              {dict.mdpRequis.nouveauLabel}
            </label>
            <ChampMotDePasse
              id="req-mdp-nouveau"
              autoComplete="new-password"
              required
              minLength={8}
              value={nouveauMotDePasse}
              onChange={(e) => setNouveauMotDePasse(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div>
            <label htmlFor="req-mdp-confirm" className="block text-xs font-semibold mb-1">
              {dict.mdpRequis.confirmerLabel}
            </label>
            <ChampMotDePasse
              id="req-mdp-confirm"
              autoComplete="new-password"
              required
              minLength={8}
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <IndicateurRobustesseMotDePasse
            password={nouveauMotDePasse}
            confirmation={confirmation}
            email={compte?.email}
            username={compte?.username}
            fullName={compte?.name}
          />

          {erreur && (
            <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
              {erreur}
            </div>
          )}

          <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => void seDeconnecter()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> {dict.mdpRequis.seDeconnecter}
            </button>
            <BoutonPrincipal type="submit" disabled={envoiEnCours || !evalMdp.valide}>
              <KeyRound className="w-4 h-4" />
              {envoiEnCours ? dict.mdpRequis.enregistrement : dict.mdpRequis.enregistrerContinuer}
            </BoutonPrincipal>
          </div>
        </form>
      </div>
    </div>
  );
}
