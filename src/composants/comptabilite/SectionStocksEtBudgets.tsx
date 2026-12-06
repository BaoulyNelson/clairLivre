// ============================================================================
// SECTIONS AVANCÉES COMPTABILITÉ : BUDGETS 12 MOIS, PRÉVISIONNEL 90 JOURS,
// STOCKS MULTI-LIGNES, ASSEMBLAGE DE KITS, ENTREPÔTS & RÉAPPROVISIONNEMENT
// ============================================================================

import React, { useMemo, useState } from 'react';
import {
  Boxes,
  Layers,
  Plus,
  ShoppingCart,
  Warehouse as IconeEntrepot,
  Wrench,
} from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import {
  annualiserMontantFiscalYtd,
  calculerPrevisionTresorerie90Jours,
} from '../../moteur/moteurAvance';
import { identifiantSuivantMoteur } from '../../moteur/moteurComptable';
import type { Entrepot, LigneBudget, Produit } from '../../types/comptabilite';
import { obtenirDecimalesDevise } from '../../configuration/devises';
import {
  dateDuJourDansFuseau,
  depuisCentimes,
  formaterDateFr,
  formaterMontant,
  formaterMontantCompact,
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

function construireLibellesMoisFiscaux(startMonth: number, moisCalendaires: readonly string[]): string[] {
  const debutIdx = Math.max(0, Math.min(11, (startMonth || 1) - 1));
  return Array.from({ length: 12 }, (_, i) => moisCalendaires[(debutIdx + i) % 12]);
}

// ----------------------------------------------------------------------------
// 1. BUDGETS MENSUELS ÉDITABLES + PRÉVISIONNEL DE TRÉSORERIE 30/60/90 JOURS
// ----------------------------------------------------------------------------
export function PanneauBudgetsEtPrevisionnel({
  ytdActualByAccount,
  ytdRange,
}: {
  ytdActualByAccount: Map<string, number>;
  ytdRange: { start: string; end: string; fiscalEnd: string };
}) {
  const { dict, t } = utiliserTraduction();
  const sDict = dict.stocksEtBudgets;
  const { obtenirEntrepriseActive, enregistrerLigneBudget } = utiliserMagasinApplication();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const stepDevise = obtenirDecimalesDevise(baseCurrency) === 0 ? '1' : obtenirDecimalesDevise(baseCurrency) === 3 ? '0.001' : '0.01';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);
  const libellesMoisFiscaux = useMemo(
    () => construireLibellesMoisFiscaux(entreprise.settings.fiscalYearStartMonth || 1, sDict.moisCalendaires),
    [entreprise.settings.fiscalYearStartMonth, sDict.moisCalendaires]
  );

  const [nouveauCompteId, setNouveauCompteId] = useState(
    entreprise.accounts.find((a) => a.nature === 'charges' || a.nature === 'produits')?.id || ''
  );
  const [saisieBudgetAnnuel, setSaisieBudgetAnnuel] = useState('');
  const [budgetEnEdition, setBudgetEnEdition] = useState<LigneBudget | null>(null);
  const [valeursMensuelles, setValeursMensuelles] = useState<string[]>([]);
  const [scenario, setScenario] = useState<'optimiste' | 'realiste' | 'prudent' | 'personnalise'>('realiste');
  const [deltaRevenusPct, setDeltaRevenusPct] = useState<number>(10);
  const [deltaChargesPct, setDeltaChargesPct] = useState<number>(4);
  const [tauxEncaissementPct, setTauxEncaissementPct] = useState<number>(92);

  const prevision = useMemo(() => calculerPrevisionTresorerie90Jours(entreprise, todayIso), [entreprise, todayIso]);

  const simulation12Mois = useMemo(() => {
    let revenusBaseCentimes = 0;
    let chargesBaseCentimes = 0;
    entreprise.accounts.forEach((acc) => {
      const val = ytdActualByAccount.get(acc.id) || 0;
      if (acc.nature === 'produits') revenusBaseCentimes += val;
      if (acc.nature === 'charges') chargesBaseCentimes += val;
    });
    const revenusAnnuelsBase = annualiserMontantFiscalYtd(
      revenusBaseCentimes,
      ytdRange.start,
      ytdRange.fiscalEnd,
      ytdRange.end
    );
    const chargesAnnuellesBase = annualiserMontantFiscalYtd(
      chargesBaseCentimes,
      ytdRange.start,
      ytdRange.fiscalEnd,
      ytdRange.end
    );

    const revenusProjetes = Math.round(revenusAnnuelsBase * (1 + deltaRevenusPct / 100));
    const chargesProjetees = Math.round(chargesAnnuellesBase * (1 + deltaChargesPct / 100));
    const resultatNetProjete = revenusProjetes - chargesProjetees;
    const encaissementsProjetes = Math.round(revenusProjetes * (tauxEncaissementPct / 100));
    const tresorerieFin12M = prevision.currentCashCents + encaissementsProjetes - chargesProjetees;

    return {
      revenusProjetes,
      chargesProjetees,
      resultatNetProjete,
      tresorerieFin12M,
    };
  }, [entreprise.accounts, ytdActualByAccount, ytdRange, deltaRevenusPct, deltaChargesPct, tauxEncaissementPct, prevision.currentCashCents, baseCurrency]);

  const appliquerPresetScenario = (preset: 'optimiste' | 'realiste' | 'prudent') => {
    setScenario(preset);
    if (preset === 'optimiste') {
      setDeltaRevenusPct(25);
      setDeltaChargesPct(5);
      setTauxEncaissementPct(96);
    } else if (preset === 'realiste') {
      setDeltaRevenusPct(10);
      setDeltaChargesPct(4);
      setTauxEncaissementPct(92);
    } else {
      setDeltaRevenusPct(-8);
      setDeltaChargesPct(8);
      setTauxEncaissementPct(82);
    }
  };

  const gererAjoutLigneBudget = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nouveauCompteId) return;
    const totalCentimes = versCentimes(parseFloat(saisieBudgetAnnuel) || 0, baseCurrency);
    if (totalCentimes <= 0) return;
    const tranche = Math.floor(totalCentimes / 12);
    const mois = Array.from({ length: 12 }, (_, idx) =>
      idx === 11 ? totalCentimes - tranche * 11 : tranche
    );
    enregistrerLigneBudget({
      id: identifiantSuivantMoteur('bdg'),
      fiscalYear: entreprise.settings.fiscalYearLabel,
      accountId: nouveauCompteId,
      monthlyAmountsCents: mois,
    });
  };

  const ouvrirEditeurMensuel = (b: LigneBudget) => {
    setBudgetEnEdition(b);
    setValeursMensuelles(b.monthlyAmountsCents.map((c) => String(depuisCentimes(c, baseCurrency))));
  };

  const gererSauvegardeMois = (e: React.FormEvent) => {
    e.preventDefault();
    if (!budgetEnEdition) return;
    enregistrerLigneBudget({
      ...budgetEnEdition,
      monthlyAmountsCents: valeursMensuelles.map((v) => versCentimes(parseFloat(v) || 0, baseCurrency)),
    });
    setBudgetEnEdition(null);
  };

  return (
    <div className="space-y-4">
      {/* Prévisionnel de trésorerie 30 / 60 / 90 jours */}
      <Carte
        title={sDict.previsionnel.titre}
        subtitle={t('stocksEtBudgets.previsionnel.sousTitre', '', {
          solde: formaterMontant(prevision.currentCashCents, baseCurrency),
        })}
      >
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 text-left">{sDict.previsionnel.colHorizon}</th>
                <th className="py-2 text-right">{sDict.previsionnel.colEncaissements}</th>
                <th className="py-2 text-right">{sDict.previsionnel.colDecaissements}</th>
                <th className="py-2 text-right">{sDict.previsionnel.colVariation}</th>
                <th className="py-2 text-right">{sDict.previsionnel.colTresorerie}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {prevision.buckets.map((bk) => (
                <tr key={bk.days}>
                  <td className="py-2.5 font-semibold">
                    {t('stocksEtBudgets.previsionnel.sousHorizon', '', { label: bk.label })}
                  </td>
                  <td className="py-2.5 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    +{formaterMontant(bk.expectedInflowsCents, baseCurrency)}
                  </td>
                  <td className="py-2.5 text-right font-mono tabular-nums text-red-600 dark:text-red-400">
                    -{formaterMontant(bk.expectedOutflowsCents, baseCurrency)}
                  </td>
                  <td className={`py-2.5 text-right font-mono tabular-nums font-semibold ${bk.netChangeCents >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                    {bk.netChangeCents >= 0 ? '+' : ''}
                    {formaterMontant(bk.netChangeCents, baseCurrency)}
                  </td>
                  <td className="py-2.5 text-right font-mono tabular-nums font-bold">
                    {formaterMontant(bk.projectedClosingCashCents, baseCurrency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Carte>

      {/* Simulateur de prévisions « What-If » (12 mois) */}
      <Carte
        title={sDict.simulateur.titre}
        subtitle={sDict.simulateur.sousTitre}
        action={
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['optimiste', sDict.simulateur.presetOptimiste],
                ['realiste', sDict.simulateur.presetRealiste],
                ['prudent', sDict.simulateur.presetPrudent],
              ] as const
            ).map(([cle, libelle]) => (
              <button
                key={cle}
                type="button"
                onClick={() => appliquerPresetScenario(cle)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold border cursor-pointer ${
                  scenario === cle
                    ? 'bg-emerald-600 text-white border-transparent'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {libelle}
              </button>
            ))}
          </div>
        }
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
          <div className="lg:col-span-5 space-y-3">
            <div>
              <div className="flex justify-between font-semibold mb-1">
                <span>{sDict.simulateur.varCa}</span>
                <span className="font-mono text-emerald-700 dark:text-emerald-400">
                  {deltaRevenusPct >= 0 ? '+' : ''}{deltaRevenusPct} %
                </span>
              </div>
              <input
                type="range"
                min={-30}
                max={60}
                value={deltaRevenusPct}
                onChange={(e) => {
                  setScenario('personnalise');
                  setDeltaRevenusPct(Number(e.target.value));
                }}
                className="w-full accent-emerald-600"
              />
            </div>
            <div>
              <div className="flex justify-between font-semibold mb-1">
                <span>{sDict.simulateur.varCharges}</span>
                <span className="font-mono text-amber-700 dark:text-amber-400">
                  {deltaChargesPct >= 0 ? '+' : ''}{deltaChargesPct} %
                </span>
              </div>
              <input
                type="range"
                min={-25}
                max={40}
                value={deltaChargesPct}
                onChange={(e) => {
                  setScenario('personnalise');
                  setDeltaChargesPct(Number(e.target.value));
                }}
                className="w-full accent-emerald-600"
              />
            </div>
            <div>
              <div className="flex justify-between font-semibold mb-1">
                <span>{sDict.simulateur.tauxEncaissement}</span>
                <span className="font-mono">{tauxEncaissementPct} %</span>
              </div>
              <input
                type="range"
                min={70}
                max={100}
                value={tauxEncaissementPct}
                onChange={(e) => {
                  setScenario('personnalise');
                  setTauxEncaissementPct(Number(e.target.value));
                }}
                className="w-full accent-emerald-600"
              />
            </div>
          </div>

          <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="min-w-0 overflow-hidden p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 truncate" title={sDict.simulateur.caProjete}>
                {sDict.simulateur.caProjete}
              </div>
              <div
                title={formaterMontant(simulation12Mois.revenusProjetes, baseCurrency)}
                className="mt-1 font-mono font-bold tabular-nums text-sm text-slate-900 dark:text-slate-100 truncate"
              >
                {formaterMontantCompact(simulation12Mois.revenusProjetes, baseCurrency)}
              </div>
            </div>
            <div className="min-w-0 overflow-hidden p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 truncate" title={sDict.simulateur.chargesProjetees}>
                {sDict.simulateur.chargesProjetees}
              </div>
              <div
                title={formaterMontant(simulation12Mois.chargesProjetees, baseCurrency)}
                className="mt-1 font-mono font-bold tabular-nums text-sm text-red-600 dark:text-red-400 truncate"
              >
                {formaterMontantCompact(simulation12Mois.chargesProjetees, baseCurrency)}
              </div>
            </div>
            <div className="min-w-0 overflow-hidden p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 truncate" title={sDict.simulateur.resultatSimule}>
                {sDict.simulateur.resultatSimule}
              </div>
              <div
                title={formaterMontant(simulation12Mois.resultatNetProjete, baseCurrency)}
                className={`mt-1 font-mono font-bold tabular-nums text-sm truncate ${
                  simulation12Mois.resultatNetProjete >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600'
                }`}
              >
                {formaterMontantCompact(simulation12Mois.resultatNetProjete, baseCurrency)}
              </div>
            </div>
            <div className="min-w-0 overflow-hidden p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300 truncate" title={sDict.simulateur.tresorerieFin}>
                {sDict.simulateur.tresorerieFin}
              </div>
              <div
                title={formaterMontant(simulation12Mois.tresorerieFin12M, baseCurrency)}
                className="mt-1 font-mono font-bold tabular-nums text-sm text-emerald-700 dark:text-emerald-400 truncate"
              >
                {formaterMontantCompact(simulation12Mois.tresorerieFin12M, baseCurrency)}
              </div>
            </div>
          </div>
        </div>
      </Carte>

      {/* Budgets annuels & mensuels éditables */}
      <Carte
        title={t('stocksEtBudgets.budgets.titre', '', { exercice: entreprise.settings.fiscalYearLabel })}
        subtitle={t('stocksEtBudgets.budgets.sousTitre', '', {
          debut: libellesMoisFiscaux[0],
          fin: libellesMoisFiscaux[11],
        })}
      >
        <form onSubmit={gererAjoutLigneBudget} className="flex flex-wrap items-end gap-2 mb-4 pb-4 border-b border-slate-200 dark:border-slate-800 text-xs">
          <div className="min-w-[220px] flex-1">
            <label className="block font-semibold mb-1">{sDict.budgets.compteLabel}</label>
            <select
              value={nouveauCompteId}
              onChange={(e) => setNouveauCompteId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {entreprise.accounts
                .filter((a) => a.nature === 'produits' || a.nature === 'charges')
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} — {a.name}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">
              {t('stocksEtBudgets.budgets.budgetAnnuelLabel', '', { devise: baseCurrency })}
            </label>
            <input
              type="number"
              step={stepDevise}
              min={stepDevise}
              required
              value={saisieBudgetAnnuel}
              onChange={(e) => setSaisieBudgetAnnuel(e.target.value)}
              className="w-44 px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <BoutonPrincipal type="submit">
            <Plus className="w-3.5 h-3.5" /> {sDict.budgets.ajouterLigne}
          </BoutonPrincipal>
        </form>

        {entreprise.budgets.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            {sDict.budgets.aucunBudget}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 text-left">{sDict.budgets.colCompte}</th>
                  <th className="py-2 text-right">
                    {t('stocksEtBudgets.budgets.colBudgetPeriode', '', {
                      m1: libellesMoisFiscaux[0],
                      m2: libellesMoisFiscaux[1],
                    })}
                  </th>
                  <th className="py-2 text-right">{sDict.budgets.colBudgetAnnuel}</th>
                  <th className="py-2 text-right">{sDict.budgets.colReelYtd}</th>
                  <th className="py-2 text-right">{sDict.budgets.colEcart}</th>
                  <th className="py-2 text-right">{sDict.budgets.colRealisation}</th>
                  <th className="py-2 text-right">{sDict.budgets.colMensualisation}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {entreprise.budgets.map((b) => {
                  const cpt = entreprise.accounts.find((a) => a.id === b.accountId);
                  const budget2m = (b.monthlyAmountsCents[0] || 0) + (b.monthlyAmountsCents[1] || 0);
                  const budgetAnnuel = b.monthlyAmountsCents.reduce((s, c) => s + c, 0);
                  const reelCentimes = ytdActualByAccount.get(b.accountId) || 0;
                  const pct = budget2m > 0 ? Math.round((reelCentimes / budget2m) * 100) : 0;
                  return (
                    <tr key={b.id}>
                      <td className="py-2.5 font-medium">
                        {cpt ? (
                          <>
                            <span className="font-mono text-emerald-700 dark:text-emerald-400 mr-1.5">{cpt.code}</span>
                            {cpt.name}
                          </>
                        ) : (
                          b.accountId
                        )}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(budget2m, baseCurrency)}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-slate-500">{formaterMontant(budgetAnnuel, baseCurrency)}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums font-semibold">{formaterMontant(reelCentimes, baseCurrency)}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{formaterMontant(reelCentimes - budget2m, baseCurrency)}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums font-bold">{pct} %</td>
                      <td className="py-2.5 text-right">
                        <BoutonSecondaire onClick={() => ouvrirEditeurMensuel(b)}>{sDict.budgets.editer12Mois}</BoutonSecondaire>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Carte>

      {budgetEnEdition && (
        <Modale
          open={true}
          onClose={() => setBudgetEnEdition(null)}
          title={t('stocksEtBudgets.budgets.modaleTitre', '', {
            debut: libellesMoisFiscaux[0],
            fin: libellesMoisFiscaux[11],
          })}
          maxWidthClass="max-w-2xl"
        >
          <form onSubmit={gererSauvegardeMois} className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {libellesMoisFiscaux.map((libelleMois, idx) => (
                <div key={libelleMois}>
                  <label className="block font-semibold mb-1">{libelleMois}</label>
                  <input
                    type="number"
                    step={stepDevise}
                    value={valeursMensuelles[idx] || '0'}
                    onChange={(e) =>
                      setValeursMensuelles((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                    }
                    className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
              <BoutonSecondaire
                onClick={() => {
                  const premier = valeursMensuelles[0] || '0';
                  setValeursMensuelles(Array.from({ length: 12 }, () => premier));
                }}
              >
                {t('stocksEtBudgets.budgets.copierMois', '', { mois: libellesMoisFiscaux[0] })}
              </BoutonSecondaire>
              <div className="flex gap-2">
                <BoutonSecondaire onClick={() => setBudgetEnEdition(null)}>{sDict.budgets.annuler}</BoutonSecondaire>
                <BoutonPrincipal type="submit">{sDict.budgets.enregistrer12Mois}</BoutonPrincipal>
              </div>
            </div>
          </form>
        </Modale>
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------
// 2. STOCKS AVANCÉS : AJUSTEMENT MULTI-LIGNES, ASSEMBLAGE KITS, ENTREPÔTS
// ----------------------------------------------------------------------------
export function PanneauStocksAvances({
  onSingleAdjust,
}: {
  onSingleAdjust: (productId: string) => void;
}) {
  const { dict, t } = utiliserTraduction();
  const stDict = dict.stocksEtBudgets.stocks;
  const {
    obtenirEntrepriseActive,
    comptabiliserAjustementStockMulti,
    assemblerKitProduit,
    creerBonsCommandeReapprovisionnement,
    enregistrerEntrepot,
    definirRoute,
  } = utiliserMagasinApplication();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);

  const produitsSuivis = entreprise.products.filter((p) => p.trackInventory);
  const produitsKit = entreprise.products.filter((p) => p.type === 'lot' && (p.kitItems?.length || 0) > 0);

  // Modale ajustement multi-lignes
  const [multiOuvert, setMultiOuvert] = useState(false);
  const [dateAdj, setDateAdj] = useState(todayIso);
  const [motifAdj, setMotifAdj] = useState(stDict.motifDefaut);
  const [deltasAdj, setDeltasAdj] = useState<Record<string, string>>({});

  // Modale assemblage kit
  const [kitCible, setKitCible] = useState<Produit | null>(null);
  const [qteKit, setQteKit] = useState('2');
  const [dateKit, setDateKit] = useState(todayIso);

  // Formulaire entrepôt
  const [codeEntrepot, setCodeEntrepot] = useState('');
  const [nomEntrepot, setNomEntrepot] = useState('');
  const [villeEntrepot, setVilleEntrepot] = useState(entreprise.settings.city || '');

  const gererSoumissionMulti = (e: React.FormEvent) => {
    e.preventDefault();
    const elements = Object.entries(deltasAdj)
      .map(([productId, val]) => ({ productId, qtyDelta: parseInt(val, 10) || 0 }))
      .filter((x) => x.qtyDelta !== 0);
    const res = comptabiliserAjustementStockMulti({ date: dateAdj, reason: motifAdj || stDict.motifDefaut, items: elements });
    if (res.ok) {
      setDeltasAdj({});
      setMultiOuvert(false);
    }
  };

  const gererAjoutEntrepot = (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeEntrepot.trim() || !nomEntrepot.trim()) return;
    const wh: Entrepot = {
      id: identifiantSuivantMoteur('wh'),
      code: codeEntrepot.trim().toUpperCase(),
      name: nomEntrepot.trim(),
      city: villeEntrepot.trim() || entreprise.settings.city || entreprise.settings.country || '',
      isActive: true,
    };
    enregistrerEntrepot(wh);
    setCodeEntrepot('');
    setNomEntrepot('');
    setVilleEntrepot(entreprise.settings.city || '');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-500">
          {t('stocksEtBudgets.stocks.sousTitreValorisation', '', { methode: entreprise.settings.costingMethod })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <BoutonSecondaire
            onClick={() => {
              const res = creerBonsCommandeReapprovisionnement();
              if (res.ok) definirRoute('depenses', 'commandes');
            }}
          >
            <ShoppingCart className="w-3.5 h-3.5" /> {stDict.commanderSousSeuil}
          </BoutonSecondaire>
          {produitsKit.length > 0 && (
            <BoutonSecondaire onClick={() => setKitCible(produitsKit[0])}>
              <Boxes className="w-3.5 h-3.5" /> {stDict.assemblerKit}
            </BoutonSecondaire>
          )}
          <BoutonPrincipal onClick={() => setMultiOuvert(true)}>
            <Layers className="w-3.5 h-3.5" /> {stDict.ajustementMulti}
          </BoutonPrincipal>
        </div>
      </div>

      <TableauDonnees
        data={produitsSuivis}
        searchPlaceholder={stDict.recherchePlaceholder}
        searchFilter={(p, q) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)}
        columns={[
          { key: 'sku', header: stDict.colSku, render: (p) => <span className="font-mono text-xs">{p.sku}</span> },
          {
            key: 'name',
            header: stDict.colArticle,
            render: (p) => (
              <div>
                <div className="text-xs font-semibold">{p.name}</div>
                <div className="text-[11px] text-slate-400">
                  {p.category} · {p.type === 'lot' ? stDict.kitLabel : stDict.stockStandardLabel}
                </div>
              </div>
            ),
          },
          {
            key: 'qty',
            header: stDict.colEnStock,
            align: 'right',
            render: (p) => (
              <span className={`font-mono font-bold text-xs ${p.stockQty <= p.reorderPoint ? 'text-red-600' : ''}`}>
                {p.stockQty} {p.unit}
              </span>
            ),
          },
          {
            key: 'cmup',
            header: t('stocksEtBudgets.stocks.colCout', '', { methode: entreprise.settings.costingMethod }),
            align: 'right',
            render: (p) => <span className="text-xs">{formaterMontant(p.purchaseCostCents, baseCurrency)}</span>,
          },
          {
            key: 'val',
            header: stDict.colValorisation,
            align: 'right',
            render: (p) => <span className="text-xs font-semibold">{formaterMontant(p.purchaseCostCents * p.stockQty, baseCurrency)}</span>,
            footerSum: () =>
              formaterMontant(
                produitsSuivis.reduce((s, p) => s + p.purchaseCostCents * p.stockQty, 0),
                baseCurrency
              ),
          },
          {
            key: 'act',
            header: stDict.colActions,
            align: 'right',
            render: (p) => (
              <div className="flex items-center justify-end gap-1.5">
                {p.type === 'lot' && (p.kitItems?.length || 0) > 0 && (
                  <BoutonPrincipal onClick={() => setKitCible(p)}>
                    <Wrench className="w-3 h-3" /> {stDict.assemblerBtn}
                  </BoutonPrincipal>
                )}
                <BoutonSecondaire onClick={() => onSingleAdjust(p.id)}>{stDict.ajusterBtn}</BoutonSecondaire>
              </div>
            ),
          },
        ]}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Carte className="lg:col-span-5" title={stDict.titreEntrepots}>
          <form onSubmit={gererAjoutEntrepot} className="grid grid-cols-3 gap-2 mb-3 text-xs">
            <input
              required
              value={codeEntrepot}
              onChange={(e) => setCodeEntrepot(e.target.value)}
              placeholder={stDict.placeholderCodeEntrepot}
              className="px-2 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <input
              required
              value={nomEntrepot}
              onChange={(e) => setNomEntrepot(e.target.value)}
              placeholder={stDict.placeholderNomEntrepot}
              className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <BoutonPrincipal type="submit">
              <IconeEntrepot className="w-3.5 h-3.5" /> {stDict.ajouterBtn}
            </BoutonPrincipal>
          </form>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {(entreprise.warehouses || []).map((w) => (
              <div key={w.id} className="py-2 flex items-center justify-between">
                <div>
                  <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 mr-2">{w.code}</span>
                  <span className="font-semibold">{w.name}</span>
                  <span className="text-slate-400 ml-1.5">· {w.city}</span>
                </div>
                <BadgeStatut status={w.isActive ? 'actif' : 'brouillon'} />
              </div>
            ))}
          </div>
        </Carte>

        <Carte className="lg:col-span-7" title={stDict.titreMouvements}>
          {entreprise.inventoryMovements.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">{stDict.aucunMouvement}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-1.5 text-left">{stDict.colDate}</th>
                    <th className="py-1.5 text-left">{stDict.colArticleMvt}</th>
                    <th className="py-1.5 text-left">{stDict.colType}</th>
                    <th className="py-1.5 text-right">{stDict.colQte}</th>
                    <th className="py-1.5 text-right">{stDict.colValeur}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {entreprise.inventoryMovements.slice(0, 8).map((m) => {
                    const pr = entreprise.products.find((p) => p.id === m.productId);
                    return (
                      <tr key={m.id}>
                        <td className="py-1.5 font-mono">{formaterDateFr(m.date)}</td>
                        <td className="py-1.5 font-medium">{pr?.name || m.productId}</td>
                        <td className="py-1.5 text-slate-500">{stDict.mouvementTypes[m.type] || m.type}</td>
                        <td className={`py-1.5 text-right font-mono font-bold ${m.qty >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                          {m.qty > 0 ? `+${m.qty}` : m.qty}
                        </td>
                        <td className="py-1.5 text-right font-mono tabular-nums">{formaterMontant(m.totalCostCents, baseCurrency)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Carte>
      </div>

      {/* Modale ajustement multi-lignes */}
      {multiOuvert && (
        <Modale
          open={true}
          onClose={() => setMultiOuvert(false)}
          title={stDict.modaleMultiTitre}
          subtitle={stDict.modaleMultiSousTitre}
          maxWidthClass="max-w-2xl"
        >
          <form onSubmit={gererSoumissionMulti} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">{stDict.labelDate}</label>
                <input type="date" value={dateAdj} onChange={(e) => setDateAdj(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{stDict.labelMotif}</label>
                <input value={motifAdj} onChange={(e) => setMotifAdj(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
              </div>
            </div>
            <div className="max-h-72 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="px-2 py-2 text-left">{stDict.colArticleModal}</th>
                    <th className="px-2 py-2 text-right">{stDict.colStockActuel}</th>
                    <th className="px-2 py-2 text-right">{stDict.colVariation}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {produitsSuivis.map((p) => (
                    <tr key={p.id}>
                      <td className="px-2 py-1.5 font-medium">{p.sku} · {p.name}</td>
                      <td className="px-2 py-1.5 text-right font-mono">{p.stockQty}</td>
                      <td className="px-2 py-1.5 text-right">
                        <input
                          type="number"
                          placeholder="0"
                          value={deltasAdj[p.id] || ''}
                          onChange={(e) => setDeltasAdj((prev) => ({ ...prev, [p.id]: e.target.value }))}
                          className="w-24 px-2 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setMultiOuvert(false)}>{stDict.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit">{stDict.validerAjustementGroupe}</BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}

      {/* Modale assemblage de kit */}
      {kitCible && (
        <Modale
          open={true}
          onClose={() => setKitCible(null)}
          title={t('stocksEtBudgets.stocks.modaleKitTitre', '', { nom: kitCible.name })}
          subtitle={stDict.modaleKitSousTitre}
          maxWidthClass="max-w-lg"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const res = assemblerKitProduit({
                kitId: kitCible.id,
                qty: parseInt(qteKit, 10) || 1,
                date: dateKit,
              });
              if (res.ok) setKitCible(null);
            }}
            className="space-y-3 text-xs"
          >
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">{stDict.qteAAssembler}</label>
                <input
                  type="number"
                  min="1"
                  value={qteKit}
                  onChange={(e) => setQteKit(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{stDict.dateAssemblage}</label>
                <input
                  type="date"
                  value={dateKit}
                  onChange={(e) => setDateKit(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-1.5">
              <div className="font-semibold text-slate-700 dark:text-slate-200">{stDict.nomenclatureRequise}</div>
              {(kitCible.kitItems || []).map((ki) => {
                const comp = entreprise.products.find((p) => p.id === ki.productId);
                const requis = ki.qty * (parseInt(qteKit, 10) || 1);
                const ok = !comp?.trackInventory || (comp.stockQty || 0) >= requis;
                return (
                  <div key={ki.productId} className="flex items-center justify-between">
                    <span>{comp?.name || ki.productId}</span>
                    <span className={`font-mono ${ok ? 'text-emerald-600' : 'text-red-600 font-bold'}`}>
                      {t('stocksEtBudgets.stocks.requisDispo', '', { requis, dispo: comp?.stockQty ?? 0 })}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setKitCible(null)}>{stDict.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit">{stDict.lancerAssemblage}</BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}
    </div>
  );
}
