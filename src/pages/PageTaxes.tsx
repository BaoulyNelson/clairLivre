// ============================================================================
// MODULE 3.5 BIS — TAXES (TVA / TCA / TAXE DE VENTE, RETENUES, DÉCLARATIONS)
// ============================================================================

import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileCheck2, Pencil, Plus } from 'lucide-react';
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
import { obtenirPackPays } from '../configuration/packsPays';
import {
  AVERTISSEMENT_FISCAL_GLOBAL,
  listerParametresFiscauxPourAudit,
  VERSION_REGLES_FISCALES_HT,
} from '../configuration/regles_fiscales_ht';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { utiliserTraduction } from '../traductions';
import {
  calculerSyntheseTaxes,
  identifiantSuivantMoteur,
} from '../moteur/moteurComptable';
import type { TauxTaxe } from '../types/comptabilite';
import {
  dateDuJourDansFuseau,
  formaterDateFr,
  formaterMontant,
  formaterMontantCompact,
} from '../utilitaires/monnaie';

export function PageTaxes() {
  const {
    obtenirEntrepriseActive,
    enregistrerTauxTaxe,
    creerDeclarationTaxe,
    payerDeclarationTaxe,
    currentUserRole,
    isSuperuser,
  } = utiliserMagasinApplication();
  const { langue, dict, t } = utiliserTraduction();
  const tx = dict.taxes;
  const intlLocale = langue === 'en' ? 'en-US' : langue === 'es' ? 'es-ES' : 'fr-FR';
  const company = obtenirEntrepriseActive();
  const baseCurrency = company.settings.primaryCurrency || 'USD';
  const pack = obtenirPackPays(company.settings.countryPackCode || company.settings.countryCode);
  const taxLabel = company.settings.indirectTaxLabel || pack.indirectTaxName;
  const taxAuthority = company.settings.taxAuthorityName || pack.taxAuthorityName;
  const isHaitiPack = (company.settings.countryPackCode || pack.code) === 'HT_PCGH';
  const todayIso = dateDuJourDansFuseau(company.settings.timezone);
  const canManageTaxes =
    isSuperuser || ['Propriétaire', 'Administrateur', 'Comptable'].includes(currentUserRole);

  const periodRange = useMemo(() => {
    const dates = [
      ...company.salesDocuments.map((d) => d.date),
      ...company.purchaseDocuments.map((d) => d.date),
    ]
      .filter(Boolean)
      .sort();
    const refDate = dates.length > 0 ? dates[dates.length - 1] : todayIso;
    const ym = refDate.slice(0, 7);
    const [yStr, mStr] = ym.split('-');
    const y = Number(yStr) || 2026;
    const m = Number(mStr) || 1;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const labelDate = new Date(Date.UTC(y, m - 1, 15));
    const periodLabel = labelDate.toLocaleDateString(intlLocale, {
      month: 'long',
      year: 'numeric',
    });
    return {
      startDate: `${ym}-01`,
      endDate: `${ym}-${String(lastDay).padStart(2, '0')}`,
      periodLabel: periodLabel.charAt(0).toUpperCase() + periodLabel.slice(1),
    };
  }, [company.salesDocuments, company.purchaseDocuments, intlLocale, todayIso]);

  const tauxDefautCreation = String(
    company.taxRates.find((r) => !r.isWithholding && r.ratePercent > 0)?.ratePercent ?? 10
  );

  const [tab, setTab] = useState('declarations');
  const [taxModalOpen, setTaxModalOpen] = useState(false);
  const [editingTax, setEditingTax] = useState<TauxTaxe | null>(null);
  const [taxCode, setTaxCode] = useState('');
  const [taxName, setTaxName] = useState('');
  const [taxPercent, setTaxPercent] = useState(tauxDefautCreation);
  const [taxScope, setTaxScope] = useState<TauxTaxe['scope']>('les_deux');
  const [isWithholding, setIsWithholding] = useState(false);
  const [taxIsActive, setTaxIsActive] = useState(true);
  const [savingTax, setSavingTax] = useState(false);
  const [togglingTaxId, setTogglingTaxId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [showAuditParams, setShowAuditParams] = useState(false);

  const fiscalParams = useMemo(() => listerParametresFiscauxPourAudit(), []);

  const periodSummary = useMemo(
    () =>
      calculerSyntheseTaxes({
        salesDocuments: company.salesDocuments,
        purchaseDocuments: company.purchaseDocuments,
        startDate: periodRange.startDate,
        endDate: periodRange.endDate,
      }),
    [company.salesDocuments, company.purchaseDocuments, periodRange.startDate, periodRange.endDate]
  );

  const codePrefix = taxLabel.replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase() || 'TVA';
  const codePlaceholder = t('taxes.codeTaxePlaceholder', '', { prefix: codePrefix });

  const libellePortee = (scope: TauxTaxe['scope']) => {
    if (scope === 'ventes') return tx.porteeVentes;
    if (scope === 'achats') return tx.porteeAchats;
    return tx.porteeLesDeux;
  };

  const ouvrirCreationTaxe = () => {
    setEditingTax(null);
    setTaxCode('');
    setTaxName('');
    setTaxPercent(tauxDefautCreation);
    setTaxScope('les_deux');
    setIsWithholding(false);
    setTaxIsActive(true);
    setFormError(null);
    setTaxModalOpen(true);
  };

  const ouvrirEditionTaxe = (rate: TauxTaxe) => {
    setEditingTax(rate);
    setTaxCode(rate.code);
    setTaxName(rate.name);
    setTaxPercent(String(rate.ratePercent));
    setTaxScope(rate.scope || 'les_deux');
    setIsWithholding(Boolean(rate.isWithholding));
    setTaxIsActive(rate.isActive !== false);
    setFormError(null);
    setTaxModalOpen(true);
  };

  const fermerModaleTaxe = () => {
    if (savingTax) return;
    setTaxModalOpen(false);
    setEditingTax(null);
    setFormError(null);
  };

  const basculerActifTaxe = async (rate: TauxTaxe) => {
    if (!canManageTaxes || togglingTaxId) return;
    setTogglingTaxId(rate.id);
    try {
      await enregistrerTauxTaxe({
        ...rate,
        isActive: rate.isActive === false,
      });
    } finally {
      setTogglingTaxId(null);
    }
  };

  const soumettreTaxe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageTaxes || savingTax) return;
    const codeClean = taxCode.trim().toUpperCase();
    const nameClean = taxName.trim();
    const rateNum = Number(String(taxPercent).replace(',', '.'));
    if (!codeClean || !nameClean) return;
    if (!Number.isFinite(rateNum) || rateNum < 0 || rateNum > 100) {
      setFormError('Le taux (%) doit être compris entre 0 et 100.');
      return;
    }

    const defaultCategory: TauxTaxe['category'] = isWithholding
      ? 'retenue_source'
      : rateNum === 0 && !editingTax
        ? 'exonere'
        : taxLabel.toUpperCase().includes('TVA')
          ? 'tva'
          : taxLabel.toUpperCase().includes('TCA')
            ? 'tca'
            : 'taxe_vente';

    const categoryFinal: TauxTaxe['category'] = editingTax
      ? isWithholding
        ? editingTax.isWithholding
          ? editingTax.category
          : 'retenue_source'
        : editingTax.category === 'retenue_source'
          ? defaultCategory
          : editingTax.category
      : defaultCategory;

    const collectedAccountId = editingTax
      ? editingTax.isWithholding === isWithholding
        ? editingTax.collectedAccountId
        : isWithholding
          ? 'acc_2420'
          : 'acc_2410'
      : isWithholding
        ? 'acc_2420'
        : 'acc_2410';

    const deductibleAccountId = editingTax
      ? editingTax.isWithholding === isWithholding
        ? editingTax.deductibleAccountId
        : isWithholding
          ? 'acc_1420'
          : 'acc_1410'
      : isWithholding
        ? 'acc_1420'
        : 'acc_1410';

    setSavingTax(true);
    setFormError(null);
    try {
      const res = await enregistrerTauxTaxe({
        id: editingTax ? editingTax.id : identifiantSuivantMoteur('tax'),
        code: codeClean,
        name: nameClean,
        ratePercent: Math.round(rateNum * 1000) / 1000,
        scope: taxScope,
        category: categoryFinal,
        isCompound: editingTax ? editingTax.isCompound : false,
        isWithholding,
        collectedAccountId,
        deductibleAccountId,
        isActive: taxIsActive,
      });
      if (res.ok) {
        setTaxCode('');
        setTaxName('');
        setEditingTax(null);
        setTaxModalOpen(false);
        setTab('taux');
      } else if (res.error) {
        setFormError(res.error);
      }
    } finally {
      setSavingTax(false);
    }
  };

  return (
    <div className="space-y-6">
      <EntetePage
        title={t('taxes.titre', '', { taxLabel })}
        subtitle={t('taxes.sousTitre', '', {
          norme: pack.accountingStandard,
          taxLabel,
          authority: taxAuthority,
        })}
        actions={
          <>
            {canManageTaxes && (
              <BoutonSecondaire onClick={ouvrirCreationTaxe}>
                <Plus className="w-4 h-4" /> {tx.nouveauTaux}
              </BoutonSecondaire>
            )}
            <BoutonPrincipal
              onClick={() =>
                void creerDeclarationTaxe(periodRange.startDate, periodRange.endDate, periodRange.periodLabel)
              }
            >
              {t('taxes.preparerDeclaration', '', { periode: periodRange.periodLabel })}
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
              {t('taxes.alerteTitre', '', { pack: pack.label })}
            </div>
            <div className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5">
              {isHaitiPack ? (
                <>
                  {AVERTISSEMENT_FISCAL_GLOBAL} · {tx.referentielVersionne}{' '}
                  <span className="font-mono font-semibold">{VERSION_REGLES_FISCALES_HT}</span>
                </>
              ) : (
                t('taxes.adminConfiguree', '', {
                  note: pack.payrollRules.taxAuthorityNote,
                  authority: taxAuthority,
                })
              )}
            </div>
          </div>
        </div>
        <BoutonSecondaire onClick={() => setShowAuditParams((v) => !v)}>
          <FileCheck2 className="w-3.5 h-3.5" />
          {showAuditParams ? tx.masquerReferentiel : tx.sourcesParametres}
        </BoutonSecondaire>
      </div>

      {showAuditParams &&
        (isHaitiPack ? (
          <Carte
            title={t('taxes.refTitre', '', { version: VERSION_REGLES_FISCALES_HT })}
            subtitle={tx.refSousTitre}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 text-left">{tx.colCodeParam}</th>
                    <th className="py-2 text-right">{tx.colValeur}</th>
                    <th className="py-2 text-left pl-3">{tx.colDateEffet}</th>
                    <th className="py-2 text-left">{tx.colSource}</th>
                    <th className="py-2 text-right">{tx.colMention}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {fiscalParams.map((p) => (
                    <tr key={p.code}>
                      <td className="py-2 pr-3">
                        <div className="font-mono font-bold text-emerald-700 dark:text-emerald-400">{p.code}</div>
                        <div className="font-medium text-slate-800 dark:text-slate-200">{p.libelle}</div>
                        {p.note && <div className="text-[11px] text-slate-500 mt-0.5">{p.note}</div>}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums whitespace-nowrap">
                        {p.valeur === null ? (
                          <span className="text-slate-400 italic">{tx.nonDetermine}</span>
                        ) : (
                          <span className="font-semibold">
                            {p.valeur} {p.unite}
                          </span>
                        )}
                      </td>
                      <td className="py-2 pl-3 font-mono whitespace-nowrap">{p.dateEffet}</td>
                      <td className="py-2 text-slate-600 dark:text-slate-400 max-w-xs">{p.sourceAVerifier}</td>
                      <td className="py-2 text-right whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-semibold text-[10px]">
                          {p.mention}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Carte>
        ) : (
          <Carte
            title={t('taxes.profilActifTitre', '', { pack: pack.label })}
            subtitle={t('taxes.profilActifSousTitre', '', {
              norme: pack.accountingStandard,
              taxLabel,
              authority: taxAuthority,
            })}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 text-left">{tx.colCode}</th>
                    <th className="py-2 text-left">{tx.colTaxePack}</th>
                    <th className="py-2 text-right">{tx.colTaux}</th>
                    <th className="py-2 text-left pl-3">{tx.colType}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pack.defaultTaxRates.map((tr) => (
                    <tr key={tr.id}>
                      <td className="py-2 font-mono font-bold text-emerald-700 dark:text-emerald-400">{tr.code}</td>
                      <td className="py-2 font-medium">{tr.name}</td>
                      <td className="py-2 text-right font-mono tabular-nums font-semibold">{tr.ratePercent} %</td>
                      <td className="py-2 pl-3 text-slate-500">
                        {tr.isWithholding ? tx.typeRetenue : tx.typeIndirecte}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Carte>
        ))}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <CarteStatistique
          label={t('taxes.collecteeKpi', '', { taxLabel, periode: periodRange.periodLabel })}
          value={formaterMontantCompact(periodSummary.tcaCollectedCents, baseCurrency)}
          valueTitle={formaterMontant(periodSummary.tcaCollectedCents, baseCurrency)}
          meta={t('taxes.baseVentes', '', {
            montant: formaterMontantCompact(periodSummary.taxableSalesCents, baseCurrency),
          })}
        />
        <CarteStatistique
          label={t('taxes.deductibleKpi', '', { taxLabel, periode: periodRange.periodLabel })}
          value={formaterMontantCompact(periodSummary.tcaDeductibleCents, baseCurrency)}
          valueTitle={formaterMontant(periodSummary.tcaDeductibleCents, baseCurrency)}
          meta={t('taxes.baseAchats', '', {
            montant: formaterMontantCompact(periodSummary.taxablePurchasesCents, baseCurrency),
          })}
        />
        <CarteStatistique
          label={tx.retenuesKpi}
          value={formaterMontantCompact(periodSummary.withholdingCollectedCents, baseCurrency)}
          valueTitle={formaterMontant(periodSummary.withholdingCollectedCents, baseCurrency)}
          meta={tx.retenuesMeta}
        />
        <CarteStatistique
          label={t('taxes.soldeNetKpi', '', { periode: periodRange.periodLabel })}
          value={formaterMontantCompact(periodSummary.netTcaPayableCents, baseCurrency)}
          valueTitle={formaterMontant(periodSummary.netTcaPayableCents, baseCurrency)}
          tone="warning"
          meta={t('taxes.declarationMeta', '', { authority: taxAuthority })}
        />
      </div>

      <OngletsSegmentes
        activeTab={tab}
        onChange={setTab}
        tabs={[
          { id: 'declarations', label: tx.ongletDeclarations, count: company.taxDeclarations.length },
          { id: 'taux', label: tx.ongletTaux, count: company.taxRates.length },
        ]}
      />

      {tab === 'declarations' && (
        <TableauDonnees
          data={company.taxDeclarations}
          columns={[
            { key: 'per', header: tx.colPeriode, render: (d) => <span className="font-semibold text-xs">{d.periodLabel}</span> },
            { key: 'due', header: tx.colEcheance, render: (d) => <span className="font-mono text-xs">{formaterDateFr(d.dueDate)}</span> },
            {
              key: 'col',
              header: t('taxes.colCollectee', '', { taxLabel }),
              align: 'right',
              render: (d) => <span className="text-xs font-mono tabular-nums">{formaterMontant(d.tcaCollectedCents, baseCurrency)}</span>,
            },
            {
              key: 'ded',
              header: t('taxes.colDeductible', '', { taxLabel }),
              align: 'right',
              render: (d) => <span className="text-xs font-mono tabular-nums">{formaterMontant(d.tcaDeductibleCents, baseCurrency)}</span>,
            },
            {
              key: 'ret',
              header: tx.colRetenues,
              align: 'right',
              render: (d) => <span className="text-xs font-mono tabular-nums">{formaterMontant(d.withholdingCents, baseCurrency)}</span>,
            },
            {
              key: 'net',
              header: tx.colNetPayer,
              align: 'right',
              render: (d) => <span className="text-xs font-bold font-mono tabular-nums">{formaterMontant(d.netPayableCents, baseCurrency)}</span>,
            },
            { key: 'st', header: tx.colStatut, render: (d) => <BadgeStatut status={d.status} /> },
            {
              key: 'act',
              header: tx.colAction,
              align: 'right',
              render: (d) =>
                d.status !== 'payée' ? (
                  <BoutonPrincipal
                    disabled={!company.bankAccounts[0]?.id}
                    onClick={() => {
                      const bankId = company.bankAccounts[0]?.id;
                      if (bankId) void payerDeclarationTaxe(d.id, bankId, todayIso);
                    }}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> {tx.declarerPayer}
                  </BoutonPrincipal>
                ) : (
                  <span className="text-xs text-slate-400">
                    {t('taxes.regleeLe', '', { date: formaterDateFr(d.paidAt || '') })}
                  </span>
                ),
            },
          ]}
        />
      )}

      {tab === 'taux' && (
        <TableauDonnees
          data={company.taxRates}
          columns={[
            { key: 'code', header: tx.colCode, render: (rate) => <span className="font-mono font-bold text-xs">{rate.code}</span> },
            { key: 'name', header: tx.colLibelleTaxe, render: (rate) => <span className="text-xs font-medium">{rate.name}</span> },
            { key: 'rate', header: tx.colTaux, align: 'right', render: (rate) => <span className="font-mono tabular-nums text-xs font-bold">{rate.ratePercent} %</span> },
            { key: 'scope', header: tx.colPortee, render: (rate) => <span className="text-xs text-slate-600 dark:text-slate-300">{libellePortee(rate.scope)}</span> },
            { key: 'cat', header: tx.colCategorie, render: (rate) => <span className="text-xs capitalize">{rate.category.replace('_', ' ')}</span> },
            { key: 'wh', header: tx.colRetenueSource, render: (rate) => <span className="text-xs">{rate.isWithholding ? tx.ouiDeduite : tx.non}</span> },
            {
              key: 'st',
              header: tx.colStatut,
              render: (rate) =>
                rate.isActive !== false ? (
                  <BadgeStatut status="actif" />
                ) : (
                  <span className="inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap shrink-0 bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                    {tx.statutInactif}
                  </span>
                ),
            },
            ...(canManageTaxes
              ? [
                  {
                    key: 'act',
                    header: tx.colAction,
                    align: 'right' as const,
                    render: (rate: TauxTaxe) => (
                      <div className="flex items-center justify-end gap-1.5">
                        <BoutonSecondaire onClick={() => ouvrirEditionTaxe(rate)}>
                          <Pencil className="w-3.5 h-3.5" /> {tx.modifier}
                        </BoutonSecondaire>
                        <BoutonSecondaire
                          disabled={togglingTaxId === rate.id}
                          onClick={() => basculerActifTaxe(rate)}
                        >
                          {rate.isActive !== false ? tx.desactiver : tx.activer}
                        </BoutonSecondaire>
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}

      <Modale
        open={taxModalOpen}
        onClose={fermerModaleTaxe}
        title={editingTax ? tx.modaleEditionTitre : tx.modaleTitre}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={soumettreTaxe} className="space-y-3 text-xs">
          {formError && (
            <div className="rounded-lg border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {formError}
            </div>
          )}
          <div>
            <label className="block font-semibold mb-1">{tx.codeTaxeLabel}</label>
            <input
              required
              value={taxCode}
              onChange={(e) => setTaxCode(e.target.value)}
              placeholder={codePlaceholder}
              className="w-full px-3 py-2 font-mono uppercase rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">{tx.nomTaxeLabel}</label>
            <input
              required
              value={taxName}
              onChange={(e) => setTaxName(e.target.value)}
              placeholder={t('taxes.nomTaxePlaceholder', '', { taxLabel })}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">{tx.tauxLabel}</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                value={taxPercent}
                onChange={(e) => setTaxPercent(e.target.value)}
                className="w-full px-3 py-2 font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">{tx.porteeLabel}</label>
              <select
                value={taxScope}
                onChange={(e) => setTaxScope(e.target.value as TauxTaxe['scope'])}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="les_deux">{tx.porteeLesDeux}</option>
                <option value="ventes">{tx.porteeVentes}</option>
                <option value="achats">{tx.porteeAchats}</option>
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={isWithholding}
              onChange={(e) => setIsWithholding(e.target.checked)}
            />
            <span>{tx.estRetenueLabel}</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={taxIsActive}
              onChange={(e) => setTaxIsActive(e.target.checked)}
            />
            <span>{tx.statutActifCheckbox}</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <BoutonSecondaire onClick={fermerModaleTaxe} disabled={savingTax}>
              {tx.annuler}
            </BoutonSecondaire>
            <BoutonPrincipal type="submit" disabled={savingTax}>
              {savingTax ? tx.enregistrementEnCours : tx.enregistrer}
            </BoutonPrincipal>
          </div>
        </form>
      </Modale>
    </div>
  );
}
