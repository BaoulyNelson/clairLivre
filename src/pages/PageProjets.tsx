// ============================================================================
// MODULE 3.8 — TEMPS, PROJETS & RENTABILITÉ
// ============================================================================

import React, { useEffect, useState } from 'react';
import { Clock, FolderPlus, Pause, Play, Plus, Trash2, UserPlus } from 'lucide-react';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  EntetePage,
  Modale,
  TableauDonnees,
} from '../composants/interface/ComposantsCommuns';
import {
  CarteFeuilleTempsHebdo,
  SectionRentabiliteProjets,
} from '../composants/projets/SectionFeuillesTempsEtRentabilite';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { identifiantSuivantMoteur } from '../moteur/moteurComptable';
import { utiliserTraduction } from '../traductions';
import type { Projet } from '../types/comptabilite';
import {
  dateDuJourDansFuseau,
  formaterDateFr,
  formaterMontant,
  versCentimes,
} from '../utilitaires/monnaie';

function ajouterJoursIso(dateIso: string, jours: number): string {
  const [a, m, j] = dateIso.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(a || 2026, (m || 1) - 1, (j || 1) + jours));
  return dt.toISOString().slice(0, 10);
}

export function PageProjets() {
  const { dict, t } = utiliserTraduction();
  const prjDict = dict.projetsPage;
  const {
    obtenirEntrepriseActive,
    ajouterProjet,
    enregistrerTempsPasse,
    basculerStatutTacheInterne,
    supprimerTacheInterne,
    definirModaleRapide,
    definirRoute,
  } = utiliserMagasinApplication();
  const company = obtenirEntrepriseActive();
  const baseCurrency = company.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(company.settings.timezone);

  const [timerRunning, setTimerRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [timerProjectId, setTimerProjectId] = useState(company.projects[0]?.id || '');
  const [timerEmployeeId, setTimerEmployeeId] = useState(company.employees[0]?.id || '');
  const [timerDesc, setTimerDesc] = useState('');
  const [manualHours, setManualHours] = useState('1');
  const [timerError, setTimerError] = useState<string | null>(null);
  const [savingTime, setSavingTime] = useState(false);

  // Modale création de projet
  const [modaleProjetOuverte, setModaleProjetOuverte] = useState(false);
  const [projCode, setProjCode] = useState('');
  const [projNom, setProjNom] = useState('');
  const [projClientId, setProjClientId] = useState(company.customers[0]?.id || '');
  const [projDebut, setProjDebut] = useState(todayIso);
  const [projFin, setProjFin] = useState(() => ajouterJoursIso(todayIso, 30));
  const [projBudgetRevenu, setProjBudgetRevenu] = useState('0');
  const [projBudgetCout, setProjBudgetCout] = useState('0');
  const [projTauxHoraire, setProjTauxHoraire] = useState('0');
  const [projStatut, setProjStatut] = useState<Projet['status']>('actif');
  const [projErreur, setProjErreur] = useState<string | null>(null);
  const [projSaving, setProjSaving] = useState(false);

  // Synchroniser automatiquement les sélecteurs lorsque les listes changent
  useEffect(() => {
    if (company.projects.length === 0) {
      if (timerProjectId !== '') setTimerProjectId('');
    } else if (!company.projects.some((p) => p.id === timerProjectId)) {
      setTimerProjectId(company.projects[0].id);
    }
  }, [company.projects, timerProjectId]);

  useEffect(() => {
    if (company.employees.length === 0) {
      if (timerEmployeeId !== '') setTimerEmployeeId('');
    } else if (!company.employees.some((e) => e.id === timerEmployeeId)) {
      setTimerEmployeeId(company.employees[0].id);
    }
  }, [company.employees, timerEmployeeId]);

  useEffect(() => {
    if (company.customers.length === 0) {
      if (projClientId !== '') setProjClientId('');
    } else if (!company.customers.some((c) => c.id === projClientId)) {
      setProjClientId(company.customers[0].id);
    }
  }, [company.customers, projClientId]);

  useEffect(() => {
    if (!timerRunning) return;
    const id = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [timerRunning]);

  const ouvrirModaleNouveauProjet = () => {
    const seq = String(company.projects.length + 1).padStart(3, '0');
    setProjCode(`PRJ-${todayIso.slice(0, 4)}-${seq}`);
    setProjNom('');
    setProjClientId(company.customers[0]?.id || '');
    setProjDebut(todayIso);
    setProjFin(ajouterJoursIso(todayIso, 30));
    setProjBudgetRevenu('0');
    setProjBudgetCout('0');
    setProjTauxHoraire('0');
    setProjStatut('actif');
    setProjErreur(null);
    setModaleProjetOuverte(true);
  };

  const gererCreationProjet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (projSaving) return;
    setProjErreur(null);

    if (!projCode.trim() || !projNom.trim()) {
      setProjErreur('Le code et le nom du projet sont obligatoires.');
      return;
    }
    if (!projClientId) {
      setProjErreur('Sélectionnez ou créez d’abord un client pour ce projet.');
      return;
    }
    if (!projDebut || !projFin || projFin < projDebut) {
      setProjErreur('La date de fin doit être postérieure ou égale à la date de début.');
      return;
    }
    const budRev = Number(projBudgetRevenu || 0);
    const budCout = Number(projBudgetCout || 0);
    const tauxH = Number(projTauxHoraire || 0);
    if (
      !Number.isFinite(budRev) ||
      budRev < 0 ||
      !Number.isFinite(budCout) ||
      budCout < 0 ||
      !Number.isFinite(tauxH) ||
      tauxH < 0
    ) {
      setProjErreur('Les budgets et le taux horaire doivent être des nombres positifs ou nuls.');
      return;
    }

    setProjSaving(true);
    try {
      const nouveau: Projet = {
        id: identifiantSuivantMoteur('prj'),
        code: projCode.trim().toUpperCase(),
        name: projNom.trim(),
        customerId: projClientId,
        startDate: projDebut,
        endDate: projFin,
        budgetRevenueCents: versCentimes(budRev, baseCurrency),
        budgetCostCents: versCentimes(budCout, baseCurrency),
        hourlyRateCents: versCentimes(tauxH, baseCurrency),
        status: projStatut,
        progressPercent: 0,
        tasks: [],
      };
      const res = await ajouterProjet(nouveau);
      if (!res.ok) {
        setProjErreur(res.error || "Impossible d'enregistrer le projet sur le serveur.");
        return;
      }
      if (res.project) {
        setTimerProjectId(res.project.id);
      }
      setModaleProjetOuverte(false);
    } finally {
      setProjSaving(false);
    }
  };

  const validerSelectionTemps = (): string | null => {
    if (!timerProjectId || !company.projects.some((p) => p.id === timerProjectId)) {
      return 'Créez et sélectionnez d’abord un projet valide.';
    }
    if (!timerEmployeeId || !company.employees.some((e) => e.id === timerEmployeeId)) {
      return 'Créez et sélectionnez d’abord un collaborateur (module Paie).';
    }
    return null;
  };

  const demarrerTimer = () => {
    const err = validerSelectionTemps();
    if (err) {
      setTimerError(err);
      return;
    }
    setTimerError(null);
    setTimerRunning(true);
  };

  const stopAndLogTimer = async () => {
    setTimerRunning(false);
    const err = validerSelectionTemps();
    if (err) {
      setTimerError(err);
      return;
    }
    const hrs = Math.max(0.25, Number((elapsedSec / 3600).toFixed(2)));
    const proj = company.projects.find((p) => p.id === timerProjectId)!;
    setTimerError(null);
    setSavingTime(true);
    try {
      const res = await enregistrerTempsPasse({
        projectId: proj.id,
        employeeId: timerEmployeeId,
        date: todayIso,
        hours: hrs,
        hourlyRateCents: proj.hourlyRateCents,
        description: timerDesc.trim() || prjDict.tempsChronometre,
        isBillable: true,
        isBilled: false,
      });
      if (!res.ok) {
        setTimerError(res.error || "Impossible d'enregistrer le temps chronométré.");
        return;
      }
      setElapsedSec(0);
    } finally {
      setSavingTime(false);
    }
  };

  const ajouterHeuresManuelles = async () => {
    const err = validerSelectionTemps();
    if (err) {
      setTimerError(err);
      return;
    }
    const hrs = parseFloat(manualHours);
    if (!Number.isFinite(hrs) || hrs <= 0) {
      setTimerError('Saisissez un nombre d’heures strictement supérieur à 0.');
      return;
    }
    const proj = company.projects.find((p) => p.id === timerProjectId)!;
    setTimerError(null);
    setSavingTime(true);
    try {
      const res = await enregistrerTempsPasse({
        projectId: proj.id,
        employeeId: timerEmployeeId,
        date: todayIso,
        hours: hrs,
        hourlyRateCents: proj.hourlyRateCents,
        description: timerDesc.trim() || prjDict.tempsChronometre,
        isBillable: true,
        isBilled: false,
      });
      if (!res.ok) {
        setTimerError(res.error || "Impossible d'enregistrer ces heures sur le serveur.");
      }
    } finally {
      setSavingTime(false);
    }
  };

  const preRequisManquants = company.projects.length === 0 || company.employees.length === 0;

  return (
    <div className="space-y-6">
      <EntetePage
        title={prjDict.titre}
        subtitle={prjDict.sousTitre}
        actions={
          <BoutonPrincipal onClick={ouvrirModaleNouveauProjet}>
            <FolderPlus className="w-4 h-4" /> Nouveau projet
          </BoutonPrincipal>
        }
      />

      {preRequisManquants && (
        <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-100">
          <div>
            {company.projects.length === 0 && company.employees.length === 0
              ? 'Aucun projet ni collaborateur enregistré. Créez un projet (associé à un client) et un collaborateur pour suivre vos heures.'
              : company.projects.length === 0
                ? 'Aucun projet enregistré. Créez votre premier projet pour activer le chronomètre et la feuille hebdomadaire.'
                : 'Aucun collaborateur enregistré. Ajoutez un employé dans le module Paie pour imputer vos saisies de temps.'}
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {company.projects.length === 0 && (
              <BoutonPrincipal onClick={ouvrirModaleNouveauProjet}>
                <Plus className="w-3.5 h-3.5" /> Créer un projet
              </BoutonPrincipal>
            )}
            {company.employees.length === 0 && (
              <BoutonSecondaire onClick={() => definirRoute('paie')}>
                <UserPlus className="w-3.5 h-3.5" /> Ajouter un collaborateur
              </BoutonSecondaire>
            )}
          </div>
        </div>
      )}

      {/* Chronomètre en direct + saisie rapide */}
      <Carte title={prjDict.carteChronoTitre}>
        <div className="space-y-3 text-xs">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
              <select
                aria-label="Projet du chronomètre"
                value={timerProjectId}
                onChange={(e) => {
                  setTimerProjectId(e.target.value);
                  setTimerError(null);
                }}
                className="w-full sm:w-auto max-w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {company.projects.length === 0 ? (
                  <option value="">Aucun projet disponible</option>
                ) : (
                  company.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))
                )}
              </select>
              <select
                aria-label="Collaborateur du chronomètre"
                value={timerEmployeeId}
                onChange={(e) => {
                  setTimerEmployeeId(e.target.value);
                  setTimerError(null);
                }}
                className="w-full sm:w-auto max-w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {company.employees.length === 0 ? (
                  <option value="">Aucun collaborateur disponible</option>
                ) : (
                  company.employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.firstName} {emp.lastName}
                    </option>
                  ))
                )}
              </select>
              <input
                type="text"
                value={timerDesc}
                onChange={(e) => setTimerDesc(e.target.value)}
                placeholder={prjDict.placeholderTache}
                className="flex-1 min-w-[160px] w-full sm:w-auto px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <div
                className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono font-bold text-sm tabular-nums flex items-center gap-1.5"
                title="Enregistrement minimal : 0,25 h (15 min)"
              >
                <Clock className="w-4 h-4 text-emerald-600" />
                {String(Math.floor(elapsedSec / 3600)).padStart(2, '0')}:
                {String(Math.floor((elapsedSec % 3600) / 60)).padStart(2, '0')}:
                {String(elapsedSec % 60).padStart(2, '0')}
              </div>
              {!timerRunning ? (
                <BoutonPrincipal onClick={demarrerTimer} disabled={savingTime || preRequisManquants}>
                  <Play className="w-3.5 h-3.5" /> {prjDict.demarrer}
                </BoutonPrincipal>
              ) : (
                <BoutonSecondaire onClick={() => void stopAndLogTimer()} disabled={savingTime}>
                  <Pause className="w-3.5 h-3.5" />{' '}
                  {savingTime ? 'Enregistrement…' : prjDict.arreterEnregistrer}
                </BoutonSecondaire>
              )}
              <div className="flex items-center gap-1.5 sm:border-l sm:border-slate-200 sm:dark:border-slate-700 sm:pl-3">
                <input
                  type="number"
                  min="0.25"
                  max="24"
                  step="0.25"
                  value={manualHours}
                  onChange={(e) => setManualHours(e.target.value)}
                  className="w-16 px-2 py-1.5 font-mono tabular-nums rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <BoutonSecondaire
                  onClick={() => void ajouterHeuresManuelles()}
                  disabled={savingTime || preRequisManquants}
                >
                  {prjDict.ajouterHeures}
                </BoutonSecondaire>
              </div>
            </div>
          </div>

          <div className="text-[11px] text-slate-500">
            Le chronomètre enregistre un minimum de <strong>0,25 h</strong> (15 min) lors de l’arrêt.
          </div>

          {timerError && (
            <div
              role="alert"
              className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300"
            >
              {timerError}
            </div>
          )}
        </div>
      </Carte>

      {/* Feuille de temps hebdomadaire (Lundi -> Dimanche) */}
      <CarteFeuilleTempsHebdo />

      {/* Rentabilité réelle Job Costing & gestion des tâches */}
      <SectionRentabiliteProjets onCreerProjet={ouvrirModaleNouveauProjet} />

      {/* Feuille de temps */}
      <TableauDonnees
        data={company.timeEntries}
        columns={[
          {
            key: 'date',
            header: prjDict.colDate,
            render: (te) => <span className="font-mono text-xs">{formaterDateFr(te.date)}</span>,
          },
          {
            key: 'proj',
            header: prjDict.colProjet,
            render: (te) => (
              <span className="text-xs font-semibold">
                {company.projects.find((p) => p.id === te.projectId)?.name || '—'}
              </span>
            ),
          },
          {
            key: 'emp',
            header: 'Collaborateur',
            render: (te) => {
              const emp = company.employees.find((e) => e.id === te.employeeId);
              return (
                <span className="text-xs text-slate-600 dark:text-slate-300">
                  {emp ? `${emp.firstName} ${emp.lastName}` : '—'}
                </span>
              );
            },
          },
          {
            key: 'desc',
            header: prjDict.colDescription,
            render: (te) => <span className="text-xs">{te.description}</span>,
          },
          {
            key: 'hrs',
            header: prjDict.colHeures,
            align: 'right',
            render: (te) => (
              <span className="font-mono text-xs font-bold">
                {t('projetsPage.heuresSuffixe', '', { h: te.hours })}
              </span>
            ),
          },
          {
            key: 'val',
            header: prjDict.colValeurFacturable,
            align: 'right',
            render: (te) => (
              <span className="text-xs">
                {formaterMontant(Math.round(te.hours * te.hourlyRateCents), baseCurrency)}
              </span>
            ),
          },
          {
            key: 'st',
            header: prjDict.colStatut,
            render: (te) => <BadgeStatut status={te.isBilled ? 'payée' : 'à_catégoriser'} />,
          },
        ]}
      />

      {/* Tâches internes d'équipe */}
      <Carte
        title={prjDict.tachesTitre}
        subtitle={prjDict.tachesSousTitre}
        action={
          <BoutonPrincipal onClick={() => definirModaleRapide('internal_task')}>
            <Plus className="w-3.5 h-3.5" /> {prjDict.nouvelleTacheBtn}
          </BoutonPrincipal>
        }
      >
        {(company.internalTasks || []).length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500">{prjDict.aucuneTache}</div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {(company.internalTasks || []).map((tk) => (
              <div
                key={tk.id}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div
                    className={`font-semibold ${
                      tk.status === 'terminée' ? 'line-through text-slate-400' : ''
                    }`}
                  >
                    {tk.title}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {t('projetsPage.responsableEcheance', '', {
                      nom: tk.assigneeName,
                      date: formaterDateFr(tk.dueDate),
                    })}
                    {tk.description ? ` · ${tk.description}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <BadgeStatut status={tk.priority} />
                  <button
                    type="button"
                    onClick={() => basculerStatutTacheInterne(tk.id)}
                    className="cursor-pointer"
                    title={prjDict.cliquerStatutTitre}
                  >
                    <BadgeStatut status={tk.status} />
                  </button>
                  <button
                    type="button"
                    onClick={() => supprimerTacheInterne(tk.id)}
                    className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                    aria-label={prjDict.supprimerTacheAria}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Carte>

      {/* Modale de création de projet */}
      <Modale
        open={modaleProjetOuverte}
        onClose={() => setModaleProjetOuverte(false)}
        title="Nouveau projet"
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={gererCreationProjet} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="prj-code" className="block font-semibold mb-1">
                Code *
              </label>
              <input
                id="prj-code"
                required
                value={projCode}
                onChange={(e) => setProjCode(e.target.value)}
                placeholder="PRJ-2026-001"
                className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="prj-nom" className="block font-semibold mb-1">
                Nom du projet *
              </label>
              <input
                id="prj-nom"
                required
                value={projNom}
                onChange={(e) => setProjNom(e.target.value)}
                placeholder="Audit annuel, refonte site web…"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="prj-client" className="font-semibold">
                  Client *
                </label>
                <button
                  type="button"
                  onClick={() => definirModaleRapide('customer')}
                  className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  + Nouveau client
                </button>
              </div>
              <select
                id="prj-client"
                required
                value={projClientId}
                onChange={(e) => setProjClientId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {company.customers.length === 0 ? (
                  <option value="">Aucun client — créez-en un d’abord</option>
                ) : (
                  company.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label htmlFor="prj-statut" className="block font-semibold mb-1">
                Statut *
              </label>
              <select
                id="prj-statut"
                value={projStatut}
                onChange={(e) => setProjStatut(e.target.value as Projet['status'])}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="actif">Actif</option>
                <option value="en_pause">En pause</option>
                <option value="terminé">Terminé</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="prj-debut" className="block font-semibold mb-1">
                Date de début *
              </label>
              <input
                id="prj-debut"
                type="date"
                required
                value={projDebut}
                onChange={(e) => setProjDebut(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="prj-fin" className="block font-semibold mb-1">
                Date de fin *
              </label>
              <input
                id="prj-fin"
                type="date"
                required
                min={projDebut}
                value={projFin}
                onChange={(e) => setProjFin(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="prj-bud-rev" className="block font-semibold mb-1">
                Budget revenus ({baseCurrency})
              </label>
              <input
                id="prj-bud-rev"
                type="number"
                min="0"
                step="0.01"
                value={projBudgetRevenu}
                onChange={(e) => setProjBudgetRevenu(e.target.value)}
                className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="prj-bud-cout" className="block font-semibold mb-1">
                Budget coûts ({baseCurrency})
              </label>
              <input
                id="prj-bud-cout"
                type="number"
                min="0"
                step="0.01"
                value={projBudgetCout}
                onChange={(e) => setProjBudgetCout(e.target.value)}
                className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="prj-taux" className="block font-semibold mb-1">
                Taux horaire ({baseCurrency}/h)
              </label>
              <input
                id="prj-taux"
                type="number"
                min="0"
                step="0.01"
                value={projTauxHoraire}
                onChange={(e) => setProjTauxHoraire(e.target.value)}
                className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          {projErreur && (
            <div
              role="alert"
              className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300"
            >
              {projErreur}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <BoutonSecondaire onClick={() => setModaleProjetOuverte(false)}>
              Annuler
            </BoutonSecondaire>
            <BoutonPrincipal type="submit" disabled={projSaving || company.customers.length === 0}>
              {projSaving ? 'Enregistrement…' : 'Créer le projet'}
            </BoutonPrincipal>
          </div>
        </form>
      </Modale>
    </div>
  );
}
