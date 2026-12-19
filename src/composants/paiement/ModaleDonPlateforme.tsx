// ============================================================================
// MODALE DE DON / SOUTIEN PLATEFORME — CLAIRLIVRE
// Carte bancaire / Apple Pay / Google Pay (Stripe), PayPal + 7 moyens manuels
// ============================================================================

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Heart,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  calculerConversionPaiement,
  formaterMontantDeviseSimple,
  localiserMoyenPaiement,
  obtenirMoyensPaiementLocalises,
  telechargerRecuPaiement,
  type CodeMoyenPaiement,
  type DonneesRecuPaiement,
} from '../../services/moyensPaiement';
import { clientApi } from '../../services/clientApi';
import type {
  ConfigurationPasserellesEnLigne,
  DonPlateformeResume,
} from '../../types/comptabilite';
import { utiliserTraduction } from '../../traductions';
import {
  BoutonPrincipal,
  BoutonSecondaire,
  Modale,
} from '../interface/ComposantsCommuns';
import { CheckoutPasserelleEnLigne } from './CheckoutPasserelleEnLigne';
import {
  ApercuRecuPaiementModal,
  BoutonCopier,
  CarteCoordonneesMoyen,
  GrilleMoyensPaiement,
  LogoMoyenPaiement,
  RepertoireCoordonneesComplet,
} from './ElementsPaiement';

const MONTANTS_RAPIDES_USD = [5, 10, 25, 50, 100];

function genererReferenceDonLocale(): string {
  const horodatage = Date.now().toString(36).toUpperCase().slice(-5);
  const alea = Math.random().toString(36).toUpperCase().slice(2, 6);
  return `DON-${horodatage}${alea}`;
}

