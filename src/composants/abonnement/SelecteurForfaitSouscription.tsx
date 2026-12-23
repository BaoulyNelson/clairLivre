// ============================================================================
// SÉLECTEUR DE FORFAIT, MODALITÉ & FRÉQUENCE DE FACTURATION — CLAIRLIVRE
// Parcours structuré : Forfait -> Modalité -> Fréquence -> Récapitulatif.
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CalendarClock, Check, CreditCard, Lock, ShieldCheck, Sparkles } from 'lucide-react';
import { clientApi } from '../../services/clientApi';
import {
  calculerDevisSouscription,
  evaluerEssaiDejaUtiliseLocal,
  formaterMontantAbonnement,
  obtenirCataloguePlans,
} from '../../services/serviceAbonnement';
import { utiliserTraduction } from '../../traductions';
import type {
  AbonnementEntreprise,
  CodeLangue,
  DevisSouscription,
  EligibiliteEssai,
  FrequenceFacturation,
  HistoriqueAbonnement,
  ModaliteSouscription,
  PaiementAbonnement,
  PlanAbonnement,
} from '../../types/comptabilite';

export interface PropsSelecteurForfait {
  mode?: 'inscription' | 'gestion';
  requireExplicitSelection?: boolean;
  plans: PlanAbonnement[];
  currentSubscription?: AbonnementEntreprise;
  currentHistory?: HistoriqueAbonnement[];
  currentPayments?: PaiementAbonnement[];
  trialEligibility?: EligibiliteEssai;
  dejaActifPaye?: boolean;
  selectedPlanCode: string;
  selectedModality: ModaliteSouscription;
  selectedCycle: FrequenceFacturation;
  onChangePlan: (code: string) => void;
  onChangeModality: (modality: ModaliteSouscription) => void;
  onChangeCycle: (cycle: FrequenceFacturation) => void;
  onQuoteChange?: (quote: DevisSouscription | null) => void;
}

