// ============================================================================
// CHAMP MOT DE PASSE AVEC BOUTON AFFICHER / MASQUER (ICÔNE ŒIL)
// ============================================================================

import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { utiliserTraduction } from '../../traductions';

export interface ProprietesChampMotDePasse
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  wrapperClassName?: string;
}

export function ChampMotDePasse({
  className = '',
  wrapperClassName = '',
  ...props
}: ProprietesChampMotDePasse) {
  const [visible, setVisible] = useState(false);
  const { dict } = utiliserTraduction();
  const libelle = visible ? dict.motDePasse.masquer : dict.motDePasse.afficher;

  return (
    <div className={`relative ${wrapperClassName}`}>
      <input
        {...props}
        type={visible ? 'text' : 'password'}
        className={`${className} pr-10`}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={libelle}
        aria-pressed={visible}
        title={libelle}
        className="absolute inset-y-0 right-0 px-2.5 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-r-lg cursor-pointer"
      >
        {visible ? <EyeOff className="w-4 h-4 shrink-0" /> : <Eye className="w-4 h-4 shrink-0" />}
      </button>
    </div>
  );
}
