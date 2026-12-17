// ============================================================================
// PAGE DÉDIÉE DE CRÉATION / RATTACHEMENT D'ENTREPRISE (ONBOARDING COMPTE)
// ============================================================================

import React, { useState } from 'react';
import {
  Building2,
  CheckCircle2,
  LogOut,
  MailPlus,
  Plus,
  Settings,
  UserCheck,
} from 'lucide-react';
import { listerDevises } from '../../configuration/devises';
import { listerPacksPays, obtenirPackPays, type CodePackPays } from '../../configuration/packsPays';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { utiliserTraduction } from '../../traductions';
import type { CodeDevise, ParametresEntreprise } from '../../types/comptabilite';
import {
  BoutonPrincipal,
  BoutonSecondaire,
} from '../interface/ComposantsCommuns';

export function PageCreationEntreprise() {
  const { langue, dict, t } = utiliserTraduction();
  const {
    currentUserName,
    currentUserId,
    workspace,
    pendingInvitations,
    obtenirUtilisateurConnecte,
    creerEntreprise,
    repondreInvitation,
    definirRoute,
    definirModaleDeconnexionOuverte,
  } = utiliserMagasinApplication();

  const utilisateur = obtenirUtilisateurConnecte();
  const utilisateurSansDossier = (workspace.unattachedUsers || []).find(
    (u) => u.id === currentUserId
  );
  const emailActif = utilisateur?.email || utilisateurSansDossier?.email || '';
  const nomActif = utilisateur?.name || utilisateurSansDossier?.name || currentUserName || emailActif;

  const packsPays = listerPacksPays();
  const packDefaut = packsPays[0];

  const [nomSociete, setNomSociete] = useState('');
  const [packCode, setPackCode] = useState<CodePackPays>(packDefaut.code);
  const [secteur, setSecteur] = useState<ParametresEntreprise['sector']>('commerce');
  const [pays, setPays] = useState(packDefaut.countryName);
  const [devise, setDevise] = useState<CodeDevise>(packDefaut.primaryCurrency);
  const [ville, setVille] = useState(packDefaut.defaultCity);
  const [nif, setNif] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [creationEnCours, setCreationEnCours] = useState(false);
  const [invitationEnCoursId, setInvitationEnCoursId] = useState<string | null>(null);

  const packActuel = obtenirPackPays(packCode);

  const appliquerPackPays = (nouveauCode: CodePackPays) => {
    const pack = obtenirPackPays(nouveauCode);
    setPackCode(nouveauCode);
    setPays(pack.countryName);
    setDevise(pack.primaryCurrency);
    setVille(pack.defaultCity);
  };

  const soumettreCreation = async (e: React.FormEvent) => {
    e.preventDefault();
    setErreur(null);
    const nomNet = nomSociete.trim();
    if (nomNet.length < 2) {
      setErreur('Veuillez saisir la raison sociale de votre entreprise (au moins 2 caractères).');
      return;
    }
    setCreationEnCours(true);
    try {
      const res = await creerEntreprise({
        name: nomNet,
        sector: secteur,
        country: pays.trim() || packActuel.countryName,
        countryCode: packActuel.countryCode,
        locale: packActuel.defaultLocale,
        timezone: packActuel.defaultTimezone,
        dateFormat: packActuel.dateFormat,
        countryPackCode: packActuel.code,
        accountingStandard: packActuel.accountingStandard,
        taxIdLabel: packActuel.taxIdLabel,
        indirectTaxLabel: packActuel.indirectTaxName,
        taxAuthorityName: packActuel.taxAuthorityName,
        fiscalYearStartMonth: packActuel.fiscalYearStartMonth,
        city: ville.trim() || packActuel.defaultCity,
        primaryCurrency: devise,
        nif: nif.trim(),
      });
      if (!res.ok) {
        setErreur(res.error || "Impossible de créer l'entreprise.");
      }
    } finally {
      setCreationEnCours(false);
    }
  };

  const gererReponseInvitation = async (identifiant: string, action: 'accepter' | 'refuser') => {
    setInvitationEnCoursId(identifiant);
    setErreur(null);
    try {
      await repondreInvitation(identifiant, action);
    } finally {
      setInvitationEnCoursId(null);
    }
  };

  return (
    <div className="max-w-3xl mx-auto py-6 sm:py-10 px-2 sm:px-4 space-y-6">
      {/* En-tête d'accueil onboarding */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Building2 className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-display font-bold text-slate-900 dark:text-slate-100">
                  Finalisez votre espace — Créez votre entreprise
                </h1>
                {emailActif && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/80">
                    <CheckCircle2 className="w-3 h-3" />
                    {emailActif}
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {nomActif ? `Bienvenue ${nomActif}. ` : ''}
                Votre compte est connecté, mais aucune entreprise n&apos;y est encore rattachée. Créez votre premier dossier ci-dessous ou acceptez une invitation en attente pour accéder à votre tableau de bord.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <BoutonSecondaire onClick={() => definirRoute('profil')}>
              <span className="inline-flex items-center gap-1" aria-hidden="true">
                <UserCheck className="w-4 h-4" />
                <Settings className="w-3.5 h-3.5 opacity-80" />
              </span>
              Mon profil
            </BoutonSecondaire>
            <BoutonSecondaire onClick={() => definirModaleDeconnexionOuverte(true)}>
              <LogOut className="w-4 h-4" /> Se déconnecter
            </BoutonSecondaire>
          </div>
        </div>
      </div>

      {/* Invitations en attente si l'utilisateur a déjà été invité dans une entreprise */}
      {pendingInvitations.length > 0 && (
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/30 p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <MailPlus className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <div>
              <h2 className="text-sm sm:text-base font-display font-bold text-slate-900 dark:text-slate-100">
                Invitations d&apos;entreprise en attente ({pendingInvitations.length})
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Vous avez été invité à rejoindre une entreprise existante. Acceptez une invitation pour y accéder immédiatement.
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            {pendingInvitations.map((inv) => {
              const cle = inv.id || inv.code;
              const enCours = invitationEnCoursId === cle;
              return (
                <div
                  key={cle}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-emerald-800/60"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                      {inv.companyName || dict.cadre.entrepriseParDefaut}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Rôle proposé : <span className="font-medium text-slate-700 dark:text-slate-200">{inv.role}</span>
                      {inv.invitedByName ? ` · Invité par ${inv.invitedByName}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <BoutonSecondaire
                      disabled={enCours}
                      onClick={() => void gererReponseInvitation(cle, 'refuser')}
                    >
                      Refuser
                    </BoutonSecondaire>
                    <BoutonPrincipal
                      disabled={enCours}
                      onClick={() => void gererReponseInvitation(cle, 'accepter')}
                    >
                      {enCours ? 'Validation...' : 'Rejoindre cette entreprise'}
                    </BoutonPrincipal>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Formulaire de création d'entreprise */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm">
        <div className="mb-5 pb-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base sm:text-lg font-display font-bold text-slate-900 dark:text-slate-100">
            {dict.cadre.modaleEntTitre}
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {dict.cadre.modaleEntSousTitre}
          </p>
        </div>

        <form onSubmit={soumettreCreation} className="space-y-4">
          {erreur && (
            <div
              role="alert"
              className="p-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-200"
            >
              {erreur}
            </div>
          )}

          <div>
            <label htmlFor="onb-company-name" className="block text-xs font-semibold mb-1">
              {dict.cadre.raisonSocialeLabel}
            </label>
            <input
              id="onb-company-name"
              type="text"
              required
              autoFocus
              disabled={creationEnCours}
              value={nomSociete}
              onChange={(e) => setNomSociete(e.target.value)}
              placeholder={dict.cadre.raisonSocialePlaceholder}
              className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="onb-country-pack" className="block text-xs font-semibold mb-1">
                {dict.cadre.profilPaysLabel}
              </label>
              <select
                id="onb-country-pack"
                disabled={creationEnCours}
                value={packCode}
                onChange={(e) => appliquerPackPays(e.target.value as CodePackPays)}
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {packsPays.map((pack) => (
                  <option key={pack.code} value={pack.code}>
                    {pack.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="onb-sector" className="block text-xs font-semibold mb-1">
                {dict.cadre.secteurLabel}
              </label>
              <select
                id="onb-sector"
                disabled={creationEnCours}
                value={secteur}
                onChange={(e) => setSecteur(e.target.value as ParametresEntreprise['sector'])}
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                <option value="commerce">{dict.cadre.secteurs.commerce}</option>
                <option value="services">{dict.cadre.secteurs.services}</option>
                <option value="ong">{dict.cadre.secteurs.ong}</option>
                <option value="ecole">{dict.cadre.secteurs.ecole}</option>
                <option value="construction">{dict.cadre.secteurs.construction}</option>
                <option value="restaurant">{dict.cadre.secteurs.restaurant}</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="onb-country" className="block text-xs font-semibold mb-1">
                {dict.cadre.paysLabel}
              </label>
              <input
                id="onb-country"
                type="text"
                disabled={creationEnCours}
                value={pays}
                onChange={(e) => setPays(e.target.value)}
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="onb-currency" className="block text-xs font-semibold mb-1">
                {dict.cadre.devisePrincipaleLabel}
              </label>
              <select
                id="onb-currency"
                disabled={creationEnCours}
                value={devise}
                onChange={(e) => setDevise(e.target.value as CodeDevise)}
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {listerDevises().map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.code} — {langue === 'en' ? d.nameEn : langue === 'es' ? d.nameEs : langue === 'ht' ? d.nameHt : d.nameFr}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="onb-city" className="block text-xs font-semibold mb-1">
                {dict.cadre.villeLabel}
              </label>
              <input
                id="onb-city"
                type="text"
                disabled={creationEnCours}
                value={ville}
                onChange={(e) => setVille(e.target.value)}
                placeholder={packActuel.defaultCity}
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="onb-nif" className="block text-xs font-semibold mb-1">
                {t('cadre.idFiscalLabel', undefined, { label: packActuel.taxIdLabel })}
              </label>
              <input
                id="onb-nif"
                type="text"
                disabled={creationEnCours}
                value={nif}
                onChange={(e) => setNif(e.target.value)}
                placeholder={packActuel.taxIdPlaceholder}
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="pt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Plan comptable ({packActuel.accountingStandard}) et exercices initialisés automatiquement.
            </span>
            <BoutonPrincipal type="submit" disabled={creationEnCours}>
              <Plus className="w-4 h-4" />
              {creationEnCours ? dict.cadre.creationEnCours : dict.cadre.creerEntrepriseBtn}
            </BoutonPrincipal>
          </div>
        </form>
      </div>
    </div>
  );
}
