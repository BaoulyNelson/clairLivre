// ============================================================================
// PORTAIL PUBLIC DE FACTURE CLIENT (PAIEMENT EN LIGNE STRIPE & PAYPAL)
// Partageable sans authentification via ?facture=<shareToken> ou #/facture/<shareToken>
// ============================================================================

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  FileText,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { obtenirDecimalesDevise } from '../../configuration/devises';
import { obtenirPackPays } from '../../configuration/packsPays';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { identifiantSuivantMoteur } from '../../moteur/moteurComptable';
import { clientApi } from '../../services/clientApi';
import { MOYENS_PAIEMENT_EN_LIGNE } from '../../services/moyensPaiement';
import { utiliserTraduction } from '../../traductions';
import type { FacturePortailPublic } from '../../types/comptabilite';
import { dateDuJourDansFuseau, formaterDateFr, formaterMontant } from '../../utilitaires/monnaie';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
} from '../interface/ComposantsCommuns';
import { CheckoutPasserelleEnLigne } from '../paiement/CheckoutPasserelleEnLigne';
import {
  BadgesReseauxPaiement,
  SelecteurPasserellesEnLigne,
} from '../paiement/ElementsPaiement';

export function extraireJetonFactureDepuisUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const search = new URLSearchParams(window.location.search);
    const depuisQuery = (search.get('facture') || '').trim();
    if (depuisQuery) return depuisQuery;
  } catch {
    // ignore URL parse error
  }
  const hash = (window.location.hash || '').replace(/^#\/?/, '');
  const [chemin] = hash.split('?');
  const segs = (chemin || '').split('/').filter(Boolean);
  if (segs[0]?.toLowerCase() === 'facture' && segs[1]) {
    return segs[1].trim();
  }
  return null;
}

