// ============================================================================
// COMPOSANTS RÉUTILISABLES DE PAIEMENT (LOGOS, COPIE, GRILLE, REÇU) — CLAIRLIVRE
// ============================================================================

import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Info,
  Printer,
} from 'lucide-react';
import {
  MOYENS_PAIEMENT_OFFICIELS,
  REPERTOIRE_COORDONNEES_RAPIDES,
  calculerConversionPaiement,
  copierTextePressePapiers,
  formaterMontantDeviseSimple,
  telechargerRecuPaiement,
  trouverMoyenPaiement,
  type CodeMoyenPaiement,
  type DonneesRecuPaiement,
  type MoyenPaiementDefinition,
} from '../../services/moyensPaiement';
import {
  BoutonPrincipal,
  BoutonSecondaire,
  Modale,
} from '../interface/ComposantsCommuns';

export function LogoMoyenPaiement({
  moyen,
  taille = 'md',
  className = '',
}: {
  moyen: MoyenPaiementDefinition;
  taille?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const [echecImage, setEchecImage] = useState(false);

  useEffect(() => {
    setEchecImage(false);
  }, [moyen.logoUrl]);

  const dimensions =
    taille === 'xs'
      ? 'w-6 h-6 text-[9px] rounded-md'
      : taille === 'sm'
        ? 'w-8 h-8 text-[10px] rounded-lg'
        : taille === 'lg'
          ? 'w-12 h-12 text-xs rounded-xl'
          : 'w-10 h-10 text-[11px] rounded-lg';

  if (!echecImage) {
    return (
      <div
        className={`${dimensions} shrink-0 overflow-hidden bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 flex items-center justify-center p-1 ${className}`}
        title={moyen.name}
      >
        <img
          src={moyen.logoUrl}
          alt={`Logo ${moyen.name}`}
          loading="lazy"
          onError={() => setEchecImage(true)}
          className="w-full h-full object-contain"
        />
      </div>
    );
  }

  return (
    <div
      className={`${dimensions} shrink-0 ${moyen.brandBg} ${moyen.brandText} font-mono font-extrabold tracking-tight flex items-center justify-center select-none shadow-xs ${className}`}
      title={`${moyen.name} (${moyen.logoFilename})`}
      aria-label={`Logo ${moyen.name}`}
    >
      {moyen.shortTag}
    </div>
  );
}

export function BoutonCopier({
  valeur,
  label = 'Copier',
  compact = false,
}: {
  valeur: string;
  label?: string;
  compact?: boolean;
}) {
  const [copie, setCopie] = useState(false);

  const gererCopie = async () => {
    const ok = await copierTextePressePapiers(valeur);
    if (ok) {
      setCopie(true);
      window.setTimeout(() => setCopie(false), 2000);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void gererCopie()}
      aria-label={`${label} : ${valeur}`}
      className={`inline-flex items-center gap-1 rounded-md border font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1 text-[11px]'
      } ${
        copie
          ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300'
          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
      }`}
    >
      {copie ? (
        <>
          <Check className="w-3 h-3" />
          <span>Copié !</span>
        </>
      ) : (
        <>
          <Copy className="w-3 h-3" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}

export function GrilleMoyensPaiement({
  selectedCode,
  onSelect,
  baseAmountCents,
  baseCurrency,
  compact = false,
}: {
  selectedCode: CodeMoyenPaiement;
  onSelect: (code: CodeMoyenPaiement) => void;
  baseAmountCents: number;
  baseCurrency: string;
  compact?: boolean;
}) {
  return (
    <div
      className={`grid grid-cols-1 ${
        compact ? 'sm:grid-cols-2' : 'sm:grid-cols-2 xl:grid-cols-3'
      } gap-2.5`}
    >
      {MOYENS_PAIEMENT_OFFICIELS.map((moyen) => {
        const actif = moyen.code === selectedCode;
        const conv = calculerConversionPaiement(baseAmountCents, baseCurrency, moyen);
        return (
          <button
            key={moyen.code}
            type="button"
            onClick={() => onSelect(moyen.code)}
            aria-pressed={actif}
            className={`text-left p-3 rounded-xl border transition-all flex items-start gap-3 cursor-pointer ${
              actif
                ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/35 ring-1 ring-emerald-600/40 shadow-xs'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-600'
            }`}
          >
            <LogoMoyenPaiement moyen={moyen} taille={compact ? 'sm' : 'md'} />
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-slate-100 truncate">
                  {moyen.name}
                </span>
                {actif && (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                )}
              </div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                {moyen.actionLabel}
              </div>
              <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  {moyen.rateDisplay}
                </span>
                <span className="text-xs font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                  {formaterMontantDeviseSimple(conv.convertedAmountCents, conv.convertedCurrency)}
                </span>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}

export function CarteCoordonneesMoyen({
  moyen,
  referenceMemo,
  convertedAmountCents,
  convertedCurrency,
}: {
  moyen: MoyenPaiementDefinition;
  referenceMemo?: string;
  convertedAmountCents: number;
  convertedCurrency: string;
}) {
  const resumeComplet = [
    `${moyen.name} (${moyen.rateDisplay})`,
    ...moyen.coordonnees.map((c) => `${c.label} : ${c.value}`),
    `Montant à envoyer : ${formaterMontantDeviseSimple(convertedAmountCents, convertedCurrency)}`,
    ...(referenceMemo ? [`Référence / Mémo : ${referenceMemo}`] : []),
  ].join('\n');

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <LogoMoyenPaiement moyen={moyen} taille="md" />
          <div className="min-w-0">
            <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
              {moyen.name}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {moyen.actionLabel} · <span className="font-mono">{moyen.rateDisplay}</span>
            </div>
          </div>
        </div>
        <BoutonCopier valeur={resumeComplet} label="Tout copier" />
      </div>

      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-900/70 rounded-lg px-3 py-2 border border-slate-100 dark:border-slate-800">
        {moyen.instructions}
      </p>

      <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
        {moyen.coordonnees.map((champ) => (
          <div
            key={champ.id}
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white dark:bg-slate-950 text-xs"
          >
            <span className="text-slate-500 dark:text-slate-400">{champ.label}</span>
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`font-semibold text-slate-900 dark:text-slate-100 break-all ${
                  champ.mono ? 'font-mono tabular-nums' : ''
                }`}
              >
                {champ.value}
              </span>
              {champ.copyable && <BoutonCopier valeur={champ.value} compact />}
            </div>
          </div>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-emerald-50/60 dark:bg-emerald-950/30 text-xs">
          <span className="font-semibold text-emerald-900 dark:text-emerald-200">
            Montant exact à transférer ({convertedCurrency})
          </span>
          <div className="flex items-center gap-2">
            <span className="font-mono tabular-nums font-bold text-sm text-emerald-700 dark:text-emerald-300">
              {formaterMontantDeviseSimple(convertedAmountCents, convertedCurrency)}
            </span>
            <BoutonCopier
              valeur={(convertedAmountCents / 100).toFixed(2)}
              compact
            />
          </div>
        </div>
        {referenceMemo && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-slate-900/60 text-xs">
            <span className="text-slate-500 dark:text-slate-400">Référence à indiquer en mémo</span>
            <div className="flex items-center gap-2">
              <code className="font-mono font-bold text-slate-900 dark:text-slate-100">
                {referenceMemo}
              </code>
              <BoutonCopier valeur={referenceMemo} compact />
            </div>
          </div>
        )}
      </div>

      {moyen.accountNote && (
        <div className="flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 rounded-lg px-3 py-2">
          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{moyen.accountNote}</span>
        </div>
      )}
    </div>
  );
}

export function RepertoireCoordonneesComplet({
  onSelectMethod,
  selectedCode,
}: {
  onSelectMethod?: (code: CodeMoyenPaiement) => void;
  selectedCode?: CodeMoyenPaiement;
}) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-2.5">
      <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
        Toutes les coordonnées de paiement officielles (copie rapide)
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {REPERTOIRE_COORDONNEES_RAPIDES.map((item) => {
          const moyen = trouverMoyenPaiement(item.methodCode)!;
          const natcash = trouverMoyenPaiement('natcash_agent')!;
          const actif =
            selectedCode === item.methodCode ||
            (item.id === 'mobile_money' && selectedCode === 'natcash_agent');
          return (
            <div
              key={item.id}
              onClick={() => onSelectMethod?.(item.methodCode)}
              className={`rounded-lg border p-2.5 bg-white dark:bg-slate-950 flex items-start justify-between gap-2 transition-colors ${
                onSelectMethod ? 'cursor-pointer' : ''
              } ${
                actif
                  ? 'border-emerald-500/80 dark:border-emerald-600'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="flex items-center -space-x-1.5 shrink-0">
                  <LogoMoyenPaiement moyen={moyen} taille="xs" />
                  {item.id === 'mobile_money' && (
                    <LogoMoyenPaiement moyen={natcash} taille="xs" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-slate-900 dark:text-slate-100">
                    {item.titre}
                  </div>
                  <div className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400 break-all">
                    {item.principal}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {item.details}
                  </div>
                </div>
              </div>
              <div onClick={(e) => e.stopPropagation()} className="shrink-0">
                <BoutonCopier valeur={item.principal} compact />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ApercuRecuPaiementModal({
  donnees,
  onClose,
}: {
  donnees: DonneesRecuPaiement | null;
  onClose: () => void;
}) {
  if (!donnees) return null;

  const dateFormatee = (() => {
    try {
      return new Intl.DateTimeFormat('fr-FR', {
        dateStyle: 'long',
        timeStyle: 'short',
      }).format(new Date(donnees.dateIso));
    } catch {
      return donnees.dateIso;
    }
  })();

  return (
    <Modale
      open={Boolean(donnees)}
      onClose={onClose}
      title={donnees.type === 'don' ? 'Reçu de don' : "Reçu de paiement d'abonnement"}
      subtitle={donnees.transactionReference}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4 text-xs">
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <LogoMoyenPaiement moyen={donnees.moyen} taille="lg" />
            <div className="min-w-0">
              <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
                {donnees.moyen.name}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {donnees.moyen.actionLabel} · Taux :{' '}
                <strong className="font-mono text-slate-700 dark:text-slate-200">
                  {donnees.rateDisplay}
                </strong>
              </div>
            </div>
          </div>
          <span className="inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800">
            {donnees.statusLabel}
          </span>
        </div>

        <dl className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-4">
          <div className="py-2.5 flex justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400">Référence ClairLivre</dt>
            <dd className="font-mono font-bold text-slate-900 dark:text-slate-100">
              {donnees.transactionReference}
            </dd>
          </div>
          {donnees.proofReference && (
            <div className="py-2.5 flex justify-between gap-3">
              <dt className="text-slate-500 dark:text-slate-400">Référence transfert / preuve</dt>
              <dd className="font-mono font-bold text-slate-900 dark:text-slate-100">
                {donnees.proofReference}
              </dd>
            </div>
          )}
          <div className="py-2.5 flex justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400">Date</dt>
            <dd className="text-slate-900 dark:text-slate-100">{dateFormatee}</dd>
          </div>
          <div className="py-2.5 flex justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400">Payeur</dt>
            <dd className="font-semibold text-slate-900 dark:text-slate-100">{donnees.payerName}</dd>
          </div>
          {donnees.companyName && (
            <div className="py-2.5 flex justify-between gap-3">
              <dt className="text-slate-500 dark:text-slate-400">Entreprise</dt>
              <dd className="font-semibold text-slate-900 dark:text-slate-100">
                {donnees.companyName}
              </dd>
            </div>
          )}
          <div className="py-2.5 flex justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400">Objet</dt>
            <dd className="font-semibold text-slate-900 dark:text-slate-100">{donnees.planLabel}</dd>
          </div>
        </dl>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-2">
            Coordonnées bénéficiaire utilisées
          </div>
          {donnees.moyen.coordonnees.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">{c.label}</span>
              <span
                className={`font-semibold text-slate-900 dark:text-slate-100 ${
                  c.mono ? 'font-mono' : ''
                }`}
              >
                {c.value}
              </span>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 p-4 space-y-1.5">
          <div className="flex justify-between gap-2 text-slate-600 dark:text-slate-300">
            <span>Montant de référence ({donnees.baseCurrency})</span>
            <span className="font-mono font-semibold">
              {formaterMontantDeviseSimple(donnees.baseAmountCents, donnees.baseCurrency)}
            </span>
          </div>
          <div className="flex justify-between gap-2 text-slate-600 dark:text-slate-300">
            <span>Taux appliqué</span>
            <span className="font-mono">{donnees.rateDisplay}</span>
          </div>
          <div className="flex justify-between gap-2 pt-2 border-t border-emerald-200 dark:border-emerald-800 text-sm font-bold text-slate-900 dark:text-slate-100">
            <span>Montant payé / à transférer</span>
            <span className="font-mono text-emerald-700 dark:text-emerald-300">
              {formaterMontantDeviseSimple(donnees.convertedAmountCents, donnees.convertedCurrency)}
            </span>
          </div>
        </div>

        {donnees.note && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300">
            <strong>Note :</strong> {donnees.note}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <BoutonSecondaire onClick={() => window.print()}>
            <Printer className="w-3.5 h-3.5" /> Imprimer
          </BoutonSecondaire>
          <BoutonPrincipal onClick={() => telechargerRecuPaiement(donnees)}>
            <Download className="w-3.5 h-3.5" /> Télécharger le reçu
          </BoutonPrincipal>
        </div>
      </div>
    </Modale>
  );
}
