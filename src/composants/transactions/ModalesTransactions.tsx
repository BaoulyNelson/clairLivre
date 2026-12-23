// ============================================================================
// ÉDITEURS DE TRANSACTIONS RAPIDES & APERÇU A4 EN DIRECT — CLAIRLIVRE
// Raccourcis : Entrée = nouvelle ligne, Ctrl+S = enregistrer, Échap = fermer
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Copy,
  FileUp,
  Image as ImageIcon,
  Loader2,
  Package,
  Plus,
  Printer,
  ScanBarcode,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { BadgesReseauxPaiement } from '../paiement/ElementsPaiement';
import {
  libelleDeviseSelonLangue,
  listerDevises,
  obtenirDecimalesDevise,
} from '../../configuration/devises';
import { obtenirPackPays } from '../../configuration/packsPays';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { identifiantSuivantMoteur, verifierEquilibreEcriture } from '../../moteur/moteurComptable';
import { utiliserTraduction } from '../../traductions';
import type {
  Client,
  ClientSegment,
  CodeBarreProduitItem,
  CodeDevise,
  CodeJournal,
  DocumentAchat,
  DocumentVente,
  LigneDocument,
  LigneEcriture,
  Produit,
  SourceCodeBarre,
  TauxTaxe,
  TypeCodeBarre,
  TypeDocumentAchat,
  TypeDocumentVente,
  VarianteProduit,
} from '../../types/comptabilite';
import {
  estUrlImageProduitValide,
  nettoyerUrlImageProduit,
} from '../../utilitaires/posEnterprise';
import { jouerBipScanner } from '../../services/servicePosHorsLigne';
import { clientApi } from '../../services/clientApi';
import {
  codesBarresEquivalents,
  deduireSourceCodeBarre,
  libelleSourceCodeBarre,
  libelleTypeCodeBarre,
  normaliserCodeBarreStrict,
  produitPossedeCodeBarre,
  validerEtNormaliserCodeBarre,
} from '../../utilitaires/codesBarres';
import { genererPdfDocumentVente } from '../../utilitaires/exportations';
import {
  calculerLigneDocument,
  estLigneDocumentValide,
  dateDuJourDansFuseau,
  depuisCentimes,
  formaterDateFr,
  formaterMontant,
  versCentimes,
} from '../../utilitaires/monnaie';
import { BoutonPrincipal, BoutonSecondaire, Modale } from '../interface/ComposantsCommuns';
import { ApercuCodeBarre } from '../interface/ApercuCodeBarre';
import { ChampTelephoneInternational } from '../interface/ChampTelephoneInternational';
import { ModaleScannerCodeBarres } from '../interface/ModaleScannerCodeBarres';
import { decomposerTelephoneInitial, normaliserTelephoneE164 } from '../../utilitaires/telephone';
import type { CountryCode } from 'libphonenumber-js';
import {
  OngletRechercheProduitEnLigne,
  mapperFormatEnLigneVersType,
  normaliserNomComparaisonProduit,
  type ResultatProduitEnLigne,
} from './OngletRechercheProduitEnLigne';
import { OngletStudioCodeBarres } from './OngletStudioCodeBarres';

function ajouterJoursIso(dateIso: string, jours: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + jours));
  return dt.toISOString().slice(0, 10);
}

function resoudreTaxRateIdDisponible(
  taxRates: TauxTaxe[],
  candidatId: string | undefined | null,
  scopeExclu: 'achats' | 'ventes',
  codeCandidat?: string | null
): string {
  if (candidatId) {
    const exact = taxRates.find((t) => t.id === candidatId && t.scope !== scopeExclu);
    if (exact) return exact.id;
  }
  if (codeCandidat) {
    const parCode = taxRates.find((t) => t.code === codeCandidat && t.scope !== scopeExclu);
    if (parCode) return parCode.id;
  }
  if (candidatId === 'tax_exonere' || candidatId === 'tax_exo') {
    const exo = taxRates.find(
      (t) =>
        t.isActive !== false &&
        t.scope !== scopeExclu &&
        (t.category === 'exonere' || t.ratePercent === 0)
    );
    if (exo) return exo.id;
  }
  return (
    taxRates.find((t) => t.isActive !== false && !t.isWithholding && t.scope !== scopeExclu)?.id ||
    taxRates.find((t) => t.isActive !== false && t.scope !== scopeExclu)?.id ||
    taxRates.find((t) => t.isActive !== false)?.id ||
    taxRates[0]?.id ||
    ''
  );
}
import {
  ModaleBonCommande,
  ModaleModeleRecurrent,
  ModaleRecuVenteComptoir,
  ModaleSaisieParLots,
} from './ModalesLotsEtRecurrence';
import {
  ModaleDepotBancaire,
  ModaleRemboursementClient,
  ModaleTacheInterne,
} from './ModalesComplementaires';

export function ModalesCreationRapide() {
  const { quickModal, definirModaleRapide } = utiliserMagasinApplication();

  if (!quickModal) return null;

  return (
    <>
      {(quickModal === 'invoice' ||
        quickModal === 'quote' ||
        quickModal === 'prefacture' ||
        quickModal === 'customer_order') && (
        <ModaleEditeurVente
          docType={
            quickModal === 'quote'
              ? 'devis'
              : quickModal === 'prefacture'
                ? 'prefacture'
                : quickModal === 'customer_order'
                  ? 'commande'
                  : 'facture'
          }
          onClose={() => definirModaleRapide(null)}
        />
      )}
      {quickModal === 'payment_in' && (
        <ModaleEncaissementClient onClose={() => definirModaleRapide(null)} />
      )}
      {quickModal === 'customer_refund' && (
        <ModaleRemboursementClient onClose={() => definirModaleRapide(null)} />
      )}
      {(quickModal === 'expense' || quickModal === 'bill') && (
        <ModaleEditeurAchat
          docType={quickModal === 'expense' ? 'depense' : 'facture_fournisseur'}
          onClose={() => definirModaleRapide(null)}
        />
      )}
      {quickModal === 'customer' && <ModaleNouveauClient onClose={() => definirModaleRapide(null)} />}
      {quickModal === 'vendor' && <ModaleNouveauFournisseur onClose={() => definirModaleRapide(null)} />}
      {quickModal === 'product' && <ModaleNouveauProduit onClose={() => definirModaleRapide(null)} />}
      {quickModal === 'journal' && <ModaleEcritureManuelle onClose={() => definirModaleRapide(null)} />}
      {quickModal === 'transfer' && <ModaleVirementBancaire onClose={() => definirModaleRapide(null)} />}
      {quickModal === 'bank_deposit' && <ModaleDepotBancaire onClose={() => definirModaleRapide(null)} />}
      {quickModal === 'sales_receipt' && <ModaleRecuVenteComptoir onClose={() => definirModaleRapide(null)} />}
      {quickModal === 'purchase_order' && <ModaleBonCommande onClose={() => definirModaleRapide(null)} />}
      {quickModal === 'batch_entry' && <ModaleSaisieParLots onClose={() => definirModaleRapide(null)} />}
      {quickModal === 'recurring_tpl' && <ModaleModeleRecurrent onClose={() => definirModaleRapide(null)} />}
      {quickModal === 'internal_task' && <ModaleTacheInterne onClose={() => definirModaleRapide(null)} />}
    </>
  );
}

