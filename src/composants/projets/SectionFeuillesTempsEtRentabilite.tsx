// ============================================================================
// EXTENSIONS PROJETS : FEUILLE DE TEMPS HEBDOMADAIRE (LUN–DIM), TÂCHES &
// RENTABILITÉ RÉELLE PAR PROJET (ANALYTIQUE)
// ============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Calendar, CheckCircle2, FileText, FolderPlus, Plus } from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { calculerRentabiliteProjet } from '../../moteur/moteurAvance';
import { utiliserTraduction } from '../../traductions';
import type { Projet } from '../../types/comptabilite';
import {
  dateDuJourDansFuseau,
  formaterDateFr,
  formaterMontant,
  formaterMontantCompact,
  pourcentageDeCentimes,
} from '../../utilitaires/monnaie';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  Modale,
} from '../interface/ComposantsCommuns';

function ajouterJoursIso(dateIso: string, jours: number): string {
  const [a, m, j] = dateIso.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(a, (m || 1) - 1, (j || 1) + jours));
  return dt.toISOString().slice(0, 10);
}

function obtenirLundiSemaine(dateIso: string): string {
  const [a, m, j] = dateIso.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(a, (m || 1) - 1, j || 1));
  const jour = dt.getUTCDay(); // 0 = dim, 1 = lun
  const diff = jour === 0 ? -6 : 1 - jour;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

const HEURES_VIDES = () => ['0', '0', '0', '0', '0', '0', '0'];

