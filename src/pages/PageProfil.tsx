// ============================================================================
// PAGE PROFIL UTILISATEUR — PHOTO DE PROFIL, INFORMATIONS & ACTIVITÉ
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { CountryCode } from 'libphonenumber-js';
import {
  AlertCircle,
  AtSign,
  Camera,
  Check,
  CheckCircle2,
  CreditCard,
  KeyRound,
  LogOut,
  Mail,
  MessageSquare,
  Phone,
  Shield,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import { ChampMotDePasse } from '../composants/interface/ChampMotDePasse';
import { ChampTelephoneInternational } from '../composants/interface/ChampTelephoneInternational';
import { IndicateurRobustesseMotDePasse } from '../composants/interface/IndicateurRobustesseMotDePasse';
import {
  AvatarUtilisateur,
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  EntetePage,
} from '../composants/interface/ComposantsCommuns';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { clientApi } from '../services/clientApi';
import type { SuperutilisateurPlateforme } from '../services/serviceDonnees';
import { LANGUES_SUPPORTEES, utiliserTraduction } from '../traductions';
import type { CodeLangue } from '../types/comptabilite';
import {
  estimerTailleDataUrlKo,
  preparerPhotoProfilDataUrl,
} from '../utilitaires/imageProfil';
import { formaterDateFr, formaterMontant, formaterMontantCompact } from '../utilitaires/monnaie';
import {
  decomposerTelephoneInitial,
  detecterPaysParDefautNavigateur,
  normaliserTelephoneE164,
  nettoyerNomUtilisateurAffiche,
  validerNomUtilisateur,
} from '../utilitaires/telephone';
import { evaluerRobustesseMotDePasse } from '../utilitaires/validationMotDePasse';

export function PageProfil() {
  const {
    workspace,
    isAuthenticated,
    currentUserId,
    currentUserName,
    currentUserAvatarDataUrl,
    currentUserGooglePictureUrl,
    isSuperuser,
    isStaff,
    attachedCompaniesCount,
    obtenirEntrepriseActive,
    obtenirUtilisateurConnecte,
    changerUtilisateurConnecte,
    mettreAJourProfilUtilisateur,
    majProfilSuperuserPlateforme,
    demanderVerificationTelephoneProfil,
    confirmerVerificationTelephoneProfil,
    definirMotDePasse,
    definirLangueInterface,
    definirRoute,
    definirModaleDeconnexionOuverte,
    afficherNotification,
  } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const pr = dict.profilPage;
  const roles = dict.rolesComplets as Record<string, string>;

  const [profilSql, setProfilSql] = useState<
    NonNullable<Awaited<ReturnType<typeof clientApi.obtenirProfilUtilisateurServeur>>['profile']> | null
  >(null);

  useEffect(() => {
    if (!isAuthenticated) {
      setProfilSql(null);
      return;
    }
    let annule = false;
    void clientApi.obtenirProfilUtilisateurServeur().then((res) => {
      if (annule || !res.ok || !res.profile) return;
      setProfilSql(res.profile);
    });
    return () => {
      annule = true;
    };
  }, [isAuthenticated, currentUserId]);

  const estSuperuserSansDossier = isSuperuser && attachedCompaniesCount === 0;
  const superuserTrouve = isSuperuser
    ? (workspace.platformSuperusers || []).find((u) => u.id === currentUserId)
    : undefined;
  const superuserBase: SuperutilisateurPlateforme | undefined =
    superuserTrouve ||
    (estSuperuserSansDossier && currentUserId
      ? {
          id: currentUserId,
          name: currentUserName || 'Superutilisateur',
          email: '',
          role: 'Superutilisateur plateforme',
          isSuperuser: true,
          isStaff,
          isActive: true,
          phoneE164: '',
          phoneVerified: false,
          twoFactorEnabled: false,
          authProvider: 'local' as const,
          hasUsablePassword: true,
        }
      : undefined);
  const superuserConnecte = superuserBase
    ? {
        ...superuserBase,
        ...(profilSql && profilSql.id === superuserBase.id
          ? {
              name: profilSql.name || superuserBase.name,
              email: profilSql.email || superuserBase.email,
              username: profilSql.username ?? superuserBase.username,
              jobTitle: profilSql.jobTitle ?? superuserBase.jobTitle,
              bio: profilSql.bio ?? superuserBase.bio,
              avatarDataUrl: profilSql.avatarDataUrl ?? superuserBase.avatarDataUrl,
              phoneE164: profilSql.phoneE164 ?? superuserBase.phoneE164,
              phoneVerified: profilSql.phoneVerified ?? superuserBase.phoneVerified,
              twoFactorEnabled: profilSql.twoFactorEnabled ?? superuserBase.twoFactorEnabled,
              hasUsablePassword: profilSql.hasUsablePassword ?? superuserBase.hasUsablePassword,
              authProvider: profilSql.authProvider ?? superuserBase.authProvider,
              googleEmail: profilSql.googleEmail ?? superuserBase.googleEmail,
              passwordUpdatedAt: profilSql.passwordUpdatedAt ?? superuserBase.passwordUpdatedAt,
            }
          : currentUserAvatarDataUrl && superuserBase.id === currentUserId
            ? { avatarDataUrl: currentUserAvatarDataUrl }
            : {}),
      }
    : undefined;
  const entreprise = obtenirEntrepriseActive();
  const utilisateurBase = obtenirUtilisateurConnecte();
  const profilSqlActif = profilSql?.id === currentUserId ? profilSql : null;
  const utilisateur =
    utilisateurBase && profilSql && profilSql.id === utilisateurBase.id
      ? {
          ...utilisateurBase,
          name: profilSql.name || utilisateurBase.name,
          email: profilSql.email || utilisateurBase.email,
          username: profilSql.username ?? utilisateurBase.username,
          jobTitle: profilSql.jobTitle ?? utilisateurBase.jobTitle,
          bio: profilSql.bio ?? utilisateurBase.bio,
          avatarDataUrl:
            profilSql.avatarDataUrl !== undefined
              ? profilSql.avatarDataUrl || undefined
              : utilisateurBase.avatarDataUrl,
          phone: profilSql.phone ?? utilisateurBase.phone,
          phoneE164: profilSql.phoneE164 ?? utilisateurBase.phoneE164,
          phoneVerified: profilSql.phoneVerified ?? utilisateurBase.phoneVerified,
          phoneVerifiedAt: profilSql.phoneVerifiedAt ?? utilisateurBase.phoneVerifiedAt,
          preferredLanguage: profilSql.preferredLanguage ?? utilisateurBase.preferredLanguage,
          twoFactorEnabled: profilSql.twoFactorEnabled ?? utilisateurBase.twoFactorEnabled,
          authProvider: profilSql.authProvider ?? utilisateurBase.authProvider,
          googleEmail: profilSql.googleEmail ?? utilisateurBase.googleEmail,
          hasUsablePassword: profilSql.hasUsablePassword ?? utilisateurBase.hasUsablePassword,
          passwordUpdatedAt: profilSql.passwordUpdatedAt ?? utilisateurBase.passwordUpdatedAt,
        }
      : utilisateurBase && utilisateurBase.id === currentUserId && currentUserAvatarDataUrl
        ? { ...utilisateurBase, avatarDataUrl: currentUserAvatarDataUrl }
        : utilisateurBase;
  const inputFichierRef = useRef<HTMLInputElement | null>(null);
  const paysRepliProfil = detecterPaysParDefautNavigateur();
  const telInitial = decomposerTelephoneInitial(
    profilSqlActif?.phoneE164 ||
      profilSqlActif?.phone ||
      (estSuperuserSansDossier ? superuserConnecte?.phoneE164 : utilisateur?.phoneE164 || utilisateur?.phone),
    paysRepliProfil
  );

  const [nom, setNom] = useState(
    (estSuperuserSansDossier ? superuserConnecte?.name : utilisateur?.name) || ''
  );
  const [courriel, setCourriel] = useState(
    (estSuperuserSansDossier ? superuserConnecte?.email : utilisateur?.email) || ''
  );
  const [nomUtilisateur, setNomUtilisateur] = useState(
    nettoyerNomUtilisateurAffiche(
      estSuperuserSansDossier ? superuserConnecte?.username : utilisateur?.username
    )
  );
  const [fonction, setFonction] = useState(
    (estSuperuserSansDossier ? superuserConnecte?.jobTitle : utilisateur?.jobTitle) || ''
  );
  const [languePreferee, setLanguePreferee] = useState<CodeLangue>(
    utilisateur?.preferredLanguage || entreprise?.settings?.language || 'fr'
  );
  const [paysTelephone, setPaysTelephone] = useState<CountryCode>(telInitial.country);
  const [numeroTelephone, setNumeroTelephone] = useState(telInitial.digits);
  const [biographie, setBiographie] = useState(
    (estSuperuserSansDossier ? superuserConnecte?.bio : utilisateur?.bio) || ''
  );
  const [deuxFacteurs, setDeuxFacteurs] = useState(
    Boolean(estSuperuserSansDossier ? superuserConnecte?.twoFactorEnabled : utilisateur?.twoFactorEnabled)
  );
  const [defiVerifTel, setDefiVerifTel] = useState<{
    challengeId: string;
    maskedPhone: string;
    phoneE164: string;
    expiresAtMs: number;
    resendAvailableAtMs: number;
  } | null>(null);
  const [codeOtpProfil, setCodeOtpProfil] = useState('');
  const [verifTelEnCours, setVerifTelEnCours] = useState(false);
  const [erreurVerifTel, setErreurVerifTel] = useState<string | null>(null);
  const [maintenantMs, setMaintenantMs] = useState(() => Date.now());
  const [motDePasseActuel, setMotDePasseActuel] = useState('');
  const [nouveauMotDePasse, setNouveauMotDePasse] = useState('');
  const [confirmationMotDePasse, setConfirmationMotDePasse] = useState('');
  const [erreurMotDePasse, setErreurMotDePasse] = useState<string | null>(null);
  const [revoquerAutresSessions, setRevoquerAutresSessions] = useState(false);
  const [enregistrementMotDePasse, setEnregistrementMotDePasse] = useState(false);
  const [googleEmailAssocie, setGoogleEmailAssocie] = useState(utilisateur?.googleEmail || utilisateur?.email || '');
  const [traitementImage, setTraitementImage] = useState(false);
  const [survolDepot, setSurvolDepot] = useState(false);

  useEffect(() => {
    if (!defiVerifTel) return;
    setMaintenantMs(Date.now());
    const id = window.setInterval(() => setMaintenantMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [defiVerifTel]);

  // Resynchroniser le formulaire lorsque l'utilisateur connecté ou l'entreprise change
  useEffect(() => {
    if (estSuperuserSansDossier && superuserConnecte) {
      setNom(superuserConnecte.name || '');
      setCourriel(superuserConnecte.email || '');
      setNomUtilisateur(nettoyerNomUtilisateurAffiche(superuserConnecte.username));
      setFonction(superuserConnecte.jobTitle || '');
      setBiographie(superuserConnecte.bio || '');
      const tel = decomposerTelephoneInitial(
        profilSqlActif?.phoneE164 || profilSqlActif?.phone || superuserConnecte.phoneE164,
        detecterPaysParDefautNavigateur()
      );
      setPaysTelephone(tel.country);
      setNumeroTelephone(tel.digits);
      setDeuxFacteurs(Boolean(superuserConnecte.twoFactorEnabled));
      return;
    }
    if (!utilisateur) return;
    const tel = decomposerTelephoneInitial(
      utilisateur.phoneE164 || utilisateur.phone,
      detecterPaysParDefautNavigateur()
    );
    setNom(utilisateur.name || '');
    setCourriel(utilisateur.email || '');
    setNomUtilisateur(nettoyerNomUtilisateurAffiche(utilisateur.username));
    setFonction(utilisateur.jobTitle || '');
    setLanguePreferee(utilisateur.preferredLanguage || entreprise?.settings?.language || 'fr');
    setPaysTelephone(tel.country);
    setNumeroTelephone(tel.digits);
    setBiographie(utilisateur.bio || '');
    setDeuxFacteurs(Boolean(utilisateur.twoFactorEnabled));
    setGoogleEmailAssocie(utilisateur.googleEmail || utilisateur.email || '');
    setDefiVerifTel(null);
    setCodeOtpProfil('');
    setErreurVerifTel(null);
    setMotDePasseActuel('');
    setNouveauMotDePasse('');
    setConfirmationMotDePasse('');
    setErreurMotDePasse(null);
    setRevoquerAutresSessions(false);
  }, [
    estSuperuserSansDossier,
    profilSql?.id,
    profilSql?.email,
    profilSql?.phone,
    profilSql?.phoneE164,
    profilSql?.twoFactorEnabled,
    superuserConnecte?.id,
    superuserConnecte?.email,
    superuserConnecte?.phoneE164,
    superuserConnecte?.twoFactorEnabled,
    utilisateur?.id,
    entreprise?.settings?.id,
    entreprise?.settings?.countryCode,
    entreprise?.settings?.language,
  ]);

  const activiteUtilisateur = useMemo(() => {
    if (!utilisateur) return [];
    return (entreprise?.auditLogs || []).filter(
      (a) => a.userId === utilisateur.id || a.userName === utilisateur.name
    );
  }, [entreprise?.auditLogs, utilisateur]);

  const nbEcrituresCreees = useMemo(() => {
    if (!utilisateur) return 0;
    return (entreprise?.journalEntries || []).filter((e) => e.createdBy === utilisateur.name).length;
  }, [entreprise?.journalEntries, utilisateur]);

  const compteCibleMdp = estSuperuserSansDossier ? superuserConnecte : utilisateur;
  const aMotDePasseLocal = estSuperuserSansDossier
    ? (superuserConnecte?.hasUsablePassword ?? superuserConnecte?.authProvider !== 'google')
    : (utilisateur?.hasUsablePassword ?? Boolean(utilisateur?.passwordHash));
  const dateMajMdp = compteCibleMdp?.passwordUpdatedAt;

  const evalMdpProfil = evaluerRobustesseMotDePasse(nouveauMotDePasse, {
    email: compteCibleMdp?.email,
    fullName: compteCibleMdp?.name,
    username: compteCibleMdp?.username,
  });

  const sauvegarderMotDePasse = async (e: React.FormEvent) => {
    e.preventDefault();
    setErreurMotDePasse(null);
    if (aMotDePasseLocal && !motDePasseActuel) {
      setErreurMotDePasse(pr.errMdpActuelRequis);
      return;
    }
    if (!evalMdpProfil.valide) {
      setErreurMotDePasse(evalMdpProfil.erreurs[0] || pr.errMdpCriteres);
      return;
    }
    if (nouveauMotDePasse !== confirmationMotDePasse) {
      setErreurMotDePasse(pr.errMdpCorrespondance);
      return;
    }
    setEnregistrementMotDePasse(true);
    try {
      const res = await definirMotDePasse({
        currentPassword: aMotDePasseLocal ? motDePasseActuel : undefined,
        newPassword: nouveauMotDePasse,
        revokeOtherSessions: revoquerAutresSessions,
      });
      if (!res.ok) {
        setErreurMotDePasse(res.error || pr.errMdpMaj);
        return;
      }
      setMotDePasseActuel('');
      setNouveauMotDePasse('');
      setConfirmationMotDePasse('');
      setRevoquerAutresSessions(false);
    } finally {
      setEnregistrementMotDePasse(false);
    }
  };

  const blocCarteMotDePasse = compteCibleMdp ? (
    <Carte
      title={aMotDePasseLocal ? pr.carteMdpModifierTitre : pr.carteMdpDefinirTitre}
      subtitle={
        aMotDePasseLocal
          ? pr.carteMdpSubModifier
          : compteCibleMdp.authProvider === 'google'
            ? pr.carteMdpSubGoogle
            : pr.carteMdpSubLocal
      }
      action={
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border whitespace-nowrap ${
              aMotDePasseLocal
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70'
                : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70'
            }`}
          >
            {aMotDePasseLocal ? pr.mdpConfigureBadge : pr.mdpADefinirBadge}
          </span>
          {dateMajMdp && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {t(pr.misAJourLe, { date: formaterDateFr(dateMajMdp) })}
            </span>
          )}
        </div>
      }
    >
      <form onSubmit={sauvegarderMotDePasse} className="space-y-4">
        <div className={`grid grid-cols-1 ${aMotDePasseLocal ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3`}>
          {aMotDePasseLocal && (
            <div>
              <label htmlFor="profil-mdp-actuel" className="block text-xs font-semibold mb-1">
                {pr.ancienMdpLabel}
              </label>
              <ChampMotDePasse
                id="profil-mdp-actuel"
                autoComplete="current-password"
                required
                value={motDePasseActuel}
                onChange={(e) => setMotDePasseActuel(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          )}
          <div>
            <label htmlFor="profil-mdp" className="block text-xs font-semibold mb-1">
              {pr.nouveauMdpLabel}
            </label>
            <ChampMotDePasse
              id="profil-mdp"
              autoComplete="new-password"
              required
              minLength={8}
              value={nouveauMotDePasse}
              onChange={(e) => setNouveauMotDePasse(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
          <div>
            <label htmlFor="profil-mdp-confirm" className="block text-xs font-semibold mb-1">
              {pr.confirmerMdpLabel}
            </label>
            <ChampMotDePasse
              id="profil-mdp-confirm"
              autoComplete="new-password"
              required
              minLength={8}
              value={confirmationMotDePasse}
              onChange={(e) => setConfirmationMotDePasse(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
        </div>

        <IndicateurRobustesseMotDePasse
          password={nouveauMotDePasse}
          confirmation={confirmationMotDePasse}
          email={compteCibleMdp.email}
          fullName={compteCibleMdp.name}
          username={compteCibleMdp.username}
        />

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={revoquerAutresSessions}
              onChange={(e) => setRevoquerAutresSessions(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>{pr.deconnecterAutresSessions}</span>
          </label>
          <BoutonSecondaire
            type="submit"
            disabled={enregistrementMotDePasse}
            className="justify-center py-2"
          >
            <KeyRound className="w-3.5 h-3.5" />
            {enregistrementMotDePasse
              ? pr.enregistrement
              : aMotDePasseLocal
                ? pr.majMdpBtn
                : pr.definirMdpBtn}
          </BoutonSecondaire>
        </div>

        {erreurMotDePasse && (
          <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
            {erreurMotDePasse}
          </div>
        )}
      </form>
    </Carte>
  ) : null;

  const lancerVerificationTelephoneSms = async () => {
    setErreurVerifTel(null);
    const normTel = normaliserTelephoneE164(numeroTelephone, paysTelephone);
    if (!normTel.ok) {
      setErreurVerifTel(normTel.error);
      return;
    }
    setVerifTelEnCours(true);
    try {
      const res = await demanderVerificationTelephoneProfil({
        phone: normTel.e164,
        countryCode: paysTelephone,
      });
      if (!res.ok || !res.challengeId) {
        setErreurVerifTel(res.error || pr.errEnvoiSms);
        return;
      }
      const maintenant = Date.now();
      const expSec = res.expiresInSeconds || 300;
      const resendSec = res.resendCooldownSeconds || 60;
      setDefiVerifTel({
        challengeId: res.challengeId,
        maskedPhone: res.maskedPhone || normTel.e164,
        phoneE164: res.phoneE164 || normTel.e164,
        expiresAtMs: maintenant + expSec * 1000,
        resendAvailableAtMs: maintenant + resendSec * 1000,
      });
      setCodeOtpProfil('');
      setProfilSql((prev) =>
        prev
          ? {
              ...prev,
              phone: normTel.e164,
              phoneE164: normTel.e164,
              phoneVerified: false,
              phoneVerifiedAt: undefined,
            }
          : prev
      );
    } finally {
      setVerifTelEnCours(false);
    }
  };

  const confirmerCodeSmsProfil = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!defiVerifTel) return;
    setErreurVerifTel(null);
    setVerifTelEnCours(true);
    try {
      const res = await confirmerVerificationTelephoneProfil({
        challengeId: defiVerifTel.challengeId,
        code: codeOtpProfil,
      });
      if (!res.ok) {
        setErreurVerifTel(res.error || pr.errCodeSmsInvalide);
        return;
      }
      const phoneVerifiedAt = res.phoneVerifiedAt || new Date().toISOString();
      setProfilSql((prev) =>
        prev
          ? {
              ...prev,
              phone: defiVerifTel.phoneE164,
              phoneE164: defiVerifTel.phoneE164,
              phoneVerified: true,
              phoneVerifiedAt,
            }
          : prev
      );
      setDefiVerifTel(null);
      setCodeOtpProfil('');
    } finally {
      setVerifTelEnCours(false);
    }
  };

  const telephoneE164Enregistre =
    profilSqlActif?.phoneE164 ||
    (estSuperuserSansDossier ? superuserConnecte?.phoneE164 : utilisateur?.phoneE164);
  const telephoneBrutEnregistre = profilSqlActif?.phone || utilisateur?.phone;
  const telephoneVerifie =
    profilSqlActif?.phoneVerified ??
    (estSuperuserSansDossier ? superuserConnecte?.phoneVerified : utilisateur?.phoneVerified);
  const telephoneVerifieLe = profilSqlActif?.phoneVerifiedAt || utilisateur?.phoneVerifiedAt;
  const carteVerificationTelephone = (
    <Carte title={pr.telVerifTitre} subtitle={pr.telVerifSousTitre}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-xs">
          <div className="flex items-center gap-2">
            {telephoneVerifie ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                  {pr.numeroVerifiePrefix}{' '}
                  <span className="font-mono">{telephoneE164Enregistre}</span>
                </span>
              </>
            ) : (
              <>
                <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  {telephoneE164Enregistre || telephoneBrutEnregistre
                    ? t(pr.numeroEnregistreNonVerifie, {
                        tel: telephoneE164Enregistre || telephoneBrutEnregistre || '',
                      })
                    : pr.aucunNumeroVerifie}
                </span>
              </>
            )}
          </div>
          {telephoneVerifieLe && telephoneVerifie && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {t(pr.verifieLe, { date: formaterDateFr(telephoneVerifieLe) })}
            </span>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end gap-3">
          <div className="flex-1">
            <ChampTelephoneInternational
              id="profil-tel"
              label={pr.telMobileLabel}
              countryCode={paysTelephone}
              value={numeroTelephone}
              onChangeCountry={setPaysTelephone}
              onChangeValue={setNumeroTelephone}
              hint={pr.telHint}
            />
          </div>
          <div className="sm:pb-5">
            <BoutonSecondaire
              type="button"
              disabled={verifTelEnCours || !numeroTelephone.trim()}
              onClick={() => void lancerVerificationTelephoneSms()}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              {verifTelEnCours ? pr.envoiEnCours : pr.verifierParSms}
            </BoutonSecondaire>
          </div>
        </div>

        {defiVerifTel && (
          <form
            onSubmit={confirmerCodeSmsProfil}
            className="p-4 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-3"
          >
            <div className="text-xs text-slate-700 dark:text-slate-200">
              {pr.saisirCodeSmsPrefix}{' '}
              <strong className="font-mono">{defiVerifTel.maskedPhone}</strong>.{' '}
              <span className="font-mono text-slate-500 dark:text-slate-400">
                (
                {Math.max(0, Math.ceil((defiVerifTel.expiresAtMs - maintenantMs) / 1000)) > 0
                  ? t(pr.valideDuree, {
                      duree: `${Math.floor(
                        Math.max(0, Math.ceil((defiVerifTel.expiresAtMs - maintenantMs) / 1000)) /
                          60
                      )}:${String(
                        Math.max(0, Math.ceil((defiVerifTel.expiresAtMs - maintenantMs) / 1000)) %
                          60
                      ).padStart(2, '0')}`,
                    })
                  : pr.expire}
                )
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <input
                id="profil-tel-otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                value={codeOtpProfil}
                onChange={(e) => setCodeOtpProfil(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="w-40 px-3 py-2 text-sm font-mono tracking-[0.3em] text-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <BoutonPrincipal
                type="submit"
                disabled={verifTelEnCours || codeOtpProfil.length !== 6}
              >
                <Check className="w-4 h-4" /> {pr.confirmerCodeBtn}
              </BoutonPrincipal>
              <button
                type="button"
                disabled={
                  verifTelEnCours ||
                  Math.max(0, Math.ceil((defiVerifTel.resendAvailableAtMs - maintenantMs) / 1000)) >
                    0
                }
                onClick={() => void lancerVerificationTelephoneSms()}
                className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50 px-2 py-1 cursor-pointer"
              >
                {Math.max(0, Math.ceil((defiVerifTel.resendAvailableAtMs - maintenantMs) / 1000)) >
                0
                  ? t(pr.renvoyerDans, {
                      sec: Math.max(
                        0,
                        Math.ceil((defiVerifTel.resendAvailableAtMs - maintenantMs) / 1000)
                      ),
                    })
                  : pr.renvoyerCode}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDefiVerifTel(null);
                  setCodeOtpProfil('');
                  setErreurVerifTel(null);
                }}
                className="text-xs text-slate-500 hover:underline px-2 py-1 cursor-pointer"
              >
                {pr.annuler}
              </button>
            </div>
          </form>
        )}

        {erreurVerifTel && (
          <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
            {erreurVerifTel}
          </div>
        )}
      </div>
    </Carte>
  );

  if (estSuperuserSansDossier && superuserConnecte) {
    const taillePhotoSuKo = estimerTailleDataUrlKo(superuserConnecte.avatarDataUrl);
    const avatarSuperuserActif =
      superuserConnecte.avatarDataUrl || currentUserGooglePictureUrl || '';

    const traiterPhotoSuperuser = async (fichier: File) => {
      setTraitementImage(true);
      try {
        const dataUrl = await preparerPhotoProfilDataUrl(fichier);
        const rep = await majProfilSuperuserPlateforme({ avatarDataUrl: dataUrl });
        if (rep.ok) {
          setProfilSql((prev) => (prev ? { ...prev, avatarDataUrl: dataUrl } : prev));
        }
      } catch (err) {
        afficherNotification({
          title: pr.errPhotoTitre,
          description: err instanceof Error ? err.message : pr.errPhotoDesc,
          variant: 'erreur',
        });
      } finally {
        setTraitementImage(false);
        if (inputFichierRef.current) {
          inputFichierRef.current.value = '';
        }
      }
    };

    const supprimerPhotoSuperuser = async () => {
      const rep = await majProfilSuperuserPlateforme({ avatarDataUrl: null });
      if (rep.ok) {
        setProfilSql((prev) => (prev ? { ...prev, avatarDataUrl: '' } : prev));
      }
    };

    const sauvegarderProfilSuperuser = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!nom.trim()) {
        afficherNotification({
          title: pr.errNomRequisTitre,
          description: pr.errNomRequisDesc,
          variant: 'erreur',
        });
        return;
      }
      const usernameCourant = (superuserConnecte.username || '').trim();
      let usernameModifie: string | undefined;
      if (nomUtilisateur.trim() !== usernameCourant || !usernameCourant) {
        const usernameValide = validerNomUtilisateur(nomUtilisateur);
        if (!usernameValide.ok) {
          afficherNotification({
            title: pr.errUsernameInvalide,
            description: usernameValide.error,
            variant: 'erreur',
          });
          return;
        }
        usernameModifie = usernameValide.username;
      }
      const enregistre = await mettreAJourProfilUtilisateur(superuserConnecte.id, {
        name: nom.trim(),
        ...(usernameModifie !== undefined ? { username: usernameModifie } : {}),
        jobTitle: fonction.trim() || undefined,
        bio: biographie.trim() || undefined,
        twoFactorEnabled: deuxFacteurs,
      });
      if (enregistre) {
        setProfilSql((prev) =>
          prev
            ? {
                ...prev,
                name: nom.trim(),
              ...(usernameModifie !== undefined ? { username: usernameModifie } : {}),
                jobTitle: fonction.trim(),
                bio: biographie.trim(),
                twoFactorEnabled: deuxFacteurs,
              }
            : prev
        );
      }
    };

    return (
      <div className="space-y-6">
        <EntetePage
          title={pr.suTitre}
          subtitle={pr.suSousTitre}
          actions={
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <BoutonSecondaire onClick={() => definirRoute('admin-plateforme')}>
                <Shield className="w-3.5 h-3.5" /> {pr.consolePlateforme}
              </BoutonSecondaire>
              <button
                type="button"
                onClick={() => definirModaleDeconnexionOuverte(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-semibold rounded-lg border border-red-200 dark:border-red-900/70 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" /> {pr.seDeconnecter}
              </button>
            </div>
          }
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div
            onDragEnter={(e) => {
              e.preventDefault();
              setSurvolDepot(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              setSurvolDepot(true);
            }}
            onDragLeave={(e) => {
              const cible = e.relatedTarget as Node | null;
              if (!cible || !e.currentTarget.contains(cible)) setSurvolDepot(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setSurvolDepot(false);
              const fichier = Array.from(e.dataTransfer.files).find((item) =>
                item.type.startsWith('image/')
              );
              if (fichier) {
                void traiterPhotoSuperuser(fichier);
              } else {
                afficherNotification({
                  title: pr.errPhotoTitre,
                  description: pr.errPhotoDesc,
                  variant: 'erreur',
                });
              }
            }}
            className={`lg:col-span-4 rounded-lg transition-colors ${
              survolDepot ? 'ring-2 ring-emerald-500 ring-offset-2 dark:ring-offset-slate-950' : ''
            }`}
          >
          <Carte
            title={pr.photoProfilTitre}
            subtitle={pr.photoProfilSuSousTitre}
          >
            <div className="flex flex-col items-center text-center">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setSurvolDepot(true);
                }}
                onDragLeave={() => setSurvolDepot(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setSurvolDepot(false);
                  const fichier = e.dataTransfer.files?.[0];
                  if (fichier) void traiterPhotoSuperuser(fichier);
                }}
                className={`relative p-2 rounded-full transition-colors ${
                  survolDepot ? 'ring-2 ring-emerald-500 bg-emerald-50 dark:bg-emerald-950/30' : ''
                }`}
              >
                <AvatarUtilisateur
                  name={superuserConnecte.name}
                  avatarDataUrl={avatarSuperuserActif}
                  size="xl"
                />
                <button
                  type="button"
                  onClick={() => inputFichierRef.current?.click()}
                  disabled={traitementImage}
                  title={pr.changerPhotoAria}
                  aria-label={pr.changerPhotoAria}
                  className="absolute bottom-1 right-1 w-8 h-8 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center border-2 border-white dark:border-slate-900 cursor-pointer disabled:opacity-50"
                >
                  <Camera className="w-4 h-4" />
                </button>
              </div>

              <input
                ref={inputFichierRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const fichier = e.target.files?.[0];
                  if (fichier) void traiterPhotoSuperuser(fichier);
                }}
              />

              <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-slate-100">
                {superuserConnecte.name}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {superuserConnecte.jobTitle || superuserConnecte.role || pr.suRoleDefaut}
              </p>

              <div className="mt-5 w-full flex flex-wrap items-center justify-center gap-2">
                <BoutonPrincipal
                  onClick={() => inputFichierRef.current?.click()}
                  disabled={traitementImage}
                >
                  <Upload className="w-3.5 h-3.5" />
                  {traitementImage
                    ? pr.traitement
                    : superuserConnecte.avatarDataUrl
                      ? pr.changerPhotoBtn
                      : pr.ajouterPhotoBtn}
                </BoutonPrincipal>
                {superuserConnecte.avatarDataUrl && (
                  <BoutonSecondaire onClick={() => void supprimerPhotoSuperuser()}>
                    <Trash2 className="w-3.5 h-3.5" /> {pr.supprimerBtn}
                  </BoutonSecondaire>
                )}
              </div>

              <p className="mt-3 text-[11px] text-slate-400 dark:text-slate-500 leading-relaxed">
                {pr.aidePhoto1}
                {superuserConnecte.avatarDataUrl ? ` ${t(pr.koEnregistres, { ko: taillePhotoSuKo })}` : ''}.
              </p>
            </div>

            <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 shrink-0" /> {pr.courrielLabel}
                </span>
                <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                  {superuserConnecte.email}
                </span>
              </div>
              {superuserConnecte.username && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <AtSign className="w-3.5 h-3.5 shrink-0" /> {pr.identifiantLabel}
                  </span>
                  <span className="font-mono text-slate-900 dark:text-slate-100 truncate">
                    {nettoyerNomUtilisateurAffiche(superuserConnecte.username)}
                  </span>
                </div>
              )}
            </div>
          </Carte>
          </div>

          <div className="lg:col-span-8 space-y-6">
            <Carte
              title={pr.suInfosTitre}
              subtitle={pr.suInfosSousTitre}
            >
              <form onSubmit={sauvegarderProfilSuperuser} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {pr.nomCompletLabel}
                    </label>
                    <input
                      type="text"
                      required
                      value={nom}
                      onChange={(e) => setNom(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {pr.fonctionTitreLabel}
                    </label>
                    <input
                      type="text"
                      value={fonction}
                      onChange={(e) => setFonction(e.target.value)}
                      placeholder={pr.fonctionSuPlaceholder}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {pr.courrielAssocieLabel}
                  </label>
                  <input
                    type="email"
                    disabled
                    value={courriel}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-500 cursor-not-allowed"
                  />
                </div>

                <div>
                  <label
                    htmlFor="profil-su-username"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    {pr.usernameLabel}
                  </label>
                  <input
                    id="profil-su-username"
                    type="text"
                    required
                    value={nomUtilisateur}
                    onChange={(e) => setNomUtilisateur(e.target.value)}
                    placeholder={pr.usernamePlaceholder}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {pr.bioSuLabel}
                  </label>
                  <textarea
                    rows={3}
                    value={biographie}
                    onChange={(e) => setBiographie(e.target.value)}
                    placeholder={pr.bioSuPlaceholder}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <label className="flex items-center gap-2.5 text-xs cursor-pointer select-none pt-2 border-t border-slate-200 dark:border-slate-800">
                  <input
                    type="checkbox"
                    checked={deuxFacteurs}
                    onChange={(e) => setDeuxFacteurs(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <KeyRound className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    <strong className="text-slate-800 dark:text-slate-200">
                      {pr.twoFaTitre}
                    </strong>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      {pr.twoFaDesc}
                    </span>
                  </span>
                </label>

                <div className="flex justify-end pt-2">
                  <BoutonPrincipal type="submit">
                    <Check className="w-4 h-4" /> {pr.enregistrerModifications}
                  </BoutonPrincipal>
                </div>
              </form>
            </Carte>

            {carteVerificationTelephone}
            {blocCarteMotDePasse}
          </div>
        </div>
      </div>
    );
  }

  if (!utilisateur) {
    return (
      <div className="space-y-6">
        <EntetePage
          title={pr.titre}
          subtitle={pr.aucunCompteSousTitre}
        />
        <Carte title={pr.aucunProfilTitre}>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {pr.aucunProfilDesc}
          </p>
          <div className="mt-4">
            <BoutonPrincipal onClick={() => definirRoute('utilisateurs')}>
              {pr.allerUtilisateurs}
            </BoutonPrincipal>
          </div>
        </Carte>
      </div>
    );
  }

  const traiterFichierPhoto = async (fichier: File) => {
    setTraitementImage(true);
    try {
      const dataUrl = await preparerPhotoProfilDataUrl(fichier);
      mettreAJourProfilUtilisateur(utilisateur.id, { avatarDataUrl: dataUrl });
      setProfilSql((prev) => (prev ? { ...prev, avatarDataUrl: dataUrl } : prev));
    } catch (err) {
      afficherNotification({
        title: pr.errPhotoTitre,
        description: err instanceof Error ? err.message : pr.errPhotoDesc,
        variant: 'erreur',
      });
    } finally {
      setTraitementImage(false);
      if (inputFichierRef.current) {
        inputFichierRef.current.value = '';
      }
    }
  };

  const supprimerPhoto = () => {
    mettreAJourProfilUtilisateur(utilisateur.id, { avatarDataUrl: undefined });
    setProfilSql((prev) => (prev ? { ...prev, avatarDataUrl: '' } : prev));
  };

  const sauvegarderInformations = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nom.trim() || !courriel.trim()) {
      afficherNotification({
        title: pr.errChampsRequisTitre,
        description: pr.errChampsRequisDesc,
        variant: 'erreur',
      });
      return;
    }

    let usernameValide: string | undefined;
    if (nomUtilisateur.trim()) {
      const checkUser = validerNomUtilisateur(nomUtilisateur);
      if (!checkUser.ok) {
        afficherNotification({
          title: pr.errUsernameInvalide,
          description: checkUser.error,
          variant: 'erreur',
        });
        return;
      }
      const doublonUser = (entreprise?.users || []).some(
        (u) =>
          u.id !== utilisateur.id &&
          (u.username || '').trim().toLowerCase() === checkUser.username.toLowerCase()
      );
      if (doublonUser) {
        afficherNotification({
          title: pr.errUsernamePrisTitre,
          description: pr.errUsernamePrisDesc,
          variant: 'erreur',
        });
        return;
      }
      usernameValide = checkUser.username;
    }

    let phoneE164Valide: string | undefined;
    if (numeroTelephone.trim()) {
      const normTel = normaliserTelephoneE164(numeroTelephone, paysTelephone);
      if (!normTel.ok) {
        afficherNotification({
          title: pr.errTelInvalide,
          description: normTel.error,
          variant: 'erreur',
        });
        return;
      }
      const doublonTel = (entreprise?.users || []).some(
        (u) => u.id !== utilisateur.id && (u.phoneE164 || '').trim() === normTel.e164
      );
      if (doublonTel) {
        afficherNotification({
          title: pr.errTelPrisTitre,
          description: pr.errTelPrisDesc,
          variant: 'erreur',
        });
        return;
      }
      phoneE164Valide = normTel.e164;
    }

    mettreAJourProfilUtilisateur(utilisateur.id, {
      name: nom.trim(),
      email: courriel.trim(),
      username: usernameValide,
      jobTitle: fonction.trim() || undefined,
      phone: phoneE164Valide,
      phoneE164: phoneE164Valide,
      bio: biographie.trim() || undefined,
      twoFactorEnabled: deuxFacteurs,
      preferredLanguage: languePreferee,
    });
    definirLangueInterface(languePreferee);
  };

  const abonnement = entreprise?.subscription;
  const libelleFormule = abonnement
    ? `${abonnement.planNameSnapshot} (${(dict.statuts as Record<string, string>)[abonnement.status] || abonnement.status})`
    : utilisateur.planTier === 'essai_30j'
      ? pr.formuleEssai30
      : utilisateur.planTier === 'pro'
        ? pr.formuleProPme
        : utilisateur.planTier === 'gratuit_limite'
          ? pr.formuleGratuitLimite
          : utilisateur.planTier === 'invitation'
            ? pr.formuleInvitation
            : pr.formuleDemo;

  const taillePhotoKo = estimerTailleDataUrlKo(utilisateur.avatarDataUrl);
  const avatarUtilisateurActif =
    utilisateur.avatarDataUrl || currentUserGooglePictureUrl || '';

  return (
    <div className="space-y-6">
      <EntetePage
        title={pr.titre}
        subtitle={pr.sousTitre}
        actions={
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label htmlFor="select-utilisateur-connecte" className="text-slate-500 dark:text-slate-400">
              {pr.utilisateurConnecte}
            </label>
            <select
              id="select-utilisateur-connecte"
              value={utilisateur.id}
              onChange={(e) => changerUtilisateurConnecte(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold text-slate-900 dark:text-slate-100"
            >
              {(entreprise?.users || []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({roles[u.role] || u.role})
                </option>
              ))}
            </select>
            <BoutonSecondaire onClick={() => definirRoute('utilisateurs')}>
              <Shield className="w-3.5 h-3.5" /> {pr.rolesEtAudit}
            </BoutonSecondaire>
            <button
              type="button"
              onClick={() => definirModaleDeconnexionOuverte(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-semibold rounded-lg border border-red-200 dark:border-red-900/70 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> {pr.seDeconnecter}
            </button>
          </div>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Colonne gauche : Photo de profil & résumé identité */}
        <div
          onDragEnter={(e) => {
            e.preventDefault();
            setSurvolDepot(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setSurvolDepot(true);
          }}
          onDragLeave={(e) => {
            const cible = e.relatedTarget as Node | null;
            if (!cible || !e.currentTarget.contains(cible)) setSurvolDepot(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setSurvolDepot(false);
            const fichier = Array.from(e.dataTransfer.files).find((item) =>
              item.type.startsWith('image/')
            );
            if (fichier) {
              void traiterFichierPhoto(fichier);
            } else {
              afficherNotification({
                title: pr.errPhotoTitre,
                description: pr.errPhotoDesc,
                variant: 'erreur',
              });
            }
          }}
          className={`lg:col-span-4 rounded-lg transition-colors ${
            survolDepot ? 'ring-2 ring-emerald-500 ring-offset-2 dark:ring-offset-slate-950' : ''
          }`}
        >
        <Carte
          title={pr.photoProfilTitre}
          subtitle={pr.photoProfilSousTitre}
        >
          <div className="flex flex-col items-center text-center">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setSurvolDepot(true);
              }}
              onDragLeave={() => setSurvolDepot(false)}
              onDrop={(e) => {
                e.preventDefault();
                setSurvolDepot(false);
                const fichier = e.dataTransfer.files?.[0];
                if (fichier) void traiterFichierPhoto(fichier);
              }}
              className={`relative p-2 rounded-full transition-colors ${
                survolDepot ? 'ring-2 ring-emerald-500 bg-emerald-50 dark:bg-emerald-950/30' : ''
              }`}
            >
              <AvatarUtilisateur
                name={utilisateur.name}
                avatarDataUrl={avatarUtilisateurActif}
                size="xl"
              />
              <button
                type="button"
                onClick={() => inputFichierRef.current?.click()}
                disabled={traitementImage}
                title={pr.changerPhotoAria}
                aria-label={pr.changerPhotoAria}
                className="absolute bottom-1 right-1 w-8 h-8 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center border-2 border-white dark:border-slate-900 cursor-pointer disabled:opacity-50"
              >
                <Camera className="w-4 h-4" />
              </button>
            </div>

            <input
              ref={inputFichierRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                const fichier = e.target.files?.[0];
                if (fichier) void traiterFichierPhoto(fichier);
              }}
            />

            <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-slate-100">
              {utilisateur.name}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {utilisateur.jobTitle || roles[utilisateur.role] || utilisateur.role}
            </p>

            <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <span>{roles[utilisateur.role] || utilisateur.role}</span>
              <span aria-hidden="true">·</span>
              <span>{utilisateur.twoFactorEnabled ? pr.twoFaActivee : pr.twoFaDesactivee}</span>
            </div>

            <div className="mt-5 w-full flex flex-wrap items-center justify-center gap-2">
              <BoutonPrincipal
                onClick={() => inputFichierRef.current?.click()}
                disabled={traitementImage}
              >
                <Upload className="w-3.5 h-3.5" />
                {traitementImage
                  ? pr.traitement
                  : utilisateur.avatarDataUrl
                    ? pr.changerPhotoBtn
                    : pr.ajouterPhotoBtn}
              </BoutonPrincipal>
              {utilisateur.avatarDataUrl && (
                <BoutonSecondaire onClick={supprimerPhoto}>
                  <Trash2 className="w-3.5 h-3.5" /> {pr.supprimerBtn}
                </BoutonSecondaire>
              )}
            </div>

            <p className="mt-3 text-[11px] text-slate-400 dark:text-slate-500 leading-relaxed">
              {pr.aidePhoto1}
              {utilisateur.avatarDataUrl ? ` ${t(pr.koEnregistres, { ko: taillePhotoKo })}` : ''}.
            </p>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 shrink-0" /> {pr.courrielLabel}
              </span>
              <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                {utilisateur.email}
              </span>
            </div>
            {utilisateur.username && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <AtSign className="w-3.5 h-3.5 shrink-0" /> {pr.identifiantLabel}
                </span>
                <span className="font-mono text-slate-900 dark:text-slate-100 truncate">
                  {nettoyerNomUtilisateurAffiche(utilisateur.username)}
                </span>
              </div>
            )}
            {(utilisateur.phoneE164 || utilisateur.phone) && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 shrink-0" /> {pr.telephoneLabel}
                </span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  {utilisateur.phoneE164 || utilisateur.phone}
                  {utilisateur.phoneVerified ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-label={pr.verifieAria} />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 text-amber-500 shrink-0" aria-label={pr.nonVerifieAria} />
                  )}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 shrink-0" /> {pr.derniereSessionLabel}
              </span>
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formaterDateFr(utilisateur.lastLoginAt)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">{pr.forfaitDossierLabel}</span>
              <span className="font-medium text-slate-900 dark:text-slate-100 text-right">{libelleFormule}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">{pr.abonnementLabel}</span>
              <button
                type="button"
                onClick={() => definirRoute('abonnement')}
                className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5 shrink-0" /> {pr.gererAbonnement}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">{pr.connexionLabel}</span>
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {utilisateur.authProvider === 'google'
                  ? `Google (${utilisateur.googleEmail || utilisateur.email})`
                  : pr.identifiantLocal}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-slate-400">{pr.statutCompteLabel}</span>
              <BadgeStatut status={utilisateur.isActive ? 'actif' : 'brouillon'} />
            </div>
          </div>
        </Carte>
        </div>

        {/* Colonne droite : Informations éditables & activité récente */}
        <div className="lg:col-span-8 space-y-6">
          <Carte
            title={pr.infosPersoTitre}
            subtitle={pr.infosPersoSousTitre}
          >
            <form onSubmit={sauvegarderInformations} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="profil-nom" className="block text-xs font-semibold mb-1">
                    {pr.nomCompletReq}
                  </label>
                  <input
                    id="profil-nom"
                    type="text"
                    required
                    value={nom}
                    onChange={(e) => setNom(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="profil-courriel" className="block text-xs font-semibold mb-1">
                    {pr.courrielProReq}
                  </label>
                  <input
                    id="profil-courriel"
                    type="email"
                    required
                    value={courriel}
                    onChange={(e) => setCourriel(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="profil-username" className="block text-xs font-semibold mb-1">
                    {pr.usernameLabel}
                  </label>
                  <input
                    id="profil-username"
                    type="text"
                    value={nomUtilisateur}
                    onChange={(e) => setNomUtilisateur(e.target.value)}
                    placeholder={pr.usernamePlaceholder}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="profil-fonction" className="block text-xs font-semibold mb-1">
                    {pr.fonctionPosteLabel}
                  </label>
                  <input
                    id="profil-fonction"
                    type="text"
                    value={fonction}
                    onChange={(e) => setFonction(e.target.value)}
                    placeholder={pr.fonctionPlaceholder}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="profil-langue" className="block text-xs font-semibold mb-1">
                    {pr.langueInterfaceLabel}
                  </label>
                  <select
                    id="profil-langue"
                    value={languePreferee}
                    onChange={(e) => setLanguePreferee(e.target.value as CodeLangue)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {LANGUES_SUPPORTEES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label} ({l.shortLabel})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="profil-bio" className="block text-xs font-semibold mb-1">
                  {pr.bioLabel}
                </label>
                <textarea
                  id="profil-bio"
                  rows={3}
                  value={biographie}
                  onChange={(e) => setBiographie(e.target.value)}
                  placeholder={pr.bioPlaceholder}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <label className="flex items-center gap-2.5 text-xs cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={deuxFacteurs}
                    onChange={(e) => setDeuxFacteurs(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <KeyRound className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    <strong className="text-slate-800 dark:text-slate-200">
                      {pr.twoFaTitre}
                    </strong>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      {pr.twoFaDesc}
                    </span>
                  </span>
                </label>

                <BoutonPrincipal type="submit">
                  <Check className="w-4 h-4" /> {pr.enregistrerProfil}
                </BoutonPrincipal>
              </div>
            </form>
          </Carte>

          {carteVerificationTelephone}

          {blocCarteMotDePasse}

          <Carte
            title={pr.googleTitre}
            subtitle={pr.googleSousTitre}
          >
            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1">
                <label htmlFor="profil-google-email" className="block text-xs font-semibold mb-1">
                  {pr.adresseGoogleLabel}
                </label>
                <input
                  id="profil-google-email"
                  type="email"
                  value={googleEmailAssocie}
                  onChange={(e) => setGoogleEmailAssocie(e.target.value)}
                  placeholder={pr.adresseGooglePlaceholder}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <BoutonSecondaire
                  onClick={() => {
                    const emailNet = googleEmailAssocie.trim().toLowerCase();
                    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNet)) {
                      afficherNotification({
                        title: pr.errGoogleInvalideTitre,
                        description: pr.errGoogleInvalideDesc,
                        variant: 'erreur',
                      });
                      return;
                    }
                    mettreAJourProfilUtilisateur(utilisateur.id, {
                      authProvider: 'google',
                      googleEmail: emailNet,
                    });
                  }}
                >
                  {pr.associerGoogleBtn}
                </BoutonSecondaire>
                {utilisateur.authProvider === 'google' && (
                  <BoutonSecondaire
                    onClick={() => {
                      mettreAJourProfilUtilisateur(utilisateur.id, {
                        authProvider: 'local',
                        googleEmail: undefined,
                      });
                    }}
                  >
                    {pr.dissocierBtn}
                  </BoutonSecondaire>
                )}
              </div>
            </div>
          </Carte>

          <Carte
            title={pr.activiteTitre}
            subtitle={pr.activiteSousTitre}
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">{pr.actionsAuditees}</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {activiteUtilisateur.length}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">{pr.ecrituresComptables}</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {nbEcrituresCreees}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{pr.plafondApprobation}</div>
                <div
                  title={
                    utilisateur.approvalLimitCents
                      ? formaterMontant(utilisateur.approvalLimitCents, entreprise?.settings?.primaryCurrency || 'USD')
                      : undefined
                  }
                  className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 truncate"
                >
                  {utilisateur.approvalLimitCents
                    ? formaterMontantCompact(utilisateur.approvalLimitCents, entreprise?.settings?.primaryCurrency || 'USD')
                    : pr.illimite}
                </div>
              </div>
            </div>

            {activiteUtilisateur.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {pr.aucuneOperationRecente}
              </div>
            ) : (
              <div className="overflow-x-auto pt-3">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2 text-left">{pr.colDate}</th>
                      <th className="py-2 text-left">{pr.colAction}</th>
                      <th className="py-2 text-left">{pr.colObjet}</th>
                      <th className="py-2 text-left">{pr.colDetail}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {activiteUtilisateur.slice(0, 8).map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2 pr-3 font-mono tabular-nums whitespace-nowrap">
                          {formaterDateFr(a.timestamp)} {a.timestamp.slice(11, 16)}
                        </td>
                        <td className="py-2 pr-3">
                          <BadgeStatut status={a.action === 'extourne' ? 'extournée' : 'validée'} />
                        </td>
                        <td className="py-2 pr-3">
                          <span className="text-slate-500 dark:text-slate-400">{a.entityType}</span>{' '}
                          <span aria-hidden="true">·</span>{' '}
                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                            {a.entityLabel}
                          </span>
                        </td>
                        <td className="py-2 text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                          {a.afterSummary || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Carte>
        </div>
      </div>
    </div>
  );
}
