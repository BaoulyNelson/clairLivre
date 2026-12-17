// ============================================================================
// COMPOSANTS D'INTERFACE RÉUTILISABLES — CLAIRLIVRE
// ============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { utiliserTraduction } from '../../traductions';

export function BadgeStatut({ status }: { status: string }) {
  const { dict } = utiliserTraduction();
  const libelle =
    (dict.statuts as Record<string, string>)[status] ||
    (dict.communs.statutsExtra as Record<string, string>)[status] ||
    (status === 'EN_VERIFICATION'
      ? 'En vérification'
      : status === 'REMBOURSE'
        ? 'Remboursé'
        : status.replace(/_/g, ' '));
  const tonalite = (() => {
    switch (status) {
      case 'payée':
      case 'validée':
      case 'rapprochée':
      case 'approuvée':
      case 'accepté':
      case 'acceptée':
      case 'connectée':
      case 'clôturé':
      case 'payé':
      case 'terminé':
      case 'terminée':
      case 'terminee':
      case 'resolu':
      case 'actif':
      case 'gratuit':
      case 'gagnee':
      case 'REUSSI':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70';
      case 'en_retard':
      case 'annulée':
      case 'extournée':
      case 'refusé':
      case 'annulé':
      case 'révoquée':
      case 'refusée':
      case 'rejetee':
      case 'expire':
      case 'expirée':
      case 'suspendu':
      case 'anomalie':
      case 'perdue':
      case 'resilie':
      case 'haute':
      case 'urgente':
      case 'ECHOUE':
        return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800/70';
      case 'partiellement_payée':
      case 'à_catégoriser':
      case 'à_approuver':
      case 'en_cours':
      case 'en_attente':
      case 'en_attente_paiement':
      case 'EN_ATTENTE':
      case 'préparée':
      case 'émis':
      case 'a_renouveler':
      case 'negociation':
        return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70';
      case 'envoyée':
      case 'vue':
      case 'catégorisée':
      case 'converti':
      case 'déclarée':
      case 'encaissé':
      case 'essai':
      case 'ouvert':
      case 'offre_envoyee':
      case 'qualification':
      case 'prospect':
      case 'EN_VERIFICATION':
        return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/70';
      case 'REMBOURSE':
        return 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800/70';
      case 'ferme':
      case 'basse':
        return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
      default:
        return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
    }
  })();

  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap shrink-0 ${tonalite}`}>
      {libelle}
    </span>
  );
}

export function EntetePage({
  title,
  subtitle,
  actions,
  layout = 'inline',
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  layout?: 'inline' | 'stacked';
}) {
  if (layout === 'stacked') {
    return (
      <div className="flex flex-col pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="w-full max-w-3xl">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {subtitle}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2 mt-4">
            {actions}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
      <div className="min-w-0 flex-1">
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 md:justify-end">{actions}</div>}
    </div>
  );
}

export function CarteStatistique({
  label,
  value,
  valueTitle,
  meta,
  tooltip,
  tone = 'neutral',
  onClick,
}: {
  label: string;
  value: string;
  valueTitle?: string;
  meta?: string;
  tooltip?: string;
  tone?: 'neutral' | 'positive' | 'warning' | 'danger';
  onClick?: () => void;
}) {
  const couleurValeur =
    tone === 'positive'
      ? 'text-emerald-700 dark:text-emerald-400'
      : tone === 'warning'
        ? 'text-amber-700 dark:text-amber-400'
        : tone === 'danger'
          ? 'text-red-600 dark:text-red-400'
          : 'text-slate-900 dark:text-slate-100';

  const tailleValeur =
    value.length > 18
      ? 'text-sm sm:text-base'
      : value.length > 13
        ? 'text-base sm:text-lg'
        : 'text-xl sm:text-2xl';

  const Composant = onClick ? 'button' : 'div';
  return (
    <Composant
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`text-left w-full min-w-0 overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 transition-colors ${
        onClick ? 'hover:border-emerald-500/60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-1.5">
        <div className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate" title={label}>
          {label}
        </div>
        {tooltip && (
          <span
            title={tooltip}
            aria-label={tooltip}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"
          >
            <Info className="w-3.5 h-3.5" />
          </span>
        )}
      </div>
      <div
        title={valueTitle || value}
        className={`mt-1.5 ${tailleValeur} font-bold font-mono tabular-nums tracking-tight leading-tight break-words ${couleurValeur}`}
      >
        {value}
      </div>
      {meta && (
        <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 truncate" title={meta}>
          {meta}
        </div>
      )}
    </Composant>
  );
}