export function ContenuPortailFacture({
  shareToken,
  fallbackPortal,
  allowLocalSimulationFallback = false,
  onSettled,
  onCloseModal,
}: {
  shareToken: string;
  fallbackPortal?: FacturePortailPublic;
  allowLocalSimulationFallback?: boolean;
  onSettled?: () => Promise<void> | void;
  onCloseModal?: () => void;
}) {
  const { dict, t } = utiliserTraduction();
  const {
    obtenirEntrepriseActive,
    enregistrerEncaissementClient,
    afficherNotification,
  } = utiliserMagasinApplication();

  const [portal, setPortal] = useState<FacturePortailPublic | null>(fallbackPortal || null);
  const [chargement, setChargement] = useState(true);
  const [erreurChargement, setErreurChargement] = useState<string | null>(null);
  const [modeSelectionne, setModeSelectionne] = useState<'carte_en_ligne' | 'paypal'>('carte_en_ligne');
  const [paiementPartielActif, setPaiementPartielActif] = useState(false);
  const [montantSaisi, setMontantSaisi] = useState('');
  const [copieLien, setCopieLien] = useState(false);

  // Fallback simulation locale uniquement dans la modale authentifiée quand Stripe/PayPal ne sont pas encore activés
  const [simMethod, setSimMethod] = useState<'mobile_money' | 'carte' | 'virement'>('mobile_money');
  const [simEnCours, setSimEnCours] = useState(false);

  const chargerPortail = useCallback(async () => {
    setChargement(true);
    setErreurChargement(null);
    const res = await clientApi.chargerPortailFacturePublique(shareToken);
    setChargement(false);
    if (res.ok && res.portal) {
      setPortal(res.portal);
      const stripeOn = Boolean(res.portal.onlineGateways?.stripe?.enabled);
      const paypalOn = Boolean(res.portal.onlineGateways?.paypal?.enabled);
      if (!stripeOn && paypalOn) {
        setModeSelectionne('paypal');
      } else if (stripeOn) {
        setModeSelectionne('carte_en_ligne');
      }
      return;
    }
    if (fallbackPortal) {
      setPortal(fallbackPortal);
    } else {
      setErreurChargement(res.error || 'Facture introuvable ou lien expiré.');
    }
  }, [shareToken, fallbackPortal]);

  useEffect(() => {
    void chargerPortail();
  }, [chargerPortail]);

  const doc = portal?.document;
  const openBalanceCents = doc?.openBalanceCents ?? 0;
  const decimals = obtenirDecimalesDevise(doc?.currency || 'USD');
  const facteur = 10 ** decimals;

  useEffect(() => {
    if (openBalanceCents > 0) {
      setMontantSaisi((openBalanceCents / facteur).toFixed(decimals));
    }
  }, [openBalanceCents, decimals, facteur]);

  const montantAPayerCents = useMemo(() => {
    if (!paiementPartielActif) return openBalanceCents;
    const brut = Number(montantSaisi.replace(',', '.'));
    if (!Number.isFinite(brut) || brut <= 0) return 0;
    return Math.min(openBalanceCents, Math.round(brut * facteur));
  }, [paiementPartielActif, montantSaisi, openBalanceCents, facteur]);

  const urlPartagePublic =
    typeof window !== 'undefined' && doc?.shareToken
      ? `${window.location.origin}/?facture=${encodeURIComponent(doc.shareToken)}`
      : '';

  const copierLienPublic = async () => {
    if (!urlPartagePublic) return;
    try {
      await navigator.clipboard.writeText(urlPartagePublic);
      setCopieLien(true);
      window.setTimeout(() => setCopieLien(false), 1800);
    } catch {
      afficherNotification({ title: 'Copie manuelle requise', variant: 'info' });
    }
  };

  if (chargement && !portal) {
    return (
      <div className="py-12 flex items-center justify-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
        <RefreshCw className="w-4 h-4 animate-spin text-emerald-600" />
        Chargement de la facture sécurisée...
      </div>
    );
  }

  if (erreurChargement && !portal) {
    return (
      <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 p-5 flex items-start gap-3 text-sm text-rose-800 dark:text-rose-200">
        <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
        <div>
          <div className="font-semibold">Facture indisponible</div>
          <p className="text-xs mt-1">{erreurChargement}</p>
        </div>
      </div>
    );
  }

  if (!portal || !doc) return null;

  const stripeDisponible = Boolean(
    portal.onlineGateways?.stripe?.enabled && portal.onlineGateways?.stripe?.publishableKey
  );
  const paypalDisponible = Boolean(
    portal.onlineGateways?.paypal?.enabled && portal.onlineGateways?.paypal?.clientId
  );
  const enLigneDisponible = stripeDisponible || paypalDisponible;
  const moyenCarte = MOYENS_PAIEMENT_EN_LIGNE[0];
  const moyenPayPal = MOYENS_PAIEMENT_EN_LIGNE[1];
  const moyenActif = modeSelectionne === 'paypal' ? moyenPayPal : moyenCarte;

  const gererSimulationLocaleDev = async () => {
    if (!allowLocalSimulationFallback || openBalanceCents <= 0) return;
    const entreprise = obtenirEntrepriseActive();
    const pack = obtenirPackPays(
      entreprise.settings.countryPackCode || entreprise.settings.countryCode
    );
    const compteBancaire =
      entreprise.bankAccounts.find((b) => b.currency === doc.currency) ||
      entreprise.bankAccounts[0];
    if (!compteBancaire) {
      afficherNotification({
        title: dict.modalesTx.encaissement.aucunCompteTresorerieConfigure,
        variant: 'erreur',
      });
      return;
    }
    setSimEnCours(true);
    try {
      const resultat = await enregistrerEncaissementClient({
        id: identifiantSuivantMoteur('cpay'),
        number: `WEB-${Date.now().toString().slice(-5)}`,
        customerId:
          entreprise.salesDocuments.find((d) => d.shareToken === shareToken)?.customerId || '',
        date: dateDuJourDansFuseau(entreprise.settings.timezone),
        bankAccountId: compteBancaire.id,
        method: simMethod,
        currency: doc.currency,
        exchangeRate: 1,
        amountCents: openBalanceCents,
        allocations: [
          { documentId: doc.id, documentNumber: doc.number, amountCents: openBalanceCents },
        ],
        reference: `LIEN-${simMethod.toUpperCase()}`,
        notes: `${dict.superpositions.portailFacture.notesPaiementSimule} (${pack.defaultBankName})`,
        createdAt: new Date().toISOString(),
      });
      if (resultat.ok) {
        if (onSettled) await onSettled();
        if (onCloseModal) onCloseModal();
      }
    } finally {
      setSimEnCours(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Lien partageable (pratique quand consulté depuis l'app ou pour copier l'URL) */}
      {urlPartagePublic && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <ExternalLink className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span className="text-slate-500 dark:text-slate-400 shrink-0">Lien client :</span>
            <code className="font-mono text-[11px] text-slate-800 dark:text-slate-200 truncate">
              {urlPartagePublic}
            </code>
          </div>
          <BoutonSecondaire type="button" onClick={() => void copierLienPublic()}>
            {copieLien ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copieLien ? 'Lien copié' : 'Copier le lien'}
          </BoutonSecondaire>
        </div>
      )}

      {/* En-tête émetteur & solde restant */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {dict.superpositions.portailFacture.emetteur}
          </div>
          <div className="font-bold text-base text-slate-900 dark:text-slate-100">
            {portal.issuer.name}
          </div>
          {(portal.issuer.address || portal.issuer.city) && (
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {[portal.issuer.address, portal.issuer.city, portal.issuer.country]
                .filter(Boolean)
                .join(' · ')}
            </div>
          )}
        </div>
        <div className="text-right">
          <BadgeStatut status={doc.status} />
          <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {formaterMontant(openBalanceCents, doc.currency)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {dict.superpositions.portailFacture.soldeRestantDu}
          </div>
        </div>
      </div>

      {/* Détail des lignes de facture */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 bg-white dark:bg-slate-950">
        <div className="flex flex-wrap justify-between gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400">
            {dict.superpositions.portailFacture.clientLabel}{' '}
            <strong className="text-slate-900 dark:text-slate-100">{portal.customer.name}</strong>
          </span>
          <span className="text-slate-500 dark:text-slate-400">
            {dict.superpositions.portailFacture.echeanceLabel}{' '}
            <strong className="font-mono text-slate-900 dark:text-slate-100">
              {formaterDateFr(doc.dueDate)}
            </strong>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-2 text-left">{dict.superpositions.portailFacture.colDesignation}</th>
                <th className="py-2 text-right">{dict.superpositions.portailFacture.colQte}</th>
                <th className="py-2 text-right">{dict.superpositions.portailFacture.colPu}</th>
                <th className="py-2 text-right">{dict.superpositions.portailFacture.colTotalTtc}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {portal.lines.map((l) => (
                <tr key={l.id}>
                  <td className="py-2 text-slate-800 dark:text-slate-200">{l.description}</td>
                  <td className="py-2 text-right font-mono tabular-nums">{l.quantity}</td>
                  <td className="py-2 text-right font-mono tabular-nums">
                    {formaterMontant(l.unitPriceCents, doc.currency, false)}
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums font-medium">
                    {formaterMontant(l.totalCents, doc.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap justify-end gap-6 text-xs">
          <div className="text-slate-500 dark:text-slate-400">
            Total facture :{' '}
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              {formaterMontant(doc.totalCents, doc.currency)}
            </span>
          </div>
          {doc.paidCents > 0 && (
            <div className="text-emerald-700 dark:text-emerald-400">
              Déjà réglé :{' '}
              <span className="font-mono tabular-nums font-semibold">
                {formaterMontant(doc.paidCents, doc.currency)}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Historique des règlements en ligne déjà confirmés */}
      {portal.recentPayments.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Règlements en ligne enregistrés
          </div>
          <div className="space-y-1.5 text-xs">
            {portal.recentPayments.map((p) => (
              <div
                key={p.transactionReference}
                className="flex flex-wrap items-center justify-between gap-2 text-slate-600 dark:text-slate-300"
              >
                <span className="font-mono text-[11px]">
                  {p.transactionReference} ·{' '}
                  {p.paymentSubBrand ? p.paymentSubBrand.toUpperCase() : p.gatewayCode.toUpperCase()}
                  {p.paymentLast4 ? ` •••• ${p.paymentLast4}` : ''}
                </span>
                <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                  {formaterMontant(p.amountCents, p.currency as FacturePortailPublic['document']['currency'])}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Section règlement en ligne */}
      {openBalanceCents > 0 && (doc.type === 'facture' || doc.type === 'recu_vente') ? (
        enLigneDisponible ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/45 dark:bg-emerald-950/25 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 text-emerald-600" />
                  Règlement sécurisé en ligne
                </div>
                <BadgesReseauxPaiement
                  brands={[
                    ...(stripeDisponible
                      ? (['visa', 'mastercard', 'amex', 'apple_pay', 'google_pay'] as const)
                      : []),
                    ...(paypalDisponible ? (['paypal'] as const) : []),
                  ]}
                  size="sm"
                />
              </div>

              {/* Montant complet ou partiel */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPaiementPartielActif(false)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                      !paiementPartielActif
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border-transparent'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Solde complet ({formaterMontant(openBalanceCents, doc.currency)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaiementPartielActif(true)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                      paiementPartielActif
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border-transparent'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Montant partiel
                  </button>
                </div>

                {paiementPartielActif && (
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step={decimals === 0 ? '1' : '0.01'}
                      min={decimals === 0 ? '1' : '0.01'}
                      max={(openBalanceCents / facteur).toFixed(decimals)}
                      value={montantSaisi}
                      onChange={(e) => setMontantSaisi(e.target.value)}
                      className="w-36 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs text-right"
                    />
                    <span className="text-xs font-mono font-semibold text-slate-600 dark:text-slate-300">
                      {doc.currency}
                    </span>
                  </div>
                )}
              </div>

              {/* Choix passerelle Carte / PayPal / Apple Pay / Google Pay */}
              <div className="pt-1">
                <SelecteurPasserellesEnLigne
                  selectedCode={modeSelectionne}
                  onSelect={setModeSelectionne}
                  stripeEnabled={stripeDisponible}
                  paypalEnabled={paypalDisponible}
                  showSectionHeader={false}
                />
              </div>
            </div>

            {montantAPayerCents > 0 ? (
              <CheckoutPasserelleEnLigne
                amountCents={montantAPayerCents}
                currency={doc.currency}
                moyen={moyenActif}
                onlineGateways={portal.onlineGateways}
                confirmedSuccessMessage="Paiement confirmé ! Mise à jour de votre facture en cours..."
                onPrepareSession={(method) =>
                  clientApi.preparerSessionPasserelleFacture(shareToken, {
                    paymentMethod: method,
                    amountCents: montantAPayerCents,
                  })
                }
                onCapturePayPal={({ orderId, transactionReference }) =>
                  clientApi.capturerPayPalFacture(shareToken, {
                    orderId,
                    transactionReference,
                  })
                }
                onRefreshStatus={chargerPortail}
                onPaymentSettled={async () => {
                  await chargerPortail();
                  if (onSettled) await onSettled();
                }}
              />
            ) : (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Saisissez un montant valide supérieur à zéro pour lancer le paiement.
              </p>
            )}
          </div>
        ) : allowLocalSimulationFallback ? (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 space-y-3">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Passerelles en ligne non activées sur cette entreprise — Enregistrement interne de test
            </div>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['mobile_money', 'Mobile Money'],
                  ['carte', dict.superpositions.portailFacture.carteBancaire],
                  ['virement', 'Virement bancaire'],
                ] as const
              ).map(([m, libelle]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSimMethod(m)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                    simMethod === m
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {libelle}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {dict.superpositions.portailFacture.aucunPrelevement}
              </span>
              <BoutonPrincipal
                type="button"
                disabled={simEnCours}
                onClick={() => void gererSimulationLocaleDev()}
              >
                <CreditCard className="w-4 h-4" />
                {t('superpositions.portailFacture.payerMontant', undefined, {
                  montant: formaterMontant(openBalanceCents, doc.currency),
                })}
              </BoutonPrincipal>
            </div>
          </div>
        ) : (
          <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200">
            Le paiement en ligne n’est pas encore activé par {portal.issuer.name} pour cette devise ({doc.currency}). Contactez directement l’émetteur pour régler cette facture.
          </div>
        )
      ) : (
        <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 font-semibold">
          <CheckCircle2 className="w-4 h-4" />
          {dict.superpositions.portailFacture.dejaSolde}
        </div>
      )}
    </div>
  );
}

export function PagePortailFacturePublique({ shareToken }: { shareToken: string }) {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 py-8 px-4">
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight">Portail client sécurisé</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Consultation et règlement de facture en ligne
              </p>
            </div>
          </div>
          <a
            href="#/"
            className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
          >
            Accueil ClairLivre
          </a>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
          <ContenuPortailFacture shareToken={shareToken} allowLocalSimulationFallback={false} />
        </div>
      </div>
    </div>
  );
}
