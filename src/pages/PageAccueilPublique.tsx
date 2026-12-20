// ============================================================================
// PAGE D'ACCUEIL PUBLIQUE — CLAIRLIVRE
// Vitrine institutionnelle et accès sécurisé à l'espace comptable.
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CountryCode } from 'libphonenumber-js';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Heart,
  Info,
  KeyRound,
  Landmark,
  Lock,
  Mail,
  MailPlus,
  MapPin,
  MessageSquare,
  Phone,
  RefreshCw,
  Settings,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { ApercuProduitHero } from '../composants/accueil/ApercuProduitHero';
import { AssistantPlateformeFlottant } from '../composants/accueil/AssistantPlateformeFlottant';
import { SelecteurForfaitSouscription } from '../composants/abonnement/SelecteurForfaitSouscription';
import { CarteConfirmationEmailEnAttente } from '../composants/authentification/VerificationEmailComposants';
import { ChampMotDePasse } from '../composants/interface/ChampMotDePasse';
import { ChampTelephoneInternational } from '../composants/interface/ChampTelephoneInternational';
import {
  BoutonPrincipal,
  BoutonSecondaire,
  Modale,
  OngletsSegmentes,
} from '../composants/interface/ComposantsCommuns';
import { IndicateurRobustesseMotDePasse } from '../composants/interface/IndicateurRobustesseMotDePasse';
import { BoutonInstallerPwa } from '../composants/pwa/ComposantsPwa';
import { BandeauMethodesAcceptees } from '../composants/paiement/ElementsPaiement';
import { ModaleDonPlateforme } from '../composants/paiement/ModaleDonPlateforme';
import { listerDevises, libelleDeviseSelonLangue } from '../configuration/devises';
import {
  listerPacksPays,
  obtenirPackPays,
  resoudrePackPaysPourPays,
  type CodePackPays,
} from '../configuration/packsPays';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { clientApi } from '../services/clientApi';
import { obtenirCataloguePlans } from '../services/serviceAbonnement';
import { LANGUES_SUPPORTEES, utiliserTraduction } from '../traductions';
import type {
  AnnonceGlobalePlateforme,
  CodeDevise,
  CodeLangue,
  DevisSouscription,
  FrequenceFacturation,
  ModaliteSouscription,
  ParametresEntreprise,
  TypeRole,
} from '../types/comptabilite';
import {
  afficherBoutonGoogleGis,
  demanderIdTokenGoogleGis,
  estGoogleOAuthReelConfigure,
  redirigerVersConnexionGoogle,
  type IdentiteGoogleClient,
} from '../utilitaires/googleOAuth';
import {
  detecterPaysParDefautNavigateur,
  normaliserTelephoneE164,
  validerNomUtilisateur,
} from '../utilitaires/telephone';
import { evaluerRobustesseMotDePasse } from '../utilitaires/validationMotDePasse';

function IconeGoogle({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.02h3.88c2.27-2.09 3.54-5.17 3.54-8.89Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.02c-1.08.72-2.46 1.15-4.05 1.15-3.11 0-5.75-2.1-6.69-4.93H1.3v3.1A11.99 11.99 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.31 14.29A7.18 7.18 0 0 1 4.94 12c0-.79.14-1.56.37-2.29v-3.1H1.3A11.99 11.99 0 0 0 0 12c0 1.93.46 3.76 1.3 5.39l4.01-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.78c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.69 1.3 6.61l4.01 3.1C6.25 6.88 8.89 4.78 12 4.78Z"
      />
    </svg>
  );
}

