// ============================================================================
// ASSISTANT MULTI-ÉTAPES DE CRÉATION / RATTACHEMENT D'ENTREPRISE (ONBOARDING)
// ============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Globe,
  GraduationCap,
  HardHat,
  HeartHandshake,
  Mail,
  MailPlus,
  MapPin,
  ShieldCheck,
  Store,
  UserCheck,
  UtensilsCrossed,
} from 'lucide-react';
import { listerDevises } from '../../configuration/devises';
import { listerPacksPays, obtenirPackPays, type CodePackPays } from '../../configuration/packsPays';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { utiliserTraduction } from '../../traductions';
import type {
  CodeDevise,
  FrequenceFacturation,
  ModaliteSouscription,
  ParametresEntreprise,
} from '../../types/comptabilite';
import { SelecteurForfaitSouscription } from '../abonnement/SelecteurForfaitSouscription';
import { BoutonPrincipal, BoutonSecondaire } from '../interface/ComposantsCommuns';

type NumeroEtape = 1 | 2 | 3 | 4 | 5;

const TOTAL_ETAPES = 5;

const CLASSES_LARGEUR_PROGRESSION: Record<NumeroEtape, string> = {
  1: 'w-1/5',
  2: 'w-2/5',
  3: 'w-3/5',
  4: 'w-4/5',
  5: 'w-full',
};

const SECTEURS_CONFIG: {
  id: ParametresEntreprise['sector'];
  icon: React.ComponentType<{ className?: string }>;
  hint: string;
}[] = [
  { id: 'commerce', icon: Store, hint: 'Boutique, gros, distribution, caisse POS' },
  { id: 'services', icon: Briefcase, hint: 'Cabinet, agence, conseil, freelance' },
  { id: 'ong', icon: HeartHandshake, hint: 'Association, fondation, projets subventionnés' },
  { id: 'ecole', icon: GraduationCap, hint: 'Frais de scolarité, classes, bourses' },
  { id: 'construction', icon: HardHat, hint: 'Chantiers, devis d’ouvrage, sous-traitance' },
  { id: 'restaurant', icon: UtensilsCrossed, hint: 'Restauration, café, hôtel, bar' },
];

