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
  calculerConversionPaiement,
  copierTextePressePapiers,
  formaterMontantDeviseSimple,
  localiserMoyenPaiement,
  obtenirLocaleIntlPaiement,
  obtenirMoyensPaiementLocalises,
  obtenirRepertoireCoordonneesLocalise,
  telechargerRecuPaiement,
  trouverMoyenPaiement,
  type CodeMoyenPaiement,
  type DonneesRecuPaiement,
  type MarquePaiementEnLigne,
  type MoyenPaiementDefinition,
} from '../../services/moyensPaiement';
import { utiliserTraduction } from '../../traductions';
import {
  BoutonPrincipal,
  BoutonSecondaire,
  Modale,
} from '../interface/ComposantsCommuns';
import {
  LogoAmexSvg,
  LogoApplePaySvg,
  LogoGooglePaySvg,
  LogoMarqueEnLigneSvg,
  LogoMastercardSvg,
  LogoPayPalSvg,
  LogoVisaSvg,
  WordmarkMoyenPaiementSvg,
} from './LogosPaiementSvg';

export function LogoMoyenPaiement({
  moyen,
  taille = 'md',
  className = '',
}: {
  moyen: MoyenPaiementDefinition;
  taille?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const dimensions =
    taille === 'xs'
      ? 'w-6 h-6 rounded-md p-0.5'
      : taille === 'sm'
        ? 'w-8 h-8 rounded-lg p-1'
        : taille === 'lg'
          ? 'w-12 h-12 rounded-xl p-1.5'
          : 'w-10 h-10 rounded-lg p-1';

  return (
    <div
      className={`${dimensions} shrink-0 overflow-hidden bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 flex items-center justify-center ${className}`}
      title={moyen.name}
    >
      <img
        src={moyen.logoUrl}
        alt={moyen.name}
        className="w-full h-full object-contain"
      />
    </div>
  );
}

export function BoutonCopier({
  valeur,
  label,
  compact = false,
}: {
  valeur: string;
  label?: string;
  compact?: boolean;
}) {
  const { dict } = utiliserTraduction();
  const pd = dict.paiementsEtDons;
  const texteBouton = label ?? pd.copier;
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
      aria-label={`${texteBouton} : ${valeur}`}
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
          <span>{pd.copieOk}</span>
        </>
      ) : (
        <>
          <Copy className="w-3 h-3" />
          <span>{texteBouton}</span>
        </>
      )}
    </button>
  );
}

const LABELS_MARQUES_PAIEMENT: Record<MarquePaiementEnLigne, string> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'American Express',
  apple_pay: 'Apple Pay',
  google_pay: 'Google Pay',
  paypal: 'PayPal',
};

export function BadgesReseauxPaiement({
  brands,
  size = 'sm',
  className = '',
}: {
  brands: MarquePaiementEnLigne[];
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}) {
  if (!brands || brands.length === 0) return null;
  const hClass =
    size === 'xs'
      ? 'h-3.5 w-auto'
      : size === 'md'
        ? 'h-5 w-auto'
        : 'h-4 w-auto';

  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      {brands.map((brand) => {
        const label = LABELS_MARQUES_PAIEMENT[brand];
        if (!label) return null;
        return (
          <span
            key={brand}
            title={label}
            className="inline-flex items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 bg-white px-1.5 py-0.5 shrink-0"
          >
            <LogoMarqueEnLigneSvg brand={brand} className={hClass} />
          </span>
        );
      })}
    </div>
  );
}

type TuileEnLigne = 'card' | 'paypal' | 'apple_pay' | 'google_pay';

