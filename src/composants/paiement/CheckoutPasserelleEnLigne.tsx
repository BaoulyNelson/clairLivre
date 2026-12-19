// ============================================================================
// CHECKOUT EN LIGNE RÉUTILISABLE (STRIPE PAYMENT ELEMENT & PAYPAL ORDERS v2)
// Utilisé pour les abonnements SaaS ET les factures clients (zéro saisie PAN/CVV)
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from '@stripe/react-stripe-js';
import { loadStripe, type Stripe } from '@stripe/stripe-js';
import { PayPalButtons, PayPalScriptProvider } from '@paypal/react-paypal-js/sdk-v5';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import {
  formaterMontantDeviseSimple,
  type MoyenPaiementDefinition,
} from '../../services/moyensPaiement';
import { utiliserTraduction } from '../../traductions';
import type {
  ConfigurationPasserellesEnLigne,
  PaiementAbonnement,
} from '../../types/comptabilite';
import { BoutonPrincipal, BoutonSecondaire } from '../interface/ComposantsCommuns';
import { BadgesReseauxPaiement, LogoMoyenPaiement } from './ElementsPaiement';

const cacheStripePromises = new Map<string, Promise<Stripe | null>>();

function obtenirStripePromise(publishableKey: string): Promise<Stripe | null> | null {
  const cle = publishableKey.trim();
  if (!cle) return null;
  let existant = cacheStripePromises.get(cle);
  if (!existant) {
    existant = loadStripe(cle);
    cacheStripePromises.set(cle, existant);
  }
  return existant;
}

export interface ResultatSessionPasserelleGenerique {
  ok: boolean;
  clientSecret?: string | null;
  publishableKey?: string | null;
  providerOrderId?: string | null;
  transactionReference?: string;
  error?: string;
}