const METADONNEES_ETAPES: {
  numero: NumeroEtape;
  libelleCourt: string;
  titre: string;
  sousTitre: string;
}[] = [
  {
    numero: 1,
    libelleCourt: 'Entreprise',
    titre: 'Comment s’appelle votre entreprise ?',
    sousTitre:
      'Commençons par le nom officiel de votre société. Vous pourrez le modifier à tout moment dans les paramètres.',
  },
  {
    numero: 2,
    libelleCourt: 'Activité',
    titre: 'Quel est votre secteur d’activité principal ?',
    sousTitre:
      'Nous adaptons automatiquement vos catégories, vos libellés et votre tableau de bord à votre métier.',
  },
  {
    numero: 3,
    libelleCourt: 'Pays & norme',
    titre: 'Où est basée votre entreprise ?',
    sousTitre:
      'Choisissez votre pack régional pour préconfigurer le plan comptable, les taxes et la devise principale.',
  },
  {
    numero: 4,
    libelleCourt: 'Forfait',
    titre: 'Quelle formule souhaitez-vous choisir ?',
    sousTitre:
      'Comparez les formules et choisissez celle qui convient à votre entreprise. Aucun forfait ne sera sélectionné à votre place.',
  },
  {
    numero: 5,
    libelleCourt: 'Validation',
    titre: 'Dernière vérification avant l’ouverture',
    sousTitre:
      'Ajoutez votre identifiant fiscal si vous l’avez sous la main, puis lancez votre espace comptable.',
  },
];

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
    chargerPlansPublics,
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
  const prenomActif = nomActif.trim().split(/\s+/)[0] || '';
  const avatarActif =
    currentUserAvatarDataUrl || utilisateur?.avatarDataUrl || currentUserGooglePictureUrl || '';

  const packsPays = useMemo(() => listerPacksPays(), []);
  const devisesDisponibles = useMemo(() => listerDevises(), []);
  const packDefaut = packsPays[0];

  const [etape, setEtape] = useState<NumeroEtape>(1);
  const [etapeMaxAtteinte, setEtapeMaxAtteinte] = useState<NumeroEtape>(1);
  const [optionsLocalisationOuvertes, setOptionsLocalisationOuvertes] = useState(false);

  const [nomSociete, setNomSociete] = useState('');
  const [packCode, setPackCode] = useState<CodePackPays>(packDefaut.code);
  const [secteur, setSecteur] = useState<ParametresEntreprise['sector']>('commerce');
  const [pays, setPays] = useState(packDefaut.countryName);
  const [devise, setDevise] = useState<CodeDevise>(packDefaut.primaryCurrency);
  const [ville, setVille] = useState(packDefaut.defaultCity);
  const [nif, setNif] = useState('');
  const [planCode, setPlanCode] = useState('');
  const [modalite, setModalite] = useState<ModaliteSouscription>('essai');
  const [cycleFacturation, setCycleFacturation] = useState<FrequenceFacturation>('aucun');
  const [forfaitsDisponibles, setForfaitsDisponibles] = useState(workspace.plans || []);
  const [chargementForfaits, setChargementForfaits] = useState(true);
  const [erreurForfaits, setErreurForfaits] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [creationEnCours, setCreationEnCours] = useState(false);
  const [invitationEnCoursId, setInvitationEnCoursId] = useState<string | null>(null);

  useEffect(() => {
    let actif = true;
    setChargementForfaits(true);
    void chargerPlansPublics()
      .then((plans) => {
        if (!actif) return;
        setForfaitsDisponibles(plans);
        setErreurForfaits(
          plans.length ? null : 'Aucune formule n’est disponible pour le moment.'
        );
      })
      .catch(() => {
        if (!actif) return;
        setForfaitsDisponibles([]);
        setErreurForfaits('Impossible de charger les formules. Réessayez dans un instant.');
      })
      .finally(() => {
        if (actif) setChargementForfaits(false);
      });

    return () => {
      actif = false;
    };
  }, [chargerPlansPublics]);

  const packActuel = obtenirPackPays(packCode);
  const forfaitSelectionne = forfaitsDisponibles.find((plan) => plan.code === planCode);
  const metaEtape = METADONNEES_ETAPES[etape - 1];
  const libelleSecteur = dict.cadre.secteurs[secteur] || secteur;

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

  const appliquerPackPays = (nouveauCode: CodePackPays) => {
    const pack = obtenirPackPays(nouveauCode);
    setPackCode(nouveauCode);
    setPays(pack.countryName);
    setDevise(pack.primaryCurrency);
    setVille(pack.defaultCity);
  };

  const validerEtapeCourante = (cible: NumeroEtape): boolean => {
    if (cible === 1) {
      const nomNet = nomSociete.trim();
      if (nomNet.length < 2) {
        setErreur('Veuillez saisir la raison sociale de votre entreprise (au moins 2 caractères).');
        return false;
      }
    }
    if (cible === 4 && !forfaitSelectionne) {
      setErreur('Veuillez choisir une formule avant de continuer.');
      return false;
    }
    setErreur(null);
    return true;
  };

  const allerAEtape = (cible: NumeroEtape) => {
    if (cible > etape) {
      if (!validerEtapeCourante(etape)) return;
      if (cible > etapeMaxAtteinte && cible > etape + 1) return;
    }
    setErreur(null);
    setEtape(cible);
    if (cible > etapeMaxAtteinte) setEtapeMaxAtteinte(cible);
  };

  const etapeSuivante = () => {
    if (etape >= TOTAL_ETAPES) return;
    if (!validerEtapeCourante(etape)) return;
    const suivante = (etape + 1) as NumeroEtape;
    setEtape(suivante);
    if (suivante > etapeMaxAtteinte) setEtapeMaxAtteinte(suivante);
  };

  const etapePrecedente = () => {
    if (etape <= 1) return;
    setErreur(null);
    setEtape((etape - 1) as NumeroEtape);
  };

  const soumettreCreation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (etape < TOTAL_ETAPES) {
      etapeSuivante();
      return;
    }
    setErreur(null);
    const nomNet = nomSociete.trim();
    if (nomNet.length < 2) {
      setEtape(1);
      setErreur('Veuillez saisir la raison sociale de votre entreprise (au moins 2 caractères).');
      return;
    }
    if (!forfaitSelectionne) {
      setEtape(4);
      setErreur('Veuillez choisir une formule avant de créer votre entreprise.');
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
        planCode,
        modality: modalite,
        billingCycle: cycleFacturation,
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
    <div className="relative min-h-[calc(100dvh-8.5rem)] w-full flex flex-col items-stretch justify-between overflow-x-clip py-2 sm:py-4">
      {/* Arrière-plan architectural discret fidèle à l'identité ClairLivre */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgba(15,23,42,0.035)_1px,transparent_1px),linear-gradient(to_bottom,rgba(15,23,42,0.035)_1px,transparent_1px)] dark:bg-[linear-gradient(to_right,rgba(255,255,255,0.03)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.03)_1px,transparent_1px)] bg-[size:36px_36px] [mask-image:radial-gradient(ellipse_at_center,#000_25%,transparent_78%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-12 left-1/2 -translate-x-1/2 h-72 w-[36rem] max-w-full rounded-full bg-emerald-500/10 blur-3xl"
      />

      {/* Barre supérieure sobre : progression + identité connectée */}
      <header className="relative w-full space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/20 bg-white dark:bg-slate-900 shadow-2xs text-emerald-600 dark:text-emerald-400">
              <Building2 className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-700 dark:text-emerald-400">
                Nouvel espace entreprise
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {prenomActif ? `Bienvenue ${prenomActif} · ` : ''}Étape {etape} sur {TOTAL_ETAPES}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:flex items-center gap-2 rounded-full border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 pl-1.5 pr-3 py-1">
              {avatarActif ? (
                <img
                  src={avatarActif}
                  alt={nomActif}
                  className="h-6 w-6 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                />
              ) : (
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-50 dark:bg-emerald-950/70 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  {extraireInitiales(nomActif || 'CL')}
                </span>
              )}
              <span className="max-w-[160px] truncate text-xs font-medium text-slate-700 dark:text-slate-200">
                {emailActif || nomActif || 'Compte connecté'}
              </span>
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

        {/* Barre de progression fine + jalons cliquables */}
        <div className="space-y-2.5">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
            <div
              className={`h-full rounded-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300 ease-out ${CLASSES_LARGEUR_PROGRESSION[etape]}`}
            />
          </div>
          <nav
            aria-label="Étapes de création d'entreprise"
            className="grid grid-cols-5 gap-2"
          >
            {METADONNEES_ETAPES.map((m) => {
              const estActuelle = m.numero === etape;
              const estTerminee = m.numero < etape;
              const estCliquable = m.numero <= etapeMaxAtteinte;
              return (
                <button
                  key={m.numero}
                  type="button"
                  disabled={!estCliquable || creationEnCours}
                  onClick={() => allerAEtape(m.numero)}
                  className={`flex items-center gap-1.5 text-left text-xs transition-colors ${
                    estActuelle
                      ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                      : estTerminee
                        ? 'font-medium text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer'
                        : 'text-slate-400 dark:text-slate-500 cursor-default'
                  }`}
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold tabular-nums border transition-colors ${
                      estActuelle
                        ? 'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500'
                        : estTerminee
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'border-slate-200 bg-white text-slate-400 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-500'
                    }`}
                  >
                    {estTerminee ? <Check className="h-3 w-3 stroke-[3]" /> : m.numero}
                  </span>
                  <span className="truncate hidden sm:inline">{m.libelleCourt}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Centre : invitation éventuelle + carte d'étape épurée */}
      <div className="relative w-full my-6 sm:my-8 space-y-4">
        {pendingInvitations.length > 0 && (
          <section className="rounded-2xl border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/80 dark:bg-emerald-950/35 p-4 space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
                <MailPlus className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {pendingInvitations.length} invitation(s) en attente
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Rejoignez directement une entreprise existante ou poursuivez la création ci-dessous.
                </p>
              </div>
            </div>
            <div className="space-y-2">
              {pendingInvitations.map((inv) => {
                const cle = inv.id || inv.code;
                const enCours = invitationEnCoursId === cle;
                return (
                  <div
                    key={cle}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200/70 dark:border-emerald-800/60"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                        {inv.companyName || dict.cadre.entrepriseParDefaut}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Rôle : <span className="font-medium text-slate-700 dark:text-slate-200">{inv.role}</span>
                        {inv.invitedByName ? ` · Par ${inv.invitedByName}` : ''}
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

        <form
          onSubmit={soumettreCreation}
          className="w-full rounded-3xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden"
        >
          <div className="p-6 sm:p-10 space-y-7">
            {/* En-tête de l'étape active */}
            <div className="space-y-2">
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                {metaEtape.titre}
              </h1>
              <p className="text-sm sm:text-[15px] text-slate-500 dark:text-slate-400 leading-relaxed max-w-xl">
                {metaEtape.sousTitre}
              </p>
            </div>

            {erreur && (
              <div
                role="alert"
                className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs sm:text-sm text-rose-700 dark:text-rose-200"
              >
                {erreur}
              </div>
            )}

            {/* ÉTAPE 1 : Raison sociale uniquement */}
            {etape === 1 && (
              <div className="space-y-4 pt-1">
                <div>
                  <label
                    htmlFor="onb-company-name"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2"
                  >
                    {dict.cadre.raisonSocialeLabel}
                  </label>
                  <div className="relative">
                    <Building2
                      className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      id="onb-company-name"
                      type="text"
                      autoFocus
                      disabled={creationEnCours}
                      value={nomSociete}
                      onChange={(e) => {
                        setNomSociete(e.target.value);
                        if (erreur) setErreur(null);
                      }}
                      placeholder={dict.cadre.raisonSocialePlaceholder}
                      className="w-full pl-12 pr-4 py-4 text-base sm:text-lg font-medium rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:ring-4 focus:ring-emerald-500/15 focus:border-emerald-600 transition-all"
                    />
                  </div>
                </div>
                <p className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    Vos données comptables sont strictement isolées par entreprise.
                  </span>
                </p>
              </div>
            )}

            {/* ÉTAPE 2 : Secteur d'activité (cartes cliquables) */}
            {etape === 2 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 pt-1">
                {SECTEURS_CONFIG.map((item) => {
                  const Icone = item.icon;
                  const actif = secteur === item.id;
                  const libelle = dict.cadre.secteurs[item.id] || item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={creationEnCours}
                      onClick={() => setSecteur(item.id)}
                      className={`group flex items-start gap-3.5 text-left rounded-2xl border p-4 transition-all cursor-pointer ${
                        actif
                          ? 'border-emerald-600 bg-emerald-50/70 ring-2 ring-emerald-500/15 dark:border-emerald-500 dark:bg-emerald-950/40'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-white dark:hover:bg-slate-900'
                      }`}
                    >
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
                          actif
                            ? 'bg-emerald-600 text-white dark:bg-emerald-500'
                            : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 group-hover:text-emerald-600'
                        }`}
                      >
                        <Icone className="h-5 w-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {libelle}
                          </span>
                          {actif && (
                            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                              <Check className="h-3 w-3 stroke-[3]" />
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {item.hint}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* ÉTAPE 3 : Pays & référentiel comptable */}
            {etape === 3 && (
              <div className="space-y-4 pt-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {packsPays.map((pack) => {
                    const actif = pack.code === packCode;
                    return (
                      <button
                        key={pack.code}
                        type="button"
                        disabled={creationEnCours}
                        onClick={() => appliquerPackPays(pack.code)}
                        className={`text-left rounded-2xl border p-3.5 transition-all cursor-pointer ${
                          actif
                            ? 'border-emerald-600 bg-emerald-50/70 ring-2 ring-emerald-500/15 dark:border-emerald-500 dark:bg-emerald-950/40'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-white dark:hover:bg-slate-900'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {pack.countryName}
                          </span>
                          {actif ? (
                            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                              <Check className="h-3 w-3 stroke-[3]" />
                            </span>
                          ) : (
                            <span className="font-mono text-[11px] font-medium text-slate-400 dark:text-slate-500">
                              {pack.primaryCurrency}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="truncate font-mono">{pack.accountingStandard}</span>
                          <span className="shrink-0">
                            {pack.indirectTaxName} · {pack.taxAuthorityName}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Paramètres fins repliables pour éviter la surcharge visuelle */}
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                  <button
                    type="button"
                    onClick={() => setOptionsLocalisationOuvertes((v) => !v)}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="text-xs text-slate-600 dark:text-slate-300">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {pays || packActuel.countryName}
                      </span>
                      {' · '}
                      <span>{ville || packActuel.defaultCity}</span>
                      {' · '}
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        {devise}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                      <span>Ajuster</span>
                      {optionsLocalisationOuvertes ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </span>
                  </button>

                  {optionsLocalisationOuvertes && (
                    <div className="px-4 pb-4 pt-1 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3">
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
                  )}
                </div>

                {/* Select masqué pour accessibilité */}
                <select
                  id="onb-country-pack"
                  disabled={creationEnCours}
                  value={packCode}
                  onChange={(e) => appliquerPackPays(e.target.value as CodePackPays)}
                  className="sr-only"
                  aria-label={dict.cadre.profilPaysLabel}
                >
                  {packsPays.map((pack) => (
                    <option key={pack.code} value={pack.code}>
                      {pack.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* ÉTAPE 4 : Choix explicite du forfait */}
            {etape === 4 && (
              <div className="space-y-4 pt-1">
                {chargementForfaits && (
                  <p role="status" className="text-sm text-slate-500 dark:text-slate-400">
                    Chargement des formules…
                  </p>
                )}
                {!chargementForfaits && erreurForfaits && (
                  <p
                    role="alert"
                    className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 text-sm text-amber-800 dark:text-amber-200"
                  >
                    {erreurForfaits}
                  </p>
                )}
                {!chargementForfaits && forfaitsDisponibles.length > 0 && (
                  <SelecteurForfaitSouscription
                    mode="inscription"
                    plans={forfaitsDisponibles}
                    selectedPlanCode={planCode}
                    selectedModality={modalite}
                    selectedCycle={cycleFacturation}
                    requireExplicitSelection
                    onChangePlan={(code) => {
                      setPlanCode(code);
                      setErreur(null);
                    }}
                    onChangeModality={setModalite}
                    onChangeCycle={setCycleFacturation}
                  />
                )}
              </div>
            )}

            {/* ÉTAPE 5 : Identifiant fiscal optionnel + récapitulatif clair */}
            {etape === 5 && (
              <div className="space-y-6 pt-1">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <label
                      htmlFor="onb-nif"
                      className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      {t('cadre.idFiscalLabel', undefined, { label: packActuel.taxIdLabel })}
                    </label>
                    <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                      Optionnel — modifiable plus tard
                    </span>
                  </div>
                  <input
                    id="onb-nif"
                    type="text"
                    autoFocus
                    disabled={creationEnCours}
                    value={nif}
                    onChange={(e) => setNif(e.target.value)}
                    placeholder={packActuel.taxIdPlaceholder}
                    className="w-full px-4 py-3 text-sm sm:text-base rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:ring-4 focus:ring-emerald-500/15 focus:border-emerald-600 transition-all"
                  />
                </div>

                <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/60 dark:bg-emerald-950/30 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-400">
                      Formule choisie
                    </p>
                    <p className="mt-1 text-sm font-bold text-slate-900 dark:text-slate-100">
                      {forfaitSelectionne?.name}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {modalite === 'gratuit'
                        ? 'Gratuit limité'
                        : modalite === 'essai'
                          ? 'Essai gratuit'
                          : 'Souscription immédiate'}
                      {cycleFacturation !== 'aucun'
                        ? ` · ${cycleFacturation === 'annuel' ? 'Facturation annuelle' : 'Facturation mensuelle'}`
                        : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => allerAEtape(4)}
                    className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    Modifier
                  </button>
                </div>

                {/* Récapitulatif compact avant création */}
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-400">
                        Récapitulatif de votre espace
                      </p>
                      <h2 className="mt-0.5 font-display text-lg font-bold text-slate-900 dark:text-white">
                        {nomSociete.trim()}
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {libelleSecteur} · {ville.trim() || packActuel.defaultCity},{' '}
                        {pays.trim() || packActuel.countryName}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => allerAEtape(1)}
                      className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      Modifier
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-200/70 dark:border-slate-800 text-xs">
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Norme</div>
                      <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-white">
                        {packActuel.accountingStandard}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Devise</div>
                      <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                        {devise}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Exercice dès</div>
                      <div className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                        {moisDebutFiscal}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Taxes prêtes</div>
                      <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                        {packActuel.defaultTaxRates.length} taux
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-x-5 gap-y-2 pt-3 border-t border-slate-200/70 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1.5">
                      <BookOpen className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      Plan comptable &amp; journaux générés
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Calendar className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      Périodes mensuelles ouvertes
                    </span>
                    {emailActif && (
                      <span className="inline-flex items-center gap-1.5">
                        <Mail className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        Confirmation &amp; rappel d’échéance envoyés à{' '}
                        <strong className="font-medium text-slate-900 dark:text-white">
                          {emailActif}
                        </strong>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Barre d'action inférieure épurée */}
          <div className="px-6 py-4 sm:px-10 bg-slate-50/80 dark:bg-slate-950/60 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
            {etape > 1 ? (
              <BoutonSecondaire
                type="button"
                disabled={creationEnCours}
                onClick={etapePrecedente}
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Retour</span>
              </BoutonSecondaire>
            ) : (
              <span className="text-xs text-slate-400 dark:text-slate-500 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600/80 dark:text-emerald-400/80" />
                Moins de 60 secondes
              </span>
            )}

            {etape < TOTAL_ETAPES ? (
              <BoutonPrincipal
                type="button"
                disabled={creationEnCours}
                onClick={etapeSuivante}
                className="px-5 py-2.5"
              >
                <span>Continuer</span>
                <ArrowRight className="w-4 h-4" />
              </BoutonPrincipal>
            ) : (
              <BoutonPrincipal
                type="submit"
                disabled={creationEnCours}
                className="px-6 py-2.5"
              >
                <span>
                  {creationEnCours ? dict.cadre.creationEnCours : dict.cadre.creerEntrepriseBtn}
                </span>
                <ArrowRight className="w-4 h-4" />
              </BoutonPrincipal>
            )}
          </div>
        </form>
      </div>

      {/* Pied discret pour équilibrer la respiration verticale */}
      <footer className="relative w-full text-center text-[11px] text-slate-400 dark:text-slate-500 pb-1">
        Paramétrage modifiable à tout moment depuis les paramètres de votre entreprise.
      </footer>
    </div>
  );
}
