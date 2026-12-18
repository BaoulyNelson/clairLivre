// ============================================================================
// PAGE DÉDIÉE DE CRÉATION / RATTACHEMENT D'ENTREPRISE (ONBOARDING COMPTE)
// ============================================================================

import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Globe,
  Landmark,
  MailPlus,
  MapPin,
  Receipt,
  ShieldCheck,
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

function extraireInitiales(nom: string): string {
  const mots = nom.trim().split(/\s+/).filter(Boolean);
  if (mots.length === 0) return 'CL';
  if (mots.length === 1) return mots[0].slice(0, 2).toUpperCase();
  return `${mots[0][0]}${mots[mots.length - 1][0]}`.toUpperCase();
}

export function PageCreationEntreprise() {
  const { langue, dict, t } = utiliserTraduction();
  const {
    currentUserName,
    currentUserAvatarDataUrl,
    currentUserGooglePictureUrl,
    currentUserId,
    workspace,
    pendingInvitations,
    obtenirUtilisateurConnecte,
    creerEntreprise,
    repondreInvitation,
    definirRoute,
  } = utiliserMagasinApplication();

  const utilisateur = obtenirUtilisateurConnecte();
  const utilisateurSansDossier = (workspace.unattachedUsers || []).find(
    (u) => u.id === currentUserId
  );
  const emailActif = utilisateur?.email || utilisateurSansDossier?.email || '';
  const nomActif =
    utilisateur?.name || utilisateurSansDossier?.name || currentUserName || emailActif;
  const avatarActif =
    currentUserAvatarDataUrl || utilisateur?.avatarDataUrl || currentUserGooglePictureUrl || '';

  const packsPays = useMemo(() => listerPacksPays(), []);
  const devisesDisponibles = useMemo(() => listerDevises(), []);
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

  const moisDebutFiscal = useMemo(() => {
    try {
      const locale = langue === 'en' ? 'en-US' : langue === 'es' ? 'es-ES' : 'fr-FR';
      const formatted = new Intl.DateTimeFormat(locale, { month: 'long' }).format(
        new Date(2026, packActuel.fiscalYearStartMonth - 1, 1)
      );
      return formatted.charAt(0).toUpperCase() + formatted.slice(1);
    } catch {
      return `${packActuel.fiscalYearStartMonth}`;
    }
  }, [langue, packActuel.fiscalYearStartMonth]);

  const libelleSecteur = dict.cadre.secteurs[secteur] || secteur;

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
    <div className="w-full space-y-6">
      {/* Bandeau d'accueil pleine largeur */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-1/2 bg-[linear-gradient(to_right,rgba(16,185,129,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(16,185,129,0.06)_1px,transparent_1px)] bg-[size:28px_28px] [mask-image:radial-gradient(ellipse_at_right,#000_18%,transparent_75%)]"
        />
        <div className="relative px-5 py-5 sm:px-8 sm:py-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex items-start gap-4 min-w-0">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:border-emerald-400/20 dark:bg-emerald-500/15 dark:text-emerald-400">
              <Building2 className="h-6 w-6" />
            </div>
            <div className="min-w-0 space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-700 dark:text-emerald-400">
                Initialisation d&apos;espace comptable
              </p>
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                Finalisez votre espace — Créez votre entreprise
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
                {nomActif ? `Bienvenue ${nomActif}. ` : ''}
                Paramétrez votre première société ci-dessous pour générer instantanément votre plan
                comptable, vos journaux et vos règles fiscales, ou acceptez une invitation existante.
              </p>
            </div>
          </div>

          {/* Carte identité connectée compacte */}
          <div className="flex items-center justify-between sm:justify-end gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 px-4 py-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              {avatarActif ? (
                <img
                  src={avatarActif}
                  alt={nomActif}
                  className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 dark:border-slate-700 object-cover"
                />
              ) : (
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                  {extraireInitiales(nomActif || 'CL')}
                </span>
              )}
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100 max-w-[180px] sm:max-w-[220px]">
                  {nomActif || 'Compte connecté'}
                </p>
                {emailActif && (
                  <p className="flex items-center gap-1 truncate text-xs text-slate-500 dark:text-slate-400 max-w-[200px]">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span className="truncate">{emailActif}</span>
                  </p>
                )}
              </div>
            </div>
            <BoutonSecondaire
              onClick={() => definirRoute('profil')}
              className="shrink-0"
            >
              <UserCheck className="w-4 h-4" />
              <span className="hidden sm:inline">Profil</span>
            </BoutonSecondaire>
          </div>
        </div>
      </section>

      {/* Invitations en attente pleine largeur si disponibles */}
      {pendingInvitations.length > 0 && (
        <section className="rounded-2xl border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/30 p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
              <MailPlus className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-display font-bold text-slate-900 dark:text-slate-100">
                Invitations d&apos;entreprise en attente ({pendingInvitations.length})
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                Vous avez été invité à rejoindre un dossier existant. Acceptez une invitation pour accéder directement à son tableau de bord.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {pendingInvitations.map((inv) => {
              const cle = inv.id || inv.code;
              const enCours = invitationEnCoursId === cle;
              return (
                <div
                  key={cle}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-emerald-800/60 shadow-2xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                      {inv.companyName || dict.cadre.entrepriseParDefaut}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Rôle proposé :{' '}
                      <span className="font-medium text-slate-700 dark:text-slate-200">{inv.role}</span>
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
                      {enCours ? 'Validation...' : 'Rejoindre'}
                    </BoutonPrincipal>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Espace principal 12 colonnes occupant toute la largeur restante */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Colonne gauche : Formulaire complet multi-sections (8/12) */}
        <section className="xl:col-span-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
          <div className="px-6 py-5 sm:px-8 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
                {dict.cadre.modaleEntTitre}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                {dict.cadre.modaleEntSousTitre}
              </p>
            </div>
            <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
              {packActuel.accountingStandard} · {devise}
            </span>
          </div>

          <form onSubmit={soumettreCreation}>
            <div className="p-6 sm:p-8 space-y-8">
              {erreur && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs sm:text-sm text-rose-700 dark:text-rose-200"
                >
                  {erreur}
                </div>
              )}

              {/* Section 01 : Identité & activité */}
              <div className="space-y-5">
                <div className="flex items-center gap-2.5 border-b border-slate-100 dark:border-slate-800/80 pb-2.5">
                  <span className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    01
                  </span>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Identité &amp; secteur d&apos;activité
                  </h3>
                </div>

                <div>
                  <label
                    htmlFor="onb-company-name"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {dict.cadre.raisonSocialeLabel}
                  </label>
                  <div className="relative">
                    <Building2
                      className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      id="onb-company-name"
                      type="text"
                      required
                      autoFocus
                      disabled={creationEnCours}
                      value={nomSociete}
                      onChange={(e) => setNomSociete(e.target.value)}
                      placeholder={dict.cadre.raisonSocialePlaceholder}
                      className="w-full pl-10 pr-4 py-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition-colors"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="onb-sector"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {dict.cadre.secteurLabel}
                    </label>
                    <select
                      id="onb-sector"
                      disabled={creationEnCours}
                      value={secteur}
                      onChange={(e) => setSecteur(e.target.value as ParametresEntreprise['sector'])}
                      className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                    >
                      <option value="commerce">{dict.cadre.secteurs.commerce}</option>
                      <option value="services">{dict.cadre.secteurs.services}</option>
                      <option value="ong">{dict.cadre.secteurs.ong}</option>
                      <option value="ecole">{dict.cadre.secteurs.ecole}</option>
                      <option value="construction">{dict.cadre.secteurs.construction}</option>
                      <option value="restaurant">{dict.cadre.secteurs.restaurant}</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="onb-nif"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {t('cadre.idFiscalLabel', undefined, { label: packActuel.taxIdLabel })}
                    </label>
                    <input
                      id="onb-nif"
                      type="text"
                      disabled={creationEnCours}
                      value={nif}
                      onChange={(e) => setNif(e.target.value)}
                      placeholder={packActuel.taxIdPlaceholder}
                      className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                    />
                  </div>
                </div>
              </div>

              {/* Section 02 : Référentiel comptable & localisation */}
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800/80 pb-2.5">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      02
                    </span>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Référentiel comptable, fiscalité &amp; devise
                    </h3>
                  </div>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Sélectionnez un pack régional ou ajustez manuellement
                  </span>
                </div>

                {/* Grille interactive des packs pays */}
                <div>
                  <label
                    htmlFor="onb-country-pack"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2"
                  >
                    {dict.cadre.profilPaysLabel}
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 mb-3">
                    {packsPays.map((pack) => {
                      const actif = pack.code === packCode;
                      return (
                        <button
                          key={pack.code}
                          type="button"
                          disabled={creationEnCours}
                          onClick={() => appliquerPackPays(pack.code)}
                          className={`group text-left rounded-xl border p-3 transition-all cursor-pointer ${
                            actif
                              ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-600/20 dark:border-emerald-500 dark:bg-emerald-950/40'
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/50 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-white dark:hover:bg-slate-900'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {pack.countryName}
                            </span>
                            {actif ? (
                              <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                                <Check className="h-2.5 w-2.5 stroke-[3]" />
                              </span>
                            ) : (
                              <span className="font-mono text-[10px] font-medium text-slate-400 dark:text-slate-500">
                                {pack.primaryCurrency}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="truncate font-mono">{pack.accountingStandard}</span>
                            <span className="shrink-0">
                              {pack.indirectTaxName} · {pack.taxAuthorityName}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Select synchronisé pour accessibilité et sélection rapide */}
                  <select
                    id="onb-country-pack"
                    disabled={creationEnCours}
                    value={packCode}
                    onChange={(e) => appliquerPackPays(e.target.value as CodePackPays)}
                    className="sr-only"
                  >
                    {packsPays.map((pack) => (
                      <option key={pack.code} value={pack.code}>
                        {pack.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label
                      htmlFor="onb-country"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {dict.cadre.paysLabel}
                    </label>
                    <div className="relative">
                      <Globe
                        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        id="onb-country"
                        type="text"
                        disabled={creationEnCours}
                        value={pays}
                        onChange={(e) => setPays(e.target.value)}
                        className="w-full pl-9 pr-3 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="onb-city"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {dict.cadre.villeLabel}
                    </label>
                    <div className="relative">
                      <MapPin
                        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        id="onb-city"
                        type="text"
                        disabled={creationEnCours}
                        value={ville}
                        onChange={(e) => setVille(e.target.value)}
                        placeholder={packActuel.defaultCity}
                        className="w-full pl-9 pr-3 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="onb-currency"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {dict.cadre.devisePrincipaleLabel}
                    </label>
                    <select
                      id="onb-currency"
                      disabled={creationEnCours}
                      value={devise}
                      onChange={(e) => setDevise(e.target.value as CodeDevise)}
                      className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                    >
                      {devisesDisponibles.map((d) => (
                        <option key={d.code} value={d.code}>
                          {d.code} —{' '}
                          {langue === 'en'
                            ? d.nameEn
                            : langue === 'es'
                              ? d.nameEs
                              : langue === 'ht'
                                ? d.nameHt
                                : d.nameFr}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* Pied de formulaire avec résumé dynamique + CTA principal */}
            <div className="px-6 py-4 sm:px-8 bg-slate-50/80 dark:bg-slate-950/60 border-t border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Norme <span className="font-semibold text-slate-800 dark:text-slate-200">{packActuel.accountingStandard}</span>,
                exercice dès <span className="font-semibold text-slate-800 dark:text-slate-200">{moisDebutFiscal}</span> et{' '}
                <span className="tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                  {packActuel.defaultTaxRates.length}
                </span>{' '}
                taux fiscaux initialisés automatiquement.
              </p>
              <BoutonPrincipal
                type="submit"
                disabled={creationEnCours}
                className="sm:px-5 sm:py-2.5 shrink-0"
              >
                <span>{creationEnCours ? dict.cadre.creationEnCours : dict.cadre.creerEntrepriseBtn}</span>
                <ArrowRight className="w-4 h-4" />
              </BoutonPrincipal>
            </div>
          </form>
        </section>

        {/* Colonne droite : Aperçu en direct du dossier & provisionnement (4/12) */}
        <aside className="xl:col-span-4 space-y-5 xl:sticky xl:top-20">
          {/* Aperçu en direct du dossier */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-emerald-700 dark:text-emerald-400">
                Aperçu du dossier comptable
              </p>
              <h3 className="mt-1 font-display text-base font-bold text-slate-900 dark:text-white break-words">
                {nomSociete.trim() || 'Nouvelle entreprise'}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {[ville.trim() || packActuel.defaultCity, pays.trim() || packActuel.countryName, libelleSecteur]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Référentiel</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-white">
                    {packActuel.accountingStandard}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Devise principale</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                    {devise}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Exercice fiscal</div>
                  <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-white">
                    {moisDebutFiscal}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Format &amp; fuseau</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 dark:text-white tabular-nums">
                    {packActuel.dateFormat}
                  </div>
                </div>
              </div>

              {/* Taxes par défaut du pack */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                  <span>Taxes préconfigurées ({packActuel.taxAuthorityName})</span>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                    {packActuel.defaultTaxRates.length} taux
                  </span>
                </div>
                <ul className="space-y-1.5">
                  {packActuel.defaultTaxRates.slice(0, 4).map((taxe) => (
                    <li
                      key={taxe.id}
                      className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400"
                    >
                      <span className="truncate">{taxe.name}</span>
                      <span className="font-mono font-medium text-slate-800 dark:text-slate-200 tabular-nums shrink-0">
                        {taxe.ratePercent}%
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Paie & devises secondaires */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Paie &amp; retenues</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200 text-right">
                    {packActuel.payrollRules.employeeSocialLabel} · {packActuel.payrollRules.incomeTaxLabel}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Devises secondaires</span>
                  <span className="font-mono text-slate-800 dark:text-slate-200">
                    {packActuel.secondaryCurrencies.filter((c) => c !== devise).join(', ') || '—'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Ce qui est généré automatiquement */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs space-y-3.5">
            <h4 className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              Provisionnement automatique
            </h4>
            <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
              <li className="flex items-start gap-2.5">
                <BookOpen className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
                <span>
                  Plan comptable <strong className="text-slate-900 dark:text-white">{packActuel.accountingStandard}</strong> et journaux (Ventes, Achats, Banque, Caisse, OD)
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <Calendar className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
                <span>
                  Exercice fiscal débutant en <strong className="text-slate-900 dark:text-white">{moisDebutFiscal}</strong> avec périodes mensuelles ouvertes
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <Landmark className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
                <span>
                  Trésorerie initiale ({packActuel.defaultBankName}) et caisse en <strong className="text-slate-900 dark:text-white">{devise}</strong>
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <Receipt className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
                <span>
                  Facturation, paie et déclarations {packActuel.indirectTaxName} / {packActuel.taxAuthorityName} prêtes à l&apos;emploi
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
                <span>
                  Dossier isolé multi-tenant avec accès complet <strong className="text-slate-900 dark:text-white">Propriétaire</strong>
                </span>
              </li>
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