// ----------------------------------------------------------------------------
// 1. FEUILLE DE TEMPS HEBDOMADAIRE (GRILLE LUNDI → DIMANCHE)
// ----------------------------------------------------------------------------
export function CarteFeuilleTempsHebdo() {
  const { dict } = utiliserTraduction();
  const fDict = dict.feuillesTempsEtRentabilite;
  const { obtenirEntrepriseActive, enregistrerFeuilleTempsHebdo } = utiliserMagasinApplication();
  const entreprise = obtenirEntrepriseActive();

  const [employeId, setEmployeId] = useState(entreprise.employees[0]?.id || '');
  const [debutSemaine, setDebutSemaine] = useState(() =>
    obtenirLundiSemaine(dateDuJourDansFuseau(entreprise.settings.timezone))
  );
  const [lignes, setLignes] = useState([
    {
      projectId: entreprise.projects[0]?.id || '',
      description: '',
      isBillable: true,
      hours: HEURES_VIDES(),
    },
  ]);
  const [erreurFeuille, setErreurFeuille] = useState<string | null>(null);
  const [enregistrementEnCours, setEnregistrementEnCours] = useState(false);

  // Synchroniser automatiquement le collaborateur et les projets des lignes
  useEffect(() => {
    if (entreprise.employees.length === 0) {
      if (employeId !== '') setEmployeId('');
    } else if (!entreprise.employees.some((e) => e.id === employeId)) {
      setEmployeId(entreprise.employees[0].id);
    }
  }, [entreprise.employees, employeId]);

  useEffect(() => {
    const premierProjet = entreprise.projects[0]?.id || '';
    const idsProjets = new Set(entreprise.projects.map((p) => p.id));
    setLignes((prev) => {
      let change = false;
      const next = prev.map((l) => {
        if (l.projectId && idsProjets.has(l.projectId)) return l;
        if (l.projectId === premierProjet) return l;
        change = true;
        return { ...l, projectId: premierProjet };
      });
      return change ? next : prev;
    });
  }, [entreprise.projects]);

  const datesSemaine = useMemo(
    () =>
      fDict.joursSemaine.map((label, idx) => ({
        label,
        iso: ajouterJoursIso(debutSemaine, idx),
      })),
    [debutSemaine, fDict.joursSemaine]
  );

  const totalGeneralHeures = useMemo(
    () =>
      lignes.reduce(
        (acc, l) => acc + l.hours.reduce((s, v) => s + Math.max(0, parseFloat(v) || 0), 0),
        0
      ),
    [lignes]
  );

  const gererEnregistrement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (enregistrementEnCours) return;
    setErreurFeuille(null);

    if (!employeId || !entreprise.employees.some((emp) => emp.id === employeId)) {
      setErreurFeuille('Sélectionnez un collaborateur valide avant d’enregistrer la semaine.');
      return;
    }

    const lignesAEnregistrer = lignes
      .map((ligne) => {
        const entries = datesSemaine
          .map((d, idx) => ({
            date: d.iso,
            hours: parseFloat(ligne.hours[idx]) || 0,
            description: ligne.description.trim() || fDict.feuilleHebdoFallback,
            isBillable: ligne.isBillable,
          }))
          .filter((en) => en.hours > 0);
        return { ligne, entries };
      })
      .filter((item) => item.entries.length > 0);

    if (lignesAEnregistrer.length === 0) {
      setErreurFeuille('Saisissez au moins une journée avec des heures (> 0) avant d’enregistrer.');
      return;
    }
    if (lignesAEnregistrer.some((item) => !item.ligne.projectId)) {
      setErreurFeuille('Sélectionnez un projet pour chaque ligne contenant des heures.');
      return;
    }

    setEnregistrementEnCours(true);
    try {
      for (const item of lignesAEnregistrer) {
        const res = await enregistrerFeuilleTempsHebdo({
          projectId: item.ligne.projectId,
          employeeId: employeId,
          entries: item.entries,
        });
        if (!res.ok) {
          setErreurFeuille(
            res.error || "Impossible d'enregistrer la feuille de temps sur le serveur."
          );
          return;
        }
      }
      // Réinitialiser les compteurs à 0 uniquement après confirmation serveur
      setLignes((prev) => prev.map((l) => ({ ...l, hours: HEURES_VIDES() })));
    } finally {
      setEnregistrementEnCours(false);
    }
  };

  return (
    <Carte title={fDict.feuilleTitre} subtitle={fDict.feuilleSousTitre}>
      <form onSubmit={gererEnregistrement} className="space-y-3 text-xs">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block font-semibold mb-1">{fDict.collaborateurLabel}</label>
              <select
                value={employeId}
                onChange={(e) => {
                  setEmployeId(e.target.value);
                  setErreurFeuille(null);
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {entreprise.employees.length === 0 ? (
                  <option value="">Aucun collaborateur</option>
                ) : (
                  entreprise.employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.firstName} {e.lastName}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">{fDict.semaineDuLabel}</label>
              <input
                type="date"
                value={debutSemaine}
                onChange={(e) => setDebutSemaine(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="font-mono text-xs text-slate-600 dark:text-slate-300">
            Total semaine : <strong>{totalGeneralHeures.toFixed(1)} h</strong>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="px-2 py-2 text-left min-w-[160px]">{fDict.colProjet}</th>
                <th className="px-2 py-2 text-left min-w-[150px]">{fDict.colTacheMotif}</th>
                {datesSemaine.map((d) => (
                  <th key={d.iso} className="px-1.5 py-2 text-center w-14">
                    <div>{d.label}</div>
                    <div className="text-[10px] font-mono font-normal">
                      {d.iso.slice(8)}/{d.iso.slice(5, 7)}
                    </div>
                  </th>
                ))}
                <th className="px-2 py-2 text-center">{fDict.colFact}</th>
                <th className="px-2 py-2 text-right">{fDict.colTotal}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {lignes.map((r, rIdx) => {
                const sommeLigne = r.hours.reduce(
                  (s, v) => s + Math.max(0, parseFloat(v) || 0),
                  0
                );
                return (
                  <tr key={rIdx}>
                    <td className="p-1.5">
                      <select
                        value={r.projectId}
                        onChange={(e) =>
                          setLignes((prev) =>
                            prev.map((x, i) =>
                              i === rIdx ? { ...x, projectId: e.target.value } : x
                            )
                          )
                        }
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        {entreprise.projects.length === 0 ? (
                          <option value="">Aucun projet</option>
                        ) : (
                          entreprise.projects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.code} · {p.name}
                            </option>
                          ))
                        )}
                      </select>
                    </td>
                    <td className="p-1.5">
                      <input
                        value={r.description}
                        placeholder={fDict.descriptionLigneDefaut}
                        onChange={(e) =>
                          setLignes((prev) =>
                            prev.map((x, i) =>
                              i === rIdx ? { ...x, description: e.target.value } : x
                            )
                          )
                        }
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </td>
                    {r.hours.map((val, dIdx) => (
                      <td key={dIdx} className="p-1">
                        <input
                          type="number"
                          min="0"
                          max="24"
                          step="0.25"
                          value={val}
                          onChange={(e) => {
                            setErreurFeuille(null);
                            setLignes((prev) =>
                              prev.map((x, i) =>
                                i === rIdx
                                  ? {
                                      ...x,
                                      hours: x.hours.map((h, j) =>
                                        j === dIdx ? e.target.value : h
                                      ),
                                    }
                                  : x
                              )
                            );
                          }}
                          className="w-12 px-1 py-1 text-center font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </td>
                    ))}
                    <td className="p-1.5 text-center">
                      <input
                        type="checkbox"
                        checked={r.isBillable}
                        onChange={(e) =>
                          setLignes((prev) =>
                            prev.map((x, i) =>
                              i === rIdx ? { ...x, isBillable: e.target.checked } : x
                            )
                          )
                        }
                      />
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono font-bold">
                      {sommeLigne.toFixed(1)} h
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {erreurFeuille && (
          <div
            role="alert"
            className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300"
          >
            {erreurFeuille}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <BoutonSecondaire
            onClick={() =>
              setLignes((prev) => [
                ...prev,
                {
                  projectId: entreprise.projects[0]?.id || '',
                  description: '',
                  isBillable: true,
                  hours: HEURES_VIDES(),
                },
              ])
            }
          >
            <Plus className="w-3.5 h-3.5" /> {fDict.ajouterLigneProjet}
          </BoutonSecondaire>
          <BoutonPrincipal
            type="submit"
            disabled={
              enregistrementEnCours ||
              entreprise.projects.length === 0 ||
              entreprise.employees.length === 0
            }
          >
            <Calendar className="w-3.5 h-3.5" />{' '}
            {enregistrementEnCours ? 'Enregistrement…' : fDict.enregistrerSemaine}
          </BoutonPrincipal>
        </div>
      </form>
    </Carte>
  );
}

// ----------------------------------------------------------------------------
// 2. RENTABILITÉ RÉELLE PAR PROJET + GESTION DES TÂCHES + FACTURATION CONFIRMÉE
// ----------------------------------------------------------------------------
export function SectionRentabiliteProjets({
  onCreerProjet,
}: {
  onCreerProjet?: () => void;
}) {
  const { dict, t } = utiliserTraduction();
  const fDict = dict.feuillesTempsEtRentabilite;
  const { obtenirEntrepriseActive, facturerTempsEnFacture, ajouterTacheProjet, definirRoute } =
    utiliserMagasinApplication();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';

  const [modaleTacheProj, setModaleTacheProj] = useState<Projet | null>(null);
  const [titreTache, setTitreTache] = useState('');
  const [responsableTache, setResponsableTache] = useState(
    entreprise.employees[0]?.firstName || fDict.equipeDefaut
  );
  const [heuresTache, setHeuresTache] = useState('8');
  const [erreurTache, setErreurTache] = useState<string | null>(null);
  const [tacheEnCours, setTacheEnCours] = useState(false);

  // Modale de confirmation de facturation des heures
  const [modaleFactuProj, setModaleFactuProj] = useState<Projet | null>(null);
  const [saisiesSelectionnees, setSaisiesSelectionnees] = useState<string[]>([]);
  const [modeFacturation, setModeFacturation] = useState<'brouillon' | 'validee'>('brouillon');
  const [confirmerEmission, setConfirmerEmission] = useState(false);
  const [erreurFactu, setErreurFactu] = useState<string | null>(null);
  const [factuEnCours, setFactuEnCours] = useState(false);

  const ouvrirModaleFacturation = (proj: Projet, idsNonFactures: string[]) => {
    setModaleFactuProj(proj);
    setSaisiesSelectionnees(idsNonFactures);
    setModeFacturation('brouillon');
    setConfirmerEmission(false);
    setErreurFactu(null);
  };

  const gererAjoutTache = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modaleTacheProj || !titreTache.trim() || tacheEnCours) return;
    setErreurTache(null);
    setTacheEnCours(true);
    try {
      const res = await ajouterTacheProjet(modaleTacheProj.id, {
        title: titreTache.trim(),
        assigneeName: responsableTache.trim() || dict.paie.employes.roleDefaut,
        estimatedHours: parseFloat(heuresTache) || 8,
        loggedHours: 0,
        status: 'à_faire',
      });
      if (!res.ok) {
        setErreurTache(res.error || "Impossible d'ajouter la tâche sur le serveur.");
        return;
      }
      setTitreTache('');
      setModaleTacheProj(null);
    } finally {
      setTacheEnCours(false);
    }
  };

  const saisiesModaleFactu = useMemo(() => {
    if (!modaleFactuProj) return [];
    return entreprise.timeEntries.filter(
      (te) => te.projectId === modaleFactuProj.id && te.isBillable && !te.isBilled
    );
  }, [modaleFactuProj, entreprise.timeEntries]);

  const resumeFacturation = useMemo(() => {
    if (!modaleFactuProj) {
      return { client: undefined, taxeLabel: '0 %', tauxPct: 0, heures: 0, sousTotal: 0, taxe: 0, total: 0 };
    }
    const client = entreprise.customers.find((c) => c.id === modaleFactuProj.customerId);
    const taxeDefaut =
      (client?.defaultTaxId
        ? entreprise.taxRates.find((tr) => tr.id === client.defaultTaxId && tr.isActive)
        : undefined) ||
      entreprise.taxRates.find(
        (tr) =>
          tr.isActive &&
          (tr.scope === 'ventes' || tr.scope === 'les_deux') &&
          tr.ratePercent === 0
      ) ||
      entreprise.taxRates.find(
        (tr) => tr.isActive && (tr.scope === 'ventes' || tr.scope === 'les_deux')
      );
    const tauxPct = taxeDefaut?.ratePercent ?? 0;
    const setIds = new Set(saisiesSelectionnees);
    const choisies = saisiesModaleFactu.filter((te) => setIds.has(te.id));
    const heures = choisies.reduce((s, te) => s + te.hours, 0);
    const sousTotal = choisies.reduce((s, te) => s + Math.round(te.hours * te.hourlyRateCents), 0);
    const taxe =
      tauxPct > 0
        ? choisies.reduce(
            (s, te) => s + pourcentageDeCentimes(Math.round(te.hours * te.hourlyRateCents), tauxPct),
            0
          )
        : 0;
    return {
      client,
      taxeLabel: taxeDefaut ? `${taxeDefaut.name} (${tauxPct} %)` : '0 % (exonéré)',
      tauxPct,
      heures,
      sousTotal,
      taxe,
      total: sousTotal + taxe,
    };
  }, [modaleFactuProj, entreprise.customers, entreprise.taxRates, saisiesModaleFactu, saisiesSelectionnees]);

  const confirmerFacturation = async () => {
    if (!modaleFactuProj || factuEnCours) return;
    if (saisiesSelectionnees.length === 0) {
      setErreurFactu('Sélectionnez au moins une saisie de temps à facturer.');
      return;
    }
    if (modeFacturation === 'validee' && !confirmerEmission) {
      setErreurFactu('Cochez la confirmation avant d’émettre une facture comptabilisée.');
      return;
    }
    setErreurFactu(null);
    setFactuEnCours(true);
    try {
      const res = await facturerTempsEnFacture(modaleFactuProj.id, saisiesSelectionnees, {
        mode: modeFacturation,
      });
      if (!res.ok) {
        setErreurFactu(res.error || 'La facturation a échoué. Aucune facture n’a été créée.');
        return;
      }
      setModaleFactuProj(null);
      definirRoute('ventes', 'factures');
    } finally {
      setFactuEnCours(false);
    }
  };

  if (entreprise.projects.length === 0) {
    return (
      <Carte>
        <div className="py-8 text-center space-y-3 text-xs">
          <div className="text-slate-500">
            Aucun projet enregistré dans ce dossier. Créez un projet pour suivre les heures, les
            tâches et la rentabilité.
          </div>
          {onCreerProjet && (
            <div className="flex justify-center">
              <BoutonPrincipal onClick={onCreerProjet}>
                <FolderPlus className="w-3.5 h-3.5" /> Créer un projet
              </BoutonPrincipal>
            </div>
          )}
        </div>
      </Carte>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {entreprise.projects.map((proj) => {
        const client = entreprise.customers.find((c) => c.id === proj.customerId);
        const saisiesNonFacturees = entreprise.timeEntries.filter(
          (t) => t.projectId === proj.id && t.isBillable && !t.isBilled
        );
        const rentabilite = calculerRentabiliteProjet(
          proj,
          entreprise.salesDocuments,
          entreprise.purchaseDocuments,
          entreprise.timeEntries,
          entreprise.employees,
          entreprise.expenseClaims || []
        );

        return (
          <Carte key={proj.id}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                  {proj.code} · {formaterDateFr(proj.startDate)} → {formaterDateFr(proj.endDate)}
                </div>
                <h3 className="text-sm font-bold">{proj.name}</h3>
                <div className="text-xs text-slate-500">{client?.name || 'Client introuvable'}</div>
              </div>
              <BadgeStatut status={proj.status} />
            </div>

            <div className="mt-3">
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-500">
                  {t('feuillesTempsEtRentabilite.avancementLabel', '', {
                    h: rentabilite.totalLoggedHours.toFixed(1),
                  })}
                </span>
                <span className="font-mono font-semibold">{proj.progressPercent} %</span>
              </div>
              <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-600"
                  style={{ width: `${proj.progressPercent}%` }}
                />
              </div>
            </div>

            {/* Rentabilité réelle */}
            <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
              <div className="min-w-0">
                <div className="text-slate-500 truncate">{fDict.factureCa}</div>
                <div
                  title={formaterMontant(rentabilite.billedRevenueCents, baseCurrency)}
                  className="font-mono tabular-nums font-semibold truncate"
                >
                  {formaterMontantCompact(rentabilite.billedRevenueCents, baseCurrency)}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-slate-500 truncate">{fDict.mainOeuvre}</div>
                <div
                  title={formaterMontant(rentabilite.laborCostCents, baseCurrency)}
                  className="font-mono tabular-nums truncate"
                >
                  {formaterMontantCompact(rentabilite.laborCostCents, baseCurrency)}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-slate-500 truncate">{fDict.achatsFrais}</div>
                <div
                  title={formaterMontant(rentabilite.directPurchaseCostCents, baseCurrency)}
                  className="font-mono tabular-nums truncate"
                >
                  {formaterMontantCompact(rentabilite.directPurchaseCostCents, baseCurrency)}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-slate-500 truncate">{fDict.margeNette}</div>
                <div
                  title={`${formaterMontant(rentabilite.actualMarginCents, baseCurrency)} (${rentabilite.marginPercent} %)`}
                  className={`font-mono tabular-nums font-bold truncate ${
                    rentabilite.actualMarginCents >= 0 ? 'text-emerald-600' : 'text-red-600'
                  }`}
                >
                  {formaterMontantCompact(rentabilite.actualMarginCents, baseCurrency)} (
                  {rentabilite.marginPercent} %)
                </div>
              </div>
            </div>

            {/* Tâches projet */}
            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-600 dark:text-slate-300">
                  {t('feuillesTempsEtRentabilite.tachesLabel', '', { n: proj.tasks.length })}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setErreurTache(null);
                    setModaleTacheProj(proj);
                  }}
                  className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
                >
                  {fDict.ajouterTacheBtn}
                </button>
              </div>
              {proj.tasks.slice(0, 4).map((tk) => (
                <div
                  key={tk.id}
                  className="flex items-center justify-between text-[11px] text-slate-500"
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <CheckCircle2
                      className={`w-3 h-3 shrink-0 ${
                        tk.status === 'terminée' ? 'text-emerald-600' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{tk.title}</span>
                  </span>
                  <span className="font-mono shrink-0 ml-2">
                    {tk.loggedHours}/{tk.estimatedHours} h
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-amber-700 dark:text-amber-400 font-mono">
                {t('feuillesTempsEtRentabilite.nonFacture', '', {
                  montant: formaterMontant(rentabilite.unbilledBillableValueCents, baseCurrency),
                })}
              </div>
              {saisiesNonFacturees.length > 0 && (
                <BoutonPrincipal
                  onClick={() =>
                    ouvrirModaleFacturation(
                      proj,
                      saisiesNonFacturees.map((u) => u.id)
                    )
                  }
                >
                  <FileText className="w-3.5 h-3.5" />{' '}
                  {t('feuillesTempsEtRentabilite.facturerSaisiesBtn', '', {
                    n: saisiesNonFacturees.length,
                  })}
                </BoutonPrincipal>
              )}
            </div>
          </Carte>
        );
      })}

      {/* Modale d'ajout de tâche */}
      {modaleTacheProj && (
        <Modale
          open={true}
          onClose={() => setModaleTacheProj(null)}
          title={t('feuillesTempsEtRentabilite.modaleTacheTitre', '', {
            nom: modaleTacheProj.name,
          })}
          maxWidthClass="max-w-md"
        >
          <form onSubmit={gererAjoutTache} className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold mb-1">{fDict.titreTacheLabel}</label>
              <input
                required
                value={titreTache}
                onChange={(e) => setTitreTache(e.target.value)}
                placeholder={fDict.titreTachePlaceholder}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold mb-1">{fDict.responsableLabel}</label>
                <input
                  value={responsableTache}
                  onChange={(e) => setResponsableTache(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{fDict.heuresEstimeesLabel}</label>
                <input
                  type="number"
                  min="1"
                  value={heuresTache}
                  onChange={(e) => setHeuresTache(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            {erreurTache && (
              <div
                role="alert"
                className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300"
              >
                {erreurTache}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setModaleTacheProj(null)}>
                {fDict.annuler}
              </BoutonSecondaire>
              <BoutonPrincipal type="submit" disabled={tacheEnCours}>
                {tacheEnCours ? 'Enregistrement…' : fDict.ajouterAuProjet}
              </BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}

      {/* Modale de confirmation avant facturation des heures */}
      {modaleFactuProj && (
        <Modale
          open={true}
          onClose={() => !factuEnCours && setModaleFactuProj(null)}
          title={`Confirmer la facturation — ${modaleFactuProj.code}`}
          maxWidthClass="max-w-xl"
        >
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div>
                <div className="font-bold text-slate-900 dark:text-slate-100">
                  {modaleFactuProj.name}
                </div>
                <div className="text-slate-500">
                  Client : <strong>{resumeFacturation.client?.name || 'Introuvable'}</strong>
                </div>
              </div>
              <div className="text-right font-mono">
                <div className="font-bold">{resumeFacturation.heures.toFixed(2)} h</div>
                <div className="text-[11px] text-slate-500">
                  {saisiesSelectionnees.length} / {saisiesModaleFactu.length} saisie(s)
                </div>
              </div>
            </div>

            {/* Sélection des saisies */}
            <div className="max-h-48 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
              {saisiesModaleFactu.map((te) => {
                const coche = saisiesSelectionnees.includes(te.id);
                const emp = entreprise.employees.find((e) => e.id === te.employeeId);
                return (
                  <label
                    key={te.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/60"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={coche}
                        onChange={(e) => {
                          setErreurFactu(null);
                          setSaisiesSelectionnees((prev) =>
                            e.target.checked
                              ? [...prev, te.id]
                              : prev.filter((id) => id !== te.id)
                          );
                        }}
                        className="rounded border-slate-300 text-emerald-600"
                      />
                      <span className="truncate">
                        <span className="font-mono text-[11px] text-slate-500">
                          {formaterDateFr(te.date)}
                        </span>{' '}
                        · <span className="font-semibold">{te.description}</span>
                        {emp && (
                          <span className="text-[11px] text-slate-400">
                            {' '}
                            ({emp.firstName} {emp.lastName})
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="font-mono shrink-0 text-right">
                      {te.hours} h ·{' '}
                      {formaterMontant(Math.round(te.hours * te.hourlyRateCents), baseCurrency)}
                    </span>
                  </label>
                );
              })}
            </div>

            {/* Récapitulatif montants */}
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1 font-mono">
              <div className="flex justify-between text-slate-600 dark:text-slate-300">
                <span>Sous-total HT</span>
                <span>{formaterMontant(resumeFacturation.sousTotal, baseCurrency)}</span>
              </div>
              <div className="flex justify-between text-slate-500">
                <span>Taxe ({resumeFacturation.taxeLabel})</span>
                <span>{formaterMontant(resumeFacturation.taxe, baseCurrency)}</span>
              </div>
              <div className="flex justify-between font-bold text-slate-900 dark:text-slate-100 pt-1 border-t border-slate-200 dark:border-slate-800">
                <span>Total TTC estimé</span>
                <span>{formaterMontant(resumeFacturation.total, baseCurrency)}</span>
              </div>
            </div>

            {/* Choix brouillon vs validée */}
            <div className="space-y-2">
              <div className="font-semibold">Statut de la facture à créer :</div>
              <label
                className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer ${
                  modeFacturation === 'brouillon'
                    ? 'border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/25'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <input
                  type="radio"
                  name="modeFacturationProjet"
                  checked={modeFacturation === 'brouillon'}
                  onChange={() => {
                    setModeFacturation('brouillon');
                    setConfirmerEmission(false);
                    setErreurFactu(null);
                  }}
                  className="mt-0.5 text-emerald-600"
                />
                <span>
                  <span className="font-semibold block">
                    Créer en brouillon (recommandé pour vérification / essai)
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Aucune écriture comptable n’est passée immédiatement ; vous pourrez relire et
                    valider la facture dans Ventes → Factures.
                  </span>
                </span>
              </label>

              <label
                className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer ${
                  modeFacturation === 'validee'
                    ? 'border-amber-500 bg-amber-50/60 dark:bg-amber-950/25'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <input
                  type="radio"
                  name="modeFacturationProjet"
                  checked={modeFacturation === 'validee'}
                  onChange={() => {
                    setModeFacturation('validee');
                    setErreurFactu(null);
                  }}
                  className="mt-0.5 text-amber-600"
                />
                <span>
                  <span className="font-semibold block">
                    Émettre et comptabiliser immédiatement
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Passe l’écriture comptable en partie double (statut « envoyée ») et scelle le
                    journal des ventes.
                  </span>
                </span>
              </label>

              {modeFacturation === 'validee' && (
                <label className="flex items-start gap-2 p-2.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-100 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmerEmission}
                    onChange={(e) => {
                      setConfirmerEmission(e.target.checked);
                      setErreurFactu(null);
                    }}
                    className="mt-0.5 rounded border-amber-400 text-amber-600"
                  />
                  <span className="flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                    <span>
                      Je confirme vouloir émettre et comptabiliser définitivement cette facture
                      pour <strong>{resumeFacturation.client?.name}</strong>.
                    </span>
                  </span>
                </label>
              )}
            </div>

            {erreurFactu && (
              <div
                role="alert"
                className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300"
              >
                {erreurFactu}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire
                onClick={() => setModaleFactuProj(null)}
                disabled={factuEnCours}
              >
                Annuler
              </BoutonSecondaire>
              <BoutonPrincipal
                onClick={() => void confirmerFacturation()}
                disabled={
                  factuEnCours ||
                  saisiesSelectionnees.length === 0 ||
                  !resumeFacturation.client ||
                  (modeFacturation === 'validee' && !confirmerEmission)
                }
              >
                <FileText className="w-3.5 h-3.5" />
                {factuEnCours
                  ? 'Enregistrement…'
                  : modeFacturation === 'validee'
                    ? 'Confirmer et comptabiliser'
                    : 'Créer le brouillon'}
              </BoutonPrincipal>
            </div>
          </div>
        </Modale>
      )}
    </div>
  );
}
