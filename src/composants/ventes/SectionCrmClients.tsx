// ============================================================================
// CENTRE CLIENTS CRM — OPPORTUNITÉS & OFFRES, CONTRATS & AVIS CLIENTS
// ============================================================================

import React, { useState } from 'react';
import { ArrowRight, FileCheck, Plus, Star } from 'lucide-react';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { identifiantSuivantMoteur } from '../../moteur/moteurComptable';
import { utiliserTraduction } from '../../traductions';
import type { ContratClient, OpportuniteCrm } from '../../types/comptabilite';
import { dateDuJourDansFuseau, formaterDateFr, formaterMontant, versCentimes } from '../../utilitaires/monnaie';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  Modale,
} from '../interface/ComposantsCommuns';

function decalerJoursIso(dateIso: string, jours: number): string {
  const [a, m, j] = dateIso.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(a, (m || 1) - 1, (j || 1) + jours));
  return dt.toISOString().slice(0, 10);
}

const ETAPES_IDS: OpportuniteCrm['stage'][] = [
  'prospect',
  'qualification',
  'offre_envoyee',
  'negociation',
  'gagnee',
  'perdue',
];

export function SectionCrmClients() {
  const {
    obtenirEntrepriseActive,
    enregistrerOpportuniteCrm,
    convertirOpportuniteEnDevis,
    enregistrerContratClient,
    ajouterAvisClient,
    basculerPublicationAvisClient,
    definirSousOnglet,
  } = utiliserMagasinApplication();
  const { dict } = utiliserTraduction();
  const cm = dict.crm;

  const company = obtenirEntrepriseActive();
  const baseCurrency = company.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(company.settings.timezone);
  const opportunities = company.crmOpportunities || [];
  const contracts = company.crmContracts || [];
  const reviews = company.customerReviews || [];

  const [showOppModal, setShowOppModal] = useState(false);
  const [oppTitle, setOppTitle] = useState('');
  const [oppCustomerId, setOppCustomerId] = useState(company.customers[0]?.id || '');
  const [oppAmount, setOppAmount] = useState('150000');
  const [oppProb, setOppProb] = useState('60');
  const [oppCloseDate, setOppCloseDate] = useState(() => decalerJoursIso(todayIso, 30));

  const [showContractModal, setShowContractModal] = useState(false);
  const [ctrTitle, setCtrTitle] = useState('');
  const [ctrCustomerId, setCtrCustomerId] = useState(company.customers[0]?.id || '');
  const [ctrAmount, setCtrAmount] = useState('45000');
  const [ctrFreq, setCtrFreq] = useState<ContratClient['billingFrequency']>('mensuel');
  const [ctrEndDate, setCtrEndDate] = useState(() => decalerJoursIso(todayIso, 365));

  const [revCustomerId, setRevCustomerId] = useState(company.customers[0]?.id || '');
  const [revRating, setRevRating] = useState<1 | 2 | 3 | 4 | 5>(5);
  const [revComment, setRevComment] = useState('');

  const getCustomerName = (id: string) => company.customers.find((c) => c.id === id)?.name || dict.ventes.clientFallback;
  const labelFrequence = (f: ContratClient['billingFrequency']) =>
    f === 'mensuel' ? cm.freqMensuel : f === 'trimestriel' ? cm.freqTrimestriel : cm.freqAnnuel;

  const handleCreateOpp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!oppTitle.trim() || !oppCustomerId) return;
    const cust = company.customers.find((c) => c.id === oppCustomerId);
    const devise = cust?.currency || baseCurrency;
    const res = await enregistrerOpportuniteCrm({
      id: identifiantSuivantMoteur('opp'),
      code: `OPP-${new Date().getFullYear()}-${String(opportunities.length + 1).padStart(3, '0')}`,
      title: oppTitle.trim(),
      customerId: oppCustomerId,
      prospectName: cust?.name || cm.etapes.prospect,
      prospectEmail: cust?.email,
      prospectPhone: cust?.phone,
      stage: 'qualification',
      estimatedAmountCents: versCentimes(parseFloat(oppAmount) || 0, devise),
      currency: devise,
      probabilityPercent: Math.min(100, Math.max(0, parseInt(oppProb, 10) || 50)),
      expectedCloseDate: oppCloseDate,
      createdAt: new Date().toISOString(),
    });
    if (res.ok) {
      setOppTitle('');
      setShowOppModal(false);
    }
  };

  const handleCreateContract = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ctrTitle.trim() || !ctrCustomerId) return;
    const cust = company.customers.find((c) => c.id === ctrCustomerId);
    const devise = cust?.currency || baseCurrency;
    const res = await enregistrerContratClient({
      id: identifiantSuivantMoteur('ctr'),
      number: `CTR-${new Date().getFullYear()}-${String(contracts.length + 1).padStart(3, '0')}`,
      customerId: ctrCustomerId,
      title: ctrTitle.trim(),
      startDate: todayIso,
      endDate: ctrEndDate,
      billingFrequency: ctrFreq,
      valueCents: versCentimes(parseFloat(ctrAmount) || 0, devise),
      currency: devise,
      status: 'actif',
      autoRenew: true,
      createdAt: new Date().toISOString(),
    });
    if (res.ok) {
      setCtrTitle('');
      setShowContractModal(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. PIPELINE D'OPPORTUNITÉS & OFFRES */}
      <Carte
        title={cm.oppTitre}
        subtitle={cm.oppSousTitre}
        action={
          <BoutonPrincipal onClick={() => setShowOppModal(true)}>
            <Plus className="w-3.5 h-3.5" /> {cm.nouvelleOpp}
          </BoutonPrincipal>
        }
      >
        {opportunities.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            {cm.aucuneOpp}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 text-left">{cm.colOpp}</th>
                  <th className="py-2 text-left">{cm.colClientProspect}</th>
                  <th className="py-2 text-right">{cm.colMontantEstime}</th>
                  <th className="py-2 text-right">{cm.colProb}</th>
                  <th className="py-2 text-left">{cm.colEtape}</th>
                  <th className="py-2 text-right">{cm.colActions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {opportunities.map((opp) => (
                  <tr key={opp.id}>
                    <td className="py-2.5 font-semibold">{opp.title}</td>
                    <td className="py-2.5">{opp.customerId ? getCustomerName(opp.customerId) : opp.prospectName}</td>
                    <td className="py-2.5 text-right font-mono font-semibold">
                      {formaterMontant(opp.estimatedAmountCents, opp.currency)}
                    </td>
                    <td className="py-2.5 text-right font-mono">{opp.probabilityPercent} %</td>
                    <td className="py-2.5">
                      <select
                        value={opp.stage}
                        onChange={(e) =>
                          void enregistrerOpportuniteCrm({
                            ...opp,
                            stage: e.target.value as OpportuniteCrm['stage'],
                          })
                        }
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        {ETAPES_IDS.map((stId) => (
                          <option key={stId} value={stId}>
                            {cm.etapes[stId]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2.5 text-right">
                      {opp.convertedDocId ? (
                        <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          {cm.devisLie}
                        </span>
                      ) : (
                        <BoutonSecondaire
                          onClick={async () => {
                            const devis = await convertirOpportuniteEnDevis(opp.id);
                            if (devis) definirSousOnglet('devis');
                          }}
                        >
                          <ArrowRight className="w-3 h-3" /> {cm.creerDevis}
                        </BoutonSecondaire>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Carte>

      {/* 2. CONTRATS CLIENTS & 3. AVIS CLIENTS */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Carte
          title={cm.ctrTitre}
          subtitle={cm.ctrSousTitre}
          action={
            <BoutonSecondaire onClick={() => setShowContractModal(true)}>
              <Plus className="w-3.5 h-3.5" /> {cm.nouveauCtr}
            </BoutonSecondaire>
          }
        >
          {contracts.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">{cm.aucunCtr}</div>
          ) : (
            <div className="space-y-2.5 text-xs">
              {contracts.map((ctr) => (
                <div
                  key={ctr.id}
                  className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold">{ctr.number}</span>
                      <BadgeStatut status={ctr.status} />
                    </div>
                    <div className="font-medium mt-0.5 truncate">{ctr.title}</div>
                    <div className="text-[11px] text-slate-400">
                      {getCustomerName(ctr.customerId)} · {cm.echPrefix} {formaterDateFr(ctr.endDate)} ·{' '}
                      {labelFrequence(ctr.billingFrequency)}
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <div className="font-mono font-bold">
                      {formaterMontant(ctr.valueCents, ctr.currency)}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void enregistrerContratClient({
                          ...ctr,
                          status:
                            ctr.status === 'actif'
                              ? 'a_renouveler'
                              : ctr.status === 'a_renouveler'
                                ? 'actif'
                                : 'actif',
                        })
                      }
                      className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      <FileCheck className="w-3 h-3" />{' '}
                      {ctr.status === 'a_renouveler' ? cm.renouveler : cm.marquerRenouveler}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Carte>

        <Carte title={cm.avisTitre} subtitle={cm.avisSousTitre}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!revComment.trim() || !revCustomerId) return;
              const res = await ajouterAvisClient({
                customerId: revCustomerId,
                customerName: getCustomerName(revCustomerId),
                rating: revRating,
                comment: revComment.trim(),
                source: 'manuel',
                date: todayIso,
                isPublished: true,
              });
              if (res.ok) setRevComment('');
            }}
            className="flex flex-wrap items-center gap-2 mb-4 pb-3 border-b border-slate-200 dark:border-slate-800 text-xs"
          >
            <select
              value={revCustomerId}
              onChange={(e) => setRevCustomerId(e.target.value)}
              className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {company.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={revRating}
              onChange={(e) => setRevRating(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)}
              className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n} / 5 ★
                </option>
              ))}
            </select>
            <input
              type="text"
              value={revComment}
              onChange={(e) => setRevComment(e.target.value)}
              placeholder={cm.commentairePlaceholder}
              className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <BoutonPrincipal type="submit">{cm.ajouter}</BoutonPrincipal>
          </form>

          {reviews.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">{cm.aucunAvis}</div>
          ) : (
            <div className="space-y-2.5 text-xs">
              {reviews.map((rev) => (
                <div
                  key={rev.id}
                  className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{getCustomerName(rev.customerId)}</span>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-0.5 text-amber-500 font-semibold">
                        <Star className="w-3.5 h-3.5 fill-amber-400" /> {rev.rating}/5
                      </span>
                      <button
                        type="button"
                        onClick={() => void basculerPublicationAvisClient(rev.id)}
                        className="text-[11px] text-slate-500 hover:underline cursor-pointer"
                      >
                        {rev.isPublished ? cm.publie : cm.masque}
                      </button>
                    </div>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">{rev.comment}</p>
                  <div className="text-[11px] text-slate-400">{formaterDateFr(rev.date)}</div>
                </div>
              ))}
            </div>
          )}
        </Carte>
      </div>

      {showOppModal && (
        <Modale open={true} onClose={() => setShowOppModal(false)} title={cm.modaleOppTitre} maxWidthClass="max-w-md">
          <form onSubmit={handleCreateOpp} className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold mb-1">{cm.titreOffreLabel}</label>
              <input
                type="text"
                required
                value={oppTitle}
                onChange={(e) => setOppTitle(e.target.value)}
                placeholder={cm.titreOffrePlaceholder}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">{cm.clientProspectLabel}</label>
              <select
                value={oppCustomerId}
                onChange={(e) => setOppCustomerId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {company.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block font-semibold mb-1">{cm.montantEstimeLabel}</label>
                <input
                  type="number"
                  value={oppAmount}
                  onChange={(e) => setOppAmount(e.target.value)}
                  className="w-full px-2 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{cm.probabiliteLabel}</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={oppProb}
                  onChange={(e) => setOppProb(e.target.value)}
                  className="w-full px-2 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{cm.clotureLabel}</label>
                <input
                  type="date"
                  value={oppCloseDate}
                  onChange={(e) => setOppCloseDate(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setShowOppModal(false)}>{cm.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit">{cm.enregistrer}</BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}

      {showContractModal && (
        <Modale open={true} onClose={() => setShowContractModal(false)} title={cm.modaleCtrTitre} maxWidthClass="max-w-md">
          <form onSubmit={handleCreateContract} className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold mb-1">{cm.objetCtrLabel}</label>
              <input
                type="text"
                required
                value={ctrTitle}
                onChange={(e) => setCtrTitle(e.target.value)}
                placeholder={cm.objetCtrPlaceholder}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">{cm.clientLabel}</label>
              <select
                value={ctrCustomerId}
                onChange={(e) => setCtrCustomerId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {company.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block font-semibold mb-1">{cm.montantLabel}</label>
                <input
                  type="number"
                  value={ctrAmount}
                  onChange={(e) => setCtrAmount(e.target.value)}
                  className="w-full px-2 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{cm.frequenceLabel}</label>
                <select
                  value={ctrFreq}
                  onChange={(e) => setCtrFreq(e.target.value as ContratClient['billingFrequency'])}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="mensuel">{cm.freqMensuel}</option>
                  <option value="trimestriel">{cm.freqTrimestriel}</option>
                  <option value="annuel">{cm.freqAnnuel}</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{cm.echeanceLabel}</label>
                <input
                  type="date"
                  value={ctrEndDate}
                  onChange={(e) => setCtrEndDate(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire onClick={() => setShowContractModal(false)}>{cm.annuler}</BoutonSecondaire>
              <BoutonPrincipal type="submit">{cm.creerContrat}</BoutonPrincipal>
            </div>
          </form>
        </Modale>
      )}
    </div>
  );
}
