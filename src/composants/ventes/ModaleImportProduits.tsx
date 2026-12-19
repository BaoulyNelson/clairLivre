import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Sparkles,
  Upload,
} from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { clientApi } from '../../services/clientApi';
import {
  analyserTableurProduits,
  telechargerModeleImportProduits,
  validerLignesImportClient,
  type LigneImportProduitBrute,
} from '../../utilitaires/codesBarres';
import { BoutonPrincipal, BoutonSecondaire, Modale } from '../interface/ComposantsCommuns';

interface ModaleImportProduitsProps {
  open: boolean;
  onClose: () => void;
}

export function ModaleImportProduits({ open, onClose }: ModaleImportProduitsProps) {
  const { obtenirEntrepriseActive, afficherNotification, initialiserDepuisApi } =
    utiliserMagasinApplication();
  const entreprise = obtenirEntrepriseActive();

  const inputFichierRef = useRef<HTMLInputElement | null>(null);
  const [nomFichier, setNomFichier] = useState('');
  const [lignesBrutes, setLignesBrutes] = useState<LigneImportProduitBrute[]>([]);
  const [genererManquants, setGenererManquants] = useState(true);
  const [erreurLecture, setErreurLecture] = useState<string | null>(null);
  const [importEnCours, setImportEnCours] = useState(false);
  const [rapportFinal, setRapportFinal] = useState<{
    nbCrees: number;
    nbErreurs: number;
    erreurs: Array<{ ligne: number; name: string; barcode: string; erreurs: string[] }>;
  } | null>(null);

  const apercu = useMemo(
    () => validerLignesImportClient(lignesBrutes, entreprise.products || [], genererManquants),
    [lignesBrutes, entreprise.products, genererManquants]
  );

  const stats = useMemo(() => {
    let valides = 0;
    let aGenerer = 0;
    let sansCode = 0;
    let erreurs = 0;
    for (const l of apercu) {
      if (l.statut === 'valide') valides += 1;
      else if (l.statut === 'a_generer') aGenerer += 1;
      else if (l.statut === 'sans_code') sansCode += 1;
      else erreurs += 1;
    }
    return { valides, aGenerer, sansCode, erreurs, importables: valides + aGenerer + sansCode };
  }, [apercu]);

  const gererFichier = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fichier = e.target.files?.[0];
    if (!fichier) return;
    setErreurLecture(null);
    setRapportFinal(null);
    setNomFichier(fichier.name);
    try {
      const lignes = await analyserTableurProduits(fichier);
      if (lignes.length === 0) {
        setLignesBrutes([]);
        setErreurLecture(
          'Aucune ligne de produit détectée. Vérifiez que la première ligne contient des en-têtes (ex. : Nom, Code-barres, Prix vente, Stock).'
        );
        return;
      }
      setLignesBrutes(lignes);
    } catch (err) {
      setLignesBrutes([]);
      setErreurLecture(err instanceof Error ? err.message : 'Erreur lors de la lecture du fichier.');
    }
  };

  const lancerImport = async () => {
    if (stats.importables === 0 || importEnCours) return;
    setImportEnCours(true);
    setErreurLecture(null);
    try {
      const res = await clientApi.importerProduitsAvecCodesBarres({
        lignes: lignesBrutes as unknown as Record<string, unknown>[],
        genererManquants,
      });
      if (!res.ok || res.nbErreurs > 0) {
        const message = res.error || 'Import annulé : aucun produit n’a été enregistré.';
        setErreurLecture(message);
        setRapportFinal({
          nbCrees: 0,
          nbErreurs: res.nbErreurs,
          erreurs: res.erreurs,
        });
        afficherNotification({ title: message, variant: 'erreur' });
        return;
      }
      await initialiserDepuisApi();
      setRapportFinal({
        nbCrees: res.nbCrees,
        nbErreurs: res.nbErreurs,
        erreurs: res.erreurs,
      });
      afficherNotification({
        title: `${res.nbCrees} produit(s) importé(s) avec succès${
          res.nbErreurs > 0 ? ` (${res.nbErreurs} ligne(s) ignorée(s))` : ''
        }.`,
        variant: 'succes',
      });
      if (res.nbErreurs === 0) {
        setLignesBrutes([]);
        setNomFichier('');
      }
    } finally {
      setImportEnCours(false);
    }
  };

  const reinitialiser = () => {
    setNomFichier('');
    setLignesBrutes([]);
    setErreurLecture(null);
    setRapportFinal(null);
    if (inputFichierRef.current) inputFichierRef.current.value = '';
  };

  return (
    <Modale
      open={open}
      onClose={onClose}
      title="Importer des produits (Excel / CSV)"
      maxWidthClass="max-w-4xl"
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              Lecture stricte en mode texte (zéros initiaux préservés)
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Les clés de contrôle EAN-13, UPC-A et ISBN-13 sont vérifiées avant import ; les ISBN-10 sont convertis automatiquement en ISBN-13.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => telechargerModeleImportProduits('xlsx')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Modèle .xlsx
            </button>
            <button
              type="button"
              onClick={() => telechargerModeleImportProduits('csv')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Modèle .csv
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <input
            ref={inputFichierRef}
            id="clairlivre-import-produits-file"
            type="file"
            accept=".xlsx,.xls,.csv,.txt"
            onChange={gererFichier}
            className="sr-only"
          />
          <label
            htmlFor="clairlivre-import-produits-file"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-dashed border-emerald-500/60 bg-emerald-50/60 dark:bg-emerald-950/30 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50 cursor-pointer transition-colors"
          >
            <Upload className="w-4 h-4" />
            {nomFichier ? `Remplacer (${nomFichier})` : 'Choisir un fichier Excel (.xlsx) ou CSV'}
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={genererManquants}
              onChange={(e) => setGenererManquants(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500"
            />
            <span>Générer automatiquement un code EAN-13 interne (20…) pour les lignes sans code-barres</span>
          </label>
        </div>

        {erreurLecture && (
          <div
            role="alert"
            className="flex items-start gap-2 px-3 py-2.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{erreurLecture}</span>
          </div>
        )}

        {rapportFinal && (
          <div
            className={`rounded-lg border p-3 text-xs space-y-1.5 ${
              rapportFinal.nbCrees > 0
                ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                : 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {rapportFinal.nbCrees > 0 ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>
                {rapportFinal.nbCrees > 0
                  ? `Résultat : ${rapportFinal.nbCrees} produit(s) créé(s) · ${rapportFinal.nbErreurs} ligne(s) rejetée(s).`
                  : `Import annulé : aucun produit créé · ${rapportFinal.nbErreurs} ligne(s) en erreur.`}
              </span>
            </div>
            {rapportFinal.erreurs.length > 0 && (
              <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                {rapportFinal.erreurs.slice(0, 10).map((e, i) => (
                  <li key={i}>
                    Ligne {e.ligne} ({e.name || 'Sans nom'}) : {e.erreurs.join(' ')}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {apercu.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800 font-medium">
                <FileSpreadsheet className="w-3.5 h-3.5" />
                {apercu.length} ligne(s)
              </span>
              <span className="px-2 py-1 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-semibold">
                {stats.valides} code(s) valide(s)
              </span>
              {stats.aGenerer > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 font-semibold">
                  <Sparkles className="w-3 h-3" />
                  {stats.aGenerer} à générer (20…)
                </span>
              )}
              {stats.sansCode > 0 && (
                <span className="px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {stats.sansCode} sans code
                </span>
              )}
              {stats.erreurs > 0 && (
                <span className="px-2 py-1 rounded-md bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 font-semibold">
                  {stats.erreurs} erreur(s) bloquée(s)
                </span>
              )}
            </div>

            <div className="max-h-72 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 sticky top-0 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-2 px-2.5 text-left w-12">Lig.</th>
                    <th className="py-2 px-2.5 text-left">Produit</th>
                    <th className="py-2 px-2.5 text-left">Code-barres</th>
                    <th className="py-2 px-2.5 text-right">Prix</th>
                    <th className="py-2 px-2.5 text-left">Statut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {apercu.slice(0, 200).map((l) => (
                    <tr
                      key={l._ligne}
                      className={
                        l.statut === 'erreur'
                          ? 'bg-rose-50/50 dark:bg-rose-950/20'
                          : ''
                      }
                    >
                      <td className="py-1.5 px-2.5 font-mono text-slate-400">{l._ligne}</td>
                      <td className="py-1.5 px-2.5 font-medium text-slate-800 dark:text-slate-100">
                        {l.name || <span className="text-rose-500 italic">Manquant</span>}
                        {l.sku && (
                          <span className="ml-1.5 font-mono text-[10px] text-slate-400">
                            {l.sku}
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono tabular-nums">
                        {l.codeNormalise ? (
                          <div>
                            <span>{l.codeNormalise}</span>
                            {l.typeDetecte && (
                              <span className="ml-1.5 text-[10px] text-slate-400">
                                {l.typeDetecte}
                              </span>
                            )}
                            {l.convertiDepuisIsbn10 && (
                              <span className="ml-1 text-[10px] text-emerald-600">
                                (ISBN-10→13)
                              </span>
                            )}
                          </div>
                        ) : l.barcode ? (
                          <span className="text-rose-600">{l.barcode}</span>
                        ) : l.statut === 'a_generer' ? (
                          <span className="text-sky-600 dark:text-sky-400">Auto (20…)</span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">
                        {l.sale_price || '0'}
                      </td>
                      <td className="py-1.5 px-2.5">
                        {l.statut === 'erreur' ? (
                          <span className="text-rose-700 dark:text-rose-300 text-[11px]">
                            {l.erreurs.join(' ')}
                          </span>
                        ) : l.statut === 'a_generer' ? (
                          <span className="text-sky-700 dark:text-sky-300 font-medium">
                            Prêt · code généré
                          </span>
                        ) : l.statut === 'valide' ? (
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                            Valide
                          </span>
                        ) : (
                          <span className="text-slate-500">Prêt (sans code)</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {apercu.length > 200 && (
              <p className="text-[11px] text-slate-400">
                Affichage limité aux 200 premières lignes. Toutes les lignes valides seront importées.
              </p>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          {lignesBrutes.length > 0 ? (
            <BoutonSecondaire onClick={reinitialiser} disabled={importEnCours}>
              Effacer la sélection
            </BoutonSecondaire>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2 ml-auto">
            <BoutonSecondaire onClick={onClose} disabled={importEnCours}>
              Fermer
            </BoutonSecondaire>
            <BoutonPrincipal
              onClick={lancerImport}
              disabled={importEnCours || stats.importables === 0}
            >
              {importEnCours
                ? 'Import en cours…'
                : `Importer ${stats.importables} produit(s) valide(s)`}
            </BoutonPrincipal>
          </div>
        </div>
      </div>
    </Modale>
  );
}
