// ============================================================================
// MODULE 3.7 — PAIE, EMPLOYÉS, NOTES DE FRAIS & PRESTATAIRES
// ============================================================================

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  FileCheck2,
  Play,
  Plus,
  Printer,
  Upload,
  X,
} from 'lucide-react';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  CarteStatistique,
  EntetePage,
  Modale,
  OngletsSegmentes,
  TableauDonnees,
} from '../composants/interface/ComposantsCommuns';
import {
  OngletNotesFrais,
  OngletPrestataires,
} from '../composants/paie/SectionNotesFraisEtPrestataires';
import { ModaleImportMassePaie } from '../composants/paie/ModaleImportMassePaie';
import { obtenirDecimalesDevise } from '../configuration/devises';
import { obtenirPackPays } from '../configuration/packsPays';
import {
  AVERTISSEMENT_FISCAL_GLOBAL,
  REGLES_FISCALES_HT,
  VERSION_REGLES_FISCALES_HT,
} from '../configuration/regles_fiscales_ht';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { identifiantSuivantMoteur } from '../moteur/moteurComptable';
import { genererPdfBulletinPaie } from '../utilitaires/exportations';
import { utiliserTraduction } from '../traductions';
import {
  dateDuJourDansFuseau,
  formaterDateFr,
  formaterMontant,
  formaterMontantCompact,
  formaterNombreFr,
  versCentimes,
} from '../utilitaires/monnaie';