function formaterDateCourte(
  iso: string | null | undefined,
  langue: CodeLangue,
  sansEcheance: string
): string {
  if (!iso) return sansEcheance;
  try {
    const loc = langue === 'en' ? 'en-US' : langue === 'es' ? 'es-ES' : 'fr-FR';
    return new Intl.DateTimeFormat(loc, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function SelecteurForfaitSouscription({
  mode = 'inscription',
  requireExplicitSelection = false,
  plans,
  currentSubscription,
  currentHistory,
  currentPayments,
  trialEligibility,
  dejaActifPaye = false,
  selectedPlanCode,
  selectedModality,
  selectedCycle,
  onChangePlan,
  onChangeModality,
  onChangeCycle,
  onQuoteChange,
}: PropsSelecteurForfait) {
  const { dict, langue, t } = utiliserTraduction();
  const s = dict.abonnementSelecteur;

  const catalogue = useMemo(
    () => obtenirCataloguePlans(plans).filter((p) => p.isActive),
    [plans]
  );

  const planChoisi = useMemo(
    () =>
      catalogue.find((p) => p.code === selectedPlanCode) ||
      (requireExplicitSelection ? undefined : catalogue[0]),
    [catalogue, selectedPlanCode, requireExplicitSelection]
  );

  const [eligibiliteDevis, setEligibiliteDevis] = useState<EligibiliteEssai | null>(null);

  const eligibiliteEssai = useMemo(() => {
    if (mode !== 'gestion' && !trialEligibility && !eligibiliteDevis) {
      return {
        eligible: true,
        alreadyUsed: false,
        reason: 'eligible' as const,
        scope: null,
        usedAt: null,
        message: null,
      };
    }
    const prioritaire =
      (trialEligibility && !trialEligibility.eligible ? trialEligibility : null) ||
      (eligibiliteDevis && !eligibiliteDevis.eligible ? eligibiliteDevis : null) ||
      trialEligibility ||
      eligibiliteDevis ||
      null;
    return evaluerEssaiDejaUtiliseLocal({
      subscription: currentSubscription,
      history: currentHistory,
      payments: currentPayments,
      serverEligibility: prioritaire,
    });
  }, [mode, currentSubscription, currentHistory, currentPayments, trialEligibility, eligibiliteDevis]);

  const essaiBloque =
    !eligibiliteEssai.eligible && eligibiliteEssai.reason !== 'plan_ineligible';
  const essaiDejaUtilise = eligibiliteEssai.alreadyUsed;
  const messageBlocageEssai =
    eligibiliteEssai.scope === 'account'
      ? s.essaiVerrouilleCompte
      : eligibiliteEssai.reason === 'paid_subscription'
        ? s.essaiDossierDejaPaye
        : s.essaiDejaUtilise;

  useEffect(() => {
    if (
      planChoisi &&
      !planChoisi.isFree &&
      (selectedModality === 'gratuit' ||
        (selectedModality === 'essai' && (essaiBloque || !planChoisi.trialEligible)))
    ) {
      onChangeModality('achat');
    }
  }, [planChoisi, selectedModality, essaiBloque, onChangeModality]);

  const modaliteEffective: ModaliteSouscription = useMemo(() => {
    if (!planChoisi || planChoisi.isFree) return 'gratuit';
    if (selectedModality === 'essai' && planChoisi.trialEligible && !essaiBloque) {
      return 'essai';
    }
    return 'achat';
  }, [planChoisi, selectedModality, essaiBloque]);

  const cycleEffectif: FrequenceFacturation = useMemo(() => {
    if (!planChoisi || planChoisi.isFree) return 'aucun';
    if (selectedCycle === 'annuel' && planChoisi.allowsAnnual) return 'annuel';
    if (selectedCycle === 'mensuel' && planChoisi.allowsMonthly) return 'mensuel';
    return planChoisi.allowsMonthly ? 'mensuel' : planChoisi.allowsAnnual ? 'annuel' : 'aucun';
  }, [planChoisi, selectedCycle]);

  const devisLocal = useMemo(() => {
    if (!planChoisi) return null;
    const res = calculerDevisSouscription({
      plan: planChoisi,
      modality: modaliteEffective,
      billingCycle: cycleEffectif,
    });
    return res.ok ? res.devis : null;
  }, [planChoisi, modaliteEffective, cycleEffectif]);

  const [devisServeur, setDevisServeur] = useState<DevisSouscription | null>(null);
  const [devisChargement, setDevisChargement] = useState(false);

  const onQuoteChangeRef = useRef(onQuoteChange);
  onQuoteChangeRef.current = onQuoteChange;
  const devisLocalRef = useRef(devisLocal);
  devisLocalRef.current = devisLocal;

  useEffect(() => {
    if (!planChoisi) return;
    let actif = true;
    setDevisChargement(true);
    void clientApi
      .calculerDevisAbonnement({
        planCode: planChoisi.code,
        modality: modaliteEffective,
        billingCycle: cycleEffectif,
      })
      .then((res) => {
        if (!actif) return;
        if (res.trialEligibility) {
          setEligibiliteDevis(res.trialEligibility);
        }
        if (res.ok && res.quote) {
          setDevisServeur(res.quote);
          onQuoteChangeRef.current?.(res.quote);
        } else {
          setDevisServeur(null);
          onQuoteChangeRef.current?.(devisLocalRef.current);
        }
      })
      .catch(() => {
        if (!actif) return;
        setDevisServeur(null);
        onQuoteChangeRef.current?.(devisLocalRef.current);
      })
      .finally(() => {
        if (actif) setDevisChargement(false);
      });
    return () => {
      actif = false;
    };
  }, [planChoisi?.code, modaliteEffective, cycleEffectif]);

  const devisAffiche = devisServeur || devisLocal;

  const formaterDureeEssai = (jours: number) =>
    `${jours} ${jours === 1 ? s.jourSingulier : s.joursPluriel}`;

  const traduirePlan = (plan: PlanAbonnement) => {
    if (plan.code === 'gratuit_limite') {
      const duree = formaterDureeEssai(Math.max(1, plan.trialDurationDays));
      const taglineParDefaut =
        plan.tagline === 'Démarrage simplifié sans facturation' ||
        plan.tagline === "Fonctionnalités réduites pendant l'essai gratuit" ||
        /^Essai gratuit \d+ jours aux fonctionnalités réduites$/.test(plan.tagline);
      const descriptionParDefaut =
        plan.description === 'Démarrage comptable essentiel en partie double pour un utilisateur unique.' ||
        plan.description ===
          'Accès limité aux fonctions comptables essentielles (un seul utilisateur, une seule fois).' ||
        /^Accès limité aux fonctions comptables essentielles pendant \d+ jours \(un seul utilisateur, une seule fois\)\.$/.test(
          plan.description
        );
      return {
        name:
          plan.name === 'Gratuit limité'
            ? s.plansDefaults.gratuitName
            : plan.name,
        tagline: taglineParDefaut
            ? t('abonnementSelecteur.plansDefaults.gratuitTagline', undefined, { duree })
            : plan.tagline,
        description: descriptionParDefaut
            ? t('abonnementSelecteur.plansDefaults.gratuitDescription', undefined, { duree })
            : plan.description,
        features:
          plan.features[0]?.startsWith('Comptabilité en partie double')
            ? [
                s.plansDefaults.gratuitF1,
                s.plansDefaults.gratuitF2,
                s.plansDefaults.gratuitF3,
                s.plansDefaults.gratuitF4,
              ]
            : plan.features,
      };
    }
    if (plan.code === 'pro') {
      return {
        name: plan.name === 'Formule Pro PME' ? s.plansDefaults.proName : plan.name,
        tagline:
          plan.tagline === 'Multi-devises, paie, projets, stocks & collaboration équipe'
            ? s.plansDefaults.proTagline
            : plan.tagline,
        description:
          plan.description.startsWith('Gestion comptable complète')
            ? s.plansDefaults.proDescription
            : plan.description,
        features:
          plan.features[0] === 'Tout le forfait Gratuit limité'
            ? [
                s.plansDefaults.proF1,
                s.plansDefaults.proF2,
                s.plansDefaults.proF3,
                s.plansDefaults.proF4,
              ]
            : plan.features,
      };
    }
    return {
      name: plan.name,
      tagline: plan.tagline,
      description: plan.description,
      features: plan.features,
    };
  };

  const selectionnerForfait = (plan: PlanAbonnement) => {
    if (plan.isFree) {
      const estActuel = mode === 'gestion' && currentSubscription?.planCode === plan.code;
      if (essaiBloque && !estActuel) {
        return;
      }
      onChangePlan(plan.code);
      onChangeModality('gratuit');
      onChangeCycle('aucun');
      return;
    }
    onChangePlan(plan.code);
    const peutEssai = plan.trialEligible && !essaiBloque;
    onChangeModality(peutEssai ? selectedModality === 'essai' ? 'essai' : 'achat' : 'achat');
    if (selectedCycle === 'aucun') {
      onChangeCycle(plan.allowsMonthly ? 'mensuel' : 'annuel');
    }
  };

  if (catalogue.length === 0) {
    return null;
  }

  const planChoisiTraduit = planChoisi ? traduirePlan(planChoisi) : null;
  const essaiJours = planChoisi ? Math.max(1, planChoisi.trialDurationDays) : 1;
  const dureeEssaiChoisi = formaterDureeEssai(essaiJours);

  return (
    <div className="space-y-4">
      {/* ÉTAPE 1 : CHOIX DU FORFAIT */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
          <span>{mode === 'inscription' ? s.etapeInscription : s.etapeGestion}</span>
          <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
            {s.donneesConservees}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {catalogue.map((plan) => {
            const choisi = plan.code === planChoisi?.code;
            const estActuel = mode === 'gestion' && currentSubscription?.planCode === plan.code;
            const gratuitVerrouille = plan.isFree && essaiBloque && !estActuel;
            const aTarifConfigure = plan.monthlyPriceCents > 0 || plan.annualPriceCents > 0;
            const planTr = traduirePlan(plan);
            const dureeEssaiGratuit = Math.max(1, plan.trialDurationDays);
            const dureeEssaiGratuitTexte = formaterDureeEssai(dureeEssaiGratuit);

            return (
              <button
                key={plan.code}
                type="button"
                disabled={gratuitVerrouille}
                aria-disabled={gratuitVerrouille}
                onClick={() => selectionnerForfait(plan)}
                className={`p-4 rounded-lg border text-left transition-colors flex flex-col justify-between ${
                  gratuitVerrouille
                    ? 'border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/50 opacity-75 cursor-not-allowed'
                    : choisi
                      ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/35 ring-1 ring-emerald-600/30 cursor-pointer'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:border-slate-300 dark:hover:border-slate-600 cursor-pointer'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        {gratuitVerrouille && <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />}
                        <span>{planTr.name}</span>
                      </div>
                      {planTr.tagline && (
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{planTr.tagline}</div>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded border whitespace-nowrap shrink-0 ${
                        gratuitVerrouille
                          ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                          : estActuel
                            ? 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800'
                            : choisi
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                      }`}
                    >
                      {gratuitVerrouille
                        ? s.essaiVerrouilleBadge
                        : estActuel
                          ? s.forfaitActuel
                          : choisi
                            ? s.selectionne
                            : s.choisir}
                    </span>
                  </div>

                  <p className="mt-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{planTr.description}</p>

                  <div className="mt-3 pt-2.5 border-t border-slate-200/80 dark:border-slate-800 text-xs">
                    {plan.isFree ? (
                      <div className="space-y-1">
                        <div className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                          0 {plan.currency}{' '}
                          <span className="font-sans font-normal text-slate-500">
                            {t('abonnementSelecteur.sansFacturation', undefined, {
                              duree: dureeEssaiGratuitTexte,
                            })}
                          </span>
                        </div>
                        {gratuitVerrouille && (
                          <div className="text-[11px] text-rose-700 dark:text-rose-300 leading-snug">
                            {messageBlocageEssai}
                            {essaiDejaUtilise && eligibiliteEssai.usedAt && (
                              <span className="block font-mono tabular-nums text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                                {t('abonnementSelecteur.essaiVerrouilleDate', undefined, {
                                  date: formaterDateCourte(eligibiliteEssai.usedAt, langue, '—'),
                                })}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ) : aTarifConfigure ? (
                      <div className="space-y-0.5 font-mono tabular-nums">
                        {plan.monthlyPriceCents > 0 && (
                          <div className="font-bold text-slate-900 dark:text-slate-100">
                            {formaterMontantAbonnement(plan.monthlyPriceCents, plan.currency)}
                            <span className="font-sans font-normal text-slate-500"> {s.parMois}</span>
                          </div>
                        )}
                        {plan.annualPriceCents > 0 && (
                          <div className="text-[11px] text-slate-600 dark:text-slate-300">
                            {t('abonnementSelecteur.ouParAn', undefined, {
                              montant: formaterMontantAbonnement(plan.annualPriceCents, plan.currency),
                            })}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        {s.tarifAConfigurer}
                      </div>
                    )}

                    {plan.trialEligible && !plan.isFree && !essaiBloque && (
                      <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        <Sparkles className="w-3 h-3 shrink-0" />
                        <span>
                          {t('abonnementSelecteur.essaiDisponible', undefined, {
                            duree: dureeEssaiGratuitTexte,
                          })}
                        </span>
                      </div>
                    )}
                  </div>

                  <ul className="mt-3 space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                    {planTr.features.slice(0, 4).map((feat) => (
                      <li key={feat} className="flex items-start gap-1.5">
                        <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-500 dark:text-slate-400">
                  {plan.limits.maxUsers !== null
                    ? t(
                        plan.limits.maxUsers > 1
                          ? 'abonnementSelecteur.limitePluriel'
                          : 'abonnementSelecteur.limiteSingulier',
                        undefined,
                        { n: plan.limits.maxUsers }
                      )
                    : s.utilisateursIllimites}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* ÉTAPE 2 : MODALITÉ (ESSAI 30 JOURS OU SOUSCRIPTION IMMÉDIATE) */}
      {planChoisi && !planChoisi.isFree && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            {mode === 'inscription' ? s.modaliteInscription : s.modaliteGestion}
          </div>

          <div className={`grid grid-cols-1 ${planChoisi.trialEligible ? 'sm:grid-cols-2' : ''} gap-2.5`}>
            {planChoisi.trialEligible && (
              <button
                type="button"
                disabled={essaiBloque}
                aria-disabled={essaiBloque}
                onClick={() => {
                  if (!essaiBloque) onChangeModality('essai');
                }}
                className={`p-3 rounded-lg border text-left transition-colors ${
                  essaiBloque
                    ? 'border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900/50 opacity-75 cursor-not-allowed'
                    : modaliteEffective === 'essai'
                      ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/35 cursor-pointer'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                    {essaiDejaUtilise && <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />}
                    {t('abonnementSelecteur.essaiTitre', undefined, {
                      duree: dureeEssaiChoisi,
                    })}
                  </span>
                  {essaiBloque ? (
                    <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-400">
                      {s.essaiVerrouilleBadge}
                    </span>
                  ) : (
                    <span className="text-[11px] font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                      0 {planChoisi.currency}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                  {essaiBloque
                    ? messageBlocageEssai
                    : t('abonnementSelecteur.essaiDesc', undefined, {
                        duree: dureeEssaiChoisi,
                      })}
                </p>
                {essaiDejaUtilise && eligibiliteEssai.usedAt && (
                  <p className="mt-1 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {t('abonnementSelecteur.essaiVerrouilleDate', undefined, {
                      date: formaterDateCourte(eligibiliteEssai.usedAt, langue, '—'),
                    })}
                  </p>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => onChangeModality('achat')}
              className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                modaliteEffective === 'achat'
                  ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/35'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <CreditCard className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  {s.souscrireImmediat}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                {s.souscrireDesc}
              </p>
            </button>
          </div>
          {essaiDejaUtilise && (
            <p className="text-[11px] text-slate-600 dark:text-slate-400 flex items-start gap-1.5">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
              <span>{s.essaiVerrouilleRappel}</span>
            </p>
          )}
        </div>
      )}

      {/* ÉTAPE 3 : FRÉQUENCE DE FACTURATION (MENSUELLE / ANNUELLE) */}
      {planChoisi && !planChoisi.isFree && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            {mode === 'inscription' ? s.frequenceInscription : s.frequenceGestion}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {planChoisi.allowsMonthly && (
              <button
                type="button"
                onClick={() => onChangeCycle('mensuel')}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  cycleEffectif === 'mensuel'
                    ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/35'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100">{s.factMensuelle}</span>
                  <span className="text-xs font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {planChoisi.monthlyPriceCents > 0
                      ? `${formaterMontantAbonnement(planChoisi.monthlyPriceCents, planChoisi.currency)} ${s.parMois}`
                      : s.tarifNonDefini}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {s.factMensuelleDesc}
                </div>
              </button>
            )}

            {planChoisi.allowsAnnual && (
              <button
                type="button"
                onClick={() => onChangeCycle('annuel')}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  cycleEffectif === 'annuel'
                    ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/35'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100">{s.factAnnuelle}</span>
                  <span className="text-xs font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {planChoisi.annualPriceCents > 0
                      ? `${formaterMontantAbonnement(planChoisi.annualPriceCents, planChoisi.currency)}`
                      : s.tarifNonDefini}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {devisAffiche && devisAffiche.annualSavingsCents > 0
                    ? t('abonnementSelecteur.economieAnnuelle', undefined, {
                        montant: formaterMontantAbonnement(devisAffiche.annualSavingsCents, devisAffiche.currency),
                        pct:
                          devisAffiche.annualSavingsPercent !== null
                            ? ` (-${devisAffiche.annualSavingsPercent} %)`
                            : '',
                      })
                    : s.factAnnuelleDesc}
                </div>
              </button>
            )}
          </div>
        </div>
      )}

      {/* ÉTAPE 4 : RÉCAPITULATIF AVANT CONFIRMATION */}
      {planChoisi && planChoisiTraduit && devisAffiche && !dejaActifPaye && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
              <CalendarClock className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{s.recapTitre}</span>
            </div>
            {devisChargement && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">{s.calculServeur}</span>
            )}
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">{s.forfaitLabel}</dt>
              <dd className="font-semibold text-slate-900 dark:text-slate-100">{planChoisiTraduit.name}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">{s.modaliteLabel}</dt>
              <dd className="font-semibold text-slate-900 dark:text-slate-100">
                {devisAffiche.modality === 'gratuit'
                  ? t('abonnementSelecteur.gratuitSansFact', undefined, {
                      duree: formaterDureeEssai(devisAffiche.trialDays),
                    })
                  : devisAffiche.modality === 'essai'
                    ? t('abonnementSelecteur.essaiTitre', undefined, {
                        duree: formaterDureeEssai(devisAffiche.trialDays),
                      })
                    : s.souscrireImmediat}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">{s.frequenceLabel}</dt>
              <dd className="font-semibold text-slate-900 dark:text-slate-100">
                {devisAffiche.billingCycle === 'annuel'
                  ? s.annuelle
                  : devisAffiche.billingCycle === 'mensuel'
                    ? s.mensuelle
                    : s.aucune}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">
                {devisAffiche.modality === 'essai' || devisAffiche.modality === 'gratuit'
                  ? s.finEssai
                  : s.prochaineEcheance}
              </dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formaterDateCourte(devisAffiche.endOrRenewalDate, langue, s.sansEcheance)}
              </dd>
            </div>
          </dl>

          <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              {s.totalAujourdhui}
            </span>
            <span className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {devisAffiche.modality === 'achat' && !devisAffiche.pricingConfigured
                ? s.tarifNonConfig
                : formaterMontantAbonnement(devisAffiche.immediateAmountCents, devisAffiche.currency)}
            </span>
          </div>

          {devisAffiche.modality === 'essai' && devisAffiche.unitPriceCents > 0 && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('abonnementSelecteur.noteFinEssai', undefined, {
                duree: formaterDureeEssai(devisAffiche.trialDays),
                montant: formaterMontantAbonnement(devisAffiche.unitPriceCents, devisAffiche.currency),
                cycle:
                  devisAffiche.billingCycle === 'annuel'
                    ? s.annuelle.toLowerCase()
                    : s.mensuelle.toLowerCase(),
              })}
            </p>
          )}

          {devisAffiche.modality === 'achat' && !devisAffiche.pricingConfigured && (
            <div className="p-2.5 rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                {t('abonnementSelecteur.alerteTarifNonConfig', undefined, {
                  duree: formaterDureeEssai(essaiJours),
                })}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
