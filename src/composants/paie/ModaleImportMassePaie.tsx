// ============================================================================
// MODALE IMPORT MASSIF — EMPLOYÉS, PRESTATAIRES & NOTES DE FRAIS (.XLSX / .CSV)
// ============================================================================

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { utiliserTraduction } from '../../traductions';
import {
  analyserTableurImporte,
  telechargerModeleImportMassePaie,
} from '../../utilitaires/exportations';
import {
  analyserEtValiderLignesImportMassePaie,
  revaliderLignesImportMassePaie,
  type ContexteValidationImportMasse,
  type DonneesEmployeImport,
  type DonneesLigneImportMassePaie,
  type DonneesNoteFraisImport,
  type DonneesPrestataireImport,
  type TypeImportMassePaie,
} from '../../utilitaires/importMassePaie';
import { dateDuJourDansFuseau, formaterMontant } from '../../utilitaires/monnaie';
import { BoutonPrincipal, BoutonSecondaire, Modale } from '../interface/ComposantsCommuns';

interface ModaleImportMassePaieProps {
  open: boolean;
  type: TypeImportMassePaie;
  onClose: () => void;
}

export function ModaleImportMassePaie({ open, type, onClose }: ModaleImportMassePaieProps) {
  const { dict, t } = utiliserTraduction();
  const imDict = dict.paie.importMasse;
  const { obtenirEntrepriseActive, importerMassePaie } = utiliserMagasinApplication();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [donneesLignes, setDonneesLignes] = useState<DonneesLigneImportMassePaie[]>([]);
  const [filtreErreurs, setFiltreErreurs] = useState(false);
  const [erreurLecture, setErreurLecture] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [confirmationDoublons, setConfirmationDoublons] = useState(false);
  const [rapport, setRapport] = useState<{
    createdCount: number;
    rejected: { rowIndex: number; label?: string; reason: string }[];
  } | null>(null);

  const ctxValidation: ContexteValidationImportMasse = useMemo(
    () => ({
      primaryCurrency: baseCurrency,
      todayIso,
      employees: entreprise.employees,
      vendors: entreprise.vendors,
      accounts: entreprise.accounts,
      taxRates: entreprise.taxRates,
      projects: entreprise.projects,
    }),
    [
      baseCurrency,
      todayIso,
      entreprise.employees,
      entreprise.vendors,
      entreprise.accounts,
      entreprise.taxRates,
      entreprise.projects,
    ]
  );

  const lignesValidees = useMemo(
    () => revaliderLignesImportMassePaie(type, donneesLignes, ctxValidation),
    [type, donneesLignes, ctxValidation]
  );

  const validCount = lignesValidees.filter((l) => l.isValid).length;
  const errorCount = lignesValidees.length - validCount;
  const lignesVisibles = filtreErreurs
    ? lignesValidees.filter((l) => !l.isValid)
    : lignesValidees;

  const titreModale =
    type === 'employes'
      ? imDict.titreEmployes
      : type === 'prestataires'
        ? imDict.titrePrestataires
        : imDict.titreNotesFrais;

  const sousTitreModale =
    type === 'employes'
      ? imDict.sousTitreEmployes
      : type === 'prestataires'
        ? imDict.sousTitrePrestataires
        : imDict.sousTitreNotesFrais;

  const indiceColonnes =
    type === 'employes'
      ? imDict.indiceColonnesEmployes
      : type === 'prestataires'
        ? imDict.indiceColonnesPrestataires
        : imDict.indiceColonnesNotesFrais;

  const sampleEmp = entreprise.employees[0]?.code || 'EMP-01';
  const sampleAcc =
    entreprise.accounts.find((a) => a.nature === 'charges' && a.code === '6150')?.code ||
    entreprise.accounts.find((a) => a.nature === 'charges')?.code ||
    '6150';

  const gererFichier = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fichier = e.target.files?.[0];
    if (!fichier) return;
    setErreurLecture(null);
    setRapport(null);
    try {
      const { headers, rows } = await analyserTableurImporte(fichier);
      if (rows.length === 0) {
        setErreurLecture(imDict.fichierVide);
        return;
      }
      const colonnes = new Set(headers.map((h) => h.trim().toLowerCase()));
      const colonnesRequises =
        type === 'employes'
          ? ['first_name', 'firstname', 'prenom', 'firstName', 'last_name', 'lastname', 'nom']
          : type === 'prestataires'
            ? ['name', 'nom', 'prestataire', 'fournisseur']
            : ['employee_ref', 'employe', 'employee', 'matricule', 'date', 'description', 'amount_ht', 'montant'];
      if (!colonnesRequises.some((c) => colonnes.has(c.toLowerCase()))) {
        setErreurLecture('Colonnes manquantes : le fichier ne contient pas les colonnes attendues pour cet import.');
        return;
      }
      const analyse = analyserEtValiderLignesImportMassePaie(type, rows, ctxValidation);
      setDonneesLignes(analyse.map((l) => l.data));
    } catch (err) {
      setErreurLecture(err instanceof Error ? err.message : imDict.erreurLecture);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const ajouterLigneVide = () => {
    setRapport(null);
    setErreurLecture(null);
    if (type === 'employes') {
      const vide: DonneesEmployeImport = {
        code: '',
        firstName: '',
        lastName: '',
        email: '',
        phone: '',
        roleTitle: 'Collaborateur',
        department: 'Opérations',
        hireDate: todayIso,
        contractType: 'CDI',
        baseSalary: '1000',
        transportAllowance: '0',
        paymentMethod: 'virement',
        nif: '',
        cin: '',
      };
      setDonneesLignes((prev) => [...prev, vide]);
    } else if (type === 'prestataires') {
      const vide: DonneesPrestataireImport = {
        code: '',
        name: '',
        email: '',
        phone: '',
        address: '',
        city: entreprise.settings.city || '',
        nif: '',
        paymentTermsDays: '30',
        subjectToWithholding: 'oui',
        currency: baseCurrency,
      };
      setDonneesLignes((prev) => [...prev, vide]);
    } else {
      const vide: DonneesNoteFraisImport = {
        employeeRef: sampleEmp,
        date: todayIso,
        description: '',
        accountCode: sampleAcc,
        taxRateRef: '0',
        amountHt: '100',
        projectCode: '',
      };
      setDonneesLignes((prev) => [...prev, vide]);
    }
  };

  const majChamp = (idx0: number, champ: string, valeur: string) => {
    setDonneesLignes((prev) =>
      prev.map((row, idx) => (idx === idx0 ? { ...row, [champ]: valeur } : row))
    );
  };

  const supprimerLigne = (idx0: number) => {
    setDonneesLignes((prev) => prev.filter((_, idx) => idx !== idx0));
  };

  const executerImport = async () => {
    if (validCount === 0 || enCours) return;
    setEnCours(true);
    setErreurLecture(null);
    try {
      const lignesAEnvoyer = lignesValidees.filter((l) => l.isValid).map((l) => l.data as unknown as Record<string, unknown>);
      const res = await importerMassePaie({
        type,
        rows: lignesAEnvoyer,
        confirmDuplicateExpenses: confirmationDoublons,
      });
      if (!res.ok) {
        setErreurLecture(res.error || imDict.erreurLecture);
        return;
      }
      setRapport({ createdCount: res.createdCount, rejected: res.rejected });
      // Conserver uniquement les lignes qui étaient en erreur locale afin de pouvoir les corriger
      setDonneesLignes(lignesValidees.filter((l) => !l.isValid).map((l) => l.data));
    } finally {
      setEnCours(false);
    }
  };

  const fermerEtReinitialiser = () => {
    setErreurLecture(null);
    setRapport(null);
    setConfirmationDoublons(false);
    onClose();
  };

  return (
    <Modale
      open={open}
      onClose={fermerEtReinitialiser}
      title={titreModale}
      subtitle={sousTitreModale}
      maxWidthClass="max-w-6xl"
    >
      <div className="space-y-4 text-xs">
        {/* Barre d'actions : modèles + import + ajout manuel */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <BoutonSecondaire
              onClick={() =>
                telechargerModeleImportMassePaie(type, 'xlsx', baseCurrency, {
                  sampleEmployeeRef: sampleEmp,
                  sampleAccountCode: sampleAcc,
                  todayIso,
                })
              }
            >
              <Download className="w-3.5 h-3.5" /> {imDict.modeleXlsx}
            </BoutonSecondaire>
            <BoutonSecondaire
              onClick={() =>
                telechargerModeleImportMassePaie(type, 'csv', baseCurrency, {
                  sampleEmployeeRef: sampleEmp,
                  sampleAccountCode: sampleAcc,
                  todayIso,
                })
              }
            >
              <Download className="w-3.5 h-3.5" /> {imDict.modeleCsv}
            </BoutonSecondaire>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={gererFichier}
              className="hidden"
            />
            <BoutonPrincipal onClick={() => fileInputRef.current?.click()}>
              <Upload className="w-3.5 h-3.5" /> {imDict.choisirFichier}
            </BoutonPrincipal>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <BoutonSecondaire onClick={ajouterLigneVide}>
              <Plus className="w-3.5 h-3.5" /> {imDict.ajouterLigne}
            </BoutonSecondaire>
            {donneesLignes.length > 0 && (
              <BoutonSecondaire
                onClick={() => {
                  setDonneesLignes([]);
                  setRapport(null);
                  setErreurLecture(null);
                }}
              >
                {imDict.viderListe}
              </BoutonSecondaire>
            )}
          </div>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400">{indiceColonnes}</p>

        {erreurLecture && (
          <div className="rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{erreurLecture}</span>
          </div>
        )}

        {rapport && (
          <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2.5 text-emerald-900 dark:text-emerald-200 space-y-1">
            <div className="font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>{t('paie.importMasse.rapportSucces', '', { creees: rapport.createdCount })}</span>
            </div>
            {rapport.rejected.length > 0 && (
              <div className="text-[11px] text-amber-800 dark:text-amber-300 pt-1">
                <div className="font-semibold">
                  {t('paie.importMasse.rapportRejets', '', { rejets: rapport.rejected.length })}
                </div>
                <ul className="list-disc pl-5 mt-1 space-y-0.5">
                  {rapport.rejected.slice(0, 8).map((r, i) => (
                    <li key={i}>
                      #{r.rowIndex} {r.label ? `(${r.label}) : ` : ''}
                      {r.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Compteurs + filtre erreurs */}
        {lignesValidees.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
              {t('paie.importMasse.resumeCompteurs', '', {
                total: lignesValidees.length,
                valides: validCount,
                erreurs: errorCount,
              })}
            </div>
            {errorCount > 0 && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={filtreErreurs}
                  onChange={(e) => setFiltreErreurs(e.target.checked)}
                />
                <span>{imDict.filtreErreursUniquement}</span>
              </label>
            )}
            {type === 'notes_frais' && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-amber-700 dark:text-amber-300">
                <input
                  type="checkbox"
                  checked={confirmationDoublons}
                  onChange={(e) => setConfirmationDoublons(e.target.checked)}
                />
                <span>Confirmer explicitement les doublons possibles</span>
              </label>
            )}
          </div>
        )}

        {/* Aperçu et édition en ligne */}
        {lignesValidees.length === 0 ? (
          <div className="py-10 text-center border border-dashed border-slate-300 dark:border-slate-700 rounded-lg text-slate-500 dark:text-slate-400 space-y-2">
            <FileSpreadsheet className="w-8 h-8 mx-auto text-slate-400" />
            <p>{imDict.aucuneLigne}</p>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[380px] border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 dark:bg-slate-900 sticky top-0 z-10 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-2 px-2 text-left">{imDict.colLigne}</th>
                  <th className="py-2 px-2 text-left">{imDict.colStatut}</th>
                  {type === 'employes' && (
                    <>
                      <th className="py-2 px-2 text-left">Code</th>
                      <th className="py-2 px-2 text-left">Prénom *</th>
                      <th className="py-2 px-2 text-left">Nom *</th>
                      <th className="py-2 px-2 text-left">Courriel</th>
                      <th className="py-2 px-2 text-left">Poste</th>
                      <th className="py-2 px-2 text-left">Contrat</th>
                      <th className="py-2 px-2 text-left">Embauche</th>
                      <th className="py-2 px-2 text-right">Salaire ({baseCurrency})</th>
                      <th className="py-2 px-2 text-right">Indemnité</th>
                    </>
                  )}
                  {type === 'prestataires' && (
                    <>
                      <th className="py-2 px-2 text-left">Code</th>
                      <th className="py-2 px-2 text-left">Nom / Raison sociale *</th>
                      <th className="py-2 px-2 text-left">Courriel</th>
                      <th className="py-2 px-2 text-left">Téléphone</th>
                      <th className="py-2 px-2 text-left">NIF / ID fiscal</th>
                      <th className="py-2 px-2 text-right">Délai (j)</th>
                      <th className="py-2 px-2 text-left">Retenue</th>
                      <th className="py-2 px-2 text-left">Devise</th>
                    </>
                  )}
                  {type === 'notes_frais' && (
                    <>
                      <th className="py-2 px-2 text-left">Employé (matricule/nom) *</th>
                      <th className="py-2 px-2 text-left">Date *</th>
                      <th className="py-2 px-2 text-left">Description *</th>
                      <th className="py-2 px-2 text-left">Compte</th>
                      <th className="py-2 px-2 text-left">Taxe</th>
                      <th className="py-2 px-2 text-right">Montant HT ({baseCurrency})</th>
                      <th className="py-2 px-2 text-right">Total TTC</th>
                    </>
                  )}
                  <th className="py-2 px-2 text-right">{imDict.colActions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {lignesVisibles.map((ligne) => {
                  const idx0 = ligne.rowIndex - 1;
                  const inputCls = (errKey?: string) =>
                    `w-full px-1.5 py-1 rounded border bg-white dark:bg-slate-950 ${
                      errKey
                        ? 'border-red-500 text-red-700 dark:text-red-300'
                        : 'border-slate-200 dark:border-slate-700'
                    }`;

                  return (
                    <tr
                      key={ligne.rowIndex}
                      className={
                        ligne.isValid
                          ? 'bg-white dark:bg-slate-950'
                          : 'bg-red-50/40 dark:bg-red-950/20'
                      }
                    >
                      <td className="py-1.5 px-2 font-mono text-slate-400">{ligne.rowIndex}</td>
                      <td className="py-1.5 px-2 whitespace-nowrap">
                        {ligne.isValid ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> {imDict.statutValide}
                          </span>
                        ) : (
                          <span
                            title={Object.values(ligne.errors).join(' · ')}
                            className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-semibold"
                          >
                            <AlertCircle className="w-3.5 h-3.5" /> {imDict.statutInvalide}
                          </span>
                        )}
                      </td>

                      {type === 'employes' && (() => {
                        const d = ligne.data as DonneesEmployeImport;
                        return (
                          <>
                            <td className="p-1.5 min-w-[90px]">
                              <input value={d.code} onChange={(e) => majChamp(idx0, 'code', e.target.value)} className={inputCls(ligne.errors.code)} placeholder="Auto" />
                              {ligne.errors.code && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.code}</div>}
                            </td>
                            <td className="p-1.5 min-w-[110px]">
                              <input value={d.firstName} onChange={(e) => majChamp(idx0, 'firstName', e.target.value)} className={inputCls(ligne.errors.firstName)} />
                              {ligne.errors.firstName && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.firstName}</div>}
                            </td>
                            <td className="p-1.5 min-w-[110px]">
                              <input value={d.lastName} onChange={(e) => majChamp(idx0, 'lastName', e.target.value)} className={inputCls(ligne.errors.lastName)} />
                              {ligne.errors.lastName && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.lastName}</div>}
                            </td>
                            <td className="p-1.5 min-w-[150px]">
                              <input value={d.email} onChange={(e) => majChamp(idx0, 'email', e.target.value)} className={inputCls(ligne.errors.email)} />
                              {ligne.errors.email && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.email}</div>}
                            </td>
                            <td className="p-1.5 min-w-[120px]">
                              <input value={d.roleTitle} onChange={(e) => majChamp(idx0, 'roleTitle', e.target.value)} className={inputCls()} />
                            </td>
                            <td className="p-1.5 min-w-[95px]">
                              <select value={d.contractType} onChange={(e) => majChamp(idx0, 'contractType', e.target.value)} className={inputCls(ligne.errors.contractType)}>
                                <option value="CDI">CDI</option>
                                <option value="CDD">CDD</option>
                                <option value="Consultant">Consultant</option>
                              </select>
                            </td>
                            <td className="p-1.5 min-w-[115px]">
                              <input type="date" value={d.hireDate} onChange={(e) => majChamp(idx0, 'hireDate', e.target.value)} className={inputCls(ligne.errors.hireDate)} />
                              {ligne.errors.hireDate && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.hireDate}</div>}
                            </td>
                            <td className="p-1.5 min-w-[100px]">
                              <input value={d.baseSalary} onChange={(e) => majChamp(idx0, 'baseSalary', e.target.value)} className={`${inputCls(ligne.errors.baseSalary)} text-right font-mono`} />
                              {ligne.errors.baseSalary && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.baseSalary}</div>}
                            </td>
                            <td className="p-1.5 min-w-[85px]">
                              <input value={d.transportAllowance} onChange={(e) => majChamp(idx0, 'transportAllowance', e.target.value)} className={`${inputCls(ligne.errors.transportAllowance)} text-right font-mono`} />
                              {ligne.errors.transportAllowance && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.transportAllowance}</div>}
                            </td>
                          </>
                        );
                      })()}

                      {type === 'prestataires' && (() => {
                        const d = ligne.data as DonneesPrestataireImport;
                        return (
                          <>
                            <td className="p-1.5 min-w-[90px]">
                              <input value={d.code} onChange={(e) => majChamp(idx0, 'code', e.target.value)} className={inputCls(ligne.errors.code)} placeholder="Auto" />
                              {ligne.errors.code && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.code}</div>}
                            </td>
                            <td className="p-1.5 min-w-[160px]">
                              <input value={d.name} onChange={(e) => majChamp(idx0, 'name', e.target.value)} className={inputCls(ligne.errors.name)} />
                              {ligne.errors.name && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.name}</div>}
                            </td>
                            <td className="p-1.5 min-w-[150px]">
                              <input value={d.email} onChange={(e) => majChamp(idx0, 'email', e.target.value)} className={inputCls(ligne.errors.email)} />
                              {ligne.errors.email && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.email}</div>}
                            </td>
                            <td className="p-1.5 min-w-[115px]">
                              <input value={d.phone} onChange={(e) => majChamp(idx0, 'phone', e.target.value)} className={inputCls()} />
                            </td>
                            <td className="p-1.5 min-w-[115px]">
                              <input value={d.nif} onChange={(e) => majChamp(idx0, 'nif', e.target.value)} className={inputCls()} />
                            </td>
                            <td className="p-1.5 min-w-[70px]">
                              <input value={d.paymentTermsDays} onChange={(e) => majChamp(idx0, 'paymentTermsDays', e.target.value)} className={`${inputCls(ligne.errors.paymentTermsDays)} text-right font-mono`} />
                              {ligne.errors.paymentTermsDays && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.paymentTermsDays}</div>}
                            </td>
                            <td className="p-1.5 min-w-[80px]">
                              <select value={d.subjectToWithholding} onChange={(e) => majChamp(idx0, 'subjectToWithholding', e.target.value)} className={inputCls(ligne.errors.subjectToWithholding)}>
                                <option value="oui">Oui</option>
                                <option value="non">Non</option>
                              </select>
                            </td>
                            <td className="p-1.5 min-w-[70px]">
                              <input value={d.currency} onChange={(e) => majChamp(idx0, 'currency', e.target.value)} className={`${inputCls(ligne.errors.currency)} font-mono uppercase`} />
                            </td>
                          </>
                        );
                      })()}

                      {type === 'notes_frais' && (() => {
                        const d = ligne.data as DonneesNoteFraisImport;
                        return (
                          <>
                            <td className="p-1.5 min-w-[150px]">
                              <input value={d.employeeRef} onChange={(e) => majChamp(idx0, 'employeeRef', e.target.value)} className={inputCls(ligne.errors.employeeRef)} />
                              {ligne.errors.employeeRef && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.employeeRef}</div>}
                              {!ligne.errors.employeeRef && ligne.resolvedMeta?.employeeName && (
                                <div className="text-[10px] text-slate-400 mt-0.5">{ligne.resolvedMeta.employeeName}</div>
                              )}
                            </td>
                            <td className="p-1.5 min-w-[115px]">
                              <input type="date" value={d.date} onChange={(e) => majChamp(idx0, 'date', e.target.value)} className={inputCls(ligne.errors.date)} />
                              {ligne.errors.date && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.date}</div>}
                            </td>
                            <td className="p-1.5 min-w-[170px]">
                              <input value={d.description} onChange={(e) => majChamp(idx0, 'description', e.target.value)} className={inputCls(ligne.errors.description)} />
                              {ligne.errors.description && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.description}</div>}
                            </td>
                            <td className="p-1.5 min-w-[90px]">
                              <input value={d.accountCode} onChange={(e) => majChamp(idx0, 'accountCode', e.target.value)} className={`${inputCls(ligne.errors.accountCode)} font-mono`} placeholder={sampleAcc} />
                              {ligne.errors.accountCode && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.accountCode}</div>}
                            </td>
                            <td className="p-1.5 min-w-[85px]">
                              <input value={d.taxRateRef} onChange={(e) => majChamp(idx0, 'taxRateRef', e.target.value)} className={inputCls(ligne.errors.taxRateRef)} placeholder="0" />
                              {ligne.errors.taxRateRef && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.taxRateRef}</div>}
                            </td>
                            <td className="p-1.5 min-w-[95px]">
                              <input value={d.amountHt} onChange={(e) => majChamp(idx0, 'amountHt', e.target.value)} className={`${inputCls(ligne.errors.amountHt)} text-right font-mono`} />
                              {ligne.errors.amountHt && <div className="text-[10px] text-red-600 mt-0.5">{ligne.errors.amountHt}</div>}
                            </td>
                            <td className="p-1.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                              {formaterMontant(ligne.resolvedMeta?.totalCents || 0, baseCurrency)}
                            </td>
                          </>
                        );
                      })()}

                      <td className="p-1.5 text-right">
                        <button
                          type="button"
                          onClick={() => supprimerLigne(idx0)}
                          aria-label={imDict.supprimerLigneAria}
                          title={imDict.supprimerLigneAria}
                          className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <BoutonSecondaire onClick={fermerEtReinitialiser}>{imDict.fermer}</BoutonSecondaire>
          <BoutonPrincipal
            onClick={executerImport}
            disabled={validCount === 0 || enCours}
          >
            <Upload className="w-3.5 h-3.5" />
            {enCours
              ? imDict.importEnCours
              : t('paie.importMasse.boutonImporter', '', { n: validCount })}
          </BoutonPrincipal>
        </div>
      </div>
    </Modale>
  );
}
