import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Clock, CreditCard } from 'lucide-react';
import {
  FENETRE_COMPTE_A_REBOURS_MS,
  formaterCompteAReboursMs,
  obtenirDateEcheanceEffective,
} from '../../services/serviceAbonnement';
import { utiliserTraduction } from '../../traductions';
import type { AbonnementEntreprise } from '../../types/comptabilite';

const SEUIL_URGENCE_CRITIQUE_MS = 6 * 60 * 60 * 1000;

interface ProprietesCompteAReboursExpiration {
  subscription?: AbonnementEntreprise;
  onOpenSubscription: () => void;
  onExpired?: () => void;
}

export function CompteAReboursExpiration({
  subscription,
  onOpenSubscription,
  onExpired,
}: ProprietesCompteAReboursExpiration) {
  const { t, dict, langue } = utiliserTraduction();
  const [maintenantMs, setMaintenantMs] = useState(() => Date.now());
  const [reduit, setReduit] = useState(false);
  const expirationNotifieePourRef = useRef<string | null>(null);

  const dueDateIso =
    subscription && (subscription.status === 'essai' || subscription.status === 'actif')
      ? obtenirDateEcheanceEffective(subscription)
      : null;
  const dueMs = dueDateIso ? Date.parse(dueDateIso) : Number.NaN;
  const diffMs = Number.isNaN(dueMs) ? Number.NaN : dueMs - maintenantMs;

  useEffect(() => {
    if (!dueDateIso || Number.isNaN(dueMs)) return;
    const initialDiff = dueMs - Date.now();
    if (initialDiff <= 0 || initialDiff > FENETRE_COMPTE_A_REBOURS_MS) {
      return;
    }
    const timer = window.setInterval(() => {
      const now = Date.now();
      setMaintenantMs(now);
      if (dueMs - now <= 0 && expirationNotifieePourRef.current !== dueDateIso) {
        expirationNotifieePourRef.current = dueDateIso;
        onExpired?.();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [dueDateIso, dueMs, onExpired]);

  if (
    !subscription ||
    !dueDateIso ||
    Number.isNaN(diffMs) ||
    diffMs <= 0 ||
    diffMs > FENETRE_COMPTE_A_REBOURS_MS
  ) {
    return null;
  }

  const critique = diffMs <= SEUIL_URGENCE_CRITIQUE_MS;
  const tempsFormate = formaterCompteAReboursMs(diffMs);
  const nomForfait = subscription.planNameSnapshot || subscription.planCode;
  const estEssai = subscription.status === 'essai';
  const libelle = estEssai
    ? dict.cadre.compteAReboursEssai
    : t('cadre.compteAReboursForfait', undefined, { plan: nomForfait });

  const localeDate =
    langue === 'en' ? 'en-US' : langue === 'es' ? 'es-ES' : langue === 'ht' ? 'fr-HT' : 'fr-FR';
  const dateFormatee = new Date(dueMs).toLocaleString(localeDate, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  if (reduit) {
    return (
      <button
        type="button"
        onClick={() => setReduit(false)}
        aria-label={dict.cadre.compteAReboursAgrandir}
        title={`${libelle} — ${t('cadre.compteAReboursEcheance', undefined, { date: dateFormatee })}`}
        className={`no-print fixed bottom-3 left-3 z-40 inline-flex items-center gap-2 max-w-[224px] rounded-full border px-3 py-2 shadow-lg backdrop-blur-md transition-colors cursor-pointer ${
          critique
            ? 'border-rose-300 dark:border-rose-700/80 bg-rose-50/95 dark:bg-rose-950/90 text-rose-800 dark:text-rose-100 hover:bg-rose-100 dark:hover:bg-rose-900/90'
            : 'border-amber-300 dark:border-amber-700/80 bg-amber-50/95 dark:bg-amber-950/90 text-amber-900 dark:text-amber-100 hover:bg-amber-100 dark:hover:bg-amber-900/90'
        }`}
      >
        <span
          className={`w-2 h-2 rounded-full shrink-0 animate-pulse ${
            critique ? 'bg-rose-500' : 'bg-amber-500'
          }`}
        />
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span className="font-mono text-xs font-bold tabular-nums truncate">{tempsFormate}</span>
        <ChevronUp className="w-3.5 h-3.5 shrink-0 opacity-75" />
      </button>
    );
  }

  return (
    <aside
      role="status"
      aria-live="polite"
      className={`no-print fixed bottom-3 left-3 z-40 w-[224px] max-w-[calc(100vw-1.5rem)] rounded-2xl border shadow-xl backdrop-blur-md p-3 transition-colors ${
        critique
          ? 'border-rose-300 dark:border-rose-700/80 bg-white/95 dark:bg-slate-900/95 text-slate-900 dark:text-slate-100'
          : 'border-amber-300 dark:border-amber-700/80 bg-white/95 dark:bg-slate-900/95 text-slate-900 dark:text-slate-100'
      }`}
    >
      <div className="flex items-start justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 animate-pulse ${
              critique ? 'bg-rose-500' : 'bg-amber-500'
            }`}
          />
          <span
            className={`text-[10px] font-semibold uppercase tracking-wide truncate ${
              critique
                ? 'text-rose-700 dark:text-rose-300'
                : 'text-amber-700 dark:text-amber-300'
            }`}
          >
            {libelle}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setReduit(true)}
          aria-label={dict.cadre.compteAReboursReduire}
          title={dict.cadre.compteAReboursReduire}
          className="p-1 -m-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="mt-1.5 flex items-baseline justify-between gap-2">
        <div
          className={`inline-flex items-center gap-1.5 font-mono text-xl font-extrabold tracking-tight tabular-nums ${
            critique
              ? 'text-rose-600 dark:text-rose-400'
              : 'text-amber-600 dark:text-amber-400'
          }`}
        >
          <Clock className="w-4 h-4 shrink-0" />
          <span>{tempsFormate}</span>
        </div>
      </div>

      <p className="mt-1 text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
        {t('cadre.compteAReboursEcheance', undefined, { date: dateFormatee })}
      </p>

      <button
        type="button"
        onClick={onOpenSubscription}
        className={`mt-2.5 w-full inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap ${
          critique
            ? 'bg-rose-600 hover:bg-rose-700 dark:bg-rose-500 dark:hover:bg-rose-600'
            : 'bg-amber-600 hover:bg-amber-700 dark:bg-amber-500 dark:hover:bg-amber-600'
        }`}
      >
        <CreditCard className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">{dict.cadre.compteAReboursAction}</span>
      </button>
    </aside>
  );
}
