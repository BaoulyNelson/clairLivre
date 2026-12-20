// ============================================================================
// VÉRIFICATION D'ADRESSE E-MAIL — PAGE DE CONFIRMATION & CARTE DE RENVOI
// ============================================================================

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  MailCheck,
  RefreshCw,
} from 'lucide-react';
import { clientApi } from '../../services/clientApi';
import { BoutonPrincipal, BoutonSecondaire } from '../interface/ComposantsCommuns';

function estUrlHttpValide(url?: string | null): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function extraireJetonVerificationDepuisHash(hashBrut?: string): {
  estRouteVerification: boolean;
  token: string;
} {
  const brut = hashBrut ?? (typeof window !== 'undefined' ? window.location.hash : '');
  const sansDiese = brut.replace(/^#\/?/, '');
  const [chemin, query = ''] = sansDiese.split('?');
  const seg = (chemin || '').trim().replace(/\/+$/, '').toLowerCase();
  if (seg !== 'verifier-email' && seg !== 'verify-email') {
    return { estRouteVerification: false, token: '' };
  }
  const params = new URLSearchParams(query);
  return {
    estRouteVerification: true,
    token: (params.get('token') || '').trim(),
  };
}

export function CarteConfirmationEmailEnAttente({
  email,
  messageInitial,
  emailSentInitial = true,
  cooldownInitial = 0,
  devVerificationUrlInitial,
  variante = 'carte',
  onAllerConnexion,
}: {
  email: string;
  messageInitial?: string;
  emailSentInitial?: boolean;
  cooldownInitial?: number;
  devVerificationUrlInitial?: string;
  variante?: 'carte' | 'inline';
  onAllerConnexion?: (emailConfirme: string) => void;
}) {
  const [envoiEnCours, setEnvoiEnCours] = useState(false);
  const [cooldown, setCooldown] = useState<number>(Math.max(0, cooldownInitial));
  const [retourSucces, setRetourSucces] = useState<string | null>(null);
  const [retourErreur, setRetourErreur] = useState<string | null>(null);
  const [lienDev, setLienDev] = useState<string | undefined>(devVerificationUrlInitial);

  useEffect(() => {
    setCooldown(Math.max(0, cooldownInitial));
  }, [cooldownInitial, email]);

  useEffect(() => {
    setLienDev(devVerificationUrlInitial);
  }, [devVerificationUrlInitial]);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = window.setInterval(() => {
      setCooldown((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const gererRenvoi = async () => {
    const cible = email.trim().toLowerCase();
    if (!cible || envoiEnCours || cooldown > 0) return;
    setEnvoiEnCours(true);
    setRetourErreur(null);
    setRetourSucces(null);
    try {
      const res = await clientApi.renvoyerVerificationEmailServeur(cible);
      if (!res.ok) {
        setRetourErreur(res.error || "Impossible de renvoyer l'e-mail de confirmation.");
        if (res.retryAfterSeconds && res.retryAfterSeconds > 0) {
          setCooldown(res.retryAfterSeconds);
        }
        return;
      }
      setRetourSucces(
        res.message || "Un nouvel e-mail de confirmation vient d'être envoyé si le compte est en attente."
      );
      setCooldown(res.resendCooldownSeconds ?? 60);
      if (res.devVerificationUrl) {
        setLienDev(res.devVerificationUrl);
      }
    } finally {
      setEnvoiEnCours(false);
    }
  };

  const ouvrirLienDev = () => {
    if (!estUrlHttpValide(lienDev)) return;
    try {
      const parsed = new URL(lienDev);
      if (parsed.hash) {
        window.location.hash = parsed.hash;
        return;
      }
    } catch {
      return;
    }
  };

  const [challengeOtpId, setChallengeOtpId] = useState<string | null>(null);
  const [codeOtp, setCodeOtp] = useState('');
  const [verifOtpEnCours, setVerifOtpEnCours] = useState(false);
  const [devCodeOtp, setDevCodeOtp] = useState<string | null>(null);

  const gererEnvoiOtpCompte = async () => {
    const cible = email.trim().toLowerCase();
    if (!cible || envoiEnCours || cooldown > 0) return;
    setEnvoiEnCours(true);
    setRetourErreur(null);
    setRetourSucces(null);
    try {
      const res = await clientApi.envoyerOtpEmailCompte({ email: cible });
      if (!res.ok) {
        if (res.challengeId) setChallengeOtpId(res.challengeId);
        if (res.retryAfterSeconds && res.retryAfterSeconds > 0) setCooldown(res.retryAfterSeconds);
        setRetourErreur(res.error || "Impossible d'envoyer le code de vérification.");
        return;
      }
      if (res.challengeId) setChallengeOtpId(res.challengeId);
      setDevCodeOtp(res.devCode || null);
      setCooldown(res.resendCooldownSeconds ?? 60);
      setRetourSucces(res.message || `Un code à 6 chiffres a été envoyé à ${cible}.`);
    } finally {
      setEnvoiEnCours(false);
    }
  };

  const gererVerifOtpCompte = async () => {
    const cible = email.trim().toLowerCase();
    const codeNet = codeOtp.replace(/\D+/g, '');
    if (!challengeOtpId || codeNet.length !== 6 || verifOtpEnCours) return;
    setVerifOtpEnCours(true);
    setRetourErreur(null);
    setRetourSucces(null);
    try {
      const res = await clientApi.verifierOtpEmailCompte({
        challengeId: challengeOtpId,
        email: cible,
        code: codeNet,
      });
      if (!res.ok) {
        setRetourErreur(res.error || 'Code de vérification invalide ou expiré.');
        return;
      }
      setDevCodeOtp(null);
      setCodeOtp('');
      setRetourSucces(res.message || 'Adresse e-mail vérifiée ! Vous pouvez maintenant vous connecter.');
      onAllerConnexion?.(cible);
    } finally {
      setVerifOtpEnCours(false);
    }
  };

  if (variante === 'inline') {
    return (
      <div className="mt-2 pt-2 border-t border-red-200/80 dark:border-red-900/60 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={envoiEnCours || cooldown > 0 || !email.trim()}
            onClick={() => void gererEnvoiOtpCompte()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-red-300 dark:border-red-800 text-red-800 dark:text-red-200 hover:bg-red-100/70 dark:hover:bg-red-950/60 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${envoiEnCours ? 'animate-spin' : ''}`} />
            {envoiEnCours
              ? 'Envoi en cours…'
              : cooldown > 0
                ? `Renvoyer le code (${cooldown} s)`
                : challengeOtpId
                  ? 'Renvoyer le code'
                  : 'Recevoir un code à 6 chiffres'}
          </button>
          {estUrlHttpValide(lienDev) && (
            <button
              type="button"
              onClick={ouvrirLienDev}
              className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              Ouvrir le lien (mode local)
            </button>
          )}
        </div>
        {challengeOtpId && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={codeOtp}
              onChange={(e) => setCodeOtp(e.target.value.replace(/\D+/g, '').slice(0, 6))}
              placeholder="000000"
              aria-label="Code de vérification à 6 chiffres"
              className="w-28 px-2.5 py-1.5 text-center font-mono tabular-nums tracking-[0.2em] text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              disabled={verifOtpEnCours || codeOtp.replace(/\D+/g, '').length !== 6}
              onClick={() => void gererVerifOtpCompte()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {verifOtpEnCours ? 'Vérification…' : 'Valider le code'}
            </button>
          </div>
        )}
        {devCodeOtp && (
          <p className="text-[11px] text-amber-800 dark:text-amber-300 font-mono tabular-nums">
            Mode aperçu (sans fournisseur e-mail) — code : <strong>{devCodeOtp}</strong>
          </p>
        )}
        {retourSucces && (
          <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
            {retourSucces}
          </p>
        )}
        {retourErreur && (
          <p className="text-[11px] font-medium text-red-700 dark:text-red-300">{retourErreur}</p>
        )}
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-3">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
          <MailCheck className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Confirmez votre adresse e-mail
          </h3>
          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
            {messageInitial ||
              `Un lien de confirmation à usage unique a été envoyé à ${email}. Cliquez dessus pour activer votre accès.`}
          </p>
          {!emailSentInitial && (
            <p className="text-[11px] text-amber-800 dark:text-amber-300 font-medium">
              Le serveur SMTP n&apos;est pas encore configuré : activez-le côté serveur puis cliquez ci-dessous pour renvoyer le lien.
            </p>
          )}
        </div>
      </div>

      {retourSucces && (
        <div className="p-2.5 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300">
          {retourSucces}
        </div>
      )}
      {retourErreur && (
        <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {retourErreur}
        </div>
      )}

      {estUrlHttpValide(lienDev) && (
        <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <span>Mode développement local (sans SMTP) :</span>
          <button
            type="button"
            onClick={ouvrirLienDev}
            className="font-semibold underline text-amber-900 dark:text-amber-100 cursor-pointer"
          >
            Confirmer mon adresse maintenant
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <BoutonSecondaire
          type="button"
          disabled={envoiEnCours || cooldown > 0 || !email.trim()}
          onClick={() => void gererRenvoi()}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${envoiEnCours ? 'animate-spin' : ''}`} />
          {envoiEnCours
            ? 'Envoi en cours…'
            : cooldown > 0
              ? `Renvoyer dans ${cooldown} s`
              : "Renvoyer l'e-mail de confirmation"}
        </BoutonSecondaire>
        {onAllerConnexion && (
          <BoutonPrincipal type="button" onClick={() => onAllerConnexion(email)}>
            Se connecter <ArrowRight className="w-3.5 h-3.5" />
          </BoutonPrincipal>
        )}
      </div>
    </div>
  );
}

export function PageVerificationEmail({
  token,
  platformName = 'ClairLivre',
  onTerminer,
}: {
  token: string;
  platformName?: string;
  onTerminer: (emailConfirme?: string) => void;
}) {
  const [statut, setStatut] = useState<'chargement' | 'succes' | 'erreur'>('chargement');
  const [message, setMessage] = useState<string>('Vérification de votre lien de confirmation…');
  const [emailAssocie, setEmailAssocie] = useState<string>('');
  const [emailSaisi, setEmailSaisi] = useState<string>('');
  const [dejaVerifie, setDejaVerifie] = useState<boolean>(false);
  const dernierTokenTraiteRef = useRef<string | null>(null);

  useEffect(() => {
    const clean = token.trim();
    if (!clean) {
      setStatut('erreur');
      setMessage('Lien de confirmation incomplet ou invalide.');
      return;
    }
    if (dernierTokenTraiteRef.current === clean) return;
    dernierTokenTraiteRef.current = clean;

    let actif = true;
    setStatut('chargement');
    setMessage('Validation de votre adresse e-mail en cours…');

    void clientApi.verifierEmailServeur(clean).then((res) => {
      if (!actif) return;
      if (res.email) {
        setEmailAssocie(res.email);
        setEmailSaisi(res.email);
      }
      if (res.ok) {
        setDejaVerifie(Boolean(res.alreadyVerified));
        setStatut('succes');
        setMessage(
          res.message || 'Votre adresse e-mail est confirmée. Vous pouvez maintenant vous connecter.'
        );
      } else {
        setStatut('erreur');
        setMessage(res.error || 'Ce lien de confirmation est invalide ou expiré.');
      }
    });

    return () => {
      actif = false;
    };
  }, [token]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg p-6 sm:p-8 space-y-5">
        <div className="text-center space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            {platformName}
          </div>

          {statut === 'chargement' && (
            <>
              <div className="w-12 h-12 mx-auto rounded-full bg-emerald-50 dark:bg-emerald-950/50 flex items-center justify-center">
                <div className="w-6 h-6 rounded-full border-2 border-emerald-600 border-t-transparent animate-spin" />
              </div>
              <h1 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
                Vérification en cours…
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">{message}</p>
            </>
          )}

          {statut === 'succes' && (
            <>
              <div className="w-12 h-12 mx-auto rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <h1 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
                {dejaVerifie ? 'Adresse déjà confirmée' : 'Adresse e-mail confirmée'}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {message}
              </p>
              {emailAssocie && (
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400">{emailAssocie}</p>
              )}
              <div className="pt-3 flex justify-center">
                <BoutonPrincipal type="button" onClick={() => onTerminer(emailAssocie || undefined)}>
                  Se connecter à {platformName} <ArrowRight className="w-4 h-4" />
                </BoutonPrincipal>
              </div>
            </>
          )}

          {statut === 'erreur' && (
            <>
              <div className="w-12 h-12 mx-auto rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <h1 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
                Confirmation impossible
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {message}
              </p>
            </>
          )}
        </div>

        {statut === 'erreur' && (
          <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div>
              <label
                htmlFor="verif-resend-email"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
              >
                Demander un nouveau lien de confirmation
              </label>
              <input
                id="verif-resend-email"
                type="email"
                value={emailSaisi}
                onChange={(e) => setEmailSaisi(e.target.value)}
                placeholder="vous@entreprise.com"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <CarteConfirmationEmailEnAttente
              email={emailSaisi}
              variante="inline"
            />
            <div className="pt-1 flex justify-center">
              <BoutonSecondaire type="button" onClick={() => onTerminer(emailSaisi || undefined)}>
                Retour à l&apos;accueil
              </BoutonSecondaire>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
