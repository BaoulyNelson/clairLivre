// ============================================================================
// MODULE 3.6 — MULTI-DEVISES, TAUX DE CHANGE & RÉÉVALUATION LATENTE
// ============================================================================

import React, { useMemo, useState } from 'react';
import { Coins, Plus, RefreshCw } from 'lucide-react';
import {
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  CarteStatistique,
  EntetePage,
} from '../composants/interface/ComposantsCommuns';
import { libelleDeviseSelonLangue, listerDevises } from '../configuration/devises';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import {
  calculerEcartChangeLatent,
  identifiantSuivantMoteur,
} from '../moteur/moteurComptable';
import { utiliserTraduction } from '../traductions';
import type { CodeDevise } from '../types/comptabilite';
import {
  dateDuJourDansFuseau,
  formaterDateFr,
  formaterMontant,
  formaterMontantCompact,
} from '../utilitaires/monnaie';

export function PageMultiDevises() {
  const { obtenirEntrepriseActive, mettreAJourTauxChange, comptabiliserEcritureManuelle } =
    utiliserMagasinApplication();
  const { langue, dict, t } = utiliserTraduction();
  const md = dict.multiDevises;
  const company = obtenirEntrepriseActive();

  const baseCurrency = company.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(company.settings.timezone);

  const currentRatesMap = useMemo(() => {
    const map: Record<CodeDevise, number> = { [baseCurrency]: 1 };
    company.exchangeRates.forEach((r) => {
      map[r.currency] = r.rateToBase;
    });
    return map;
  }, [company.exchangeRates, baseCurrency]);

  const unrealized = useMemo(
    () =>
      calculerEcartChangeLatent({
        salesDocuments: company.salesDocuments,
        purchaseDocuments: company.purchaseDocuments,
        currentRates: currentRatesMap,
        baseCurrency,
      }),
    [company.salesDocuments, company.purchaseDocuments, currentRatesMap, baseCurrency]
  );

  const [rateDrafts, setRateDrafts] = useState<Record<string, string>>({});
  const devisesDisponibles = useMemo(
    () =>
      listerDevises().filter(
        (d) => d.code !== baseCurrency && !company.exchangeRates.some((r) => r.currency === d.code)
      ),
    [baseCurrency, company.exchangeRates]
  );
  const [nouvelleDevise, setNouvelleDevise] = useState<string>(devisesDisponibles[0]?.code || 'EUR');
  const [nouveauTaux, setNouveauTaux] = useState('');

  const handlePostRevaluation = async () => {
    const diff = unrealized.totalUnrealizedCents;
    if (diff === 0) return;
    const arAcc = company.accounts.find((a) => a.code === '1200');
    const gainAcc = company.accounts.find((a) => a.code === '4810');
    const lossAcc = company.accounts.find((a) => a.code === '6810');
    if (!arAcc || !gainAcc || !lossAcc) return;
    const abs = Math.abs(diff);

    await comptabiliserEcritureManuelle({
      date: todayIso,
      journal: 'OD',
      reference: `REEV-FX-${todayIso.slice(0, 7)}`,
      memo: md.memoReev,
      lines:
        diff > 0
          ? [
              { id: identifiantSuivantMoteur('jl'), accountId: arAcc.id, accountCode: arAcc.code, accountName: arAcc.name, description: md.ecartActif, debitCents: abs, creditCents: 0, currency: baseCurrency },
              { id: identifiantSuivantMoteur('jl'), accountId: gainAcc.id, accountCode: gainAcc.code, accountName: gainAcc.name, description: md.gainLatent, debitCents: 0, creditCents: abs, currency: baseCurrency },
            ]
          : [
              { id: identifiantSuivantMoteur('jl'), accountId: lossAcc.id, accountCode: lossAcc.code, accountName: lossAcc.name, description: md.perteLatente, debitCents: abs, creditCents: 0, currency: baseCurrency },
              { id: identifiantSuivantMoteur('jl'), accountId: arAcc.id, accountCode: arAcc.code, accountName: arAcc.name, description: md.ajustementCreances, debitCents: 0, creditCents: abs, currency: baseCurrency },
            ],
    });
  };

  const secondaryCurrenciesLabel =
    company.settings.secondaryCurrencies.length > 0
      ? company.settings.secondaryCurrencies.join(', ')
      : md.aucune;

  return (
    <div className="space-y-6">
      <EntetePage
        title={md.titre}
        subtitle={t('multiDevises.sousTitre', '', {
          base: baseCurrency,
          secondaires: secondaryCurrenciesLabel,
        })}
        actions={
          <BoutonPrincipal onClick={handlePostRevaluation} disabled={unrealized.totalUnrealizedCents === 0}>
            <RefreshCw className="w-4 h-4" /> {md.comptabiliserReev}
          </BoutonPrincipal>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <CarteStatistique
          label={md.ecartClients}
          value={formaterMontantCompact(unrealized.receivablesUnrealizedCents, baseCurrency)}
          valueTitle={formaterMontant(unrealized.receivablesUnrealizedCents, baseCurrency)}
          tone={unrealized.receivablesUnrealizedCents >= 0 ? 'positive' : 'danger'}
          meta={t('multiDevises.ecartClientsMeta', '', { secondaires: secondaryCurrenciesLabel })}
        />
        <CarteStatistique
          label={md.ecartFournisseurs}
          value={formaterMontantCompact(unrealized.payablesUnrealizedCents, baseCurrency)}
          valueTitle={formaterMontant(unrealized.payablesUnrealizedCents, baseCurrency)}
          tone={unrealized.payablesUnrealizedCents >= 0 ? 'positive' : 'danger'}
          meta={t('multiDevises.ecartFournisseursMeta', '', { secondaires: secondaryCurrenciesLabel })}
        />
        <CarteStatistique
          label={md.gainPerteNet}
          value={formaterMontantCompact(unrealized.totalUnrealizedCents, baseCurrency)}
          valueTitle={formaterMontant(unrealized.totalUnrealizedCents, baseCurrency)}
          tone={unrealized.totalUnrealizedCents >= 0 ? 'positive' : 'danger'}
          meta={t('multiDevises.coursCloture', '', { date: formaterDateFr(todayIso) })}
        />
      </div>

      <Carte title={t('multiDevises.tableTitre', '', { base: baseCurrency })}>
        {company.exchangeRates.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            {md.aucunTaux}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 text-left">{md.colDevise}</th>
                  <th className="py-2 text-left">{md.colMaj}</th>
                  <th className="py-2 text-right">{t('multiDevises.colCours', '', { base: baseCurrency })}</th>
                  <th className="py-2 text-right">{md.colAction}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {company.exchangeRates.map((er) => (
                  <tr key={er.currency}>
                    <td className="py-3 font-mono font-bold flex items-center gap-2">
                      <Coins className="w-4 h-4 text-emerald-600" /> {er.currency}
                    </td>
                    <td className="py-3 font-mono text-slate-500">{formaterDateFr(er.updatedAt)}</td>
                    <td className="py-3 text-right">
                      <input
                        type="number"
                        step="0.0001"
                        disabled={er.currency === baseCurrency}
                        value={rateDrafts[er.currency] ?? String(er.rateToBase)}
                        onChange={(e) => setRateDrafts((d) => ({ ...d, [er.currency]: e.target.value }))}
                        className="w-28 px-2 py-1 text-right font-mono tabular-nums rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-50"
                      />
                    </td>
                    <td className="py-3 text-right">
                      {er.currency !== baseCurrency && (
                        <BoutonSecondaire
                          onClick={() =>
                            void mettreAJourTauxChange(
                              er.currency,
                              parseFloat(rateDrafts[er.currency] ?? String(er.rateToBase)) || er.rateToBase
                            )
                          }
                        >
                          {md.appliquerTaux}
                        </BoutonSecondaire>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {devisesDisponibles.length > 0 && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const taux = parseFloat(nouveauTaux);
              if (!nouvelleDevise || !Number.isFinite(taux) || taux <= 0) return;
              const res = await mettreAJourTauxChange(nouvelleDevise, taux);
              if (res.ok) setNouveauTaux('');
            }}
            className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-end gap-3 text-xs"
          >
            <div>
              <label className="block font-semibold mb-1">{md.ajouterDeviseLabel}</label>
              <select
                value={nouvelleDevise}
                onChange={(e) => setNouvelleDevise(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {devisesDisponibles.map((d) => (
                  <option key={d.code} value={d.code}>
                    {libelleDeviseSelonLangue(d.code, langue)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">
                {t('multiDevises.tauxVers', '', { base: baseCurrency })}
              </label>
              <input
                type="number"
                step="0.0001"
                min="0.0001"
                required
                value={nouveauTaux}
                onChange={(e) => setNouveauTaux(e.target.value)}
                className="w-32 px-3 py-1.5 font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <BoutonSecondaire type="submit">
              <Plus className="w-3.5 h-3.5" /> {md.ajouterDeviseBtn}
            </BoutonSecondaire>
          </form>
        )}
      </Carte>
    </div>
  );
}
