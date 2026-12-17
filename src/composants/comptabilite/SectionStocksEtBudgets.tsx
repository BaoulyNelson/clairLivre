// ============================================================================
// SECTIONS AVANCÉES COMPTABILITÉ : BUDGETS 12 MOIS, PRÉVISIONNEL 90 JOURS,
// STOCKS MULTI-LIGNES, ASSEMBLAGE DE KITS, ENTREPÔTS & RÉAPPROVISIONNEMENT
// ============================================================================

import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  Layers,
  Plus,
  ShoppingCart,
  Trash2,
  Truck,
  Warehouse as IconeEntrepot,
  Wrench,
  XCircle,
} from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import {
  annualiserMontantFiscalYtd,
  calculerPrevisionTresorerie90Jours,
} from '../../moteur/moteurAvance';
import { identifiantSuivantMoteur } from '../../moteur/moteurComptable';
import { clientApi } from '../../services/clientApi';
import type {
  CampagneInventaire,
  Entrepot,
  LigneBudget,
  LotStock,
  Produit,
  TransfertStock,
} from '../../types/comptabilite';
import { obtenirDecimalesDevise } from '../../configuration/devises';
import {
  dateDuJourDansFuseau,
  depuisCentimes,
  formaterDateFr,
  formaterMontant,
  formaterMontantCompact,
  versCentimes,
} from '../../utilitaires/monnaie';
import { obtenirPermissionsDepuisEtat } from '../../utilitaires/permissionsActions';
import { utiliserTraduction } from '../../traductions';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  Modale,
  OngletsSegmentes,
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

  const gererAjoutLigneBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nouveauCompteId) return;
    const totalCentimes = versCentimes(parseFloat(saisieBudgetAnnuel) || 0, baseCurrency);
    if (totalCentimes <= 0) return;
    const tranche = Math.floor(totalCentimes / 12);
    const mois = Array.from({ length: 12 }, (_, idx) =>
      idx === 11 ? totalCentimes - tranche * 11 : tranche
    );
    const res = await enregistrerLigneBudget({
      id: identifiantSuivantMoteur('bdg'),
      fiscalYear: entreprise.settings.fiscalYearLabel,
      accountId: nouveauCompteId,
      monthlyAmountsCents: mois,
    });
    if (res.ok) {
      setSaisieBudgetAnnuel('');
    }
  };

  const ouvrirEditeurMensuel = (b: LigneBudget) => {
    setBudgetEnEdition(b);
    setValeursMensuelles(b.monthlyAmountsCents.map((c) => String(depuisCentimes(c, baseCurrency))));
  };

  const gererSauvegardeMois = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!budgetEnEdition) return;
    const res = await enregistrerLigneBudget({
      ...budgetEnEdition,
      monthlyAmountsCents: valeursMensuelles.map((v) => versCentimes(parseFloat(v) || 0, baseCurrency)),
    });
    if (res.ok) setBudgetEnEdition(null);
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
// 2. STOCKS AVANCÉS : AJUSTEMENT MULTI-LIGNES, ASSEMBLAGE KITS, ENTREPÔTS,
//    TRANSFERTS INTER-ENTREPÔTS & CAMPAGNES D'INVENTAIRE PHYSIQUE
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
    initialiserDepuisApi,
    afficherNotification,
    currentUserRole,
    isSuperuser,
  } = utiliserMagasinApplication();
  const entreprise = obtenirEntrepriseActive();
  const perms = obtenirPermissionsDepuisEtat({ currentUserRole, isSuperuser });
  const peutGererStocksAvances =
    perms.peutModifierPrixPos || perms.peutEcrireAchats || perms.peutEcrireComptabilite;
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);

  const produitsSuivis = useMemo(
    () => entreprise.products.filter((p) => p.trackInventory),
    [entreprise.products]
  );
  const produitsKit = useMemo(
    () => entreprise.products.filter((p) => p.type === 'lot' && (p.kitItems?.length || 0) > 0),
    [entreprise.products]
  );
  const entrepots = useMemo(
    () => entreprise.warehouses || [],
    [entreprise.warehouses]
  );
  const entrepotsActifs = useMemo(
    () => entrepots.filter((w) => w.isActive !== false),
    [entrepots]
  );
  const transferts = useMemo(
    () => entreprise.stockTransfers || [],
    [entreprise.stockTransfers]
  );
  const campagnes = useMemo(
    () => entreprise.inventoryCounts || [],
    [entreprise.inventoryCounts]
  );
  const lots = useMemo(
    () => entreprise.stockBatches || [],
    [entreprise.stockBatches]
  );

  const [sousOnglet, setSousOnglet] = useState<'inventaire' | 'transferts' | 'campagnes' | 'lots'>('inventaire');
  const [actionEnCours, setActionEnCours] = useState(false);

  // Modale Réservation de stock
  const [reserveCible, setReserveCible] = useState<Produit | null>(null);
  const [reserveAction, setReserveAction] = useState<'reserver' | 'liberer'>('reserver');
  const [reserveWarehouseId, setReserveWarehouseId] = useState('');
  const [reserveQty, setReserveQty] = useState('1');
  const [reserveRef, setReserveRef] = useState('');

  // Onglet & Modale Lots FEFO
  const [lotFiltreProduitId, setLotFiltreProduitId] = useState('');
  const [modaleLotOuverte, setModaleLotOuverte] = useState(false);
  const [lotEnEdition, setLotEnEdition] = useState<LotStock | null>(null);
  const [lotProductId, setLotProductId] = useState('');
  const [lotWarehouseId, setLotWarehouseId] = useState('');
  const [lotNumber, setLotNumber] = useState('');
  const [lotExpiry, setLotExpiry] = useState('');
  const [lotQty, setLotQty] = useState('10');
  const [lotCost, setLotCost] = useState('0');
  const [lotNotes, setLotNotes] = useState('');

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

  // Modale Nouveau Transfert
  const [modaleTransfertOuverte, setModaleTransfertOuverte] = useState(false);
  const [trSourceId, setTrSourceId] = useState('');
  const [trDestId, setTrDestId] = useState('');
  const [trDate, setTrDate] = useState(todayIso);
  const [trStatutInit, setTrStatutInit] = useState<'en_transit' | 'brouillon'>('en_transit');
  const [trNotes, setTrNotes] = useState('');
  const [trLignes, setTrLignes] = useState<Array<{ productId: string; quantity: string }>>([]);

  // Modales Campagnes d'inventaire
  const [modaleDemarrerCampagne, setModaleDemarrerCampagne] = useState(false);
  const [campWarehouseId, setCampWarehouseId] = useState('');
  const [campDate, setCampDate] = useState(todayIso);
  const [campNotes, setCampNotes] = useState('');
  const [campagneCible, setCampagneCible] = useState<CampagneInventaire | null>(null);
  const [comptagesEdition, setComptagesEdition] = useState<Record<string, string>>({});
  const [notesCampagneEdition, setNotesCampagneEdition] = useState('');

  const obtenirStockEntrepotProduit = (prod: Produit | undefined, whId: string): number => {
    if (!prod) return 0;
    const sbw = prod.stockByWarehouse || {};
    if (whId && Object.prototype.hasOwnProperty.call(sbw, whId)) {
      return Number(sbw[whId] || 0);
    }
    const wh = entrepots.find((w) => w.id === whId);
    if (Object.keys(sbw).length === 0 && wh?.isDefault) {
      return Number(prod.stockQty || 0);
    }
    return 0;
  };

  const libelleEntrepot = (whId?: string | null): string => {
    if (!whId) return '—';
    const w = entrepots.find((x) => x.id === whId);
    return w ? `${w.code} — ${w.name}` : whId;
  };

  const libelleStatutTransfert = (status: TransfertStock['status']): string => {
    switch (status) {
      case 'brouillon':
        return stDict.statutTransfertBrouillon;
      case 'en_transit':
        return stDict.statutTransfertTransit;
      case 'recu':
        return stDict.statutTransfertRecu;
      case 'annule':
        return stDict.statutTransfertAnnule;
      default:
        return status;
    }
  };

  const classeBadgeTransfert = (status: TransfertStock['status']): string => {
    switch (status) {
      case 'recu':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70';
      case 'en_transit':
        return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/70';
      case 'annule':
        return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800/70';
      default:
        return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
    }
  };

  const libelleStatutCampagne = (status: CampagneInventaire['status']): string => {
    switch (status) {
      case 'reconcilie':
        return stDict.statutCampagneReconcilie;
      case 'annule':
        return stDict.statutCampagneAnnule;
      default:
        return stDict.statutCampagneEnCours;
    }
  };

  const classeBadgeCampagne = (status: CampagneInventaire['status']): string => {
    switch (status) {
      case 'reconcilie':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70';
      case 'annule':
        return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800/70';
      default:
        return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70';
    }
  };

  const gererSoumissionMulti = async (e: React.FormEvent) => {
    e.preventDefault();
    const elements = Object.entries(deltasAdj)
      .map(([productId, val]) => ({ productId, qtyDelta: parseInt(val, 10) || 0 }))
      .filter((x) => x.qtyDelta !== 0);
    const res = await comptabiliserAjustementStockMulti({ date: dateAdj, reason: motifAdj || stDict.motifDefaut, items: elements });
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

  const ouvrirModaleNouveauTransfert = () => {
    const src = entrepotsActifs[0]?.id || '';
    const dst = entrepotsActifs[1]?.id || '';
    const firstProd = produitsSuivis[0]?.id || '';
    setTrSourceId(src);
    setTrDestId(dst);
    setTrDate(todayIso);
    setTrStatutInit('en_transit');
    setTrNotes('');
    setTrLignes(firstProd ? [{ productId: firstProd, quantity: '1' }] : []);
    setModaleTransfertOuverte(true);
  };

  const gererCreationTransfert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trSourceId || !trDestId || trSourceId === trDestId) {
      afficherNotification({
        title: stDict.nouveauTransfertBtn,
        description: `${stDict.entrepotSourceLabel} ≠ ${stDict.entrepotDestLabel}`,
        variant: 'erreur',
      });
      return;
    }
    const lignesValides = trLignes
      .map((l) => ({ productId: l.productId, quantity: Number(l.quantity) || 0 }))
      .filter((l) => l.productId && l.quantity > 0);
    if (lignesValides.length === 0) return;

    setActionEnCours(true);
    try {
      const res = await clientApi.creerTransfertStockServeur({
        sourceWarehouseId: trSourceId,
        destWarehouseId: trDestId,
        date: trDate,
        status: trStatutInit,
        notes: trNotes.trim(),
        lines: lignesValides,
      });
      if (!res.ok) {
        afficherNotification({
          title: stDict.nouveauTransfertBtn,
          description: res.error || 'Erreur',
          variant: 'erreur',
        });
        return;
      }
      await initialiserDepuisApi();
      setModaleTransfertOuverte(false);
      afficherNotification({
        title: res.transfer?.number || stDict.nouveauTransfertBtn,
        description: libelleStatutTransfert(res.transfer?.status || trStatutInit),
        variant: 'succes',
      });
    } finally {
      setActionEnCours(false);
    }
  };

  const executerActionTransfert = async (
    tr: TransfertStock,
    actionType: 'dispatch' | 'recevoir' | 'annuler'
  ) => {
    setActionEnCours(true);
    try {
      const res =
        actionType === 'dispatch'
          ? await clientApi.expedierTransfertStockServeur(tr.id)
          : actionType === 'recevoir'
            ? await clientApi.recevoirTransfertStockServeur(tr.id)
            : await clientApi.annulerTransfertStockServeur(tr.id);
      if (!res.ok) {
        afficherNotification({
          title: tr.number,
          description: res.error || 'Erreur',
          variant: 'erreur',
        });
        return;
      }
      await initialiserDepuisApi();
      afficherNotification({
        title: tr.number,
        description: libelleStatutTransfert(res.transfer?.status || tr.status),
        variant: 'succes',
      });
    } finally {
      setActionEnCours(false);
    }
  };

  const ouvrirModaleDemarrerCampagne = () => {
    setCampWarehouseId(entrepotsActifs[0]?.id || entrepots[0]?.id || '');
    setCampDate(todayIso);
    setCampNotes('');
    setModaleDemarrerCampagne(true);
  };

  const ouvrirModaleComptageCampagne = (camp: CampagneInventaire) => {
    const map: Record<string, string> = {};
    for (const l of camp.lines || []) {
      map[l.productId] = String(l.countedQty);
    }
    setComptagesEdition(map);
    setNotesCampagneEdition(camp.notes || '');
    setCampagneCible(camp);
  };

  const gererCreationCampagne = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionEnCours(true);
    try {
      const res = await clientApi.creerCampagneInventaireServeur({
        warehouseId: campWarehouseId || undefined,
        date: campDate,
        notes: campNotes.trim(),
      });
      if (!res.ok) {
        afficherNotification({
          title: stDict.demarrerCampagneBtn,
          description: res.error || 'Erreur',
          variant: 'erreur',
        });
        return;
      }
      await initialiserDepuisApi();
      setModaleDemarrerCampagne(false);
      if (res.campaign) {
        ouvrirModaleComptageCampagne(res.campaign);
      }
      afficherNotification({
        title: res.campaign?.number || stDict.demarrerCampagneBtn,
        description: stDict.statutCampagneEnCours,
        variant: 'succes',
      });
    } finally {
      setActionEnCours(false);
    }
  };

  const construireLignesComptees = (camp: CampagneInventaire) =>
    (camp.lines || []).map((l) => ({
      productId: l.productId,
      countedQty: Math.max(0, Number(comptagesEdition[l.productId] ?? l.countedQty) || 0),
    }));

  const gererSauvegardeComptage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!campagneCible) return;
    setActionEnCours(true);
    try {
      const res = await clientApi.mettreAJourCampagneInventaireServeur(campagneCible.id, {
        notes: notesCampagneEdition.trim(),
        lines: construireLignesComptees(campagneCible),
      });
      if (!res.ok) {
        afficherNotification({
          title: campagneCible.number,
          description: res.error || 'Erreur',
          variant: 'erreur',
        });
        return;
      }
      await initialiserDepuisApi();
      if (res.campaign) {
        setCampagneCible(res.campaign);
      }
      afficherNotification({
        title: campagneCible.number,
        description: stDict.enregistrerComptageBtn,
        variant: 'succes',
      });
    } finally {
      setActionEnCours(false);
    }
  };

  const gererReconciliationCampagne = async () => {
    if (!campagneCible) return;
    setActionEnCours(true);
    try {
      const res = await clientApi.reconcilierCampagneInventaireServeur(campagneCible.id, {
        lines: construireLignesComptees(campagneCible),
      });
      if (!res.ok) {
        afficherNotification({
          title: campagneCible.number,
          description: res.error || 'Erreur',
          variant: 'erreur',
        });
        return;
      }
      await initialiserDepuisApi();
      setCampagneCible(null);
      afficherNotification({
        title: campagneCible.number,
        description: stDict.statutCampagneReconcilie,
        variant: 'succes',
      });
    } finally {
      setActionEnCours(false);
    }
  };

  const gererAnnulationCampagne = async (camp: CampagneInventaire) => {
    setActionEnCours(true);
    try {
      const res = await clientApi.annulerCampagneInventaireServeur(camp.id);
      if (!res.ok) {
        afficherNotification({
          title: camp.number,
          description: res.error || 'Erreur',
          variant: 'erreur',
        });
        return;
      }
      await initialiserDepuisApi();
      if (campagneCible?.id === camp.id) {
        setCampagneCible(null);
      }
      afficherNotification({
        title: camp.number,
        description: stDict.statutCampagneAnnule,
        variant: 'info',
      });
    } finally {
      setActionEnCours(false);
    }
  };

  const ouvrirModaleReservation = (p: Produit) => {
    setReserveCible(p);
    setReserveAction('reserver');
    setReserveWarehouseId(entrepotsActifs[0]?.id || entrepots[0]?.id || '');
    setReserveQty('1');
    setReserveRef('');
  };

  const gererSoumissionReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reserveCible) return;
    const qtyNum = Number(reserveQty) || 0;
    if (qtyNum <= 0) return;
    setActionEnCours(true);
    try {
      const res = await clientApi.reserverStockServeur({
        action: reserveAction,
        productId: reserveCible.id,
        warehouseId: reserveWarehouseId || undefined,
        qty: qtyNum,
        reference: reserveRef.trim() || undefined,
      });
      if (!res.ok) {
        afficherNotification({
          title: reserveCible.name,
          description: res.error || 'Erreur',
          variant: 'erreur',
        });
        return;
      }
      await initialiserDepuisApi();
      setReserveCible(null);
      afficherNotification({
        title: reserveCible.name,
        description: stDict.reserveSucces,
        variant: 'succes',
      });
    } finally {
      setActionEnCours(false);
    }
  };

  const ouvrirModaleNouveauLot = () => {
    const defProd = produitsSuivis.find((p) => p.trackBatches) || produitsSuivis[0];
    setLotEnEdition(null);
    setLotProductId(lotFiltreProduitId || defProd?.id || '');
    setLotWarehouseId(entrepotsActifs[0]?.id || entrepots[0]?.id || '');
    setLotNumber('');
    setLotExpiry('');
    setLotQty('10');
    setLotCost(defProd ? String(depuisCentimes(defProd.purchaseCostCents, baseCurrency)) : '0');
    setLotNotes('');
    setModaleLotOuverte(true);
  };

  const ouvrirModaleEditionLot = (lot: LotStock) => {
    setLotEnEdition(lot);
    setLotProductId(lot.productId);
    setLotWarehouseId(lot.warehouseId || '');
    setLotNumber(lot.batchNumber);
    setLotExpiry(lot.expiryDate ? lot.expiryDate.slice(0, 10) : '');
    setLotQty(String(lot.qty ?? 0));
    setLotCost(String(depuisCentimes(lot.unitCostCents || 0, baseCurrency)));
    setLotNotes(lot.notes || '');
    setModaleLotOuverte(true);
  };

  const gererSoumissionLot = async (e: React.FormEvent) => {
    e.preventDefault();
    const qtyNum = Math.max(0, Number(lotQty) || 0);
    const costCents = Math.max(0, versCentimes(parseFloat(lotCost) || 0, baseCurrency));
    setActionEnCours(true);
    try {
      const res = lotEnEdition
        ? await clientApi.modifierLotStockServeur(lotEnEdition.id, {
            qty: qtyNum,
            expiryDate: lotExpiry || null,
            unitCostCents: costCents,
            notes: lotNotes.trim(),
          })
        : await clientApi.enregistrerLotStockServeur({
            productId: lotProductId,
            warehouseId: lotWarehouseId || undefined,
            batchNumber: lotNumber.trim(),
            expiryDate: lotExpiry || null,
            qty: qtyNum,
            unitCostCents: costCents,
            notes: lotNotes.trim(),
          });
      if (!res.ok) {
        afficherNotification({
          title: lotNumber || stDict.nouveauLotBtn,
          description: res.error || 'Erreur',
          variant: 'erreur',
        });
        return;
      }
      await initialiserDepuisApi();
      setModaleLotOuverte(false);
    } finally {
      setActionEnCours(false);
    }
  };

  const gererSuppressionLot = async (lot: LotStock) => {
    setActionEnCours(true);
    try {
      const res = await clientApi.supprimerLotStockServeur(lot.id);
      if (!res.ok) {
        afficherNotification({
          title: lot.batchNumber,
          description: res.error || 'Erreur',
          variant: 'erreur',
        });
        return;
      }
      await initialiserDepuisApi();
    } finally {
      setActionEnCours(false);
    }
  };

  const lotsAffiches = useMemo(() => {
    const filtered = lotFiltreProduitId
      ? lots.filter((l) => l.productId === lotFiltreProduitId)
      : lots;
    return [...filtered].sort((a, b) => {
      const ea = a.expiryDate ? a.expiryDate.slice(0, 10) : '9999-12-31';
      const eb = b.expiryDate ? b.expiryDate.slice(0, 10) : '9999-12-31';
      return ea.localeCompare(eb);
    });
  }, [lots, lotFiltreProduitId]);

  const dans30JoursIso = useMemo(() => {
    const [y, m, d] = todayIso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + 30));
    return dt.toISOString().slice(0, 10);
  }, [todayIso]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <OngletsSegmentes
          activeTab={sousOnglet}
          onChange={(id) => setSousOnglet(id as 'inventaire' | 'transferts' | 'campagnes' | 'lots')}
          tabs={[
            { id: 'inventaire', label: stDict.sousOngletInventaire, count: produitsSuivis.length },
            { id: 'lots', label: stDict.sousOngletLots, count: lots.length },
            { id: 'transferts', label: stDict.sousOngletTransferts, count: transferts.length },
            { id: 'campagnes', label: stDict.sousOngletCampagnes, count: campagnes.length },
          ]}
        />
        <div className="text-xs text-slate-500">
          {t('stocksEtBudgets.stocks.sousTitreValorisation', '', { methode: entreprise.settings.costingMethod })}
        </div>
      </div>

      {sousOnglet === 'inventaire' && (
        <>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <BoutonSecondaire
              onClick={async () => {
                const res = await creerBonsCommandeReapprovisionnement();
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
                  <div>
                    <span className={`font-mono font-bold text-xs ${p.stockQty <= p.reorderPoint ? 'text-red-600' : ''}`}>
                      {p.stockQty} {p.unit}
                    </span>
                    {entrepots.length > 1 && p.stockByWarehouse && Object.keys(p.stockByWarehouse).length > 0 && (
                      <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                        {entrepots
                          .filter((w) => Object.prototype.hasOwnProperty.call(p.stockByWarehouse, w.id))
                          .map((w) => `${w.code}: ${p.stockByWarehouse?.[w.id] ?? 0}`)
                          .join(' · ')}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                key: 'reserved',
                header: stDict.colReserved,
                align: 'right',
                render: (p) => {
                  const res = Number(p.reservedQty || 0);
                  const dispo = Math.max(0, Number(p.stockQty || 0) - res);
                  return (
                    <div className="font-mono text-xs tabular-nums">
                      <span className={res > 0 ? 'text-amber-700 dark:text-amber-400 font-semibold' : 'text-slate-400'}>
                        {res}
                      </span>
                      <span className="text-slate-400"> / </span>
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">{dispo}</span>
                    </div>
                  );
                },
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
                    {peutGererStocksAvances && (
                      <BoutonSecondaire onClick={() => ouvrirModaleReservation(p)}>
                        {stDict.reserverBtn}
                      </BoutonSecondaire>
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
                {entrepots.map((w) => (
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
        </>
      )}

      {sousOnglet === 'transferts' && (
        <Carte
          title={stDict.sousOngletTransferts}
          action={
            peutGererStocksAvances && (
              <BoutonPrincipal
                onClick={ouvrirModaleNouveauTransfert}
                disabled={entrepotsActifs.length < 2 || produitsSuivis.length === 0}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" /> {stDict.nouveauTransfertBtn}
              </BoutonPrincipal>
            )
          }
        >
          {transferts.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">{stDict.aucunTransfert}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 text-left">#</th>
                    <th className="py-2 text-left">{stDict.colDate}</th>
                    <th className="py-2 text-left">{stDict.entrepotSourceLabel}</th>
                    <th className="py-2 text-left">{stDict.entrepotDestLabel}</th>
                    <th className="py-2 text-left">{stDict.colArticle}</th>
                    <th className="py-2 text-left">Statut</th>
                    <th className="py-2 text-right">{stDict.colActions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {transferts.map((tr) => (
                    <tr key={tr.id}>
                      <td className="py-2.5 font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        {tr.number}
                      </td>
                      <td className="py-2.5 font-mono">{formaterDateFr(tr.date)}</td>
                      <td className="py-2.5">{libelleEntrepot(tr.sourceWarehouseId)}</td>
                      <td className="py-2.5">{libelleEntrepot(tr.destWarehouseId)}</td>
                      <td className="py-2.5 text-slate-600 dark:text-slate-300">
                        {(tr.lines || []).map((l) => `${l.productName} × ${l.quantity}`).join(', ')}
                      </td>
                      <td className="py-2.5">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${classeBadgeTransfert(tr.status)}`}
                        >
                          {libelleStatutTransfert(tr.status)}
                        </span>
                      </td>
                      <td className="py-2.5 text-right">
                        {peutGererStocksAvances && (
                          <div className="flex items-center justify-end gap-1.5">
                            {tr.status === 'brouillon' && (
                              <BoutonPrincipal
                                disabled={actionEnCours}
                                onClick={() => void executerActionTransfert(tr, 'dispatch')}
                              >
                                <Truck className="w-3 h-3" /> {stDict.expedierBtn}
                              </BoutonPrincipal>
                            )}
                            {tr.status === 'en_transit' && (
                              <BoutonPrincipal
                                disabled={actionEnCours}
                                onClick={() => void executerActionTransfert(tr, 'recevoir')}
                              >
                                <CheckCircle2 className="w-3 h-3" /> {stDict.receptionnerBtn}
                              </BoutonPrincipal>
                            )}
                            {(tr.status === 'brouillon' || tr.status === 'en_transit') && (
                              <BoutonSecondaire
                                disabled={actionEnCours}
                                onClick={() => void executerActionTransfert(tr, 'annuler')}
                              >
                                <XCircle className="w-3 h-3" /> {stDict.annulerTransfertBtn}
                              </BoutonSecondaire>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Carte>
      )}

      {sousOnglet === 'campagnes' && (
        <Carte
          title={stDict.sousOngletCampagnes}
          action={
            peutGererStocksAvances && (
              <BoutonPrincipal
                onClick={ouvrirModaleDemarrerCampagne}
                disabled={produitsSuivis.length === 0}
              >
                <ClipboardCheck className="w-3.5 h-3.5" /> {stDict.demarrerCampagneBtn}
              </BoutonPrincipal>
            )
          }
        >
          {campagnes.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">{stDict.aucuneCampagne}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 text-left">#</th>
                    <th className="py-2 text-left">{stDict.colDate}</th>
                    <th className="py-2 text-left">{stDict.campagneEntrepotLabel}</th>
                    <th className="py-2 text-right">{stDict.colArticle}</th>
                    <th className="py-2 text-right">{stDict.colEcartQte}</th>
                    <th className="py-2 text-left">Statut</th>
                    <th className="py-2 text-right">{stDict.colActions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {campagnes.map((camp) => {
                    const nbEcarts = (camp.lines || []).filter((l) => Number(l.varianceQty || 0) !== 0).length;
                    return (
                      <tr key={camp.id}>
                        <td className="py-2.5 font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                          {camp.number}
                        </td>
                        <td className="py-2.5 font-mono">{formaterDateFr(camp.date)}</td>
                        <td className="py-2.5">{libelleEntrepot(camp.warehouseId)}</td>
                        <td className="py-2.5 text-right font-mono">{(camp.lines || []).length}</td>
                        <td className={`py-2.5 text-right font-mono font-semibold ${nbEcarts > 0 ? 'text-amber-600' : 'text-slate-500'}`}>
                          {nbEcarts}
                        </td>
                        <td className="py-2.5">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${classeBadgeCampagne(camp.status)}`}
                          >
                            {libelleStatutCampagne(camp.status)}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <BoutonSecondaire onClick={() => ouvrirModaleComptageCampagne(camp)}>
                              {stDict.ouvrirComptageBtn}
                            </BoutonSecondaire>
                            {camp.status === 'en_cours' && peutGererStocksAvances && (
                              <BoutonSecondaire
                                disabled={actionEnCours}
                                onClick={() => void gererAnnulationCampagne(camp)}
                              >
                                {stDict.annulerTransfertBtn}
                              </BoutonSecondaire>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Carte>
      )}

      {sousOnglet === 'lots' && (
        <Carte
          title={stDict.sousOngletLots}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={lotFiltreProduitId}
                onChange={(e) => setLotFiltreProduitId(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">{stDict.lotFiltreProduit}</option>
                {produitsSuivis.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.name}
                  </option>
                ))}
              </select>
              {peutGererStocksAvances && (
                <BoutonPrincipal onClick={ouvrirModaleNouveauLot} disabled={produitsSuivis.length === 0}>
                  <Plus className="w-3.5 h-3.5" /> {stDict.nouveauLotBtn}
                </BoutonPrincipal>
              )}
            </div>
          }
        >
          {lotsAffiches.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">{stDict.aucunLot}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 text-left">{stDict.colBatchNumber}</th>
                    <th className="py-2 text-left">{stDict.colArticle}</th>
                    <th className="py-2 text-left">{stDict.lotEntrepotLabel}</th>
                    <th className="py-2 text-left">{stDict.colExpiryDate}</th>
                    <th className="py-2 text-right">{stDict.colQte}</th>
                    <th className="py-2 text-right">{stDict.colValeur}</th>
                    <th className="py-2 text-right">{stDict.colActions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {lotsAffiches.map((lot) => {
                    const pr = entreprise.products.find((p) => p.id === lot.productId);
                    const exp = lot.expiryDate ? lot.expiryDate.slice(0, 10) : '';
                    const estExpire = Boolean(exp && exp < todayIso);
                    const estBientot = Boolean(exp && !estExpire && exp <= dans30JoursIso);
                    return (
                      <tr key={lot.id}>
                        <td className="py-2 font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                          {lot.batchNumber}
                        </td>
                        <td className="py-2">
                          <div className="font-medium">{pr?.name || lot.productId}</div>
                          {pr?.sku && <div className="text-[10px] font-mono text-slate-400">{pr.sku}</div>}
                        </td>
                        <td className="py-2 text-slate-600 dark:text-slate-300">
                          {libelleEntrepot(lot.warehouseId)}
                        </td>
                        <td className="py-2">
                          {exp ? (
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono">{formaterDateFr(exp)}</span>
                              <span
                                className={`inline-flex px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                                  estExpire
                                    ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800'
                                    : estBientot
                                      ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'
                                      : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                }`}
                              >
                                {estExpire
                                  ? stDict.lotExpireBadge
                                  : estBientot
                                    ? stDict.lotBientotExpireBadge
                                    : stDict.lotValideBadge}
                              </span>
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2 text-right font-mono font-bold">{lot.qty}</td>
                        <td className="py-2 text-right font-mono tabular-nums">
                          {formaterMontant(lot.unitCostCents || 0, baseCurrency)}
                        </td>
                        <td className="py-2 text-right">
                          {peutGererStocksAvances && (
                            <div className="inline-flex items-center gap-1.5">
                              <BoutonSecondaire onClick={() => ouvrirModaleEditionLot(lot)}>
                                {stDict.ajusterBtn}
                              </BoutonSecondaire>
                              <button
                                type="button"
                                disabled={actionEnCours}
                                onClick={() => void gererSuppressionLot(lot)}
                                title={stDict.lotSupprimerBtn}
                                className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Carte>
      )}

      {/* Modale Nouveau Transfert inter-entrepôts */}
      {modaleTransfertOuverte && (
        <Modale
          open={true}
          onClose={() => setModaleTransfertOuverte(false)}
          title={stDict.nouveauTransfertBtn}
          maxWidthClass="max-w-2xl"
        >
          <form onSubmit={gererCreationTransfert} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">{stDict.entrepotSourceLabel}</label>
                <select
                  required
                  value={trSourceId}
                  onChange={(e) => setTrSourceId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {entrepotsActifs.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{stDict.entrepotDestLabel}</label>
                <select
                  required
                  value={trDestId}
                  onChange={(e) => setTrDestId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {entrepotsActifs.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">{stDict.labelDate}</label>
                <input
                  type="date"
                  required
                  value={trDate}
                  onChange={(e) => setTrDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Statut</label>
                <select
                  value={trStatutInit}
                  onChange={(e) => setTrStatutInit(e.target.value as 'en_transit' | 'brouillon')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="en_transit">{stDict.statutTransfertTransit}</option>
                  <option value="brouillon">{stDict.statutTransfertBrouillon}</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{stDict.labelMotif}</label>
                <input
                  value={trNotes}
                  onChange={(e) => setTrNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="space-y-2 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
              {trLignes.map((ligne, idx) => {
                const prodSel = produitsSuivis.find((p) => p.id === ligne.productId);
                const dispoSrc = obtenirStockEntrepotProduit(prodSel, trSourceId);
                return (
                  <div key={`${idx}_${ligne.productId}`} className="flex items-center gap-2">
                    <select
                      value={ligne.productId}
                      onChange={(e) =>
                        setTrLignes((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, productId: e.target.value } : item))
                        )
                      }
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {produitsSuivis.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.sku} · {p.name} ({obtenirStockEntrepotProduit(p, trSourceId)} {p.unit})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={ligne.quantity}
                      onChange={(e) =>
                        setTrLignes((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, quantity: e.target.value } : item))
                        )
                      }
                      className="w-24 px-2.5 py-1.5 text-right font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <span className="text-[11px] font-mono text-slate-400 w-14 text-right">/{dispoSrc}</span>
                    {trLignes.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setTrLignes((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
              <BoutonSecondaire
                onClick={() => {
                  const nextProd = produitsSuivis[0]?.id || '';
                  if (nextProd) {
                    setTrLignes((prev) => [...prev, { productId: nextProd, quantity: '1' }]);
                  }
                }}
              >
                <Plus className="w-3.5 h-3.5" /> {stDict.ajouterBtn}
              </BoutonSecondaire>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setModaleTransfertOuverte(false)}>{stDict.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit" disabled={actionEnCours}>
                {trStatutInit === 'en_transit' ? stDict.expedierBtn : stDict.nouveauTransfertBtn}
              </BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}

      {/* Modale Démarrer une Campagne d'inventaire */}
      {modaleDemarrerCampagne && (
        <Modale
          open={true}
          onClose={() => setModaleDemarrerCampagne(false)}
          title={stDict.demarrerCampagneBtn}
          maxWidthClass="max-w-lg"
        >
          <form onSubmit={gererCreationCampagne} className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold mb-1">{stDict.campagneEntrepotLabel}</label>
              <select
                value={campWarehouseId}
                onChange={(e) => setCampWarehouseId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {entrepots.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">{stDict.labelDate}</label>
                <input
                  type="date"
                  required
                  value={campDate}
                  onChange={(e) => setCampDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{stDict.labelMotif}</label>
                <input
                  value={campNotes}
                  onChange={(e) => setCampNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setModaleDemarrerCampagne(false)}>{stDict.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit" disabled={actionEnCours}>
                {stDict.demarrerCampagneBtn}
              </BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}

      {/* Modale Comptage & Réconciliation Campagne */}
      {campagneCible && (
        <Modale
          open={true}
          onClose={() => setCampagneCible(null)}
          title={`${campagneCible.number} — ${libelleEntrepot(campagneCible.warehouseId)}`}
          subtitle={`${formaterDateFr(campagneCible.date)} · ${libelleStatutCampagne(campagneCible.status)}`}
          maxWidthClass="max-w-3xl"
        >
          <form onSubmit={gererSauvegardeComptage} className="space-y-3 text-xs">
            <div className="max-h-80 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="px-2.5 py-2 text-left">{stDict.colArticleModal}</th>
                    <th className="px-2.5 py-2 text-right">{stDict.colAttendu}</th>
                    <th className="px-2.5 py-2 text-right">{stDict.colComptePhysique}</th>
                    <th className="px-2.5 py-2 text-right">{stDict.colEcartQte}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(campagneCible.lines || []).map((l) => {
                    const compteVal =
                      campagneCible.status === 'en_cours'
                        ? Number(comptagesEdition[l.productId] ?? l.countedQty) || 0
                        : l.countedQty;
                    const ecart = compteVal - l.expectedQty;
                    return (
                      <tr key={l.productId}>
                        <td className="px-2.5 py-1.5 font-medium">
                          {l.sku ? <span className="font-mono text-slate-400 mr-1.5">{l.sku}</span> : null}
                          {l.productName}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono">{l.expectedQty}</td>
                        <td className="px-2.5 py-1.5 text-right">
                          {campagneCible.status === 'en_cours' && peutGererStocksAvances ? (
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={comptagesEdition[l.productId] ?? String(l.countedQty)}
                              onChange={(e) =>
                                setComptagesEdition((prev) => ({
                                  ...prev,
                                  [l.productId]: e.target.value,
                                }))
                              }
                              className="w-24 px-2 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          ) : (
                            <span className="font-mono font-semibold">{l.countedQty}</span>
                          )}
                        </td>
                        <td
                          className={`px-2.5 py-1.5 text-right font-mono font-bold ${
                            ecart > 0 ? 'text-emerald-600' : ecart < 0 ? 'text-red-600' : 'text-slate-400'
                          }`}
                        >
                          {ecart > 0 ? `+${ecart}` : ecart}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {campagneCible.status === 'en_cours' && peutGererStocksAvances && (
              <div>
                <label className="block font-semibold mb-1">{stDict.labelMotif}</label>
                <input
                  value={notesCampagneEdition}
                  onChange={(e) => setNotesCampagneEdition(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div>
                {campagneCible.status === 'en_cours' && peutGererStocksAvances && (
                  <BoutonSecondaire
                    disabled={actionEnCours}
                    onClick={() => void gererAnnulationCampagne(campagneCible)}
                  >
                    {stDict.annulerTransfertBtn}
                  </BoutonSecondaire>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <BoutonSecondaire onClick={() => setCampagneCible(null)}>{stDict.annuler}</BoutonSecondaire>
                {campagneCible.status === 'en_cours' && peutGererStocksAvances && (
                  <>
                    <BoutonSecondaire type="submit" disabled={actionEnCours}>
                      {stDict.enregistrerComptageBtn}
                    </BoutonSecondaire>
                    <BoutonPrincipal
                      disabled={actionEnCours}
                      onClick={() => void gererReconciliationCampagne()}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> {stDict.reconcilierCampagneBtn}
                    </BoutonPrincipal>
                  </>
                )}
              </div>
            </div>
          </form>
        </Modale>
      )}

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
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await assemblerKitProduit({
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

      {/* Modale Réservation / Libération de stock */}
      {reserveCible && (
        <Modale
          open={true}
          onClose={() => setReserveCible(null)}
          title={t('stocksEtBudgets.stocks.modaleReserveTitre', '', { nom: reserveCible.name })}
          maxWidthClass="max-w-md"
        >
          <form onSubmit={gererSoumissionReservation} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setReserveAction('reserver')}
                className={`px-3 py-2 rounded-lg font-semibold border cursor-pointer ${
                  reserveAction === 'reserver'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {stDict.reserveActionLabel}
              </button>
              <button
                type="button"
                onClick={() => setReserveAction('liberer')}
                className={`px-3 py-2 rounded-lg font-semibold border cursor-pointer ${
                  reserveAction === 'liberer'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {stDict.libererActionLabel}
              </button>
            </div>
            {entrepots.length > 0 && (
              <div>
                <label className="block font-semibold mb-1">{stDict.reserveEntrepotLabel}</label>
                <select
                  value={reserveWarehouseId}
                  onChange={(e) => setReserveWarehouseId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {entrepots.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block font-semibold mb-1">{stDict.reserveQteLabel}</label>
              <input
                type="number"
                min="1"
                step="1"
                required
                value={reserveQty}
                onChange={(e) => setReserveQty(e.target.value)}
                className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">{stDict.reserveRefLabel}</label>
              <input
                type="text"
                value={reserveRef}
                onChange={(e) => setReserveRef(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setReserveCible(null)}>{stDict.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit" disabled={actionEnCours}>
                {reserveAction === 'reserver' ? stDict.reserveActionLabel : stDict.libererActionLabel}
              </BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}

      {/* Modale Création / Édition Lot FEFO */}
      {modaleLotOuverte && (
        <Modale
          open={true}
          onClose={() => setModaleLotOuverte(false)}
          title={
            lotEnEdition
              ? t('stocksEtBudgets.stocks.modaleLotEditTitre', '', { lot: lotEnEdition.batchNumber })
              : stDict.modaleLotTitre
          }
          maxWidthClass="max-w-lg"
        >
          <form onSubmit={gererSoumissionLot} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">{stDict.lotProduitLabel}</label>
                <select
                  required
                  disabled={Boolean(lotEnEdition)}
                  value={lotProductId}
                  onChange={(e) => setLotProductId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                >
                  {produitsSuivis.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{stDict.lotEntrepotLabel}</label>
                <select
                  disabled={Boolean(lotEnEdition)}
                  value={lotWarehouseId}
                  onChange={(e) => setLotWarehouseId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                >
                  {entrepots.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">{stDict.lotNumeroLabel}</label>
                <input
                  required
                  disabled={Boolean(lotEnEdition)}
                  value={lotNumber}
                  onChange={(e) => setLotNumber(e.target.value)}
                  placeholder="LOT-2026-01"
                  className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{stDict.lotExpiryLabel}</label>
                <input
                  type="date"
                  value={lotExpiry}
                  onChange={(e) => setLotExpiry(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">{stDict.lotQteLabel}</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={lotQty}
                  onChange={(e) => setLotQty(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">
                  {t('stocksEtBudgets.stocks.lotCostLabel', '', { devise: baseCurrency })}
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={lotCost}
                  onChange={(e) => setLotCost(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1">{stDict.lotNotesLabel}</label>
              <input
                type="text"
                value={lotNotes}
                onChange={(e) => setLotNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setModaleLotOuverte(false)}>{stDict.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit" disabled={actionEnCours}>
                {stDict.lotEnregistrerBtn}
              </BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}
    </div>
  );
}