// ----------------------------------------------------------------------------
// 1. ÉDITEUR FACTURE / DEVIS AVEC APERÇU A4 EN DIRECT + RACCOURCIS CLAVIER
// ----------------------------------------------------------------------------
export function ModaleEditeurVente({
  docType: typeInitial,
  initialDoc,
  onClose,
}: {
  docType: TypeDocumentVente;
  initialDoc?: DocumentVente;
  onClose: () => void;
}) {
  const { obtenirEntrepriseActive, enregistrerDocumentVente, afficherNotification } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);
  const pack = obtenirPackPays(entreprise.settings.countryPackCode || entreprise.settings.countryCode);
  const taxLabel = entreprise.settings.indirectTaxLabel || pack.indirectTaxName;
  const taxIdLabel = entreprise.settings.taxIdLabel || pack.taxIdLabel;
  const defaultTaxId = resoudreTaxRateIdDisponible(entreprise.taxRates, undefined, 'achats');

  const [typeDoc, setTypeDoc] = useState<TypeDocumentVente>(initialDoc?.type || typeInitial);
  const [clientId, setClientId] = useState<string>(
    initialDoc?.customerId || entreprise.customers[0]?.id || ''
  );
  const [date, setDate] = useState(initialDoc?.date || todayIso);
  const [echeance, setEcheance] = useState(initialDoc?.dueDate || ajouterJoursIso(todayIso, 30));
  const [devise, setDevise] = useState<CodeDevise>(
    initialDoc?.currency || baseCurrency
  );
  const stepDevise = obtenirDecimalesDevise(devise) === 0 ? '1' : '0.01';
  const [tauxChange, setTauxChange] = useState<number>(initialDoc?.exchangeRate || 1);
  const [styleModele, setStyleModele] = useState<DocumentVente['templateStyle']>(
    initialDoc?.templateStyle || 'moderne'
  );
  const [fraisLivraison, setFraisLivraison] = useState<string>(
    initialDoc ? String(depuisCentimes(initialDoc.shippingCents, initialDoc.currency)) : '0'
  );
  const [notes, setNotes] = useState(initialDoc?.notes || entreprise.settings.defaultInvoiceTerms);
  const [estRecurrente, setEstRecurrente] = useState(Boolean(initialDoc?.isRecurring));
  const [etablissementId, setEtablissementId] = useState(initialDoc?.locationId || entreprise.locations?.[0]?.id || '');
  const [champsPersonnalises, setChampsPersonnalises] = useState<Record<string, string>>(initialDoc?.customFields || {});
  const champsDescriptionLigneRef = useRef<Record<string, HTMLInputElement | null>>({});

  const [lignes, setLignes] = useState<
    {
      id: string;
      productId: string;
      description: string;
      quantity: number;
      unitPrice: string;
      discountPercent: number;
      taxRateId: string;
      accountId: string;
      costCenterId: string;
    }[]
  >(() => {
    if (initialDoc && initialDoc.lines.length > 0) {
      return initialDoc.lines.map((l) => ({
        id: l.id,
        productId: l.productId || '',
        description: l.description,
        quantity: l.quantity,
        unitPrice: String(depuisCentimes(l.unitPriceCents, initialDoc.currency)),
        discountPercent: l.discountPercent,
        taxRateId: resoudreTaxRateIdDisponible(
          entreprise.taxRates,
          l.taxRateId,
          'achats',
          l.taxRateCode
        ),
        accountId: l.accountId,
        costCenterId: l.costCenterId || '',
      }));
    }
    const premierProd = entreprise.products[0];
    return [
      {
        id: identifiantSuivantMoteur('sl'),
        productId: premierProd?.id || '',
        description: premierProd?.name || dict.modalesTx.vente.prestationDefaut,
        quantity: 1,
        unitPrice: premierProd ? String(depuisCentimes(premierProd.salePriceCents, baseCurrency)) : '10000',
        discountPercent: 0,
        taxRateId: resoudreTaxRateIdDisponible(
          entreprise.taxRates,
          premierProd?.taxRateId || defaultTaxId,
          'achats'
        ),
        accountId: premierProd?.salesAccountId || 'acc_4100',
        costCenterId: entreprise.costCenters[0]?.id || '',
      },
    ];
  });

  const [erreursQuantite, setErreursQuantite] = useState<Record<string, string>>({});

  const client = entreprise.customers.find((c) => c.id === clientId) || entreprise.customers[0];

  const gererChangementDevise = (deviseSuivante: CodeDevise) => {
    setDevise(deviseSuivante);
    const taux = entreprise.exchangeRates.find((r) => r.currency === deviseSuivante)?.rateToBase || 1;
    setTauxChange(taux);
  };

  const ajouterLigneVide = () => {
    const cptProduit = entreprise.accounts.find((a) => a.code === '4100') || entreprise.accounts[0];
    const ligneId = identifiantSuivantMoteur('sl');
    setLignes((prev) => [
      ...prev,
      {
        id: ligneId,
        productId: '',
        description: '',
        quantity: 1,
        unitPrice: '0',
        discountPercent: 0,
        taxRateId: resoudreTaxRateIdDisponible(
          entreprise.taxRates,
          client?.defaultTaxId || defaultTaxId,
          'achats'
        ),
        accountId: cptProduit?.id || '',
        costCenterId: entreprise.costCenters[0]?.id || '',
      },
    ]);
    window.setTimeout(() => champsDescriptionLigneRef.current[ligneId]?.focus(), 0);
  };

  const gererSelectionProduit = (ligneId: string, prodId: string) => {
    const prod = entreprise.products.find((p) => p.id === prodId);
    if (!prod) return;
    const montantBaseUnite = depuisCentimes(prod.salePriceCents, baseCurrency);
    const prixDansDeviseDocCents =
      devise === baseCurrency
        ? prod.salePriceCents
        : versCentimes(montantBaseUnite / (tauxChange || 1), devise);
    const taxRateIdResolu = resoudreTaxRateIdDisponible(
      entreprise.taxRates,
      prod.taxRateId,
      'achats'
    );
    setLignes((prev) =>
      prev.map((l) =>
        l.id === ligneId
          ? {
              ...l,
              productId: prod.id,
              description: prod.name,
              unitPrice: String(depuisCentimes(prixDansDeviseDocCents, devise)),
              taxRateId: taxRateIdResolu,
              accountId: prod.salesAccountId,
            }
          : l
      )
    );
  };

  const lignesCalculees: (LigneDocument & { withholdingCents: number })[] = useMemo(() => {
    return lignes.map((l) => {
      const optionsLigne = entreprise.taxRates.filter(
        (t) => (t.isActive !== false && t.scope !== 'achats') || t.id === l.taxRateId
      );
      const taxRateIdEffectif = optionsLigne.some((t) => t.id === l.taxRateId)
        ? l.taxRateId
        : optionsLigne[0]?.id || '';
      const tr = entreprise.taxRates.find((t) => t.id === taxRateIdEffectif);
      const unitCents = versCentimes(parseFloat(l.unitPrice) || 0, devise);
      const quantiteValide = Number(l.quantity) > 0 ? Number(l.quantity) : 0;
      const calc = calculerLigneDocument({
        quantity: quantiteValide,
        unitPriceCents: unitCents,
        discountPercent: Number(l.discountPercent) || 0,
        taxRatePercent: tr?.ratePercent || 0,
        isWithholding: tr?.isWithholding,
      });
      return {
        id: l.id,
        productId: l.productId || undefined,
        description: l.description || dict.modalesTx.vente.articleServiceDefaut,
        quantity: quantiteValide,
        unitPriceCents: unitCents,
        discountPercent: Number(l.discountPercent) || 0,
        taxRateId: taxRateIdEffectif,
        accountId: l.accountId,
        costCenterId: l.costCenterId || undefined,
        subtotalCents: calc.subtotalCents,
        taxCents: calc.taxCents,
        withholdingCents: calc.withholdingCents,
        totalCents: calc.totalCents,
      };
    });
  }, [lignes, entreprise.taxRates, devise]);

  const sousTotalCentimes = lignesCalculees.reduce((s, l) => s + l.subtotalCents, 0);
  const totalTaxesCentimes = lignesCalculees.reduce((s, l) => s + l.taxCents, 0);
  const totalRetenueCentimes = lignesCalculees.reduce((s, l) => s + l.withholdingCents, 0);
  const remiseTotaleCentimes = lignesCalculees.reduce(
    (s, l) => s + Math.round(l.unitPriceCents * l.quantity) - l.subtotalCents,
    0
  );
  const livraisonCentimes = versCentimes(parseFloat(fraisLivraison) || 0, devise);
  const totalCentimes = sousTotalCentimes + totalTaxesCentimes + livraisonCentimes;
  const netARecevoirCentimes = Math.max(0, totalCentimes - totalRetenueCentimes);

  const prefixes: Record<TypeDocumentVente, string> = {
    facture: entreprise.settings.invoicePrefix,
    prefacture: 'PRF',
    devis: entreprise.settings.quotePrefix,
    commande: 'CMD',
    note_credit: 'NCR',
    recu_vente: 'REC',
    bon_livraison: 'BL',
  };

  const prefixNumero = `${prefixes[typeDoc]}-${date.slice(0, 4)}-`;
  const prochaineSequenceFacture =
    entreprise.salesDocuments.reduce((maximum, document) => {
      if (!document.number.startsWith(prefixNumero)) return maximum;
      const sequence = Number(document.number.slice(prefixNumero.length));
      return Number.isInteger(sequence) ? Math.max(maximum, sequence) : maximum;
    }, 0) + 1;
  const numeroDoc =
    initialDoc?.number ||
    (typeDoc === 'facture'
      ? `${prefixNumero}${String(prochaineSequenceFacture).padStart(4, '0')}`
      : `${prefixes[typeDoc]}-${date.slice(0, 4)}-${String(entreprise.salesDocuments.length + 1).padStart(4, '0')}`);

  const gererSauvegarde = async (validerEtComptabiliser: boolean) => {
    if (!client) {
      afficherNotification({ title: dict.erreurs.champObligatoire, variant: 'erreur' });
      return;
    }
    const lignesInvalides = lignes.some((ligne) => {
      const quantite = Number(ligne.quantity);
      const prix = Number(ligne.unitPrice);
      const remise = Number(ligne.discountPercent);
      return !estLigneDocumentValide({
        quantity: quantite,
        unitPriceCents: versCentimes(prix, devise),
        discountPercent: remise,
      });
    });
    if (lignesInvalides) {
      afficherNotification({
        title: 'Montant ou quantité invalide',
        description: 'La quantité doit être supérieure à zéro. Le prix, la remise et les frais ne peuvent pas être négatifs.',
        variant: 'erreur',
      });
      return;
    }
    if (!Number.isFinite(livraisonCentimes) || livraisonCentimes < 0) {
      afficherNotification({
        title: 'Montant ou quantité invalide',
        description: 'Les frais de livraison ne peuvent pas être négatifs.',
        variant: 'erreur',
      });
      return;
    }
    if (totalCentimes <= 0) {
      afficherNotification({ title: dict.erreurs.montantInvalide, variant: 'erreur' });
      return;
    }

    const lignesPropres: LigneDocument[] = lignesCalculees.map(({ withholdingCents: _w, ...reste }) => reste);

    const doc: DocumentVente = {
      id: initialDoc?.id || identifiantSuivantMoteur('inv'),
      type: typeDoc,
      number: numeroDoc,
      customerId: client.id,
      date,
      dueDate: echeance,
      currency: devise,
      exchangeRate: tauxChange,
      lines: lignesPropres,
      shippingCents: livraisonCentimes,
      depositAppliedCents: 0,
      subtotalCents: sousTotalCentimes,
      discountTotalCents: remiseTotaleCentimes,
      taxTotalCents: totalTaxesCentimes,
      withholdingCents: totalRetenueCentimes,
      totalCents: totalCentimes,
      paidCents: typeDoc === 'recu_vente' && validerEtComptabiliser ? netARecevoirCentimes : initialDoc?.paidCents || 0,
      status: !validerEtComptabiliser ? 'brouillon' : typeDoc === 'recu_vente' ? 'payée' : 'envoyée',
      notes,
      locationId: etablissementId || undefined,
      customFields: Object.keys(champsPersonnalises).length > 0 ? champsPersonnalises : undefined,
      legalMentions: entreprise.settings.defaultLegalMentions,
      templateStyle: styleModele,
      isRecurring: estRecurrente,
      recurringInterval: estRecurrente ? 'mensuel' : undefined,
      shareToken: initialDoc?.shareToken || `pub_${Date.now().toString(36)}`,
      createdAt: initialDoc?.createdAt || new Date().toISOString(),
    };

    const res = await enregistrerDocumentVente(doc, validerEtComptabiliser);
    if (res.ok) onClose();
  };

  // Raccourci Ctrl+S pour enregistrer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        gererSauvegarde(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const docApercu: DocumentVente = {
    id: 'preview',
    type: typeDoc,
    number: numeroDoc,
    customerId: client?.id || '',
    date,
    dueDate: echeance,
    currency: devise,
    exchangeRate: tauxChange,
    lines: lignesCalculees,
    shippingCents: livraisonCentimes,
    depositAppliedCents: 0,
    subtotalCents: sousTotalCentimes,
    discountTotalCents: 0,
    taxTotalCents: totalTaxesCentimes,
    withholdingCents: totalRetenueCentimes,
    totalCents: totalCentimes,
    paidCents: 0,
    status: 'brouillon',
    notes,
    templateStyle: styleModele,
    shareToken: 'preview',
    createdAt: '',
  };

  return (
    <Modale
      open={true}
      onClose={onClose}
      title={t(initialDoc ? 'modalesTx.vente.titreModifier' : 'modalesTx.vente.titreNouveau', {
        num: numeroDoc,
      })}
      subtitle={dict.modalesTx.vente.sousTitre}
      maxWidthClass="max-w-7xl"
    >
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Colonne Gauche : Formulaire rapide */}
        <div className="xl:col-span-7 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                {dict.modalesTx.vente.typeLabel}
              </label>
              <select
                value={typeDoc}
                onChange={(e) => setTypeDoc(e.target.value as TypeDocumentVente)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="facture">{dict.modalesTx.vente.types.facture}</option>
                <option value="prefacture">{dict.modalesTx.vente.types.prefacture}</option>
                <option value="devis">{dict.modalesTx.vente.types.devis}</option>
                <option value="commande">{dict.modalesTx.vente.types.commande}</option>
                <option value="note_credit">{dict.modalesTx.vente.types.note_credit}</option>
                <option value="recu_vente">{dict.modalesTx.vente.types.recu_vente}</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                {dict.modalesTx.vente.clientReq}
              </label>
              <select
                value={clientId}
                onChange={(e) => {
                  const cid = e.target.value;
                  setClientId(cid);
                  const c = entreprise.customers.find((x) => x.id === cid);
                  if (c) gererChangementDevise(c.currency);
                }}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {entreprise.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.currency})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                {dict.modalesTx.vente.deviseLabel}
              </label>
              <select
                value={devise}
                onChange={(e) => gererChangementDevise(e.target.value as CodeDevise)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {listerDevises().map((d) => (
                  <option key={d.code} value={d.code}>{d.code}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                {dict.modalesTx.vente.dateLabel}
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                {dict.modalesTx.vente.echeanceLabel}
              </label>
              <input
                type="date"
                value={echeance}
                onChange={(e) => setEcheance(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                {t('modalesTx.vente.tauxLabel', { devise, base: baseCurrency })}
              </label>
              <input
                type="number"
                step="0.01"
                value={tauxChange}
                disabled={devise === baseCurrency}
                onChange={(e) => setTauxChange(parseFloat(e.target.value) || 1)}
                className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-50"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                {dict.modalesTx.vente.modeleA4Label}
              </label>
              <select
                value={styleModele}
                onChange={(e) => setStyleModele(e.target.value as DocumentVente['templateStyle'])}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="moderne">{dict.modalesTx.vente.modelesA4.moderne}</option>
                <option value="classique">{dict.modalesTx.vente.modelesA4.classique}</option>
                <option value="minimal">{dict.modalesTx.vente.modelesA4.minimal}</option>
              </select>
            </div>
          </div>

          {((entreprise.locations || []).length > 0 ||
            (entreprise.customFieldDefs || []).some(
              (f) => f.isActive && (f.entityScope === 'facture' || f.entityScope === 'tous')
            )) && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(entreprise.locations || []).length > 0 && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    {dict.modalesTx.vente.succursaleLabel}
                  </label>
                  <select
                    value={etablissementId}
                    onChange={(e) => setEtablissementId(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="">{dict.modalesTx.vente.siegeNonAffecte}</option>
                    {(entreprise.locations || []).map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {(entreprise.customFieldDefs || [])
                .filter((f) => f.isActive && (f.entityScope === 'facture' || f.entityScope === 'tous'))
                .map((cf) => (
                  <div key={cf.id}>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">{cf.label}</label>
                    {cf.fieldType === 'liste' && cf.options ? (
                      <select
                        value={champsPersonnalises[cf.key] || ''}
                        onChange={(e) => setChampsPersonnalises((prev) => ({ ...prev, [cf.key]: e.target.value }))}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="">—</option>
                        {cf.options.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type={cf.fieldType === 'date' ? 'date' : cf.fieldType === 'nombre' ? 'number' : 'text'}
                        value={champsPersonnalises[cf.key] || ''}
                        onChange={(e) => setChampsPersonnalises((prev) => ({ ...prev, [cf.key]: e.target.value }))}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    )}
                  </div>
                ))}
            </div>
          )}

          {/* Tableau dynamique des lignes */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-2 py-2 text-left">{dict.modalesTx.vente.colProduitDesc}</th>
                    <th className="px-2 py-2 text-right w-16">{dict.modalesTx.vente.colQte}</th>
                    <th className="px-2 py-2 text-right w-24">{dict.modalesTx.vente.colPuHt}</th>
                    <th className="px-2 py-2 text-right w-16">{dict.modalesTx.vente.colRemisePct}</th>
                    <th className="px-2 py-2 text-left w-36">{dict.modalesTx.vente.colTaxe}</th>
                    <th className="px-2 py-2 text-right w-24">{dict.modalesTx.vente.colTotal}</th>
                    <th className="px-2 py-2 w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {lignes.map((l, idx) => {
                    const compLine = lignesCalculees[idx];
                    return (
                      <tr key={l.id}>
                        <td className="p-1.5 space-y-1">
                          <select
                            value={l.productId}
                            onChange={(e) => gererSelectionProduit(l.id, e.target.value)}
                            className="w-full px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="">{dict.modalesTx.vente.articleLibre}</option>
                            {entreprise.products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.sku} · {p.name}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            ref={(element) => {
                              champsDescriptionLigneRef.current[l.id] = element;
                            }}
                            value={l.description}
                            onChange={(e) =>
                              setLignes((prev) =>
                                prev.map((x) => (x.id === l.id ? { ...x, description: e.target.value } : x))
                              )
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                ajouterLigneVide();
                              }
                            }}
                            placeholder={dict.modalesTx.vente.descriptionPlaceholder}
                            className="w-full px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </td>
                        <td className="p-1.5 align-top">
                          <input
                            type="number"
                            min="0.01"
                            step="any"
                            value={l.quantity}
                            aria-invalid={Boolean(erreursQuantite[l.id])}
                            onChange={(e) => {
                              const quantite = parseFloat(e.target.value);
                              setLignes((prev) =>
                                prev.map((x) =>
                                  x.id === l.id ? { ...x, quantity: Number.isFinite(quantite) ? quantite : 0 } : x
                                )
                              );
                              setErreursQuantite((prev) => ({
                                ...prev,
                                [l.id]: Number.isFinite(quantite) && quantite > 0
                                  ? ''
                                  : 'La quantité doit être strictement supérieure à zéro.',
                              }));
                            }}
                            className={`w-full px-1.5 py-1 text-right font-mono rounded border bg-white dark:bg-slate-950 ${
                              erreursQuantite[l.id]
                                ? 'border-red-500 dark:border-red-500'
                                : 'border-slate-200 dark:border-slate-700'
                            }`}
                          />
                          {erreursQuantite[l.id] && (
                            <div className="mt-1 text-[10px] text-red-600 dark:text-red-400">
                              {erreursQuantite[l.id]}
                            </div>
                          )}
                        </td>
                        <td className="p-1.5 align-top">
                          <input
                            type="number"
                            step={stepDevise}
                            value={l.unitPrice}
                            onChange={(e) =>
                              setLignes((prev) =>
                                prev.map((x) => (x.id === l.id ? { ...x, unitPrice: e.target.value } : x))
                              )
                            }
                            className="w-full px-1.5 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </td>
                        <td className="p-1.5 align-top">
                          <input
                            type="number"
                            min="0"
                            max="100"
                            value={l.discountPercent}
                            onChange={(e) =>
                              setLignes((prev) =>
                                prev.map((x) =>
                                  x.id === l.id ? { ...x, discountPercent: parseFloat(e.target.value) || 0 } : x
                                )
                              )
                            }
                            className="w-full px-1.5 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </td>
                        <td className="p-1.5 align-top">
                          {(() => {
                            const optionsLigne = entreprise.taxRates.filter(
                              (t) => (t.isActive !== false && t.scope !== 'achats') || t.id === l.taxRateId
                            );
                            const taxRateIdEffectif = compLine?.taxRateId || optionsLigne[0]?.id || '';
                            return (
                              <select
                                value={taxRateIdEffectif}
                                onChange={(e) =>
                                  setLignes((prev) =>
                                    prev.map((x) => (x.id === l.id ? { ...x, taxRateId: e.target.value } : x))
                                  )
                                }
                                className="w-full px-1.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                              >
                                {optionsLigne.length === 0 ? (
                                  <option value="">0 %</option>
                                ) : (
                                  optionsLigne.map((t) => (
                                    <option key={t.id} value={t.id}>
                                      {t.code} ({t.ratePercent}%)
                                    </option>
                                  ))
                                )}
                              </select>
                            );
                          })()}
                        </td>
                        <td className="p-1.5 align-top text-right font-mono tabular-nums font-semibold pt-2.5">
                          {formaterMontant(compLine?.totalCents || 0, devise, false)}
                        </td>
                        <td className="p-1.5 align-top pt-2">
                          {lignes.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setLignes((prev) => prev.filter((x) => x.id !== l.id))}
                              className="text-slate-400 hover:text-red-600 cursor-pointer"
                              aria-label={dict.modalesTx.vente.supprimerLigneAria}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <button
                type="button"
                onClick={ajouterLigneVide}
                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> {dict.modalesTx.vente.ajouterLigneRaccourci}
              </button>
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={estRecurrente}
                  onChange={(e) => setEstRecurrente(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600"
                />
                {dict.modalesTx.vente.factureRecurrenteMensuelle}
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                {dict.modalesTx.vente.notesConditionsLabel}
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">{dict.modalesTx.vente.sousTotalHt}</span>
                <span className="font-mono tabular-nums">{formaterMontant(sousTotalCentimes, devise)}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500">{dict.modalesTx.vente.fraisLivraison}</span>
                <input
                  type="number"
                  step={stepDevise}
                  value={fraisLivraison}
                  onChange={(e) => setFraisLivraison(e.target.value)}
                  className="w-24 px-1.5 py-0.5 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{t('modalesTx.vente.taxesAvecLabel', { label: taxLabel })}</span>
                <span className="font-mono tabular-nums">{formaterMontant(totalTaxesCentimes, devise)}</span>
              </div>
              {totalRetenueCentimes > 0 && (
                <div className="flex justify-between text-amber-700 dark:text-amber-400">
                  <span>{dict.modalesTx.vente.retenueSource}</span>
                  <span className="font-mono tabular-nums">-{formaterMontant(totalRetenueCentimes, devise)}</span>
                </div>
              )}
              <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 flex justify-between font-bold text-sm text-emerald-700 dark:text-emerald-400">
                <span>
                  {totalRetenueCentimes > 0
                    ? dict.modalesTx.vente.netARecevoir
                    : dict.modalesTx.vente.totalTtc}
                </span>
                <span className="font-mono tabular-nums">{formaterMontant(netARecevoirCentimes, devise)}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <BoutonSecondaire
              onClick={() => {
                if (client) genererPdfDocumentVente({ doc: docApercu, customer: client, company: entreprise.settings });
              }}
            >
              <Printer className="w-3.5 h-3.5" /> {dict.modalesTx.vente.exporterPdfA4}
            </BoutonSecondaire>
            <div className="flex items-center gap-2">
              <BoutonSecondaire onClick={() => gererSauvegarde(false)}>
                {dict.actions.enregistrerBrouillon}
              </BoutonSecondaire>
              <BoutonPrincipal onClick={() => gererSauvegarde(true)}>
                <CheckCircle2 className="w-3.5 h-3.5" /> {dict.actions.valider}
              </BoutonPrincipal>
            </div>
          </div>
        </div>

        {/* Colonne Droite : Aperçu du document A4 en direct */}
        <div className="xl:col-span-5 bg-slate-100 dark:bg-slate-950 p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col">
          <div className="flex items-center justify-between mb-2 text-[11px] font-semibold text-slate-500">
            <span>{dict.modalesTx.vente.apercuTitre}</span>
            <span>
              {t('modalesTx.vente.apercuModele', {
                style: dict.modalesTx.vente.modelesA4[styleModele],
              })}
            </span>
          </div>
          <div className="flex-1 bg-white text-slate-900 rounded-lg shadow-sm border border-slate-200 p-5 text-[11px] flex flex-col justify-between min-h-[420px]">
            <div>
              <div
                className={`pb-3 mb-3 flex justify-between items-start ${
                  styleModele === 'moderne'
                    ? 'border-b-2 border-emerald-600'
                    : styleModele === 'classique'
                      ? 'border-b border-slate-800'
                      : 'border-b border-slate-200'
                }`}
              >
                <div>
                  <div className="font-display font-bold text-sm text-slate-900">{entreprise.settings.name}</div>
                  <div className="text-[10px] text-slate-500">{entreprise.settings.address}</div>
                  {entreprise.settings.nif && (
                    <div className="text-[10px] text-slate-500">{taxIdLabel} : {entreprise.settings.nif}</div>
                  )}
                </div>
                <div className="text-right">
                  <div className="font-display font-bold text-sm text-emerald-700 uppercase">
                    {dict.modalesTx.vente.apercuTypes[typeDoc]}
                  </div>
                  <div className="font-mono font-semibold text-xs">{numeroDoc}</div>
                  <div className="text-[10px] text-slate-500">
                    {t('modalesTx.vente.apercuDate', { date: formaterDateFr(date) })}
                  </div>
                </div>
              </div>

              <div className="mb-4 p-2.5 rounded bg-slate-50 border border-slate-100">
                <div className="text-[10px] text-slate-400 font-semibold">
                  {dict.modalesTx.vente.factureA}
                </div>
                <div className="font-bold text-xs">{client?.name || '—'}</div>
                <div className="text-[10px] text-slate-500">
                  {client?.address}, {client?.city} · {t('modalesTx.vente.echeanceInline', { date: formaterDateFr(echeance) })}
                </div>
              </div>

              <table className="w-full text-[10px] mb-4">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-1 text-left">{dict.modalesTx.vente.colDescription}</th>
                    <th className="py-1 text-right">{dict.modalesTx.vente.colQte}</th>
                    <th className="py-1 text-right">{dict.modalesTx.vente.colPuCourt}</th>
                    <th className="py-1 text-right">{dict.modalesTx.vente.colTotalTtc}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lignesCalculees.map((cl) => (
                    <tr key={cl.id}>
                      <td className="py-1.5 pr-2">{cl.description}</td>
                      <td className="py-1.5 text-right font-mono">{cl.quantity}</td>
                      <td className="py-1.5 text-right font-mono">{formaterMontant(cl.unitPriceCents, devise, false)}</td>
                      <td className="py-1.5 text-right font-mono font-semibold">{formaterMontant(cl.totalCents, devise, false)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <div className="flex justify-end mb-3">
                <div className="w-48 space-y-1 text-[10px]">
                  <div className="flex justify-between">
                    <span className="text-slate-500">{dict.modalesTx.vente.sousTotalHt}</span>
                    <span className="font-mono">{formaterMontant(sousTotalCentimes, devise)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">{taxLabel}</span>
                    <span className="font-mono">{formaterMontant(totalTaxesCentimes, devise)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-xs text-emerald-700 pt-1 border-t border-slate-200">
                    <span>{dict.modalesTx.vente.totalTtc}</span>
                    <span className="font-mono">{formaterMontant(totalCentimes, devise)}</span>
                  </div>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-200 text-[9px] text-slate-400">
                {notes}
              </div>
            </div>
          </div>
        </div>
      </div>
    </Modale>
  );
}

// ----------------------------------------------------------------------------
// 2. ENCAISSEMENT CLIENT (AFFECTATION SUR FACTURES)
// ----------------------------------------------------------------------------
export function ModaleEncaissementClient({
  initialCustomerId,
  initialInvoiceId,
  onClose,
}: {
  initialCustomerId?: string;
  initialInvoiceId?: string;
  onClose: () => void;
}) {
  const { obtenirEntrepriseActive, enregistrerEncaissementClient, afficherNotification } =
    utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);
  const pack = obtenirPackPays(entreprise.settings.countryPackCode || entreprise.settings.countryCode);

  const [clientId, setClientId] = useState(initialCustomerId || entreprise.customers[0]?.id || '');
  const [compteBancaireId, setCompteBancaireId] = useState(entreprise.bankAccounts[0]?.id || '');
  const [date, setDate] = useState(todayIso);
  const [methode, setMethode] = useState<'virement' | 'especes' | 'cheque' | 'carte' | 'mobile_money'>('virement');
  const [reference, setReference] = useState('VIR-CLIENT');
  const [saisieMontant, setSaisieMontant] = useState('');
  const [facturesSelectionnees, setFacturesSelectionnees] = useState<string[]>(initialInvoiceId ? [initialInvoiceId] : []);

  const facturesOuvertes = entreprise.salesDocuments.filter(
    (d) =>
      d.customerId === clientId &&
      (d.type === 'facture' || d.type === 'recu_vente') &&
      d.status !== 'payée' &&
      d.status !== 'annulée' &&
      d.status !== 'brouillon' &&
      d.totalCents - (d.withholdingCents || 0) - d.paidCents > 0
  );

  const client = entreprise.customers.find((c) => c.id === clientId);
  const devise = client?.currency || baseCurrency;
  const stepDevise = obtenirDecimalesDevise(devise) === 0 ? '1' : '0.01';
  const taux = entreprise.exchangeRates.find((r) => r.currency === devise)?.rateToBase || 1;

  const totalSuggere = facturesOuvertes
    .filter((i) => facturesSelectionnees.includes(i.id))
    .reduce((s, i) => s + Math.max(0, i.totalCents - (i.withholdingCents || 0) - i.paidCents), 0);

  const montantEffectifCentimes = saisieMontant ? versCentimes(parseFloat(saisieMontant) || 0, devise) : totalSuggere;

  const gererSoumission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (montantEffectifCentimes <= 0) {
      afficherNotification({ title: dict.erreurs.montantInvalide, variant: 'erreur' });
      return;
    }
    if (!compteBancaireId) {
      afficherNotification({
        title: dict.modalesTx.encaissement.aucunCompteTresorerieConfigure,
        variant: 'erreur',
      });
      return;
    }

    let restant = montantEffectifCentimes;
    const affectations = [];
    for (const inv of facturesOuvertes) {
      if (!facturesSelectionnees.includes(inv.id) || restant <= 0) continue;
      const du = Math.max(0, inv.totalCents - (inv.withholdingCents || 0) - inv.paidCents);
      const affecte = Math.min(du, restant);
      affectations.push({ documentId: inv.id, documentNumber: inv.number, amountCents: affecte });
      restant -= affecte;
    }

    const res = await enregistrerEncaissementClient({
      id: identifiantSuivantMoteur('cpay'),
      number: `ENC-${date.slice(0, 4)}-${String(entreprise.customerPayments.length + 1).padStart(4, '0')}`,
      customerId: clientId,
      date,
      bankAccountId: compteBancaireId,
      method: methode,
      currency: devise,
      exchangeRate: taux,
      amountCents: montantEffectifCentimes,
      isDeposit: affectations.length === 0,
      allocations: affectations,
      reference,
      createdAt: new Date().toISOString(),
    });
    if (res.ok) onClose();
  };

  return (
    <Modale open={true} onClose={onClose} title={dict.modalesTx.encaissement.titre} maxWidthClass="max-w-2xl">
      <form onSubmit={gererSoumission} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.encaissement.clientLabel}</label>
            <select
              value={clientId}
              onChange={(e) => {
                setClientId(e.target.value);
                setFacturesSelectionnees([]);
                setSaisieMontant('');
              }}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {entreprise.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.currency})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.encaissement.compteLabel}</label>
            <select
              value={compteBancaireId}
              onChange={(e) => setCompteBancaireId(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {entreprise.bankAccounts.length === 0 && <option value="">—</option>}
              {entreprise.bankAccounts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.currency})
                </option>
              ))}
            </select>
          </div>
        </div>

        {entreprise.bankAccounts.length === 0 && (
          <p className="text-xs text-amber-700 dark:text-amber-300 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900">
            {dict.modalesTx.encaissement.aucunCompteTresorerieConfigure}
          </p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.encaissement.dateLabel}</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.encaissement.modeLabel}</label>
            <select
              value={methode}
              onChange={(e) => setMethode(e.target.value as typeof methode)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="virement">{dict.modalesTx.encaissement.methodes.virement}</option>
              <option value="especes">{dict.modalesTx.encaissement.methodes.especes}</option>
              <option value="cheque">{dict.modalesTx.encaissement.methodes.cheque}</option>
              <option value="mobile_money">
                {pack.mobileMoneyLabel || dict.modalesTx.encaissement.methodes.mobile_money_defaut}
              </option>
              <option value="carte">{dict.modalesTx.encaissement.methodes.carte}</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">
              {t('modalesTx.encaissement.montantLabel', { devise })}
            </label>
            <input
              type="number"
              step={stepDevise}
              value={saisieMontant || (totalSuggere ? String(depuisCentimes(totalSuggere, devise)) : '')}
              onChange={(e) => setSaisieMontant(e.target.value)}
              placeholder="0.00"
              className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1.5">
            {t('modalesTx.encaissement.facturesOuvertes', { count: facturesOuvertes.length })}
          </label>
          {facturesOuvertes.length === 0 ? (
            <p className="text-xs text-slate-500 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              {dict.modalesTx.encaissement.aucuneFactureOuverte}
            </p>
          ) : (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto">
              {facturesOuvertes.map((inv) => {
                const du = Math.max(0, inv.totalCents - (inv.withholdingCents || 0) - inv.paidCents);
                const coche = facturesSelectionnees.includes(inv.id);
                return (
                  <label
                    key={inv.id}
                    className="flex items-center justify-between px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={coche}
                        onChange={() =>
                          setFacturesSelectionnees((prev) =>
                            coche ? prev.filter((x) => x !== inv.id) : [...prev, inv.id]
                          )
                        }
                      />
                      <span className="font-mono font-semibold">{inv.number}</span>
                      <span className="text-slate-400">
                        {t('modalesTx.encaissement.echCourt', { date: formaterDateFr(inv.dueDate) })}
                      </span>
                    </span>
                    <span className="font-mono font-semibold">{formaterMontant(du, inv.currency)}</span>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1">{dict.modalesTx.encaissement.refBancaireLabel}</label>
          <input
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        {facturesSelectionnees.length === 1 &&
          (() => {
            const factureCible = facturesOuvertes.find(
              (inv) => inv.id === facturesSelectionnees[0] && inv.shareToken
            );
            if (!factureCible?.shareToken || typeof window === 'undefined') return null;
            const lienPortail = `${window.location.origin}/?facture=${encodeURIComponent(
              factureCible.shareToken
            )}`;
            return (
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="space-y-1 min-w-0">
                  <div className="font-semibold text-emerald-900 dark:text-emerald-100">
                    Paiement en ligne disponible pour {factureCible.number}
                  </div>
                  <BadgesReseauxPaiement
                    brands={['visa', 'mastercard', 'amex', 'apple_pay', 'google_pay', 'paypal']}
                    size="sm"
                  />
                </div>
                <BoutonSecondaire
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(lienPortail).then(() => {
                      afficherNotification({
                        title: `Lien de paiement copié pour ${factureCible.number}`,
                        variant: 'succes',
                      });
                    });
                  }}
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copier le lien client
                </BoutonSecondaire>
              </div>
            );
          })()}

        <div className="flex justify-end gap-2 pt-2">
          <BoutonSecondaire onClick={onClose}>{dict.modalesTx.encaissement.annuler}</BoutonSecondaire>
          <BoutonPrincipal
            type="submit"
            disabled={entreprise.bankAccounts.length === 0 || !clientId}
          >
            {dict.modalesTx.encaissement.valider}
          </BoutonPrincipal>
        </div>
      </form>
    </Modale>
  );
}

// ----------------------------------------------------------------------------
// 3. ÉDITEUR DÉPENSE / FACTURE FOURNISSEUR + CAPTURE DE REÇU OCR SIMULÉE
// ----------------------------------------------------------------------------
export function ModaleEditeurAchat({
  docType,
  onClose,
}: {
  docType: TypeDocumentAchat;
  onClose: () => void;
}) {
  const { obtenirEntrepriseActive, enregistrerDocumentAchat, ajouterPieceJointe, afficherNotification } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);
  const defaultTaxId = resoudreTaxRateIdDisponible(entreprise.taxRates, undefined, 'ventes');

  const [typeDoc, setTypeDoc] = useState<TypeDocumentAchat>(docType);
  const [fournisseurId, setFournisseurId] = useState(entreprise.vendors[0]?.id || '');
  const [date, setDate] = useState(todayIso);
  const [echeance, setEcheance] = useState(ajouterJoursIso(todayIso, 30));
  const [compteBancaireId, setCompteBancaireId] = useState(entreprise.bankAccounts[0]?.id || '');
  const [compteId, setCompteId] = useState(entreprise.vendors[0]?.defaultExpenseAccountId || 'acc_6140');
  const [description, setDescription] = useState(dict.modalesTx.achat.descriptionDefaut);
  const [saisieMontant, setSaisieMontant] = useState('8500');
  const [tauxTaxeId, setTauxTaxeId] = useState(defaultTaxId);
  const [estRefacturable, setEstRefacturable] = useState(false);
  const [clientRefacturableId, setClientRefacturableId] = useState(entreprise.customers[0]?.id || '');
  const [statutOcr, setStatutOcr] = useState<string | null>(null);

  const fournisseur = entreprise.vendors.find((v) => v.id === fournisseurId);
  const devise = fournisseur?.currency || baseCurrency;
  const stepDevise = obtenirDecimalesDevise(devise) === 0 ? '1' : '0.01';
  const taux = entreprise.exchangeRates.find((r) => r.currency === devise)?.rateToBase || 1;
  const optionsTaxeAchat = entreprise.taxRates.filter(
    (tx) => (tx.isActive !== false && tx.scope !== 'ventes') || tx.id === tauxTaxeId
  );
  const tauxTaxeIdEffectif = optionsTaxeAchat.some((tx) => tx.id === tauxTaxeId)
    ? tauxTaxeId
    : optionsTaxeAchat[0]?.id || '';
  const taxe = entreprise.taxRates.find((t) => t.id === tauxTaxeIdEffectif);

  const calc = calculerLigneDocument({
    quantity: 1,
    unitPriceCents: versCentimes(parseFloat(saisieMontant) || 0, devise),
    discountPercent: 0,
    taxRatePercent: taxe?.ratePercent || 0,
    isWithholding: taxe?.isWithholding,
  });

  // Simulation d'extraction OCR lors du dépôt d'une photo ou d'un PDF de reçu
  const gererDepotRecu = (fichier: File) => {
    const fournisseurSimule = entreprise.vendors[Math.floor(fichier.name.length) % entreprise.vendors.length];
    const montantSimule = 14_250;
    const devOcr = fournisseurSimule.currency || baseCurrency;
    setFournisseurId(fournisseurSimule.id);
    setCompteId(fournisseurSimule.defaultExpenseAccountId);
    const nomFichierCourt = fichier.name.replace(/\.[^.]+$/, '');
    const montantFmt = formaterMontant(versCentimes(montantSimule, devOcr), devOcr);
    setDescription(t('modalesTx.achat.ocrExtraitDefaut', { nom: nomFichierCourt }));
    setSaisieMontant(String(montantSimule));
    setStatutOcr(
      t('modalesTx.achat.ocrSucces', { fournisseur: fournisseurSimule.name, montant: montantFmt })
    );

    ajouterPieceJointe({
      id: identifiantSuivantMoteur('att'),
      fileName: fichier.name,
      fileType: fichier.type || 'application/pdf',
      sizeBytes: fichier.size,
      fiscalYear: entreprise.settings.fiscalYearLabel,
      uploadedAt: new Date().toISOString(),
      uploadedBy: dict.modalesTx.achat.utilisateurActuel,
      extractedVendor: fournisseurSimule.name,
      extractedDate: date,
      extractedAmountCents: versCentimes(montantSimule, devOcr),
    });
  };

  const gererSoumission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (calc.totalCents <= 0) {
      afficherNotification({ title: dict.erreurs.montantInvalide, variant: 'erreur' });
      return;
    }

    const doc: DocumentAchat = {
      id: identifiantSuivantMoteur('pur'),
      type: typeDoc,
      number: `${typeDoc === 'depense' ? 'DEP' : typeDoc === 'avoir_fournisseur' ? 'AVF' : 'FFR'}-${date.slice(0, 4)}-${String(entreprise.purchaseDocuments.length + 1).padStart(4, '0')}`,
      vendorId: fournisseurId,
      date,
      dueDate: echeance,
      currency: devise,
      exchangeRate: taux,
      bankAccountId: typeDoc === 'depense' ? compteBancaireId : undefined,
      lines: [
        {
          id: identifiantSuivantMoteur('pl'),
          description,
          quantity: 1,
          unitPriceCents: versCentimes(parseFloat(saisieMontant) || 0, devise),
          discountPercent: 0,
          taxRateId: tauxTaxeIdEffectif,
          accountId: compteId,
          subtotalCents: calc.subtotalCents,
          taxCents: calc.taxCents,
          totalCents: calc.totalCents,
        },
      ],
      subtotalCents: calc.subtotalCents,
      taxTotalCents: calc.taxCents,
      withholdingCents: calc.withholdingCents,
      totalCents: calc.totalCents,
      paidCents: typeDoc === 'depense' ? calc.totalCents : 0,
      status: typeDoc === 'depense' ? 'payée' : 'approuvée',
      isBillableToCustomer: estRefacturable,
      billableCustomerId: estRefacturable ? clientRefacturableId : undefined,
      createdAt: new Date().toISOString(),
    };

    const res = await enregistrerDocumentAchat(doc, true);
    if (res.ok) onClose();
  };

  const comptesCharges = entreprise.accounts.filter((a) => a.nature === 'charges' || a.type === 'stocks');

  return (
    <Modale
      open={true}
      onClose={onClose}
      title={
        typeDoc === 'depense'
          ? dict.modalesTx.achat.titreDepense
          : typeDoc === 'avoir_fournisseur'
            ? dict.modalesTx.achat.titreAvoir
            : dict.modalesTx.achat.titreFacture
      }
      subtitle={dict.modalesTx.achat.sousTitre}
      maxWidthClass="max-w-2xl"
    >
      <form onSubmit={gererSoumission} className="space-y-4">
        {docType !== 'depense' && (
          <div className="flex items-center gap-2 text-xs">
            <span className="font-semibold text-slate-500">{dict.modalesTx.achat.typePieceLabel}</span>
            <select
              value={typeDoc}
              onChange={(e) => setTypeDoc(e.target.value as TypeDocumentAchat)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-semibold"
            >
              <option value="facture_fournisseur">{dict.modalesTx.achat.typeFactureFournisseur}</option>
              <option value="avoir_fournisseur">{dict.modalesTx.achat.typeAvoirFournisseur}</option>
            </select>
          </div>
        )}
        {/* Zone capture de reçu */}
        <label className="block border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 rounded-xl p-4 text-center cursor-pointer transition-colors bg-slate-50/70 dark:bg-slate-950/60">
          <input
            type="file"
            accept="image/*,.pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) gererDepotRecu(f);
            }}
          />
          <FileUp className="w-5 h-5 mx-auto text-emerald-600 mb-1" />
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            {dict.modalesTx.achat.depotRecu}
          </div>
          {statutOcr && (
            <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
              <Sparkles className="w-3.5 h-3.5" /> {statutOcr}
            </div>
          )}
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.achat.fournisseurLabel}</label>
            <select
              value={fournisseurId}
              onChange={(e) => {
                setFournisseurId(e.target.value);
                const v = entreprise.vendors.find((x) => x.id === e.target.value);
                if (v) setCompteId(v.defaultExpenseAccountId);
              }}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {entreprise.vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.currency})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.achat.categorieComptable}</label>
            <select
              value={compteId}
              onChange={(e) => setCompteId(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {comptesCharges.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.achat.dateLabel}</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          {typeDoc === 'depense' ? (
            <div>
              <label className="block text-xs font-semibold mb-1">{dict.modalesTx.achat.payePar}</label>
              <select
                value={compteBancaireId}
                onChange={(e) => setCompteBancaireId(e.target.value)}
                className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {entreprise.bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold mb-1">{dict.modalesTx.achat.echeanceLabel}</label>
              <input
                type="date"
                value={echeance}
                onChange={(e) => setEcheance(e.target.value)}
                className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold mb-1">
              {t('modalesTx.achat.montantHtLabel', { devise })}
            </label>
            <input
              type="number"
              step={stepDevise}
              value={saisieMontant}
              onChange={(e) => setSaisieMontant(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.achat.taxeLabel}</label>
            <select
              value={tauxTaxeIdEffectif}
              onChange={(e) => setTauxTaxeId(e.target.value)}
              className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {optionsTaxeAchat.length === 0 ? (
                <option value="">0 %</option>
              ) : (
                optionsTaxeAchat.map((tx) => (
                  <option key={tx.id} value={tx.id}>
                    {tx.code} ({tx.ratePercent}%)
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1">{dict.modalesTx.achat.descriptionLabel}</label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={estRefacturable} onChange={(e) => setEstRefacturable(e.target.checked)} />
            <span>{dict.modalesTx.achat.refacturableLabel}</span>
            {estRefacturable && (
              <select
                value={clientRefacturableId}
                onChange={(e) => setClientRefacturableId(e.target.value)}
                className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {entreprise.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </label>
          <div className="font-bold font-mono tabular-nums text-sm">
            {t('modalesTx.achat.totalTtcLabel', { montant: formaterMontant(calc.totalCents, devise) })}
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <BoutonSecondaire onClick={onClose}>{dict.modalesTx.achat.annuler}</BoutonSecondaire>
          <BoutonPrincipal type="submit">{dict.modalesTx.achat.valider}</BoutonPrincipal>
        </div>
      </form>
    </Modale>
  );
}

// ----------------------------------------------------------------------------
// 4. FORMULAIRES RAPIDES : CLIENT, FOURNISSEUR, PRODUIT, ÉCRITURE, VIREMENT
// ----------------------------------------------------------------------------
export function ModaleNouveauClient({
  onClose,
  clientInitial,
}: {
  onClose: () => void;
  clientInitial?: Client | null;
}) {
  const { obtenirEntrepriseActive, enregistrerClient } = utiliserMagasinApplication();
  const { dict } = utiliserTraduction();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);
  const pack = obtenirPackPays(entreprise.settings.countryPackCode || entreprise.settings.countryCode);
  const taxIdLabel = entreprise.settings.taxIdLabel || pack.taxIdLabel;
  const defaultTaxId = resoudreTaxRateIdDisponible(entreprise.taxRates, undefined, 'achats');

  const [nom, setNom] = useState(clientInitial?.name || '');
  const [courriel, setCourriel] = useState(clientInitial?.email || '');
  const telInitial = decomposerTelephoneInitial(clientInitial?.phone, 'HT');
  const [telephone, setTelephone] = useState(telInitial.digits);
  const [paysTelephone, setPaysTelephone] = useState<CountryCode>(telInitial.country);
  const [adresse, setAdresse] = useState(clientInitial?.address || '');
  const [ville, setVille] = useState(clientInitial?.city ?? (entreprise.settings.city || ''));
  const [devise, setDevise] = useState<CodeDevise>(clientInitial?.currency || baseCurrency);
  const [segment, setSegment] = useState<ClientSegment>(clientInitial?.segment || 'RETAIL');
  const [nif, setNif] = useState(clientInitial?.nif || '');
  const [plafondCredit, setPlafondCredit] = useState(
    clientInitial?.creditLimitCents !== undefined && clientInitial?.creditLimitCents !== null
      ? String(depuisCentimes(clientInitial.creditLimitCents, baseCurrency))
      : ''
  );

  const gererSoumission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nom.trim()) return;
    let phoneFinal = '';
    if (telephone.trim()) {
      const tel = normaliserTelephoneE164(telephone, paysTelephone);
      if (tel.ok) {
        phoneFinal = tel.e164;
      } else if (clientInitial && telephone.trim() === (clientInitial.phone || '').trim()) {
        phoneFinal = telephone.trim();
      } else {
        return;
      }
    }
    const brutPlafond = plafondCredit.replace(',', '.').trim();
    const nbPlafond = brutPlafond ? Number(brutPlafond) : NaN;
    const creditLimitCents =
      brutPlafond && Number.isFinite(nbPlafond) && nbPlafond >= 0
        ? versCentimes(nbPlafond, baseCurrency)
        : undefined;
    const resultat = await enregistrerClient({
      ...(clientInitial || {}),
      id: clientInitial?.id || identifiantSuivantMoteur('cust'),
      code: clientInitial?.code || `CLI-${String(entreprise.customers.length + 1).padStart(3, '0')}`,
      name: nom.trim(),
      email: courriel.trim(),
      phone: phoneFinal,
      address: adresse.trim() || ville.trim(),
      city: ville.trim(),
      nif: nif.trim(),
      paymentTermsDays: clientInitial?.paymentTermsDays ?? 30,
      currency: devise,
      defaultTaxId: clientInitial?.defaultTaxId || defaultTaxId,
      category: clientInitial?.category || 'services',
      segment,
      loyaltyPoints: clientInitial?.loyaltyPoints ?? 0,
      creditLimitCents,
      isActive: clientInitial?.isActive !== undefined ? clientInitial.isActive : true,
      createdAt: clientInitial?.createdAt || todayIso,
    });
    if (resultat.ok) onClose();
  };

  return (
    <Modale
      open={true}
      onClose={onClose}
      title={clientInitial ? dict.modalesTx.client.titreModifier : dict.modalesTx.client.titre}
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={gererSoumission} className="space-y-3">
        <div>
          <label className="block text-xs font-semibold mb-1">{dict.modalesTx.client.nomReq}</label>
          <input required type="text" value={nom} onChange={(e) => setNom(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.client.courriel}</label>
            <input type="email" value={courriel} onChange={(e) => setCourriel(e.target.value)} placeholder={dict.modalesTx.client.courrielPlaceholder} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <ChampTelephoneInternational
              id="nouveau-client-telephone"
              label={dict.modalesTx.client.telephone}
              countryCode={paysTelephone}
              value={telephone}
              onChangeCountry={setPaysTelephone}
              onChangeValue={setTelephone}
            />
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">{dict.modalesTx.client.adresse}</label>
          <input type="text" value={adresse} onChange={(e) => setAdresse(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.client.ville}</label>
            <input type="text" value={ville} onChange={(e) => setVille(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.client.devise}</label>
            <select value={devise} onChange={(e) => setDevise(e.target.value as CodeDevise)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
              {listerDevises().map((d) => (
                <option key={d.code} value={d.code}>{d.code}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">{taxIdLabel}</label>
            <input type="text" value={nif} onChange={(e) => setNif(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">
              {dict.modalesTx.client.plafondCredit} ({baseCurrency})
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={plafondCredit}
              onChange={(e) => setPlafondCredit(e.target.value)}
              placeholder="0.00"
              className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <p className="mt-0.5 text-[10px] text-slate-400">{dict.modalesTx.client.plafondHint}</p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.client.segmentLabel}</label>
            <select
              value={segment}
              onChange={(e) => setSegment(e.target.value as ClientSegment)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="RETAIL">{dict.modalesTx.client.segments.RETAIL}</option>
              <option value="B2B">{dict.modalesTx.client.segments.B2B}</option>
              <option value="VIP">{dict.modalesTx.client.segments.VIP}</option>
            </select>
          </div>
          {clientInitial && (
            <div>
              <label className="block text-xs font-semibold mb-1">
                {dict.modalesTx.client.loyaltyPointsLabel}
              </label>
              <div className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-amber-700 dark:text-amber-300 font-semibold">
                {Number(clientInitial.loyaltyPoints || 0)} pts
              </div>
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <BoutonSecondaire onClick={onClose}>{dict.modalesTx.client.annuler}</BoutonSecondaire>
          <BoutonPrincipal type="submit">
            {clientInitial ? dict.modalesTx.client.enregistrer : dict.modalesTx.client.creer}
          </BoutonPrincipal>
        </div>
      </form>
    </Modale>
  );
}

function ModaleNouveauFournisseur({ onClose }: { onClose: () => void }) {
  const { obtenirEntrepriseActive, enregistrerFournisseur } = utiliserMagasinApplication();
  const { dict, langue } = utiliserTraduction();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);
  const defaultTaxId = resoudreTaxRateIdDisponible(entreprise.taxRates, undefined, 'ventes');
  const compteChargeInitial =
    entreprise.accounts.find((account) => account.nature === 'charges' && account.isActive)?.id ||
    entreprise.accounts.find((account) => account.nature === 'charges')?.id ||
    '';

  const [nom, setNom] = useState('');
  const [ville, setVille] = useState(entreprise.settings.city || '');
  const [devise, setDevise] = useState<CodeDevise>(baseCurrency);
  const [cptCharge, setCptCharge] = useState(compteChargeInitial);

  const gererSoumission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nom.trim()) return;
    const res = await enregistrerFournisseur({
      id: identifiantSuivantMoteur('vend'),
      code: `FRN-${String(entreprise.vendors.length + 1).padStart(3, '0')}`,
      name: nom.trim(),
      email: '',
      phone: '',
      address: ville.trim(),
      city: ville.trim(),
      paymentTermsDays: 30,
      currency: devise,
      defaultExpenseAccountId: cptCharge,
      defaultTaxId,
      subjectToWithholding: false,
      isActive: true,
      createdAt: todayIso,
    });
    if (res.ok) onClose();
  };

  return (
    <Modale open={true} onClose={onClose} title={dict.modalesTx.fournisseur.titre} maxWidthClass="max-w-lg">
      <form onSubmit={gererSoumission} className="space-y-3">
        <div>
          <label className="block text-xs font-semibold mb-1">{dict.modalesTx.fournisseur.nomReq}</label>
          <input required type="text" value={nom} onChange={(e) => setNom(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.fournisseur.ville}</label>
            <input type="text" value={ville} onChange={(e) => setVille(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.fournisseur.devise}</label>
            <select value={devise} onChange={(e) => setDevise(e.target.value as CodeDevise)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
              {listerDevises().map((d) => (
                <option key={d.code} value={d.code}>{libelleDeviseSelonLangue(d.code, langue)}</option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">{dict.modalesTx.fournisseur.compteChargeDefaut}</label>
          <select required value={cptCharge} onChange={(e) => setCptCharge(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
            <option value="">—</option>
            {entreprise.accounts.filter((a) => a.nature === 'charges').map((a) => (
              <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
            ))}
          </select>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <BoutonSecondaire onClick={onClose}>{dict.modalesTx.fournisseur.annuler}</BoutonSecondaire>
          <BoutonPrincipal type="submit">{dict.modalesTx.fournisseur.creer}</BoutonPrincipal>
        </div>
      </form>
    </Modale>
  );
}

export function ModaleProduit({
  produitInitial,
  codeBarresInitial,
  onProduitCree,
  onClose,
}: {
  produitInitial?: Produit | null;
  codeBarresInitial?: string;
  onProduitCree?: (produit: Produit) => void;
  onClose: () => void;
}) {
  const { obtenirEntrepriseActive, enregistrerProduit, currentUserRole } =
    utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const mp = dict.modalesTx.produit;
  const entreprise = obtenirEntrepriseActive();
  const [ongletActif, setOngletActif] = useState<'fiche' | 'recherche' | 'studio'>('fiche');
  const [produitChargeExistant, setProduitChargeExistant] = useState<Produit | null>(null);
  const [resetOngletsKey, setResetOngletsKey] = useState(0);
  const produitCible = produitInitial || produitChargeExistant;
  const estEdition = Boolean(produitCible);
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const baseStep = obtenirDecimalesDevise(baseCurrency) === 0 ? '1' : '0.01';
  const tauxUsdVersBase = useMemo(() => {
    if (baseCurrency === 'USD') return 1;
    const trouve = entreprise.exchangeRates.find((r) => r.currency === 'USD')?.rateToBase;
    if (trouve && Number.isFinite(trouve) && trouve > 0) return trouve;
    return baseCurrency === 'HTG' ? 133 : 1;
  }, [baseCurrency, entreprise.exchangeRates]);
  const defaultTaxId = resoudreTaxRateIdDisponible(
    entreprise.taxRates,
    produitInitial?.taxRateId,
    'achats'
  );
  const peutGenererCode =
    !currentUserRole ||
    ['Propriétaire', 'Administrateur', 'Comptable', 'Gestionnaire de ventes'].includes(
      currentUserRole
    );

  const skuAffiche = useMemo(() => {
    if (produitInitial?.sku) return produitInitial.sku;
    const existants = new Set(
      entreprise.products.map((p) => (p.sku || '').trim().toUpperCase())
    );
    let num = 100 + entreprise.products.length + 1;
    while (existants.has(`ART-${num}`)) {
      num += 1;
    }
    return `ART-${num}`;
  }, [produitInitial?.sku, entreprise.products]);

  const categoriesExistantes = useMemo(() => {
    const set = new Set<string>([mp.catEquipements, mp.catServices]);
    for (const p of entreprise.products) {
      const cat = (p.category || '').trim();
      if (cat) set.add(cat);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [entreprise.products, mp.catEquipements, mp.catServices]);

  const codeInitial = produitInitial?.barcode || codeBarresInitial || '';
  const codesSecondairesInitiaux = useMemo((): CodeBarreProduitItem[] => {
    if (!produitInitial?.barcodes || !Array.isArray(produitInitial.barcodes)) return [];
    const princ = normaliserCodeBarreStrict(produitInitial.barcode || '');
    return produitInitial.barcodes.filter(
      (b) => b.code && !b.principal && !codesBarresEquivalents(b.code, princ)
    );
  }, [produitInitial]);

  const [nom, setNom] = useState(produitInitial?.name || '');
  const [type, setType] = useState<'produit' | 'service' | 'lot'>(produitInitial?.type || 'produit');
  const [categorie, setCategorie] = useState(
    produitInitial?.category ||
      (produitInitial?.type === 'service' ? mp.catServices : mp.catEquipements)
  );
  const [categorieModifiee, setCategorieModifiee] = useState(Boolean(produitInitial?.category));
  const [codeBarres, setCodeBarres] = useState(codeInitial);
  const [typeCodeBarres, setTypeCodeBarres] = useState<TypeCodeBarre | ''>(
    produitInitial?.barcodeType || ''
  );
  const [sourceCodeBarres, setSourceCodeBarres] = useState<SourceCodeBarre>(
    deduireSourceCodeBarre(codeInitial, produitInitial?.barcodeSource)
  );
  const [generationEnCours, setGenerationEnCours] = useState(false);
  const [erreurGeneration, setErreurGeneration] = useState<string | null>(null);
  const [verifServeur, setVerifServeur] = useState<{
    enCours: boolean;
    doublon: { id: string; name: string; sku: string; code: string } | null;
    erreur: string | null;
  }>({ enCours: false, doublon: null, erreur: null });

  // Codes-barres secondaires (multi-codes par produit)
  const [codesSecondaires, setCodesSecondaires] = useState<CodeBarreProduitItem[]>(
    codesSecondairesInitiaux
  );
  const [afficherSecondaires, setAfficherSecondaires] = useState(
    codesSecondairesInitiaux.length > 0
  );
  const [nouveauSecondaire, setNouveauSecondaire] = useState('');
  const [typeSecondaire, setTypeSecondaire] = useState<TypeCodeBarre | ''>('');
  const [erreurSecondaire, setErreurSecondaire] = useState<string | null>(null);

  const [scanConfirme, setScanConfirme] = useState<string | null>(null);
  const [scannerCameraOuvert, setScannerCameraOuvert] = useState(false);
  const [continuerAjout, setContinuerAjout] = useState(false);
  const [enregistrementEnCours, setEnregistrementEnCours] = useState(false);
  const [dernierAjoute, setDernierAjoute] = useState<{ nom: string; total: number } | null>(null);
  const [prixVente, setPrixVente] = useState(
    produitInitial ? String(depuisCentimes(produitInitial.salePriceCents, baseCurrency)) : '15000'
  );
  const [prixAchat, setPrixAchat] = useState(
    produitInitial
      ? String(depuisCentimes(produitInitial.purchaseCostCents, baseCurrency))
      : '9000'
  );
  const [qteStock, setQteStock] = useState(
    produitInitial ? String(produitInitial.stockQty ?? 0) : '10'
  );
  const [marque, setMarque] = useState(produitInitial?.brand || '');
  const [imageUrl, setImageUrl] = useState(produitInitial?.imageUrl || '');
  const [nomFichierImage, setNomFichierImage] = useState('');
  const [erreurImage, setErreurImage] = useState<string | null>(null);
  const [erreurChargementApercu, setErreurChargementApercu] = useState(false);
  const [rechercheRelatifs, setRechercheRelatifs] = useState<{
    ouvert: boolean;
    enCours: boolean;
    queryUsed: string;
    externalLookupOk: boolean;
    erreur: string | null;
    suggestions: Array<{
      id: string;
      name: string;
      brand?: string;
      category?: string;
      imageUrl?: string;
      barcode?: string;
      sku?: string;
      source: 'catalogue' | 'openfoodfacts';
      alreadyInCatalog: boolean;
    }>;
  }>({
    ouvert: false,
    enCours: false,
    queryUsed: '',
    externalLookupOk: true,
    erreur: null,
    suggestions: [],
  });
  const [suggestionAppliquee, setSuggestionAppliquee] = useState<{
    name: string;
    alreadyInCatalog: boolean;
    sku?: string;
  } | null>(null);
  const [imagesSuggestionEnErreur, setImagesSuggestionEnErreur] = useState<Record<string, boolean>>({});
  const [seuilReappro, setSeuilReappro] = useState(
    produitInitial ? String(produitInitial.reorderPoint ?? 5) : '5'
  );
  const [trackBatches, setTrackBatches] = useState(Boolean(produitInitial?.trackBatches));
  const [trackSerials, setTrackSerials] = useState(Boolean(produitInitial?.trackSerials));
  const inputImageRef = useRef<HTMLInputElement | null>(null);
  const [variantes, setVariantes] = useState<
    Array<{
      id: string;
      label: string;
      sku: string;
      barcode: string;
      salePrice: string;
      stockQty: string;
      isActive: boolean;
    }>
  >(() =>
    Array.isArray(produitInitial?.variants)
      ? produitInitial.variants.map((v) => ({
          id: v.id,
          label: v.label,
          sku: v.sku,
          barcode: v.barcode || '',
          salePrice:
            v.salePriceCents !== undefined && v.salePriceCents !== null
              ? String(depuisCentimes(v.salePriceCents, baseCurrency))
              : '',
          stockQty: String(v.stockQty ?? 0),
          isActive: v.isActive !== false,
        }))
      : []
  );
  const [afficherVariantes, setAfficherVariantes] = useState(
    Boolean(produitInitial?.variants && produitInitial.variants.length > 0)
  );
  const ve = dict.pos.variantesEditor;

  const champNomRef = useRef<HTMLInputElement | null>(null);
  const champCodeBarresRef = useRef<HTMLInputElement | null>(null);
  const timerScanRef = useRef<number | null>(null);
  const reqVerifIdRef = useRef(0);
  const tamponUsbRef = useRef<{ chars: string; lastTs: number }>({ chars: '', lastTs: 0 });
  const nomRef = useRef(nom);
  useEffect(() => {
    nomRef.current = nom;
  }, [nom]);

  useEffect(() => {
    return () => {
      if (timerScanRef.current) window.clearTimeout(timerScanRef.current);
    };
  }, []);

  const validationCode = useMemo(
    () => validerEtNormaliserCodeBarre(codeBarres, typeCodeBarres || null, sourceCodeBarres),
    [codeBarres, typeCodeBarres, sourceCodeBarres]
  );

  const codeBarresNormalise = validationCode.code;

  const produitDoublonLocal = useMemo(() => {
    if (!codeBarresNormalise) return null;
    return (
      entreprise.products.find(
        (p) => p.id !== produitCible?.id && produitPossedeCodeBarre(p, codeBarresNormalise)
      ) || null
    );
  }, [codeBarresNormalise, entreprise.products, produitCible?.id]);

  const doublonNomLocal = useMemo(() => {
    const nomNorm = normaliserNomComparaisonProduit(nom);
    if (!nomNorm || nomNorm.length < 3) return null;
    return (
      entreprise.products.find(
        (p) => p.id !== produitCible?.id && normaliserNomComparaisonProduit(p.name) === nomNorm
      ) || null
    );
  }, [nom, entreprise.products, produitCible?.id]);

  const doublonInterneSecondaire = useMemo(() => {
    if (!codeBarresNormalise) return false;
    return codesSecondaires.some((s) => codesBarresEquivalents(s.code, codeBarresNormalise));
  }, [codeBarresNormalise, codesSecondaires]);

  // Vérification serveur temps réel avec debounce 300ms (anti-requête obsolète)
  useEffect(() => {
    const brut = codeBarres.trim();
    if (!brut || !validationCode.valide || produitDoublonLocal) {
      reqVerifIdRef.current += 1;
      setVerifServeur({ enCours: false, doublon: null, erreur: null });
      return;
    }
    const idCourant = ++reqVerifIdRef.current;
    setVerifServeur((prev) => ({ ...prev, enCours: true }));
    const timer = window.setTimeout(async () => {
      const res = await clientApi.verifierDoublonCodeBarre({
        code: validationCode.code,
        type: typeCodeBarres || null,
        exclureProduitId: produitCible?.id || null,
      });
      if (idCourant !== reqVerifIdRef.current) return;
      if (!res.ok) {
        setVerifServeur({ enCours: false, doublon: null, erreur: null });
        return;
      }
      setVerifServeur({
        enCours: false,
        doublon: res.existe ? res.doublon : null,
        erreur: !res.valide ? res.erreur : null,
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [codeBarres, typeCodeBarres, validationCode.valide, validationCode.code, produitDoublonLocal, produitCible?.id]);

  const doublonActif = produitDoublonLocal
    ? { id: produitDoublonLocal.id, name: produitDoublonLocal.name, sku: produitDoublonLocal.sku }
    : verifServeur.doublon;

  const erreurCodeBarres = useMemo(() => {
    if (erreurGeneration) return erreurGeneration;
    if (!codeBarres.trim()) return null;
    if (!validationCode.valide && validationCode.erreur) return validationCode.erreur;
    if (verifServeur.erreur) return verifServeur.erreur;
    if (doublonInterneSecondaire) {
      return 'Ce code-barres figure déjà dans la liste des codes secondaires de ce produit.';
    }
    if (doublonActif) {
      return `Code-barres déjà utilisé par « ${doublonActif.name} » (${doublonActif.sku}).`;
    }
    return null;
  }, [
    erreurGeneration,
    codeBarres,
    validationCode.valide,
    validationCode.erreur,
    verifServeur.erreur,
    doublonInterneSecondaire,
    doublonActif,
  ]);

  const appliquerCodeBarresScanne = (brut: string) => {
    const res = validerEtNormaliserCodeBarre(brut, typeCodeBarres || null, 'FABRICANT');
    const propre = res.valide && res.code ? res.code : normaliserCodeBarreStrict(brut, typeCodeBarres || null);
    setErreurGeneration(null);
    setCodeBarres(propre);
    setSourceCodeBarres(deduireSourceCodeBarre(propre));
    if (!propre) return;
    const doublon = entreprise.products.find(
      (p) => p.id !== produitCible?.id && produitPossedeCodeBarre(p, propre)
    );
    jouerBipScanner(res.valide && !doublon);
    setScanConfirme(propre);
    if (timerScanRef.current) window.clearTimeout(timerScanRef.current);
    timerScanRef.current = window.setTimeout(() => setScanConfirme(null), 2800);
    if (!nomRef.current.trim()) {
      window.setTimeout(() => champNomRef.current?.focus(), 60);
    }
  };

  const genererAutomatiquement = async () => {
    if (generationEnCours || codeBarres.trim() || typeCodeBarres === 'ISBN13') return;
    setGenerationEnCours(true);
    setErreurGeneration(null);
    try {
      const formatCible = typeCodeBarres || undefined;
      const res = await clientApi.genererCodeBarreProduit({ type: formatCible });
      if (!res.ok || !res.code) {
        setErreurGeneration(res.error || 'Impossible de générer un code-barres pour le moment.');
        jouerBipScanner(false);
        return;
      }
      setCodeBarres(res.code);
      setTypeCodeBarres(res.type || formatCible || 'EAN13');
      setSourceCodeBarres('GENERE');
      setScanConfirme(res.code);
      jouerBipScanner(true);
      if (timerScanRef.current) window.clearTimeout(timerScanRef.current);
      timerScanRef.current = window.setTimeout(() => setScanConfirme(null), 2800);
    } finally {
      setGenerationEnCours(false);
    }
  };

  const ajouterCodeSecondaire = () => {
    const brut = nouveauSecondaire.trim();
    if (!brut) return;
    const res = validerEtNormaliserCodeBarre(brut, typeSecondaire || null);
    if (!res.valide || !res.code || !res.type) {
      setErreurSecondaire(res.erreur || 'Code-barres secondaire invalide.');
      return;
    }
    if (
      (codeBarresNormalise && codesBarresEquivalents(codeBarresNormalise, res.code)) ||
      codesSecondaires.some((s) => codesBarresEquivalents(s.code, res.code))
    ) {
      setErreurSecondaire(`Le code « ${res.code} » est déjà associé à ce produit.`);
      return;
    }
    const conflit = entreprise.products.find(
      (p) => p.id !== produitCible?.id && produitPossedeCodeBarre(p, res.code)
    );
    if (conflit) {
      setErreurSecondaire(
        `Le code « ${res.code} » est déjà attribué à « ${conflit.name} » (${conflit.sku}).`
      );
      return;
    }
    setCodesSecondaires((prev) => [
      ...prev,
      {
        code: res.code,
        type: res.type!,
        source: res.source,
        principal: false,
        createdAt: new Date().toISOString(),
      },
    ]);
    setNouveauSecondaire('');
    setTypeSecondaire('');
    setErreurSecondaire(null);
  };

  const promouvoirSecondaire = (index: number) => {
    const cible = codesSecondaires[index];
    if (!cible) return;
    const autres = codesSecondaires.filter((_, i) => i !== index);
    if (codeBarresNormalise && validationCode.valide && validationCode.type) {
      autres.unshift({
        code: codeBarresNormalise,
        type: validationCode.type,
        source: sourceCodeBarres,
        principal: false,
        createdAt: new Date().toISOString(),
      });
    }
    setCodeBarres(cible.code);
    setTypeCodeBarres(cible.type);
    setSourceCodeBarres(cible.source);
    setCodesSecondaires(autres);
    setErreurGeneration(null);
  };

  // Capture automatique d'une douchette USB même sans avoir cliqué dans le champ code-barres
  useEffect(() => {
    if (scannerCameraOuvert || ongletActif !== 'fiche') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const cible = e.target as HTMLElement | null;
      const tag = cible?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || cible?.isContentEditable) {
        return;
      }
      const maintenant = Date.now();
      if (e.key === 'Enter' && tamponUsbRef.current.chars.length >= 4) {
        e.preventDefault();
        const code = tamponUsbRef.current.chars;
        tamponUsbRef.current = { chars: '', lastTs: 0 };
        appliquerCodeBarresScanne(code);
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (maintenant - tamponUsbRef.current.lastTs > 80) {
          tamponUsbRef.current = { chars: e.key, lastTs: maintenant };
        } else {
          tamponUsbRef.current = {
            chars: tamponUsbRef.current.chars + e.key,
            lastTs: maintenant,
          };
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const gererChangementType = (nouveauType: 'produit' | 'service' | 'lot') => {
    setType(nouveauType);
    if (!categorieModifiee && !estEdition) {
      setCategorie(nouveauType === 'service' ? mp.catServices : mp.catEquipements);
    }
  };

  const gererToucheCodeBarres = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    // Empêche la douchette USB (qui termine par Entrée) de soumettre le formulaire
    e.preventDefault();
    e.stopPropagation();
    appliquerCodeBarresScanne(e.currentTarget.value);
  };

  const soumissionBloquee =
    enregistrementEnCours ||
    generationEnCours ||
    !nom.trim() ||
    Boolean(erreurCodeBarres) ||
    verifServeur.enCours;

  const gererSoumission = async (e: React.FormEvent) => {
    e.preventDefault();
    const nomPropre = nom.trim();
    if (!nomPropre || enregistrementEnCours || erreurCodeBarres) return;
    const estService = type === 'service';
    const categorieFinale =
      categorie.trim() || (estService ? mp.catServices : mp.catEquipements);

    const barcodeFinal = codeBarresNormalise || undefined;
    const typeFinal: TypeCodeBarre | undefined = barcodeFinal
      ? validationCode.type || (typeCodeBarres || 'CODE128')
      : undefined;
    const sourceFinale: SourceCodeBarre | undefined = barcodeFinal ? sourceCodeBarres : undefined;

    const codesSecondairesFinaux: CodeBarreProduitItem[] = [];
    for (const sec of codesSecondaires) {
      if (!barcodeFinal || !codesBarresEquivalents(sec.code, barcodeFinal)) {
        codesSecondairesFinaux.push({ ...sec, principal: false });
      }
    }

    const variantesValides: VarianteProduit[] = [];
    const codesVarsVus = new Set<string>();
    if (barcodeFinal) {
      codesVarsVus.add(barcodeFinal.toUpperCase());
    }
    for (const sec of codesSecondairesFinaux) {
      if (sec.code) codesVarsVus.add(sec.code.toUpperCase());
    }
    for (let vi = 0; vi < variantes.length; vi += 1) {
      const vr = variantes[vi];
      const lbl = vr.label.trim();
      if (!lbl) continue;
      const skuVar = vr.sku.trim() || `${skuAffiche}-V${vi + 1}`;
      let cbVarFinal: string | undefined;
      let cbVarType: TypeCodeBarre | undefined;
      let cbVarSource: SourceCodeBarre | undefined;
      if (vr.barcode.trim()) {
        const resCbV = validerEtNormaliserCodeBarre(vr.barcode.trim(), null, deduireSourceCodeBarre(vr.barcode.trim()));
        if (!resCbV.valide || !resCbV.code) {
          return;
        }
        const conflitCat = entreprise.products.find(
          (p) => p.id !== produitCible?.id && produitPossedeCodeBarre(p, resCbV.code)
        );
        if (conflitCat || codesVarsVus.has(resCbV.code.toUpperCase())) {
          return;
        }
        codesVarsVus.add(resCbV.code.toUpperCase());
        cbVarFinal = resCbV.code;
        cbVarType = resCbV.type || 'CODE128';
        cbVarSource = resCbV.source;
      }
      const prixVarVal = Number(vr.salePrice.replace(',', '.').trim());
      const qteVarVal = Number(vr.stockQty.replace(',', '.').trim());
      variantesValides.push({
        id: vr.id,
        sku: skuVar,
        label: lbl,
        ...(cbVarFinal
          ? { barcode: cbVarFinal, barcodeType: cbVarType, barcodeSource: cbVarSource }
          : {}),
        ...(vr.salePrice.trim() && Number.isFinite(prixVarVal) && prixVarVal >= 0
          ? { salePriceCents: versCentimes(prixVarVal, baseCurrency) }
          : {}),
        stockQty: estService ? 0 : Number.isFinite(qteVarVal) ? qteVarVal : 0,
        isActive: vr.isActive !== false,
      });
    }

    const stockTotalVariantes =
      !estService && variantesValides.length > 0
        ? variantesValides.reduce((acc, v) => acc + (Number(v.stockQty) || 0), 0)
        : null;

    const urlImagePropre = nettoyerUrlImageProduit(imageUrl);
    if (imageUrl.trim() && !urlImagePropre) {
      setErreurImage(mp.imageInvalidError);
      return;
    }

    const objetProduit: Produit = {
      id: produitCible?.id || identifiantSuivantMoteur('prod'),
      sku: produitCible?.sku || skuAffiche,
      barcode: barcodeFinal,
      barcodeType: typeFinal,
      barcodeSource: sourceFinale,
      barcodes: codesSecondairesFinaux.length > 0 ? codesSecondairesFinaux : undefined,
      variants: variantesValides.length > 0 ? variantesValides : undefined,
      name: nomPropre,
      description: produitCible?.description || mp.descriptionDefaut,
      type,
      category: categorieFinale,
      brand: marque.trim() || undefined,
      imageUrl: urlImagePropre || undefined,
      unit:
        produitCible?.unit ||
        (estService ? mp.unitePrestation : mp.unitePiece),
      salePriceCents: versCentimes(parseFloat(prixVente) || 0, baseCurrency),
      purchaseCostCents: estService ? 0 : versCentimes(parseFloat(prixAchat) || 0, baseCurrency),
      taxRateId: produitCible?.taxRateId || defaultTaxId,
      salesAccountId:
        produitCible?.salesAccountId || (estService ? 'acc_4120' : 'acc_4100'),
      cogsAccountId: produitCible?.cogsAccountId || 'acc_5100',
      inventoryAccountId: produitCible?.inventoryAccountId || 'acc_1300',
      trackInventory: !estService,
      trackBatches: !estService && trackBatches,
      trackSerials: !estService && trackSerials,
      stockQty:
        stockTotalVariantes !== null
          ? stockTotalVariantes
          : estService
            ? 0
            : Number.isFinite(Number(qteStock))
              ? Number(qteStock)
              : 0,
      reservedQty: produitCible?.reservedQty,
      reservedByWarehouse: produitCible?.reservedByWarehouse,
      stockByWarehouse: produitCible?.stockByWarehouse,
      reorderPoint: estService ? 0 : Math.max(0, Number(seuilReappro) || 0),
      isActive: produitCible?.isActive !== false,
    };

    setEnregistrementEnCours(true);
    try {
      const resultat = await enregistrerProduit(objetProduit);
      if (!resultat.ok) return;
      onProduitCree?.(resultat.product || objetProduit);

      if (!estEdition && continuerAjout && !onProduitCree) {
        setDernierAjoute((prev) => ({ nom: nomPropre, total: (prev?.total || 0) + 1 }));
        setNom('');
        setMarque('');
        setImageUrl('');
        setNomFichierImage('');
        setErreurImage(null);
        setErreurChargementApercu(false);
        setSuggestionAppliquee(null);
        setImagesSuggestionEnErreur({});
        setRechercheRelatifs({
          ouvert: false,
          enCours: false,
          queryUsed: '',
          externalLookupOk: true,
          erreur: null,
          suggestions: [],
        });
        setTrackBatches(false);
        setTrackSerials(false);
        setCodeBarres('');
        setTypeCodeBarres('');
        setSourceCodeBarres('FABRICANT');
        setCodesSecondaires([]);
        setAfficherSecondaires(false);
        setNouveauSecondaire('');
        setVariantes([]);
        setAfficherVariantes(false);
        setErreurGeneration(null);
        setErreurSecondaire(null);
        setScanConfirme(null);
        setPrixVente('');
        setPrixAchat('');
        setQteStock(estService ? '0' : '');
        setOngletActif('fiche');
        setResetOngletsKey((k) => k + 1);
        window.setTimeout(() => champNomRef.current?.focus(), 40);
      } else {
        onClose();
      }
    } finally {
      setEnregistrementEnCours(false);
    }
  };

  const imageUrlApercu = useMemo(() => nettoyerUrlImageProduit(imageUrl), [imageUrl]);

  useEffect(() => {
    setErreurChargementApercu(false);
  }, [imageUrlApercu]);

  const lancerRechercheProduitsRelatifs = async () => {
    const queryTxt = nom.trim();
    const marqueTxt = marque.trim();
    const bcTxt = codeBarresNormalise || codeBarres.trim();
    const urlExterne =
      imageUrlApercu && /^https?:\/\//i.test(imageUrlApercu) ? imageUrlApercu : '';

    if (!queryTxt && !bcTxt && !urlExterne && !nomFichierImage) {
      setRechercheRelatifs({
        ouvert: true,
        enCours: false,
        queryUsed: '',
        externalLookupOk: true,
        erreur: mp.enrichirVideHint,
        suggestions: [],
      });
      return;
    }

    setSuggestionAppliquee(null);
    setImagesSuggestionEnErreur({});
    setRechercheRelatifs((prev) => ({
      ...prev,
      ouvert: true,
      enCours: true,
      erreur: null,
    }));

    const res = await clientApi.rechercherProduitsRelatifs({
      query: queryTxt || undefined,
      barcode: bcTxt || undefined,
      brand: marqueTxt || undefined,
      imageUrl: urlExterne || undefined,
      imageFileName: nomFichierImage || undefined,
      exclureProduitId: produitCible?.id || null,
    });

    if (res.ok) {
      setRechercheRelatifs({
        ouvert: true,
        enCours: false,
        queryUsed: res.queryUsed || queryTxt || bcTxt || nomFichierImage,
        externalLookupOk: res.externalLookupOk,
        erreur: null,
        suggestions: res.suggestions,
      });
      return;
    }

    // Repli local sur le catalogue de l'entreprise si la requête échoue
    const normaliser = (val: string) =>
      val
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    const termes = normaliser([queryTxt, marqueTxt, nomFichierImage.replace(/\.[a-z0-9]+$/i, '')].filter(Boolean).join(' '))
      .split(' ')
      .filter((tok) => tok.length >= 2);
    const locales = entreprise.products
      .filter((p) => {
        if (p.id === produitCible?.id) return false;
        if (bcTxt && produitPossedeCodeBarre(p, bcTxt)) return true;
        const foin = normaliser([p.name, p.brand || '', p.category || '', p.sku].join(' '));
        return termes.length > 0 && termes.some((tok) => foin.includes(tok));
      })
      .slice(0, 8)
      .map((p) => ({
        id: p.id,
        name: p.name,
        brand: p.brand,
        category: p.category,
        imageUrl: nettoyerUrlImageProduit(p.imageUrl) || undefined,
        barcode: p.barcode,
        sku: p.sku,
        source: 'catalogue' as const,
        alreadyInCatalog: true,
      }));

    setRechercheRelatifs({
      ouvert: true,
      enCours: false,
      queryUsed: queryTxt || bcTxt || nomFichierImage,
      externalLookupOk: false,
      erreur: locales.length > 0 ? null : res.error || null,
      suggestions: locales,
    });
  };

  const appliquerSuggestionProduit = (item: {
    id: string;
    name: string;
    brand?: string;
    category?: string;
    imageUrl?: string;
    barcode?: string;
    sku?: string;
    source: 'catalogue' | 'openfoodfacts';
    alreadyInCatalog: boolean;
  }) => {
    setNom(item.name);
    if (item.brand) setMarque(item.brand);
    if (item.category) {
      setCategorie(item.category);
      setCategorieModifiee(true);
    }
    if (item.imageUrl) {
      const propre = nettoyerUrlImageProduit(item.imageUrl);
      if (propre) {
        setImageUrl(propre);
        setErreurImage(null);
        setErreurChargementApercu(false);
        setNomFichierImage('');
      }
    }
    if (item.barcode && !item.alreadyInCatalog) {
      const val = validerEtNormaliserCodeBarre(item.barcode, null, 'FABRICANT');
      if (val.valide && val.code) {
        setCodeBarres(val.code);
        setTypeCodeBarres(val.type || '');
        setSourceCodeBarres('FABRICANT');
      }
    }
    setSuggestionAppliquee({
      name: item.name,
      alreadyInCatalog: item.alreadyInCatalog,
      sku: item.sku,
    });
    setRechercheRelatifs((prev) => ({ ...prev, ouvert: false }));
  };

  const gererFichierImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/') || /svg/i.test(file.type)) {
      setErreurImage(mp.imageInvalidError);
      return;
    }
    const nomFichier = file.name || '';
    const reader = new FileReader();
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) {
        setErreurImage(mp.imageInvalidError);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxSide = 360;
        const ratio = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * ratio));
        const h = Math.max(1, Math.round(img.height * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx2d = canvas.getContext('2d');
        if (!ctx2d) {
          setErreurImage(mp.imageInvalidError);
          return;
        }
        ctx2d.drawImage(img, 0, 0, w, h);
        const compressed = canvas.toDataURL('image/jpeg', 0.82);
        const propre = nettoyerUrlImageProduit(compressed);
        if (!propre) {
          setErreurImage(mp.imageInvalidError);
          return;
        }
        setErreurImage(null);
        setErreurChargementApercu(false);
        setNomFichierImage(nomFichier);
        setImageUrl(propre);
      };
      img.onerror = () => setErreurImage(mp.imageInvalidError);
      img.src = src;
    };
    reader.onerror = () => setErreurImage(mp.imageInvalidError);
    reader.readAsDataURL(file);
  };

  const datalistId = 'clairlivre-categories-produits';
  const cbInputId = 'clairlivre-produit-barcode-input';
  const cbErrorId = 'clairlivre-produit-barcode-error';
  const cbHelpId = 'clairlivre-produit-barcode-help';
  const prixFormateApercu = formaterMontant(
    versCentimes(parseFloat(prixVente) || 0, baseCurrency),
    baseCurrency
  );

  const chargerProduitExistantDansFiche = (p: Produit) => {
    setProduitChargeExistant(p);
    setNom(p.name || '');
    setType(p.type || 'produit');
    setCategorie(p.category || (p.type === 'service' ? mp.catServices : mp.catEquipements));
    setCategorieModifiee(Boolean(p.category));
    setCodeBarres(p.barcode || '');
    setTypeCodeBarres(p.barcodeType || '');
    setSourceCodeBarres(deduireSourceCodeBarre(p.barcode || '', p.barcodeSource));
    setPrixVente(String(depuisCentimes(p.salePriceCents, baseCurrency)));
    setPrixAchat(String(depuisCentimes(p.purchaseCostCents, baseCurrency)));
    setQteStock(String(p.stockQty ?? 0));
    setMarque(p.brand || '');
    setImageUrl(p.imageUrl || '');
    setNomFichierImage('');
    setErreurImage(null);
    setErreurChargementApercu(false);
    setSeuilReappro(String(p.reorderPoint ?? 5));
    setTrackBatches(Boolean(p.trackBatches));
    setTrackSerials(Boolean(p.trackSerials));
    setErreurGeneration(null);
    setSuggestionAppliquee({ name: p.name, alreadyInCatalog: true, sku: p.sku });
    setOngletActif('fiche');
  };

  const appliquerFicheEnLigne = (item: ResultatProduitEnLigne, prixBaseEstime?: number) => {
    setProduitChargeExistant(null);
    setNom(item.name);
    if (item.brand) setMarque(item.brand);
    if (item.category) {
      setCategorie(item.category);
      setCategorieModifiee(true);
    }
    if (item.imageUrl) {
      const propre = nettoyerUrlImageProduit(item.imageUrl);
      if (propre) {
        setImageUrl(propre);
        setErreurImage(null);
        setErreurChargementApercu(false);
        setNomFichierImage('');
      }
    }
    if (item.barcode) {
      const typeMappe = mapperFormatEnLigneVersType(item.barcodeFormat);
      const val = validerEtNormaliserCodeBarre(item.barcode, typeMappe || null, 'FABRICANT');
      if (val.valide && val.code) {
        setCodeBarres(val.code);
        setTypeCodeBarres(val.type || typeMappe);
      } else {
        // Repli automatique sur CODE128 si la clé de contrôle GS1 du code externe est invalide (ex. DummyJSON)
        const valLibre = validerEtNormaliserCodeBarre(item.barcode, 'CODE128', 'FABRICANT');
        setCodeBarres(valLibre.valide && valLibre.code ? valLibre.code : item.barcode);
        setTypeCodeBarres('CODE128');
      }
      setSourceCodeBarres('FABRICANT');
      setErreurGeneration(null);
    }
    if (prixBaseEstime !== undefined && prixBaseEstime > 0) {
      setPrixVente(String(prixBaseEstime));
    }
    setSuggestionAppliquee({ name: item.name, alreadyInCatalog: false });
    setOngletActif('fiche');
  };

  const appliquerCodeDepuisStudio = (payload: {
    code: string;
    typeBackend: TypeCodeBarre;
    titreEtiquette: string;
  }) => {
    setCodeBarres(payload.code);
    setTypeCodeBarres(payload.typeBackend);
    setSourceCodeBarres('GENERE');
    setErreurGeneration(null);
    if (payload.titreEtiquette && !nom.trim()) {
      setNom(payload.titreEtiquette);
    }
    setScanConfirme(payload.code);
    if (timerScanRef.current) window.clearTimeout(timerScanRef.current);
    timerScanRef.current = window.setTimeout(() => setScanConfirme(null), 2800);
    setOngletActif('fiche');
  };

  return (
    <Modale
      open={true}
      onClose={onClose}
      title={estEdition ? mp.titreModifier : mp.titre}
      maxWidthClass="max-w-4xl"
    >
      {/* Barre d'onglets sobre (palette émeraude / ardoise unifiée) */}
      <div
        role="tablist"
        aria-label="Sections de la fiche produit"
        className="mb-4 grid grid-cols-3 gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1"
      >
        {(
          [
            { id: 'fiche', label: 'Fiche produit', icon: Package },
            { id: 'recherche', label: 'Recherche en ligne', icon: Search },
            { id: 'studio', label: 'Studio code-barres', icon: ScanBarcode },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const actif = ongletActif === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={actif}
              onClick={() => setOngletActif(id)}
              className={`inline-flex items-center justify-center gap-1.5 px-2 sm:px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                actif
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800/70'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </div>

      {ongletActif === 'recherche' && (
        <OngletRechercheProduitEnLigne
          key={`rech-${resetOngletsKey}`}
          produitsExistants={entreprise.products}
          produitExcluId={produitCible?.id}
          baseCurrency={baseCurrency}
          tauxUsdVersBase={tauxUsdVersBase}
          onUtiliserFiche={appliquerFicheEnLigne}
          onChargerExistant={chargerProduitExistantDansFiche}
        />
      )}

      {ongletActif === 'studio' && (
        <OngletStudioCodeBarres
          key={`studio-${resetOngletsKey}`}
          nomProduit={nom}
          prixVente={prixVente}
          codeBarresActuel={codeBarres}
          baseCurrency={baseCurrency}
          onAppliquerCode={appliquerCodeDepuisStudio}
        />
      )}

      <form
        onSubmit={gererSoumission}
        className={ongletActif === 'fiche' ? 'space-y-3.5' : 'hidden'}
      >
        {produitChargeExistant && !produitInitial && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-300">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                Fiche existante chargée : <strong>{produitChargeExistant.name}</strong> (
                <span className="font-mono tabular-nums">{produitChargeExistant.sku}</span>)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setProduitChargeExistant(null)}
              className="text-[11px] font-semibold underline hover:text-emerald-900 dark:hover:text-emerald-200 cursor-pointer"
            >
              Créer plutôt un nouveau produit
            </button>
          </div>
        )}
        {!produitChargeExistant && doublonNomLocal && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-800 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Un article nommé « <strong>{doublonNomLocal.name}</strong> » existe déjà (stock :{' '}
                <span className="font-mono tabular-nums">{doublonNomLocal.stockQty ?? 0}</span>).
              </span>
            </div>
            <button
              type="button"
              onClick={() => chargerProduitExistantDansFiche(doublonNomLocal)}
              className="text-[11px] font-semibold underline hover:text-amber-900 dark:hover:text-amber-100 cursor-pointer"
            >
              Charger l&apos;existant
            </button>
          </div>
        )}
        {!estEdition && dernierAjoute && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs font-medium text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              {t('modalesTx.produit.ajouteSuccesSerie', {
                nom: dernierAjoute.nom,
                nb: dernierAjoute.total,
              })}
            </span>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <label htmlFor="clairlivre-produit-nom" className="block text-xs font-semibold mb-1">
              {mp.designationReq}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="clairlivre-produit-nom"
                ref={champNomRef}
                required
                type="text"
                maxLength={500}
                value={nom}
                onChange={(e) => setNom(e.target.value)}
                className="flex-1 min-w-0 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="button"
                disabled={rechercheRelatifs.enCours}
                onClick={() => void lancerRechercheProduitsRelatifs()}
                title={mp.enrichirBtn}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-emerald-600/25 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {rechercheRelatifs.enCours ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Search className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="hidden sm:inline">
                  {rechercheRelatifs.enCours ? mp.enrichirEnCours : mp.enrichirBtn}
                </span>
                <span className="sm:hidden">
                  {rechercheRelatifs.enCours ? mp.enrichirEnCours : mp.enrichirBtnCourt}
                </span>
              </button>
            </div>
          </div>
          <div>
            <label htmlFor="clairlivre-produit-type" className="block text-xs font-semibold mb-1">
              {mp.typeLabel}
            </label>
            <select
              id="clairlivre-produit-type"
              value={type}
              onChange={(e) => gererChangementType(e.target.value as typeof type)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="produit">{mp.types.produit}</option>
              <option value="service">{mp.types.service}</option>
              <option value="lot">{mp.types.lot}</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">{mp.codeSystemeLabel}</label>
            <div className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 select-all">
              {skuAffiche}
            </div>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="clairlivre-produit-cat" className="block text-xs font-semibold mb-1">
              {mp.categorieLabel}
            </label>
            <input
              id="clairlivre-produit-cat"
              type="text"
              list={datalistId}
              value={categorie}
              onChange={(e) => {
                setCategorie(e.target.value);
                setCategorieModifiee(true);
              }}
              placeholder={mp.categoriePlaceholder}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <datalist id={datalistId}>
              {categoriesExistantes.map((cat) => (
                <option key={cat} value={cat} />
              ))}
            </datalist>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
          <div>
            <label htmlFor="clairlivre-produit-marque" className="block text-xs font-semibold mb-1">
              {mp.marqueLabel}
            </label>
            <input
              id="clairlivre-produit-marque"
              type="text"
              value={marque}
              onChange={(e) => setMarque(e.target.value)}
              placeholder={mp.marquePlaceholder}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="clairlivre-produit-img" className="block text-xs font-semibold mb-1">
              {mp.imageUrlLabel}
            </label>
            <div className="flex items-center gap-3">
              {/* Zone d'aperçu carrée 64x64 permanente */}
              <div
                className={`w-16 h-16 rounded-xl border shrink-0 overflow-hidden flex items-center justify-center ${
                  imageUrlApercu && !erreurChargementApercu
                    ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                    : erreurChargementApercu
                      ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-500'
                      : 'border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-slate-400'
                }`}
              >
                {imageUrlApercu && !erreurChargementApercu ? (
                  <img
                    src={imageUrlApercu}
                    alt={nom || skuAffiche}
                    referrerPolicy="no-referrer"
                    onError={() => setErreurChargementApercu(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center gap-0.5 px-1 text-center">
                    <ImageIcon className="w-5 h-5" aria-hidden="true" />
                    <span className="text-[9px] leading-tight font-medium">
                      {erreurChargementApercu ? mp.imagePreviewError : mp.imagePreviewEmpty}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex-1 min-w-0 space-y-2">
                <input
                  id="clairlivre-produit-img"
                  type="text"
                  value={imageUrl}
                  onChange={(e) => {
                    const val = e.target.value;
                    setImageUrl(val);
                    setNomFichierImage('');
                    if (!val.trim() || estUrlImageProduitValide(val)) {
                      setErreurImage(null);
                    } else {
                      setErreurImage(mp.imageInvalidError);
                    }
                  }}
                  placeholder={mp.imageUrlPlaceholder}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={inputImageRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={gererFichierImage}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => inputImageRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                  >
                    <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{mp.imageUploadBtn}</span>
                  </button>
                  <button
                    type="button"
                    disabled={rechercheRelatifs.enCours}
                    onClick={() => void lancerRechercheProduitsRelatifs()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                  >
                    {rechercheRelatifs.enCours ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Search className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{mp.enrichirBtnCourt}</span>
                  </button>
                  {imageUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setImageUrl('');
                        setNomFichierImage('');
                        setErreurImage(null);
                        setErreurChargementApercu(false);
                      }}
                      className="px-2 py-1.5 text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg cursor-pointer"
                    >
                      {mp.imageRemoveBtn}
                    </button>
                  )}
                </div>
              </div>
            </div>
            {erreurImage && (
              <p role="alert" className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                {erreurImage}
              </p>
            )}
          </div>
        </div>

        {/* Confirmation de pré-remplissage / alerte doublon après sélection */}
        {suggestionAppliquee && (
          <div
            className={`flex items-start justify-between gap-2 px-3 py-2 rounded-lg border text-xs ${
              suggestionAppliquee.alreadyInCatalog
                ? 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 text-amber-900 dark:text-amber-200'
                : 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/35 text-emerald-800 dark:text-emerald-200'
            }`}
          >
            <div className="flex items-start gap-2 min-w-0">
              {suggestionAppliquee.alreadyInCatalog ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
              )}
              <span>
                {suggestionAppliquee.alreadyInCatalog
                  ? t('modalesTx.produit.produitsRelatifsDoublonAlerte', {
                      nom: suggestionAppliquee.name,
                      sku: suggestionAppliquee.sku || '—',
                    })
                  : t('modalesTx.produit.produitsRelatifsApplique', {
                      nom: suggestionAppliquee.name,
                    })}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSuggestionAppliquee(null)}
              aria-label={mp.produitsRelatifsFermer}
              className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Panneau de suggestions : Produits relatifs trouvés */}
        {rechercheRelatifs.ouvert && (
          <section
            aria-live="polite"
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-900/80 overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-200/80 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <Search className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {mp.produitsRelatifsTitre}
                </h4>
                {!rechercheRelatifs.enCours && rechercheRelatifs.suggestions.length > 0 && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    ·{' '}
                    {t('modalesTx.produit.produitsRelatifsCount', {
                      count: rechercheRelatifs.suggestions.length,
                    })}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setRechercheRelatifs((prev) => ({ ...prev, ouvert: false }))}
                aria-label={mp.produitsRelatifsFermer}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-3 space-y-2.5 max-h-72 overflow-y-auto">
              {rechercheRelatifs.enCours ? (
                <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-600 dark:text-emerald-400" />
                  <span>{mp.enrichirEnCours}</span>
                </div>
              ) : rechercheRelatifs.erreur ? (
                <p className="text-xs text-slate-600 dark:text-slate-300 py-2">
                  {rechercheRelatifs.erreur}
                </p>
              ) : rechercheRelatifs.suggestions.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                  {t('modalesTx.produit.produitsRelatifsAucun', {
                    query: rechercheRelatifs.queryUsed || nom || codeBarres,
                  })}
                </p>
              ) : (
                <>
                  {!rechercheRelatifs.externalLookupOk && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                      {mp.produitsRelatifsHorsLigne}
                    </p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {rechercheRelatifs.suggestions.map((item) => {
                      const imgItem = nettoyerUrlImageProduit(item.imageUrl);
                      const imgCassee = Boolean(imagesSuggestionEnErreur[item.id]);
                      const meta = [item.brand, item.category, item.barcode || item.sku]
                        .filter(Boolean)
                        .join(' · ');

                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => appliquerSuggestionProduit(item)}
                          className={`group flex items-center gap-3 p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                            item.alreadyInCatalog
                              ? 'border-amber-200/90 dark:border-amber-800/80 bg-white dark:bg-slate-950 hover:border-amber-400 dark:hover:border-amber-600'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:border-emerald-500 dark:hover:border-emerald-500'
                          }`}
                        >
                          <div className="w-12 h-12 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 shrink-0 overflow-hidden flex items-center justify-center">
                            {imgItem && !imgCassee ? (
                              <img
                                src={imgItem}
                                alt={item.name}
                                referrerPolicy="no-referrer"
                                onError={() =>
                                  setImagesSuggestionEnErreur((prev) => ({
                                    ...prev,
                                    [item.id]: true,
                                  }))
                                }
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <ImageIcon className="w-4 h-4 text-slate-400" aria-hidden="true" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {item.name}
                            </p>
                            {meta && (
                              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {meta}
                              </p>
                            )}
                            <p
                              className={`mt-0.5 flex items-center gap-1 text-[10px] font-medium ${
                                item.alreadyInCatalog
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {item.alreadyInCatalog && (
                                <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                              )}
                              <span className="truncate">
                                {item.alreadyInCatalog
                                  ? mp.produitsRelatifsSourceCatalogue
                                  : `${mp.produitsRelatifsSourceExterne} · ${mp.produitsRelatifsAppliquer}`}
                              </span>
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </section>
        )}

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={cbInputId} className="block text-xs font-semibold">
              {mp.codeBarresLabel}
            </label>
            <div className="flex items-center gap-1.5">
              <label htmlFor="clairlivre-produit-cb-type" className="text-[11px] text-slate-500">
                Format :
              </label>
              <select
                id="clairlivre-produit-cb-type"
                value={typeCodeBarres}
                onChange={(e) => {
                  setTypeCodeBarres(e.target.value as TypeCodeBarre | '');
                  setErreurGeneration(null);
                }}
                className="px-2 py-0.5 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
              >
                <option value="">Auto (EAN / UPC / ISBN)</option>
                <option value="EAN13">EAN-13</option>
                <option value="UPC_A">UPC-A (12 chiffres)</option>
                <option value="ISBN13">ISBN-13 / ISBN-10</option>
                <option value="CODE128">Code-128 (libre)</option>
                <option value="INTERNE">Interne (sans clé)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <ScanBarcode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id={cbInputId}
                ref={champCodeBarresRef}
                type="text"
                inputMode="text"
                autoComplete="off"
                maxLength={64}
                value={codeBarres}
                aria-invalid={Boolean(erreurCodeBarres)}
                aria-describedby={erreurCodeBarres ? `${cbErrorId} ${cbHelpId}` : cbHelpId}
                onChange={(e) => {
                  const val = e.target.value;
                  setCodeBarres(val);
                  setSourceCodeBarres(deduireSourceCodeBarre(val));
                  setErreurGeneration(null);
                  if (scanConfirme) setScanConfirme(null);
                }}
                onBlur={() => {
                  if (!codeBarres.trim()) return;
                  const res = validerEtNormaliserCodeBarre(
                    codeBarres,
                    typeCodeBarres || null,
                    sourceCodeBarres
                  );
                  if (res.valide && res.code && res.code !== codeBarres) {
                    setCodeBarres(res.code);
                  }
                }}
                onKeyDown={gererToucheCodeBarres}
                placeholder={mp.codeBarresPlaceholder}
                className={`w-full pl-9 pr-3 py-2 text-sm font-mono tabular-nums rounded-lg border bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 ${
                  erreurCodeBarres
                    ? 'border-rose-400 dark:border-rose-700 focus:ring-rose-500/30 focus:border-rose-500'
                    : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-500/40 focus:border-emerald-500'
                }`}
              />
            </div>
            <button
              type="button"
              onClick={() => setScannerCameraOuvert(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-emerald-600/30 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Camera className="w-3.5 h-3.5" />
              {mp.scannerBtn}
            </button>
            {!codeBarres.trim() && peutGenererCode && (
              <button
                type="button"
                onClick={genererAutomatiquement}
                disabled={generationEnCours || typeCodeBarres === 'ISBN13'}
                title={
                  typeCodeBarres === 'ISBN13'
                    ? "Un code ISBN-13 / ISBN-10 officiel est attribué par l'éditeur et ne peut pas être généré automatiquement."
                    : undefined
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                {generationEnCours ? 'Génération…' : 'Générer automatiquement'}
              </button>
            )}
          </div>

          {!codeBarres.trim() && typeCodeBarres === 'ISBN13' && (
            <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
              Un code ISBN-13 / ISBN-10 officiel est fourni par l&apos;éditeur et ne peut pas être généré automatiquement.
            </p>
          )}

          {validationCode.convertiDepuisIsbn10 && validationCode.valide && (
            <p className="text-[11px] font-medium text-sky-700 dark:text-sky-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>ISBN-10 converti automatiquement en ISBN-13 : {validationCode.code}</span>
            </p>
          )}
          {verifServeur.enCours && !erreurCodeBarres && (
            <p className="text-[11px] text-slate-400">Vérification d&apos;unicité…</p>
          )}
          {scanConfirme && !erreurCodeBarres && (
            <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{t('modalesTx.produit.codeBarresScanne', { code: scanConfirme })}</span>
            </p>
          )}
          {erreurCodeBarres && (
            <p
              id={cbErrorId}
              role="alert"
              className="text-[11px] font-medium text-rose-700 dark:text-rose-400 flex items-start gap-1.5"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{erreurCodeBarres}</span>
            </p>
          )}
          <p id={cbHelpId} className="text-[11px] text-slate-500 dark:text-slate-400">
            {mp.codeBarresAide}
          </p>

          {codeBarresNormalise && validationCode.valide && !erreurCodeBarres && (
            <ApercuCodeBarre
              code={codeBarresNormalise}
              type={validationCode.type}
              source={sourceCodeBarres}
              nomProduit={nom || skuAffiche}
              sku={skuAffiche}
              prixFormate={prixFormateApercu}
              nomEntreprise={entreprise.settings.name}
              compact={true}
            />
          )}

          {/* Gestion des codes-barres secondaires (multi-codes par produit) */}
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setAfficherSecondaires((o) => !o)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              {codesSecondaires.length > 0
                ? `Codes-barres secondaires (${codesSecondaires.length})`
                : 'Ajouter un code-barres secondaire (ex. : carton, fournisseur)'}
            </button>
            {afficherSecondaires && (
              <div className="mt-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 space-y-2">
                {codesSecondaires.length > 0 && (
                  <ul className="space-y-1">
                    {codesSecondaires.map((item, idx) => (
                      <li
                        key={`${item.code}-${idx}`}
                        className="flex items-center justify-between gap-2 text-xs bg-white dark:bg-slate-950 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono tabular-nums truncate">{item.code}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {libelleTypeCodeBarre(item.type)}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {libelleSourceCodeBarre(item.source)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => promouvoirSecondaire(idx)}
                            className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                          >
                            Principal
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setCodesSecondaires((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label={`Supprimer le code secondaire ${item.code}`}
                            className="text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                  <input
                    type="text"
                    value={nouveauSecondaire}
                    onChange={(e) => {
                      setNouveauSecondaire(e.target.value);
                      setErreurSecondaire(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        ajouterCodeSecondaire();
                      }
                    }}
                    placeholder="Scanner ou saisir un code secondaire…"
                    aria-label="Nouveau code-barres secondaire"
                    className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <select
                    value={typeSecondaire}
                    onChange={(e) => setTypeSecondaire(e.target.value as TypeCodeBarre | '')}
                    aria-label="Format du code secondaire"
                    className="px-2 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="">Auto</option>
                    <option value="EAN13">EAN-13</option>
                    <option value="UPC_A">UPC-A</option>
                    <option value="ISBN13">ISBN-13</option>
                    <option value="CODE128">Code-128</option>
                    <option value="INTERNE">Interne</option>
                  </select>
                  <button
                    type="button"
                    onClick={ajouterCodeSecondaire}
                    className="px-2.5 py-1.5 text-xs font-semibold rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Ajouter
                  </button>
                </div>
                {erreurSecondaire && (
                  <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                    {erreurSecondaire}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="clairlivre-produit-pv" className="block text-xs font-semibold mb-1">
              {t('modalesTx.produit.prixVenteHt', { devise: baseCurrency })}
            </label>
            <input
              id="clairlivre-produit-pv"
              type="number"
              step={baseStep}
              value={prixVente}
              onChange={(e) => setPrixVente(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label htmlFor="clairlivre-produit-pa" className="block text-xs font-semibold mb-1">
              {t('modalesTx.produit.coutAchat', { devise: baseCurrency })}
            </label>
            <input
              id="clairlivre-produit-pa"
              type="number"
              step={baseStep}
              disabled={type === 'service'}
              value={prixAchat}
              onChange={(e) => setPrixAchat(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-50"
            />
          </div>
          <div>
            <label htmlFor="clairlivre-produit-stock" className="block text-xs font-semibold mb-1">
              {mp.stockInitial}
            </label>
            <input
              id="clairlivre-produit-stock"
              type="number"
              step="any"
              disabled={type === 'service' || variantes.some((v) => v.label.trim().length > 0)}
              value={
                variantes.some((v) => v.label.trim().length > 0) && type !== 'service'
                  ? String(
                      variantes.reduce(
                        (s, v) =>
                          s + (v.label.trim() ? Number(v.stockQty.replace(',', '.')) || 0 : 0),
                        0
                      )
                    )
                  : qteStock
              }
              onChange={(e) => setQteStock(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-50"
            />
          </div>
        </div>

        {type !== 'service' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40">
            <div>
              <label htmlFor="clairlivre-produit-seuil" className="block text-xs font-semibold mb-1">
                {mp.reorderPointLabel}
              </label>
              <input
                id="clairlivre-produit-seuil"
                type="number"
                min="0"
                step="1"
                value={seuilReappro}
                onChange={(e) => setSeuilReappro(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none pt-3 sm:pt-4">
              <input
                type="checkbox"
                checked={trackBatches}
                onChange={(e) => setTrackBatches(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500"
              />
              <span>{mp.trackBatchesLabel}</span>
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none pt-1 sm:pt-4">
              <input
                type="checkbox"
                checked={trackSerials}
                onChange={(e) => setTrackSerials(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500"
              />
              <span>{mp.trackSerialsLabel}</span>
            </label>
          </div>
        )}

        {/* Variantes produits natives */}
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setAfficherVariantes((o) => !o)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {variantes.length > 0 ? `${ve.toggleLabel} (${variantes.length})` : ve.toggleLabel}
          </button>
          {afficherVariantes && (
            <div className="mt-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2">
              {variantes.map((v, vIdx) => {
                const cbCheck = v.barcode.trim()
                  ? validerEtNormaliserCodeBarre(v.barcode.trim(), null, deduireSourceCodeBarre(v.barcode.trim()))
                  : null;
                const cbErr =
                  cbCheck && !cbCheck.valide
                    ? cbCheck.erreur
                    : cbCheck?.code &&
                        (entreprise.products.some(
                          (p) => p.id !== produitCible?.id && produitPossedeCodeBarre(p, cbCheck.code)
                        ) ||
                          (codeBarresNormalise && codesBarresEquivalents(codeBarresNormalise, cbCheck.code)) ||
                          variantes.some(
                            (o, oi) => oi !== vIdx && o.barcode.trim() && codesBarresEquivalents(o.barcode, cbCheck.code)
                          ))
                      ? ve.erreurDoublonCode
                      : null;
                return (
                  <div
                    key={v.id}
                    className="p-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-1.5"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center">
                      <input
                        type="text"
                        value={v.label}
                        onChange={(e) =>
                          setVariantes((prev) =>
                            prev.map((x, i) => (i === vIdx ? { ...x, label: e.target.value } : x))
                          )
                        }
                        placeholder={ve.libellePlaceholder}
                        className="sm:col-span-4 px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                      <input
                        type="text"
                        value={v.sku}
                        onChange={(e) =>
                          setVariantes((prev) =>
                            prev.map((x, i) => (i === vIdx ? { ...x, sku: e.target.value } : x))
                          )
                        }
                        placeholder={ve.skuPlaceholder}
                        className="sm:col-span-3 px-2 py-1 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                      <input
                        type="number"
                        step={baseStep}
                        min="0"
                        value={v.salePrice}
                        onChange={(e) =>
                          setVariantes((prev) =>
                            prev.map((x, i) => (i === vIdx ? { ...x, salePrice: e.target.value } : x))
                          )
                        }
                        placeholder={t('pos.variantesEditor.prixVentePlaceholder', undefined, { devise: baseCurrency })}
                        className="sm:col-span-2 px-2 py-1 text-xs font-mono tabular-nums rounded border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                      <input
                        type="number"
                        step="any"
                        disabled={type === 'service'}
                        value={v.stockQty}
                        onChange={(e) =>
                          setVariantes((prev) =>
                            prev.map((x, i) => (i === vIdx ? { ...x, stockQty: e.target.value } : x))
                          )
                        }
                        placeholder={ve.stockPlaceholder}
                        className="sm:col-span-2 px-2 py-1 text-xs font-mono tabular-nums rounded border border-slate-200 dark:border-slate-700 bg-transparent disabled:opacity-50"
                      />
                      <button
                        type="button"
                        onClick={() => setVariantes((prev) => prev.filter((_, i) => i !== vIdx))}
                        aria-label={ve.supprimerVariante}
                        className="sm:col-span-1 inline-flex items-center justify-center text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={v.barcode}
                        onChange={(e) =>
                          setVariantes((prev) =>
                            prev.map((x, i) => (i === vIdx ? { ...x, barcode: e.target.value } : x))
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.stopPropagation();
                          }
                        }}
                        placeholder={ve.codeBarresPlaceholder}
                        className="flex-1 px-2 py-1 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                    </div>
                    {cbErr && (
                      <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
                        {cbErr}
                      </p>
                    )}
                  </div>
                );
              })}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setVariantes((prev) => [
                      ...prev,
                      {
                        id: identifiantSuivantMoteur('var'),
                        label: '',
                        sku: `${skuAffiche}-V${prev.length + 1}`,
                        barcode: '',
                        salePrice: prixVente || '',
                        stockQty: type === 'service' ? '0' : '0',
                        isActive: true,
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {ve.ajouterVariante}
                </button>
                {type !== 'service' && variantes.some((v) => v.label.trim().length > 0) && (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {t('pos.variantesEditor.stockTotalAuto', undefined, {
                      total: variantes.reduce(
                        (s, v) =>
                          s + (v.label.trim() ? Number(v.stockQty.replace(',', '.')) || 0 : 0),
                        0
                      ),
                    })}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          {!estEdition && !onProduitCree ? (
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={continuerAjout}
                onChange={(e) => setContinuerAjout(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500"
              />
              <span>{mp.continuerAjout}</span>
            </label>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2 ml-auto">
            <BoutonSecondaire onClick={onClose} disabled={enregistrementEnCours}>
              {dernierAjoute ? dict.actions.fermer : mp.annuler}
            </BoutonSecondaire>
            <BoutonPrincipal type="submit" disabled={soumissionBloquee}>
              {estEdition
                ? mp.enregistrer
                : continuerAjout && !onProduitCree
                  ? mp.enregistrerEtSuivant
                  : mp.ajouter}
            </BoutonPrincipal>
          </div>
        </div>
      </form>
      <ModaleScannerCodeBarres
        open={scannerCameraOuvert}
        onClose={() => setScannerCameraOuvert(false)}
        onDetecte={appliquerCodeBarresScanne}
        jouerBip={false}
      />
    </Modale>
  );
}

function ModaleNouveauProduit({ onClose }: { onClose: () => void }) {
  return <ModaleProduit onClose={onClose} />;
}

function ModaleEcritureManuelle({ onClose }: { onClose: () => void }) {
  const { obtenirEntrepriseActive, comptabiliserEcritureManuelle, definirRoute } =
    utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const entreprise = obtenirEntrepriseActive();
  const comptes = entreprise.accounts || [];
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);
  const baseStep = obtenirDecimalesDevise(baseCurrency) === 0 ? '1' : '0.01';

  const [date, setDate] = useState(todayIso);
  const [journal, setJournal] = useState<CodeJournal>('OD');
  const [reference, setReference] = useState(`OD-${Date.now().toString().slice(-4)}`);
  const [memo, setMemo] = useState(dict.modalesTx.ecriture.memoDefaut);
  const [erreur, setErreur] = useState<string | null>(null);
  const [lignes, setLignes] = useState<
    { id: string; accountId: string; description: string; debit: string; credit: string }[]
  >(() => [
    {
      id: identifiantSuivantMoteur('jl'),
      accountId: comptes[0]?.id || '',
      description: '',
      debit: '0',
      credit: '0',
    },
    {
      id: identifiantSuivantMoteur('jl'),
      accountId: comptes[1]?.id || comptes[0]?.id || '',
      description: '',
      debit: '0',
      credit: '0',
    },
  ]);

  if (comptes.length === 0) {
    return (
      <Modale
        open={true}
        onClose={onClose}
        title={dict.modalesTx.ecriture.titre}
        subtitle={dict.modalesTx.ecriture.sousTitre}
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 p-4 text-sm text-amber-900 dark:text-amber-100">
            <AlertTriangle className="w-5 h-5 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">{dict.modalesTx.ecriture.aucunCompteTitre}</p>
              <p className="text-xs sm:text-sm text-amber-800 dark:text-amber-200 leading-relaxed">
                {dict.modalesTx.ecriture.aucunCompteDesc}
              </p>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <BoutonSecondaire onClick={onClose}>{dict.modalesTx.ecriture.annuler}</BoutonSecondaire>
            <BoutonPrincipal
              type="button"
              onClick={() => {
                onClose();
                definirRoute('comptabilite', 'plan');
              }}
            >
              {dict.modalesTx.ecriture.ouvrirPlanComptable}
            </BoutonPrincipal>
          </div>
        </div>
      </Modale>
    );
  }

  const lignesConstruites: LigneEcriture[] = lignes
    .map((l) => {
      const acc = comptes.find((a) => a.id === l.accountId) || comptes[0];
      if (!acc) return null;
      return {
        id: l.id,
        accountId: acc.id,
        accountCode: acc.code,
        accountName: acc.name,
        description: l.description || memo,
        debitCents: versCentimes(parseFloat(l.debit) || 0, baseCurrency),
        creditCents: versCentimes(parseFloat(l.credit) || 0, baseCurrency),
        currency: baseCurrency,
      };
    })
    .filter((l): l is LigneEcriture => l !== null);

  const verificationEquilibre = verifierEquilibreEcriture(lignesConstruites);

  const gererSoumission = async (e: React.FormEvent) => {
    e.preventDefault();
    setErreur(null);
    if (lignesConstruites.length === 0) {
      setErreur(dict.modalesTx.ecriture.aucunCompteDesc);
      return;
    }
    const res = await comptabiliserEcritureManuelle({ date, journal, reference, memo, lines: lignesConstruites });
    if (res.ok) {
      onClose();
    } else if (res.error) {
      setErreur(res.error);
    }
  };

  return (
    <Modale
      open={true}
      onClose={onClose}
      title={dict.modalesTx.ecriture.titre}
      subtitle={dict.modalesTx.ecriture.sousTitre}
      maxWidthClass="max-w-3xl"
    >
      <form onSubmit={gererSoumission} className="space-y-4">
        {erreur && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{erreur}</span>
          </div>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.ecriture.dateLabel}</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.ecriture.journalLabel}</label>
            <select value={journal} onChange={(e) => setJournal(e.target.value as CodeJournal)} className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
              <option value="OD">{dict.modalesTx.ecriture.journaux.OD}</option>
              <option value="AN">{dict.modalesTx.ecriture.journaux.AN}</option>
              <option value="BQ">{dict.modalesTx.ecriture.journaux.BQ}</option>
              <option value="VE">{dict.modalesTx.ecriture.journaux.VE}</option>
              <option value="AC">{dict.modalesTx.ecriture.journaux.AC}</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.ecriture.referenceLabel}</label>
            <input type="text" value={reference} onChange={(e) => setReference(e.target.value)} className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.ecriture.libelleGeneralLabel}</label>
            <input type="text" value={memo} onChange={(e) => setMemo(e.target.value)} className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="px-2 py-2 text-left">{dict.modalesTx.ecriture.colCompte}</th>
                <th className="px-2 py-2 text-left">{dict.modalesTx.ecriture.colLibelleLigne}</th>
                <th className="px-2 py-2 text-right w-28">{t('modalesTx.ecriture.colDebit', { devise: baseCurrency })}</th>
                <th className="px-2 py-2 text-right w-28">{t('modalesTx.ecriture.colCredit', { devise: baseCurrency })}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {lignes.map((l) => (
                <tr key={l.id}>
                  <td className="p-1.5">
                    <select
                      value={l.accountId}
                      onChange={(e) => setLignes((prev) => prev.map((x) => (x.id === l.id ? { ...x, accountId: e.target.value } : x)))}
                      className="w-full px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {comptes.map((a) => (
                        <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
                      ))}
                    </select>
                  </td>
                  <td className="p-1.5">
                    <input
                      type="text"
                      value={l.description}
                      onChange={(e) => setLignes((prev) => prev.map((x) => (x.id === l.id ? { ...x, description: e.target.value } : x)))}
                      placeholder={dict.modalesTx.ecriture.detailPlaceholder}
                      className="w-full px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </td>
                  <td className="p-1.5">
                    <input
                      type="number"
                      step={baseStep}
                      value={l.debit}
                      onChange={(e) => setLignes((prev) => prev.map((x) => (x.id === l.id ? { ...x, debit: e.target.value } : x)))}
                      className="w-full px-2 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </td>
                  <td className="p-1.5">
                    <input
                      type="number"
                      step={baseStep}
                      value={l.credit}
                      onChange={(e) => setLignes((prev) => prev.map((x) => (x.id === l.id ? { ...x, credit: e.target.value } : x)))}
                      className="w-full px-2 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() =>
                setLignes((prev) => [
                  ...prev,
                  {
                    id: identifiantSuivantMoteur('jl'),
                    accountId: comptes[0]?.id || '',
                    description: '',
                    debit: '0',
                    credit: '0',
                  },
                ])
              }
              className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
            >
              {dict.modalesTx.ecriture.ajouterLigne}
            </button>
            <div className="flex items-center gap-4 font-mono tabular-nums">
              <span>
                {t('modalesTx.ecriture.totalDebit', {
                  montant: formaterMontant(verificationEquilibre.totalDebitCents, baseCurrency),
                })}
              </span>
              <span>
                {t('modalesTx.ecriture.totalCredit', {
                  montant: formaterMontant(verificationEquilibre.totalCreditCents, baseCurrency),
                })}
              </span>
              <span className={verificationEquilibre.balanced ? 'text-emerald-600 font-bold' : 'text-red-600 font-bold'}>
                {verificationEquilibre.balanced
                  ? dict.modalesTx.ecriture.equilibree
                  : t('modalesTx.ecriture.ecart', {
                      montant: formaterMontant(verificationEquilibre.diffCents, baseCurrency),
                    })}
              </span>
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <BoutonSecondaire onClick={onClose}>{dict.modalesTx.ecriture.annuler}</BoutonSecondaire>
          <BoutonPrincipal type="submit">{dict.modalesTx.ecriture.valider}</BoutonPrincipal>
        </div>
      </form>
    </Modale>
  );
}

function ModaleVirementBancaire({ onClose }: { onClose: () => void }) {
  const { obtenirEntrepriseActive, creerVirementBancaire, definirRoute } =
    utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const entreprise = obtenirEntrepriseActive();
  const comptesBanque = entreprise.bankAccounts || [];
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(entreprise.settings.timezone);
  const baseStep = obtenirDecimalesDevise(baseCurrency) === 0 ? '1' : '0.01';
  const [sourceId, setSourceId] = useState(comptesBanque[0]?.id || '');
  const [destId, setDestId] = useState(comptesBanque[2]?.id || comptesBanque[1]?.id || '');
  const [montant, setMontant] = useState('50000');
  const [date, setDate] = useState(todayIso);
  const [memo, setMemo] = useState(dict.modalesTx.virement.memoDefaut);
  const [erreur, setErreur] = useState<string | null>(null);

  if (comptesBanque.length < 2) {
    return (
      <Modale open={true} onClose={onClose} title={dict.modalesTx.virement.titre} maxWidthClass="max-w-lg">
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 p-4 text-sm text-amber-900 dark:text-amber-100">
            <AlertTriangle className="w-5 h-5 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">{dict.modalesTx.virement.comptesInsuffisantsTitre}</p>
              <p className="text-xs sm:text-sm text-amber-800 dark:text-amber-200 leading-relaxed">
                {dict.modalesTx.virement.comptesInsuffisantsDesc}
              </p>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <BoutonSecondaire onClick={onClose}>{dict.modalesTx.virement.annuler}</BoutonSecondaire>
            <BoutonPrincipal
              type="button"
              onClick={() => {
                onClose();
                definirRoute('banque');
              }}
            >
              {dict.modalesTx.virement.ouvrirBanque}
            </BoutonPrincipal>
          </div>
        </div>
      </Modale>
    );
  }

  const gererSoumission = async (e: React.FormEvent) => {
    e.preventDefault();
    setErreur(null);
    if (!sourceId || !destId || sourceId === destId) {
      setErreur(dict.modalesTx.virement.erreurComptesRequis);
      return;
    }
    const res = await creerVirementBancaire({
      fromId: sourceId,
      toId: destId,
      amountBaseCents: versCentimes(parseFloat(montant) || 0, baseCurrency),
      date,
      memo,
    });
    if (res.ok) {
      onClose();
    } else if (res.error) {
      setErreur(res.error);
    }
  };

  return (
    <Modale open={true} onClose={onClose} title={dict.modalesTx.virement.titre} maxWidthClass="max-w-lg">
      <form onSubmit={gererSoumission} className="space-y-3">
        {erreur && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{erreur}</span>
          </div>
        )}
        <div>
          <label className="block text-xs font-semibold mb-1">{dict.modalesTx.virement.compteSource}</label>
          <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
            {comptesBanque.map((b) => (
              <option key={b.id} value={b.id}>{b.name} ({b.currency})</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">{dict.modalesTx.virement.compteDestinataire}</label>
          <select value={destId} onChange={(e) => setDestId(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
            {comptesBanque.map((b) => (
              <option key={b.id} value={b.id}>{b.name} ({b.currency})</option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">
              {t('modalesTx.virement.montantBase', { devise: baseCurrency })}
            </label>
            <input type="number" step={baseStep} value={montant} onChange={(e) => setMontant(e.target.value)} className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{dict.modalesTx.virement.dateLabel}</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold mb-1">{dict.modalesTx.virement.motifLabel}</label>
          <input type="text" value={memo} onChange={(e) => setMemo(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <BoutonSecondaire onClick={onClose}>{dict.modalesTx.virement.annuler}</BoutonSecondaire>
          <BoutonPrincipal type="submit">{dict.modalesTx.virement.valider}</BoutonPrincipal>
        </div>
      </form>
    </Modale>
  );
}
