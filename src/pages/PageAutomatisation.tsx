// ============================================================================
// MODULE PARITÉ AVANCÉE — AUTOMATISATION, RÉCURRENCE, ÉTALEMENT,
// CHAMPS PERSONNALISÉS & STRUCTURE (SUCCURSALES / CLASSES)
// ============================================================================

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CalendarClock,
  Layers,
  Pause,
  Play,
  Plus,
  Sparkles,
  Tag,
  Zap,
} from 'lucide-react';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  CarteStatistique,
  EntetePage,
  OngletsSegmentes,
  TableauDonnees,
} from '../composants/interface/ComposantsCommuns';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import {
  construireCalendrierEtalement,
  evaluerReglesAutomatisation,
} from '../moteur/moteurAvance';
import { identifiantSuivantMoteur } from '../moteur/moteurComptable';
import type {
  CalendrierEtalement,
  CentreCout,
  DefinitionChampPersonnalise,
  Etablissement,
  RegleAutomatisation,
} from '../types/comptabilite';
import { obtenirDecimalesDevise } from '../configuration/devises';
import { utiliserTraduction } from '../traductions';
import { dateDuJourDansFuseau, formaterDateFr, formaterMontant, formaterMontantCompact, versCentimes } from '../utilitaires/monnaie';

export function PageAutomatisation() {
  const {
    obtenirEntrepriseActive,
    activeSubTab,
    definirSousOnglet,
    definirRoute,
    definirModaleRapide,
    basculerStatutModeleRecurrent,
    executerModeleRecurrentMaintenant,
    executerTousModelesRecurrentsEchus,
    enregistrerRegleAutomatisation,
    basculerRegleAutomatisation,
    creerCalendrierEtalement,
    comptabiliserTrancheEtalement,
    enregistrerChampPersonnalise,
    enregistrerSuccursale,
    enregistrerCentreCout,
  } = utiliserMagasinApplication();

  const { dict, t } = utiliserTraduction();
  const aut = dict.automatisationPage;

  const company = obtenirEntrepriseActive();
  const baseCurrency = company.settings.primaryCurrency || 'USD';
  const stepDevise = obtenirDecimalesDevise(baseCurrency) === 0 ? '1' : obtenirDecimalesDevise(baseCurrency) === 3 ? '0.001' : '0.01';
  const todayIso = dateDuJourDansFuseau(company.settings.timezone);
  const tab = activeSubTab || 'workflows';
  const trouverCompteEtalement = (
    kind: CalendrierEtalement['kind'],
    role: 'bilan' | 'reconnaissance'
  ) => {
    const estPca = kind === 'produit_constate_avance';
    const nature =
      role === 'bilan'
        ? estPca
          ? 'passif'
          : 'actif'
        : estPca
          ? 'produits'
          : 'charges';
    const code = role === 'bilan' ? (estPca ? '4870' : '4860') : estPca ? '4120' : '6170';
    const compteParCode = company.accounts.find((account) => account.code === code && account.nature === nature);
    if (compteParCode) return compteParCode.id;
    if (role === 'reconnaissance') {
      const prefixe = estPca ? '41' : '61';
      return company.accounts.find((account) => account.code.startsWith(prefixe) && account.nature === nature)?.id || '';
    }
    return '';
  };

  // Formulaire nouvelle règle Workflow
  const [wfName, setWfName] = useState('');
  const [wfTrigger, setWfTrigger] = useState<RegleAutomatisation['trigger']>('facture_retard_jours');
  const [wfThreshold, setWfThreshold] = useState('15');
  const [wfActionLabel, setWfActionLabel] = useState(aut.defaultActionLabel);

  // Formulaire nouvel échéancier PCA / CCA
  const [defKind, setDefKind] = useState<CalendrierEtalement['kind']>('produit_constate_avance');
  const [defLabel, setDefLabel] = useState('');
  const [defAmount, setDefAmount] = useState('');
  const [defMonths, setDefMonths] = useState('6');
  const [defStart, setDefStart] = useState(todayIso);
  const [defBalanceAccountId, setDefBalanceAccountId] = useState(
    trouverCompteEtalement('produit_constate_avance', 'bilan')
  );
  const [defRecognitionAccountId, setDefRecognitionAccountId] = useState(
    trouverCompteEtalement('produit_constate_avance', 'reconnaissance')
  );
  const [expandedSchedId, setExpandedSchedId] = useState<string | null>(
    company.deferredSchedules?.[0]?.id || null
  );

  // Formulaire champ personnalisé
  const [cfLabel, setCfLabel] = useState('');
  const [cfScope, setCfScope] = useState<DefinitionChampPersonnalise['entityScope']>('facture');
  const [cfType, setCfType] = useState<DefinitionChampPersonnalise['fieldType']>('texte');
  const [cfOptions, setCfOptions] = useState('');

  // Formulaires Succursale & Classe
  const [locCode, setLocCode] = useState('');
  const [locName, setLocName] = useState('');
  const [locCity, setLocCity] = useState(company.settings.city || '');
  const [ccCode, setCcCode] = useState('');
  const [ccName, setCcName] = useState('');
  const [ccType, setCcType] = useState<CentreCout['type']>('departement');

  const alerts = useMemo(() => evaluerReglesAutomatisation(company, todayIso), [company, todayIso]);

  const recurringList = company.recurringTemplates || [];
  const activeRecurring = recurringList.filter((r) => r.status === 'actif');
  const dueRecurring = activeRecurring.filter((r) => r.nextRunDate <= todayIso);

  const deferredList = company.deferredSchedules || [];
  const unpostedDeferredCents = deferredList.reduce(
    (sum, s) =>
      sum + s.installments.filter((i) => !i.posted).reduce((acc, i) => acc + i.amountCents, 0),
    0
  );

  const handleTriggerJump = (trigger: RegleAutomatisation['trigger']) => {
    if (trigger === 'echeance_recurrente') {
      executerTousModelesRecurrentsEchus(todayIso);
    } else if (trigger === 'facture_retard_jours') {
      definirRoute('ventes', 'factures');
    } else if (trigger === 'depense_seuil_approbation') {
      definirRoute('depenses', 'factures');
    } else if (trigger === 'stock_sous_seuil') {
      definirRoute('comptabilite', 'stocks');
    } else if (trigger === 'ecart_rapprochement') {
      definirRoute('banque', 'rapprochement');
    }
  };

  const handleAddWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfName.trim()) return;
    const res = await enregistrerRegleAutomatisation({
      id: identifiantSuivantMoteur('wf'),
      name: wfName.trim(),
      trigger: wfTrigger,
      thresholdValue: parseInt(wfThreshold, 10) || 1,
      actionLabel: wfActionLabel.trim() || aut.fallbackActionLabel,
      notifyEmail: company.settings.email,
      isActive: true,
    });
    if (res.ok) setWfName('');
  };

  const handleAddDeferred = (e: React.FormEvent) => {
    e.preventDefault();
    const totalCents = versCentimes(parseFloat(defAmount) || 0, baseCurrency);
    const balanceAccount = company.accounts.find((account) => account.id === defBalanceAccountId);
    const recognitionAccount = company.accounts.find((account) => account.id === defRecognitionAccountId);
    const monthsCount = parseInt(defMonths, 10);
    if (
      !defLabel.trim() ||
      totalCents <= 0 ||
      !balanceAccount ||
      !recognitionAccount ||
      balanceAccount.id === recognitionAccount.id ||
      !Number.isInteger(monthsCount) ||
      monthsCount < 2 ||
      monthsCount > 60
    ) {
      return;
    }

    const sched = construireCalendrierEtalement({
      code: `${defKind === 'produit_constate_avance' ? 'PCA' : 'CCA'}-${todayIso.slice(0, 4)}-${String(deferredList.length + 1).padStart(3, '0')}`,
      kind: defKind,
      label: defLabel.trim(),
      totalAmountCents: totalCents,
      startDate: defStart,
      monthsCount,
      balanceAccountId: balanceAccount.id,
      recognitionAccountId: recognitionAccount.id,
    });
    creerCalendrierEtalement(sched);
    setExpandedSchedId(sched.id);
    setDefLabel('');
  };

  const handleAddCustomField = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfLabel.trim()) return;
    const key = cfLabel
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_');
    enregistrerChampPersonnalise({
      id: identifiantSuivantMoteur('cf'),
      key,
      label: cfLabel.trim(),
      entityScope: cfScope,
      fieldType: cfType,
      options:
        cfType === 'liste'
          ? cfOptions
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
      required: false,
      isActive: true,
    });
    setCfLabel('');
    setCfOptions('');
  };

  const handleAddLocation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!locCode.trim() || !locName.trim()) return;
    const loc: Etablissement = {
      id: identifiantSuivantMoteur('loc'),
      code: locCode.trim().toUpperCase(),
      name: locName.trim(),
      city: locCity.trim() || company.settings.city || company.settings.country || '',
      isActive: true,
    };
    enregistrerSuccursale(loc);
    setLocCode('');
    setLocName('');
    setLocCity(company.settings.city || '');
  };

  const handleAddCostCenter = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ccCode.trim() || !ccName.trim()) return;
    enregistrerCentreCout({
      id: identifiantSuivantMoteur('cc'),
      code: ccCode.trim().toUpperCase(),
      name: ccName.trim(),
      type: ccType,
      isActive: true,
    });
    setCcCode('');
    setCcName('');
  };

  const triggerLabels: Record<RegleAutomatisation['trigger'], string> = aut.triggers;

  return (
    <div className="space-y-6">
      <EntetePage
        title={aut.titre}
        subtitle={aut.sousTitre}
        actions={
          <>
            <BoutonSecondaire onClick={() => definirModaleRapide('batch_entry')}>
              <Layers className="w-4 h-4" /> {aut.saisieLots}
            </BoutonSecondaire>
            <BoutonPrincipal onClick={() => definirModaleRapide('recurring_tpl')}>
              <Plus className="w-4 h-4" /> {aut.modeleRecurrentBtn}
            </BoutonPrincipal>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <CarteStatistique
          label={aut.kpiAlertesLabel}
          value={String(alerts.length)}
          tone={alerts.length > 0 ? 'warning' : 'positive'}
          meta={t('automatisationPage.kpiAlertesMeta', {
            count: alerts.reduce((s, a) => s + a.matchedCount, 0),
          })}
        />
        <CarteStatistique
          label={aut.kpiRecurrentsLabel}
          value={String(activeRecurring.length)}
          meta={t('automatisationPage.kpiRecurrentsMeta', { count: dueRecurring.length })}
        />
        <CarteStatistique
          label={aut.kpiResteEtalerLabel}
          value={formaterMontantCompact(unpostedDeferredCents, baseCurrency)}
          valueTitle={formaterMontant(unpostedDeferredCents, baseCurrency)}
          meta={t('automatisationPage.kpiResteEtalerMeta', {
            count: deferredList.filter((d) => d.status === 'en_cours').length,
          })}
        />
        <CarteStatistique
          label={aut.kpiStructureLabel}
          value={t('automatisationPage.kpiStructureVal', { count: (company.locations || []).length })}
          meta={t('automatisationPage.kpiStructureMeta', {
            cc: company.costCenters.length,
            cf: (company.customFieldDefs || []).length,
          })}
        />
      </div>

      <OngletsSegmentes
        activeTab={tab}
        onChange={(id) => definirSousOnglet(id)}
        tabs={[
          { id: 'workflows', label: aut.tabWorkflows, count: alerts.length },
          { id: 'recurrence', label: aut.tabRecurrence, count: recurringList.length },
          { id: 'etalement', label: aut.tabEtalement, count: deferredList.length },
          { id: 'champs', label: aut.tabChamps, count: (company.customFieldDefs || []).length },
          { id: 'structure', label: aut.tabStructure, count: (company.locations || []).length + company.costCenters.length },
        ]}
      />

      {/* ONGLET 1 : WORKFLOWS SI / ALORS */}
      {tab === 'workflows' && (
        <div className="space-y-4">
          <Carte
            title={aut.detectionsTitre}
            subtitle={t('automatisationPage.detectionsSousTitre', { date: formaterDateFr(todayIso) })}
          >
            {alerts.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                {aut.aucuneRegleDeclenchee}
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {alerts.map((al) => (
                  <div key={al.ruleId} className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>{al.ruleName}</span>
                        <span className="font-mono text-amber-700 dark:text-amber-400">
                          {t('automatisationPage.elementsCount', { count: al.matchedCount })}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {al.actionLabel} —{' '}
                        {al.items
                          .slice(0, 3)
                          .map((i) => `${i.label} (${i.detail})`)
                          .join(' · ')}
                      </div>
                    </div>
                    <BoutonSecondaire onClick={() => handleTriggerJump(al.trigger)}>
                      {al.trigger === 'echeance_recurrente' ? aut.executerMaintenant : aut.traiter}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </BoutonSecondaire>
                  </div>
                ))}
              </div>
            )}
          </Carte>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <Carte className="lg:col-span-4" title={aut.nouvelleRegleTitre}>
              <form onSubmit={handleAddWorkflow} className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold mb-1">{aut.nomRegleLabel}</label>
                  <input
                    required
                    value={wfName}
                    onChange={(e) => setWfName(e.target.value)}
                    placeholder={aut.nomReglePlaceholder}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{aut.conditionSiLabel}</label>
                  <select
                    value={wfTrigger}
                    onChange={(e) => setWfTrigger(e.target.value as RegleAutomatisation['trigger'])}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {Object.entries(triggerLabels).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">{aut.seuilNumeriqueLabel}</label>
                  <input
                    type="number"
                    value={wfThreshold}
                    onChange={(e) => setWfThreshold(e.target.value)}
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{aut.actionAlorsLabel}</label>
                  <input
                    value={wfActionLabel}
                    onChange={(e) => setWfActionLabel(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <BoutonPrincipal type="submit" className="w-full">
                  <Zap className="w-3.5 h-3.5" /> {aut.activerRegleBtn}
                </BoutonPrincipal>
              </form>
            </Carte>

            <div className="lg:col-span-8">
              <TableauDonnees
                data={company.workflowRules || []}
                columns={[
                  {
                    key: 'name',
                    header: aut.colRegle,
                    render: (r) => (
                      <div>
                        <div className="text-xs font-semibold">{r.name}</div>
                        <div className="text-[11px] text-slate-400">{r.actionLabel}</div>
                      </div>
                    ),
                  },
                  {
                    key: 'trig',
                    header: aut.colDeclencheur,
                    render: (r) => (
                      <span className="text-xs text-slate-600 dark:text-slate-300">
                        {triggerLabels[r.trigger]} ({r.thresholdValue})
                      </span>
                    ),
                  },
                  {
                    key: 'st',
                    header: aut.colStatut,
                    render: (r) => <BadgeStatut status={r.isActive ? 'actif' : 'brouillon'} />,
                  },
                  {
                    key: 'act',
                    header: aut.colControle,
                    align: 'right',
                    render: (r) => (
                      <BoutonSecondaire onClick={() => basculerRegleAutomatisation(r.id)}>
                        {r.isActive ? aut.suspendre : aut.activer}
                      </BoutonSecondaire>
                    ),
                  },
                ]}
              />
            </div>
          </div>
        </div>
      )}

      {/* ONGLET 2 : TRANSACTIONS RÉCURRENTES */}
      {tab === 'recurrence' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-500">
              {aut.recurrenceIntro}
            </div>
            <div className="flex items-center gap-2">
              <BoutonSecondaire onClick={() => executerTousModelesRecurrentsEchus(todayIso)}>
                <Sparkles className="w-3.5 h-3.5" /> {t('automatisationPage.executerEcheancesDues', { count: dueRecurring.length })}
              </BoutonSecondaire>
              <BoutonPrincipal onClick={() => definirModaleRapide('recurring_tpl')}>
                <Plus className="w-3.5 h-3.5" /> {aut.nouveauModele}
              </BoutonPrincipal>
            </div>
          </div>

          <TableauDonnees
            data={recurringList}
            searchPlaceholder={aut.rechercherModelePlaceholder}
            searchFilter={(r, q) =>
              r.name.toLowerCase().includes(q) || (r.contactName || '').toLowerCase().includes(q)
            }
            columns={[
              {
                key: 'name',
                header: aut.colModeleTiers,
                render: (r) => (
                  <div>
                    <div className="text-xs font-semibold">{r.name}</div>
                    <div className="text-[11px] text-slate-400">
                      {(aut.docCategories as Record<string, string>)[r.docCategory] || r.docCategory.replace('_', ' ')} · {r.contactName || aut.ecritureInterne}
                    </div>
                  </div>
                ),
              },
              {
                key: 'freq',
                header: aut.colFrequence,
                render: (r) => (
                  <span className="text-xs">
                    {(aut.frequencies as Record<string, string>)[r.frequency] || r.frequency}
                  </span>
                ),
              },
              {
                key: 'next',
                header: aut.colProchaineDate,
                render: (r) => (
                  <span className={`font-mono text-xs ${r.nextRunDate <= todayIso && r.status === 'actif' ? 'text-amber-600 font-bold' : ''}`}>
                    {formaterDateFr(r.nextRunDate)}
                  </span>
                ),
              },
              {
                key: 'amt',
                header: aut.colMontant,
                align: 'right',
                render: (r) => {
                  const tot =
                    r.docCategory === 'ecriture'
                      ? (r.journalLines || []).reduce((s, l) => s + l.debitCents, 0)
                      : r.lines.reduce((s, l) => s + l.totalCents, 0);
                  return <span className="text-xs font-semibold">{formaterMontant(tot, r.currency)}</span>;
                },
              },
              {
                key: 'occ',
                header: aut.colExec,
                align: 'right',
                render: (r) => <span className="font-mono text-xs">{r.occurrencesGenerated}</span>,
              },
              {
                key: 'st',
                header: aut.colStatut,
                render: (r) => <BadgeStatut status={r.status === 'en_pause' ? 'brouillon' : r.status} />,
              },
              {
                key: 'act',
                header: aut.colActions,
                align: 'right',
                render: (r) => (
                  <div className="flex items-center justify-end gap-1.5">
                    <BoutonPrincipal onClick={() => executerModeleRecurrentMaintenant(r.id, todayIso)}>
                      <Play className="w-3 h-3" /> {aut.genererBtn}
                    </BoutonPrincipal>
                    <BoutonSecondaire onClick={() => basculerStatutModeleRecurrent(r.id)}>
                      <Pause className="w-3 h-3" /> {r.status === 'actif' ? aut.pauseBtn : aut.activer}
                    </BoutonSecondaire>
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      {/* ONGLET 3 : ÉTALEMENT PCA / CCA */}
      {tab === 'etalement' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Carte className="lg:col-span-4" title={aut.nouvelEcheancierTitre}>
            <form onSubmit={handleAddDeferred} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">{aut.typeEtalementLabel}</label>
                <select
                  value={defKind}
                  onChange={(e) => {
                    const kind = e.target.value as CalendrierEtalement['kind'];
                    setDefKind(kind);
                    setDefBalanceAccountId(trouverCompteEtalement(kind, 'bilan'));
                    setDefRecognitionAccountId(trouverCompteEtalement(kind, 'reconnaissance'));
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="produit_constate_avance">{aut.pcaOption}</option>
                  <option value="charge_constatee_avance">{aut.ccaOption}</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{aut.libelleContratLabel}</label>
                <input
                  required
                  value={defLabel}
                  onChange={(e) => setDefLabel(e.target.value)}
                  placeholder={aut.libelleContratPlaceholder}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1">
                    {t('automatisationPage.montantTotalLabel', { dev: baseCurrency })}
                  </label>
                  <input
                    type="number"
                    step={stepDevise}
                    min={stepDevise}
                    required
                    value={defAmount}
                    onChange={(e) => setDefAmount(e.target.value)}
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{aut.dureeMoisLabel}</label>
                  <input
                    type="number"
                    min="2"
                    max="60"
                    required
                    value={defMonths}
                    onChange={(e) => setDefMonths(e.target.value)}
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">{aut.date1reEcheanceLabel}</label>
                <input
                  type="date"
                  required
                  value={defStart}
                  onChange={(e) => setDefStart(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{aut.compteBilanEtalementLabel}</label>
                <select
                  required
                  value={defBalanceAccountId}
                  onChange={(e) => setDefBalanceAccountId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="" disabled>{aut.selectionnerCompteEtalement}</option>
                  {company.accounts
                    .filter((account) => account.nature === (defKind === 'produit_constate_avance' ? 'passif' : 'actif'))
                    .map((account) => (
                      <option key={account.id} value={account.id} disabled={account.id === defRecognitionAccountId}>
                        {account.code} {account.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{aut.compteReconnaissanceEtalementLabel}</label>
                <select
                  required
                  value={defRecognitionAccountId}
                  onChange={(e) => setDefRecognitionAccountId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="" disabled>{aut.selectionnerCompteEtalement}</option>
                  {company.accounts
                    .filter((account) => account.nature === (defKind === 'produit_constate_avance' ? 'produits' : 'charges'))
                    .map((account) => (
                      <option key={account.id} value={account.id} disabled={account.id === defBalanceAccountId}>
                        {account.code} {account.name}
                      </option>
                    ))}
                </select>
              </div>
              <BoutonPrincipal type="submit" className="w-full">
                <CalendarClock className="w-3.5 h-3.5" /> {aut.creerEcheancierBtn}
              </BoutonPrincipal>
            </form>
          </Carte>

          <div className="lg:col-span-8 space-y-3">
            {deferredList.length === 0 ? (
              <Carte>
                <div className="py-10 text-center text-xs text-slate-500">
                  {aut.aucunEcheancier}
                </div>
              </Carte>
            ) : (
              deferredList.map((sched) => {
                const postedCount = sched.installments.filter((i) => i.posted).length;
                const isOpen = expandedSchedId === sched.id;
                return (
                  <Carte
                    key={sched.id}
                    title={`${sched.code} — ${sched.label}`}
                    subtitle={t('automatisationPage.echeancierSousTitre', {
                      type: sched.kind === 'produit_constate_avance' ? aut.pcaBadge : aut.ccaBadge,
                      posted: postedCount,
                      total: sched.monthsCount,
                      montant: formaterMontant(sched.totalAmountCents, baseCurrency),
                    })}
                    action={
                      <div className="flex items-center gap-2">
                        <BadgeStatut status={sched.status} />
                        <BoutonSecondaire
                          onClick={() => setExpandedSchedId(isOpen ? null : sched.id)}
                        >
                          {isOpen ? aut.masquer : aut.echeancesBtn}
                        </BoutonSecondaire>
                      </div>
                    }
                  >
                    {isOpen && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                              <th className="py-1.5 text-left">{aut.colTranche}</th>
                              <th className="py-1.5 text-left">{aut.colDate}</th>
                              <th className="py-1.5 text-right">{aut.colMontant}</th>
                              <th className="py-1.5 text-right">{aut.colComptabilisation}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {sched.installments.map((inst) => (
                              <tr key={inst.index}>
                                <td className="py-2 font-mono">#{inst.index}/{sched.monthsCount}</td>
                                <td className="py-2 font-mono">{formaterDateFr(inst.dueDate)}</td>
                                <td className="py-2 text-right font-mono tabular-nums font-semibold">
                                  {formaterMontant(inst.amountCents, baseCurrency)}
                                </td>
                                <td className="py-2 text-right">
                                  {inst.posted ? (
                                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                      {aut.comptabilisee}
                                    </span>
                                  ) : (
                                    <BoutonPrincipal
                                      onClick={() => comptabiliserTrancheEtalement(sched.id, inst.index)}
                                    >
                                      {aut.comptabiliserBtn}
                                    </BoutonPrincipal>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Carte>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ONGLET 4 : CHAMPS PERSONNALISÉS */}
      {tab === 'champs' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Carte className="lg:col-span-4" title={aut.ajouterChampTitre}>
            <form onSubmit={handleAddCustomField} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">{aut.libelleChampLabel}</label>
                <input
                  required
                  value={cfLabel}
                  onChange={(e) => setCfLabel(e.target.value)}
                  placeholder={aut.libelleChampPlaceholder}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1">{aut.porteeLabel}</label>
                  <select
                    value={cfScope}
                    onChange={(e) => setCfScope(e.target.value as DefinitionChampPersonnalise['entityScope'])}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="facture">{aut.scopes.facture}</option>
                    <option value="depense">{aut.scopes.depense}</option>
                    <option value="tiers">{aut.scopes.tiers}</option>
                    <option value="tous">{aut.scopes.tous}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">{aut.typeLabel}</label>
                  <select
                    value={cfType}
                    onChange={(e) => setCfType(e.target.value as DefinitionChampPersonnalise['fieldType'])}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="texte">{aut.fieldTypes.texte}</option>
                    <option value="nombre">{aut.fieldTypes.nombre}</option>
                    <option value="date">{aut.fieldTypes.date}</option>
                    <option value="liste">{aut.fieldTypes.liste}</option>
                  </select>
                </div>
              </div>
              {cfType === 'liste' && (
                <div>
                  <label className="block font-semibold mb-1">{aut.choixListeLabel}</label>
                  <input
                    value={cfOptions}
                    onChange={(e) => setCfOptions(e.target.value)}
                    placeholder={aut.choixListePlaceholder}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              )}
              <BoutonPrincipal type="submit" className="w-full">
                <Tag className="w-3.5 h-3.5" /> {aut.creerChampBtn}
              </BoutonPrincipal>
            </form>
          </Carte>

          <div className="lg:col-span-8">
            <TableauDonnees
              data={company.customFieldDefs || []}
              columns={[
                { key: 'lbl', header: aut.colLibelle, render: (c) => <span className="text-xs font-semibold">{c.label}</span> },
                { key: 'key', header: aut.colCleTechnique, render: (c) => <span className="font-mono text-xs text-slate-500">{c.key}</span> },
                {
                  key: 'scope',
                  header: aut.colPortee,
                  render: (c) => (
                    <span className="text-xs">
                      {(aut.scopes as Record<string, string>)[c.entityScope] || c.entityScope}
                    </span>
                  ),
                },
                {
                  key: 'type',
                  header: aut.colType,
                  render: (c) => (
                    <span className="text-xs">
                      {(aut.fieldTypes as Record<string, string>)[c.fieldType] || c.fieldType}
                    </span>
                  ),
                },
                { key: 'st', header: aut.colStatut, render: (c) => <BadgeStatut status={c.isActive ? 'actif' : 'brouillon'} /> },
              ]}
            />
          </div>
        </div>
      )}

      {/* ONGLET 5 : SUCCURSALES & CLASSES */}
      {tab === 'structure' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Carte title={aut.succursalesTitre} subtitle={aut.succursalesSousTitre}>
            <form onSubmit={handleAddLocation} className="grid grid-cols-1 sm:grid-cols-4 gap-2 mb-4 text-xs">
              <input
                required
                value={locCode}
                onChange={(e) => setLocCode(e.target.value)}
                placeholder={aut.codeSuccPlaceholder}
                className="px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                required
                value={locName}
                onChange={(e) => setLocName(e.target.value)}
                placeholder={aut.nomSuccPlaceholder}
                className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <BoutonPrincipal type="submit">
                <Building2 className="w-3.5 h-3.5" /> {aut.ajouterBtn}
              </BoutonPrincipal>
            </form>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {(company.locations || []).map((l) => (
                <div key={l.id} className="py-2 flex items-center justify-between">
                  <div>
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 mr-2">{l.code}</span>
                    <span className="font-semibold">{l.name}</span>
                    <span className="text-slate-400 ml-2">· {l.city}</span>
                  </div>
                  <BadgeStatut status={l.isActive ? 'actif' : 'brouillon'} />
                </div>
              ))}
            </div>
          </Carte>

          <Carte title={aut.classesTitre} subtitle={aut.classesSousTitre}>
            <form onSubmit={handleAddCostCenter} className="grid grid-cols-1 sm:grid-cols-4 gap-2 mb-4 text-xs">
              <input
                required
                value={ccCode}
                onChange={(e) => setCcCode(e.target.value)}
                placeholder={aut.codeCcPlaceholder}
                className="px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                required
                value={ccName}
                onChange={(e) => setCcName(e.target.value)}
                placeholder={aut.nomCcPlaceholder}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <select
                value={ccType}
                onChange={(e) => setCcType(e.target.value as CentreCout['type'])}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="departement">{aut.ccTypes.departement}</option>
                <option value="boutique">{aut.ccTypes.boutique}</option>
                <option value="projet">{aut.ccTypes.projet}</option>
              </select>
              <BoutonPrincipal type="submit">{aut.ajouterBtn}</BoutonPrincipal>
            </form>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {company.costCenters.map((c) => (
                <div key={c.id} className="py-2 flex items-center justify-between">
                  <div>
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 mr-2">{c.code}</span>
                    <span className="font-semibold">{c.name}</span>
                    <span className="text-slate-400 ml-2">
                      · {(aut.ccTypes as Record<string, string>)[c.type] || c.type}
                    </span>
                  </div>
                  <BadgeStatut status={c.isActive ? 'actif' : 'brouillon'} />
                </div>
              ))}
            </div>
          </Carte>
        </div>
      )}
    </div>
  );
}
