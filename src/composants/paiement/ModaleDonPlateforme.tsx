// ============================================================================
// MODALE DE DON / SOUTIEN PLATEFORME — CLAIRLIVRE
// Logos dédiés (/static/images/...), 7 moyens de paiement, coordonnées copiables & reçu
// ============================================================================

import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, Heart, RotateCcw } from 'lucide-react';
import {
  calculerConversionPaiement,
  formaterMontantDeviseSimple,
  localiserMoyenPaiement,
  obtenirMoyensPaiementLocalises,
  telechargerRecuPaiement,
  type CodeMoyenPaiement,
  type DonneesRecuPaiement,
} from '../../services/moyensPaiement';
import { utiliserTraduction } from '../../traductions';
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
  const { langue, dict, t } = utiliserTraduction();
  const pd = dict.paiementsEtDons;
  const dn = pd.don;

  const [montantUsd, setMontantUsd] = useState<string>('10');
  const [selectedMethod, setSelectedMethod] = useState<CodeMoyenPaiement>('moncash');
  const [nomDonateur, setNomDonateur] = useState<string>(defaultDonorName);
  const [referenceTransfert, setReferenceTransfert] = useState<string>('');
  const [messageDon, setMessageDon] = useState<string>('');
  const [referenceDon, setReferenceDon] = useState<string>(() => genererReferenceDon());
  const [afficherRepertoire, setAfficherRepertoire] = useState<boolean>(true);
  const [recuConfirme, setRecuConfirme] = useState<DonneesRecuPaiement | null>(null);

  const moyenActif = useMemo(() => {
    const liste = obtenirMoyensPaiementLocalises(langue);
    return liste.find((m) => m.code === selectedMethod) || liste[0];
  }, [selectedMethod, langue]);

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
    };
    setRecuConfirme(recu);
  };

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
                      statusLabel: recuConfirme.proofReference
                        ? dn.statutDeclare
                        : dn.statutEnAttente,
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
      ) : (
        <form onSubmit={confirmerDon} className="space-y-5 text-xs">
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

          {/* 7 moyens de paiement */}
          <div className="space-y-2">
            <div className="font-bold text-slate-900 dark:text-slate-100">{dn.etape2Moyen}</div>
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

          {/* Récapitulatif avant génération du reçu */}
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
                  {pd.taux} : {moyenActif.rateDisplay} · {moyenActif.accountLabel} :{' '}
                  <span className="font-mono font-semibold">{moyenActif.accountValue}</span> ·{' '}
                  {pd.refCourte} <span className="font-mono">{referenceDon}</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <BoutonSecondaire onClick={fermerEtReinitialiser}>{pd.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit" disabled={baseAmountCents <= 0}>
                <Heart className="w-3.5 h-3.5" /> {dn.confirmerObtenirRecu}
              </BoutonPrincipal>
            </div>
          </div>
        </form>
      )}
    </Modale>
  );
}
