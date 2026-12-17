// ============================================================================
// MODALES RAPIDES AVANCÉES — REÇU COMPTOIR, BON DE COMMANDE (BC),
// SAISIE PAR LOTS (GRILLE) & MODÈLE RÉCURRENT
// ============================================================================

import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  libelleDeviseSelonLangue,
  listerDevises,
  obtenirDecimalesDevise,
} from '../../configuration/devises';
import { obtenirPackPays } from '../../configuration/packsPays';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { identifiantSuivantMoteur } from '../../moteur/moteurComptable';
import { utiliserTraduction } from '../../traductions';
import type {
  BonCommandeAchat,
  CodeDevise,
  DocumentVente,
  EncaissementClient,
  LigneBonCommande,
  ModeleRecurrent,
} from '../../types/comptabilite';
import {
  calculerLigneDocument,
  dateDuJourDansFuseau,
  depuisCentimes,
  formaterMontant,
  pourcentageDeCentimes,
  versCentimes,
} from '../../utilitaires/monnaie';
import { BoutonPrincipal, BoutonSecondaire, Modale } from '../interface/ComposantsCommuns';

function ajouterJoursIso(dateIso: string, jours: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + jours));
  return dt.toISOString().slice(0, 10);
}

// ----------------------------------------------------------------------------
// 1. REÇU DE VENTE COMPTOIR IMMÉDIAT (VENTE + ENCAISSEMENT EN 1 ÉTAPE)
// ----------------------------------------------------------------------------
export function ModaleRecuVenteComptoir({ onClose }: { onClose: () => void }) {
  const { obtenirEntrepriseActive, enregistrerRecuVenteImmediat } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);
  const pack = obtenirPackPays(entreprise.settings.countryPackCode || entreprise.settings.countryCode);
  const taxLabel = entreprise.settings.indirectTaxLabel || pack.indirectTaxName;
  const baseStep = obtenirDecimalesDevise(baseCurrency) === 0 ? '1' : '0.01';
  const defaultTaxId = entreprise.taxRates.find((tx) => !tx.isWithholding)?.id || '';

  const [clientId, setClientId] = useState(entreprise.customers[0]?.id || '');
  const [date, setDate] = useState(todayIso);
  const [produitId, setProduitId] = useState(entreprise.products[0]?.id || '');
  const [description, setDescription] = useState(
    entreprise.products[0]?.name || dict.modalesTx.recuComptoir.venteDefaut
  );
  const [qte, setQte] = useState('1');
  const [prixUnitaire, setPrixUnitaire] = useState(
    entreprise.products[0]
      ? String(depuisCentimes(entreprise.products[0].salePriceCents, baseCurrency))
      : '5000'
  );
  const [tauxTaxeId, setTauxTaxeId] = useState(entreprise.products[0]?.taxRateId || defaultTaxId);
  const [compteBancaireId, setCompteBancaireId] = useState(
    entreprise.bankAccounts.find((b) => b.type === 'caisse')?.id || entreprise.bankAccounts[0]?.id || ''
  );
  const [methode, setMethode] = useState<EncaissementClient['method']>('especes');
  const [etablissementId, setEtablissementId] = useState(entreprise.locations?.[0]?.id || '');

  const prod = entreprise.products.find((p) => p.id === produitId);
  const tr = entreprise.taxRates.find((t) => t.id === tauxTaxeId);
  const calc = calculerLigneDocument({
    quantity: parseFloat(qte) || 1,
    unitPriceCents: versCentimes(parseFloat(prixUnitaire) || 0, baseCurrency),
    discountPercent: 0,
    taxRatePercent: tr?.ratePercent || 0,
  });

  const gererSoumission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientId || calc.totalCents <= 0) return;

    const num = `REC-${date.slice(0, 4)}-${String(entreprise.salesDocuments.length + 1).padStart(4, '0')}`;
    const doc: DocumentVente = {
      id: identifiantSuivantMoteur('rec'),
      type: 'recu_vente',
      number: num,
      customerId: clientId,
      locationId: etablissementId || undefined,
      date,
      dueDate: date,
      currency: baseCurrency,
      exchangeRate: 1,
      lines: [
        {
          id: identifiantSuivantMoteur('sl'),
          productId: produitId || undefined,
          description: description || dict.modalesTx.recuComptoir.venteDefaut,
          quantity: parseFloat(qte) || 1,
          unitPriceCents: versCentimes(parseFloat(prixUnitaire) || 0, baseCurrency),
          discountPercent: 0,
          taxRateId: tauxTaxeId,
          accountId: prod?.salesAccountId || 'acc_4100',
          subtotalCents: calc.subtotalCents,
          taxCents: calc.taxCents,
          totalCents: calc.totalCents,
        },
      ],
      shippingCents: 0,
      depositAppliedCents: 0,
      subtotalCents: calc.subtotalCents,
      discountTotalCents: 0,
      taxTotalCents: calc.taxCents,
      withholdingCents: 0,
      totalCents: calc.totalCents,
      paidCents: 0,
      status: 'envoyée',
      templateStyle: 'moderne',
      shareToken: `pub_${Date.now().toString(36)}`,
      createdAt: new Date().toISOString(),
    };

    const res = await enregistrerRecuVenteImmediat(doc, compteBancaireId, methode);
    if (res.ok) onClose();
  };

  return (
    <Modale
      open={true}
      onClose={onClose}
      title={dict.modalesTx.recuComptoir.titre}
      subtitle={t('modalesTx.recuComptoir.sousTitre', { taxLabel })}
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={gererSoumission} className="space-y-3 text-xs">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.recuComptoir.clientLabel}</label>
            <select
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {entreprise.customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.recuComptoir.dateLabel}</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>

        <div>
          <label className="block font-semibold mb-1">{dict.modalesTx.recuComptoir.articleLabel}</label>
          <select
            value={produitId}
            onChange={(e) => {
              const id = e.target.value;
              setProduitId(id);
              const p = entreprise.products.find((x) => x.id === id);
              if (p) {
                setDescription(p.name);
                setPrixUnitaire(String(depuisCentimes(p.salePriceCents, baseCurrency)));
                setTauxTaxeId(p.taxRateId);
              }
            }}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">{dict.modalesTx.recuComptoir.saisieLibre}</option>
            {entreprise.products.map((p) => (
              <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block font-semibold mb-1">{dict.modalesTx.recuComptoir.descriptionLabel}</label>
          <input
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.recuComptoir.quantiteLabel}</label>
            <input
              type="number"
              min="0.01"
              step="any"
              value={qte}
              onChange={(e) => setQte(e.target.value)}
              className="w-full px-2.5 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">
              {t('modalesTx.recuComptoir.prixUnitaireHt', { devise: baseCurrency })}
            </label>
            <input
              type="number"
              step={baseStep}
              value={prixUnitaire}
              onChange={(e) => setPrixUnitaire(e.target.value)}
              className="w-full px-2.5 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.recuComptoir.taxeLabel}</label>
            <select
              value={tauxTaxeId}
              onChange={(e) => setTauxTaxeId(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {entreprise.taxRates.filter((tx) => !tx.isWithholding).map((tx) => (
                <option key={tx.id} value={tx.id}>{tx.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.recuComptoir.compteEncaissement}</label>
            <select
              value={compteBancaireId}
              onChange={(e) => setCompteBancaireId(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {entreprise.bankAccounts.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.recuComptoir.modeLabel}</label>
            <select
              value={methode}
              onChange={(e) => setMethode(e.target.value as EncaissementClient['method'])}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="especes">{dict.modalesTx.recuComptoir.modeEspeces}</option>
              <option value="carte">{dict.modalesTx.recuComptoir.modeCarte}</option>
              <option value="mobile_money">
                {pack.mobileMoneyLabel || dict.modalesTx.recuComptoir.modeMobileDefaut}
              </option>
              <option value="virement">{dict.modalesTx.recuComptoir.modeVirement}</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.recuComptoir.succursaleLabel}</label>
            <select
              value={etablissementId}
              onChange={(e) => setEtablissementId(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="">{dict.modalesTx.recuComptoir.siegeDefaut}</option>
              {(entreprise.locations || []).map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between font-bold">
          <span>{dict.modalesTx.recuComptoir.totalEncaisseTtc}</span>
          <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 text-sm">
            {formaterMontant(calc.totalCents, baseCurrency)}
          </span>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <BoutonSecondaire onClick={onClose}>{dict.modalesTx.recuComptoir.annuler}</BoutonSecondaire>
          <BoutonPrincipal type="submit">{dict.modalesTx.recuComptoir.valider}</BoutonPrincipal>
        </div>
      </form>
    </Modale>
  );
}

// ----------------------------------------------------------------------------
// 2. BON DE COMMANDE FOURNISSEUR (BC)
// ----------------------------------------------------------------------------
export function ModaleBonCommande({ onClose }: { onClose: () => void }) {
  const { obtenirEntrepriseActive, enregistrerBonCommande } = utiliserMagasinApplication();
  const { dict, langue, t } = utiliserTraduction();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);
  const defaultTaxId = entreprise.taxRates.find((tx) => !tx.isWithholding)?.id || 'tax_exonere';

  const [fournisseurId, setFournisseurId] = useState(entreprise.vendors[0]?.id || '');
  const [entrepotId, setEntrepotId] = useState(entreprise.warehouses?.[0]?.id || '');
  const [etablissementId, setEtablissementId] = useState(entreprise.locations?.[0]?.id || '');
  const [date, setDate] = useState(todayIso);
  const [dateAttendue, setDateAttendue] = useState(ajouterJoursIso(todayIso, 14));
  const [devise, setDevise] = useState<CodeDevise>(baseCurrency);
  const [notes, setNotes] = useState('');

  const prodDefaut = entreprise.products.find((p) => p.trackInventory) || entreprise.products[0];
  const [lignes, setLignes] = useState<
    { id: string; productId: string; description: string; qtyOrdered: number; unitCost: string; taxRateId: string }[]
  >([
    {
      id: identifiantSuivantMoteur('pol'),
      productId: prodDefaut?.id || '',
      description: prodDefaut?.name || dict.modalesTx.bonCommande.approDefaut,
      qtyOrdered: 5,
      unitCost: prodDefaut ? String(depuisCentimes(prodDefaut.purchaseCostCents, baseCurrency)) : '2000',
      taxRateId: prodDefaut?.taxRateId || defaultTaxId,
    },
  ]);

  const taux = entreprise.exchangeRates.find((r) => r.currency === devise)?.rateToBase || 1;
  const stepDevise = obtenirDecimalesDevise(devise) === 0 ? '1' : '0.01';

  const lignesCalculees: LigneBonCommande[] = lignes.map((l) => {
    const p = entreprise.products.find((x) => x.id === l.productId);
    return {
      id: l.id,
      productId: l.productId || undefined,
      description: l.description || dict.modalesTx.bonCommande.articleCommandeDefaut,
      qtyOrdered: Number(l.qtyOrdered) || 1,
      qtyReceived: 0,
      unitCostCents: versCentimes(parseFloat(l.unitCost) || 0, devise),
      taxRateId: l.taxRateId,
      accountId: p?.inventoryAccountId || 'acc_1300',
    };
  });

  const sousTotalCentimes = lignesCalculees.reduce((s, l) => s + Math.round(l.qtyOrdered * l.unitCostCents), 0);
  const totalTaxeCentimes = lignesCalculees.reduce((s, l) => {
    const tr = entreprise.taxRates.find((t) => t.id === l.taxRateId);
    return s + pourcentageDeCentimes(Math.round(l.qtyOrdered * l.unitCostCents), tr?.ratePercent || 0);
  }, 0);
  const totalCentimes = sousTotalCentimes + totalTaxeCentimes;

  const soumettreBc = async (status: BonCommandeAchat['status']) => {
    if (!fournisseurId || totalCentimes <= 0) return;
    const bc: BonCommandeAchat = {
      id: identifiantSuivantMoteur('po'),
      number: `BC-${date.slice(0, 4)}-${String((entreprise.purchaseOrders || []).length + 19).padStart(4, '0')}`,
      vendorId: fournisseurId,
      warehouseId: entrepotId || undefined,
      locationId: etablissementId || undefined,
      date,
      expectedDate: dateAttendue,
      currency: devise,
      exchangeRate: taux,
      lines: lignesCalculees,
      subtotalCents: sousTotalCentimes,
      taxTotalCents: totalTaxeCentimes,
      totalCents: totalCentimes,
      status,
      notes: notes || undefined,
      createdAt: new Date().toISOString(),
    };
    const res = await enregistrerBonCommande(bc);
    if (res.ok) onClose();
  };

  return (
    <Modale
      open={true}
      onClose={onClose}
      title={dict.modalesTx.bonCommande.titre}
      subtitle={dict.modalesTx.bonCommande.sousTitre}
      maxWidthClass="max-w-3xl"
    >
      <div className="space-y-4 text-xs">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="sm:col-span-2">
            <label className="block font-semibold mb-1">{dict.modalesTx.bonCommande.fournisseurReq}</label>
            <select
              value={fournisseurId}
              onChange={(e) => setFournisseurId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {entreprise.vendors.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.bonCommande.entrepotCible}</label>
            <select
              value={entrepotId}
              onChange={(e) => setEntrepotId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {(entreprise.warehouses || []).map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.bonCommande.deviseLabel}</label>
            <select
              value={devise}
              onChange={(e) => setDevise(e.target.value as CodeDevise)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {listerDevises().map((d) => (
                <option key={d.code} value={d.code}>
                  {libelleDeviseSelonLangue(d.code, langue)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.bonCommande.dateCommande}</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.bonCommande.livraisonSouhaitee}</label>
            <input type="date" value={dateAttendue} onChange={(e) => setDateAttendue(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.bonCommande.succursaleLabel}</label>
            <select value={etablissementId} onChange={(e) => setEtablissementId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
              {(entreprise.locations || []).map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-2 py-2 text-left">{dict.modalesTx.bonCommande.colArticle}</th>
                <th className="px-2 py-2 text-right w-20">{dict.modalesTx.bonCommande.colQte}</th>
                <th className="px-2 py-2 text-right w-28">{dict.modalesTx.bonCommande.colCoutUnit}</th>
                <th className="px-2 py-2 text-left w-28">{dict.modalesTx.bonCommande.colTaxe}</th>
                <th className="px-2 py-2 w-8" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {lignes.map((l) => (
                <tr key={l.id}>
                  <td className="p-1.5 space-y-1">
                    <select
                      value={l.productId}
                      onChange={(e) => {
                        const pid = e.target.value;
                        const p = entreprise.products.find((x) => x.id === pid);
                        setLignes((prev) =>
                          prev.map((x) =>
                            x.id === l.id
                              ? {
                                  ...x,
                                  productId: pid,
                                  description: p ? p.name : x.description,
                                  unitCost: p ? String(depuisCentimes(p.purchaseCostCents, devise)) : x.unitCost,
                                }
                              : x
                          )
                        );
                      }}
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">{dict.modalesTx.bonCommande.articleLibre}</option>
                      {entreprise.products.map((p) => (
                        <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>
                      ))}
                    </select>
                    <input
                      value={l.description}
                      onChange={(e) =>
                        setLignes((prev) => prev.map((x) => (x.id === l.id ? { ...x, description: e.target.value } : x)))
                      }
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </td>
                  <td className="p-1.5 align-top">
                    <input
                      type="number"
                      min="1"
                      value={l.qtyOrdered}
                      onChange={(e) =>
                        setLignes((prev) =>
                          prev.map((x) => (x.id === l.id ? { ...x, qtyOrdered: parseFloat(e.target.value) || 1 } : x))
                        )
                      }
                      className="w-full px-2 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </td>
                  <td className="p-1.5 align-top">
                    <input
                      type="number"
                      step={stepDevise}
                      value={l.unitCost}
                      onChange={(e) =>
                        setLignes((prev) => prev.map((x) => (x.id === l.id ? { ...x, unitCost: e.target.value } : x)))
                      }
                      className="w-full px-2 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </td>
                  <td className="p-1.5 align-top">
                    <select
                      value={l.taxRateId}
                      onChange={(e) =>
                        setLignes((prev) => prev.map((x) => (x.id === l.id ? { ...x, taxRateId: e.target.value } : x)))
                      }
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {entreprise.taxRates.filter((t) => !t.isWithholding).map((t) => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                    </select>
                  </td>
                  <td className="p-1.5 align-top text-center">
                    {lignes.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setLignes((prev) => prev.filter((x) => x.id !== l.id))}
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950">
            <BoutonSecondaire
              onClick={() =>
                setLignes((prev) => [
                  ...prev,
                  {
                    id: identifiantSuivantMoteur('pol'),
                    productId: '',
                    description: dict.modalesTx.bonCommande.nouvelleLigneDefaut,
                    qtyOrdered: 1,
                    unitCost: '1000',
                    taxRateId: defaultTaxId,
                  },
                ])
              }
            >
              <Plus className="w-3.5 h-3.5" /> {dict.modalesTx.bonCommande.ajouterLigne}
            </BoutonSecondaire>
            <div className="font-mono font-bold">
              {t('modalesTx.bonCommande.totalCommande', {
                montant: formaterMontant(totalCentimes, devise),
              })}
            </div>
          </div>
        </div>

        <input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={dict.modalesTx.bonCommande.notesPlaceholder}
          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
        />

        <div className="flex justify-end gap-2">
          <BoutonSecondaire onClick={onClose}>{dict.modalesTx.bonCommande.annuler}</BoutonSecondaire>
          <BoutonSecondaire onClick={() => soumettreBc('brouillon')}>
            {dict.modalesTx.bonCommande.enregistrerBrouillon}
          </BoutonSecondaire>
          <BoutonPrincipal onClick={() => soumettreBc('envoyé')}>
            {dict.modalesTx.bonCommande.emettre}
          </BoutonPrincipal>
        </div>
      </div>
    </Modale>
  );
}

// ----------------------------------------------------------------------------
// 3. SAISIE PAR LOTS (GRILLE RAPIDE FACTURES OU DÉPENSES EN MASSE)
// ----------------------------------------------------------------------------
export function ModaleSaisieParLots({ onClose }: { onClose: () => void }) {
  const { obtenirEntrepriseActive, comptabiliserLotFacturesVente, comptabiliserLotDepenses } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);
  const baseStep = obtenirDecimalesDevise(baseCurrency) === 0 ? '1' : '0.01';
  const defaultTaxId = entreprise.taxRates.find((tx) => !tx.isWithholding)?.id || 'tax_exonere';

  const [mode, setMode] = useState<'factures' | 'depenses'>('factures');
  const [lignesVentes, setLignesVentes] = useState([
    {
      id: identifiantSuivantMoteur('bs'),
      customerId: '',
      description: '',
      amount: '',
      taxRateId: defaultTaxId,
      date: todayIso,
    },
  ]);

  const [lignesDepenses, setLignesDepenses] = useState([
    {
      id: identifiantSuivantMoteur('be'),
      vendorId: '',
      accountId: '',
      bankAccountId: '',
      description: '',
      amount: '',
      taxRateId: defaultTaxId,
      date: todayIso,
    },
  ]);

  const gererSoumission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'factures') {
      const res = await comptabiliserLotFacturesVente(
        lignesVentes.map((r) => ({
          customerId: r.customerId,
          description: r.description,
          amountCents: versCentimes(parseFloat(r.amount) || 0, baseCurrency),
          taxRateId: r.taxRateId,
          date: r.date,
        }))
      );
      if (res.ok) onClose();
    } else {
      const res = await comptabiliserLotDepenses(
        lignesDepenses.map((r) => ({
          vendorId: r.vendorId,
          accountId: r.accountId,
          bankAccountId: r.bankAccountId,
          description: r.description,
          amountCents: versCentimes(parseFloat(r.amount) || 0, baseCurrency),
          taxRateId: r.taxRateId,
          date: r.date,
        }))
      );
      if (res.ok) onClose();
    }
  };

  return (
    <Modale
      open={true}
      onClose={onClose}
      title={dict.modalesTx.lots.titre}
      subtitle={dict.modalesTx.lots.sousTitre}
      maxWidthClass="max-w-4xl"
    >
      <form onSubmit={gererSoumission} className="space-y-4 text-xs">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMode('factures')}
            className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
              mode === 'factures'
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            {t('modalesTx.lots.ongletFactures', { count: lignesVentes.length })}
          </button>
          <button
            type="button"
            onClick={() => setMode('depenses')}
            className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
              mode === 'depenses'
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            {t('modalesTx.lots.ongletDepenses', { count: lignesDepenses.length })}
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
          {mode === 'factures' ? (
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="px-2 py-2 text-left">{dict.modalesTx.lots.colClient}</th>
                  <th className="px-2 py-2 text-left">{dict.modalesTx.lots.colDate}</th>
                  <th className="px-2 py-2 text-left">{dict.modalesTx.lots.colDescription}</th>
                  <th className="px-2 py-2 text-right">{dict.modalesTx.lots.colMontantHt}</th>
                  <th className="px-2 py-2 text-left">{dict.modalesTx.lots.colTaxe}</th>
                  <th className="px-2 py-2 w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {lignesVentes.map((r) => (
                  <tr key={r.id}>
                    <td className="p-1.5">
                      <select
                        required
                        value={r.customerId}
                        onChange={(e) =>
                          setLignesVentes((prev) => prev.map((x) => (x.id === r.id ? { ...x, customerId: e.target.value } : x)))
                        }
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="" disabled>{dict.modalesTx.lots.colClient}</option>
                        {entreprise.customers.map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-1.5">
                      <input
                        type="date"
                        required
                        value={r.date}
                        onChange={(e) =>
                          setLignesVentes((prev) => prev.map((x) => (x.id === r.id ? { ...x, date: e.target.value } : x)))
                        }
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        required
                        value={r.description}
                        onChange={(e) =>
                          setLignesVentes((prev) => prev.map((x) => (x.id === r.id ? { ...x, description: e.target.value } : x)))
                        }
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="number"
                        step={baseStep}
                        min={baseStep}
                        required
                        value={r.amount}
                        onChange={(e) =>
                          setLignesVentes((prev) => prev.map((x) => (x.id === r.id ? { ...x, amount: e.target.value } : x)))
                        }
                        className="w-28 px-2 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </td>
                    <td className="p-1.5">
                      <select
                        value={r.taxRateId}
                        onChange={(e) =>
                          setLignesVentes((prev) => prev.map((x) => (x.id === r.id ? { ...x, taxRateId: e.target.value } : x)))
                        }
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="">{dict.modalesTx.lots.colTaxe}</option>
                        {entreprise.taxRates.filter((tx) => !tx.isWithholding).map((tx) => (
                          <option key={tx.id} value={tx.id}>{tx.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-1.5 text-center">
                      {lignesVentes.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setLignesVentes((prev) => prev.filter((x) => x.id !== r.id))}
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="px-2 py-2 text-left">{dict.modalesTx.lots.colFournisseur}</th>
                  <th className="px-2 py-2 text-left">{dict.modalesTx.lots.colCompteCharge}</th>
                  <th className="px-2 py-2 text-left">{dict.modalesTx.lots.colLibelle}</th>
                  <th className="px-2 py-2 text-right">{dict.modalesTx.lots.colMontantHt}</th>
                  <th className="px-2 py-2 text-left">{dict.modalesTx.lots.colTaxe}</th>
                  <th className="px-2 py-2 text-left">{dict.modalesTx.lots.colPayePar}</th>
                  <th className="px-2 py-2 w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {lignesDepenses.map((r) => (
                  <tr key={r.id}>
                    <td className="p-1.5">
                      <select
                        required
                        value={r.vendorId}
                        onChange={(e) =>
                          setLignesDepenses((prev) => prev.map((x) => (x.id === r.id ? { ...x, vendorId: e.target.value } : x)))
                        }
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="" disabled>{dict.modalesTx.lots.colFournisseur}</option>
                        {entreprise.vendors.map((v) => (
                          <option key={v.id} value={v.id}>{v.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-1.5">
                      <select
                        required
                        value={r.accountId}
                        onChange={(e) =>
                          setLignesDepenses((prev) => prev.map((x) => (x.id === r.id ? { ...x, accountId: e.target.value } : x)))
                        }
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="" disabled>{dict.modalesTx.lots.colCompteCharge}</option>
                        {entreprise.accounts.filter((a) => a.nature === 'charges').map((a) => (
                          <option key={a.id} value={a.id}>{a.code} {a.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-1.5">
                      <input
                        required
                        value={r.description}
                        onChange={(e) =>
                          setLignesDepenses((prev) => prev.map((x) => (x.id === r.id ? { ...x, description: e.target.value } : x)))
                        }
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </td>
                    <td className="p-1.5">
                      <input
                        type="number"
                        step={baseStep}
                        min={baseStep}
                        required
                        value={r.amount}
                        onChange={(e) =>
                          setLignesDepenses((prev) => prev.map((x) => (x.id === r.id ? { ...x, amount: e.target.value } : x)))
                        }
                        className="w-24 px-2 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </td>
                    <td className="p-1.5">
                      <select
                        value={r.taxRateId}
                        onChange={(e) =>
                          setLignesDepenses((prev) => prev.map((x) => (x.id === r.id ? { ...x, taxRateId: e.target.value } : x)))
                        }
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="">{dict.modalesTx.lots.colTaxe}</option>
                        {entreprise.taxRates.filter((tx) => !tx.isWithholding).map((tx) => (
                          <option key={tx.id} value={tx.id}>{tx.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-1.5">
                      <select
                        required
                        value={r.bankAccountId}
                        onChange={(e) =>
                          setLignesDepenses((prev) => prev.map((x) => (x.id === r.id ? { ...x, bankAccountId: e.target.value } : x)))
                        }
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="" disabled>{dict.modalesTx.lots.colPayePar}</option>
                        {entreprise.bankAccounts.map((b) => (
                          <option key={b.id} value={b.id}>{b.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="p-1.5 text-center">
                      {lignesDepenses.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setLignesDepenses((prev) => prev.filter((x) => x.id !== r.id))}
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex items-center justify-between">
          <BoutonSecondaire
            onClick={() => {
              if (mode === 'factures') {
                setLignesVentes((prev) => [
                  ...prev,
                  {
                    id: identifiantSuivantMoteur('bs'),
                    customerId: '',
                    description: '',
                    amount: '',
                    taxRateId: defaultTaxId,
                    date: todayIso,
                  },
                ]);
              } else {
                setLignesDepenses((prev) => [
                  ...prev,
                  {
                    id: identifiantSuivantMoteur('be'),
                    vendorId: '',
                    accountId: '',
                    bankAccountId: '',
                    description: '',
                    amount: '',
                    taxRateId: defaultTaxId,
                    date: todayIso,
                  },
                ]);
              }
            }}
          >
            <Plus className="w-3.5 h-3.5" /> {dict.modalesTx.lots.ajouterLigne}
          </BoutonSecondaire>

          <div className="flex items-center gap-2">
            <BoutonSecondaire onClick={onClose}>{dict.modalesTx.lots.annuler}</BoutonSecondaire>
            <BoutonPrincipal type="submit" disabled={mode === 'depenses' && entreprise.bankAccounts.length === 0}>
              {t('modalesTx.lots.validerLot', {
                count: mode === 'factures' ? lignesVentes.length : lignesDepenses.length,
              })}
            </BoutonPrincipal>
          </div>
        </div>
        {mode === 'depenses' && entreprise.bankAccounts.length === 0 && (
          <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">
            {dict.modalesTx.encaissement.aucunCompteTresorerieConfigure}
          </p>
        )}
      </form>
    </Modale>
  );
}

// ----------------------------------------------------------------------------
// 4. CRÉATION DE MODÈLE DE TRANSACTION RÉCURRENTE
// ----------------------------------------------------------------------------
export function ModaleModeleRecurrent({ onClose }: { onClose: () => void }) {
  const { obtenirEntrepriseActive, enregistrerModeleRecurrent } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);
  const baseStep = obtenirDecimalesDevise(baseCurrency) === 0 ? '1' : '0.01';
  const defaultTaxId = entreprise.taxRates.find((tx) => !tx.isWithholding)?.id || '';

  const [nom, setNom] = useState('');
  const [categorieDoc, setCategorieDoc] = useState<ModeleRecurrent['docCategory']>('facture');
  const [frequence, setFrequence] = useState<ModeleRecurrent['frequency']>('mensuel');
  const [prochaineDate, setProchaineDate] = useState(todayIso);
  const [contactId, setContactId] = useState(entreprise.customers[0]?.id || '');
  const [description, setDescription] = useState(dict.modalesTx.recurrent.abonnementDefaut);
  const [montant, setMontant] = useState('');
  const [tauxTaxeId, setTauxTaxeId] = useState(defaultTaxId);
  const [compteId, setCompteId] = useState(
    entreprise.accounts.find((account) => account.nature === 'produits')?.id || ''
  );
  const [compteCreditId, setCompteCreditId] = useState('');

  const estVente = categorieDoc === 'facture';
  const contacts = estVente ? entreprise.customers : entreprise.vendors;

  const gererSoumission = (e: React.FormEvent) => {
    e.preventDefault();
    const sousTotalCentimes = versCentimes(parseFloat(montant) || 0, baseCurrency);
    if (!nom.trim() || sousTotalCentimes <= 0) return;

    const tr = entreprise.taxRates.find((tx) => tx.id === tauxTaxeId);
    const taxeCentimes = categorieDoc === 'ecriture' ? 0 : pourcentageDeCentimes(sousTotalCentimes, tr?.ratePercent || 0);
    const contact = contacts.find((c) => c.id === contactId) || contacts[0];

    const modele: ModeleRecurrent = {
      id: identifiantSuivantMoteur('rec_tpl'),
      name: nom.trim(),
      docCategory: categorieDoc,
      frequency: frequence,
      nextRunDate: prochaineDate,
      autoPost: true,
      status: 'actif',
      contactId: categorieDoc === 'ecriture' ? undefined : contact?.id,
      contactName: categorieDoc === 'ecriture' ? dict.modalesTx.recurrent.ecritureRecurrenteLabel : contact?.name,
      currency: baseCurrency,
      exchangeRate: 1,
      bankAccountId: categorieDoc === 'depense' ? entreprise.bankAccounts[0]?.id : undefined,
      lines:
        categorieDoc === 'ecriture'
          ? []
          : [
              {
                id: identifiantSuivantMoteur('rl'),
                description: description || nom.trim(),
                quantity: 1,
                unitPriceCents: sousTotalCentimes,
                discountPercent: 0,
                taxRateId: tauxTaxeId,
                accountId: compteId,
                subtotalCents: sousTotalCentimes,
                taxCents: taxeCentimes,
                totalCents: sousTotalCentimes + taxeCentimes,
              },
            ],
      journalLines:
        categorieDoc === 'ecriture'
          ? [
              { accountId: compteId, description: description || nom.trim(), debitCents: sousTotalCentimes, creditCents: 0 },
              { accountId: compteCreditId, description: description || nom.trim(), debitCents: 0, creditCents: sousTotalCentimes },
            ]
          : undefined,
      memo: description || nom.trim(),
      occurrencesGenerated: 0,
    };

    enregistrerModeleRecurrent(modele);
    onClose();
  };

  return (
    <Modale
      open={true}
      onClose={onClose}
      title={dict.modalesTx.recurrent.titre}
      subtitle={dict.modalesTx.recurrent.sousTitre}
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={gererSoumission} className="space-y-3 text-xs">
        <div>
          <label className="block font-semibold mb-1">{dict.modalesTx.recurrent.nomModeleReq}</label>
          <input
            required
            value={nom}
            onChange={(e) => setNom(e.target.value)}
            placeholder={dict.modalesTx.recurrent.nomPlaceholder}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.recurrent.typeLabel}</label>
            <select
              value={categorieDoc}
              onChange={(e) => {
                const suivant = e.target.value as ModeleRecurrent['docCategory'];
                setCategorieDoc(suivant);
                if (suivant === 'ecriture') {
                  setCompteId('');
                  setCompteCreditId('');
                } else if (suivant === 'facture') {
                  setContactId(entreprise.customers[0]?.id || '');
                  setCompteId(entreprise.accounts.find((account) => account.nature === 'produits')?.id || '');
                  setCompteCreditId('');
                } else {
                  setContactId(entreprise.vendors[0]?.id || '');
                  setCompteId(entreprise.accounts.find((account) => account.nature === 'charges')?.id || '');
                  setCompteCreditId('');
                }
              }}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="facture">{dict.modalesTx.recurrent.types.facture}</option>
              <option value="depense">{dict.modalesTx.recurrent.types.depense}</option>
              <option value="facture_fournisseur">{dict.modalesTx.recurrent.types.facture_fournisseur}</option>
              <option value="ecriture">{dict.modalesTx.recurrent.types.ecriture}</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.recurrent.frequenceLabel}</label>
            <select
              value={frequence}
              onChange={(e) => setFrequence(e.target.value as ModeleRecurrent['frequency'])}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="hebdomadaire">{dict.modalesTx.recurrent.frequences.hebdomadaire}</option>
              <option value="mensuel">{dict.modalesTx.recurrent.frequences.mensuel}</option>
              <option value="trimestriel">{dict.modalesTx.recurrent.frequences.trimestriel}</option>
              <option value="annuel">{dict.modalesTx.recurrent.frequences.annuel}</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">{dict.modalesTx.recurrent.prochaineDate}</label>
            <input
              type="date"
              value={prochaineDate}
              onChange={(e) => setProchaineDate(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>

        {categorieDoc !== 'ecriture' && (
          <div>
            <label className="block font-semibold mb-1">
              {estVente ? dict.modalesTx.recurrent.clientLabel : dict.modalesTx.recurrent.fournisseurLabel}
            </label>
            <select
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="block font-semibold mb-1">{dict.modalesTx.recurrent.libelleLigne}</label>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block font-semibold mb-1">
              {t('modalesTx.recurrent.montantHt', { devise: baseCurrency })}
            </label>
            <input
              type="number"
              step={baseStep}
              min={baseStep}
              required
              value={montant}
              onChange={(e) => setMontant(e.target.value)}
              className="w-full px-2.5 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          {categorieDoc === 'ecriture' ? (
            <>
              <div>
                <label className="block font-semibold mb-1">{dict.modalesTx.recurrent.compteDebitLabel}</label>
                <select
                  required
                  value={compteId}
                  onChange={(e) => setCompteId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="" disabled>{dict.modalesTx.recurrent.selectionnerCompte}</option>
                  {entreprise.accounts.map((account) => (
                    <option key={account.id} value={account.id} disabled={account.id === compteCreditId}>
                      {account.code} {account.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{dict.modalesTx.recurrent.compteCreditLabel}</label>
                <select
                  required
                  value={compteCreditId}
                  onChange={(e) => setCompteCreditId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="" disabled>{dict.modalesTx.recurrent.selectionnerCompte}</option>
                  {entreprise.accounts.map((account) => (
                    <option key={account.id} value={account.id} disabled={account.id === compteId}>
                      {account.code} {account.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="block font-semibold mb-1">{dict.modalesTx.recurrent.compteLabel}</label>
                <select
                  required
                  value={compteId}
                  onChange={(e) => setCompteId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="" disabled>{dict.modalesTx.recurrent.selectionnerCompte}</option>
                  {entreprise.accounts
                    .filter((account) => account.nature === (estVente ? 'produits' : 'charges'))
                    .map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.code} {account.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{dict.modalesTx.recurrent.taxeLabel}</label>
                <select
                  value={tauxTaxeId}
                  onChange={(e) => setTauxTaxeId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">{dict.modalesTx.recurrent.sansTaxe}</option>
                  {entreprise.taxRates.filter((tx) => !tx.isWithholding).map((tx) => (
                    <option key={tx.id} value={tx.id}>{tx.name}</option>
                  ))}
                </select>
              </div>
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <BoutonSecondaire onClick={onClose}>{dict.modalesTx.recurrent.annuler}</BoutonSecondaire>
          <BoutonPrincipal type="submit">{dict.modalesTx.recurrent.creer}</BoutonPrincipal>
        </div>
      </form>
    </Modale>
  );
}
