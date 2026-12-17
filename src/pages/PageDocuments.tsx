// ============================================================================
// MODULE 3.10 — PIÈCES JOINTES & BIBLIOTHÈQUE DOCUMENTAIRE
// ============================================================================

import React, { useState } from 'react';
import { FileUp } from 'lucide-react';
import { EntetePage, TableauDonnees } from '../composants/interface/ComposantsCommuns';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { identifiantSuivantMoteur } from '../moteur/moteurComptable';
import { utiliserTraduction } from '../traductions';
import { dateDuJourDansFuseau, formaterDateFr, formaterMontant, versCentimes } from '../utilitaires/monnaie';

export function PageDocuments() {
  const { obtenirEntrepriseActive, ajouterPieceJointe } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const dp = dict.documentsPage;
  const company = obtenirEntrepriseActive();
  const baseCurrency = company.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(company.settings.timezone);
  const [yearFilter, setYearFilter] = useState('tous');

  const fiscalYears = Array.from(
    new Set([
      'tous',
      company.settings.fiscalYearLabel,
      ...company.attachments.map((a) => a.fiscalYear).filter(Boolean),
    ])
  );

  const docs = company.attachments.filter((a) =>
    yearFilter === 'tous' ? true : a.fiscalYear === yearFilter
  );

  const handleUpload = (file: File) => {
    ajouterPieceJointe({
      id: identifiantSuivantMoteur('att'),
      fileName: file.name,
      fileType: file.type || 'application/pdf',
      sizeBytes: file.size,
      fiscalYear: company.settings.fiscalYearLabel || `${todayIso.slice(0, 4)}`,
      uploadedAt: new Date().toISOString(),
      uploadedBy: dp.utilisateurActuel,
      extractedVendor: dp.extractionSimulee,
      extractedDate: todayIso,
      extractedAmountCents: versCentimes(12_500, baseCurrency),
    });
  };

  return (
    <div className="space-y-6">
      <EntetePage
        title={dp.titre}
        subtitle={dp.sousTitre}
        actions={
          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer">
            <input
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleUpload(f);
              }}
            />
            <FileUp className="w-4 h-4" /> {dp.importerJustificatif}
          </label>
        }
      />

      <div className="flex flex-wrap gap-2">
        {fiscalYears.map((yr) => (
          <button
            key={yr}
            type="button"
            onClick={() => setYearFilter(yr)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
              yearFilter === yr
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border-transparent'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
            }`}
          >
            {yr === 'tous' ? dp.tousExercices : t('documentsPage.exercicePrefix', { yr })}
          </button>
        ))}
      </div>

      <TableauDonnees
        data={docs}
        searchPlaceholder={dp.rechercherPlaceholder}
        searchFilter={(d, q) =>
          d.fileName.toLowerCase().includes(q) || (d.extractedVendor || '').toLowerCase().includes(q)
        }
        columns={[
          { key: 'name', header: dp.colFichier, render: (d) => <span className="font-semibold text-xs">{d.fileName}</span> },
          { key: 'yr', header: dp.colExercice, render: (d) => <span className="font-mono text-xs">{d.fiscalYear}</span> },
          { key: 'date', header: dp.colAjouteLe, render: (d) => <span className="font-mono text-xs">{formaterDateFr(d.uploadedAt)}</span> },
          {
            key: 'link',
            header: dp.colTransactionLiee,
            render: (d) => <span className="font-mono text-xs">{d.linkedLabel || dp.nonRattache}</span>,
          },
          {
            key: 'ocr',
            header: dp.colDonneesExtraites,
            render: (d) =>
              d.extractedAmountCents ? (
                <span className="text-xs text-slate-600 dark:text-slate-300">
                  {d.extractedVendor} · {formaterMontant(d.extractedAmountCents, baseCurrency)}
                </span>
              ) : (
                <span className="text-xs text-slate-400">—</span>
              ),
          },
        ]}
      />
    </div>
  );
}
