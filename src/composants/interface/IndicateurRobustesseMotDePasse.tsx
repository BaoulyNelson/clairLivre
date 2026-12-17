// ============================================================================
// INDICATEUR VISUEL DE ROBUSTESSE DE MOT DE PASSE
// ============================================================================

import React from 'react';
import { Check, X } from 'lucide-react';
import { utiliserTraduction } from '../../traductions';
import { evaluerRobustesseMotDePasse } from '../../utilitaires/validationMotDePasse';

interface ProprietesIndicateurRobustesse {
  password: string;
  confirmation?: string;
  email?: string;
  username?: string;
  fullName?: string;
}

export function IndicateurRobustesseMotDePasse({
  password,
  confirmation,
  email,
  username,
  fullName,
}: ProprietesIndicateurRobustesse) {
  const { dict } = utiliserTraduction();

  if (!password && !confirmation) return null;

  const evalMdp = evaluerRobustesseMotDePasse(password, { email, username, fullName });

  const couleurBarre =
    evalMdp.score >= 4
      ? 'bg-emerald-600'
      : evalMdp.score === 3
        ? 'bg-emerald-500'
        : evalMdp.score === 2
          ? 'bg-amber-500'
          : 'bg-red-500';

  const couleurTexte =
    evalMdp.score >= 3
      ? 'text-emerald-700 dark:text-emerald-400'
      : evalMdp.score === 2
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-red-600 dark:text-red-400';

  const correspondance =
    confirmation !== undefined && confirmation.length > 0 ? password === confirmation : null;

  return (
    <div className="space-y-1.5 text-[11px]">
      {password && (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="grid grid-cols-4 gap-1 flex-1">
              {[1, 2, 3, 4].map((niveau) => (
                <div
                  key={niveau}
                  className={`h-1.5 rounded-full transition-colors ${
                    evalMdp.score >= niveau ? couleurBarre : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                />
              ))}
            </div>
            <span className={`font-semibold shrink-0 ${couleurTexte}`}>{evalMdp.libelle}</span>
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-slate-500 dark:text-slate-400">
            <Critere ok={evalMdp.criteres.longueurMin} libelle={dict.motDePasse.critLongueur} />
            <Critere
              ok={evalMdp.criteres.minuscule && evalMdp.criteres.majuscule}
              libelle={dict.motDePasse.critCasse}
            />
            <Critere ok={evalMdp.criteres.chiffre} libelle={dict.motDePasse.critChiffre} />
            <Critere ok={evalMdp.criteres.special} libelle={dict.motDePasse.critSymbole} />
          </div>
          {evalMdp.erreurs.length > 0 && (
            <p className="text-red-600 dark:text-red-400">{evalMdp.erreurs[0]}</p>
          )}
        </>
      )}
      {correspondance !== null && (
        <div
          className={`flex items-center gap-1 font-medium ${
            correspondance ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
          }`}
        >
          {correspondance ? (
            <>
              <Check className="w-3 h-3 shrink-0" /> {dict.motDePasse.correspondOk}
            </>
          ) : (
            <>
              <X className="w-3 h-3 shrink-0" /> {dict.motDePasse.correspondNon}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Critere({ ok, libelle }: { ok: boolean; libelle: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 ${
        ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'
      }`}
    >
      {ok ? <Check className="w-3 h-3 shrink-0" /> : <span className="w-2.5 text-center">·</span>}
      {libelle}
    </span>
  );
}