function FormulaireStripeElement({
  clientSecret,
  montantFormate,
  confirmedMessage,
  onPaymentConfirmed,
  requireServerConfirmation,
}: {
  clientSecret: string;
  montantFormate: string;
  confirmedMessage?: string;
  onPaymentConfirmed: (providerStatus: string) => Promise<boolean>;
  requireServerConfirmation: boolean;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const { dict, t } = utiliserTraduction();
  const pda = dict.paiementsEtDons.abonnement;

  const [elementPret, setElementPret] = useState(false);
  const [soumissionEnCours, setSoumissionEnCours] = useState(false);
  const [confirme, setConfirme] = useState(false);
  const [confirmationAttendue, setConfirmationAttendue] = useState(false);
  const [messageAttente, setMessageAttente] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const verifierStatutPaiement = async () => {
    if (!stripe || !clientSecret) return;
    setSoumissionEnCours(true);
    setMessageAttente(null);
    try {
      const { paymentIntent, error: erreurLecture } =
        await stripe.retrievePaymentIntent(clientSecret);
      if (erreurLecture || !paymentIntent) {
        setMessageAttente(
          erreurLecture?.message || pda.statutPaiementInconnu
        );
        return;
      }

      if (paymentIntent.status === 'requires_payment_method') {
        setConfirmationAttendue(false);
        setErreur(
          paymentIntent.last_payment_error?.message || pda.erreurConfirmation
        );
        return;
      }

      if (
        ['requires_confirmation', 'requires_action'].includes(
          paymentIntent.status
        )
      ) {
        setConfirmationAttendue(false);
        return;
      }

      const confirmeServeur = await onPaymentConfirmed(paymentIntent.status);
      if (confirmeServeur) {
        setConfirme(true);
        setConfirmationAttendue(false);
      } else {
        setMessageAttente(
          paymentIntent.status === 'canceled'
            ? pda.erreurConfirmation
            : pda.confirmationServeurAttente
        );
      }
    } catch (err) {
      setMessageAttente(
        err instanceof Error ? err.message : pda.statutPaiementInconnu
      );
    } finally {
      setSoumissionEnCours(false);
    }
  };

  const gererConfirmation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements || soumissionEnCours) return;
    setSoumissionEnCours(true);
    setErreur(null);

    try {
      const { error, paymentIntent } = await stripe.confirmPayment({
        elements,
        redirect: 'if_required',
        confirmParams: {
          return_url: window.location.href,
        },
      });
      if (error) {
        if (error.type === 'api_connection_error') {
          setConfirmationAttendue(true);
          setMessageAttente(pda.statutPaiementInconnu);
          return;
        }
        setErreur(error.message || pda.erreurConfirmation);
        return;
      }
      if (paymentIntent?.status === 'succeeded') {
        setConfirmationAttendue(true);
        const confirmeServeur = await onPaymentConfirmed(paymentIntent.status);
        if (confirmeServeur) {
          setConfirme(true);
          setConfirmationAttendue(false);
        } else {
          setMessageAttente(pda.confirmationServeurAttente);
        }
      } else if (
        paymentIntent &&
        ['processing', 'requires_capture', 'canceled'].includes(
          paymentIntent.status
        )
      ) {
        setConfirmationAttendue(true);
        const confirmeServeur = await onPaymentConfirmed(paymentIntent.status);
        if (confirmeServeur) {
          setConfirme(true);
          setConfirmationAttendue(false);
        } else {
          setMessageAttente(pda.confirmationServeurAttente);
        }
      } else if (
        paymentIntent?.status === 'requires_payment_method'
      ) {
        setErreur(
          paymentIntent.last_payment_error?.message || pda.erreurConfirmation
        );
      }
    } catch (err) {
      if (requireServerConfirmation) {
        setConfirmationAttendue(true);
        setMessageAttente(
          err instanceof Error ? err.message : pda.statutPaiementInconnu
        );
      } else {
        setErreur(err instanceof Error ? err.message : pda.erreurConfirmation);
      }
    } finally {
      setSoumissionEnCours(false);
    }
  };

  if (confirmationAttendue && !confirme) {
    return (
      <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 p-4 space-y-3 text-xs text-amber-900 dark:text-amber-100">
        <p>{messageAttente || pda.confirmationServeurAttente}</p>
        <BoutonSecondaire
          disabled={soumissionEnCours}
          onClick={() => void verifierStatutPaiement()}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${soumissionEnCours ? 'animate-spin' : ''}`} />
          {pda.verifierStatutPaiement}
        </BoutonSecondaire>
      </div>
    );
  }

  if (confirme) {
    return (
      <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-4 flex items-center gap-3 text-xs text-emerald-900 dark:text-emerald-100">
        <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
        <span className="font-semibold">
          {confirmedMessage || pda.paiementConfirmeInstant}
        </span>
      </div>
    );
  }

  return (
    <form onSubmit={gererConfirmation} className="space-y-4">
      <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5">
        <PaymentElement
          onReady={() => setElementPret(true)}
          options={{ layout: 'tabs' }}
        />
      </div>

      {erreur && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 px-3 py-2 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
          <span>{erreur}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-[11px] text-[#64748B] dark:text-slate-400 flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 text-[#047857] shrink-0" />
          Stripe TLS · 3D Secure · Apple Pay · Google Pay
        </span>
        <button
          type="submit"
          disabled={!stripe || !elements || !elementPret || soumissionEnCours}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          {soumissionEnCours
            ? pda.paiementEnCoursValidation
            : t('paiementsEtDons.abonnement.payerMaintenantMontant', {
                amount: montantFormate,
              })}
        </button>
      </div>
    </form>
  );
}

export function CheckoutPasserelleEnLigne({
  paiement,
  amountCents,
  currency,
  transactionReference,
  moyen,
  onlineGateways,
  confirmedSuccessMessage,
  requireServerConfirmation = false,
  verifyServerPayment,
  onPrepareSession,
  onCapturePayPal,
  onPaymentSettled,
  onRefreshStatus,
}: {
  paiement?: PaiementAbonnement;
  amountCents?: number;
  currency?: string;
  transactionReference?: string;
  moyen: MoyenPaiementDefinition;
  onlineGateways?: ConfigurationPasserellesEnLigne;
  confirmedSuccessMessage?: string;
  requireServerConfirmation?: boolean;
  verifyServerPayment?: () => Promise<boolean>;
  onPrepareSession?: (
    method: 'carte_en_ligne' | 'paypal'
  ) => Promise<ResultatSessionPasserelleGenerique>;
  onCapturePayPal?: (payload: {
    orderId: string;
    transactionReference: string;
  }) => Promise<{ ok: boolean; payment?: PaiementAbonnement; error?: string }>;
  onPaymentSettled: (payment?: PaiementAbonnement) => Promise<void> | void;
  onRefreshStatus: () => Promise<void> | void;
}) {
  const {
    preparerSessionPasserelleAction,
    capturerPaiementPayPalAction,
  } = utiliserMagasinApplication();
  const { langue, dict, t } = utiliserTraduction();
  const pda = dict.paiementsEtDons.abonnement;

  const estStripe = moyen.flowType === 'stripe_element';
  const estPayPal = moyen.flowType === 'paypal_checkout';

  const montantCents = amountCents ?? paiement?.amountCents ?? 0;
  const devise = (currency ?? paiement?.currency ?? 'USD').toUpperCase();
  const txRefInitiale = transactionReference ?? paiement?.transactionReference ?? '';
  const activeTxRefRef = useRef<string>(txRefInitiale);

  useEffect(() => {
    activeTxRefRef.current = txRefInitiale;
  }, [txRefInitiale]);

  const supportedCurrencies = useMemo(
    () =>
      (onlineGateways?.supportedCurrencies?.length
        ? onlineGateways.supportedCurrencies
        : ['USD']
      ).map((c) => c.toUpperCase()),
    [onlineGateways?.supportedCurrencies]
  );
  const deviseSupportee = supportedCurrencies.includes(devise);

  const passerelleActivee = estStripe
    ? Boolean(onlineGateways?.stripe?.enabled && onlineGateways?.stripe?.publishableKey)
    : Boolean(onlineGateways?.paypal?.enabled && onlineGateways?.paypal?.clientId);

  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionErreur, setSessionErreur] = useState<string | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [publishableKey, setPublishableKey] = useState<string>(
    onlineGateways?.stripe?.publishableKey || ''
  );
  const [captureEnCours, setCaptureEnCours] = useState(false);
  const [paypalErreur, setPaypalErreur] = useState<string | null>(null);

  useEffect(() => {
    setPublishableKey(onlineGateways?.stripe?.publishableKey || '');
  }, [onlineGateways?.stripe?.publishableKey]);

  const isDarkMode =
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('dark');

  const montantFormate = useMemo(
    () => formaterMontantDeviseSimple(montantCents, devise, langue),
    [montantCents, devise, langue]
  );

  const initialiserSessionStripe = useCallback(async () => {
    if (!estStripe || !deviseSupportee || !passerelleActivee || montantCents <= 0) return;
    setSessionLoading(true);
    setSessionErreur(null);
    setClientSecret(null);
    try {
      const res: ResultatSessionPasserelleGenerique = onPrepareSession
        ? await onPrepareSession('carte_en_ligne')
        : await preparerSessionPasserelleAction({
            transactionReference: txRefInitiale,
            paymentMethod: 'carte_en_ligne',
          });
      if (!res.ok || !res.clientSecret) {
        setSessionErreur(res.error || pda.erreurInitialisation);
        return;
      }
      if (res.transactionReference) {
        activeTxRefRef.current = res.transactionReference;
      }
      setClientSecret(res.clientSecret);
      if (res.publishableKey) {
        setPublishableKey(res.publishableKey);
      }
    } catch (err) {
      setSessionErreur(
        err instanceof Error ? err.message : pda.erreurInitialisation
      );
    } finally {
      setSessionLoading(false);
    }
  }, [
    estStripe,
    deviseSupportee,
    passerelleActivee,
    montantCents,
    onPrepareSession,
    txRefInitiale,
    preparerSessionPasserelleAction,
    pda.erreurInitialisation,
  ]);

  useEffect(() => {
    if (estStripe && deviseSupportee && passerelleActivee && montantCents > 0) {
      void initialiserSessionStripe();
    } else {
      setClientSecret(null);
      setSessionErreur(null);
    }
  }, [estStripe, deviseSupportee, passerelleActivee, montantCents, initialiserSessionStripe]);

  const stripePromise = useMemo(
    () => (publishableKey ? obtenirStripePromise(publishableKey) : null),
    [publishableKey]
  );

  const gererApresConfirmationStripe = useCallback(
    async (providerStatus: string) => {
      if (requireServerConfirmation) {
        for (let tentative = 0; tentative < 3; tentative += 1) {
          if (await verifyServerPayment?.()) {
            await onPaymentSettled();
            return true;
          }
          if (tentative < 2) {
            await new Promise((r) => window.setTimeout(r, 900));
          }
        }
        return false;
      }
      if (providerStatus !== 'succeeded') {
        await onRefreshStatus();
        return false;
      }
      for (let tentative = 0; tentative < 3; tentative += 1) {
        await onRefreshStatus();
        if (tentative < 2) {
          await new Promise((r) => window.setTimeout(r, 900));
        }
      }
      await onPaymentSettled();
      return providerStatus === 'succeeded';
    },
    [
      onPaymentSettled,
      onRefreshStatus,
      requireServerConfirmation,
      verifyServerPayment,
    ]
  );

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-3 min-w-0">
          <LogoMoyenPaiement moyen={moyen} taille="md" />
          <div className="min-w-0 space-y-1">
            <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
              {moyen.name}
            </div>
            {moyen.acceptedBrands && moyen.acceptedBrands.length > 0 && (
              <BadgesReseauxPaiement brands={moyen.acceptedBrands} size="sm" />
            )}
          </div>
        </div>
        <div className="text-right">
          <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
            {moyen.actionLabel}
          </div>
          <div className="font-mono tabular-nums font-bold text-base text-[#1D4ED8] dark:text-blue-400">
            {montantFormate}
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-[#E5E9F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/70 px-3.5 py-2.5 text-[11px] text-[#475569] dark:text-slate-300 flex items-start gap-2">
        <ShieldCheck className="w-4 h-4 text-[#047857] dark:text-emerald-400 shrink-0 mt-0.5" />
        <span>{pda.securitePciNote}</span>
      </div>

      {!deviseSupportee ? (
        <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 px-3.5 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <span>
            {t('paiementsEtDons.abonnement.deviseNonSupportee', {
              currencies: supportedCurrencies.join(', '),
            })}
          </span>
        </div>
      ) : !passerelleActivee ? (
        <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 px-3.5 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <span>{pda.passerelleNonConfiguree}</span>
        </div>
      ) : estStripe ? (
        sessionLoading ? (
          <div className="rounded-lg border border-[#E5E9F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/60 p-6 flex items-center justify-center gap-2.5 text-xs text-[#475569] dark:text-slate-300">
            <RefreshCw className="w-4 h-4 animate-spin text-[#1D4ED8]" />
            <span>{pda.initialisationCheckout}</span>
          </div>
        ) : sessionErreur ? (
          <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 p-4 space-y-3 text-xs text-rose-800 dark:text-rose-200">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <span>{sessionErreur}</span>
            </div>
            <BoutonSecondaire onClick={() => void initialiserSessionStripe()}>
              <RefreshCw className="w-3.5 h-3.5" /> {pda.reessayerSession}
            </BoutonSecondaire>
          </div>
        ) : stripePromise && clientSecret ? (
          <Elements
            key={clientSecret}
            stripe={stripePromise}
            options={{
              clientSecret,
              appearance: { theme: isDarkMode ? 'night' : 'stripe' },
            }}
          >
            <FormulaireStripeElement
              clientSecret={clientSecret}
              montantFormate={montantFormate}
              confirmedMessage={confirmedSuccessMessage}
              requireServerConfirmation={requireServerConfirmation}
              onPaymentConfirmed={gererApresConfirmationStripe}
            />
          </Elements>
        ) : null
      ) : estPayPal && onlineGateways?.paypal?.clientId ? (
        <div className="space-y-3">
          <p className="text-xs text-slate-600 dark:text-slate-300">
            {t('paiementsEtDons.abonnement.paypalInstruction', {
              currency: devise,
            })}
          </p>

          {captureEnCours && (
            <div className="rounded-lg border border-[#1D4ED8]/20 dark:border-blue-800 bg-[#EFF6FF] dark:bg-blue-950/35 px-3.5 py-2.5 text-xs text-[#1D4ED8] dark:text-blue-200 flex items-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-[#1D4ED8]" />
              <span>{pda.paypalValidationServeur}</span>
            </div>
          )}

          {paypalErreur && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 px-3 py-2 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span>{paypalErreur}</span>
            </div>
          )}

          <div className="max-w-md">
            <PayPalScriptProvider
              key={`${onlineGateways.paypal.clientId}-${devise}-${onlineGateways.paypal.env || 'sandbox'}`}
              options={{
                clientId: onlineGateways.paypal.clientId,
                currency: devise,
                intent: 'capture',
              }}
            >
              <PayPalButtons
                disabled={captureEnCours || montantCents <= 0}
                style={{ layout: 'vertical', shape: 'rect', height: 42 }}
                createOrder={async () => {
                  setPaypalErreur(null);
                  try {
                    const res: ResultatSessionPasserelleGenerique = onPrepareSession
                      ? await onPrepareSession('paypal')
                      : await preparerSessionPasserelleAction({
                          transactionReference: txRefInitiale,
                          paymentMethod: 'paypal',
                        });
                    if (!res.ok || !res.providerOrderId) {
                      const msg = res.error || pda.erreurInitialisation;
                      setPaypalErreur(msg);
                      throw new Error(msg);
                    }
                    if (res.transactionReference) {
                      activeTxRefRef.current = res.transactionReference;
                    }
                    return res.providerOrderId;
                  } catch (err) {
                    setPaypalErreur(
                      err instanceof Error ? err.message : pda.statutPaiementInconnu
                    );
                    throw err;
                  }
                }}
                onApprove={async (data) => {
                  setCaptureEnCours(true);
                  setPaypalErreur(null);
                  try {
                    const txRef = activeTxRefRef.current || txRefInitiale;
                    const res = onCapturePayPal
                      ? await onCapturePayPal({
                          orderId: data.orderID,
                          transactionReference: txRef,
                        })
                      : await capturerPaiementPayPalAction({
                          transactionReference: txRef,
                          orderId: data.orderID,
                        });
                    if (!res.ok) {
                      setPaypalErreur(res.error || pda.erreurConfirmation);
                      return;
                    }
                    await onPaymentSettled(res.payment);
                  } catch (err) {
                    setPaypalErreur(
                      err instanceof Error ? err.message : pda.statutPaiementInconnu
                    );
                  } finally {
                    setCaptureEnCours(false);
                  }
                }}
                onError={(err) => {
                  setPaypalErreur(
                    err instanceof Error ? err.message : pda.statutPaiementInconnu
                  );
                }}
              />
            </PayPalScriptProvider>
          </div>
        </div>
      ) : null}
    </div>
  );
}