export function OngletsSegmentes({
  tabs,
  activeTab,
  onChange,
}: {
  tabs: { id: string; label: string; count?: number }[];
  activeTab: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="flex items-center gap-1 overflow-x-auto p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
      {tabs.map((onglet) => {
        const actif = onglet.id === activeTab;
        return (
          <button
            key={onglet.id}
            type="button"
            onClick={() => onChange(onglet.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
              actif
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <span>{onglet.label}</span>
            {onglet.count !== undefined && (
              <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                {onglet.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export interface ColonneTableau<T> {
  key: string;
  header: string;
  align?: 'left' | 'right' | 'center';
  sortValue?: (row: T) => string | number;
  render: (row: T) => React.ReactNode;
  footerSum?: () => string;
  widthClass?: string;
}

export function TableauDonnees<T extends { id: string }>({
  data,
  columns,
  searchPlaceholder,
  searchFilter,
  pageSize = 12,
  selectable = false,
  bulkActions,
  onRowClick,
  emptyTitle,
  emptyDescription,
  emptyAction,
}: {
  data: T[];
  columns: ColonneTableau<T>[];
  searchPlaceholder?: string;
  searchFilter?: (row: T, query: string) => boolean;
  pageSize?: number;
  selectable?: boolean;
  bulkActions?: (selectedIds: string[], clearSelection: () => void) => React.ReactNode;
  onRowClick?: (row: T) => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
}) {
  const { langue, dict, t } = utiliserTraduction();
  const placeholderRecherche = searchPlaceholder ?? dict.actions.rechercher;
  const titreVide = emptyTitle ?? dict.communs.aucuneDonnee;
  const descVide = emptyDescription ?? dict.communs.ajusterFiltres;
  const [requete, setRequete] = useState('');
  const [cleTri, setCleTri] = useState<string | null>(null);
  const [sensTri, setSensTri] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState<Set<string>>(new Set());

  const filtres = useMemo(() => {
    const q = requete.trim().toLowerCase();
    if (!q || !searchFilter) return data;
    return data.filter((r) => searchFilter(r, q));
  }, [data, requete, searchFilter]);

  const tries = useMemo(() => {
    if (!cleTri) return filtres;
    const col = columns.find((c) => c.key === cleTri);
    if (!col?.sortValue) return filtres;
    const fn = col.sortValue;
    return [...filtres].sort((a, b) => {
      const va = fn(a);
      const vb = fn(b);
      if (typeof va === 'number' && typeof vb === 'number') {
        return sensTri === 'asc' ? va - vb : vb - va;
      }
      return sensTri === 'asc'
        ? String(va).localeCompare(String(vb), langue)
        : String(vb).localeCompare(String(va), langue);
    });
  }, [filtres, cleTri, sensTri, columns, langue]);

  const totalPages = Math.max(1, Math.ceil(tries.length / pageSize));
  const pageSure = Math.min(page, totalPages);
  const lignesPage = tries.slice((pageSure - 1) * pageSize, pageSure * pageSize);

  const basculerTri = (cle: string) => {
    if (cleTri === cle) {
      setSensTri((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setCleTri(cle);
      setSensTri('asc');
    }
  };

  const basculerToutSurPage = () => {
    const suivant = new Set(selection);
    const toutCoche = lignesPage.length > 0 && lignesPage.every((r) => suivant.has(r.id));
    if (toutCoche) {
      lignesPage.forEach((r) => suivant.delete(r.id));
    } else {
      lignesPage.forEach((r) => suivant.add(r.id));
    }
    setSelection(suivant);
  };

  const basculerUneLigne = (id: string) => {
    const suivant = new Set(selection);
    if (suivant.has(id)) suivant.delete(id);
    else suivant.add(id);
    setSelection(suivant);
  };

  const aPiedTableau = columns.some((c) => c.footerSum);

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
      {(searchFilter || (selection.size > 0 && bulkActions)) && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/60">
          {searchFilter ? (
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={requete}
                onChange={(e) => {
                  setRequete(e.target.value);
                  setPage(1);
                }}
                placeholder={placeholderRecherche}
                className="w-full pl-9 pr-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          ) : (
            <div />
          )}

          {selection.size > 0 && bulkActions ? (
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                {t('communs.selectionnes', undefined, { count: selection.size })}
              </span>
              {bulkActions(Array.from(selection), () => setSelection(new Set()))}
            </div>
          ) : (
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {t(tries.length > 1 ? 'communs.lignePluriel' : 'communs.ligneSingulier', undefined, { count: tries.length })}
            </div>
          )}
        </div>
      )}

      {lignesPage.length === 0 ? (
        <div className="py-12 px-6 text-center">
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">{titreVide}</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{descVide}</p>
          {emptyAction && <div className="mt-4">{emptyAction}</div>}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-semibold text-slate-600 dark:text-slate-400">
                {selectable && (
                  <th className="w-10 px-3 py-2.5 text-center">
                    <input
                      type="checkbox"
                      aria-label={dict.communs.toutSelectionner}
                      checked={lignesPage.length > 0 && lignesPage.every((r) => selection.has(r.id))}
                      onChange={basculerToutSurPage}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                  </th>
                )}
                {columns.map((col) => (
                  <th
                    key={col.key}
                    className={`px-3 py-2.5 whitespace-nowrap ${
                      col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                    } ${col.widthClass || ''}`}
                  >
                    {col.sortValue ? (
                      <button
                        type="button"
                        onClick={() => basculerTri(col.key)}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                      >
                        <span>{col.header}</span>
                        {cleTri === col.key ? (
                          sensTri === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-40" />
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {lignesPage.map((ligne) => (
                <tr
                  key={ligne.id}
                  onClick={onRowClick ? () => onRowClick(ligne) : undefined}
                  className={`transition-colors ${
                    onRowClick ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50' : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/30'
                  }`}
                >
                  {selectable && (
                    <td className="px-3 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={dict.communs.selectionnerLigne}
                        checked={selection.has(ligne.id)}
                        onChange={() => basculerUneLigne(ligne.id)}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                    </td>
                  )}
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-3 py-2.5 ${
                        col.align === 'right'
                          ? 'text-right font-mono tabular-nums'
                          : col.align === 'center'
                            ? 'text-center'
                            : 'text-left'
                      }`}
                    >
                      {col.render(ligne)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {aPiedTableau && (
              <tfoot>
                <tr className="border-t-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold text-xs">
                  {selectable && <td className="px-3 py-2.5" />}
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-3 py-2.5 ${
                        col.align === 'right' ? 'text-right font-mono tabular-nums' : col.align === 'center' ? 'text-center' : 'text-left'
                      }`}
                    >
                      {col.footerSum ? col.footerSum() : ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
          <span className="tabular-nums">
            {t('communs.pagination', undefined, { page: pageSure, total: totalPages, count: tries.length })}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={pageSure <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label={dict.communs.pagePrecedente}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={pageSure >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-1.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label={dict.communs.pageSuivante}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function Modale({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-3xl',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}) {
  const { dict } = utiliserTraduction();
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/60 backdrop-blur-[2px] overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`w-full ${maxWidthClass} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden my-auto`}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">{title}</h2>
            {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label={dict.actions.fermer}
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 max-h-[82vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function ConteneurNotifications() {
  const { dict } = utiliserTraduction();
  const notifications = utiliserMagasinApplication((s) => s.toasts);
  const fermerNotification = utiliserMagasinApplication((s) => s.fermerNotification);
  const annulerDerniereAction = utiliserMagasinApplication((s) => s.annulerDerniereAction);
  const instantaneAnnulation = utiliserMagasinApplication((s) => s.undoSnapshot);

  if (notifications.length === 0) return null;

  return (
    <div className="fixed bottom-20 md:bottom-5 right-4 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none">
      {notifications.map((t) => (
        <div
          key={t.id}
          className="pointer-events-auto flex items-start gap-3 p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg"
        >
          {t.variant === 'succes' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          ) : t.variant === 'erreur' ? (
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          ) : (
            <Info className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.title}</div>
            {t.description && (
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{t.description}</div>
            )}
            {t.canUndo && instantaneAnnulation && (
              <button
                type="button"
                onClick={() => {
                  annulerDerniereAction();
                  fermerNotification(t.id);
                }}
                className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {dict.actions.annulerAction}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => fermerNotification(t.id)}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            aria-label={dict.communs.fermerNotification}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function Carte({
  title,
  subtitle,
  action,
  children,
  className = '',
}: {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg ${className}`}
    >
      {(title || action) && (
        <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            {title && <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h2>}
            {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function BoutonPrincipal({
  children,
  onClick,
  type = 'button',
  disabled = false,
  className = '',
}: {
  children: React.ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${className}`}
    >
      {children}
    </button>
  );
}

export function BoutonSecondaire({
  children,
  onClick,
  type = 'button',
  disabled = false,
  className = '',
}: {
  children: React.ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${className}`}
    >
      {children}
    </button>
  );
}

export function AvatarUtilisateur({
  name,
  avatarDataUrl,
  size = 'sm',
  className = '',
}: {
  name: string;
  avatarDataUrl?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}) {
  const { t } = utiliserTraduction();
  const [erreurImage, setErreurImage] = useState(false);

  useEffect(() => {
    setErreurImage(false);
  }, [avatarDataUrl]);

  const initiales = useMemo(() => {
    const mots = name.trim().split(/\s+/).filter(Boolean);
    if (mots.length === 0) return 'U';
    if (mots.length === 1) return mots[0].slice(0, 2).toUpperCase();
    return `${mots[0][0]}${mots[mots.length - 1][0]}`.toUpperCase();
  }, [name]);

  const tailleClasse =
    size === 'xs'
      ? 'w-6 h-6 text-[10px]'
      : size === 'sm'
        ? 'w-8 h-8 text-xs'
        : size === 'md'
          ? 'w-10 h-10 text-sm'
          : size === 'lg'
            ? 'w-14 h-14 text-base'
            : 'w-24 h-24 text-2xl';

  if (avatarDataUrl && !erreurImage) {
    return (
      <img
        src={avatarDataUrl}
        alt={t('communs.photoProfilDe', undefined, { name })}
        referrerPolicy="no-referrer"
        onError={() => setErreurImage(true)}
        className={`${tailleClasse} rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 ${className}`}
      />
    );
  }

  return (
    <div
      aria-label={t('communs.initialesDe', undefined, { name })}
      className={`${tailleClasse} rounded-full bg-emerald-600 text-white font-display font-bold flex items-center justify-center shrink-0 select-none ${className}`}
    >
      {initiales}
    </div>
  );
}

export { Clock };