export function ModaleDonPlateforme({
  open,
  onClose,
  platformName = 'ClairLivre',
  defaultDonorName = '',
  companyName = '',
}: {
  open: boolean;
  onClose: () => void;
  platformName?: string;
  defaultDonorName?: string;
  companyName?: string;
}) {
  const { langue, dict, t } = utiliserTraduction();
  const pd = dict.paiementsEtDons;
  const dn = pd.don;

  const [montantUsd, setMontantUsd] = useState<string>('10');
  const [selectedMethod, setSelectedMethod] = useState<CodeMoyenPaiement>('carte_en_ligne');
  const [nomDonateur, setNomDonateur] = useState<string>(defaultDonorName);
  const [emailDonateur, setEmailDonateur] = useState<string>('');
  const [referenceTransfert, setReferenceTransfert] = useState<string>('');
  const [messageDon, setMessageDon] = useState<string>('');
  const [referenceDonLocale, setReferenceDonLocale] = useState<string>(() =>
    genererReferenceDonLocale()
  );
  const [afficherRepertoire, setAfficherRepertoire] = useState<boolean>(false);
  const [onlineGateways, setOnlineGateways] = useState<ConfigurationPasserellesEnLigne | undefined>(
    undefined
  );
  const [donServeur, setDonServeur] = useState<DonPlateformeResume | null>(null);
  const [creationEnCours, setCreationEnCours] = useState(false);
  const [erreurApi, setErreurApi] = useState<string | null>(null);
  const [recuConfirme, setRecuConfirme] = useState<DonneesRecuPaiement | null>(null);

  useEffect(() => {
    if (!open) return;
    let actif = true;
    void clientApi.chargerPasserellesDons().then((res) => {
      if (!actif) return;
      if (res.ok && res.onlineGateways) {
        setOnlineGateways(res.onlineGateways);
      }
    });
    return () => {
      actif = false;
    };
  }, [open]);

  const listeMoyens = useMemo(
    () => obtenirMoyensPaiementLocalises(langue, { inclureEnLigne: true }),
    [langue]
  );

  const moyenActif = useMemo(() => {
    return listeMoyens.find((m) => m.code === selectedMethod) || listeMoyens[0];
  }, [selectedMethod, listeMoyens]);

  const estEnLigne =
    moyenActif.flowType === 'stripe_element' || moyenActif.flowType === 'paypal_checkout';

  const baseAmountCents = useMemo(() => {
    const num = Number(String(montantUsd).replace(',', '.'));
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.round(num * 100);
  }, [montantUsd]);

  const conversion = useMemo(
    () => calculerConversionPaiement(baseAmountCents, 'USD', moyenActif),
    [baseAmountCents, moyenActif]
  );

  const construireRecuDepuisDon = useCallback(
    (don: DonPlateformeResume, moyenDef: typeof moyenActif): DonneesRecuPaiement => {
      const statutText =
        don.status === 'REUSSI'
          ? 'Confirmé'
          : don.proofReference
            ? dn.statutDeclare
            : dn.statutEnAttente;
      return {
        type: 'don',
        platformName,
        transactionReference: don.transactionReference,
        proofReference: don.proofReference || don.providerTransactionId || undefined,
        statusLabel: statutText,
        dateIso: don.paidAt || don.createdAt || new Date().toISOString(),
        payerName:
          don.donorName ||
          defaultDonorName ||
          t('paiementsEtDons.don.donateurDefaut', { platform: platformName }),
        companyName: don.companyName || companyName || undefined,
        planLabel: t('paiementsEtDons.don.objetDon', { platform: platformName }),
        baseAmountCents: don.amountCents,
        baseCurrency: 'USD',
        moyen: moyenDef,
        convertedAmountCents: don.convertedAmountCents ?? don.amountCents,
        convertedCurrency: (don.convertedCurrency as 'USD' | 'HTG') || 'USD',
        rateDisplay: moyenDef.rateDisplay,
        note: don.message || undefined,
      };
    },
    [companyName, defaultDonorName, dn.statutDeclare, dn.statutEnAttente, platformName, t]
  );

  const fermerEtReinitialiser = () => {
    setRecuConfirme(null);
    setDonServeur(null);
    setErreurApi(null);
    onClose();
  };

  const nouveauDon = () => {
    setRecuConfirme(null);
    setDonServeur(null);
    setErreurApi(null);
    setReferenceTransfert('');
    setMessageDon('');
    setReferenceDonLocale(genererReferenceDonLocale());
  };

  const confirmerDon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (baseAmountCents <= 0 || creationEnCours) return;
    setErreurApi(null);
    setCreationEnCours(true);
    try {
      const res = await clientApi.creerDonPlateforme({
        amountCents: baseAmountCents,
        currency: 'USD',
        paymentMethod: selectedMethod,
        donorName: nomDonateur.trim() || defaultDonorName,
        donorEmail: emailDonateur.trim(),
        companyName: companyName || undefined,
        message: messageDon.trim(),
        proofReference: estEnLigne ? '' : referenceTransfert.trim(),
      });

      if (res.onlineGateways) {
        setOnlineGateways(res.onlineGateways);
      }

      if (res.ok && res.donation) {
        if (estEnLigne) {
          setDonServeur(res.donation);
          return;
        }
        setRecuConfirme(construireRecuDepuisDon(res.donation, moyenActif));
        return;
      }

      if (estEnLigne) {
        setErreurApi(res.error || "Impossible d'initialiser ce don en ligne.");
        return;
      }

      // Fallback local gracieux pour les moyens manuels si le serveur n'est pas joignable
      setRecuConfirme({
        type: 'don',
        platformName,
        transactionReference: referenceDonLocale,
        proofReference: referenceTransfert.trim() || undefined,
        statusLabel: referenceTransfert.trim() ? dn.statutDeclare : dn.statutEnAttente,
        dateIso: new Date().toISOString(),
        payerName:
          nomDonateur.trim() ||
          defaultDonorName ||
          t('paiementsEtDons.don.donateurDefaut', { platform: platformName }),
        companyName: companyName || undefined,
        planLabel: t('paiementsEtDons.don.objetDon', { platform: platformName }),
        baseAmountCents,
        baseCurrency: 'USD',
        moyen: moyenActif,
        convertedAmountCents: conversion.convertedAmountCents,
        convertedCurrency: conversion.convertedCurrency,
        rateDisplay: moyenActif.rateDisplay,
        note: messageDon.trim() || undefined,
      });
    } finally {
      setCreationEnCours(false);
    }
  };

  const rafraichirDonServeur = useCallback(async () => {
    if (!donServeur) return;
    const res = await clientApi.consulterStatutDon(donServeur.transactionReference);
    if (res.ok && res.donation) {
      setDonServeur(res.donation);
      if (res.donation.status === 'REUSSI') {
        setRecuConfirme(construireRecuDepuisDon(res.donation, moyenActif));
      }
    }
  }, [construireRecuDepuisDon, donServeur, moyenActif]);

  const recuMoyenLoc = recuConfirme ? localiserMoyenPaiement(recuConfirme.moyen, langue) : null;

  return (
    <Modale
      open={open}
      onClose={fermerEtReinitialiser}
      title={t('paiementsEtDons.don.titre', { platform: platformName })}
      subtitle={dn.sousTitre}
      maxWidthClass="max-w-3xl"
    >
      {recuConfirme && recuMoyenLoc ? (
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-4 flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-sm font-bold text-emerald-900 dark:text-emerald-100">
                {t('paiementsEtDons.don.merciTitre', { platform: platformName })}
              </div>
              <p className="text-emerald-800 dark:text-emerald-200">
                {dn.merciDescAvant}{' '}
                <strong>{recuConfirme.transactionReference}</strong> {dn.merciDescApres}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <LogoMoyenPaiement moyen={recuMoyenLoc} taille="lg" />
                <div>
                  <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
                    {recuMoyenLoc.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {recuMoyenLoc.actionLabel} · {recuMoyenLoc.rateDisplay}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-base font-bold text-emerald-700 dark:text-emerald-400">
                  {formaterMontantDeviseSimple(
                    recuConfirme.convertedAmountCents,
                    recuConfirme.convertedCurrency,
                    langue
                  )}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {dn.equiv}{' '}
                  {formaterMontantDeviseSimple(recuConfirme.baseAmountCents, 'USD', langue)}
                </div>
              </div>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <dt className="text-[11px] text-slate-500 dark:text-slate-400">{dn.reference}</dt>
                <dd className="font-mono font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2 mt-0.5">
                  <span>{recuConfirme.transactionReference}</span>
                  <BoutonCopier valeur={recuConfirme.transactionReference} compact />
                </dd>
              </div>
              {recuConfirme.proofReference && (
                <div>
                  <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                    {dn.referenceTransfert}
                  </dt>
                  <dd className="font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {recuConfirme.proofReference}
                  </dd>
                </div>
              )}
              {recuMoyenLoc.coordonnees.map((c) => (
                <div key={c.id}>
                  <dt className="text-[11px] text-slate-500 dark:text-slate-400">{c.label}</dt>
                  <dd
                    className={`font-semibold text-slate-900 dark:text-slate-100 mt-0.5 ${
                      c.mono ? 'font-mono' : ''
                    }`}
                  >
                    {c.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <BoutonSecondaire onClick={nouveauDon}>
              <RotateCcw className="w-3.5 h-3.5" /> {dn.faireAutreDon}
            </BoutonSecondaire>
            <div className="flex flex-wrap items-center gap-2">
              <BoutonSecondaire onClick={fermerEtReinitialiser}>{pd.fermer}</BoutonSecondaire>
              <BoutonPrincipal
                onClick={() =>
                  telechargerRecuPaiement(
                    {
                      ...recuConfirme,
                      planLabel: t('paiementsEtDons.don.objetDon', { platform: platformName }),
                      moyen: recuMoyenLoc,
                      rateDisplay: recuMoyenLoc.rateDisplay,
                    },
                    langue
                  )
                }
              >
                <Download className="w-3.5 h-3.5" /> {pd.telechargerRecuPdf}
              </BoutonPrincipal>
            </div>
          </div>
        </div>
      ) : donServeur && estEnLigne ? (
        <div className="space-y-4 text-xs">
          <div className="flex items-center justify-between gap-3">
            <BoutonSecondaire type="button" onClick={() => setDonServeur(null)}>
              <ArrowLeft className="w-3.5 h-3.5" /> Modifier le montant ou le moyen
            </BoutonSecondaire>
            <span className="font-mono text-slate-500 dark:text-slate-400">
              Réf. {donServeur.transactionReference} ·{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {formaterMontantDeviseSimple(donServeur.amountCents, donServeur.currency, langue)}
              </strong>
            </span>
          </div>

          <CheckoutPasserelleEnLigne
            amountCents={donServeur.amountCents}
            currency={donServeur.currency}
            transactionReference={donServeur.transactionReference}
            moyen={moyenActif}
            onlineGateways={onlineGateways}
            confirmedSuccessMessage="Paiement confirmé ! Actualisation de votre reçu de don..."
            onPrepareSession={(method) =>
              clientApi.preparerSessionPasserelleDon(donServeur.transactionReference, {
                paymentMethod: method,
                customerEmail: emailDonateur.trim() || undefined,
              })
            }
            onCapturePayPal={async ({ orderId }) => {
              const cap = await clientApi.capturerPayPalDon(donServeur.transactionReference, {
                orderId,
              });
              if (!cap.ok) return { ok: false, error: cap.error };
              if (cap.donation) {
                setDonServeur(cap.donation);
                if (cap.donation.status === 'REUSSI') {
                  setRecuConfirme(construireRecuDepuisDon(cap.donation, moyenActif));
                }
              }
              return { ok: true };
            }}
            onPaymentSettled={async () => {
              await rafraichirDonServeur();
            }}
            onRefreshStatus={rafraichirDonServeur}
          />
        </div>
      ) : (
        <form onSubmit={(e) => void confirmerDon(e)} className="space-y-5 text-xs">
          {erreurApi && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 px-3 py-2 text-xs text-rose-800 dark:text-rose-200">
              {erreurApi}
            </div>
          )}

          {/* Montant du don */}
          <div className="space-y-2">
            <label
              htmlFor="don-montant-usd"
              className="block font-bold text-slate-900 dark:text-slate-100"
            >
              {dn.etape1Montant}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {MONTANTS_RAPIDES_USD.map((preset) => {
                const actif = Number(montantUsd) === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setMontantUsd(String(preset))}
                    className={`px-3 py-1.5 rounded-lg border font-mono font-bold transition-colors cursor-pointer ${
                      actif
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-500'
                    }`}
                  >
                    {langue === 'en' ? `$${preset}` : `${preset} $`}
                  </button>
                );
              })}
              <div className="flex items-center gap-1.5 ml-auto">
                <input
                  id="don-montant-usd"
                  type="number"
                  min="1"
                  step="0.01"
                  required
                  value={montantUsd}
                  onChange={(e) => setMontantUsd(e.target.value)}
                  className="w-28 px-3 py-1.5 font-mono font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-right"
                />
                <span className="font-mono font-semibold text-slate-500">USD</span>
              </div>
            </div>
          </div>

          {/* 9 moyens de paiement (Stripe, PayPal + 7 locaux) */}
          <div className="space-y-2">
            <div className="font-bold text-slate-900 dark:text-slate-100">{dn.etape2Moyen}</div>
            <GrilleMoyensPaiement
              selectedCode={selectedMethod}
              onSelect={setSelectedMethod}
              baseAmountCents={baseAmountCents}
              baseCurrency="USD"
              inclureEnLigne
              compact
            />
          </div>

          {/* Coordonnées du moyen sélectionné */}
          {!estEnLigne && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900 dark:text-slate-100">
                  {t('paiementsEtDons.don.etape3Coordonnees', { method: moyenActif.name })}
                </span>
                <button
                  type="button"
                  onClick={() => setAfficherRepertoire((v) => !v)}
                  className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  {afficherRepertoire ? pd.masquerRepertoire : pd.voirToutesCoordonnees}
                </button>
              </div>
              <CarteCoordonneesMoyen
                moyen={moyenActif}
                referenceMemo={referenceDonLocale}
                convertedAmountCents={conversion.convertedAmountCents}
                convertedCurrency={conversion.convertedCurrency}
              />
              {afficherRepertoire && (
                <RepertoireCoordonneesComplet
                  selectedCode={selectedMethod}
                  onSelectMethod={setSelectedMethod}
                />
              )}
            </div>
          )}

          {/* Informations donateur */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="don-nom" className="block font-semibold mb-1">
                {dn.votreNomOpt}
              </label>
              <input
                id="don-nom"
                type="text"
                maxLength={120}
                value={nomDonateur}
                onChange={(e) => setNomDonateur(e.target.value)}
                placeholder={dn.votreNomPlaceholder}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            {estEnLigne ? (
              <div>
                <label htmlFor="don-email" className="block font-semibold mb-1">
                  Courriel pour votre reçu (optionnel)
                </label>
                <input
                  id="don-email"
                  type="email"
                  maxLength={180}
                  value={emailDonateur}
                  onChange={(e) => setEmailDonateur(e.target.value)}
                  placeholder="vous@exemple.com"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            ) : (
              <div>
                <label htmlFor="don-ref" className="block font-semibold mb-1">
                  {dn.refTransfertOpt}
                </label>
                <input
                  id="don-ref"
                  type="text"
                  maxLength={120}
                  value={referenceTransfert}
                  onChange={(e) => setReferenceTransfert(e.target.value)}
                  placeholder={dn.refTransfertPlaceholder}
                  className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            )}
          </div>

          <div>
            <label htmlFor="don-msg" className="block font-semibold mb-1">
              {dn.messageOpt}
            </label>
            <input
              id="don-msg"
              type="text"
              maxLength={300}
              value={messageDon}
              onChange={(e) => setMessageDon(e.target.value)}
              placeholder={dn.messagePlaceholder}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          {/* Récapitulatif */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <LogoMoyenPaiement moyen={moyenActif} taille="sm" />
              <div className="min-w-0">
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  {dn.recapitulatif} : {moyenActif.name} ·{' '}
                  <span className="font-mono text-emerald-700 dark:text-emerald-400">
                    {formaterMontantDeviseSimple(
                      conversion.convertedAmountCents,
                      conversion.convertedCurrency,
                      langue
                    )}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {estEnLigne ? (
                    <span>Paiement sécurisé instantané via {moyenActif.accountLabel}</span>
                  ) : (
                    <>
                      {pd.taux} : {moyenActif.rateDisplay} · {moyenActif.accountLabel} :{' '}
                      <span className="font-mono font-semibold">{moyenActif.accountValue}</span>
                    </>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <BoutonSecondaire type="button" onClick={fermerEtReinitialiser}>
                {pd.annuler}
              </BoutonSecondaire>
              <BoutonPrincipal type="submit" disabled={baseAmountCents <= 0 || creationEnCours}>
                {creationEnCours ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Heart className="w-3.5 h-3.5" />
                )}
                {estEnLigne ? 'Continuer vers le paiement' : dn.confirmerObtenirRecu}
              </BoutonPrincipal>
            </div>
          </div>
        </form>
      )}
    </Modale>
  );
}