export function PagePaie() {
  const { dict, langue, t } = utiliserTraduction();
  const pDict = dict.paie;
  const {
    isAuthenticated,
    initialiserDepuisApi,
    obtenirEntrepriseActive,
    ajouterEmploye,
    executerPaieMensuelle,
    mettreAJourStatutConge,
  } = utiliserMagasinApplication();
  useEffect(() => {
    if (isAuthenticated) {
      void initialiserDepuisApi();
    }
  }, [isAuthenticated, initialiserDepuisApi]);
  const company = obtenirEntrepriseActive();
  const baseCurrency = company.settings.primaryCurrency || 'USD';
  const salaryStep = obtenirDecimalesDevise(baseCurrency) === 0 ? '1' : '0.01';
  const pack = obtenirPackPays(company.settings.countryPackCode || company.settings.countryCode);
  const isHaitiPack = (company.settings.countryPackCode || pack.code) === 'HT_PCGH';
  const paiePack = pack.payrollRules;
  const todayIso = dateDuJourDansFuseau(company.settings.timezone);

  const [tab, setTab] = useState('cycles');
  const [newEmpOpen, setNewEmpOpen] = useState(false);
  const [importEmpOpen, setImportEmpOpen] = useState(false);

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [baseSalary, setBaseSalary] = useState('');

  const [runModalOpen, setRunModalOpen] = useState(false);
  const [savingCycle, setSavingCycle] = useState(false);
  const [periodLabel, setPeriodLabel] = useState(() => {
    const d = new Date(`${todayIso}T12:00:00Z`);
    const loc = langue === 'en' ? 'en-US' : langue === 'es' ? 'es-ES' : company.settings.locale || 'fr-FR';
    return Number.isNaN(d.getTime())
      ? todayIso.slice(0, 7)
      : d.toLocaleDateString(loc, { month: 'long', year: 'numeric' });
  });
  const [payDate, setPayDate] = useState(todayIso);
  const [payImmediate, setPayImmediate] = useState(true);
  const [showPayrollRules, setShowPayrollRules] = useState(false);

  const latestRun = company.payRuns[0];
  const paieCfg = REGLES_FISCALES_HT.paie;
  const domainFallback = (company.settings.email.split('@')[1] || 'entreprise.com').trim();
  const bankLabel = company.bankAccounts[0]?.name || pack.defaultBankName;

  return (
    <div className="space-y-6">
      <EntetePage
        title={pDict.titre}
        subtitle={t('paie.sousTitre', '', {
          standard: pack.accountingStandard,
          salLabel: paiePack.employeeSocialLabel,
          salRate: paiePack.employeeSocialRatePercent,
          accLabel: paiePack.employerHealthAccidentLabel,
          accRate: paiePack.employerHealthAccidentRatePercent,
          irLabel: paiePack.incomeTaxLabel,
        })}
        actions={
          <>
            <BoutonSecondaire onClick={() => setNewEmpOpen(true)}>
              <Plus className="w-4 h-4" /> {pDict.nouvelEmployeBtn}
            </BoutonSecondaire>
            <BoutonPrincipal onClick={() => setRunModalOpen(true)}>
              <Play className="w-4 h-4" /> {pDict.lancerCycleBtn}
            </BoutonPrincipal>
          </>
        }
      />

      <div
        role="alert"
        className="rounded-lg border border-amber-300 dark:border-amber-700/80 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-950 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
      >
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">
              {t('paie.alerteTitre', '', { pack: pack.label })}
            </div>
            <div className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5">
              {isHaitiPack ? (
                <>
                  {AVERTISSEMENT_FISCAL_GLOBAL} · {t('paie.alerteHaitiComplement', '', { nullVal: 'null', zero: '0' })}
                </>
              ) : (
                paiePack.taxAuthorityNote
              )}
            </div>
          </div>
        </div>
        <BoutonSecondaire onClick={() => setShowPayrollRules((v) => !v)}>
          <FileCheck2 className="w-3.5 h-3.5" />
          {showPayrollRules ? pDict.masquerBaremes : pDict.voirBaremes}
        </BoutonSecondaire>
      </div>

      {showPayrollRules &&
        (isHaitiPack ? (
          <Carte
            title={t('paie.carteHaitiTitre', '', { version: VERSION_REGLES_FISCALES_HT })}
            subtitle={pDict.carteHaitiSousTitre}
          >
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-1.5 text-left">{pDict.colCotisationPlafond}</th>
                      <th className="py-1.5 text-right">{pDict.colValeur}</th>
                      <th className="py-1.5 text-left pl-2">{pDict.colStatut}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {[
                      paieCfg.onaSalariePourcent,
                      paieCfg.onaPatronalPourcent,
                      paieCfg.plafondCotisationOnaCents,
                      paieCfg.ofatmaPatronalIndicatifPourcent,
                      paieCfg.ofatmaRisqueProfessionnelSelonSecteurPourcent,
                      paieCfg.abattementForfaitaireAnnuelCents,
                    ].map((p) => (
                      <tr key={p.code}>
                        <td className="py-2 pr-2">
                          <div className="font-semibold">{p.libelle}</div>
                          <div className="text-[11px] text-slate-500">
                            {p.sourceAVerifier} ({t('paie.effetDate', '', { date: p.dateEffet })})
                          </div>
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums whitespace-nowrap">
                          {p.valeur === null ? pDict.nonFixe : `${p.valeur} ${p.unite}`}
                        </td>
                        <td className="py-2 pl-2">
                          <span className="px-1.5 py-0.5 rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[10px] font-semibold whitespace-nowrap">
                            {p.mention}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="overflow-x-auto">
                <div className="font-semibold mb-1.5">{paieCfg.baremeIriAnnuel.libelle}</div>
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-1.5 text-left">{t('paie.colTrancheAnnuelle', '', { devise: baseCurrency })}</th>
                      <th className="py-1.5 text-right">{pDict.colTaux}</th>
                      <th className="py-1.5 text-right">{pDict.colValidation}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paieCfg.baremeIriAnnuel.tranches.map((tr, i) => (
                      <tr key={i}>
                        <td className="py-1.5 font-mono">
                          {formaterNombreFr(tr.minHtg, 0, 0)} →{' '}
                          {tr.maxHtg === null ? '∞' : `${formaterNombreFr(tr.maxHtg, 0, 0)} ${baseCurrency}`}
                        </td>
                        <td className="py-1.5 text-right font-mono tabular-nums font-semibold">
                          {tr.tauxPourcent} %
                        </td>
                        <td className="py-1.5 text-right text-[10px] text-amber-700 dark:text-amber-400 font-semibold">
                          {tr.mention}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </Carte>
        ) : (
          <Carte
            title={t('paie.cartePackTitre', '', { pack: pack.label })}
            subtitle={paiePack.taxAuthorityNote}
          >
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-1.5 text-left">{pDict.colCotisation}</th>
                      <th className="py-1.5 text-right">{pDict.colTauxPlafond}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    <tr>
                      <td className="py-2 font-semibold">{t('paie.salarieTag', '', { label: paiePack.employeeSocialLabel })}</td>
                      <td className="py-2 text-right font-mono">{paiePack.employeeSocialRatePercent} %</td>
                    </tr>
                    <tr>
                      <td className="py-2 font-semibold">{t('paie.employeurTag', '', { label: paiePack.employerPensionLabel })}</td>
                      <td className="py-2 text-right font-mono">{paiePack.employerPensionRatePercent} %</td>
                    </tr>
                    <tr>
                      <td className="py-2 font-semibold">{paiePack.employerHealthAccidentLabel}</td>
                      <td className="py-2 text-right font-mono">{paiePack.employerHealthAccidentRatePercent} %</td>
                    </tr>
                    <tr>
                      <td className="py-2 font-semibold">{pDict.plafondCotisationSociale}</td>
                      <td className="py-2 text-right font-mono">
                        {paiePack.employeeSocialCeilingCents !== null
                          ? formaterMontant(paiePack.employeeSocialCeilingCents, baseCurrency)
                          : pDict.aucunPlafondFixe}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="overflow-x-auto">
                <div className="font-semibold mb-1.5">{t('paie.baremeLabel', '', { label: paiePack.incomeTaxLabel })}</div>
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-1.5 text-left">{t('paie.colTrancheAnnuelle', '', { devise: baseCurrency })}</th>
                      <th className="py-1.5 text-right">{pDict.colTaux}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paiePack.incomeTaxBrackets.map((tr, i) => (
                      <tr key={i}>
                        <td className="py-1.5 font-mono">
                          {formaterNombreFr(tr.minAnnual, 0, 0)} →{' '}
                          {tr.maxAnnual === null ? '∞' : `${formaterNombreFr(tr.maxAnnual, 0, 0)} ${baseCurrency}`}
                        </td>
                        <td className="py-1.5 text-right font-mono tabular-nums font-semibold">
                          {tr.ratePercent} %
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </Carte>
        ))}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <CarteStatistique
          label={pDict.kpiEffectifActif}
          value={t('paie.kpiEmployesCount', '', { n: company.employees.filter((e) => e.isActive).length })}
          meta={pDict.kpiContrats}
        />
        <CarteStatistique
          label={pDict.kpiMasseBrute}
          value={formaterMontantCompact(latestRun?.totalGrossCents || 0, baseCurrency)}
          valueTitle={formaterMontant(latestRun?.totalGrossCents || 0, baseCurrency)}
          meta={latestRun?.periodLabel || '—'}
        />
        <CarteStatistique
          label={pDict.kpiNetAPayer}
          value={formaterMontantCompact(latestRun?.totalNetCents || 0, baseCurrency)}
          valueTitle={formaterMontant(latestRun?.totalNetCents || 0, baseCurrency)}
          tone="positive"
        />
        <CarteStatistique
          label={pDict.kpiCoutEmployeur}
          value={formaterMontantCompact(latestRun?.totalEmployerCostCents || 0, baseCurrency)}
          valueTitle={formaterMontant(latestRun?.totalEmployerCostCents || 0, baseCurrency)}
          meta={t('paie.kpiCoutMeta', '', {
            pension: paiePack.employerPensionLabel,
            pensionRate: paiePack.employerPensionRatePercent,
            sante: paiePack.employerHealthAccidentLabel,
            santeRate: paiePack.employerHealthAccidentRatePercent,
          })}
        />
      </div>

      <OngletsSegmentes
        activeTab={tab}
        onChange={setTab}
        tabs={[
          { id: 'cycles', label: pDict.onglets.cycles, count: company.payRuns.length },
          { id: 'employes', label: pDict.onglets.employes, count: company.employees.length },
          { id: 'conges', label: pDict.onglets.conges, count: company.leaveRequests.length },
          { id: 'notes_frais', label: pDict.onglets.notesFrais, count: (company.expenseClaims || []).length },
          {
            id: 'prestataires',
            label: pDict.onglets.prestataires,
            count: company.vendors.filter((v) => v.isContractor).length,
          },
        ]}
      />

      {tab === 'cycles' && (
        <div className="space-y-4">
          {company.payRuns.length === 0 ? (
            <Carte>
              <div className="py-10 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  {pDict.cycles.aucunTitre}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {pDict.cycles.aucunDesc}
                </p>
                <BoutonPrincipal onClick={() => setRunModalOpen(true)}>
                  <Play className="w-4 h-4" /> {pDict.cycles.lancerPremierBtn}
                </BoutonPrincipal>
              </div>
            </Carte>
          ) : (
            company.payRuns.map((pr) => (
              <Carte
                key={pr.id}
                title={t('paie.cycles.carteTitre', '', { periode: pr.periodLabel })}
                subtitle={t('paie.cycles.carteSousTitre', '', {
                  date: formaterDateFr(pr.payDate),
                  nb: pr.payslips.length,
                  cout: formaterMontant(pr.totalEmployerCostCents, baseCurrency),
                })}
                action={<BadgeStatut status={pr.status} />}
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 text-left">{pDict.cycles.colEmploye}</th>
                        <th className="py-2 text-right">{pDict.cycles.colBrut}</th>
                        <th className="py-2 text-right">
                          {pr.payslips[0]?.employeeSocialLabel || paiePack.employeeSocialLabel} (
                          {paiePack.employeeSocialRatePercent}%)
                        </th>
                        <th className="py-2 text-right">
                          {pr.payslips[0]?.incomeTaxLabel || paiePack.incomeTaxLabel}
                        </th>
                        <th className="py-2 text-right">{pDict.cycles.colNetAPayer}</th>
                        <th className="py-2 text-right">{pDict.cycles.colBulletinPdf}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {pr.payslips.map((ps) => {
                        const emp = company.employees.find((e) => e.id === ps.employeeId);
                        return (
                          <tr key={ps.id}>
                            <td className="py-2 font-medium">{ps.employeeName}</td>
                            <td className="py-2 text-right font-mono tabular-nums">
                              {formaterMontant(ps.grossSalaryCents, baseCurrency, false)}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums text-slate-500">
                              {formaterMontant(ps.onaEmployeeCents, baseCurrency, false)}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums text-slate-500">
                              {formaterMontant(ps.iriTaxCents, baseCurrency, false)}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                              {formaterMontant(ps.netPayableCents, baseCurrency)}
                            </td>
                            <td className="py-2 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  genererPdfBulletinPaie({
                                    payslip: ps,
                                    company: company.settings,
                                    employeeRole: emp?.roleTitle || pDict.cycles.roleEmployeFallback,
                                    employeeCode: emp?.code || 'EMP',
                                  })
                                }
                                className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5" /> {pDict.cycles.pdfBtn}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Carte>
            ))
          )}
        </div>
      )}

      {tab === 'employes' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <BoutonSecondaire onClick={() => setImportEmpOpen(true)}>
              <Upload className="w-3.5 h-3.5" /> {pDict.importMasse.boutonOuvrir}
            </BoutonSecondaire>
            <BoutonPrincipal onClick={() => setNewEmpOpen(true)}>
              <Plus className="w-3.5 h-3.5" /> {pDict.nouvelEmployeBtn}
            </BoutonPrincipal>
          </div>
          <TableauDonnees
            data={company.employees}
            columns={[
              { key: 'code', header: pDict.employes.colMatricule, render: (e) => <span className="font-mono text-xs">{e.code}</span> },
              {
                key: 'name',
                header: pDict.employes.colNomPoste,
                render: (e) => (
                  <div>
                    <div className="text-xs font-semibold">
                      {e.firstName} {e.lastName}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {e.roleTitle} · {e.department}
                    </div>
                  </div>
                ),
              },
              { key: 'contract', header: pDict.employes.colContrat, render: (e) => <span className="text-xs">{e.contractType}</span> },
              {
                key: 'sal',
                header: pDict.employes.colSalaireBase,
                align: 'right',
                render: (e) => <span className="text-xs font-semibold">{formaterMontant(e.baseSalaryCents, baseCurrency)}</span>,
              },
              {
                key: 'lv',
                header: pDict.employes.colSoldeConges,
                align: 'right',
                render: (e) => <span className="font-mono text-xs">{t('paie.employes.joursSuffixe', '', { n: e.leaveBalanceDays })}</span>,
              },
            ]}
          />
        </div>
      )}

      {tab === 'conges' && (
        <TableauDonnees
          data={company.leaveRequests}
          columns={[
            {
              key: 'emp',
              header: pDict.conges.colEmploye,
              render: (l) => {
                const emp = company.employees.find((e) => e.id === l.employeeId);
                return (
                  <span className="text-xs font-semibold">
                    {emp ? `${emp.firstName} ${emp.lastName}` : '—'}
                  </span>
                );
              },
            },
            {
              key: 'type',
              header: pDict.conges.colType,
              render: (l) => <span className="text-xs">{pDict.conges.types[l.type] || l.type}</span>,
            },
            {
              key: 'dates',
              header: pDict.conges.colPeriode,
              render: (l) => (
                <span className="font-mono text-xs">
                  {formaterDateFr(l.startDate)} → {formaterDateFr(l.endDate)} {t('paie.conges.joursCount', '', { n: l.daysCount })}
                </span>
              ),
            },
            { key: 'st', header: pDict.conges.colStatut, render: (l) => <BadgeStatut status={l.status} /> },
            {
              key: 'act',
              header: pDict.conges.colDecision,
              align: 'right',
              render: (l) =>
                l.status === 'en_attente' ? (
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => void mettreAJourStatutConge(l.id, 'approuvé')}
                      className="p-1 text-emerald-600 hover:bg-emerald-50 rounded cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void mettreAJourStatutConge(l.id, 'refusé')}
                      className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <span className="text-xs text-slate-400">{pDict.conges.traitee}</span>
                ),
            },
          ]}
        />
      )}

      {tab === 'notes_frais' && <OngletNotesFrais />}

      {tab === 'prestataires' && <OngletPrestataires />}

      <Modale open={newEmpOpen} onClose={() => setNewEmpOpen(false)} title={pDict.modaleEmploye.titre} maxWidthClass="max-w-md">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!firstName || !lastName) return;
            const res = await ajouterEmploye({
              id: identifiantSuivantMoteur('emp'),
              code: `EMP-${String(company.employees.length + 1).padStart(2, '0')}`,
              firstName,
              lastName,
              roleTitle: roleTitle || pDict.employes.roleDefaut,
              department: pDict.employes.deptDefaut,
              email: `${firstName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'collaborateur'}@${domainFallback}`,
              phone: company.settings.phone || '',
              hireDate: todayIso,
              contractType: 'CDI',
              baseSalaryCents: versCentimes(parseFloat(baseSalary) || 0, baseCurrency),
              transportAllowanceCents: 0,
              paymentMethod: 'virement',
              leaveBalanceDays: 15,
              isActive: true,
            });
            if (res.ok) {
              setFirstName('');
              setLastName('');
              setNewEmpOpen(false);
            }
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">{pDict.modaleEmploye.prenom}</label>
              <input
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">{pDict.modaleEmploye.nom}</label>
              <input
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold mb-1">{pDict.modaleEmploye.poste}</label>
            <input
              value={roleTitle}
              onChange={(e) => setRoleTitle(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">{t('paie.modaleEmploye.salaireMensuel', '', { devise: baseCurrency })}</label>
            <input
              type="number"
              min={salaryStep}
              step={salaryStep}
              required
              value={baseSalary}
              onChange={(e) => setBaseSalary(e.target.value)}
              className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <BoutonSecondaire onClick={() => setNewEmpOpen(false)}>{pDict.modaleEmploye.annuler}</BoutonSecondaire>
            <BoutonPrincipal type="submit">{pDict.modaleEmploye.creer}</BoutonPrincipal>
          </div>
        </form>
      </Modale>

      <Modale
        open={runModalOpen}
        onClose={() => setRunModalOpen(false)}
        title={pDict.modaleCycle.titre}
        maxWidthClass="max-w-md"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (savingCycle) return;
            setSavingCycle(true);
            try {
              const res = await executerPaieMensuelle(
                periodLabel,
                payDate,
                payImmediate,
                company.bankAccounts[0]?.id
              );
              if (res.ok) setRunModalOpen(false);
            } finally {
              setSavingCycle(false);
            }
          }}
          className="space-y-3 text-xs"
        >
          <div>
            <label className="block font-semibold mb-1">{pDict.modaleCycle.periodeLabel}</label>
            <input
              required
              value={periodLabel}
              onChange={(e) => setPeriodLabel(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">{pDict.modaleCycle.dateLabel}</label>
            <input
              type="date"
              value={payDate}
              onChange={(e) => setPayDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={payImmediate}
              onChange={(e) => setPayImmediate(e.target.checked)}
            />
            <span>{t('paie.modaleCycle.decaisserLabel', '', { banque: bankLabel })}</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <BoutonSecondaire onClick={() => setRunModalOpen(false)}>{pDict.modaleCycle.annuler}</BoutonSecondaire>
            <BoutonPrincipal type="submit" disabled={savingCycle}>
              {pDict.modaleCycle.lancer}
            </BoutonPrincipal>
          </div>
        </form>
      </Modale>

      <ModaleImportMassePaie
        open={importEmpOpen}
        type="employes"
        onClose={() => setImportEmpOpen(false)}
      />
    </div>
  );
}
