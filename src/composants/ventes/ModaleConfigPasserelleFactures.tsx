// ============================================================================
// MODALE DE CONFIGURATION DES PASSERELLES EN LIGNE PAR ENTREPRISE (FACTURES)
// ============================================================================

import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  CreditCard,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { clientApi } from '../../services/clientApi';
import type { ConfigPasserelleFacturesEntreprise } from '../../types/comptabilite';
import { BoutonPrincipal, BoutonSecondaire, Modale } from '../interface/ComposantsCommuns';
import { BadgesReseauxPaiement } from '../paiement/ElementsPaiement';

const classeChamp =
  'w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500';
const classeLabel =
  'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1';

export function ModaleConfigPasserelleFactures({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { obtenirEntrepriseActive, afficherNotification } = utiliserMagasinApplication();
  const entreprise = obtenirEntrepriseActive();

  const [chargement, setChargement] = useState(false);
  const [enregistrement, setEnregistrement] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [configServeur, setConfigServeur] = useState<ConfigPasserelleFacturesEntreprise | null>(null);
  const [copieChamp, setCopieChamp] = useState<string | null>(null);

  const [stripeEnabled, setStripeEnabled] = useState(false);
  const [stripePublishableKey, setStripePublishableKey] = useState('');
  const [stripeSecretKey, setStripeSecretKey] = useState('');
  const [clearStripeSecret, setClearStripeSecret] = useState(false);
  const [stripeWebhookSecret, setStripeWebhookSecret] = useState('');
  const [clearStripeWebhookSecret, setClearStripeWebhookSecret] = useState(false);

  const [paypalEnabled, setPaypalEnabled] = useState(false);
  const [paypalEnv, setPaypalEnv] = useState<'sandbox' | 'live'>('sandbox');
  const [paypalClientId, setPaypalClientId] = useState('');
  const [paypalClientSecret, setPaypalClientSecret] = useState('');
  const [clearPayPalSecret, setClearPayPalSecret] = useState(false);
  const [paypalWebhookId, setPaypalWebhookId] = useState('');

  const [defaultBankAccountId, setDefaultBankAccountId] = useState<string>('');
  const [currenciesInput, setCurrenciesInput] = useState('USD');

  useEffect(() => {
    if (!open) return;
    let actif = true;
    setChargement(true);
    setErreur(null);
    void clientApi.chargerConfigPasserellesFactures().then((res) => {
      if (!actif) return;
      setChargement(false);
      if (!res.ok || !res.config) {
        setErreur(res.error || 'Impossible de charger cette configuration.');
        return;
      }
      const c = res.config;
      setConfigServeur(c);
      setStripeEnabled(c.stripeEnabled);
      setStripePublishableKey(c.stripePublishableKey || '');
      setStripeSecretKey('');
      setClearStripeSecret(false);
      setStripeWebhookSecret('');
      setClearStripeWebhookSecret(false);
      setPaypalEnabled(c.paypalEnabled);
      setPaypalEnv(c.paypalEnv || 'sandbox');
      setPaypalClientId(c.paypalClientId || '');
      setPaypalClientSecret('');
      setClearPayPalSecret(false);
      setPaypalWebhookId(c.paypalWebhookId || '');
      setDefaultBankAccountId(c.defaultBankAccountId || entreprise.bankAccounts[0]?.id || '');
      setCurrenciesInput((c.supportedCurrencies?.length ? c.supportedCurrencies : ['USD']).join(', '));
    });
    return () => {
      actif = false;
    };
  }, [open, entreprise.bankAccounts]);

  const copierTexte = async (cle: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopieChamp(cle);
      window.setTimeout(() => setCopieChamp(null), 1800);
    } catch {
      afficherNotification({ title: 'Copie manuelle requise', variant: 'info' });
    }
  };

  const sauvegarder = async (e: React.FormEvent) => {
    e.preventDefault();
    setErreur(null);
    setEnregistrement(true);
    try {
      const supportedCurrencies = currenciesInput
        .split(/[,\s;]+/)
        .map((c) => c.trim().toUpperCase())
        .filter((c) => /^[A-Z]{3}$/.test(c));

      const res = await clientApi.enregistrerConfigPasserellesFactures({
        stripeEnabled,
        stripePublishableKey: stripePublishableKey.trim(),
        ...(stripeSecretKey.trim() ? { stripeSecretKey: stripeSecretKey.trim() } : {}),
        ...(clearStripeSecret ? { clearStripeSecret: true } : {}),
        ...(stripeWebhookSecret.trim()
          ? { stripeWebhookSecret: stripeWebhookSecret.trim() }
          : {}),
        ...(clearStripeWebhookSecret ? { clearStripeWebhookSecret: true } : {}),
        paypalEnabled,
        paypalEnv,
        paypalClientId: paypalClientId.trim(),
        ...(paypalClientSecret.trim() ? { paypalClientSecret: paypalClientSecret.trim() } : {}),
        ...(clearPayPalSecret ? { clearPayPalSecret: true } : {}),
        paypalWebhookId: paypalWebhookId.trim(),
        defaultBankAccountId: defaultBankAccountId || null,
        supportedCurrencies: supportedCurrencies.length ? supportedCurrencies : ['USD'],
      });
      if (!res.ok || !res.config) {
        setErreur(res.error || 'Échec de sauvegarde.');
        return;
      }
      setConfigServeur(res.config);
      setStripeSecretKey('');
      setStripeWebhookSecret('');
      setPaypalClientSecret('');
      setClearStripeSecret(false);
      setClearStripeWebhookSecret(false);
      setClearPayPalSecret(false);
      afficherNotification({
        title: 'Passerelles de paiement en ligne enregistrées',
        description: 'Vos clients peuvent désormais régler leurs factures via le lien sécurisé.',
        variant: 'succes',
      });
      onClose();
    } finally {
      setEnregistrement(false);
    }
  };

  return (
    <Modale
      open={open}
      onClose={onClose}
      title="Encaissement en ligne des factures clients"
      subtitle="Configurez vos propres comptes Stripe (Visa, Mastercard, Amex, Apple Pay, Google Pay) et PayPal."
      maxWidthClass="max-w-3xl"
    >
      {chargement ? (
        <div className="py-10 flex items-center justify-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
          <RefreshCw className="w-4 h-4 animate-spin text-emerald-600" />
          Chargement des paramètres chiffrés...
        </div>
      ) : (
        <form onSubmit={sauvegarder} className="space-y-5">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 px-3.5 py-2.5 flex items-start justify-between gap-3 flex-wrap text-xs text-slate-600 dark:text-slate-300">
            <div className="flex items-start gap-2 max-w-xl">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>
                Les clés secrètes sont chiffrées côté serveur (Fernet) et ne sont jamais ré-affichées ni exposées sur le portail client.
              </span>
            </div>
            <BadgesReseauxPaiement
              brands={['visa', 'mastercard', 'amex', 'apple_pay', 'google_pay', 'paypal']}
              size="sm"
            />
          </div>

          {erreur && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
              {erreur}
            </div>
          )}

          {/* Paramètres comptables généraux */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
            <div>
              <label className={classeLabel}>Compte bancaire de réception</label>
              <select
                value={defaultBankAccountId}
                onChange={(e) => setDefaultBankAccountId(e.target.value)}
                className={classeChamp}
              >
                <option value="">Automatique selon la devise de la facture</option>
                {entreprise.bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.bankName} · {b.currency})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={classeLabel}>Devises acceptées en ligne (ISO)</label>
              <input
                type="text"
                value={currenciesInput}
                onChange={(e) => setCurrenciesInput(e.target.value)}
                placeholder="USD, EUR, CAD"
                className={classeChamp}
              />
            </div>
          </div>

          {/* Section Stripe */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Stripe Payment Element
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Visa, Mastercard, American Express, Apple Pay & Google Pay
                  </div>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={stripeEnabled}
                  onChange={(e) => setStripeEnabled(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500"
                />
                Activer
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className={classeLabel}>Clé publique Stripe (pk_...)</label>
                <input
                  type="text"
                  value={stripePublishableKey}
                  onChange={(e) => setStripePublishableKey(e.target.value)}
                  placeholder="pk_live_... ou pk_test_..."
                  className={`${classeChamp} font-mono text-xs`}
                />
              </div>
              <div>
                <label className={classeLabel}>
                  Clé secrète Stripe (sk_...)
                  {configServeur?.hasStripeSecret && !clearStripeSecret && (
                    <span className="ml-2 text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                      ({configServeur.stripeSecretHint || 'enregistrée'})
                    </span>
                  )}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="password"
                    value={stripeSecretKey}
                    onChange={(e) => {
                      setStripeSecretKey(e.target.value);
                      setClearStripeSecret(false);
                    }}
                    placeholder={
                      configServeur?.hasStripeSecret && !clearStripeSecret
                        ? 'Laisser vide pour conserver la clé actuelle'
                        : 'sk_live_... ou sk_test_...'
                    }
                    className={`${classeChamp} font-mono text-xs`}
                  />
                  {configServeur?.hasStripeSecret && (
                    <button
                      type="button"
                      onClick={() => {
                        setClearStripeSecret(!clearStripeSecret);
                        setStripeSecretKey('');
                      }}
                      title="Supprimer la clé enregistrée"
                      className={`p-2 rounded-md border text-xs cursor-pointer ${
                        clearStripeSecret
                          ? 'border-rose-400 bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="md:col-span-2">
                <label className={classeLabel}>
                  Secret Webhook Stripe (whsec_...)
                  {configServeur?.hasStripeWebhookSecret && !clearStripeWebhookSecret && (
                    <span className="ml-2 text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                      ({configServeur.stripeWebhookHint || 'enregistré'})
                    </span>
                  )}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="password"
                    value={stripeWebhookSecret}
                    onChange={(e) => {
                      setStripeWebhookSecret(e.target.value);
                      setClearStripeWebhookSecret(false);
                    }}
                    placeholder={
                      configServeur?.hasStripeWebhookSecret && !clearStripeWebhookSecret
                        ? 'Laisser vide pour conserver le secret webhook actuel'
                        : 'whsec_...'
                    }
                    className={`${classeChamp} font-mono text-xs`}
                  />
                  {configServeur?.hasStripeWebhookSecret && (
                    <button
                      type="button"
                      onClick={() => {
                        setClearStripeWebhookSecret(!clearStripeWebhookSecret);
                        setStripeWebhookSecret('');
                      }}
                      title="Supprimer le secret webhook"
                      className={`p-2 rounded-md border text-xs cursor-pointer ${
                        clearStripeWebhookSecret
                          ? 'border-rose-400 bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {configServeur?.stripeWebhookUrl && (
              <div className="rounded-lg bg-slate-50 dark:bg-slate-900 px-3 py-2 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                <div className="min-w-0">
                  <span className="text-slate-500 dark:text-slate-400 block">
                    URL Webhook à déclarer dans votre tableau Stripe :
                  </span>
                  <code className="font-mono text-slate-800 dark:text-slate-200 truncate block">
                    {configServeur.stripeWebhookUrl}
                  </code>
                </div>
                <BoutonSecondaire
                  type="button"
                  onClick={() => void copierTexte('stripe_wh', configServeur.stripeWebhookUrl)}
                >
                  {copieChamp === 'stripe_wh' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  Copier
                </BoutonSecondaire>
              </div>
            )}
          </div>

          {/* Section PayPal */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    PayPal Orders v2
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Capture serveur atomique et rapprochement bancaire instantané
                  </div>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={paypalEnabled}
                  onChange={(e) => setPaypalEnabled(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500"
                />
                Activer
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className={classeLabel}>Environnement PayPal</label>
                <select
                  value={paypalEnv}
                  onChange={(e) =>
                    setPaypalEnv(e.target.value === 'live' ? 'live' : 'sandbox')
                  }
                  className={classeChamp}
                >
                  <option value="sandbox">Sandbox (Test)</option>
                  <option value="live">Production (Live)</option>
                </select>
              </div>
              <div>
                <label className={classeLabel}>Webhook ID PayPal</label>
                <input
                  type="text"
                  value={paypalWebhookId}
                  onChange={(e) => setPaypalWebhookId(e.target.value)}
                  placeholder="Ex. 4JH89210..."
                  className={`${classeChamp} font-mono text-xs`}
                />
              </div>
              <div>
                <label className={classeLabel}>Client ID PayPal</label>
                <input
                  type="text"
                  value={paypalClientId}
                  onChange={(e) => setPaypalClientId(e.target.value)}
                  placeholder="Client ID REST App"
                  className={`${classeChamp} font-mono text-xs`}
                />
              </div>
              <div>
                <label className={classeLabel}>
                  Client Secret PayPal
                  {configServeur?.hasPayPalSecret && !clearPayPalSecret && (
                    <span className="ml-2 text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                      ({configServeur.paypalSecretHint || 'enregistré'})
                    </span>
                  )}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="password"
                    value={paypalClientSecret}
                    onChange={(e) => {
                      setPaypalClientSecret(e.target.value);
                      setClearPayPalSecret(false);
                    }}
                    placeholder={
                      configServeur?.hasPayPalSecret && !clearPayPalSecret
                        ? 'Laisser vide pour conserver le secret actuel'
                        : 'Client Secret PayPal'
                    }
                    className={`${classeChamp} font-mono text-xs`}
                  />
                  {configServeur?.hasPayPalSecret && (
                    <button
                      type="button"
                      onClick={() => {
                        setClearPayPalSecret(!clearPayPalSecret);
                        setPaypalClientSecret('');
                      }}
                      title="Supprimer le secret PayPal"
                      className={`p-2 rounded-md border text-xs cursor-pointer ${
                        clearPayPalSecret
                          ? 'border-rose-400 bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {configServeur?.paypalWebhookUrl && (
              <div className="rounded-lg bg-slate-50 dark:bg-slate-900 px-3 py-2 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                <div className="min-w-0">
                  <span className="text-slate-500 dark:text-slate-400 block">
                    URL Webhook à déclarer dans PayPal Developer :
                  </span>
                  <code className="font-mono text-slate-800 dark:text-slate-200 truncate block">
                    {configServeur.paypalWebhookUrl}
                  </code>
                </div>
                <BoutonSecondaire
                  type="button"
                  onClick={() => void copierTexte('paypal_wh', configServeur.paypalWebhookUrl)}
                >
                  {copieChamp === 'paypal_wh' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  Copier
                </BoutonSecondaire>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-emerald-600" />
              Les écritures BQ & encaissements sont créés automatiquement.
            </span>
            <div className="flex items-center gap-2">
              <BoutonSecondaire type="button" onClick={onClose}>
                Annuler
              </BoutonSecondaire>
              <BoutonPrincipal type="submit" disabled={enregistrement}>
                {enregistrement ? 'Enregistrement...' : 'Enregistrer les passerelles'}
              </BoutonPrincipal>
            </div>
          </div>
        </form>
      )}
    </Modale>
  );
}