export function PageAccueilPublique({
  initialVerifiedEmail,
  onInitialVerifiedEmailConsumed,
}: {
  initialVerifiedEmail?: string;
  onInitialVerifiedEmailConsumed?: () => void;
} = {}) {
  const {
    workspace,
    isAuthenticated,
    obtenirEntrepriseActive,
    obtenirConfigPlateforme,
    connecterParIdentifiants,
    demanderConnexionTelephone,
    verifierOtpTelephone,
    renvoyerOtpTelephone,
    annulerDefiOtpTelephone,
    pendingPhoneChallenge,
    demanderReinitialisationMotDePasse,
    renvoyerCodeReinitialisationMotDePasse,
    confirmerReinitialisationMotDePasse,
    inscrireNouvelEspace,
    accepterInvitation,
    connecterAvecGoogle,
    chargerPlansPublics,
    afficherAccueilPublic,
    definirRoute,
    definirLangueInterface,
    afficherNotification,
  } = utiliserMagasinApplication();

  const { langue, dict, t } = utiliserTraduction();
  const tr = dict.accueil;
  const entreprise = obtenirEntrepriseActive();
  const plateforme = obtenirConfigPlateforme();
  const listeEntreprises = Object.values(workspace.companies);
  const plansCatalogue = useMemo(() => obtenirCataloguePlans(workspace.plans), [workspace.plans]);
  const joursEssaiGratuit =
    plansCatalogue.find((plan) => plan.code === 'gratuit_limite')?.trialDurationDays ?? 1;
  const dureeEssaiGratuit = `${joursEssaiGratuit} ${t(
    joursEssaiGratuit === 1
      ? 'abonnementSelecteur.jourSingulier'
      : 'abonnementSelecteur.joursPluriel',
    undefined,
    { jours: joursEssaiGratuit }
  )}`;
  const paysNavigateurInitial = useMemo(() => detecterPaysParDefautNavigateur(), []);
  const packNavigateurInitial = useMemo(
    () => resoudrePackPaysPourPays(paysNavigateurInitial),
    [paysNavigateurInitial]
  );
  const packsPays = useMemo(() => listerPacksPays(), []);
  const devisesIso = useMemo(() => listerDevises(), []);

  const capacitesPhares = useMemo(
    () => [
      {
        numero: '01',
        titre: tr.capacites.c1Titre,
        description: tr.capacites.c1Desc,
        resultat: tr.capacites.c1Res,
        span: 'lg:col-span-7',
      },
      {
        numero: '02',
        titre: tr.capacites.c2Titre,
        description: tr.capacites.c2Desc,
        resultat: tr.capacites.c2Res,
        span: 'lg:col-span-5',
      },
      {
        numero: '03',
        titre: tr.capacites.c3Titre,
        description: tr.capacites.c3Desc,
        resultat: tr.capacites.c3Res,
        span: 'lg:col-span-5',
      },
      {
        numero: '04',
        titre: tr.capacites.c4Titre,
        description: tr.capacites.c4Desc,
        resultat: tr.capacites.c4Res,
        span: 'lg:col-span-7',
      },
    ],
    [tr.capacites]
  );

  const secteursSupportes = useMemo<
    { id: ParametresEntreprise['sector']; nom: string; detail: string }[]
  >(
    () => [
      { id: 'commerce', nom: tr.secteurs.commerceNom, detail: tr.secteurs.commerceDetail },
      { id: 'services', nom: tr.secteurs.servicesNom, detail: tr.secteurs.servicesDetail },
      { id: 'ong', nom: tr.secteurs.ongNom, detail: tr.secteurs.ongDetail },
      { id: 'ecole', nom: tr.secteurs.ecoleNom, detail: tr.secteurs.ecoleDetail },
      { id: 'construction', nom: tr.secteurs.constructionNom, detail: tr.secteurs.constructionDetail },
      { id: 'restaurant', nom: tr.secteurs.restaurantNom, detail: tr.secteurs.restaurantDetail },
    ],
    [tr.secteurs]
  );

  const plateformeTagline =
    !plateforme.tagline || plateforme.tagline === "Comptabilité & gestion d'entreprise"
      ? tr.pied.taglineDefault
      : plateforme.tagline;
  const plateformeDescription =
    !plateforme.description ||
    plateforme.description.startsWith('Plateforme SaaS multi-devises et multi-pays de comptabilité')
      ? tr.pied.descriptionDefault
      : plateforme.description;
  const plateformeCityCountry =
    !plateforme.cityCountry || plateforme.cityCountry === 'International'
      ? tr.pied.cityCountryDefault
      : plateforme.cityCountry;
  const plateformeCopyright =
    !plateforme.copyrightText || plateforme.copyrightText === '© 2026 ClairLivre. Tous droits réservés.'
      ? tr.pied.copyrightDefault
      : plateforme.copyrightText;
  const plateformeLegalNotice =
    !plateforme.legalNotice ||
    plateforme.legalNotice === 'Base de données API sécurisée · Empreintes SHA-256'
      ? tr.pied.legalNoticeDefault
      : plateforme.legalNotice;

  const [ongletAcces, setOngletAcces] = useState<'connexion' | 'inscription' | 'invitation'>('connexion');
  const [modaleConnexionOuverte, setModaleConnexionOuverte] = useState(false);
  const [modaleInscriptionOuverte, setModaleInscriptionOuverte] = useState(false);
  const [modaleLegale, setModaleLegale] = useState<'mentions' | 'confidentialite' | 'securite' | null>(null);

  // Onglet 1 : Connexion (mode E-mail / nom d'utilisateur OU Téléphone + OTP SMS)
  const [modeConnexion, setModeConnexion] = useState<'identifiant' | 'telephone'>('identifiant');
  const [loginIdentifiant, setLoginIdentifiant] = useState('');
  const [loginMotDePasse, setLoginMotDePasse] = useState('');
  const [loginCode2FA, setLoginCode2FA] = useState('');
  const [etape2FA, setEtape2FA] = useState<{
    name: string;
    role: TypeRole;
    companyName: string;
  } | null>(null);
  const [loginPaysTelephone, setLoginPaysTelephone] = useState<CountryCode>(paysNavigateurInitial);
  const [loginNumeroTelephone, setLoginNumeroTelephone] = useState('');
  const [loginTelephoneMotDePasse, setLoginTelephoneMotDePasse] = useState('');
  const [otpCodeSms, setOtpCodeSms] = useState('');
  const [connexionEnCours, setConnexionEnCours] = useState(false);
  const [maintenantMs, setMaintenantMs] = useState(() => Date.now());
  const [erreurConnexion, setErreurConnexion] = useState<string | null>(null);
  const [emailNonVerifieConnexion, setEmailNonVerifieConnexion] = useState<string | null>(null);
  const [compteGoogleRequisConnexion, setCompteGoogleRequisConnexion] = useState(false);
  const [succesConnexion, setSuccesConnexion] = useState<string | null>(null);
  const [modaleDonOuverte, setModaleDonOuverte] = useState(false);

  // Parcours Mot de passe oublié (2 étapes OTP)
  const [motDePasseOublieOuvert, setMotDePasseOublieOuvert] = useState(false);
  const [resetIdentifiant, setResetIdentifiant] = useState('');
  const [resetCanal, setResetCanal] = useState<'auto' | 'email' | 'sms'>('auto');
  const [resetChallenge, setResetChallenge] = useState<{
    challengeId: string;
    channel: 'email' | 'sms';
    expiresAtMs: number;
    resendAvailableAtMs: number;
    message?: string;
  } | null>(null);
  const [resetCode, setResetCode] = useState('');
  const [resetNouveauMdp, setResetNouveauMdp] = useState('');
  const [resetConfirmMdp, setResetConfirmMdp] = useState('');
  const [resetEnCours, setResetEnCours] = useState(false);
  const [resetErreur, setResetErreur] = useState<string | null>(null);

  // Onglet 2 : Créer un compte (Inscription + création d'entreprise multi-pays)
  const [insNom, setInsNom] = useState('');
  const [insCourriel, setInsCourriel] = useState('');
  const [insUsername, setInsUsername] = useState('');
  const [insPaysTelephone, setInsPaysTelephone] = useState<CountryCode>(paysNavigateurInitial);
  const [insTelephone, setInsTelephone] = useState('');
  const [insMotDePasse, setInsMotDePasse] = useState('');
  const [insConfirmation, setInsConfirmation] = useState('');
  const [insSociete, setInsSociete] = useState('');
  const [insSecteur, setInsSecteur] = useState<ParametresEntreprise['sector']>('commerce');
  const [insPackCode, setInsPackCode] = useState<CodePackPays>(packNavigateurInitial.code);
  const [insPays, setInsPays] = useState(packNavigateurInitial.countryName);
  const [insVille, setInsVille] = useState('');
  const [insDevise, setInsDevise] = useState<CodeDevise>(packNavigateurInitial.primaryCurrency);
  const [insMoisExercice, setInsMoisExercice] = useState<number>(packNavigateurInitial.fiscalYearStartMonth);
  const [insNif, setInsNif] = useState('');
  const [insRegionalTouched, setInsRegionalTouched] = useState(false);
  const [insPlanCode, setInsPlanCode] = useState<string>('gratuit_limite');
  const [insModalite, setInsModalite] = useState<ModaliteSouscription>('gratuit');
  const [insFrequence, setInsFrequence] = useState<FrequenceFacturation>('aucun');
  const [insDevis, setInsDevis] = useState<DevisSouscription | null>(null);
  const [inscriptionEnCours, setInscriptionEnCours] = useState(false);
  const [ins2FA, setIns2FA] = useState(false);
  const [erreurInscription, setErreurInscription] = useState<string | null>(null);
  const [etapeInscription, setEtapeInscription] = useState<1 | 2 | 3 | 4>(1);
  const [etapeMaxInscription, setEtapeMaxInscription] = useState<1 | 2 | 3 | 4>(1);
  const [optionsRegionalesOuvertes, setOptionsRegionalesOuvertes] = useState(false);
  // Vérification OTP e-mail obligatoire (inscription manuelle étape 2)
  const [insEmailOtpChallengeId, setInsEmailOtpChallengeId] = useState<string | null>(null);
  const [insEmailOtpCode, setInsEmailOtpCode] = useState('');
  const [insEmailOtpEmailEnvoye, setInsEmailOtpEmailEnvoye] = useState<string | null>(null);
  const [insEmailOtpEnvoiEnCours, setInsEmailOtpEnvoiEnCours] = useState(false);
  const [insEmailOtpVerifEnCours, setInsEmailOtpVerifEnCours] = useState(false);
  const [insEmailOtpCooldown, setInsEmailOtpCooldown] = useState(0);
  const [insEmailOtpExpiresIn, setInsEmailOtpExpiresIn] = useState(0);
  const [insEmailOtpErreur, setInsEmailOtpErreur] = useState<string | null>(null);
  const [insEmailOtpSucces, setInsEmailOtpSucces] = useState<string | null>(null);
  const [insEmailOtpProviderConfigured, setInsEmailOtpProviderConfigured] = useState(true);
  const [insEmailOtpDevCode, setInsEmailOtpDevCode] = useState<string | null>(null);
  const [insEmailVerified, setInsEmailVerified] = useState(false);
  const [insEmailVerifiedFor, setInsEmailVerifiedFor] = useState<string | null>(null);
  const [insEmailVerificationProof, setInsEmailVerificationProof] = useState<string | null>(null);
  const [attenteVerifEmailInscription, setAttenteVerifEmailInscription] = useState<{
    email: string;
    message?: string;
    emailSent?: boolean;
    cooldown?: number;
    devVerificationUrl?: string;
  } | null>(null);

  const reinitialiserOtpEmailInscription = () => {
    setInsEmailOtpChallengeId(null);
    setInsEmailOtpCode('');
    setInsEmailOtpEmailEnvoye(null);
    setInsEmailOtpCooldown(0);
    setInsEmailOtpExpiresIn(0);
    setInsEmailOtpErreur(null);
    setInsEmailOtpSucces(null);
    setInsEmailOtpProviderConfigured(true);
    setInsEmailOtpDevCode(null);
    setInsEmailVerified(false);
    setInsEmailVerifiedFor(null);
    setInsEmailVerificationProof(null);
  };

  useEffect(() => {
    if (!initialVerifiedEmail) return;
    setOngletAcces('connexion');
    setModeConnexion('identifiant');
    setLoginIdentifiant(initialVerifiedEmail);
    setErreurConnexion(null);
    setEmailNonVerifieConnexion(null);
    setAttenteVerifEmailInscription(null);
    const cible = document.getElementById('acces-espace');
    if (cible) {
      cible.scrollIntoView({ behavior: 'smooth' });
    }
    onInitialVerifiedEmailConsumed?.();
  }, [initialVerifiedEmail, onInitialVerifiedEmailConsumed]);

  const appliquerPackSignup = (codePack: CodePackPays) => {
    const pack = obtenirPackPays(codePack);
    setInsRegionalTouched(true);
    setInsPackCode(pack.code);
    setInsPays(pack.countryName);
    setInsDevise(pack.primaryCurrency);
    setInsMoisExercice(pack.fiscalYearStartMonth);
  };

  // Onglet 3 : Rejoindre sur invitation (formulaire simplifié : code/courriel + mot de passe)
  const [invCodeOuEmail, setInvCodeOuEmail] = useState('');
  const [invMotDePasse, setInvMotDePasse] = useState('');
  const [invitationEnCours, setInvitationEnCours] = useState(false);
  const [erreurInvitation, setErreurInvitation] = useState<string | null>(null);

  // Parcours Google OAuth officiel (Google Identity Services)
  const [modaleGoogleOuverte, setModaleGoogleOuverte] = useState(false);
  const [googleFlowActif, setGoogleFlowActif] = useState<'login' | 'register' | 'invite'>('login');
  const [googleCodeInvitation, setGoogleCodeInvitation] = useState('');
  const [erreurGoogle, setErreurGoogle] = useState<string | null>(null);
  const [googleEnCours, setGoogleEnCours] = useState(false);
  const conteneurBoutonGoogleRef = useRef<HTMLDivElement | null>(null);
  const [googleOnboarding, setGoogleOnboarding] = useState<{
    email: string;
    name: string;
    googleSub?: string;
    idToken?: string;
  } | null>(null);
  const [googleMismatchInfo, setGoogleMismatchInfo] = useState<{
    invitedEmail: string;
    googleEmail: string;
  } | null>(null);

  const estEmailInscriptionVerifie =
    Boolean(googleOnboarding) ||
    (insEmailVerified &&
      Boolean(insEmailVerificationProof) &&
      insEmailVerifiedFor === insCourriel.trim().toLowerCase());

  useEffect(() => {
    if (insEmailOtpCooldown <= 0) return undefined;
    const timer = window.setInterval(() => {
      setInsEmailOtpCooldown((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [insEmailOtpCooldown]);

  useEffect(() => {
    if (insEmailOtpExpiresIn <= 0 || estEmailInscriptionVerifie) return undefined;
    const timer = window.setInterval(() => {
      setInsEmailOtpExpiresIn((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [insEmailOtpExpiresIn, estEmailInscriptionVerifie]);

  useEffect(() => {
    if (googleOnboarding && etapeInscription === 2) {
      setEtapeInscription(3);
      setEtapeMaxInscription((m) => (m < 3 ? 3 : m));
    }
  }, [googleOnboarding, etapeInscription]);

  useEffect(() => {
    if (!modaleInscriptionOuverte && !attenteVerifEmailInscription) {
      setEtapeInscription(1);
      setEtapeMaxInscription(1);
      setOptionsRegionalesOuvertes(false);
      reinitialiserOtpEmailInscription();
    }
  }, [modaleInscriptionOuverte, attenteVerifEmailInscription]);

  const [annoncesPubliques, setAnnoncesPubliques] = useState<AnnonceGlobalePlateforme[]>([]);

  useEffect(() => {
    void chargerPlansPublics();
    let annule = false;
    void clientApi.obtenirAnnoncesActivesPubliques().then((res) => {
      if (!annule && res.ok) {
        setAnnoncesPubliques(res.announcements || []);
      }
    });
    return () => {
      annule = true;
    };
  }, [chargerPlansPublics]);

  useEffect(() => {
    let annule = false;
    void clientApi.obtenirGeoDefaults().then((res) => {
      if (annule || !res.ok) return;
      if (!insRegionalTouched && res.countryPackCode) {
        const pack = obtenirPackPays(res.countryPackCode, res.countryCode);
        setInsPackCode(pack.code);
        setInsPays(pack.countryName);
        setInsDevise((res.currency as CodeDevise) || pack.primaryCurrency);
        setInsMoisExercice(pack.fiscalYearStartMonth);
      }
    });
    return () => {
      annule = true;
    };
  }, []);

  useEffect(() => {
    if (!pendingPhoneChallenge && !resetChallenge) return;
    setMaintenantMs(Date.now());
    const id = window.setInterval(() => setMaintenantMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [pendingPhoneChallenge, resetChallenge]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const hashQuery = window.location.hash.includes('?')
      ? new URLSearchParams(window.location.hash.split('?')[1])
      : null;
    const codeUrl = (
      params.get('invitation') ||
      params.get('code') ||
      hashQuery?.get('invitation') ||
      hashQuery?.get('code') ||
      ''
    )
      .trim()
      .slice(0, 160);
    if (codeUrl) {
      setOngletAcces('invitation');
      setInvCodeOuEmail(codeUrl);
      window.setTimeout(() => {
        const cible = document.getElementById('acces-espace');
        if (cible) {
          cible.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 150);
    }
  }, []);

  // Formulaire de contact / demande de démo
  const [contactNom, setContactNom] = useState('');
  const [contactCourriel, setContactCourriel] = useState('');
  const [contactSecteurId, setContactSecteurId] = useState<ParametresEntreprise['sector']>('commerce');
  const [contactMessage, setContactMessage] = useState('');
  const [demandeEnvoyee, setDemandeEnvoyee] = useState(false);
  const [envoiContactEnCours, setEnvoiContactEnCours] = useState(false);
  const [erreurContact, setErreurContact] = useState<string | null>(null);

  const contactSecteurLibelle = useMemo(
    () => secteursSupportes.find((s) => s.id === contactSecteurId)?.nom || secteursSupportes[0].nom,
    [secteursSupportes, contactSecteurId]
  );

  const invitationsEnAttenteDisponibles = useMemo(() => {
    const liste: { code: string; email: string; recipientName: string; companyName: string; role: TypeRole }[] = [];
    for (const comp of listeEntreprises) {
      for (const inv of comp.invitations || []) {
        if (inv.status === 'en_attente') {
          liste.push({
            code: inv.code,
            email: inv.email,
            recipientName: inv.recipientName,
            companyName: comp.settings.name,
            role: inv.role,
          });
        }
      }
    }
    return liste;
  }, [listeEntreprises]);

  const correspondanceInvitation = useMemo(() => {
    const cle = invCodeOuEmail.trim().toLowerCase();
    if (!cle) return null;
    return (
      invitationsEnAttenteDisponibles.find(
        (i) => i.code.toLowerCase() === cle || i.email.toLowerCase() === cle
      ) || null
    );
  }, [invCodeOuEmail, invitationsEnAttenteDisponibles]);

  const [invitationServeurApercu, setInvitationServeurApercu] = useState<{
    code: string;
    email: string;
    recipientName: string;
    companyName: string;
    role: TypeRole;
  } | null>(null);

  useEffect(() => {
    if (ongletAcces !== 'invitation') return;
    const cle = invCodeOuEmail.trim();
    if (cle.length < 4 || correspondanceInvitation) {
      setInvitationServeurApercu(null);
      return;
    }
    let annule = false;
    const timer = window.setTimeout(() => {
      void clientApi.verifierInvitationServeur(cle).then((res) => {
        if (annule) return;
        if (res.ok && res.invitation) {
          setInvitationServeurApercu({
            code: res.invitation.code,
            email: res.invitation.email,
            recipientName: res.invitation.recipientName,
            companyName: res.invitation.companyName,
            role: res.invitation.role,
          });
        } else {
          setInvitationServeurApercu(null);
        }
      });
    }, 300);
    return () => {
      annule = true;
      window.clearTimeout(timer);
    };
  }, [ongletAcces, invCodeOuEmail, correspondanceInvitation]);

  const invitationReconnue = correspondanceInvitation || invitationServeurApercu;

  const executerIdentiteGoogle = async (
    flow: 'login' | 'register' | 'invite',
    identite: IdentiteGoogleClient,
    options?: { invitationCode?: string }
  ) => {
    setErreurGoogle(null);

    if (flow === 'register') {
      const emailGoogle = identite.email.trim().toLowerCase();
      setGoogleOnboarding({
        email: identite.email,
        name: identite.name,
        googleSub: identite.sub,
        idToken: identite.idToken,
      });
      setInsNom(identite.name);
      setInsCourriel(identite.email);
      setInsMotDePasse('');
      setInsConfirmation('');
      setInsEmailVerified(true);
      setInsEmailVerifiedFor(emailGoogle);
      setInsEmailOtpErreur(null);
      setInsEmailOtpSucces(null);
      setInsEmailOtpDevCode(null);
      setErreurInscription(null);
      setEtapeInscription(3);
      setEtapeMaxInscription((m) => (m < 3 ? 3 : m));
      setModaleGoogleOuverte(false);
      afficherNotification({
        title: tr.modaleGoogle.notifVerifTitre,
        description: tr.modaleGoogle.notifVerifDesc,
        variant: 'succes',
      });
      return;
    }

    if (flow === 'login') {
      const etaitModaleConnexion = modaleConnexionOuverte;
      const res = await connecterAvecGoogle({
        flow: 'login',
        idToken: identite.idToken,
        email: identite.email,
        fullName: identite.name,
        googleSub: identite.sub,
      });
      if (!res.ok) {
        setErreurGoogle(res.error || tr.modaleGoogle.errConnexion);
        if (!modaleGoogleOuverte) setErreurConnexion(res.error || tr.modaleGoogle.errConnexion);
        return;
      }
      if (res.status === 'onboarding_required' && res.nextRoute !== 'creer-entreprise') {
        const emailVerifie = res.email || identite.email;
        const nomVerifie = res.name || identite.name;
        setGoogleOnboarding({
          email: emailVerifie,
          name: nomVerifie,
          googleSub: res.googleSub || identite.sub,
          idToken: res.googleIdToken || identite.idToken,
        });
        setInsNom(nomVerifie);
        setInsCourriel(emailVerifie);
        setInsMotDePasse('');
        setInsConfirmation('');
        setInsEmailVerified(true);
        setInsEmailVerifiedFor(emailVerifie.trim().toLowerCase());
        setEtapeInscription(3);
        setEtapeMaxInscription((m) => (m < 3 ? 3 : m));
        setErreurInscription(null);
        setModaleGoogleOuverte(false);
        setModaleConnexionOuverte(false);
        setOngletAcces('inscription');
        if (etaitModaleConnexion) {
          setModaleInscriptionOuverte(true);
        }
        afficherNotification({
          title: tr.modaleGoogle.notifReconnuTitre,
          description: t('accueil.modaleGoogle.notifReconnuDesc', undefined, { email: emailVerifie }),
          variant: 'info',
        });
        return;
      }
      setModaleGoogleOuverte(false);
      setModaleConnexionOuverte(false);
      setModaleInscriptionOuverte(false);
      return;
    }

    // flow === 'invite'
    const res = await connecterAvecGoogle({
      flow: 'invite',
      idToken: identite.idToken,
      email: identite.email,
      fullName: identite.name,
      googleSub: identite.sub,
      invitationCode: (options?.invitationCode ?? googleCodeInvitation) || invCodeOuEmail.trim() || undefined,
    });
    if (!res.ok) {
      if (res.code === 'google_email_mismatch') {
        setGoogleMismatchInfo({
          invitedEmail: res.invitedEmail || '',
          googleEmail: res.googleEmail || identite.email,
        });
        setErreurInvitation(res.error || tr.acces.invErrMismatch);
        setModaleGoogleOuverte(false);
        return;
      }
      setErreurGoogle(res.error || tr.acces.invErrGoogle);
      if (!modaleGoogleOuverte) {
        setErreurInvitation(res.error || tr.acces.invErrGoogle);
      }
      return;
    }
    setModaleGoogleOuverte(false);
    setModaleConnexionOuverte(false);
    setModaleInscriptionOuverte(false);
  };

  const ouvrirModaleGoogle = async (options?: {
    flow?: 'login' | 'register' | 'invite';
    invitationCode?: string;
    defaultEmail?: string;
    defaultName?: string;
  }) => {
    const flow = options?.flow || 'login';
    setGoogleFlowActif(flow);
    setErreurGoogle(null);
    setErreurConnexion(null);
    setErreurInscription(null);
    setErreurInvitation(null);
    setGoogleMismatchInfo(null);
    setGoogleCodeInvitation(options?.invitationCode || '');

    if (!estGoogleOAuthReelConfigure()) {
      const texteErr = tr.modaleGoogle.errOuvrir;
      if (flow === 'login') setErreurConnexion(texteErr);
      if (flow === 'register') setErreurInscription(texteErr);
      if (flow === 'invite') setErreurInvitation(texteErr);
      return;
    }

    setGoogleEnCours(true);
    redirigerVersConnexionGoogle(flow, options?.invitationCode);
  };

  useEffect(() => {
    if (!modaleGoogleOuverte) return;
    let annule = false;
    const timer = window.setTimeout(() => {
      const conteneur = conteneurBoutonGoogleRef.current;
      if (!conteneur || annule) return;
      void afficherBoutonGoogleGis(
        conteneur,
        (identite) => {
          if (annule) return;
          void executerIdentiteGoogle(googleFlowActif, identite, {
            invitationCode: googleCodeInvitation || undefined,
          });
        },
        (msgErr) => {
          if (!annule) setErreurGoogle(msgErr || tr.modaleGoogle.errOuvrir);
        },
        langue
      ).catch((err) => {
        if (!annule) {
          setErreurGoogle(err instanceof Error ? err.message : tr.modaleGoogle.errOuvrir);
        }
      });
    }, 30);
    return () => {
      annule = true;
      window.clearTimeout(timer);
    };
  }, [modaleGoogleOuverte, googleFlowActif, googleCodeInvitation, langue]);

  useEffect(() => {
    const hash = window.location.hash;
    const queryStart = hash.indexOf('?');
    if (queryStart < 0) return;
    const params = new URLSearchParams(hash.slice(queryStart + 1));
    const googleError = params.get('google_error');
    if (!googleError) return;

    setErreurConnexion(googleError);
    setModaleConnexionOuverte(true);
    const cleanHash = hash.slice(0, queryStart);
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}${cleanHash}`
    );
  }, []);

  useEffect(() => {
    if (!modaleConnexionOuverte && !modaleInscriptionOuverte) return;
    const ancienOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const surTouche = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !modaleGoogleOuverte) {
        setModaleConnexionOuverte(false);
        setModaleInscriptionOuverte(false);
      }
    };
    window.addEventListener('keydown', surTouche);
    return () => {
      document.body.style.overflow = ancienOverflow;
      window.removeEventListener('keydown', surTouche);
    };
  }, [modaleConnexionOuverte, modaleInscriptionOuverte, modaleGoogleOuverte]);

  useEffect(() => {
    if (isAuthenticated) {
      if (modaleConnexionOuverte) setModaleConnexionOuverte(false);
      if (modaleInscriptionOuverte) setModaleInscriptionOuverte(false);
    }
  }, [isAuthenticated, modaleConnexionOuverte, modaleInscriptionOuverte]);

  const defilerVersElement = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  };

  const allerVersAcces = (onglet?: 'connexion' | 'inscription' | 'invitation') => {
    setModaleConnexionOuverte(false);
    setModaleInscriptionOuverte(false);
    if (onglet) setOngletAcces(onglet);
    defilerVersElement('acces-espace');
  };

  const gererConnexionSession = () => {
    if (isAuthenticated) {
      afficherAccueilPublic(false);
      return;
    }
    setModaleInscriptionOuverte(false);
    setErreurConnexion(null);
    setModaleConnexionOuverte(true);
  };

  const gererInscriptionCompte = () => {
    if (isAuthenticated) {
      afficherAccueilPublic(false);
      return;
    }
    setModaleConnexionOuverte(false);
    setErreurInscription(null);
    setModaleInscriptionOuverte(true);
  };

  const basculerDepuisConnexionVers = (onglet: 'inscription' | 'invitation') => {
    if (modaleConnexionOuverte) {
      if (onglet === 'inscription') {
        gererInscriptionCompte();
        return;
      }
      allerVersAcces(onglet);
      return;
    }
    setOngletAcces(onglet);
  };

  const envelopperFormulaireConnexion = (contenu: React.ReactNode) => {
    if (!modaleConnexionOuverte) return contenu;
    if (typeof document === 'undefined') return null;
    return createPortal(
      <div
        className="fixed inset-0 z-[45] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-[2px] overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modale-connexion-titre"
        onClick={(e) => {
          if (e.target === e.currentTarget) setModaleConnexionOuverte(false);
        }}
      >
        <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden my-auto">
          <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-4 sm:px-8 border-b border-slate-200/80 dark:border-slate-800">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>{tr.acces.badge}</span>
              </div>
              <h2
                id="modale-connexion-titre"
                className="mt-1.5 font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100"
              >
                {tr.acces.tabConnexion}
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                {tr.acces.sousTitre}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setModaleConnexionOuverte(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              aria-label={dict.actions.fermer}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="px-6 py-5 sm:px-8 sm:py-6 max-h-[82dvh] overflow-y-auto">
            {contenu}
          </div>
        </div>
      </div>,
      document.body
    );
  };

  const envelopperFormulaireInscription = (contenu: React.ReactNode) => {
    if (!modaleInscriptionOuverte) return contenu;
    if (typeof document === 'undefined') return null;
    return createPortal(
      <div
        className="fixed inset-0 z-[45] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-[2px] overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modale-inscription-titre"
        onClick={(e) => {
          if (e.target === e.currentTarget) setModaleInscriptionOuverte(false);
        }}
      >
        <div className="w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden my-auto">
          <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-4 sm:px-8 border-b border-slate-200/80 dark:border-slate-800">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>{tr.acces.badge}</span>
              </div>
              <h2
                id="modale-inscription-titre"
                className="mt-1.5 font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100"
              >
                {tr.acces.tabInscription}
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                {tr.acces.sousTitre}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setModaleInscriptionOuverte(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              aria-label={dict.actions.fermer}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="px-6 py-5 sm:px-8 sm:py-6 max-h-[82dvh] overflow-y-auto">
            {contenu}
          </div>
        </div>
      </div>,
      document.body
    );
  };

  const gererSoumissionConnexion = async (e: React.FormEvent) => {
    e.preventDefault();
    setErreurConnexion(null);
    setEmailNonVerifieConnexion(null);
    setCompteGoogleRequisConnexion(false);
    setConnexionEnCours(true);
    try {
      const res = await connecterParIdentifiants({
        identifier: loginIdentifiant,
        password: loginMotDePasse,
        twoFactorCode: etape2FA ? loginCode2FA : undefined,
      });
      if (res.requires2FA && res.userPreview) {
        setEtape2FA(res.userPreview);
        if (res.error) setErreurConnexion(res.error);
        return;
      }
      if (!res.ok) {
        if (res.code === 'GOOGLE_ACCOUNT_ONLY') {
          setCompteGoogleRequisConnexion(true);
          setErreurConnexion(tr.acces.errCompteGoogleUniquement);
          return;
        }
        if (res.requiresEmailVerification || res.code === 'EMAIL_NOT_VERIFIED') {
          const emailCible =
            res.email || (loginIdentifiant.includes('@') ? loginIdentifiant.trim().toLowerCase() : '');
          setEmailNonVerifieConnexion(emailCible || null);
        }
        setErreurConnexion(res.error || tr.acces.errConnexion);
      }
    } finally {
      setConnexionEnCours(false);
    }
  };

  const gererSoumissionTelephone = async (e: React.FormEvent) => {
    e.preventDefault();
    setErreurConnexion(null);
    setCompteGoogleRequisConnexion(false);
    const norm = normaliserTelephoneE164(loginNumeroTelephone, loginPaysTelephone);
    if (!norm.ok) {
      setErreurConnexion(norm.error);
      return;
    }
    setConnexionEnCours(true);
    try {
      const res = await demanderConnexionTelephone({
        phone: norm.e164,
        countryCode: loginPaysTelephone,
        password: loginTelephoneMotDePasse,
      });
      if (!res.ok) {
        setErreurConnexion(res.error || tr.acces.errTelOuMdp);
        return;
      }
      setOtpCodeSms('');
    } finally {
      setConnexionEnCours(false);
    }
  };

  const gererValidationOtpSms = async (e: React.FormEvent) => {
    e.preventDefault();
    setErreurConnexion(null);
    setConnexionEnCours(true);
    try {
      const res = await verifierOtpTelephone({ code: otpCodeSms });
      if (!res.ok) {
        setErreurConnexion(res.error || tr.acces.errCodeInvalide);
      }
    } finally {
      setConnexionEnCours(false);
    }
  };

  const gererRenvoiOtpSms = async () => {
    setErreurConnexion(null);
    setConnexionEnCours(true);
    try {
      const res = await renvoyerOtpTelephone();
      if (!res.ok) {
        setErreurConnexion(res.error || tr.acces.errRenvoiOtp);
      } else {
        setOtpCodeSms('');
      }
    } finally {
      setConnexionEnCours(false);
    }
  };

  const ouvrirMotDePasseOublie = () => {
    setMotDePasseOublieOuvert(true);
    setResetErreur(null);
    setSuccesConnexion(null);
    setResetChallenge(null);
    setResetCode('');
    setResetNouveauMdp('');
    setResetConfirmMdp('');
    if (!resetIdentifiant && loginIdentifiant.trim()) {
      setResetIdentifiant(loginIdentifiant.trim());
    }
  };

  const gererDemandeResetMotDePasse = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetErreur(null);
    if (!resetIdentifiant.trim()) {
      setResetErreur(tr.acces.resetErrIdentifiant);
      return;
    }
    setResetEnCours(true);
    try {
      const res = await demanderReinitialisationMotDePasse({
        identifier: resetIdentifiant.trim(),
        channel: resetCanal,
        countryCode: loginPaysTelephone,
      });
      if (!res.ok || !res.challengeId) {
        setResetErreur(res.error || tr.acces.resetErrEnvoi);
        return;
      }
      const maintenant = Date.now();
      const exp = res.expiresInSeconds || 900;
      const resend = res.resendCooldownSeconds || 60;
      setResetChallenge({
        challengeId: res.challengeId,
        channel: res.channel || 'email',
        expiresAtMs: maintenant + exp * 1000,
        resendAvailableAtMs: maintenant + resend * 1000,
        message: res.message,
      });
      setResetCode('');
    } finally {
      setResetEnCours(false);
    }
  };

  const gererRenvoiCodeReset = async () => {
    if (!resetChallenge) return;
    setResetErreur(null);
    setResetEnCours(true);
    try {
      const res = await renvoyerCodeReinitialisationMotDePasse({
        challengeId: resetChallenge.challengeId,
      });
      if (!res.ok || !res.challengeId) {
        setResetErreur(res.error || tr.acces.resetErrRenvoi);
        return;
      }
      const maintenant = Date.now();
      const exp = res.expiresInSeconds || 900;
      const resend = res.resendCooldownSeconds || 60;
      setResetChallenge({
        challengeId: res.challengeId,
        channel: res.channel || resetChallenge.channel,
        expiresAtMs: maintenant + exp * 1000,
        resendAvailableAtMs: maintenant + resend * 1000,
        message: resetChallenge.message,
      });
      setResetCode('');
    } finally {
      setResetEnCours(false);
    }
  };

  const gererConfirmationResetMotDePasse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetChallenge) return;
    setResetErreur(null);
    const evalMdp = evaluerRobustesseMotDePasse(resetNouveauMdp, {
      email: resetIdentifiant.includes('@') ? resetIdentifiant : undefined,
      username: !resetIdentifiant.includes('@') ? resetIdentifiant : undefined,
    });
    if (!evalMdp.valide) {
      setResetErreur(evalMdp.erreurs[0] || tr.acces.resetErrMdpRobuste);
      return;
    }
    if (resetNouveauMdp !== resetConfirmMdp) {
      setResetErreur(tr.acces.resetErrCorrespondance);
      return;
    }
    setResetEnCours(true);
    try {
      const res = await confirmerReinitialisationMotDePasse({
        challengeId: resetChallenge.challengeId,
        code: resetCode,
        newPassword: resetNouveauMdp,
        confirmPassword: resetConfirmMdp,
      });
      if (!res.ok) {
        setResetErreur(res.error || tr.acces.resetErrConfirm);
        return;
      }
      setMotDePasseOublieOuvert(false);
      setResetChallenge(null);
      setResetCode('');
      setResetNouveauMdp('');
      setResetConfirmMdp('');
      setLoginMotDePasse('');
      setLoginTelephoneMotDePasse('');
      if (resetIdentifiant.trim() && !/^\+?\d[\d\s-]{6,}$/.test(resetIdentifiant.trim())) {
        setModeConnexion('identifiant');
        setLoginIdentifiant(resetIdentifiant.trim());
      }
      setSuccesConnexion(res.message || tr.acces.resetSucces);
    } finally {
      setResetEnCours(false);
    }
  };

  const envoyerOtpEmailInscription = async (force = false) => {
    const emailNorm = insCourriel.trim().toLowerCase();
    if (!emailNorm || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNorm)) return;
    if (insEmailOtpEnvoiEnCours) return;
    if (!force && insEmailOtpEmailEnvoye === emailNorm && insEmailOtpChallengeId && insEmailOtpExpiresIn > 0) {
      return;
    }
    if (force && insEmailOtpCooldown > 0) return;

    setInsEmailOtpEnvoiEnCours(true);
    setInsEmailOtpErreur(null);
    setInsEmailOtpSucces(null);
    try {
      const res = await clientApi.envoyerOtpEmailInscription({
        email: emailNorm,
        fullName: insNom.trim(),
        language: langue || 'fr',
      });
      if (!res.ok) {
        if (res.challengeId) setInsEmailOtpChallengeId(res.challengeId);
        if (res.retryAfterSeconds && res.retryAfterSeconds > 0) {
          setInsEmailOtpCooldown(res.retryAfterSeconds);
        }
        setInsEmailOtpErreur(res.error || "Impossible d'envoyer le code de vérification.");
        return;
      }
      setInsEmailOtpChallengeId(res.challengeId || null);
      setInsEmailOtpEmailEnvoye(emailNorm);
      setInsEmailOtpCode('');
      setInsEmailOtpExpiresIn(res.expiresInSeconds ?? 900);
      setInsEmailOtpCooldown(res.resendCooldownSeconds ?? 60);
      setInsEmailOtpProviderConfigured(Boolean(res.providerConfigured));
      setInsEmailOtpDevCode(res.devCode || null);
      setInsEmailOtpSucces(
        res.emailSent
          ? `Un code à 6 chiffres a été envoyé à ${emailNorm}.`
          : null
      );
    } finally {
      setInsEmailOtpEnvoiEnCours(false);
    }
  };

  const verifierOtpEmailInscriptionAction = async () => {
    const emailNorm = insCourriel.trim().toLowerCase();
    const codeNet = insEmailOtpCode.replace(/\D+/g, '');
    if (!insEmailOtpChallengeId) {
      setInsEmailOtpErreur('Cliquez d’abord sur « Renvoyer le code » pour recevoir un code à 6 chiffres.');
      return;
    }
    if (codeNet.length !== 6) {
      setInsEmailOtpErreur('Saisissez les 6 chiffres du code de vérification.');
      return;
    }
    setInsEmailOtpVerifEnCours(true);
    setInsEmailOtpErreur(null);
    setInsEmailOtpSucces(null);
    try {
      const res = await clientApi.verifierOtpEmailInscription({
        challengeId: insEmailOtpChallengeId,
        email: emailNorm,
        code: codeNet,
      });
      if (!res.ok || !res.emailVerificationProof) {
        setInsEmailOtpErreur(res.error || 'Code de vérification invalide ou expiré.');
        return;
      }
      setInsEmailVerified(true);
      setInsEmailVerifiedFor(emailNorm);
      setInsEmailVerificationProof(res.emailVerificationProof);
      setInsEmailOtpDevCode(null);
      setInsEmailOtpCode('');
      setInsEmailOtpSucces('Adresse courriel vérifiée avec succès.');
      setErreurInscription(null);
    } finally {
      setInsEmailOtpVerifEnCours(false);
    }
  };

  useEffect(() => {
    if (
      modaleInscriptionOuverte &&
      etapeInscription === 2 &&
      !googleOnboarding &&
      !estEmailInscriptionVerifie
    ) {
      void envoyerOtpEmailInscription(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modaleInscriptionOuverte, etapeInscription, googleOnboarding, insCourriel]);

  const formaterCompteReboursOtp = (secondes: number): string => {
    const s = Math.max(0, secondes);
    const min = Math.floor(s / 60);
    const sec = s % 60;
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  };

  const validerEtapeInscription = (cible: 1 | 2 | 3 | 4): boolean => {
    if (cible === 1) {
      if (insNom.trim().length < 2) {
        setErreurInscription('Veuillez saisir votre nom complet (au moins 2 caractères).');
        return false;
      }
      const emailNet = insCourriel.trim();
      if (!emailNet || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNet)) {
        setErreurInscription('Veuillez saisir une adresse courriel valide.');
        return false;
      }
      if (insTelephone.trim()) {
        const normTel = normaliserTelephoneE164(insTelephone, insPaysTelephone);
        if (!normTel.ok) {
          setErreurInscription(normTel.error);
          return false;
        }
      }
    } else if (cible === 2 && !googleOnboarding) {
      if (!estEmailInscriptionVerifie) {
        setErreurInscription(
          'Veuillez vérifier votre adresse courriel avec le code à 6 chiffres avant de passer à l’étape Entreprise.'
        );
        return false;
      }
      if (insUsername.trim()) {
        const verifUser = validerNomUtilisateur(insUsername);
        if (!verifUser.ok) {
          setErreurInscription(verifUser.error);
          return false;
        }
      }
      const evalInsMdp = evaluerRobustesseMotDePasse(insMotDePasse, {
        email: insCourriel,
        username: insUsername,
        fullName: insNom,
      });
      if (!evalInsMdp.valide) {
        setErreurInscription(evalInsMdp.erreurs[0] || tr.acces.insErrMdpRobuste);
        return false;
      }
      if (insMotDePasse !== insConfirmation) {
        setErreurInscription(tr.acces.insErrMdpCorrespondance);
        return false;
      }
    } else if (cible === 3) {
      if (!googleOnboarding && !estEmailInscriptionVerifie) {
        setEtapeInscription(2);
        setErreurInscription(
          'Veuillez vérifier votre adresse courriel avec le code à 6 chiffres avant de créer votre entreprise.'
        );
        return false;
      }
      if (insSociete.trim().length < 2) {
        setErreurInscription('Veuillez saisir la raison sociale de votre entreprise (au moins 2 caractères).');
        return false;
      }
    }
    setErreurInscription(null);
    return true;
  };

  const avancerEtapeInscription = () => {
    if (!validerEtapeInscription(etapeInscription)) return;
    let suivante: 1 | 2 | 3 | 4 =
      etapeInscription === 1
        ? googleOnboarding
          ? 3
          : 2
        : etapeInscription === 2
          ? 3
          : 4;
    setEtapeInscription(suivante);
    setEtapeMaxInscription((m) => (suivante > m ? suivante : m));
  };

  const reculerEtapeInscription = () => {
    setErreurInscription(null);
    if (etapeInscription === 3 && googleOnboarding) {
      setEtapeInscription(1);
      return;
    }
    if (etapeInscription > 1) {
      setEtapeInscription((etapeInscription - 1) as 1 | 2 | 3 | 4);
    }
  };

  const allerEtapeInscription = (cible: 1 | 2 | 3 | 4) => {
    if (cible === 2 && googleOnboarding) return;
    if (cible >= 3 && !googleOnboarding && !estEmailInscriptionVerifie) {
      setErreurInscription(
        'Veuillez vérifier votre adresse courriel à l’étape 2 avant d’accéder à l’étape Entreprise.'
      );
      return;
    }
    if (cible > etapeInscription) {
      if (!validerEtapeInscription(etapeInscription)) return;
      if (cible > etapeMaxInscription) return;
    }
    setErreurInscription(null);
    setEtapeInscription(cible);
  };

  const gererSoumissionInscription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (etapeInscription < 4) {
      avancerEtapeInscription();
      return;
    }
    setErreurInscription(null);

    const estGratuit = insPlanCode === 'gratuit_limite';
    const planTierCompat: 'essai_30j' | 'gratuit_limite' | 'pro' = estGratuit
      ? 'gratuit_limite'
      : 'pro';
    const modaliteEnvoi: ModaliteSouscription = estGratuit ? 'gratuit' : 'achat';
    const frequenceEnvoi: FrequenceFacturation = estGratuit
      ? 'aucun'
      : insFrequence === 'annuel'
        ? 'annuel'
        : 'mensuel';

    if (!estGratuit && modaliteEnvoi === 'achat' && insDevis && !insDevis.pricingConfigured) {
      setErreurInscription(
        t('accueil.acces.insErrTarif', undefined, { duree: dureeEssaiGratuit })
      );
      return;
    }

    let insTelPayload: { phone?: string; countryCode?: string } = {};
    if (insTelephone.trim()) {
      const normTel = normaliserTelephoneE164(insTelephone, insPaysTelephone);
      if (!normTel.ok) {
        setErreurInscription(normTel.error);
        return;
      }
      insTelPayload = { phone: normTel.e164, countryCode: normTel.country };
    }

    const idempotencyKey =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `reg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    const packActif = obtenirPackPays(insPackCode);
    setInscriptionEnCours(true);
    try {
      if (googleOnboarding) {
        const res = await connecterAvecGoogle({
          flow: 'register',
          idToken: googleOnboarding.idToken,
          email: googleOnboarding.email,
          fullName: insNom.trim() || googleOnboarding.name,
          ...insTelPayload,
          googleSub: googleOnboarding.googleSub,
          companyName: insSociete,
          sector: insSecteur,
          country: insPays.trim() || packActif.countryName,
          companyCountryCode: packActif.countryCode,
          city: insVille.trim() || packActif.defaultCity,
          primaryCurrency: insDevise,
          nif: insNif,
          taxIdLabel: packActif.taxIdLabel,
          locale: packActif.defaultLocale,
          language: langue || packActif.defaultLanguage,
          timezone: packActif.defaultTimezone,
          dateFormat: packActif.dateFormat,
          countryPackCode: packActif.code,
          accountingStandard: packActif.accountingStandard,
          indirectTaxLabel: packActif.indirectTaxName,
          taxAuthorityName: packActif.taxAuthorityName,
          fiscalYearStartMonth: insMoisExercice,
          planTier: planTierCompat,
          planCode: insPlanCode,
          modality: modaliteEnvoi,
          billingCycle: frequenceEnvoi,
          idempotencyKey,
          twoFactorEnabled: ins2FA,
        });
        if (!res.ok) {
          setErreurInscription(res.error || tr.acces.insErrGoogle);
        }
        return;
      }

      if (insUsername.trim()) {
        const verifUser = validerNomUtilisateur(insUsername);
        if (!verifUser.ok) {
          setErreurInscription(verifUser.error);
          return;
        }
      }

      const evalInsMdp = evaluerRobustesseMotDePasse(insMotDePasse, {
        email: insCourriel,
        username: insUsername,
        fullName: insNom,
      });
      if (!evalInsMdp.valide) {
        setErreurInscription(evalInsMdp.erreurs[0] || tr.acces.insErrMdpRobuste);
        return;
      }
      if (insMotDePasse !== insConfirmation) {
        setErreurInscription(tr.acces.insErrMdpCorrespondance);
        return;
      }
      if (!estEmailInscriptionVerifie || !insEmailVerificationProof || !insEmailOtpChallengeId) {
        setEtapeInscription(2);
        setErreurInscription(
          'Veuillez vérifier votre adresse courriel avec le code à 6 chiffres avant de créer votre entreprise.'
        );
        return;
      }
      const res = await inscrireNouvelEspace({
        fullName: insNom,
        email: insCourriel,
        username: insUsername.trim() || undefined,
        ...insTelPayload,
        password: insMotDePasse,
        companyName: insSociete,
        sector: insSecteur,
        country: insPays.trim() || packActif.countryName,
        companyCountryCode: packActif.countryCode,
        city: insVille.trim() || packActif.defaultCity,
        primaryCurrency: insDevise,
        nif: insNif,
        taxIdLabel: packActif.taxIdLabel,
        locale: packActif.defaultLocale,
        language: langue || packActif.defaultLanguage,
        timezone: packActif.defaultTimezone,
        dateFormat: packActif.dateFormat,
        countryPackCode: packActif.code,
        accountingStandard: packActif.accountingStandard,
        indirectTaxLabel: packActif.indirectTaxName,
        taxAuthorityName: packActif.taxAuthorityName,
        fiscalYearStartMonth: insMoisExercice,
        planTier: planTierCompat,
        planCode: insPlanCode,
        modality: modaliteEnvoi,
        billingCycle: frequenceEnvoi,
        idempotencyKey,
        twoFactorEnabled: ins2FA,
        emailVerificationProof: insEmailVerificationProof,
        emailVerificationChallengeId: insEmailOtpChallengeId,
      });
      if (!res.ok) {
        setErreurInscription(res.error || tr.acces.insErrCreation);
        return;
      }
      if (res.requiresEmailVerification) {
        setErreurInscription(null);
        setAttenteVerifEmailInscription({
          email: res.email || insCourriel.trim().toLowerCase(),
          message: res.message,
          emailSent: res.emailSent,
          cooldown: res.resendCooldownSeconds ?? 60,
          devVerificationUrl: res.devVerificationUrl,
        });
      }
    } finally {
      setInscriptionEnCours(false);
    }
  };

  const gererSoumissionInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (invitationEnCours) return;
    setErreurInvitation(null);
    const cle = invCodeOuEmail.trim();
    if (!cle) {
      setErreurInvitation("Saisissez le code d'invitation ou le courriel invité.");
      return;
    }
    if (!invMotDePasse) {
      setErreurInvitation('Veuillez saisir un mot de passe.');
      return;
    }
    setInvitationEnCours(true);
    try {
      const res = await accepterInvitation({
        codeOrEmail: cle,
        password: invMotDePasse,
      });
      if (!res.ok) {
        setErreurInvitation(res.error || tr.acces.invErrValidation);
      }
    } finally {
      setInvitationEnCours(false);
    }
  };

  const secondesExpirationOtp = pendingPhoneChallenge
    ? Math.max(0, Math.ceil((pendingPhoneChallenge.expiresAtMs - maintenantMs) / 1000))
    : 0;
  const secondesRenvoiOtp = pendingPhoneChallenge
    ? Math.max(0, Math.ceil((pendingPhoneChallenge.resendAvailableAtMs - maintenantMs) / 1000))
    : 0;
  const secondesExpirationReset = resetChallenge
    ? Math.max(0, Math.ceil((resetChallenge.expiresAtMs - maintenantMs) / 1000))
    : 0;
  const secondesRenvoiReset = resetChallenge
    ? Math.max(0, Math.ceil((resetChallenge.resendAvailableAtMs - maintenantMs) / 1000))
    : 0;
  const formaterMinuteSeconde = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const gererSoumissionContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (envoiContactEnCours) return;
    setErreurContact(null);
    const nomNettoye = contactNom.trim();
    const courrielNettoye = contactCourriel.trim();
    const courrielValide = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(courrielNettoye);
    if (!nomNettoye || !courrielValide) {
      setErreurContact(tr.contact.errDesc);
      afficherNotification({
        title: tr.contact.errTitre,
        description: tr.contact.errDesc,
        variant: 'erreur',
      });
      return;
    }

    setEnvoiContactEnCours(true);
    try {
      const res = await clientApi.soumettreDemandePresentation({
        name: nomNettoye,
        email: courrielNettoye,
        sector: contactSecteurLibelle,
        message: contactMessage.trim(),
        language: langue,
      });
      if (!res.ok) {
        const msgErreur = res.error || tr.contact.errDesc;
        setErreurContact(msgErreur);
        afficherNotification({
          title: tr.contact.errTitre,
          description: msgErreur,
          variant: 'erreur',
        });
        return;
      }
      setDemandeEnvoyee(true);
      afficherNotification({
        title: tr.contact.succesTitre,
        description: res.message || t('accueil.contact.succesDesc', undefined, { nom: nomNettoye }),
        variant: 'succes',
      });
    } catch {
      const msgReseau = "Impossible de joindre le serveur pour enregistrer votre demande. Veuillez réessayer.";
      setErreurContact(msgReseau);
      afficherNotification({
        title: tr.contact.errTitre,
        description: msgReseau,
        variant: 'erreur',
      });
    } finally {
      setEnvoiContactEnCours(false);
    }
  };

  return (
    <div
      id="haut"
      className="min-h-screen w-full overflow-x-clip bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col"
    >
      {/* Barre supérieure publique : contrat strict à 3 zones sur une seule ligne */}
      <header className="w-full sticky top-0 z-30 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800">
        <div className="max-w-[1320px] mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4 lg:gap-8 min-w-0">
          <a
            href="#haut"
            className="min-w-0 flex items-center gap-2 sm:gap-2.5 font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100"
          >
            {plateforme.logoDataUrl ? (
              <img
                src={plateforme.logoDataUrl}
                alt={plateforme.platformName}
                referrerPolicy="no-referrer"
                className="h-7 w-auto max-w-[36px] sm:max-w-[120px] object-contain shrink-0 bg-transparent mix-blend-multiply contrast-[1.08] brightness-[1.06] dark:mix-blend-normal dark:contrast-100 dark:brightness-100 dark:rounded-md"
              />
            ) : (
              <span
                aria-hidden="true"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-600 text-white shrink-0"
              >
                <svg viewBox="0 0 20 20" fill="none" className="w-4 h-4">
                  <path
                    d="M4 5.5C4 4.67 4.67 4 5.5 4H14.5C15.33 4 16 4.67 16 5.5V14.5C16 15.33 15.33 16 14.5 16H5.5C4.67 16 4 15.33 4 14.5V5.5Z"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  />
                  <path
                    d="M7 12.2L9.2 10L11 11.6L13.5 8.2"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
            )}
            <span className="truncate">{plateforme.platformName}</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a
              href="#modules"
              className="hover:text-slate-900 dark:hover:text-slate-100 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              {tr.nav.capacites}
            </a>
            <a
              href="#comptabilite"
              className="hover:text-slate-900 dark:hover:text-slate-100 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              {tr.nav.comptabilite}
            </a>
            <a
              href="#secteurs"
              className="hover:text-slate-900 dark:hover:text-slate-100 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              {tr.nav.secteurs}
            </a>
            <a
              href="#acces-espace"
              className="hover:text-slate-900 dark:hover:text-slate-100 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              {tr.nav.securiteAcces}
            </a>
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <select
              aria-label={tr.nav.langueLabel}
              value={langue}
              onChange={(e) => definirLangueInterface(e.target.value as CodeLangue)}
              className="sm:hidden px-1.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {LANGUES_SUPPORTEES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.shortLabel}
                </option>
              ))}
            </select>
            <select
              aria-label={tr.nav.langueLabel}
              value={langue}
              onChange={(e) => definirLangueInterface(e.target.value as CodeLangue)}
              className="hidden sm:block px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {LANGUES_SUPPORTEES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.shortLabel} — {l.label}
                </option>
              ))}
            </select>
            <BoutonInstallerPwa variante="public" />
            <button
              type="button"
              onClick={gererConnexionSession}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 sm:px-3.5 sm:py-2 text-xs sm:text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer max-w-[132px] sm:max-w-none"
            >
              <span className="truncate">
                {isAuthenticated ? tr.nav.reprendreSession : tr.nav.seConnecter}
              </span>
              <ArrowRight className="hidden sm:inline w-4 h-4 shrink-0" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {plateforme.maintenanceNotice && plateforme.maintenanceNotice.trim() !== '' && (
          <div className="bg-emerald-50/90 dark:bg-emerald-950/60 border-b border-emerald-200 dark:border-emerald-900">
            <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm text-emerald-900 dark:text-emerald-200">
              <Info className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <p className="leading-snug">{plateforme.maintenanceNotice}</p>
            </div>
          </div>
        )}
        {annoncesPubliques.map((a) => (
          <div
            key={a.id}
            className={`border-b ${
              a.severity === 'maintenance'
                ? 'bg-red-50/90 dark:bg-red-950/50 border-red-200 dark:border-red-900 text-red-900 dark:text-red-100'
                : a.severity === 'warning'
                  ? 'bg-amber-50/90 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-100'
                  : 'bg-emerald-50/90 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200'
            }`}
          >
            <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm">
              <Info className="w-4 h-4 shrink-0" />
              <p className="leading-snug">
                <strong className="font-semibold">{a.title}</strong>
                <span aria-hidden="true"> · </span>
                <span>{a.message}</span>
              </p>
            </div>
          </div>
        ))}

        {/* Section Hero avec léger dégradé blanc cassé / vert sauge très pâle */}
        <section className="relative overflow-hidden bg-gradient-to-b from-[#eff5f1] via-[#f6faf7] to-slate-50 dark:from-slate-950 dark:via-[#0b1512] dark:to-slate-950 border-b border-slate-200/80 dark:border-slate-800/80">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 right-0 h-[420px] w-[55%] bg-[radial-gradient(ellipse_at_top_right,rgba(16,185,129,0.09),transparent_68%)] dark:bg-[radial-gradient(ellipse_at_top_right,rgba(16,185,129,0.12),transparent_68%)]"
          />
          <div className="relative max-w-[1320px] mx-auto px-4 sm:px-6 pt-7 pb-8 sm:pt-9 lg:pt-10 lg:pb-10">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
              <div className="lg:col-span-5 flex flex-col justify-center">
                <p className="text-xs font-semibold tracking-wide text-emerald-700 dark:text-emerald-400">
                  {tr.hero.eyebrow}
                </p>
                <h1 className="mt-2.5 font-display font-bold tracking-tight text-slate-900 dark:text-slate-100 leading-[1.08] text-[clamp(1.95rem,3.15vw,2.95rem)] text-balance max-w-xl">
                  {tr.hero.titre}
                </h1>
                <p className="mt-4 text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-[54ch]">
                  {tr.hero.sousTitre}
                </p>

                <div className="mt-6 flex flex-wrap items-center gap-4">
                  <BoutonPrincipal onClick={gererInscriptionCompte}>
                    {isAuthenticated ? tr.hero.boutonRevenir : tr.hero.boutonCreer}
                    <ArrowRight className="w-4 h-4" />
                  </BoutonPrincipal>
                  <button
                    type="button"
                    onClick={() => allerVersAcces('invitation')}
                    className="text-sm font-semibold text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-400 underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {tr.hero.boutonInvitation}
                  </button>
                </div>

                <div className="mt-5 text-xs text-slate-500 dark:text-slate-400">
                  {tr.hero.noteDemo}
                </div>
              </div>

              <div className="lg:col-span-7 min-w-0">
                <ApercuProduitHero
                  langue={langue}
                  nomPlateforme={plateforme.platformName || 'ClairLivre'}
                />
              </div>
            </div>

            {/* Bandeau de faits chiffrés pleine largeur (surface contrastée, police display nette) */}
            <div className="mt-7 lg:mt-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-[0_1px_3px_rgba(15,23,42,0.04)] px-5 py-4 sm:px-6 sm:py-4 grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-4 lg:gap-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800">
              <div className="min-w-0 lg:pr-6">
                <div className="font-display text-base sm:text-lg font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
                  {tr.faits.m1Titre}
                </div>
                <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-snug">
                  {tr.faits.m1Desc}
                </div>
              </div>
              <div className="min-w-0 lg:px-6">
                <div className="font-display text-base sm:text-lg font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
                  {tr.faits.m2Titre}
                </div>
                <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-snug">
                  {tr.faits.m2Desc}
                </div>
              </div>
              <div className="min-w-0 lg:px-6">
                <div className="font-display text-base sm:text-lg font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
                  {tr.faits.m3Titre}
                </div>
                <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-snug">
                  {tr.faits.m3Desc}
                </div>
              </div>
              <div className="min-w-0 lg:pl-6">
                <div className="font-display text-base sm:text-lg font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
                  {tr.faits.m4Titre}
                </div>
                <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-snug">
                  {tr.faits.m4Desc}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section Capacités principales (Bento asymétrique) */}
        <section id="modules" className="max-w-[1320px] mx-auto px-4 sm:px-6 py-12">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {tr.capacites.titre}
            </h2>
            <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-300">
              {tr.capacites.sousTitre}
            </p>
          </div>

          <div id="comptabilite" className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-5">
            {capacitesPhares.map((cap) => (
              <article
                key={cap.numero}
                className={`${cap.span} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between`}
              >
                <div>
                  <div className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                    {cap.numero}.
                  </div>
                  <h3 className="mt-2 font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                    {cap.titre}
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {cap.description}
                  </p>
                </div>
                <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200">
                  {cap.resultat}
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Section Secteurs */}
        <section
          id="secteurs"
          className="border-y border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60"
        >
          <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-14">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="max-w-2xl">
                <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  {tr.secteurs.titre}
                </h2>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                  {tr.secteurs.sousTitre}
                </p>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {tr.secteurs.badgeMulti}
              </div>
            </div>

            <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-6">
              {secteursSupportes.map((sec) => (
                <div
                  key={sec.id}
                  className="pt-4 border-t border-slate-200 dark:border-slate-800"
                >
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">{sec.nom}</h3>
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {sec.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Section Accès espace (Connexion / Inscription / Invitation) & Demande de présentation */}
        <section id="acces-espace" className="max-w-[1320px] mx-auto px-4 sm:px-6 py-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Console d'accès 3 parcours : Se connecter / Créer un compte / Invitation */}
            <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <Lock className="w-3.5 h-3.5" />
                  <span>{tr.acces.badge}</span>
                </div>
                <h2 className="mt-2 font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
                  {tr.acces.titre}
                </h2>
                <p className="mt-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                  {tr.acces.sousTitre}
                </p>

                <div className="mt-5">
                  <OngletsSegmentes
                    activeTab={ongletAcces}
                    onChange={(id) => {
                      setOngletAcces(id as 'connexion' | 'inscription' | 'invitation');
                      setErreurConnexion(null);
                      setErreurInscription(null);
                      setErreurInvitation(null);
                    }}
                    tabs={[
                      { id: 'connexion', label: tr.acces.tabConnexion },
                      { id: 'inscription', label: tr.acces.tabInscription },
                      {
                        id: 'invitation',
                        label: tr.acces.tabInvitation,
                        count: invitationsEnAttenteDisponibles.length || undefined,
                      },
                    ]}
                  />
                </div>

                {/* PARCOURS 1 : SE CONNECTER (EMAIL/USERNAME OU TÉLÉPHONE+OTP) + MOT DE PASSE OUBLIÉ + GOOGLE + ACCÈS DÉMO RAPIDE */}
                {ongletAcces === 'connexion' && modaleConnexionOuverte && (
                  <div className="mt-6 min-h-[340px]" aria-hidden="true" />
                )}
                {(ongletAcces === 'connexion' || modaleConnexionOuverte) &&
                  envelopperFormulaireConnexion(
                    <div className={modaleConnexionOuverte ? 'space-y-5' : 'mt-6 space-y-5'}>
                    {motDePasseOublieOuvert ? (
                      !resetChallenge ? (
                        <form onSubmit={gererDemandeResetMotDePasse} className="space-y-4">
                          <div className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-4">
                            <div className="flex items-start gap-3">
                              <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                                <KeyRound className="w-4 h-4" />
                              </div>
                              <div>
                                <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                                  {tr.acces.resetTitre}
                                </div>
                                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                                  {tr.acces.resetDesc}
                                </p>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                              <div className="sm:col-span-2">
                                <label htmlFor="reset-identifier" className="block text-xs font-semibold mb-1">
                                  {tr.acces.resetLabelIdentifiant}
                                </label>
                                <input
                                  id="reset-identifier"
                                  type="text"
                                  required
                                  autoFocus
                                  value={resetIdentifiant}
                                  onChange={(e) => setResetIdentifiant(e.target.value)}
                                  placeholder={tr.acces.resetPlaceholderIdentifiant}
                                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                                />
                              </div>
                              <div>
                                <label htmlFor="reset-canal" className="block text-xs font-semibold mb-1">
                                  {tr.acces.resetLabelCanal}
                                </label>
                                <select
                                  id="reset-canal"
                                  value={resetCanal}
                                  onChange={(e) => setResetCanal(e.target.value as 'auto' | 'email' | 'sms')}
                                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                                >
                                  <option value="auto">{tr.acces.resetCanalAuto}</option>
                                  <option value="email">{tr.acces.resetCanalEmail}</option>
                                  <option value="sms">{tr.acces.resetCanalSms}</option>
                                </select>
                              </div>
                            </div>

                            {resetErreur && (
                              <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                                {resetErreur}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setMotDePasseOublieOuvert(false);
                                  setResetErreur(null);
                                }}
                                className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                              >
                                {tr.acces.resetRetour}
                              </button>
                              <BoutonPrincipal type="submit" disabled={resetEnCours}>
                                {resetEnCours ? tr.acces.resetEnvoiEnCours : tr.acces.resetEnvoyer}
                                <ArrowRight className="w-4 h-4" />
                              </BoutonPrincipal>
                            </div>
                          </div>
                        </form>
                      ) : (
                        <form onSubmit={gererConfirmationResetMotDePasse} className="space-y-4">
                          <div className="p-4 sm:p-5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-4">
                            <div>
                              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                                {tr.acces.resetEtape2Titre}
                              </div>
                              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                                {resetChallenge.message ||
                                  t('accueil.acces.resetMsgDefaut', undefined, {
                                    canal:
                                      resetChallenge.channel === 'sms'
                                        ? tr.acces.resetParSms
                                        : tr.acces.resetParEmail,
                                  })}{' '}
                                <span className="font-mono text-slate-500 dark:text-slate-400">
                                  (
                                  {secondesExpirationReset > 0
                                    ? t('accueil.acces.resetValidePendant', undefined, {
                                        duree: formaterMinuteSeconde(secondesExpirationReset),
                                      })
                                    : tr.acces.resetExpire}
                                  )
                                </span>
                              </p>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                              <div>
                                <label htmlFor="reset-code" className="block text-xs font-semibold mb-1">
                                  {tr.acces.resetLabelCode}
                                </label>
                                <input
                                  id="reset-code"
                                  type="text"
                                  inputMode="numeric"
                                  autoComplete="one-time-code"
                                  maxLength={6}
                                  required
                                  autoFocus
                                  value={resetCode}
                                  onChange={(e) => setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                                  placeholder="000000"
                                  className="w-full px-3 py-2 text-sm font-mono tracking-[0.3em] text-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                                />
                              </div>
                              <div>
                                <label htmlFor="reset-new-password" className="block text-xs font-semibold mb-1">
                                  {tr.acces.resetLabelNouveauMdp}
                                </label>
                                <ChampMotDePasse
                                  id="reset-new-password"
                                  autoComplete="new-password"
                                  required
                                  minLength={8}
                                  value={resetNouveauMdp}
                                  onChange={(e) => setResetNouveauMdp(e.target.value)}
                                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                                />
                              </div>
                              <div>
                                <label htmlFor="reset-confirm-password" className="block text-xs font-semibold mb-1">
                                  {tr.acces.resetLabelConfirmer}
                                </label>
                                <ChampMotDePasse
                                  id="reset-confirm-password"
                                  autoComplete="new-password"
                                  required
                                  minLength={8}
                                  value={resetConfirmMdp}
                                  onChange={(e) => setResetConfirmMdp(e.target.value)}
                                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                                />
                              </div>
                            </div>

                            <IndicateurRobustesseMotDePasse
                              password={resetNouveauMdp}
                              confirmation={resetConfirmMdp}
                              email={resetIdentifiant.includes('@') ? resetIdentifiant : undefined}
                              username={!resetIdentifiant.includes('@') ? resetIdentifiant : undefined}
                            />

                            {resetErreur && (
                              <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                                {resetErreur}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2.5">
                              <div className="flex flex-wrap items-center gap-3">
                                <button
                                  type="button"
                                  disabled={resetEnCours || secondesRenvoiReset > 0}
                                  onClick={() => void gererRenvoiCodeReset()}
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50 cursor-pointer"
                                >
                                  <RefreshCw className="w-3.5 h-3.5" />
                                  {secondesRenvoiReset > 0
                                    ? t('accueil.acces.smsRenvoyerDans', undefined, { sec: secondesRenvoiReset })
                                    : tr.acces.smsRenvoyer}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResetChallenge(null);
                                    setResetErreur(null);
                                  }}
                                  className="text-xs text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                                >
                                  {tr.acces.resetModifierIdentifiant}
                                </button>
                              </div>
                              <BoutonPrincipal
                                type="submit"
                                disabled={resetEnCours || resetCode.length !== 6 || secondesExpirationReset <= 0}
                              >
                                {resetEnCours ? tr.acces.resetValidationEnCours : tr.acces.resetEnregistrer}
                                <ArrowRight className="w-4 h-4" />
                              </BoutonPrincipal>
                            </div>
                          </div>
                        </form>
                      )
                    ) : pendingPhoneChallenge ? (
                      <form onSubmit={gererValidationOtpSms} className="space-y-4">
                        <div className="p-4 sm:p-5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 space-y-4">
                          <div className="flex items-start gap-3">
                            <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                              <MessageSquare className="w-4 h-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                                {tr.acces.smsTitre}
                              </div>
                              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                                {tr.acces.smsEnvoyeA}{' '}
                                <strong className="font-mono text-slate-900 dark:text-slate-100">
                                  {pendingPhoneChallenge.maskedPhone}
                                </strong>
                                .
                              </p>
                              <div className="mt-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-400">
                                {secondesExpirationOtp > 0
                                  ? t('accueil.acces.smsExpireDans', undefined, {
                                      duree: formaterMinuteSeconde(secondesExpirationOtp),
                                    })
                                  : tr.acces.smsCodeExpire}
                              </div>
                            </div>
                          </div>

                          <div>
                            <label htmlFor="login-sms-otp" className="block text-xs font-semibold mb-1.5">
                              {tr.acces.smsLabelCode}
                            </label>
                            <input
                              id="login-sms-otp"
                              type="text"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              maxLength={6}
                              required
                              autoFocus
                              value={otpCodeSms}
                              onChange={(e) => setOtpCodeSms(e.target.value.replace(/\D/g, '').slice(0, 6))}
                              placeholder="000000"
                              className="w-full sm:w-56 px-3.5 py-2.5 text-base font-mono tracking-[0.35em] text-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                            />
                          </div>

                          {erreurConnexion && (
                            <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                              {erreurConnexion}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2.5">
                            <BoutonPrincipal
                              type="submit"
                              disabled={
                                connexionEnCours ||
                                otpCodeSms.length !== 6 ||
                                secondesExpirationOtp <= 0
                              }
                            >
                              {connexionEnCours ? tr.acces.smsVerifEnCours : tr.acces.smsValider}
                              <ArrowRight className="w-4 h-4" />
                            </BoutonPrincipal>
                            <BoutonSecondaire
                              type="button"
                              disabled={connexionEnCours || secondesRenvoiOtp > 0}
                              onClick={() => void gererRenvoiOtpSms()}
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              {secondesRenvoiOtp > 0
                                ? t('accueil.acces.smsRenvoyerDans', undefined, { sec: secondesRenvoiOtp })
                                : tr.acces.smsRenvoyer}
                            </BoutonSecondaire>
                            <button
                              type="button"
                              onClick={() => {
                                annulerDefiOtpTelephone();
                                setOtpCodeSms('');
                                setErreurConnexion(null);
                              }}
                              className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline px-2 py-1.5 cursor-pointer"
                            >
                              {tr.acces.smsModifierNumero}
                            </button>
                          </div>
                        </div>
                      </form>
                    ) : (
                      <>
                        <div className="space-y-3">
                          <button
                            type="button"
                            disabled={googleEnCours}
                            onClick={() => void ouvrirModaleGoogle({ flow: 'login' })}
                            className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 transition-colors cursor-pointer disabled:opacity-60"
                          >
                            <IconeGoogle className="w-4 h-4" />
                            <span className="whitespace-nowrap">
                              {googleEnCours ? tr.acces.verifGoogleEnCours : tr.acces.continuerGoogle}
                            </span>
                          </button>

                          <div className="relative flex items-center py-1">
                            <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                            <span className="mx-3 text-[11px] font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap">
                              {tr.acces.ou}
                            </span>
                            <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                          </div>
                        </div>

                        <div
                          role="tablist"
                          aria-label={tr.acces.modeConnexionAria}
                          className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={modeConnexion === 'identifiant'}
                            onClick={() => {
                              setModeConnexion('identifiant');
                              setErreurConnexion(null);
                            }}
                            className={`flex items-center justify-center gap-2 px-3 py-2 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                              modeConnexion === 'identifiant'
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                            }`}
                          >
                            <Mail className="w-3.5 h-3.5 shrink-0" />
                            <span>{tr.acces.tabEmailUsername}</span>
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={modeConnexion === 'telephone'}
                            onClick={() => {
                              setModeConnexion('telephone');
                              setEtape2FA(null);
                              setErreurConnexion(null);
                            }}
                            className={`flex items-center justify-center gap-2 px-3 py-2 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                              modeConnexion === 'telephone'
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                            }`}
                          >
                            <Phone className="w-3.5 h-3.5 shrink-0" />
                            <span>{tr.acces.tabTelephone}</span>
                          </button>
                        </div>

                        {modeConnexion === 'identifiant' ? (
                          <form onSubmit={gererSoumissionConnexion} className="space-y-4">
                            {!etape2FA ? (
                              <>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                  <div>
                                    <label htmlFor="login-identifier" className="block text-xs font-semibold mb-1">
                                      {tr.acces.labelIdentifiant}
                                    </label>
                                    <input
                                      id="login-identifier"
                                      type="text"
                                      autoComplete="username"
                                      required
                                      value={loginIdentifiant}
                                      onChange={(e) => setLoginIdentifiant(e.target.value)}
                                      placeholder={tr.acces.placeholderIdentifiant}
                                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                                    />
                                  </div>
                                  <div>
                                    <label htmlFor="login-password" className="block text-xs font-semibold mb-1">
                                      {tr.acces.labelMotDePasse}
                                    </label>
                                    <ChampMotDePasse
                                      id="login-password"
                                      autoComplete="current-password"
                                      required
                                      minLength={6}
                                      value={loginMotDePasse}
                                      onChange={(e) => setLoginMotDePasse(e.target.value)}
                                      placeholder={tr.acces.placeholderMotDePasse}
                                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                                    />
                                  </div>
                                </div>
                                {succesConnexion && (
                                  <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-200">
                                    {succesConnexion}
                                  </div>
                                )}
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                  <span>{tr.acces.aideIdentifiant}</span>
                                  <button
                                    type="button"
                                    onClick={ouvrirMotDePasseOublie}
                                    className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline shrink-0 cursor-pointer"
                                  >
                                    {tr.acces.motDePasseOublie}
                                  </button>
                                </div>
                              </>
                            ) : (
                              <div className="p-4 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-3">
                                <div className="flex items-start gap-2.5 text-xs">
                                  <KeyRound className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                                  <div>
                                    <div className="font-bold text-slate-900 dark:text-slate-100">
                                      {tr.acces.titre2FA}
                                    </div>
                                    <div className="text-slate-600 dark:text-slate-300 mt-0.5">
                                      {tr.acces.compteLabel} <strong>{etape2FA.name}</strong> · {etape2FA.role} ·{' '}
                                      {etape2FA.companyName}
                                    </div>
                                  </div>
                                </div>
                                <div>
                                  <label htmlFor="login-2fa" className="block text-xs font-semibold mb-1">
                                    {tr.acces.code2FALabel}
                                  </label>
                                  <input
                                    id="login-2fa"
                                    type="text"
                                    inputMode="numeric"
                                    maxLength={6}
                                    required
                                    autoFocus
                                    value={loginCode2FA}
                                    onChange={(e) => setLoginCode2FA(e.target.value.replace(/\D/g, '').slice(0, 6))}
                                    placeholder="000000"
                                    className="w-full sm:w-52 px-3 py-2 text-sm font-mono tracking-widest rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                                  />
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <BoutonPrincipal type="submit" disabled={connexionEnCours}>
                                    {tr.acces.valider2FA} <ArrowRight className="w-4 h-4" />
                                  </BoutonPrincipal>
                                  <BoutonSecondaire
                                    onClick={() => {
                                      setEtape2FA(null);
                                      setLoginCode2FA('');
                                      setErreurConnexion(null);
                                    }}
                                  >
                                    {tr.acces.changerCompte}
                                  </BoutonSecondaire>
                                </div>
                              </div>
                            )}

                            {erreurConnexion && (
                              <div
                                className={`p-3 rounded-lg border text-xs ${
                                  compteGoogleRequisConnexion
                                    ? 'border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                                    : 'border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                                }`}
                              >
                                <p>{erreurConnexion}</p>
                                {compteGoogleRequisConnexion && (
                                  <div className="mt-2.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setErreurConnexion(null);
                                        setCompteGoogleRequisConnexion(false);
                                        void ouvrirModaleGoogle({ flow: 'login' });
                                      }}
                                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition-colors"
                                    >
                                      <IconeGoogle className="w-3.5 h-3.5" />
                                      {tr.acces.boutonContinuerAvecGoogle}
                                    </button>
                                  </div>
                                )}
                                {emailNonVerifieConnexion && (
                                  <CarteConfirmationEmailEnAttente
                                    variante="inline"
                                    email={emailNonVerifieConnexion}
                                  />
                                )}
                              </div>
                            )}

                            {!etape2FA && (
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="text-xs text-slate-500 dark:text-slate-400">
                                  {tr.acces.pasDeDossier}{' '}
                                  <button
                                    type="button"
                                    onClick={() => basculerDepuisConnexionVers('inscription')}
                                    className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                                  >
                                    {tr.acces.tabInscription}
                                  </button>
                                </div>
                                <BoutonPrincipal type="submit" disabled={connexionEnCours}>
                                  {connexionEnCours ? tr.acces.connexionEnCours : tr.acces.boutonConnexion}
                                  <ArrowRight className="w-4 h-4" />
                                </BoutonPrincipal>
                              </div>
                            )}
                          </form>
                        ) : (
                          <form onSubmit={gererSoumissionTelephone} className="space-y-4">
                            <ChampTelephoneInternational
                              id="login-phone"
                              label={tr.acces.labelTelVerifie}
                              countryCode={loginPaysTelephone}
                              value={loginNumeroTelephone}
                              onChangeCountry={setLoginPaysTelephone}
                              onChangeValue={setLoginNumeroTelephone}
                              required
                            />

                            <div>
                              <label htmlFor="login-phone-password" className="block text-xs font-semibold mb-1">
                                {tr.acces.labelMotDePasse}
                              </label>
                              <ChampMotDePasse
                                id="login-phone-password"
                                autoComplete="current-password"
                                required
                                minLength={6}
                                value={loginTelephoneMotDePasse}
                                onChange={(e) => setLoginTelephoneMotDePasse(e.target.value)}
                                placeholder={tr.acces.placeholderMdpHabituel}
                                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                              />
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                              <span>
                                {tr.acces.aideSmsPrefix} <strong>{tr.acces.monProfil}</strong>.
                              </span>
                              <button
                                type="button"
                                onClick={ouvrirMotDePasseOublie}
                                className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline shrink-0 cursor-pointer"
                              >
                                {tr.acces.motDePasseOublie}
                              </button>
                            </div>

                            {erreurConnexion && (
                              <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                                {erreurConnexion}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                {tr.acces.pasDeDossier}{' '}
                                <button
                                  type="button"
                                  onClick={() => basculerDepuisConnexionVers('inscription')}
                                  className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                                >
                                  {tr.acces.tabInscription}
                                </button>
                              </div>
                              <BoutonPrincipal type="submit" disabled={connexionEnCours}>
                                {connexionEnCours ? tr.acces.envoiCodeEnCours : tr.acces.continuer}
                                <ArrowRight className="w-4 h-4" />
                              </BoutonPrincipal>
                            </div>
                          </form>
                        )}
                      </>
                    )}

                    </div>
                  )}

                {/* PARCOURS 2 : CRÉER UN COMPTE (INSCRIPTION + PARAMÉTRAGE ENTREPRISE) */}
                {ongletAcces === 'inscription' && modaleInscriptionOuverte && (
                  <div className="mt-6 min-h-[340px]" aria-hidden="true" />
                )}
                {(ongletAcces === 'inscription' || modaleInscriptionOuverte) &&
                  envelopperFormulaireInscription(
                    !plateforme.allowPublicSignup ? (
                      <div
                        className={`${
                          modaleInscriptionOuverte ? '' : 'mt-6 '
                        }p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-600 dark:text-slate-300 space-y-2`}
                      >
                        <div className="font-bold text-slate-900 dark:text-slate-100">
                          {tr.acces.insPubDesactiveeTitre}
                        </div>
                        <p>
                          {t('accueil.acces.insPubDesactiveeDesc1', undefined, { nom: plateforme.platformName })}{' '}
                          <strong>{tr.acces.tabInvitation}</strong> {tr.acces.insPubDesactiveeDesc2}
                        </p>
                      </div>
                    ) : (
                      <form
                        onSubmit={gererSoumissionInscription}
                        className={modaleInscriptionOuverte ? 'space-y-5' : 'mt-6 space-y-5'}
                      >
                        {attenteVerifEmailInscription ? (
                          <CarteConfirmationEmailEnAttente
                            variante="carte"
                            email={attenteVerifEmailInscription.email}
                            messageInitial={attenteVerifEmailInscription.message}
                            emailSentInitial={attenteVerifEmailInscription.emailSent}
                            cooldownInitial={attenteVerifEmailInscription.cooldown ?? 60}
                            devVerificationUrlInitial={attenteVerifEmailInscription.devVerificationUrl}
                            onAllerConnexion={(emailConfirme) => {
                              setLoginIdentifiant(emailConfirme);
                              setModeConnexion('identifiant');
                              setErreurConnexion(null);
                              setEmailNonVerifieConnexion(null);
                              setAttenteVerifEmailInscription(null);
                              setEtapeInscription(1);
                              setEtapeMaxInscription(1);
                              if (modaleInscriptionOuverte) {
                                setModaleInscriptionOuverte(false);
                                setModaleConnexionOuverte(true);
                              } else {
                                setOngletAcces('connexion');
                              }
                            }}
                          />
                        ) : (
                          (() => {
                            const etapesVisibles: {
                              id: 1 | 2 | 3 | 4;
                              label: string;
                              icon: React.ComponentType<{ className?: string }>;
                            }[] = googleOnboarding
                              ? [
                                  { id: 1, label: 'Compte', icon: UserPlus },
                                  { id: 3, label: 'Entreprise', icon: Building2 },
                                  { id: 4, label: 'Formule', icon: CreditCard },
                                ]
                              : [
                                  { id: 1, label: 'Compte', icon: UserPlus },
                                  { id: 2, label: 'Sécurité', icon: ShieldCheck },
                                  { id: 3, label: 'Entreprise', icon: Building2 },
                                  { id: 4, label: 'Formule', icon: CreditCard },
                                ];
                            const indexActif = Math.max(
                              0,
                              etapesVisibles.findIndex((s) => s.id === etapeInscription)
                            );
                            const classesLargeur =
                              etapesVisibles.length === 3
                                ? ['w-1/3', 'w-2/3', 'w-full'][indexActif]
                                : ['w-1/4', 'w-2/4', 'w-3/4', 'w-full'][indexActif];
                            const packSelectionne = obtenirPackPays(insPackCode);

                            return (
                              <>
                                {/* En-tête de progression multi-étapes */}
                                <div className="space-y-3">
                                  <div className="flex items-center justify-between gap-2 text-xs">
                                    <span className="font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                                      Étape {indexActif + 1} sur {etapesVisibles.length}
                                    </span>
                                    {googleOnboarding && (
                                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                        <CheckCircle2 className="w-3.5 h-3.5" /> {tr.acces.insVerifieGoogle}
                                      </span>
                                    )}
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300 ease-out ${classesLargeur}`}
                                    />
                                  </div>
                                  <nav
                                    aria-label="Étapes d'inscription"
                                    className={`grid gap-2 ${
                                      etapesVisibles.length === 3 ? 'grid-cols-3' : 'grid-cols-4'
                                    }`}
                                  >
                                    {etapesVisibles.map((s, idx) => {
                                      const estActuelle = s.id === etapeInscription;
                                      const estTerminee = idx < indexActif;
                                      const cliquable = s.id <= etapeMaxInscription && !inscriptionEnCours;
                                      return (
                                        <button
                                          key={s.id}
                                          type="button"
                                          disabled={!cliquable}
                                          onClick={() => allerEtapeInscription(s.id)}
                                          className={`flex items-center gap-1.5 text-left text-xs transition-colors ${
                                            estActuelle
                                              ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                                              : estTerminee
                                                ? 'font-medium text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer'
                                                : 'text-slate-400 dark:text-slate-500 cursor-default'
                                          }`}
                                        >
                                          <span
                                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold tabular-nums ${
                                              estActuelle
                                                ? 'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500'
                                                : estTerminee
                                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                                  : 'border-slate-200 bg-white text-slate-400 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-500'
                                            }`}
                                          >
                                            {estTerminee ? <Check className="w-3 h-3 stroke-[3]" /> : idx + 1}
                                          </span>
                                          <span className="truncate hidden sm:inline">{s.label}</span>
                                        </button>
                                      );
                                    })}
                                  </nav>
                                </div>

                                {erreurInscription && (
                                  <div
                                    role="alert"
                                    className="p-3 rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300"
                                  >
                                    {erreurInscription}
                                  </div>
                                )}

                                {/* ÉTAPE 1 : Identité du compte */}
                                {etapeInscription === 1 && (
                                  <div className="space-y-4">
                                    <div className="space-y-1">
                                      <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                                        {tr.acces.insEtape1}
                                      </h3>
                                      <p className="text-xs text-slate-500 dark:text-slate-400">
                                        Renseignez vos coordonnées ou utilisez Google pour gagner du temps.
                                      </p>
                                    </div>

                                    {!googleOnboarding ? (
                                      <div className="space-y-3">
                                        <button
                                          type="button"
                                          disabled={googleEnCours}
                                          onClick={() => void ouvrirModaleGoogle({ flow: 'register' })}
                                          className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 transition-colors cursor-pointer disabled:opacity-60"
                                        >
                                          <IconeGoogle className="w-4 h-4" />
                                          <span className="whitespace-nowrap">
                                            {googleEnCours ? tr.acces.verifGoogleEnCours : tr.acces.continuerGoogle}
                                          </span>
                                        </button>
                                        <div className="relative flex items-center py-0.5">
                                          <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                                          <span className="mx-3 text-[11px] font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap">
                                            {tr.acces.ouManuellement}
                                          </span>
                                          <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                                        <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-100">
                                          <IconeGoogle className="w-4 h-4" />
                                          <span>
                                            {tr.acces.insCompteGoogleVerifie}{' '}
                                            <strong>{googleOnboarding.email}</strong>
                                          </span>
                                        </div>
                                        <div className="flex items-center gap-3">
                                          <button
                                            type="button"
                                            onClick={() => void ouvrirModaleGoogle({ flow: 'register' })}
                                            className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                                          >
                                            {tr.acces.changerCompte}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setGoogleOnboarding(null);
                                              setInsNom('');
                                              setInsCourriel('');
                                              reinitialiserOtpEmailInscription();
                                              setEtapeMaxInscription(1);
                                            }}
                                            className="font-medium text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                                          >
                                            {tr.acces.insSaisieClassique}
                                          </button>
                                        </div>
                                      </div>
                                    )}

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                      <div>
                                        <label htmlFor="ins-nom" className="block text-xs font-semibold mb-1">
                                          {tr.acces.insLabelNom}
                                        </label>
                                        <input
                                          id="ins-nom"
                                          type="text"
                                          autoFocus
                                          readOnly={Boolean(googleOnboarding)}
                                          value={insNom}
                                          onChange={(e) => {
                                            setInsNom(e.target.value);
                                            if (erreurInscription) setErreurInscription(null);
                                          }}
                                          placeholder={tr.acces.insPlaceholderNom}
                                          className={`w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 ${
                                            googleOnboarding
                                              ? 'bg-slate-100 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 cursor-not-allowed'
                                              : 'bg-white dark:bg-slate-950'
                                          }`}
                                        />
                                      </div>
                                      <div>
                                        <label htmlFor="ins-courriel" className="block text-xs font-semibold mb-1">
                                          {tr.acces.insLabelCourriel}
                                        </label>
                                        <input
                                          id="ins-courriel"
                                          type="email"
                                          readOnly={Boolean(googleOnboarding)}
                                          value={insCourriel}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            setInsCourriel(val);
                                            if (insEmailVerifiedFor && val.trim().toLowerCase() !== insEmailVerifiedFor) {
                                              reinitialiserOtpEmailInscription();
                                              setEtapeMaxInscription((m) => (m > 2 ? 2 : m));
                                            }
                                            if (erreurInscription) setErreurInscription(null);
                                          }}
                                          placeholder={tr.acces.insPlaceholderCourriel}
                                          className={`w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 ${
                                            googleOnboarding
                                              ? 'bg-slate-100 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 cursor-not-allowed'
                                              : 'bg-white dark:bg-slate-950'
                                          }`}
                                        />
                                      </div>
                                      <div className="sm:col-span-2">
                                        <ChampTelephoneInternational
                                          id="ins-telephone"
                                          label={tr.acces.insLabelTelOpt}
                                          countryCode={insPaysTelephone}
                                          value={insTelephone}
                                          onChangeCountry={setInsPaysTelephone}
                                          onChangeValue={setInsTelephone}
                                          hint={tr.acces.insAideTelOpt}
                                        />
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* ÉTAPE 2 : Sécurité du compte & vérification e-mail obligatoire */}
                                {etapeInscription === 2 && !googleOnboarding && (
                                  <div className="space-y-4">
                                    <div className="space-y-1">
                                      <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                                        Sécurisez votre compte
                                      </h3>
                                      <p className="text-xs text-slate-500 dark:text-slate-400">
                                        Vérifiez votre adresse courriel et choisissez un mot de passe robuste avant de créer votre entreprise.
                                      </p>
                                    </div>

                                    {/* Carte obligatoire de vérification OTP de l'adresse courriel */}
                                    <div
                                      className={`rounded-xl border p-4 space-y-3 ${
                                        estEmailInscriptionVerifie
                                          ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30'
                                          : 'border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/60'
                                      }`}
                                    >
                                      <div className="flex flex-wrap items-start justify-between gap-2">
                                        <div className="flex items-start gap-2.5 min-w-0">
                                          <div
                                            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                                              estEmailInscriptionVerifie
                                                ? 'bg-emerald-600 text-white'
                                                : 'bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-emerald-700 dark:text-emerald-400'
                                            }`}
                                          >
                                            {estEmailInscriptionVerifie ? (
                                              <CheckCircle2 className="w-4 h-4" />
                                            ) : (
                                              <Mail className="w-4 h-4" />
                                            )}
                                          </div>
                                          <div className="min-w-0">
                                            <p className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                              {estEmailInscriptionVerifie
                                                ? 'Adresse courriel vérifiée'
                                                : 'Vérification obligatoire du courriel'}
                                            </p>
                                            <p className="text-xs text-slate-600 dark:text-slate-300 font-mono truncate">
                                              {insCourriel.trim()}
                                            </p>
                                          </div>
                                        </div>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setErreurInscription(null);
                                            setEtapeInscription(1);
                                          }}
                                          className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                                        >
                                          Modifier l&apos;adresse courriel
                                        </button>
                                      </div>

                                      {!estEmailInscriptionVerifie && (
                                        <div className="space-y-2.5 pt-1">
                                          <div className="flex flex-col sm:flex-row gap-2">
                                            <input
                                              id="ins-email-otp"
                                              type="text"
                                              inputMode="numeric"
                                              autoComplete="one-time-code"
                                              maxLength={6}
                                              value={insEmailOtpCode}
                                              onChange={(e) => {
                                                setInsEmailOtpCode(
                                                  e.target.value.replace(/\D+/g, '').slice(0, 6)
                                                );
                                                if (insEmailOtpErreur) setInsEmailOtpErreur(null);
                                              }}
                                              onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                  e.preventDefault();
                                                  void verifierOtpEmailInscriptionAction();
                                                }
                                              }}
                                              placeholder="Code à 6 chiffres"
                                              aria-label="Code de vérification e-mail à 6 chiffres"
                                              className="flex-1 min-w-0 px-3.5 py-2.5 text-sm font-mono tabular-nums tracking-[0.28em] text-center font-semibold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                                            />
                                            <button
                                              type="button"
                                              disabled={
                                                insEmailOtpVerifEnCours ||
                                                insEmailOtpCode.replace(/\D+/g, '').length !== 6
                                              }
                                              onClick={() => void verifierOtpEmailInscriptionAction()}
                                              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                                            >
                                              <CheckCircle2 className="w-3.5 h-3.5" />
                                              <span>
                                                {insEmailOtpVerifEnCours
                                                  ? 'Vérification…'
                                                  : 'Vérifier le code'}
                                              </span>
                                            </button>
                                          </div>

                                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                            <button
                                              type="button"
                                              disabled={insEmailOtpEnvoiEnCours || insEmailOtpCooldown > 0}
                                              onClick={() => void envoyerOtpEmailInscription(true)}
                                              className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50 disabled:no-underline cursor-pointer"
                                            >
                                              <RefreshCw
                                                className={`w-3 h-3 ${insEmailOtpEnvoiEnCours ? 'animate-spin' : ''}`}
                                              />
                                              <span>
                                                {insEmailOtpEnvoiEnCours
                                                  ? 'Envoi en cours…'
                                                  : insEmailOtpCooldown > 0
                                                    ? `Renvoyer le code (${insEmailOtpCooldown} s)`
                                                    : 'Renvoyer le code'}
                                              </span>
                                            </button>
                                            {insEmailOtpExpiresIn > 0 && (
                                              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                                Valable encore {formaterCompteReboursOtp(insEmailOtpExpiresIn)}
                                              </span>
                                            )}
                                          </div>

                                          {!insEmailOtpProviderConfigured && (
                                            <div className="p-2.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-[11px] text-amber-900 dark:text-amber-200 space-y-1">
                                              <p className="font-medium">
                                                Service d&apos;envoi d&apos;e-mail non configuré : ajoutez{' '}
                                                <span className="font-mono">RESEND_API_KEY</span> ou{' '}
                                                <span className="font-mono">EMAIL_WEBHOOK_URL</span> côté serveur.
                                              </p>
                                              {insEmailOtpDevCode && (
                                                <p className="font-mono tabular-nums">
                                                  Code de test (mode aperçu) : <strong>{insEmailOtpDevCode}</strong>
                                                </p>
                                              )}
                                            </div>
                                          )}

                                          {insEmailOtpSucces && (
                                            <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                                              {insEmailOtpSucces}
                                            </p>
                                          )}
                                          {insEmailOtpErreur && (
                                            <p className="text-[11px] font-medium text-red-700 dark:text-red-300">
                                              {insEmailOtpErreur}
                                            </p>
                                          )}
                                        </div>
                                      )}
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                      <div className="sm:col-span-2">
                                        <label htmlFor="ins-username" className="block text-xs font-semibold mb-1">
                                          {tr.acces.insLabelUsernameOpt}
                                        </label>
                                        <input
                                          id="ins-username"
                                          type="text"
                                          autoFocus
                                          value={insUsername}
                                          onChange={(e) => setInsUsername(e.target.value)}
                                          placeholder={tr.acces.insPlaceholderUsernameOpt}
                                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                                        />
                                      </div>
                                      <div>
                                        <label htmlFor="ins-pass" className="block text-xs font-semibold mb-1">
                                          {tr.acces.insLabelMdp}
                                        </label>
                                        <ChampMotDePasse
                                          id="ins-pass"
                                          autoComplete="new-password"
                                          minLength={8}
                                          value={insMotDePasse}
                                          onChange={(e) => setInsMotDePasse(e.target.value)}
                                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                                        />
                                      </div>
                                      <div>
                                        <label htmlFor="ins-confirm" className="block text-xs font-semibold mb-1">
                                          {tr.acces.insLabelConfirmMdp}
                                        </label>
                                        <ChampMotDePasse
                                          id="ins-confirm"
                                          autoComplete="new-password"
                                          minLength={8}
                                          value={insConfirmation}
                                          onChange={(e) => setInsConfirmation(e.target.value)}
                                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                                        />
                                      </div>
                                      <div className="sm:col-span-2">
                                        <IndicateurRobustesseMotDePasse
                                          password={insMotDePasse}
                                          confirmation={insConfirmation}
                                          email={insCourriel}
                                          username={insUsername}
                                          fullName={insNom}
                                        />
                                      </div>
                                    </div>

                                    <label className="flex items-center gap-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={ins2FA}
                                        onChange={(e) => setIns2FA(e.target.checked)}
                                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                      />
                                      <span>{tr.acces.insActiver2FA}</span>
                                    </label>
                                  </div>
                                )}

                                {/* ÉTAPE 3 : Paramétrage de l'entreprise */}
                                {etapeInscription === 3 && (
                                  <div className="space-y-4">
                                    <div className="space-y-1">
                                      <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                                        {tr.acces.insEtape2}
                                      </h3>
                                      <p className="text-xs text-slate-500 dark:text-slate-400">
                                        Ces informations servent à générer votre plan comptable et vos règles fiscales.
                                      </p>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                      <div>
                                        <label htmlFor="ins-societe" className="block text-xs font-semibold mb-1">
                                          {tr.acces.insLabelSociete}
                                        </label>
                                        <input
                                          id="ins-societe"
                                          type="text"
                                          autoFocus
                                          value={insSociete}
                                          onChange={(e) => {
                                            setInsSociete(e.target.value);
                                            if (erreurInscription) setErreurInscription(null);
                                          }}
                                          placeholder={tr.acces.insPlaceholderSociete}
                                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                                        />
                                      </div>
                                      <div>
                                        <label htmlFor="ins-secteur" className="block text-xs font-semibold mb-1">
                                          {tr.acces.insLabelSecteur}
                                        </label>
                                        <select
                                          id="ins-secteur"
                                          value={insSecteur}
                                          onChange={(e) =>
                                            setInsSecteur(e.target.value as ParametresEntreprise['sector'])
                                          }
                                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                                        >
                                          {secteursSupportes.map((s) => (
                                            <option key={s.id} value={s.id}>
                                              {s.nom}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                      <div className="sm:col-span-2">
                                        <label htmlFor="ins-pack" className="block text-xs font-semibold mb-1">
                                          {tr.acces.insLabelPackPays}
                                        </label>
                                        <select
                                          id="ins-pack"
                                          value={insPackCode}
                                          onChange={(e) => appliquerPackSignup(e.target.value as CodePackPays)}
                                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                                        >
                                          {packsPays.map((p) => (
                                            <option key={p.code} value={p.code}>
                                              {p.label}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                      <div className="sm:col-span-2">
                                        <label htmlFor="ins-nif" className="block text-xs font-semibold mb-1">
                                          {t('accueil.acces.insLabelNifOpt', undefined, {
                                            label: packSelectionne.taxIdLabel,
                                          })}
                                        </label>
                                        <input
                                          id="ins-nif"
                                          type="text"
                                          value={insNif}
                                          onChange={(e) => setInsNif(e.target.value)}
                                          placeholder={packSelectionne.taxIdPlaceholder}
                                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                                        />
                                      </div>
                                    </div>

                                    <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                                      <button
                                        type="button"
                                        onClick={() => setOptionsRegionalesOuvertes((v) => !v)}
                                        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs cursor-pointer"
                                      >
                                        <span className="text-slate-600 dark:text-slate-300 truncate">
                                          <strong className="text-slate-900 dark:text-slate-100">
                                            {insPays || packSelectionne.countryName}
                                          </strong>
                                          {' · '}
                                          {insVille || packSelectionne.defaultCity}
                                          {' · '}
                                          <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                                            {insDevise}
                                          </span>
                                        </span>
                                        <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                                          <span>Ajuster</span>
                                          {optionsRegionalesOuvertes ? (
                                            <ChevronUp className="w-4 h-4" />
                                          ) : (
                                            <ChevronDown className="w-4 h-4" />
                                          )}
                                        </span>
                                      </button>

                                      {optionsRegionalesOuvertes && (
                                        <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
                                          <div>
                                            <label htmlFor="ins-pays" className="block text-xs font-semibold mb-1">
                                              {tr.acces.insLabelPays}
                                            </label>
                                            <input
                                              id="ins-pays"
                                              type="text"
                                              value={insPays}
                                              onChange={(e) => {
                                                setInsRegionalTouched(true);
                                                setInsPays(e.target.value);
                                              }}
                                              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                                            />
                                          </div>
                                          <div>
                                            <label htmlFor="ins-ville" className="block text-xs font-semibold mb-1">
                                              {tr.acces.insLabelVille}
                                            </label>
                                            <input
                                              id="ins-ville"
                                              type="text"
                                              value={insVille}
                                              onChange={(e) => setInsVille(e.target.value)}
                                              placeholder={packSelectionne.defaultCity}
                                              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                                            />
                                          </div>
                                          <div>
                                            <label htmlFor="ins-devise" className="block text-xs font-semibold mb-1">
                                              {tr.acces.insLabelDevise}
                                            </label>
                                            <select
                                              id="ins-devise"
                                              value={insDevise}
                                              onChange={(e) => {
                                                setInsRegionalTouched(true);
                                                setInsDevise(e.target.value as CodeDevise);
                                              }}
                                              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                                            >
                                              {devisesIso.map((d) => (
                                                <option key={d.code} value={d.code}>
                                                  {libelleDeviseSelonLangue(d.code, langue)}
                                                </option>
                                              ))}
                                            </select>
                                          </div>
                                          <div>
                                            <label htmlFor="ins-exercice" className="block text-xs font-semibold mb-1">
                                              {tr.acces.insLabelExercice}
                                            </label>
                                            <select
                                              id="ins-exercice"
                                              value={insMoisExercice}
                                              onChange={(e) => setInsMoisExercice(Number(e.target.value))}
                                              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                                            >
                                              <option value={1}>{tr.acces.insExJanDec}</option>
                                              <option value={10}>{tr.acces.insExOctSep}</option>
                                              <option value={4}>{tr.acces.insExAvrMar}</option>
                                              <option value={7}>{tr.acces.insExJulJun}</option>
                                            </select>
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                )}

                                {/* ÉTAPE 4 : Formule & récapitulatif final */}
                                {etapeInscription === 4 && (
                                  <div className="space-y-4">
                                    <div className="space-y-1">
                                      <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                                        Choisissez votre formule
                                      </h3>
                                      <p className="text-xs text-slate-500 dark:text-slate-400">
                                        Dernière étape avant l’ouverture de{' '}
                                        <strong className="text-slate-800 dark:text-slate-200">
                                          {insSociete.trim() || 'votre entreprise'}
                                        </strong>
                                        .
                                      </p>
                                    </div>

                                    <SelecteurForfaitSouscription
                                      mode="inscription"
                                      plans={plansCatalogue}
                                      selectedPlanCode={insPlanCode}
                                      selectedModality={insModalite}
                                      selectedCycle={insFrequence}
                                      onChangePlan={setInsPlanCode}
                                      onChangeModality={setInsModalite}
                                      onChangeCycle={setInsFrequence}
                                      onQuoteChange={setInsDevis}
                                    />

                                    <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                                      <div className="truncate">
                                        <strong className="text-slate-900 dark:text-slate-100">
                                          {insSociete.trim()}
                                        </strong>
                                        {' · '}
                                        {insPays || packSelectionne.countryName} ({insDevise})
                                        {' · '}
                                        {insCourriel}
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => allerEtapeInscription(1)}
                                        className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
                                      >
                                        Modifier
                                      </button>
                                    </div>
                                  </div>
                                )}

                                {/* Pied de navigation multi-étapes */}
                                <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                                  {etapeInscription > 1 ? (
                                    <BoutonSecondaire
                                      type="button"
                                      disabled={inscriptionEnCours}
                                      onClick={reculerEtapeInscription}
                                    >
                                      <ArrowLeft className="w-4 h-4" />
                                      <span>Retour</span>
                                    </BoutonSecondaire>
                                  ) : (
                                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                      {tr.acces.insNoteIsolement}
                                    </span>
                                  )}

                                  {etapeInscription < 4 ? (
                                    <BoutonPrincipal
                                      type="button"
                                      disabled={
                                        inscriptionEnCours ||
                                        (etapeInscription === 2 &&
                                          !googleOnboarding &&
                                          !estEmailInscriptionVerifie)
                                      }
                                      onClick={avancerEtapeInscription}
                                    >
                                      <span>Continuer</span>
                                      <ArrowRight className="w-4 h-4" />
                                    </BoutonPrincipal>
                                  ) : (
                                    <BoutonPrincipal
                                      type="submit"
                                      disabled={
                                        inscriptionEnCours ||
                                        (insPlanCode !== 'gratuit_limite' &&
                                          Boolean(insDevis && !insDevis.pricingConfigured))
                                      }
                                    >
                                      {inscriptionEnCours
                                        ? tr.acces.insCreationEnCours
                                        : insPlanCode === 'gratuit_limite'
                                          ? t('accueil.acces.insCreerGratuit', undefined, {
                                              duree: dureeEssaiGratuit,
                                            })
                                          : tr.acces.insCreerEtPayer}{' '}
                                      <ArrowRight className="w-4 h-4" />
                                    </BoutonPrincipal>
                                  )}
                                </div>
                              </>
                            );
                          })()
                        )}
                      </form>
                    )
                  )}

                {/* PARCOURS 3 : REJOINDRE UN DOSSIER SUR INVITATION */}
                {ongletAcces === 'invitation' && (
                  <form onSubmit={gererSoumissionInvitation} className="mt-6 space-y-4">
                    <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                      <MailPlus className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <p>{tr.acces.invIntro}</p>
                    </div>

                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                        <label htmlFor="inv-code" className="text-xs font-semibold">
                          {tr.acces.invLabelCode}
                        </label>
                        {invitationsEnAttenteDisponibles[0] && (
                          <button
                            type="button"
                            onClick={() => {
                              const demoInv = invitationsEnAttenteDisponibles[0];
                              setInvCodeOuEmail(demoInv.code);
                            }}
                            className="text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                          >
                            {t('accueil.acces.invEssayerDemo', undefined, {
                              code: invitationsEnAttenteDisponibles[0].code,
                            })}
                          </button>
                        )}
                      </div>
                      <input
                        id="inv-code"
                        type="text"
                        required
                        value={invCodeOuEmail}
                        onChange={(e) => {
                          setInvCodeOuEmail(e.target.value);
                          setErreurInvitation(null);
                        }}
                        placeholder={tr.acces.invPlaceholderCode}
                        className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>

                    {invitationReconnue && (
                      <div className="p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs space-y-1">
                        <div className="font-bold text-emerald-900 dark:text-emerald-100">
                          {t('accueil.acces.invReconnue', undefined, {
                            societe: invitationReconnue.companyName,
                          })}
                        </div>
                        <div className="text-emerald-800 dark:text-emerald-200">
                          {tr.acces.invRoleAttribue} <strong>{invitationReconnue.role}</strong> ·{' '}
                          {tr.acces.invDestinatairePrevu} {invitationReconnue.recipientName} (
                          {invitationReconnue.email})
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      <div>
                        <label htmlFor="inv-pass" className="block text-xs font-semibold mb-1">
                          {tr.acces.invLabelMdp}
                        </label>
                        <ChampMotDePasse
                          id="inv-pass"
                          autoComplete="new-password"
                          required
                          minLength={6}
                          value={invMotDePasse}
                          onChange={(e) => {
                            setInvMotDePasse(e.target.value);
                            setErreurInvitation(null);
                          }}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                      </div>
                      <IndicateurRobustesseMotDePasse
                        password={invMotDePasse}
                        email={invitationReconnue?.email || ''}
                        fullName={invitationReconnue?.recipientName || ''}
                      />
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Votre courriel et votre nom sont récupérés automatiquement depuis
                        l’invitation. Vous pourrez compléter votre profil (téléphone, 2FA, nom
                        d’utilisateur) une fois connecté.
                      </p>
                    </div>

                    {erreurInvitation && (
                      <div
                        role="alert"
                        className="p-3 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 space-y-2"
                      >
                        <div>{erreurInvitation}</div>
                        {googleMismatchInfo && (
                          <div className="flex flex-wrap items-center gap-3 pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                void ouvrirModaleGoogle({
                                  flow: 'invite',
                                  invitationCode:
                                    invCodeOuEmail.trim() || invitationsEnAttenteDisponibles[0]?.code,
                                  defaultEmail: googleMismatchInfo.invitedEmail,
                                  defaultName: invitationReconnue?.recipientName || '',
                                })
                              }
                              className="font-semibold underline underline-offset-2 cursor-pointer"
                            >
                              {t('accueil.acces.invChangerCompteGoogle', undefined, {
                                email: googleMismatchInfo.invitedEmail,
                              })}
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {tr.acces.invNoteActivation}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={googleEnCours || invitationEnCours}
                          onClick={() =>
                            void ouvrirModaleGoogle({
                              flow: 'invite',
                              invitationCode:
                                invCodeOuEmail.trim() || invitationsEnAttenteDisponibles[0]?.code,
                              defaultEmail: invitationReconnue?.email || '',
                              defaultName: invitationReconnue?.recipientName || '',
                            })
                          }
                          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap cursor-pointer disabled:opacity-60"
                        >
                          <IconeGoogle className="w-4 h-4" />
                          <span>{tr.acces.invAccepterGoogle}</span>
                        </button>
                        <BoutonPrincipal type="submit" disabled={invitationEnCours}>
                          {invitationEnCours ? 'Validation…' : tr.acces.invAccepterRejoindre}{' '}
                          <ArrowRight className="w-4 h-4" />
                        </BoutonPrincipal>
                      </div>
                    </div>
                  </form>
                )}
              </div>

              <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{tr.acces.securitePied}</span>
              </div>
            </div>

            {/* Formulaire de contact / présentation */}
            <div id="contact" className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <Landmark className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{tr.contact.badge}</span>
                </div>
                <h2 className="mt-2 font-display text-xl font-bold text-slate-900 dark:text-slate-100">
                  {tr.contact.titre}
                </h2>
                <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {tr.contact.sousTitre}
                </p>

                {demandeEnvoyee ? (
                  <div className="mt-6 p-4 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-100 space-y-2">
                    <div className="flex items-center gap-2 font-bold">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      {t('accueil.contact.enregistreePour', undefined, { nom: contactNom })}
                    </div>
                    <p className="text-emerald-800 dark:text-emerald-200">
                      {t('accueil.contact.resume', undefined, {
                        secteur: contactSecteurLibelle,
                        courriel: contactCourriel,
                      })}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setDemandeEnvoyee(false);
                        setContactMessage('');
                      }}
                      className="text-xs font-semibold underline cursor-pointer"
                    >
                      {tr.contact.envoyerAutre}
                    </button>
                  </div>
                ) : (
                  <form onSubmit={gererSoumissionContact} className="mt-5 space-y-3.5">
                    {erreurContact && (
                      <div
                        role="alert"
                        className="p-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-200"
                      >
                        {erreurContact}
                      </div>
                    )}
                    <div>
                      <label htmlFor="contact-nom" className="block text-xs font-semibold mb-1">
                        {tr.contact.labelNom}
                      </label>
                      <input
                        id="contact-nom"
                        type="text"
                        required
                        maxLength={160}
                        disabled={envoiContactEnCours}
                        value={contactNom}
                        onChange={(e) => {
                          setContactNom(e.target.value);
                          if (erreurContact) setErreurContact(null);
                        }}
                        placeholder={tr.contact.placeholderNom}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label htmlFor="contact-courriel" className="block text-xs font-semibold mb-1">
                        {tr.contact.labelCourriel}
                      </label>
                      <input
                        id="contact-courriel"
                        type="email"
                        required
                        maxLength={254}
                        disabled={envoiContactEnCours}
                        value={contactCourriel}
                        onChange={(e) => {
                          setContactCourriel(e.target.value);
                          if (erreurContact) setErreurContact(null);
                        }}
                        placeholder={dict.auth.emailPlaceholder}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label htmlFor="contact-secteur" className="block text-xs font-semibold mb-1">
                        {tr.contact.labelSecteur}
                      </label>
                      <select
                        id="contact-secteur"
                        disabled={envoiContactEnCours}
                        value={contactSecteurId}
                        onChange={(e) => setContactSecteurId(e.target.value as ParametresEntreprise['sector'])}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 disabled:opacity-60"
                      >
                        {secteursSupportes.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.nom}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="contact-message" className="block text-xs font-semibold mb-1">
                        {tr.contact.labelMessage}
                      </label>
                      <textarea
                        id="contact-message"
                        rows={2}
                        maxLength={2000}
                        disabled={envoiContactEnCours}
                        value={contactMessage}
                        onChange={(e) => setContactMessage(e.target.value)}
                        placeholder={tr.contact.placeholderMessage}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-60"
                      />
                    </div>
                    <div className="pt-1">
                      <BoutonPrincipal type="submit" disabled={envoiContactEnCours} className="w-full">
                        {envoiContactEnCours ? '...' : tr.contact.envoyer}
                      </BoutonPrincipal>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Pied de page professionnel à 4 colonnes */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-12 lg:py-14">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-8 lg:gap-10">
            {/* Colonne 1 : Identité plateforme & logo */}
            <div className="lg:col-span-4 space-y-3">
              <div className="flex items-center gap-2.5">
                {plateforme.logoDataUrl ? (
                  <img
                    src={plateforme.logoDataUrl}
                    alt={plateforme.platformName}
                    referrerPolicy="no-referrer"
                    className="h-8 w-auto max-w-[140px] object-contain bg-transparent mix-blend-multiply contrast-[1.08] brightness-[1.06] dark:mix-blend-normal dark:contrast-100 dark:brightness-100 dark:rounded-md"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-600 text-white shrink-0"
                  >
                    <svg viewBox="0 0 20 20" fill="none" className="w-4 h-4">
                      <path
                        d="M4 5.5C4 4.67 4.67 4 5.5 4H14.5C15.33 4 16 4.67 16 5.5V14.5C16 15.33 15.33 16 14.5 16H5.5C4.67 16 4 15.33 4 14.5V5.5Z"
                        stroke="currentColor"
                        strokeWidth="1.6"
                      />
                      <path
                        d="M7 12.2L9.2 10L11 11.6L13.5 8.2"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                )}
                <span className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                  {plateforme.platformName}
                </span>
              </div>
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                {plateformeTagline}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-sm">
                {plateformeDescription}
              </p>
              <div className="pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {tr.pied.deviseParDefaut} {plateforme.defaultCurrency}
                <span aria-hidden="true"> · </span>
                {plateformeCityCountry}
              </div>
            </div>

            {/* Colonne 2 : Produit & modules */}
            <div className="lg:col-span-3 space-y-3">
              <h3 className="text-xs font-bold tracking-wide text-slate-900 dark:text-slate-100">
                {tr.pied.colPlateforme}
              </h3>
              <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
                <li>
                  <a href="/fonctionnalites/" className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline underline-offset-4">
                    {tr.pied.lienCapacites}
                  </a>
                </li>
                <li>
                  <a href="/tarifs/" className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline underline-offset-4">
                    {tr.pied.lienTarifs}
                  </a>
                </li>
                <li>
                  <a href="/guides/" className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline underline-offset-4">
                    {tr.pied.lienGuides}
                  </a>
                </li>
                <li>
                  <a href="/blog/" className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline underline-offset-4">
                    {tr.pied.lienBlog}
                  </a>
                </li>
                <li>
                  <a
                    href="#comptabilite"
                    onClick={(event) => {
                      event.preventDefault();
                      defilerVersElement('comptabilite');
                    }}
                    className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline underline-offset-4"
                  >
                    {tr.pied.lienGrandLivre}
                  </a>
                </li>
                <li>
                  <a
                    href="#secteurs"
                    onClick={(event) => {
                      event.preventDefault();
                      defilerVersElement('secteurs');
                    }}
                    className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline underline-offset-4"
                  >
                    {tr.pied.lienSecteurs}
                  </a>
                </li>
                <li>
                  <a
                    href="#acces-espace"
                    onClick={(event) => {
                      event.preventDefault();
                      allerVersAcces();
                    }}
                    className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline underline-offset-4"
                  >
                    {tr.pied.lienDemo}
                  </a>
                </li>
              </ul>
            </div>

            {/* Colonne 3 : Accès & comptes */}
            <div className="lg:col-span-2 space-y-3">
              <h3 className="text-xs font-bold tracking-wide text-slate-900 dark:text-slate-100">
                {tr.pied.colAcces}
              </h3>
              <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
                <li>
                  <button
                    type="button"
                    onClick={gererConnexionSession}
                    className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline underline-offset-4 text-left cursor-pointer"
                  >
                    {tr.acces.tabConnexion}
                  </button>
                </li>
                {plateforme.allowPublicSignup && (
                  <li>
                    <button
                      type="button"
                      onClick={gererInscriptionCompte}
                      className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline underline-offset-4 text-left cursor-pointer"
                    >
                      {tr.acces.tabInscription}
                    </button>
                  </li>
                )}
                <li>
                  <button
                    type="button"
                    onClick={() => allerVersAcces('invitation')}
                    className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline underline-offset-4 text-left cursor-pointer"
                  >
                    {tr.acces.tabInvitation}
                  </button>
                </li>
                <li>
                  <a
                    href="#contact"
                    onClick={(event) => {
                      event.preventDefault();
                      defilerVersElement('contact');
                    }}
                    className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline underline-offset-4"
                  >
                    {tr.contact.titre}
                  </a>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setModaleDonOuverte(true)}
                    className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400 font-semibold hover:underline underline-offset-4 text-left cursor-pointer"
                  >
                    <Heart className="w-3.5 h-3.5 shrink-0" /> {dict.paiementsEtDons.faireUnDon}
                  </button>
                </li>
              </ul>
            </div>

            {/* Colonne 4 : Coordonnées & paramétrage */}
            <div className="lg:col-span-3 space-y-3">
              <h3 className="text-xs font-bold tracking-wide text-slate-900 dark:text-slate-100">
                {tr.pied.colContact}
              </h3>
              <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
                {plateforme.supportEmail && (
                  <li className="flex items-center gap-2">
                    <Mail className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <a
                      href={`mailto:${plateforme.supportEmail}`}
                      className="hover:text-emerald-700 dark:hover:text-emerald-400 truncate"
                    >
                      {plateforme.supportEmail}
                    </a>
                  </li>
                )}
                {plateforme.supportPhone && (
                  <li className="flex items-center gap-2">
                    <Phone className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="font-mono tabular-nums">{plateforme.supportPhone}</span>
                  </li>
                )}
                {plateformeCityCountry && (
                  <li className="flex items-center gap-2">
                    <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>{plateformeCityCountry}</span>
                  </li>
                )}
                {plateformeLegalNotice && (
                  <li className="pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {plateformeLegalNotice}
                  </li>
                )}
              </ul>
              {isAuthenticated && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      definirRoute('parametres');
                      afficherAccueilPublic(false);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline underline-offset-4 cursor-pointer"
                  >
                    <Settings className="w-3.5 h-3.5" /> {tr.pied.parametrerPlateforme}
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="mt-10 pt-6 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <BandeauMethodesAcceptees
              label={dict.paiementsEtDons.moyensPaiementAcceptes}
              size="xs"
            />
          </div>

          <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
            <div>{plateformeCopyright}</div>
            <div className="flex flex-wrap items-center gap-4">
              <a href="/mentions-legales/" className="hover:text-slate-800 dark:hover:text-slate-200">
                {tr.pied.mentionsLegales}
              </a>
              <span aria-hidden="true">·</span>
              <a href="/confidentialite/" className="hover:text-slate-800 dark:hover:text-slate-200">
                {tr.pied.confidentialite}
              </a>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setModaleLegale('securite')}
                className="hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                {tr.pied.integriteSha}
              </button>
            </div>
          </div>
        </div>
      </footer>

      {/* Fenêtre de secours avec bouton officiel Google Sign-In lorsque One Tap est masqué */}
      <Modale
        open={modaleGoogleOuverte}
        onClose={() => setModaleGoogleOuverte(false)}
        title={t('accueil.modaleGoogle.titrePrefix', undefined, { nom: plateforme.platformName })}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4 text-xs">
          <div className="flex items-center gap-2.5 pb-3 border-b border-slate-200 dark:border-slate-800">
            <IconeGoogle className="w-5 h-5" />
            <div>
              <div className="font-bold text-slate-900 dark:text-slate-100 text-sm">
                {googleFlowActif === 'register'
                  ? tr.modaleGoogle.preremplir
                  : googleFlowActif === 'invite'
                    ? tr.modaleGoogle.accepterInv
                    : tr.modaleGoogle.choisirCompte}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {tr.modaleGoogle.modeApercu}
              </div>
            </div>
          </div>

          <div className="py-3 flex justify-center">
            <div ref={conteneurBoutonGoogleRef} className="min-h-[44px] flex items-center justify-center w-full" />
          </div>

          {googleCodeInvitation && (
            <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 text-center">
              {tr.modaleGoogle.codeInvApplique} {googleCodeInvitation}
            </div>
          )}

          {erreurGoogle && (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
              {erreurGoogle}
            </div>
          )}

          <div className="pt-2 flex justify-end">
            <BoutonSecondaire onClick={() => setModaleGoogleOuverte(false)}>
              {dict.actions.annuler}
            </BoutonSecondaire>
          </div>
        </div>
      </Modale>

      <Modale
        open={modaleLegale !== null}
        onClose={() => setModaleLegale(null)}
        title={
          modaleLegale === 'mentions'
            ? t('accueil.modaleLegale.titreMentions', undefined, { nom: plateforme.platformName })
            : modaleLegale === 'confidentialite'
              ? tr.modaleLegale.titreConf
              : tr.modaleLegale.titreSha
        }
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          {modaleLegale === 'mentions' && (
            <>
              <p>
                <strong>{plateforme.platformName}</strong> — {plateformeTagline}.
              </p>
              <p>
                {tr.modaleLegale.siegeLabel} {plateformeCityCountry} · {tr.modaleLegale.contactLabel}{' '}
                {plateforme.supportEmail}
                {plateforme.supportPhone ? ` · ${plateforme.supportPhone}` : ''}.
              </p>
              <p>{plateformeLegalNotice}</p>
            </>
          )}
          {modaleLegale === 'confidentialite' && (
            <>
              <p>{tr.modaleLegale.confP1}</p>
              <p>{tr.modaleLegale.confP2}</p>
            </>
          )}
          {modaleLegale === 'securite' && (
            <>
              <p>{tr.modaleLegale.shaP1}</p>
              <p>{tr.modaleLegale.shaP2}</p>
            </>
          )}
          <div className="pt-2 flex justify-end">
            <BoutonPrincipal onClick={() => setModaleLegale(null)}>{dict.actions.fermer}</BoutonPrincipal>
          </div>
        </div>
      </Modale>

      <ModaleDonPlateforme
        open={modaleDonOuverte}
        onClose={() => setModaleDonOuverte(false)}
        platformName={plateforme.platformName || 'ClairLivre'}
      />
      <AssistantPlateformeFlottant />
    </div>
  );
}
