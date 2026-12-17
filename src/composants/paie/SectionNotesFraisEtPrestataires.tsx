// ============================================================================
// EXTENSIONS PAIE : NOTES DE FRAIS EMPLOYÉS (4280 -> 11xx) & PRESTATAIRES
// ============================================================================

import React, { useMemo, useState } from 'react';
import { Check, Download, Plus, Receipt, Upload, X } from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { calculerSynthesePrestataires } from '../../moteur/moteurAvance';
import type { NoteFraisEmploye } from '../../types/comptabilite';
import { exporterVersCsv, exporterVersExcel } from '../../utilitaires/exportations';
import {
  dateDuJourDansFuseau,
  depuisCentimes,
  formaterDateFr,
  formaterMontant,
  pourcentageDeCentimes,
  versCentimes,
} from '../../utilitaires/monnaie';
import { utiliserTraduction } from '../../traductions';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  Modale,
  TableauDonnees,
} from '../interface/ComposantsCommuns';
import { ModaleImportMassePaie } from './ModaleImportMassePaie';

// ----------------------------------------------------------------------------
// 1. NOTES DE FRAIS EMPLOYÉS (SOUMISSION -> APPROBATION 4280 -> REMBOURSEMENT)
// ----------------------------------------------------------------------------
export function OngletNotesFrais() {
  const { dict, t } = utiliserTraduction();
  const nDict = dict.notesFraisEtPrestataires.notes;
  const {
    obtenirEntrepriseActive,
    soumettreNoteFrais,
    approuverNoteFrais,
    rembourserNoteFrais,
    refuserNoteFrais,
  } = utiliserMagasinApplication();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);

  const [nouveauOuvert, setNouveauOuvert] = useState(false);
  const [importMasseOuvert, setImportMasseOuvert] = useState(false);
  const [employeId, setEmployeId] = useState(entreprise.employees[0]?.id || '');
  const [date, setDate] = useState(todayIso);
  const [compteId, setCompteId] = useState(
    entreprise.accounts.find((a) => a.code === '6150')?.id || entreprise.accounts[0]?.id || ''
  );
  const [tauxTaxeId, setTauxTaxeId] = useState(
    entreprise.taxRates.find((t) => !t.isWithholding && t.isActive)?.id || entreprise.taxRates[0]?.id || ''
  );
  const [projetId, setProjetId] = useState('');
  const [description, setDescription] = useState('');
  const [montantHt, setMontantHt] = useState('150');

  const [cibleRemboursement, setCibleRemboursement] = useState<NoteFraisEmploye | null>(null);
  const [banqueRemboursementId, setBanqueRemboursementId] = useState(entreprise.bankAccounts[0]?.id || '');
  const [dateRemboursement, setDateRemboursement] = useState(todayIso);

  const notes = entreprise.expenseClaims || [];

  const gererSoumission = async (e: React.FormEvent) => {
    e.preventDefault();
    const emp = entreprise.employees.find((x) => x.id === employeId);
    const sousTotalCentimes = versCentimes(parseFloat(montantHt) || 0, baseCurrency);
    if (!emp || sousTotalCentimes <= 0 || !description.trim()) return;
    const tr = entreprise.taxRates.find((t) => t.id === tauxTaxeId);
    const taxeCentimes = pourcentageDeCentimes(sousTotalCentimes, tr?.ratePercent || 0);

    const res = await soumettreNoteFrais({
      employeeId: emp.id,
      employeeName: `${emp.firstName} ${emp.lastName}`,
      date,
      categoryAccountId: compteId,
      taxRateId: tauxTaxeId,
      projectId: projetId || undefined,
      description: description.trim(),
      subtotalCents: sousTotalCentimes,
      taxCents: taxeCentimes,
      totalCents: sousTotalCentimes + taxeCentimes,
    });
    if (res.ok) {
      setDescription('');
      setNouveauOuvert(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-500">
          {nDict.circuitDescription}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <BoutonSecondaire onClick={() => setImportMasseOuvert(true)}>
            <Upload className="w-3.5 h-3.5" /> {dict.paie.importMasse.boutonOuvrir}
          </BoutonSecondaire>
          <BoutonPrincipal onClick={() => setNouveauOuvert(true)}>
            <Plus className="w-3.5 h-3.5" /> {nDict.nouvelleBtn}
          </BoutonPrincipal>
        </div>
      </div>

      <TableauDonnees
        data={notes}
        searchPlaceholder={nDict.recherchePlaceholder}
        searchFilter={(c, q) =>
          c.number.toLowerCase().includes(q) ||
          c.employeeName.toLowerCase().includes(q) ||
          c.description.toLowerCase().includes(q)
        }
        emptyTitle={nDict.videTitre}
        emptyDescription={nDict.videDesc}
        columns={[
          { key: 'num', header: nDict.colNum, render: (c) => <span className="font-mono text-xs font-semibold">{c.number}</span> },
          { key: 'date', header: nDict.colDate, render: (c) => <span className="font-mono text-xs">{formaterDateFr(c.date)}</span> },
          {
            key: 'emp',
            header: nDict.colEmployeMotif,
            render: (c) => (
              <div>
                <div className="text-xs font-semibold">{c.employeeName}</div>
                <div className="text-[11px] text-slate-400">
                  {c.description}
                  {c.projectId && ` · ${entreprise.projects.find((p) => p.id === c.projectId)?.code || nDict.projetFallback}`}
                </div>
              </div>
            ),
          },
          {
            key: 'tot',
            header: nDict.colTotalTtc,
            align: 'right',
            render: (c) => <span className="text-xs font-semibold">{formaterMontant(c.totalCents, baseCurrency)}</span>,
          },
          { key: 'st', header: nDict.colStatut, render: (c) => <BadgeStatut status={c.status} /> },
          {
            key: 'act',
            header: nDict.colActions,
            align: 'right',
            render: (c) => (
              <div className="flex items-center justify-end gap-1.5">
                {c.status === 'soumise' && (
                  <>
                    <BoutonPrincipal onClick={() => void approuverNoteFrais(c.id)}>
                      <Check className="w-3 h-3" /> {nDict.approuver}
                    </BoutonPrincipal>
                    <BoutonSecondaire onClick={() => void refuserNoteFrais(c.id)}>
                      <X className="w-3 h-3" /> {nDict.refuser}
                    </BoutonSecondaire>
                  </>
                )}
                {c.status === 'approuvée' && (
                  <BoutonPrincipal onClick={() => setCibleRemboursement(c)}>
                    <Receipt className="w-3 h-3" /> {nDict.rembourser}
                  </BoutonPrincipal>
                )}
                {(c.status === 'remboursée' || c.status === 'refusée') && (
                  <span className="text-[11px] text-slate-400">
                    {c.status === 'remboursée' && c.reimbursedAt
                      ? t('notesFraisEtPrestataires.notes.payeeLe', '', { date: formaterDateFr(c.reimbursedAt) })
                      : nDict.cloturee}
                  </span>
                )}
              </div>
            ),
          },
        ]}
      />

      {nouveauOuvert && (
        <Modale open={true} onClose={() => setNouveauOuvert(false)} title={nDict.modaleTitre} maxWidthClass="max-w-md">
          <form onSubmit={gererSoumission} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold mb-1">{nDict.labelEmploye}</label>
                <select value={employeId} onChange={(e) => setEmployeId(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
                  {entreprise.employees.map((e) => (
                    <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{nDict.labelDate}</label>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">{nDict.labelDescription}</label>
              <input required value={description} onChange={(e) => setDescription(e.target.value)} placeholder={nDict.placeholderDescription} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold mb-1">{nDict.labelCompteCharge}</label>
                <select value={compteId} onChange={(e) => setCompteId(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
                  {entreprise.accounts.filter((a) => a.nature === 'charges').map((a) => (
                    <option key={a.id} value={a.id}>{a.code} {a.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{nDict.labelProjetOpt}</label>
                <select value={projetId} onChange={(e) => setProjetId(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
                  <option value="">{nDict.aucunProjet}</option>
                  {entreprise.projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold mb-1">
                  {t('notesFraisEtPrestataires.notes.labelMontantHt', '', { devise: baseCurrency })}
                </label>
                <input type="number" step="0.01" required value={montantHt} onChange={(e) => setMontantHt(e.target.value)} className="w-full px-2.5 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{nDict.labelTaxe}</label>
                <select value={tauxTaxeId} onChange={(e) => setTauxTaxeId(e.target.value)} className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
                  {entreprise.taxRates.filter((t) => !t.isWithholding).map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setNouveauOuvert(false)}>{nDict.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit">{nDict.soumettre}</BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}

      {cibleRemboursement && (
        <Modale
          open={true}
          onClose={() => setCibleRemboursement(null)}
          title={t('notesFraisEtPrestataires.notes.modaleRembTitre', '', {
            num: cibleRemboursement.number,
            nom: cibleRemboursement.employeeName,
          })}
          maxWidthClass="max-w-md"
        >
          <div className="space-y-3 text-xs">
            <div>
              <strong>{nDict.montantARembourser}</strong>{' '}
              <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                {formaterMontant(cibleRemboursement.totalCents, baseCurrency)}
              </span>
            </div>
            <div>
              <label className="block font-semibold mb-1">{nDict.compteBancaireLabel}</label>
              <select value={banqueRemboursementId} onChange={(e) => setBanqueRemboursementId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
                {entreprise.bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>{b.name} ({b.currency})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">{nDict.dateRembLabel}</label>
              <input type="date" value={dateRemboursement} onChange={(e) => setDateRemboursement(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setCibleRemboursement(null)}>{nDict.annuler}</BoutonSecondaire>
              <BoutonPrincipal
                onClick={async () => {
                  const res = await rembourserNoteFrais(cibleRemboursement.id, banqueRemboursementId, dateRemboursement);
                  if (res.ok) setCibleRemboursement(null);
                }}
              >
                {nDict.confirmerDecaissement}
              </BoutonPrincipal>
            </div>
          </div>
        </Modale>
      )}

      <ModaleImportMassePaie
        open={importMasseOuvert}
        type="notes_frais"
        onClose={() => setImportMasseOuvert(false)}
      />
    </div>
  );
}

// ----------------------------------------------------------------------------
// 2. PRESTATAIRES INDÉPENDANTS & RÉCAPITULATIF ANNUEL DES RETENUES
// ----------------------------------------------------------------------------
export function OngletPrestataires() {
  const { dict, t } = utiliserTraduction();
  const prDict = dict.notesFraisEtPrestataires.prestataires;
  const { obtenirEntrepriseActive } = utiliserMagasinApplication();
  const [importMasseOuvert, setImportMasseOuvert] = useState(false);
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const taxIdLabel = entreprise.settings.taxIdLabel || prDict.idFiscalDefaut;
  const taxAuthority = entreprise.settings.taxAuthorityName || prDict.autoriteDefaut;

  const syntheses = useMemo(
    () =>
      calculerSynthesePrestataires(
        entreprise.vendors,
        entreprise.purchaseDocuments,
        entreprise.vendorPayments
      ),
    [entreprise.vendors, entreprise.purchaseDocuments, entreprise.vendorPayments]
  );

  const gererExport = (fmt: 'csv' | 'excel') => {
    const lignes = syntheses.map((s) => ({
      Code: s.vendor.code,
      Prestataire: s.vendor.name,
      IdentifiantFiscal: s.vendor.nif || '—',
      Devise: baseCurrency,
      NbFactures: s.documentsCount,
      TotalFacture: depuisCentimes(s.totalBilledBaseCents, baseCurrency),
      RetenuesSource: depuisCentimes(s.totalWithholdingBaseCents, baseCurrency),
      TotalPaye: depuisCentimes(s.paidBaseCents, baseCurrency),
    }));
    if (fmt === 'excel') exporterVersExcel('etat_prestataires_annuel.xlsx', prDict.exportFeuille, lignes);
    else exporterVersCsv('etat_prestataires_annuel.csv', lignes);
  };

  return (
    <Carte
      title={prDict.titre}
      subtitle={t('notesFraisEtPrestataires.prestataires.sousTitre', '', { autorite: taxAuthority })}
      action={
        <div className="flex flex-wrap gap-2">
          <BoutonSecondaire onClick={() => setImportMasseOuvert(true)}>
            <Upload className="w-3.5 h-3.5" /> {dict.paie.importMasse.boutonOuvrir}
          </BoutonSecondaire>
          <BoutonSecondaire onClick={() => gererExport('csv')}>
            <Download className="w-3.5 h-3.5" /> {prDict.csvBtn}
          </BoutonSecondaire>
          <BoutonSecondaire onClick={() => gererExport('excel')}>
            <Download className="w-3.5 h-3.5" /> {prDict.excelBtn}
          </BoutonSecondaire>
        </div>
      }
    >
      {syntheses.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-500">
          {prDict.aucunPrestataire}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 text-left">{prDict.colPrestataire}</th>
                <th className="py-2 text-left">{t('notesFraisEtPrestataires.prestataires.colIdFiscal', '', { label: taxIdLabel })}</th>
                <th className="py-2 text-right">{prDict.colFactures}</th>
                <th className="py-2 text-right">{prDict.colTotalFacture}</th>
                <th className="py-2 text-right">{prDict.colRetenue}</th>
                <th className="py-2 text-right">{prDict.colNetPaye}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {syntheses.map((s) => (
                <tr key={s.vendor.id}>
                  <td className="py-2.5">
                    <div className="font-semibold">{s.vendor.name}</div>
                    <div className="text-[11px] text-slate-400">{s.vendor.email}</div>
                  </td>
                  <td className="py-2.5 font-mono text-slate-500">{s.vendor.nif || '—'}</td>
                  <td className="py-2.5 text-right font-mono">{s.documentsCount}</td>
                  <td className="py-2.5 text-right font-mono tabular-nums font-semibold">
                    {formaterMontant(s.totalBilledBaseCents, baseCurrency)}
                  </td>
                  <td className="py-2.5 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                    {formaterMontant(s.totalWithholdingBaseCents, baseCurrency)}
                  </td>
                  <td className="py-2.5 text-right font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                    {formaterMontant(s.paidBaseCents, baseCurrency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ModaleImportMassePaie
        open={importMasseOuvert}
        type="prestataires"
        onClose={() => setImportMasseOuvert(false)}
      />
    </Carte>
  );
}