export function SelecteurPasserellesEnLigne({
  selectedCode,
  onSelect,
  stripeEnabled = true,
  paypalEnabled = true,
  amountLabel,
  stripeNote,
  paypalNote,
  showSectionHeader = true,
}: {
  selectedCode: CodeMoyenPaiement | '';
  onSelect: (code: 'carte_en_ligne' | 'paypal') => void;
  stripeEnabled?: boolean;
  paypalEnabled?: boolean;
  amountLabel?: string;
  stripeNote?: string;
  paypalNote?: string;
  showSectionHeader?: boolean;
}) {
  const { dict } = utiliserTraduction();
  const pd = dict.paiementsEtDons;
  const [tuileActive, setTuileActive] = useState<TuileEnLigne>(() =>
    selectedCode === 'paypal' ? 'paypal' : 'card'
  );

  useEffect(() => {
    if (selectedCode === 'paypal') {
      setTuileActive('paypal');
    } else if (selectedCode === 'carte_en_ligne') {
      setTuileActive((prev) => (prev === 'paypal' ? 'card' : prev));
    }
  }, [selectedCode]);

  const estCarteSelectionnee = (tuile: 'card' | 'apple_pay' | 'google_pay') =>
    selectedCode === 'carte_en_ligne' && tuileActive === tuile;

  const estPaypalSelectionne = selectedCode === 'paypal';

  const nbColonnes =
    stripeEnabled && paypalEnabled
      ? 'grid-cols-2 sm:grid-cols-4'
      : stripeEnabled
        ? 'grid-cols-2 sm:grid-cols-3'
        : 'grid-cols-1 sm:grid-cols-2';

  return (
    <div className="space-y-2">
      {showSectionHeader && (
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            {pd.groupeEnLigneTitre}
          </span>
          {amountLabel && (
            <span className="text-xs font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
              {amountLabel}
            </span>
          )}
        </div>
      )}

      <div className={`grid ${nbColonnes} gap-2.5`}>
        {stripeEnabled && (
          <button
            type="button"
            onClick={() => {
              setTuileActive('card');
              onSelect('carte_en_ligne');
            }}
            aria-pressed={estCarteSelectionnee('card')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2.5 min-h-[76px] ${
              estCarteSelectionnee('card')
                ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/35 ring-1 ring-emerald-600/40'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-600'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <div className="inline-flex items-center gap-1 bg-white rounded px-1 py-0.5 border border-slate-200/80 dark:border-slate-700">
                <LogoVisaSvg className="h-3 w-auto" />
                <LogoMastercardSvg className="h-3 w-auto" />
                <LogoAmexSvg className="h-3 w-auto" />
              </div>
              {estCarteSelectionnee('card') && (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              )}
            </div>
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100 leading-tight">
                {pd.tuileCarteBancaire}
              </div>
              {stripeNote && (
                <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {stripeNote}
                </div>
              )}
            </div>
          </button>
        )}

        {paypalEnabled && (
          <button
            type="button"
            onClick={() => {
              setTuileActive('paypal');
              onSelect('paypal');
            }}
            aria-pressed={estPaypalSelectionne}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2.5 min-h-[76px] ${
              estPaypalSelectionne
                ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/35 ring-1 ring-emerald-600/40'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-600'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="inline-flex items-center bg-white rounded px-1.5 py-0.5 border border-slate-200/80 dark:border-slate-700">
                <LogoPayPalSvg className="h-3.5 w-auto" />
              </span>
              {estPaypalSelectionne && (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              )}
            </div>
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100 leading-tight">
                {pd.tuilePaypal}
              </div>
              {paypalNote && (
                <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {paypalNote}
                </div>
              )}
            </div>
          </button>
        )}

        {stripeEnabled && (
          <button
            type="button"
            onClick={() => {
              setTuileActive('apple_pay');
              onSelect('carte_en_ligne');
            }}
            aria-pressed={estCarteSelectionnee('apple_pay')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2.5 min-h-[76px] ${
              estCarteSelectionnee('apple_pay')
                ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/35 ring-1 ring-emerald-600/40'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-600'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <LogoApplePaySvg className="h-5 w-auto" />
              {estCarteSelectionnee('apple_pay') && (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              )}
            </div>
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100 leading-tight">
                {pd.tuileApplePay}
              </div>
              {stripeNote && (
                <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {stripeNote}
                </div>
              )}
            </div>
          </button>
        )}

        {stripeEnabled && (
          <button
            type="button"
            onClick={() => {
              setTuileActive('google_pay');
              onSelect('carte_en_ligne');
            }}
            aria-pressed={estCarteSelectionnee('google_pay')}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2.5 min-h-[76px] ${
              estCarteSelectionnee('google_pay')
                ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/35 ring-1 ring-emerald-600/40'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-600'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <LogoGooglePaySvg className="h-5 w-auto" />
              {estCarteSelectionnee('google_pay') && (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              )}
            </div>
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100 leading-tight">
                {pd.tuileGooglePay}
              </div>
              {stripeNote && (
                <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {stripeNote}
                </div>
              )}
            </div>
          </button>
        )}
      </div>

      {selectedCode === 'carte_en_ligne' &&
        (tuileActive === 'apple_pay' || tuileActive === 'google_pay') && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-start gap-1.5">
            <Info className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>{pd.noteWalletsStripe}</span>
          </p>
        )}
    </div>
  );
}

export function GrilleMoyensPaiement({
  selectedCode,
  onSelect,
  baseAmountCents,
  baseCurrency,
  compact = false,
  inclureEnLigne = false,
}: {
  selectedCode: CodeMoyenPaiement | '';
  onSelect: (code: CodeMoyenPaiement) => void;
  baseAmountCents: number;
  baseCurrency: string;
  compact?: boolean;
  inclureEnLigne?: boolean;
}) {
  const { langue, dict } = utiliserTraduction();
  const pd = dict.paiementsEtDons;
  const tousLesMoyens = obtenirMoyensPaiementLocalises(langue, { inclureEnLigne });
  const moyensLocaux = tousLesMoyens.filter((m) => m.flowType === 'manual_proof');
  const premierEnLigne = tousLesMoyens.find((m) => m.flowType !== 'manual_proof');

  const etiquetteMontantEnLigne =
    premierEnLigne && baseAmountCents > 0
      ? (() => {
          const conv = calculerConversionPaiement(baseAmountCents, baseCurrency, premierEnLigne);
          return formaterMontantDeviseSimple(
            conv.convertedAmountCents,
            conv.convertedCurrency,
            langue
          );
        })()
      : undefined;

  return (
    <div className="space-y-4">
      {inclureEnLigne && (
        <SelecteurPasserellesEnLigne
          selectedCode={selectedCode}
          onSelect={onSelect}
          amountLabel={etiquetteMontantEnLigne}
        />
      )}

      <div className="space-y-2">
        {inclureEnLigne && (
          <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            {pd.groupeLocalTitre}
          </div>
        )}
        <div
          className={`grid grid-cols-1 ${
            compact ? 'sm:grid-cols-2' : 'sm:grid-cols-2 xl:grid-cols-3'
          } gap-2.5`}
        >
          {moyensLocaux.map((moyen) => {
            const actif = moyen.code === selectedCode;
            const conv = calculerConversionPaiement(baseAmountCents, baseCurrency, moyen);
            const estConversion =
              conv.convertedCurrency.toUpperCase() !== baseCurrency.toUpperCase();

            return (
              <button
                key={moyen.code}
                type="button"
                onClick={() => onSelect(moyen.code)}
                aria-pressed={actif}
                className={`text-left p-3 rounded-xl border transition-all flex flex-col justify-between gap-2.5 cursor-pointer ${
                  actif
                    ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/35 ring-1 ring-emerald-600/40'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex w-28 h-6 items-center justify-center bg-white rounded-md px-1.5 py-1 border border-slate-200/80 dark:border-slate-700">
                    {moyen.code === 'carte_en_ligne' ? (
                      <WordmarkMoyenPaiementSvg code={moyen.code} className="h-4 w-auto" />
                    ) : (
                      <img
                        src={moyen.logoUrl}
                        alt={moyen.name}
                        className="max-w-24 max-h-4 object-contain"
                      />
                    )}
                  </span>
                  {actif ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <span className="text-[10px] font-mono font-semibold text-slate-400 dark:text-slate-500">
                      {moyen.currency}
                    </span>
                  )}
                </div>

                <div>
                  <div className="font-bold text-xs sm:text-sm text-slate-900 dark:text-slate-100 leading-tight">
                    {moyen.name}
                  </div>
                  {moyen.requiresAgentApproval && (
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                      {moyen.actionLabel}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {estConversion ? moyen.rateDisplay : conv.convertedCurrency.toUpperCase()}
                  </span>
                  {baseAmountCents > 0 && (
                    <span className="text-xs font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                      {formaterMontantDeviseSimple(
                        conv.convertedAmountCents,
                        conv.convertedCurrency,
                        langue
                      )}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>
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
  const { langue, dict, t } = utiliserTraduction();
  const pd = dict.paiementsEtDons;
  const moyenLoc = localiserMoyenPaiement(moyen, langue);

  const resumeComplet = [
    `${moyenLoc.name} (${moyenLoc.rateDisplay})`,
    ...moyenLoc.coordonnees.map((c) => `${c.label} : ${c.value}`),
    `${pd.montantAEnvoyer} : ${formaterMontantDeviseSimple(
      convertedAmountCents,
      convertedCurrency,
      langue
    )}`,
    ...(referenceMemo ? [`${pd.referenceMemo} : ${referenceMemo}`] : []),
  ].join('\n');

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <LogoMoyenPaiement moyen={moyenLoc} taille="md" />
          <div className="min-w-0">
            <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
              {moyenLoc.name}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {moyenLoc.actionLabel} · <span className="font-mono">{moyenLoc.rateDisplay}</span>
            </div>
          </div>
        </div>
        <BoutonCopier valeur={resumeComplet} label={pd.toutCopier} />
      </div>

      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-900/70 rounded-lg px-3 py-2 border border-slate-100 dark:border-slate-800">
        {moyenLoc.instructions}
      </p>

      <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
        {moyenLoc.coordonnees.map((champ) => (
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
            {t('paiementsEtDons.montantExactATransferer', { currency: convertedCurrency })}
          </span>
          <div className="flex items-center gap-2">
            <span className="font-mono tabular-nums font-bold text-sm text-emerald-700 dark:text-emerald-300">
              {formaterMontantDeviseSimple(convertedAmountCents, convertedCurrency, langue)}
            </span>
            <BoutonCopier
              valeur={(convertedAmountCents / 100).toFixed(2)}
              compact
            />
          </div>
        </div>
        {referenceMemo && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-slate-900/60 text-xs">
            <span className="text-slate-500 dark:text-slate-400">
              {pd.referenceIndiquerMemo}
            </span>
            <div className="flex items-center gap-2">
              <code className="font-mono font-bold text-slate-900 dark:text-slate-100">
                {referenceMemo}
              </code>
              <BoutonCopier valeur={referenceMemo} compact />
            </div>
          </div>
        )}
      </div>

      {moyenLoc.accountNote && (
        <div className="flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 rounded-lg px-3 py-2">
          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{moyenLoc.accountNote}</span>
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
  selectedCode?: CodeMoyenPaiement | '';
}) {
  const { langue, dict } = utiliserTraduction();
  const pd = dict.paiementsEtDons;
  const repertoire = obtenirRepertoireCoordonneesLocalise(langue);

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-2.5">
      <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
        {pd.repertoireCompletTitre}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {repertoire.map((item) => {
          const moyen = trouverMoyenPaiement(item.methodCode, langue)!;
          const actif = selectedCode === item.methodCode;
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
                <LogoMoyenPaiement moyen={moyen} taille="xs" />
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
  const { langue, dict, t } = utiliserTraduction();
  if (!donnees) return null;

  const pd = dict.paiementsEtDons;
  const rc = pd.recu;
  const moyenLoc = localiserMoyenPaiement(donnees.moyen, langue);

  const dateFormatee = (() => {
    try {
      return new Intl.DateTimeFormat(obtenirLocaleIntlPaiement(langue), {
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
      title={donnees.type === 'don' ? rc.titreDon : rc.titreAbonnement}
      subtitle={donnees.transactionReference}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4 text-xs">
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <LogoMoyenPaiement moyen={moyenLoc} taille="lg" />
            <div className="min-w-0">
              <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
                {moyenLoc.name}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {moyenLoc.actionLabel} · {pd.taux} :{' '}
                <strong className="font-mono text-slate-700 dark:text-slate-200">
                  {moyenLoc.rateDisplay}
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
            <dt className="text-slate-500 dark:text-slate-400">
              {t('paiementsEtDons.recu.referencePlateforme', { platform: donnees.platformName })}
            </dt>
            <dd className="font-mono font-bold text-slate-900 dark:text-slate-100">
              {donnees.transactionReference}
            </dd>
          </div>
          {donnees.proofReference && (
            <div className="py-2.5 flex justify-between gap-3">
              <dt className="text-slate-500 dark:text-slate-400">{rc.referencePreuve}</dt>
              <dd className="font-mono font-bold text-slate-900 dark:text-slate-100">
                {donnees.proofReference}
              </dd>
            </div>
          )}
          <div className="py-2.5 flex justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400">{rc.date}</dt>
            <dd className="text-slate-900 dark:text-slate-100">{dateFormatee}</dd>
          </div>
          <div className="py-2.5 flex justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400">{rc.payeur}</dt>
            <dd className="font-semibold text-slate-900 dark:text-slate-100">{donnees.payerName}</dd>
          </div>
          {donnees.companyName && (
            <div className="py-2.5 flex justify-between gap-3">
              <dt className="text-slate-500 dark:text-slate-400">{rc.entreprise}</dt>
              <dd className="font-semibold text-slate-900 dark:text-slate-100">
                {donnees.companyName}
              </dd>
            </div>
          )}
          <div className="py-2.5 flex justify-between gap-3">
            <dt className="text-slate-500 dark:text-slate-400">{rc.objet}</dt>
            <dd className="font-semibold text-slate-900 dark:text-slate-100">{donnees.planLabel}</dd>
          </div>
        </dl>

        {moyenLoc.coordonnees.length > 0 && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-2">
              {rc.coordonneesBeneficiaireUtilisees}
            </div>
            {moyenLoc.coordonnees.map((c) => (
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
        )}

        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 p-4 space-y-1.5">
          <div className="flex justify-between gap-2 text-slate-600 dark:text-slate-300">
            <span>
              {t('paiementsEtDons.recu.montantReference', { currency: donnees.baseCurrency })}
            </span>
            <span className="font-mono font-semibold">
              {formaterMontantDeviseSimple(donnees.baseAmountCents, donnees.baseCurrency, langue)}
            </span>
          </div>
          <div className="flex justify-between gap-2 text-slate-600 dark:text-slate-300">
            <span>{pd.tauxApplique}</span>
            <span className="font-mono">{moyenLoc.rateDisplay}</span>
          </div>
          <div className="flex justify-between gap-2 pt-2 border-t border-emerald-200 dark:border-emerald-800 text-sm font-bold text-slate-900 dark:text-slate-100">
            <span>{rc.montantPayeATransferer}</span>
            <span className="font-mono text-emerald-700 dark:text-emerald-300">
              {formaterMontantDeviseSimple(
                donnees.convertedAmountCents,
                donnees.convertedCurrency,
                langue
              )}
            </span>
          </div>
        </div>

        {donnees.note && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300">
            <strong>{pd.note} :</strong> {donnees.note}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <BoutonSecondaire onClick={() => window.print()}>
            <Printer className="w-3.5 h-3.5" /> {pd.imprimer}
          </BoutonSecondaire>
          <BoutonPrincipal onClick={() => telechargerRecuPaiement(donnees, langue)}>
            <Download className="w-3.5 h-3.5" /> {pd.telechargerRecuPdf}
          </BoutonPrincipal>
        </div>
      </div>
    </Modale>
  );
}
