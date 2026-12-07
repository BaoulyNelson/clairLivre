// ============================================================================
// MODALE DE DON / SOUTIEN PLATEFORME — CLAIRLIVRE
// Logos dédiés (/static/images/...), 7 moyens de paiement, coordonnées copiables & reçu
// ============================================================================

import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, Heart, RotateCcw } from 'lucide-react';
import {
  MOYENS_PAIEMENT_OFFICIELS,
  calculerConversionPaiement,
  formaterMontantDeviseSimple,
  telechargerRecuPaiement,
  type CodeMoyenPaiement,
  type DonneesRecuPaiement,
} from '../../services/moyensPaiement';
import {
  BoutonPrincipal,
  BoutonSecondaire,
  Modale,
} from '../interface/ComposantsCommuns';
import {
  BoutonCopier,
  CarteCoordonneesMoyen,
  GrilleMoyensPaiement,
  LogoMoyenPaiement,
  RepertoireCoordonneesComplet,
} from './ElementsPaiement';

const MONTANTS_RAPIDES_USD = [5, 10, 25, 50, 100];

function genererReferenceDon(): string {
  const horodatage = Date.now().toString(36).toUpperCase().slice(-5);
  const alea = Math.random().toString(36).toUpperCase().slice(2, 6);
  return `PAY-DON-${horodatage}${alea}`;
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
  const [montantUsd, setMontantUsd] = useState<string>('10');
  const [selectedMethod, setSelectedMethod] = useState<CodeMoyenPaiement>('moncash');
  const [nomDonateur, setNomDonateur] = useState<string>(defaultDonorName);
  const [referenceTransfert, setReferenceTransfert] = useState<string>('');
  const [messageDon, setMessageDon] = useState<string>('');
  const [referenceDon, setReferenceDon] = useState<string>(() => genererReferenceDon());
  const [afficherRepertoire, setAfficherRepertoire] = useState<boolean>(true);
  const [recuConfirme, setRecuConfirme] = useState<DonneesRecuPaiement | null>(null);

  const moyenActif = useMemo(
    () =>
      MOYENS_PAIEMENT_OFFICIELS.find((m) => m.code === selectedMethod) ||
      MOYENS_PAIEMENT_OFFICIELS[0],
    [selectedMethod]
  );

  const baseAmountCents = useMemo(() => {
    const num = Number(String(montantUsd).replace(',', '.'));
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.round(num * 100);
  }, [montantUsd]);

  const conversion = useMemo(
    () => calculerConversionPaiement(baseAmountCents, 'USD', moyenActif),
    [baseAmountCents, moyenActif]
  );

  const fermerEtReinitialiser = () => {
    setRecuConfirme(null);
    onClose();
  };

  const nouveauDon = () => {
    setRecuConfirme(null);
    setReferenceTransfert('');
    setMessageDon('');
    setReferenceDon(genererReferenceDon());
  };

  const confirmerDon = (e: React.FormEvent) => {
    e.preventDefault();
    if (baseAmountCents <= 0) return;
    const recu: DonneesRecuPaiement = {
      type: 'don',
      platformName,
      transactionReference: referenceDon,
      proofReference: referenceTransfert.trim() || undefined,
      statusLabel: referenceTransfert.trim()
        ? 'Transfert déclaré · Merci !'
        : 'En attente de transfert',
      dateIso: new Date().toISOString(),
      payerName: nomDonateur.trim() || defaultDonorName || 'Donateur ClairLivre',
      companyName: companyName || undefined,
      planLabel: `Contribution volontaire / Don — ${platformName}`,
      baseAmountCents,
      baseCurrency: 'USD',
      moyen: moyenActif,
      convertedAmountCents: conversion.convertedAmountCents,
      convertedCurrency: conversion.convertedCurrency,
      rateDisplay: conversion.rateLabel,
      note: messageDon.trim() || undefined,
    };
    setRecuConfirme(recu);
  };

  return (
    <Modale
      open={open}
      onClose={fermerEtReinitialiser}
      title={`Soutenir ${platformName}`}
      subtitle="Choisissez un moyen de paiement pour copier les coordonnées exactes et générer votre reçu."
      maxWidthClass="max-w-3xl"
    >
      {recuConfirme ? (
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-4 flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-sm font-bold text-emerald-900 dark:text-emerald-100">
                Merci pour votre soutien à {platformName} !
              </div>
              <p className="text-emerald-800 dark:text-emerald-200">
                Votre récapitulatif de don <strong>{recuConfirme.transactionReference}</strong> est prêt.
                Téléchargez le reçu PDF ci-dessous pour conserver une trace complète.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <LogoMoyenPaiement moyen={recuConfirme.moyen} taille="lg" />
                <div>
                  <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
                    {recuConfirme.moyen.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {recuConfirme.moyen.actionLabel} · {recuConfirme.rateDisplay}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-base font-bold text-emerald-700 dark:text-emerald-400">
                  {formaterMontantDeviseSimple(
                    recuConfirme.convertedAmountCents,
                    recuConfirme.convertedCurrency
                  )}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  Équiv. {formaterMontantDeviseSimple(recuConfirme.baseAmountCents, 'USD')}
                </div>
              </div>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <dt className="text-[11px] text-slate-500 dark:text-slate-400">Référence</dt>
                <dd className="font-mono font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2 mt-0.5">
                  <span>{recuConfirme.transactionReference}</span>
                  <BoutonCopier valeur={recuConfirme.transactionReference} compact />
                </dd>
              </div>
              {recuConfirme.proofReference && (
                <div>
                  <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                    Référence de transfert
                  </dt>
                  <dd className="font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {recuConfirme.proofReference}
                  </dd>
                </div>
              )}
              {recuConfirme.moyen.coordonnees.map((c) => (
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
              <RotateCcw className="w-3.5 h-3.5" /> Faire un autre don
            </BoutonSecondaire>
            <div className="flex flex-wrap items-center gap-2">
              <BoutonSecondaire onClick={fermerEtReinitialiser}>Fermer</BoutonSecondaire>
              <BoutonPrincipal onClick={() => telechargerRecuPaiement(recuConfirme)}>
                <Download className="w-3.5 h-3.5" /> Télécharger le reçu PDF
              </BoutonPrincipal>
            </div>
          </div>
        </div>
      ) : (
        <form onSubmit={confirmerDon} className="space-y-5 text-xs">
          {/* Montant du don */}
          <div className="space-y-2">
            <label htmlFor="don-montant-usd" className="block font-bold text-slate-900 dark:text-slate-100">
              1. Montant de votre contribution (USD)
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
                    {preset} $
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

          {/* 7 moyens de paiement */}
          <div className="space-y-2">
            <div className="font-bold text-slate-900 dark:text-slate-100">
              2. Choisissez votre moyen de paiement (conversion automatique)
            </div>
            <GrilleMoyensPaiement
              selectedCode={selectedMethod}
              onSelect={setSelectedMethod}
              baseAmountCents={baseAmountCents}
              baseCurrency="USD"
              compact
            />
          </div>

          {/* Coordonnées du moyen sélectionné */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-slate-900 dark:text-slate-100">
                3. Coordonnées de transfert ({moyenActif.name})
              </span>
              <button
                type="button"
                onClick={() => setAfficherRepertoire((v) => !v)}
                className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                {afficherRepertoire
                  ? 'Masquer le répertoire complet'
                  : 'Voir toutes les coordonnées'}
              </button>
            </div>
            <CarteCoordonneesMoyen
              moyen={moyenActif}
              referenceMemo={referenceDon}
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

          {/* Référence & récapitulatif */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="don-nom" className="block font-semibold mb-1">
                Votre nom (optionnel)
              </label>
              <input
                id="don-nom"
                type="text"
                maxLength={120}
                value={nomDonateur}
                onChange={(e) => setNomDonateur(e.target.value)}
                placeholder="Ex. Jean-Marc Pierre"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="don-ref" className="block font-semibold mb-1">
                Référence de transfert / bordereau (optionnel)
              </label>
              <input
                id="don-ref"
                type="text"
                maxLength={120}
                value={referenceTransfert}
                onChange={(e) => setReferenceTransfert(e.target.value)}
                placeholder="Ex. MC-845920 / Zelle ID"
                className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div>
            <label htmlFor="don-msg" className="block font-semibold mb-1">
              Message d'encouragement (optionnel)
            </label>
            <input
              id="don-msg"
              type="text"
              maxLength={300}
              value={messageDon}
              onChange={(e) => setMessageDon(e.target.value)}
              placeholder="Merci pour le développement de ClairLivre..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          {/* Récapitulatif avant génération du reçu */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <LogoMoyenPaiement moyen={moyenActif} taille="sm" />
              <div className="min-w-0">
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  Récapitulatif : {moyenActif.name} ·{' '}
                  <span className="font-mono text-emerald-700 dark:text-emerald-400">
                    {formaterMontantDeviseSimple(
                      conversion.convertedAmountCents,
                      conversion.convertedCurrency
                    )}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Taux : {conversion.rateLabel} · {moyenActif.accountLabel} :{' '}
                  <span className="font-mono font-semibold">{moyenActif.accountValue}</span> · Réf.{' '}
                  <span className="font-mono">{referenceDon}</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <BoutonSecondaire onClick={fermerEtReinitialiser}>Annuler</BoutonSecondaire>
              <BoutonPrincipal type="submit" disabled={baseAmountCents <= 0}>
                <Heart className="w-3.5 h-3.5" /> Confirmer & obtenir le reçu
              </BoutonPrincipal>
            </div>
          </div>
        </form>
      )}
    </Modale>
  );
}
