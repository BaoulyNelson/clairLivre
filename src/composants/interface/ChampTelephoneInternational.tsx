// ============================================================================
// CHAMP TÉLÉPHONE INTERNATIONAL — SÉLECTEUR MONDIAL À DRAPEAUX SVG & SAISIE E.164
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as DrapeauxPaysSvg from 'country-flag-icons/react/3x2';
import { isSupportedCountry, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { Check, ChevronDown, Search } from 'lucide-react';
import {
  construireCataloguePaysTelephone,
  extraireChiffresTelephone,
  limiterChiffresTelephone,
  obtenirLimitesChiffresTelephone,
  obtenirPaysParCode,
  type PaysTelephone,
} from '../../utilitaires/telephone';
import { utiliserTraduction } from '../../traductions';

type FlagComponent = React.ComponentType<React.SVGAttributes<SVGElement>>;

function DrapeauPaysSvg({
  code,
  nom,
  className = 'w-5 h-3.5',
}: {
  code: string;
  nom: string;
  className?: string;
}) {
  const SvgFlag = (DrapeauxPaysSvg as Record<string, FlagComponent | undefined>)[code.toUpperCase()];
  if (!SvgFlag) {
    return (
      <span
        aria-hidden="true"
        className={`inline-block rounded-[2px] bg-slate-200 dark:bg-slate-700 shrink-0 ${className}`}
      />
    );
  }
  return (
    <SvgFlag
      aria-label={nom}
      className={`rounded-[2px] border border-slate-200/80 dark:border-slate-700/80 shrink-0 object-cover ${className}`}
    />
  );
}

interface ProprietesChampTelephone {
  id?: string;
  label?: string;
  countryCode: CountryCode;
  value: string;
  onChangeCountry: (countryCode: CountryCode) => void;
  onChangeValue: (digits: string) => void;
  required?: boolean;
  disabled?: boolean;
  error?: string | null;
  hint?: string;
  autoFocus?: boolean;
}

export function ChampTelephoneInternational({
  id = 'champ-telephone',
  label,
  countryCode,
  value,
  onChangeCountry,
  onChangeValue,
  required = false,
  disabled = false,
  error = null,
  hint,
  autoFocus = false,
}: ProprietesChampTelephone) {
  const { langue, t } = utiliserTraduction();
  const cataloguePays = useMemo(() => construireCataloguePaysTelephone(langue), [langue]);
  const paysActuel = useMemo(
    () => obtenirPaysParCode(countryCode, langue),
    [countryCode, langue]
  );
  const limitesActuelles = useMemo(
    () => obtenirLimitesChiffresTelephone(paysActuel.code, value),
    [paysActuel.code, value]
  );
  const [menuOuvert, setMenuOuvert] = useState(false);
  const [recherchePays, setRecherchePays] = useState('');
  const conteneurRef = useRef<HTMLDivElement | null>(null);
  const champRechercheRef = useRef<HTMLInputElement | null>(null);

  const labelAffiche = label ?? t('auth.phoneNumber', 'Numéro de téléphone');

  const paysFiltres = useMemo(() => {
    const q = recherchePays.trim().toLowerCase();
    if (!q) return cataloguePays;
    return cataloguePays.filter(
      (p) =>
        p.nom.toLowerCase().includes(q) ||
        p.indicatif.includes(q) ||
        p.code.toLowerCase().includes(q)
    );
  }, [cataloguePays, recherchePays]);

  useEffect(() => {
    if (!menuOuvert) return;
    const surClicExterne = (ev: MouseEvent) => {
      if (conteneurRef.current && !conteneurRef.current.contains(ev.target as Node)) {
        setMenuOuvert(false);
      }
    };
    const surTouche = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setMenuOuvert(false);
      }
    };
    document.addEventListener('mousedown', surClicExterne);
    document.addEventListener('keydown', surTouche);
    return () => {
      document.removeEventListener('mousedown', surClicExterne);
      document.removeEventListener('keydown', surTouche);
    };
  }, [menuOuvert]);

  useEffect(() => {
    if (menuOuvert) {
      const tmo = window.setTimeout(() => champRechercheRef.current?.focus(), 20);
      return () => window.clearTimeout(tmo);
    }
    setRecherchePays('');
  }, [menuOuvert]);

  const selectionnerPays = (pays: PaysTelephone) => {
    onChangeCountry(pays.code);
    const chiffresLimites = limiterChiffresTelephone(value, pays.code);
    if (value && chiffresLimites !== extraireChiffresTelephone(value)) {
      onChangeValue(chiffresLimites);
    }
    setMenuOuvert(false);
  };

  const gererSaisie = (brut: string) => {
    const taille = brut.trim();
    if (taille.startsWith('+') || taille.startsWith('00')) {
      const normalise = taille.startsWith('00') ? `+${taille.slice(2)}` : taille;
      const parsed = parsePhoneNumberFromString(normalise);
      if (parsed && parsed.country && isSupportedCountry(parsed.country)) {
        onChangeCountry(parsed.country);
        onChangeValue(limiterChiffresTelephone(parsed.nationalNumber, parsed.country));
        return;
      }
    }
    onChangeValue(limiterChiffresTelephone(brut, paysActuel.code));
  };

  return (
    <div className="space-y-1" ref={conteneurRef}>
      {labelAffiche && (
        <label htmlFor={id} className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
          {labelAffiche}
          {required ? ' *' : ''}
        </label>
      )}

      <div className="relative">
        <div className="flex items-stretch rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus-within:ring-2 focus-within:ring-emerald-500">
          <button
            id={`${id}-pays`}
            type="button"
            disabled={disabled}
            aria-haspopup="listbox"
            aria-expanded={menuOuvert}
            aria-label={`${paysActuel.nom} (${paysActuel.indicatif})`}
            onClick={() => setMenuOuvert((o) => !o)}
            className="inline-flex items-center gap-2 px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border-r border-slate-200 dark:border-slate-700 rounded-l-lg shrink-0 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <DrapeauPaysSvg code={paysActuel.code} nom={paysActuel.nom} />
            <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
              {paysActuel.indicatif}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                menuOuvert ? 'rotate-180' : ''
              }`}
            />
          </button>

          <input
            id={id}
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            required={required}
            disabled={disabled}
            autoFocus={autoFocus}
            data-max-digits={limitesActuelles.maxDigits}
            value={value}
            onChange={(e) => gererSaisie(e.target.value)}
            placeholder={paysActuel.exempleLocal}
            className="w-full min-w-0 px-3 py-2 text-sm font-mono bg-transparent text-slate-900 dark:text-slate-100 rounded-r-lg focus:outline-none disabled:opacity-60"
          />
        </div>

        {menuOuvert && (
          <div
            role="listbox"
            aria-label={t('auth.selectCountryCode', "Sélectionner l'indicatif pays")}
            className="absolute left-0 z-50 mt-1.5 w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg overflow-hidden"
          >
            <div className="p-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  ref={champRechercheRef}
                  type="text"
                  value={recherchePays}
                  onChange={(e) => setRecherchePays(e.target.value)}
                  placeholder={t('auth.searchCountryOrCode', 'Rechercher un pays ou indicatif…')}
                  className="w-full text-xs bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                />
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto py-1">
              {paysFiltres.length === 0 ? (
                <div className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">
                  {t('auth.noCountryFound', 'Aucun pays correspondant.')}
                </div>
              ) : (
                paysFiltres.map((pays) => {
                  const selectionne = pays.code === paysActuel.code;
                  return (
                    <button
                      key={pays.code}
                      type="button"
                      role="option"
                      aria-selected={selectionne}
                      onClick={() => selectionnerPays(pays)}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        selectionne
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 font-semibold'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <DrapeauPaysSvg code={pays.code} nom={pays.nom} />
                        <span className="truncate">{pays.nom}</span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {pays.indicatif}
                        </span>
                        {selectionne && <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {error ? (
        <p className="text-[11px] text-red-600 dark:text-red-400">{error}</p>
      ) : (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {hint ||
            `Format ${paysActuel.nom} (${paysActuel.indicatif}) : ex. ${paysActuel.exempleLocal} (${
              limitesActuelles.minDigits === limitesActuelles.maxDigits
                ? `${limitesActuelles.maxDigits} chiffres`
                : `max ${limitesActuelles.maxDigits} chiffres`
            })`}
        </p>
      )}
    </div>
  );
}
