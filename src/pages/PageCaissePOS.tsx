// ============================================================================
// ÉCRAN DE CAISSE (POS) DESKTOP INTÉGRÉ — CLAIRLIVRE
// Encaissement rapide, lecteur code-barres USB, reçus thermiques 58/80 mm,
// rendu monnaie, paiements fractionnés/multi-devises, crédit client, promos,
// mise en attente, mouvements de caisse, stock & comptabilité automatiques.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import {
  ArrowLeftRight,
  Ban,
  Camera,
  CheckCircle2,
  CloudOff,
  CreditCard,
  Download,
  Globe,
  Layers,
  Mail,
  Minus,
  Monitor,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  ScanBarcode,
  Search,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Tag,
  Trash2,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  BoutonPrincipal,
  BoutonSecondaire,
  Modale,
} from '../composants/interface/ComposantsCommuns';
import { ModaleScannerCodeBarres } from '../composants/interface/ModaleScannerCodeBarres';
import { CheckoutPasserelleEnLigne } from '../composants/paiement/CheckoutPasserelleEnLigne';
import {
  BadgesReseauxPaiement,
  LogoMoyenPaiement,
  SelecteurPasserellesEnLigne,
} from '../composants/paiement/ElementsPaiement';
import { ModaleProduit } from '../composants/transactions/ModalesTransactions';
import { ModaleConfigPasserelleFactures } from '../composants/ventes/ModaleConfigPasserelleFactures';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { clientApi } from '../services/clientApi';
import { MOYENS_PAIEMENT_EN_LIGNE } from '../services/moyensPaiement';
import { estAbonnementVerrouille } from '../services/serviceAbonnement';
import { trierProduitsChronoDecroissant } from '../utilitaires/produits';
import {
  ajouterVentePosEnAttente,
  calculerDeductionsStockHorsLigne,
  calculerDeductionsStockVariantesHorsLigne,
  calculerNombreArticlesTicket,
  calculerNumeroCommandeTicket,
  chargerCacheOperationnelPOS,
  construireStatutClotureTicket,
  formaterDateHeureTicketPos,
  formaterNombreArticlesTicket,
  genererHtmlTicketThermique,
  genererIdTransactionPos,
  genererNumeroTicketHorsLigne,
  hydraterStockagePosHorsLigne,
  imprimerRapportZThermique,
  imprimerTicketThermique,
  jouerBipScanner,
  lirePreferencesPos,
  listerPaniersPosEnAttente,
  listerVentesPosEnAttente,
  marquerErreurVentePos,
  mettreAJourPayloadVentePos,
  obtenirConditionsRetourTicket,
  obtenirValeurCodeBarreTicket,
  retirerVentePosEnAttente,
  sauvegarderCacheOperationnelPOS,
  sauvegarderPanierPosEnAttente,
  sauvegarderPreferencesPos,
  supprimerPanierPosEnAttente,
  type LargeurPapierThermique,
  type LignePaiementPosPayload,
  type LigneVentePosPayload,
  type MethodePaiementPos,
  type PanierEnAttentePOS,
  type SnapshotOperationnelPOS,
  type TicketPosDonnees,
  type VentePosEnAttente,
  type VentePosPayload,
} from '../services/servicePosHorsLigne';
import {
  estScanDoublonRapide,
  listerCodesBarresProduit,
  normaliserCodeBarreStrict,
  produitPossedeCodeBarre,
  resoudreVarianteParCodeBarre,
  type EtatDernierScan,
} from '../utilitaires/codesBarres';
import { obtenirPermissionsDepuisEtat } from '../utilitaires/permissionsActions';
import {
  calculerEcartClotureZ,
  calculerFidelitePOS,
  calculerPrixLignePOS,
  MODES_PAIEMENT_POS_DEFAUT,
  nettoyerUrlImageProduit,
  normaliserModesPaiementPOS,
  peutReconcilierSessionZ,
  selectionnerLotsFEFO,
  trouverGrilleTarifaireActive,
} from '../utilitaires/posEnterprise';
import { utiliserTraduction } from '../traductions';
import type {
  ClientSegment,
  CodeDevise,
  ConfigModePaiementPOS,
  ConfigurationPasserellesEnLigne,
  GrilleTarifairePOS,
  MouvementCaissePOS,
  PosteCaissePOS,
  Produit,
  PromotionPOS,
  SessionCaissePOS,
  VarianteProduit,
} from '../types/comptabilite';
import { genererPdfTicketThermique } from '../utilitaires/exportations';
import { formaterMontant } from '../utilitaires/monnaie';

type OngletPos = 'caisse' | 'tickets' | 'hors-ligne';

type OptionPaiementCle =
  | 'especes'
  | 'carte'
  | 'moncash'
  | 'natcash'
  | 'virement'
  | 'cheque'
  | 'credit_client';

interface LigneSplitUI {
  id: string;
  method: MethodePaiementPos;
  channelLabel: string;
  currency: string;
  amountInput: string;
  reference: string;
}

function CodeBarreTicketApercu({ valeur, legende }: { valeur: string; legende: string }) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !valeur) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    try {
      JsBarcode(svg, valeur, {
        format: 'CODE128',
        width: 1.4,
        height: 36,
        displayValue: false,
        margin: 2,
        background: '#ffffff',
        lineColor: '#0f172a',
      });
    } catch {
      // Fallback texte seul si format invalide
    }
  }, [valeur]);

  if (!valeur) return null;
  return (
    <div className="pt-2 flex flex-col items-center text-center">
      <svg
        ref={svgRef}
        role="img"
        aria-label={legende}
        className="max-w-full h-auto max-h-12"
      />
      <div className="text-[11px] font-bold text-slate-900 mt-0.5">{legende}</div>
    </div>
  );
}

interface LignePanierPos {
  key: string;
  productId?: string;
  variantId?: string;
  variantLabel?: string;
  batchNumber?: string;
  serialNumbersInput?: string;
  sku?: string;
  description: string;
  unitPriceCents: number;
  baseUnitPriceCents?: number;
  priceOverridden?: boolean;
  quantity: number;
  discountPercent: number;
  taxRateId: string;
  taxRatePercent: number;
  trackInventory: boolean;
}

function calculerCoupuresRapides(totalCents: number, devise: string): number[] {
  if (totalCents <= 0) return [];
  const totalUnites = Math.ceil(totalCents / 100);
  const grandesUnites = ['HTG', 'XOF', 'XAF', 'CLP', 'COP', 'GNF', 'JPY', 'KRW'].includes(
    devise.toUpperCase()
  );
  const paliers = grandesUnites
    ? [100, 250, 500, 1000, 2000, 5000, 10000]
    : [5, 10, 20, 50, 100, 200, 500];

  const candidats = new Set<number>();
  for (const p of paliers) {
    if (p > totalUnites) {
      candidats.add(p * 100);
    } else {
      const multiple = Math.ceil(totalUnites / p) * p;
      if (multiple > totalUnites) candidats.add(multiple * 100);
    }
    if (candidats.size >= 4) break;
  }
  return Array.from(candidats)
    .sort((a, b) => a - b)
    .slice(0, 4);
}

export function PageCaissePOS() {
  const { dict, t } = utiliserTraduction();
  const p = dict.pos;

  const {
    workspace,
    subscriptionSummary,
    currentUserName,
    currentUserRole,
    isSuperuser,
    obtenirEntrepriseActive,
    afficherNotification,
    initialiserDepuisApi,
    rafraichirMonAbonnement,
    enregistrerPreferencesOperationnelles,
  } = utiliserMagasinApplication();

  const entreprise = obtenirEntrepriseActive();
  const companyId = entreprise.settings.id;
  const devise: CodeDevise = entreprise.settings.primaryCurrency || 'USD';
  const abonnementActif = subscriptionSummary?.subscription || entreprise.subscription;
  const dateAujourdhui = new Date().toISOString().slice(0, 10);

  const perms = useMemo(
    () => obtenirPermissionsDepuisEtat({ currentUserRole, isSuperuser }),
    [currentUserRole, isSuperuser]
  );
  const peutCreerProduitPos = perms.peutGererPromotionsPos;
  const peutConfigurerPasserellesPos = Boolean(
    isSuperuser || currentUserRole === 'Propriétaire' || currentUserRole === 'Administrateur'
  );

  const prefsInit = useMemo(() => lirePreferencesPos(), []);
  const [largeurPapier, setLargeurPapier] = useState<LargeurPapierThermique>(prefsInit.paperWidth);
  const [bipActif, setBipActif] = useState<boolean>(prefsInit.beepEnabled);
  const [onglet, setOnglet] = useState<OngletPos>('caisse');
  const [enLigne, setEnLigne] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // Catalogue & recherche / scanner code-barres
  const [recherche, setRecherche] = useState('');
  const [scanCodeSaisi, setScanCodeSaisi] = useState('');
  const [dernierCodeAffiche, setDernierCodeAffiche] = useState<{
    code: string;
    nom: string;
  } | null>(null);
  const [typeActif, setTypeActif] = useState<'__ALL__' | 'produit' | 'service' | 'lot'>('__ALL__');
  const [categorieActive, setCategorieActive] = useState<string>('__ALL__');
  const [feedbackScan, setFeedbackScan] = useState<{
    type: 'ok' | 'err';
    texte: string;
    codeInconnu?: string;
  } | null>(null);
  const [scannerCameraOuvert, setScannerCameraOuvert] = useState(false);
  const [codeCreationRapide, setCodeCreationRapide] = useState<string | null>(null);
  const [rechercheScanEnCours, setRechercheScanEnCours] = useState(false);
  const [articleLibreOuvert, setArticleLibreOuvert] = useState(false);
  const [libreNom, setLibreNom] = useState('');
  const [librePrix, setLibrePrix] = useState('');
  const champRechercheRef = useRef<HTMLInputElement | null>(null);
  const dernierScanRef = useRef<EtatDernierScan | null>(null);

  // Panier, prix modifiés, codes promo & mise en attente
  const [panier, setPanier] = useState<LignePanierPos[]>([]);
  const [clientId, setClientId] = useState<string>('');
  const [remiseGlobalePct, setRemiseGlobalePct] = useState<number>(0);
  const [lignePrixEditionKey, setLignePrixEditionKey] = useState<string | null>(null);
  const [prixEditionSaisi, setPrixEditionSaisi] = useState<string>('');

  const [promotionsPos, setPromotionsPos] = useState<PromotionPOS[]>(
    () => (enLigne ? [] : entreprise.posPromotions || [])
  );
  const [promoCodeSaisi, setPromoCodeSaisi] = useState<string>('');
  const [promoAppliquee, setPromoAppliquee] = useState<PromotionPOS | null>(null);
  const [promoErreur, setPromoErreur] = useState<string>('');
  const [modalePromosOuverte, setModalePromosOuverte] = useState(false);
  const [promoFormCode, setPromoFormCode] = useState('');
  const [promoFormName, setPromoFormName] = useState('');
  const [promoFormType, setPromoFormType] = useState<'PERCENTAGE' | 'FIXED_AMOUNT'>('PERCENTAGE');
  const [promoFormValue, setPromoFormValue] = useState('');
  const [promoFormMin, setPromoFormMin] = useState('');
  const [promoFormValidFrom, setPromoFormValidFrom] = useState('');
  const [promoFormValidTo, setPromoFormValidTo] = useState('');
  const [promoEditingId, setPromoEditingId] = useState<string | null>(null);
  const [promoDeleteConfirmId, setPromoDeleteConfirmId] = useState<string | null>(null);
  const [promoActionEnCours, setPromoActionEnCours] = useState(false);

  const [paniersAttente, setPaniersAttente] = useState<PanierEnAttentePOS[]>(() =>
    listerPaniersPosEnAttente(companyId)
  );
  const [modalePaniersAttenteOuverte, setModalePaniersAttenteOuverte] = useState(false);

  // Encaissement simple, fractionné multi-devises & crédit client
  const [optionPaiement, setOptionPaiement] = useState<OptionPaiementCle>('especes');
  const [compteBancaireId, setCompteBancaireId] = useState<string>('');
  const [montantRemisSaisi, setMontantRemisSaisi] = useState<string>('');
  const [splitModeActif, setSplitModeActif] = useState(false);
  const [lignesSplit, setLignesSplit] = useState<LigneSplitUI[]>([]);
  const [singlePaymentRef, setSinglePaymentRef] = useState<string>('');
  const [noteTicket, setNoteTicket] = useState<string>('');
  const [encaissementEnCours, setEncaissementEnCours] = useState(false);
  const [modaleModesPaiementOuverte, setModaleModesPaiementOuverte] = useState(false);
  const [modesConfigEdition, setModesConfigEdition] = useState<ConfigModePaiementPOS[]>(() =>
    normaliserModesPaiementPOS(entreprise.settings.posPaymentMethodsConfig)
  );
  const [modesConfigSaving, setModesConfigSaving] = useState(false);
  const [reconcileSessionTarget, setReconcileSessionTarget] = useState<SessionCaissePOS | null>(null);
  const [reconcileNotes, setReconcileNotes] = useState('');
  const [reconcileLoading, setReconcileLoading] = useState(false);

  // Ticket thermique, e-mail, annulation & file hors-ligne
  const [ticketAffiche, setTicketAffiche] = useState<TicketPosDonnees | null>(null);
  const [emailRecuSaisi, setEmailRecuSaisi] = useState('');
  const [envoiEmailEnCours, setEnvoiEmailEnCours] = useState(false);
  const [fileAttente, setFileAttente] = useState<VentePosEnAttente[]>(() =>
    listerVentesPosEnAttente(companyId)
  );
  const [synchroEnCours, setSynchroEnCours] = useState(false);
  const [confirmationSuppressionId, setConfirmationSuppressionId] = useState<string | null>(null);
  const synchroVerrouRef = useRef(false);

  // Variantes, sessions de caisse, postes, grilles tarifaires, fidélité, cache opérationnel & retours
  const [cacheOpPos, setCacheOpPos] = useState<SnapshotOperationnelPOS | null>(null);
  const [txCurrency, setTxCurrency] = useState<string>(devise);
  const [grillesTarifaires, setGrillesTarifaires] = useState<GrilleTarifairePOS[]>(
    () => (enLigne ? [] : entreprise.posPriceLists || [])
  );
  const [cataloguesPosChargeesPour, setCataloguesPosChargeesPour] = useState<string | null>(null);
  const [grilleSelectionId, setGrilleSelectionId] = useState<string>('__AUTO__');
  const [loyaltyPointsSaisi, setLoyaltyPointsSaisi] = useState<string>('');

  const [modaleGrillesOuverte, setModaleGrillesOuverte] = useState(false);
  const [grilleEditingId, setGrilleEditingId] = useState<string | null>(null);
  const [grilleFormName, setGrilleFormName] = useState('');
  const [grilleFormSegment, setGrilleFormSegment] = useState<'' | ClientSegment>('');
  const [grilleFormCurrency, setGrilleFormCurrency] = useState<string>(devise);
  const [grilleFormDiscount, setGrilleFormDiscount] = useState('');
  const [grilleFormValidFrom, setGrilleFormValidFrom] = useState('');
  const [grilleFormValidTo, setGrilleFormValidTo] = useState('');
  const [grilleFormItemPrices, setGrilleFormItemPrices] = useState<
    Array<{ productId: string; priceInput: string }>
  >([]);
  const [grilleDeleteConfirmId, setGrilleDeleteConfirmId] = useState<string | null>(null);
  const [grilleActionEnCours, setGrilleActionEnCours] = useState(false);

  const [postesCaisse, setPostesCaisse] = useState<PosteCaissePOS[]>(
    () => (enLigne ? [] : entreprise.posRegisters || [])
  );
  const [modalePostesOuverte, setModalePostesOuverte] = useState(false);
  const [posteEditingId, setPosteEditingId] = useState<string | null>(null);
  const [posteFormCode, setPosteFormCode] = useState('');
  const [posteFormName, setPosteFormName] = useState('');
  const [posteFormWarehouseId, setPosteFormWarehouseId] = useState('');
  const [posteFormBankAccountId, setPosteFormBankAccountId] = useState('');
  const [posteFormBlindClose, setPosteFormBlindClose] = useState(false);
  const [posteDeleteConfirmId, setPosteDeleteConfirmId] = useState<string | null>(null);
  const [posteActionEnCours, setPosteActionEnCours] = useState(false);

  const [produitVarianteModal, setProduitVarianteModal] = useState<Produit | null>(null);
  const [sessionsEntreprise, setSessionsEntreprise] = useState<SessionCaissePOS[]>(
    () => (enLigne ? [] : entreprise.posSessions || [])
  );
  const [sessionCourante, setSessionCourante] = useState<SessionCaissePOS | null>(() => {
    const ouverte = enLigne
      ? undefined
      : (entreprise.posSessions || []).find((s) => s.status === 'ouverte');
    return ouverte || null;
  });
  const [modaleOuvrirSessionOuverte, setModaleOuvrirSessionOuverte] = useState(false);
  const [fondInitialSaisi, setFondInitialSaisi] = useState('0');
  const [entrepotSessionId, setEntrepotSessionId] = useState('');
  const [posteSessionId, setPosteSessionId] = useState('');
  const [blindCloseSaisi, setBlindCloseSaisi] = useState(false);
  const [fondsParDeviseSaisi, setFondsParDeviseSaisi] = useState<Record<string, string>>({});
  const [modaleCloturerSessionOuverte, setModaleCloturerSessionOuverte] = useState(false);
  const [especesCompteesSaisi, setEspecesCompteesSaisi] = useState('');
  const [comptesParDeviseSaisi, setComptesParDeviseSaisi] = useState<Record<string, string>>({});
  const [notesCloture, setNotesCloture] = useState('');
  const [sessionActionEnCours, setSessionActionEnCours] = useState(false);

  const [modaleMouvementsOuverte, setModaleMouvementsOuverte] = useState(false);
  const [mouvementsSession, setMouvementsSession] = useState<MouvementCaissePOS[]>([]);
  const [mvtType, setMvtType] = useState<'entree' | 'sortie' | 'transfert'>('entree');
  const [mvtMontantSaisi, setMvtMontantSaisi] = useState('');
  const [mvtMotif, setMvtMotif] = useState('');
  const [mvtCibleSessionId, setMvtCibleSessionId] = useState('');
  const [mvtEnCours, setMvtEnCours] = useState(false);

  const [ticketRetourCible, setTicketRetourCible] = useState<{
    docId: string;
    receiptNumber: string;
    currency: string;
    lines: Array<{
      lineId: string;
      description: string;
      maxQty: number;
      returnQty: number;
      unitTotalCents: number;
    }>;
  } | null>(null);
  const [retourMotif, setRetourMotif] = useState('');
  const [retourMethode, setRetourMethode] = useState<MethodePaiementPos>('especes');
  const [retourEnCours, setRetourEnCours] = useState(false);

  const [ticketAnnulationCible, setTicketAnnulationCible] = useState<{
    docId: string;
    receiptNumber: string;
  } | null>(null);
  const [annulationMotif, setAnnulationMotif] = useState('');
  const [annulationEnCours, setAnnulationEnCours] = useState(false);

  const [posOnlineGateways, setPosOnlineGateways] = useState<
    ConfigurationPasserellesEnLigne | undefined
  >(undefined);
  const [modalePaiementEnLignePosOuverte, setModalePaiementEnLignePosOuverte] = useState(false);
  const [posOnlineMethod, setPosOnlineMethod] = useState<'carte_en_ligne' | 'paypal'>(
    'carte_en_ligne'
  );
  const [posOnlineTxId, setPosOnlineTxId] = useState('');
  const [modaleConfigPasserellePosOuverte, setModaleConfigPasserellePosOuverte] = useState(false);

  // Focus initial sur le champ de scan dès l'arrivée sur l'onglet caisse
  useEffect(() => {
    if (
      onglet === 'caisse' &&
      !scannerCameraOuvert &&
      !codeCreationRapide &&
      !modalePaniersAttenteOuverte &&
      !modaleMouvementsOuverte &&
      !modalePromosOuverte &&
      !modaleGrillesOuverte &&
      !modalePostesOuverte &&
      !modaleOuvrirSessionOuverte &&
      !modaleCloturerSessionOuverte
    ) {
      window.setTimeout(() => champRechercheRef.current?.focus(), 40);
    }
  }, [
    onglet,
    scannerCameraOuvert,
    codeCreationRapide,
    modalePaniersAttenteOuverte,
    modaleMouvementsOuverte,
    modalePromosOuverte,
    modaleGrillesOuverte,
    modalePostesOuverte,
    modaleOuvrirSessionOuverte,
    modaleCloturerSessionOuverte,
  ]);

  const chargerSessionCourante = useCallback(async () => {
    if (!enLigne) {
      const toutes = entreprise.posSessions || [];
      setSessionsEntreprise(toutes);
      const locale = toutes.find((s) => s.status === 'ouverte') || null;
      setSessionCourante(locale);
      return;
    }
    const rep = await clientApi.chargerSessionCaissePOS();
    if (rep.ok) {
      setSessionCourante(rep.session);
      setSessionsEntreprise(rep.sessions || []);
    }
  }, [enLigne, entreprise.posSessions]);

  const chargerPromotionsPos = useCallback(async (): Promise<boolean> => {
    const rep = await clientApi.listerPromotionsPOS();
    if (rep.ok) {
      setPromotionsPos(rep.promotions);
      return true;
    }
    return false;
  }, []);

  const chargerGrillesTarifairesPos = useCallback(async (): Promise<boolean> => {
    const rep = await clientApi.listerGrillesTarifairesPOS();
    if (rep.ok) {
      setGrillesTarifaires(rep.priceLists);
      return true;
    }
    return false;
  }, []);

  const chargerPostesCaissePos = useCallback(async (): Promise<boolean> => {
    const rep = await clientApi.listerPostesCaissePOS();
    if (rep.ok) {
      setPostesCaisse(rep.registers);
      return true;
    }
    return false;
  }, []);

  const chargerPasserellesEnLignePos = useCallback(
    async (cur: string) => {
      const rep = await clientApi.chargerConfigPosPaiementEnLigne(cur);
      if (rep.ok && rep.onlineGateways) {
        setPosOnlineGateways(rep.onlineGateways);
      }
    },
    []
  );

  useEffect(() => {
    setPromotionsPos(enLigne ? [] : entreprise.posPromotions || []);
  }, [enLigne, entreprise.posPromotions]);

  useEffect(() => {
    setGrillesTarifaires(enLigne ? [] : entreprise.posPriceLists || []);
  }, [enLigne, entreprise.posPriceLists]);

  useEffect(() => {
    setPostesCaisse(enLigne ? [] : entreprise.posRegisters || []);
  }, [enLigne, entreprise.posRegisters]);

  // Charger la file hors-ligne (IndexedDB), paniers en attente, cache opérationnel, promotions, grilles, postes & session courante
  useEffect(() => {
    let annule = false;
    setFileAttente(listerVentesPosEnAttente(companyId));
    setPaniersAttente(listerPaniersPosEnAttente(companyId));
    void hydraterStockagePosHorsLigne(companyId).then((res) => {
      if (annule) return;
      setFileAttente(res.queue);
      setPaniersAttente(res.heldCarts);
    });
    void chargerCacheOperationnelPOS(companyId).then((snap) => {
      if (annule || !snap) return;
      setCacheOpPos(snap);
      if (!enLigne) {
        if ((entreprise.posPriceLists || []).length === 0 && snap.priceLists.length > 0) {
          setGrillesTarifaires(snap.priceLists);
        }
        if ((entreprise.posRegisters || []).length === 0 && snap.registers.length > 0) {
          setPostesCaisse(snap.registers);
        }
        if ((entreprise.posPromotions || []).length === 0 && snap.promotions.length > 0) {
          setPromotionsPos(snap.promotions);
        }
      }
    });
    setPanier([]);
    setRemiseGlobalePct(0);
    setPromoAppliquee(null);
    setPromoCodeSaisi('');
    setPromoErreur('');
    setMontantRemisSaisi('');
    setSplitModeActif(false);
    setLignesSplit([]);
    setNoteTicket('');
    setClientId('');
    setTxCurrency(devise);
    setGrilleSelectionId('__AUTO__');
    setLoyaltyPointsSaisi('');
    setTypeActif('__ALL__');
    setCategorieActive('__ALL__');
    setConfirmationSuppressionId(null);
    setProduitVarianteModal(null);
    setLignePrixEditionKey(null);
    void chargerSessionCourante();
    if (enLigne) {
      setCataloguesPosChargeesPour(null);
      void Promise.all([
        chargerPromotionsPos(),
        chargerGrillesTarifairesPos(),
        chargerPostesCaissePos(),
      ]).then((resultats) => {
        if (!annule && resultats.every(Boolean)) {
          setCataloguesPosChargeesPour(companyId);
        }
      });
      void chargerPasserellesEnLignePos(devise);
    } else {
      setCataloguesPosChargeesPour(null);
    }
    return () => {
      annule = true;
    };
  }, [
    companyId,
    devise,
    chargerSessionCourante,
    chargerPromotionsPos,
    chargerGrillesTarifairesPos,
    chargerPostesCaissePos,
    enLigne,
    entreprise.posPriceLists,
    entreprise.posPromotions,
    entreprise.posRegisters,
  ]);

  // Sauvegarder le cache opérationnel POS dès que les données serveur sont prêtes en ligne
  useEffect(() => {
    if (!enLigne || !companyId || cataloguesPosChargeesPour !== companyId) return;
    void sauvegarderCacheOperationnelPOS(companyId, {
      companyId,
      currency: devise,
      products: entreprise.products || [],
      customers: entreprise.customers || [],
      priceLists: grillesTarifaires,
      promotions: promotionsPos,
      exchangeRates: entreprise.exchangeRates || [],
      registers: postesCaisse,
      stockBatches: entreprise.stockBatches || [],
      warehouses: entreprise.warehouses || [],
      bankAccounts: entreprise.bankAccounts || [],
      taxRates: entreprise.taxRates || [],
      updatedAt: new Date().toISOString(),
    });
  }, [
    companyId,
    devise,
    enLigne,
    entreprise.bankAccounts,
    entreprise.customers,
    entreprise.exchangeRates,
    entreprise.products,
    entreprise.stockBatches,
    entreprise.taxRates,
    entreprise.warehouses,
    grillesTarifaires,
    postesCaisse,
    promotionsPos,
  ]);

  // Persister préférences papier/bip
  useEffect(() => {
    sauvegarderPreferencesPos({ paperWidth: largeurPapier, beepEnabled: bipActif });
  }, [largeurPapier, bipActif]);

  // Auto-sélection du compte caisse/banque adapté au mode de paiement
  useEffect(() => {
    const comptes = entreprise.bankAccounts || [];
    if (comptes.length === 0) {
      setCompteBancaireId('');
      return;
    }
    const typeSouhaite =
      optionPaiement === 'especes'
        ? 'caisse'
        : optionPaiement === 'moncash' || optionPaiement === 'natcash'
          ? 'mobile_money'
          : 'courant';
    const pref = comptes.find((b) => b.type === typeSouhaite) || comptes[0];
    if (pref) setCompteBancaireId(pref.id);
  }, [optionPaiement, entreprise.bankAccounts]);

  // Pré-remplir l'e-mail lors de l'ouverture du reçu client
  useEffect(() => {
    if (!ticketAffiche) {
      setEmailRecuSaisi('');
      return;
    }
    const match = (entreprise.customers || []).find(
      (c) => c.name.trim().toLowerCase() === ticketAffiche.customerName.trim().toLowerCase()
    );
    setEmailRecuSaisi(match?.email?.trim() || '');
  }, [ticketAffiche, entreprise.customers]);

  // Si on désélectionne le client, quitter le mode crédit client
  useEffect(() => {
    if (!clientId) {
      if (optionPaiement === 'credit_client') {
        setOptionPaiement('especes');
      }
      setLignesSplit((prev) =>
        prev.some((x) => x.method === 'credit_client')
          ? prev.map((x) =>
              x.method === 'credit_client'
                ? { ...x, method: 'especes', channelLabel: p.methodeEspeces }
                : x
            )
          : prev
      );
    }
  }, [clientId, optionPaiement, p.methodeEspeces]);

  const modesPaiementConfig = useMemo(
    () => normaliserModesPaiementPOS(entreprise.settings.posPaymentMethodsConfig),
    [entreprise.settings.posPaymentMethodsConfig]
  );

  const mapConfigPaiement = useMemo(() => {
    const m = new Map<string, ConfigModePaiementPOS>();
    for (const cfg of modesPaiementConfig) m.set(cfg.method, cfg);
    return m;
  }, [modesPaiementConfig]);

  // Options de paiement libellées dans la langue active + surcharge paramètres entreprise
  const optionsPaiement = useMemo((): Array<{
    cle: Exclude<OptionPaiementCle, 'credit_client'>;
    methode: MethodePaiementPos;
    label: string;
    requiresReference: boolean;
  }> => {
    const base: Array<{
      cle: Exclude<OptionPaiementCle, 'credit_client'>;
      methode: MethodePaiementPos;
      defaultLabel: string;
    }> = [
      { cle: 'especes', methode: 'especes', defaultLabel: p.methodeEspeces },
      { cle: 'carte', methode: 'carte', defaultLabel: p.methodeCarte },
      { cle: 'moncash', methode: 'mobile_money', defaultLabel: p.methodeMonCash },
      { cle: 'natcash', methode: 'mobile_money', defaultLabel: p.methodeNatCash },
      { cle: 'virement', methode: 'virement', defaultLabel: p.methodeVirement },
      { cle: 'cheque', methode: 'cheque', defaultLabel: p.methodeCheque },
    ];
    return base
      .filter((item) => mapConfigPaiement.get(item.methode)?.isEnabled !== false)
      .map((item) => {
        const cfg = mapConfigPaiement.get(item.methode);
        const defFr = MODES_PAIEMENT_POS_DEFAUT.find((d) => d.method === item.methode)?.label;
        const label =
          item.methode !== 'mobile_money' && cfg && cfg.label && cfg.label !== defFr
            ? cfg.label
            : item.defaultLabel;
        return {
          cle: item.cle,
          methode: item.methode,
          label,
          requiresReference: Boolean(cfg?.requiresReference),
        };
      });
  }, [mapConfigPaiement, p]);

  const creditClientConfig = mapConfigPaiement.get('credit_client');
  const creditClientAutorise = creditClientConfig?.isEnabled !== false;

  useEffect(() => {
    if (optionPaiement === 'credit_client') {
      if (!creditClientAutorise) setOptionPaiement('especes');
      return;
    }
    if (!optionsPaiement.some((o) => o.cle === optionPaiement)) {
      setOptionPaiement(optionsPaiement[0]?.cle || 'especes');
    }
  }, [creditClientAutorise, optionPaiement, optionsPaiement]);

  const optionPaiementCourante = useMemo(() => {
    if (optionPaiement === 'credit_client' && creditClientAutorise) {
      const defFr = MODES_PAIEMENT_POS_DEFAUT.find((d) => d.method === 'credit_client')?.label;
      return {
        cle: 'credit_client' as const,
        methode: 'credit_client' as MethodePaiementPos,
        label:
          creditClientConfig && creditClientConfig.label && creditClientConfig.label !== defFr
            ? creditClientConfig.label
            : p.methodeCreditClient,
        requiresReference: Boolean(creditClientConfig?.requiresReference),
      };
    }
    return optionsPaiement.find((o) => o.cle === optionPaiement) || optionsPaiement[0];
  }, [creditClientAutorise, creditClientConfig, optionPaiement, optionsPaiement, p.methodeCreditClient]);

  // Sources résilientes (base Django en ligne, cache opérationnel uniquement hors ligne)
  const produitsSource = useMemo(
    () =>
      enLigne
        ? entreprise.products || []
        : (entreprise.products || []).length > 0
          ? entreprise.products
          : cacheOpPos?.products || [],
    [cacheOpPos?.products, enLigne, entreprise.products]
  );
  const clientsSource = useMemo(
    () =>
      enLigne
        ? entreprise.customers || []
        : (entreprise.customers || []).length > 0
          ? entreprise.customers
          : cacheOpPos?.customers || [],
    [cacheOpPos?.customers, enLigne, entreprise.customers]
  );
  const lotsStockSource = useMemo(
    () =>
      enLigne
        ? entreprise.stockBatches || []
        : (entreprise.stockBatches || []).length > 0
          ? entreprise.stockBatches || []
          : cacheOpPos?.stockBatches || [],
    [cacheOpPos?.stockBatches, enLigne, entreprise.stockBatches]
  );

  // Devises configurées & taux de conversion vers la devise de base
  const devisesDisponibles = useMemo(() => {
    const set = new Set<string>([devise]);
    const ratesList = enLigne
      ? entreprise.exchangeRates || []
      : (entreprise.exchangeRates || []).length > 0
        ? entreprise.exchangeRates || []
        : cacheOpPos?.exchangeRates || [];
    for (const r of ratesList) {
      const codeDev = String(r.currency || '').trim().toUpperCase();
      if (codeDev && Number(r.rateToBase || 0) > 0) set.add(codeDev);
    }
    return Array.from(set);
  }, [cacheOpPos?.exchangeRates, devise, enLigne, entreprise.exchangeRates]);

  const obtenirTauxDeviseVersBase = useCallback(
    (devSrc: string): number => {
      const c = String(devSrc || devise).trim().toUpperCase();
      if (c === devise) return 1;
      const ratesList = enLigne
        ? entreprise.exchangeRates || []
        : (entreprise.exchangeRates || []).length > 0
          ? entreprise.exchangeRates || []
          : cacheOpPos?.exchangeRates || [];
      const found = ratesList.find((r) => String(r.currency || '').trim().toUpperCase() === c);
      const rate = found ? Number(found.rateToBase || 0) : 0;
      return Number.isFinite(rate) && rate > 0 ? rate : 1;
    },
    [cacheOpPos?.exchangeRates, devise, enLigne, entreprise.exchangeRates]
  );

  const deviseTicket: CodeDevise = (txCurrency || devise) as CodeDevise;
  const fxTxToBase = useMemo(
    () => (deviseTicket === devise ? 1 : obtenirTauxDeviseVersBase(deviseTicket)),
    [devise, deviseTicket, obtenirTauxDeviseVersBase]
  );

  const clientSel = useMemo(
    () => (clientId ? clientsSource.find((c) => c.id === clientId) : undefined),
    [clientId, clientsSource]
  );

  useEffect(() => {
    if (!clientSel || clientSel.code === 'CPT-POS') {
      setLoyaltyPointsSaisi('');
    }
  }, [clientSel]);

  // Grille tarifaire active (automatique selon segment/devise ou sélection manuelle)
  const grilleActive = useMemo(() => {
    if (grilleSelectionId === '__NONE__') return null;
    if (grilleSelectionId !== '__AUTO__') {
      return (
        grillesTarifaires.find((g) => g.id === grilleSelectionId && g.isActive !== false) || null
      );
    }
    return trouverGrilleTarifaireActive({
      priceLists: grillesTarifaires,
      customerSegment: clientSel?.segment || 'RETAIL',
      currency: deviseTicket,
      dateIso: dateAujourdhui,
    });
  }, [clientSel?.segment, dateAujourdhui, deviseTicket, grilleSelectionId, grillesTarifaires]);

  const resoudrePrixUnitaireTx = useCallback(
    (prod: Produit, variant?: VarianteProduit | null): number => {
      const catalogBaseCents = Math.max(
        0,
        Math.round(
          Number(
            variant?.salePriceCents !== undefined && variant.salePriceCents !== null
              ? variant.salePriceCents
              : prod.salePriceCents || 0
          )
        )
      );
      const fxPl = grilleActive?.currency
        ? obtenirTauxDeviseVersBase(grilleActive.currency)
        : fxTxToBase;
      return calculerPrixLignePOS({
        catalogPriceCents: catalogBaseCents,
        priceList: grilleActive,
        productId: prod.id,
        fxTxToBase,
        fxPriceListToBase: fxPl,
      }).unitPriceCents;
    },
    [fxTxToBase, grilleActive, obtenirTauxDeviseVersBase]
  );

  // Recalculer automatiquement les lignes non forcées lorsque la grille tarifaire ou la devise ticket change
  useEffect(() => {
    setPanier((prev) => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next = prev.map((l) => {
        if (l.priceOverridden || !l.productId) return l;
        const prod = produitsSource.find((x) => x.id === l.productId);
        if (!prod) return l;
        const variant = l.variantId
          ? (prod.variants || []).find((v) => v.id === l.variantId) || null
          : null;
        const nvPrix = resoudrePrixUnitaireTx(prod, variant);
        if (nvPrix === l.unitPriceCents && l.baseUnitPriceCents === nvPrix) return l;
        changed = true;
        return { ...l, unitPriceCents: nvPrix, baseUnitPriceCents: nvPrix };
      });
      return changed ? next : prev;
    });
  }, [produitsSource, resoudrePrixUnitaireTx]);

  const clientCreditInfo = useMemo(() => {
    if (!clientSel || clientSel.creditLimitCents === undefined || clientSel.creditLimitCents === null) {
      return null;
    }
    const limitCents = Math.max(0, Math.round(Number(clientSel.creditLimitCents)));
    let usedCents = 0;
    for (const d of entreprise.salesDocuments || []) {
      if (
        d.customerId === clientSel.id &&
        (d.type === 'facture' || d.type === 'recu_vente') &&
        d.status !== 'annulée'
      ) {
        const reste = Math.max(0, Number(d.totalCents || 0) - Number(d.paidCents || 0));
        if (reste > 0) {
          const fxDoc =
            d.currency && d.currency !== devise
              ? Number(d.exchangeRate || obtenirTauxDeviseVersBase(d.currency)) || 1
              : 1;
          usedCents += Math.round(reste * fxDoc);
        }
      }
    }
    return {
      usedCents,
      limitCents,
      availableCents: Math.max(0, limitCents - usedCents),
    };
  }, [clientSel, devise, entreprise.salesDocuments, obtenirTauxDeviseVersBase]);

  const autresSessionsOuvertes = useMemo(
    () =>
      sessionsEntreprise.filter(
        (s) => s.status === 'ouverte' && (!sessionCourante || s.id !== sessionCourante.id)
      ),
    [sessionsEntreprise, sessionCourante]
  );

  const ouvrirModaleMouvementsCaisse = useCallback(async () => {
    setMvtType('entree');
    setMvtMontantSaisi('');
    setMvtMotif('');
    setMvtCibleSessionId('');
    setModaleMouvementsOuverte(true);
    await chargerSessionCourante();
    const rep = await clientApi.listerMouvementsCaissePOS(sessionCourante?.id);
    if (rep.ok) {
      setMouvementsSession(rep.movements);
    } else if (!enLigne) {
      setMouvementsSession(
        (entreprise.posCashMovements || []).filter(
          (m) => !sessionCourante || m.sessionId === sessionCourante.id
        )
      );
    }
  }, [chargerSessionCourante, enLigne, entreprise.posCashMovements, sessionCourante]);

  // Carte des taux de taxe actifs (hors retenues à la source)
  const taxesParId = useMemo(() => {
    const map = new Map<string, number>();
    const listTaxes = enLigne
      ? entreprise.taxRates || []
      : (entreprise.taxRates || []).length > 0
        ? entreprise.taxRates || []
        : cacheOpPos?.taxRates || [];
    for (const tx of listTaxes) {
      if (tx.isActive && !tx.isWithholding) {
        map.set(tx.id, Number(tx.ratePercent || 0));
      }
    }
    return map;
  }, [cacheOpPos?.taxRates, enLigne, entreprise.taxRates]);

  // Déductions de stock déjà consommées par la file hors-ligne + le panier en cours
  const deductionsHorsLigne = useMemo(
    () => calculerDeductionsStockHorsLigne(fileAttente),
    [fileAttente]
  );
  const deductionsVariantesHorsLigne = useMemo(
    () => calculerDeductionsStockVariantesHorsLigne(fileAttente),
    [fileAttente]
  );
  const quantitesDansPanier = useMemo(() => {
    const map: Record<string, number> = {};
    for (const l of panier) {
      if (l.productId) map[l.productId] = (map[l.productId] || 0) + l.quantity;
    }
    return map;
  }, [panier]);
  const quantitesVariantesDansPanier = useMemo(() => {
    const map: Record<string, number> = {};
    for (const l of panier) {
      if (l.productId && l.variantId) {
        const cle = `${l.productId}::${l.variantId}`;
        map[cle] = (map[cle] || 0) + l.quantity;
      }
    }
    return map;
  }, [panier]);

  const obtenirStockDisponible = useCallback(
    (prod: Produit) => {
      const base =
        Array.isArray(prod.variants) && prod.variants.length > 0
          ? prod.variants.reduce((acc, v) => acc + Number(v.stockQty || 0), 0)
          : Number(prod.stockQty || 0);
      const off = deductionsHorsLigne[prod.id] || 0;
      const cart = quantitesDansPanier[prod.id] || 0;
      return Number((base - off - cart).toFixed(3));
    },
    [deductionsHorsLigne, quantitesDansPanier]
  );

  const obtenirStockVarianteDisponible = useCallback(
    (prodId: string, variant: VarianteProduit) => {
      const cle = `${prodId}::${variant.id}`;
      const base = Number(variant.stockQty || 0);
      const off = deductionsVariantesHorsLigne[cle] || 0;
      const cart = quantitesVariantesDansPanier[cle] || 0;
      return Number((base - off - cart).toFixed(3));
    },
    [deductionsVariantesHorsLigne, quantitesVariantesDansPanier]
  );

  // Produits actifs & catégories (ordre chronologique décroissant : plus récents en premier)
  const produitsActifs = useMemo(
    () => trierProduitsChronoDecroissant(produitsSource.filter((pr) => pr.isActive !== false)),
    [produitsSource]
  );

  const typesDisponibles = useMemo(() => {
    const comptes: Record<'produit' | 'service' | 'lot', number> = {
      produit: 0,
      service: 0,
      lot: 0,
    };
    for (const pr of produitsActifs) {
      if (pr.type === 'service') comptes.service += 1;
      else if (pr.type === 'lot') comptes.lot += 1;
      else comptes.produit += 1;
    }
    return (
      [
        { id: 'produit' as const, label: p.typeProduit, count: comptes.produit },
        { id: 'service' as const, label: p.typeService, count: comptes.service },
        { id: 'lot' as const, label: p.typeLot, count: comptes.lot },
      ]
    ).filter((tItem) => tItem.count > 0);
  }, [produitsActifs, p.typeLot, p.typeProduit, p.typeService]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const pr of produitsActifs) {
      if (typeActif !== '__ALL__' && pr.type !== typeActif) continue;
      const cat = (pr.category || '').trim();
      if (cat) set.add(cat);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [produitsActifs, typeActif]);

  useEffect(() => {
    if (categorieActive !== '__ALL__' && !categories.includes(categorieActive)) {
      setCategorieActive('__ALL__');
    }
  }, [categorieActive, categories]);

  const produitsFiltres = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    const qCode = normaliserCodeBarreStrict(recherche).toLowerCase();
    return produitsActifs.filter((pr) => {
      if (typeActif !== '__ALL__' && pr.type !== typeActif) {
        return false;
      }
      if (categorieActive !== '__ALL__' && (pr.category || '').trim() !== categorieActive) {
        return false;
      }
      if (!q) return true;
      const tousCodes = listerCodesBarresProduit(pr);
      return (
        pr.name.toLowerCase().includes(q) ||
        (pr.brand || '').toLowerCase().includes(q) ||
        (pr.sku || '').toLowerCase().includes(q) ||
        tousCodes.some((c) => c.toLowerCase().includes(q)) ||
        (Boolean(qCode) &&
          (tousCodes.some((c) => c.toLowerCase().includes(qCode)) ||
            produitPossedeCodeBarre(pr, qCode))) ||
        (pr.category || '').toLowerCase().includes(q)
      );
    });
  }, [produitsActifs, typeActif, categorieActive, recherche]);

  const afficherFeedbackScan = useCallback(
    (type: 'ok' | 'err', texte: string, codeInconnu?: string) => {
      setFeedbackScan({ type, texte, codeInconnu });
    },
    []
  );

  useEffect(() => {
    if (!feedbackScan) return;
    const delai = feedbackScan.codeInconnu ? 9000 : 2800;
    const timer = window.setTimeout(() => setFeedbackScan(null), delai);
    return () => window.clearTimeout(timer);
  }, [feedbackScan]);

  useEffect(() => {
    if (panier.length === 0) {
      setDernierCodeAffiche(null);
    }
  }, [panier.length]);

  const ajouterProduitAuPanier = useCallback(
    (prod: Produit, depuisScan = false, variant?: VarianteProduit | null) => {
      const variantesActives = Array.isArray(prod.variants)
        ? prod.variants.filter((v) => v.isActive !== false)
        : [];
      if (!variant && variantesActives.length > 0) {
        setProduitVarianteModal(prod);
        return;
      }

      const ratePct = prod.taxRateId ? taxesParId.get(prod.taxRateId) ?? 0 : 0;
      const codePrincipal =
        variant?.barcode?.trim() ||
        prod.barcode?.trim() ||
        listerCodesBarresProduit(prod)[0] ||
        variant?.sku?.trim() ||
        prod.sku?.trim() ||
        '';
      const nomLigne = variant ? `${prod.name} — ${variant.label}` : prod.name;
      const prixUnitaire = resoudrePrixUnitaireTx(prod, variant);
      const lotsProduit = lotsStockSource.filter((l) => l.productId === prod.id);
      const lotFefoDefaut = prod.trackBatches
        ? selectionnerLotsFEFO(lotsProduit, 1, {
            warehouseId: sessionCourante?.warehouseId,
            dateRef: dateAujourdhui,
          }).allocations[0]?.batchNumber
        : undefined;
      const estStocke = Boolean(prod.trackInventory && prod.type !== 'service');
      const stockDisponible = variant
        ? obtenirStockVarianteDisponible(prod.id, variant)
        : obtenirStockDisponible(prod);
      if (estStocke && stockDisponible <= 0) {
        afficherNotification({
          title: variant ? `${nomLigne}` : prod.name,
          description: t('pos.stockEpuise', undefined, { qty: 0 }),
          variant: 'erreur',
        });
        if (bipActif) jouerBipScanner(false);
        return;
      }

      setDernierCodeAffiche(codePrincipal ? { code: codePrincipal, nom: nomLigne } : null);
      setPanier((prev) => {
        const idx = prev.findIndex(
          (l) =>
            l.productId === prod.id &&
            (l.variantId || '') === (variant?.id || '') &&
            l.discountPercent === 0 &&
            !l.priceOverridden &&
            !prod.trackSerials
        );
        if (idx >= 0) {
          const copie = [...prev];
          copie[idx] = { ...copie[idx], quantity: Number((copie[idx].quantity + 1).toFixed(3)) };
          return copie;
        }
        return [
          ...prev,
          {
            key: `p_${prod.id}_${variant?.id || 'base'}_${Date.now().toString(36)}`,
            productId: prod.id,
            variantId: variant?.id,
            variantLabel: variant?.label,
            ...(lotFefoDefaut ? { batchNumber: lotFefoDefaut } : {}),
            ...(prod.trackSerials ? { serialNumbersInput: '' } : {}),
            sku: variant?.sku || prod.sku,
            description: nomLigne,
            unitPriceCents: prixUnitaire,
            baseUnitPriceCents: prixUnitaire,
            priceOverridden: false,
            quantity: 1,
            discountPercent: 0,
            taxRateId: prod.taxRateId || '',
            taxRatePercent: ratePct,
            trackInventory: Boolean(prod.trackInventory && prod.type !== 'service'),
          },
        ];
      });
      if (bipActif) jouerBipScanner(true);
      if (depuisScan) {
        afficherFeedbackScan('ok', t('pos.scanAjoute', undefined, { nom: nomLigne }));
      }
      if (!scannerCameraOuvert && !codeCreationRapide) {
        window.setTimeout(() => champRechercheRef.current?.focus(), 20);
      }
    },
    [
      afficherFeedbackScan,
      afficherNotification,
      bipActif,
      codeCreationRapide,
      dateAujourdhui,
      lotsStockSource,
      obtenirStockDisponible,
      obtenirStockVarianteDisponible,
      resoudrePrixUnitaireTx,
      scannerCameraOuvert,
      sessionCourante?.warehouseId,
      t,
      taxesParId,
    ]
  );

  const validerEditionPrixLigne = useCallback(
    (lineKey: string) => {
      if (!perms.peutModifierPrixPos) {
        setLignePrixEditionKey(null);
        return;
      }
      const val = Number(prixEditionSaisi.replace(',', '.').trim());
      if (Number.isFinite(val) && val >= 0) {
        const newCents = Math.round(val * 100);
        setPanier((prev) =>
          prev.map((l) => {
            if (l.key !== lineKey) return l;
            const orig = l.baseUnitPriceCents ?? l.unitPriceCents;
            return {
              ...l,
              baseUnitPriceCents: orig,
              unitPriceCents: newCents,
              priceOverridden: newCents !== orig,
            };
          })
        );
      }
      setLignePrixEditionKey(null);
    },
    [perms.peutModifierPrixPos, prixEditionSaisi]
  );

  const traiterScanCodeBarres = useCallback(
    async (codeBrut: string): Promise<boolean> => {
      const brutPropre = codeBrut.trim();
      const code = brutPropre.toLowerCase();
      if (!code) return false;

      const maintenant = Date.now();
      const codeNorm = normaliserCodeBarreStrict(brutPropre);
      if (estScanDoublonRapide(dernierScanRef.current, codeNorm || brutPropre, maintenant)) {
        setRecherche('');
        window.setTimeout(() => champRechercheRef.current?.focus(), 15);
        return true;
      }
      dernierScanRef.current = { code: codeNorm || brutPropre, timestamp: maintenant };

      const exact = produitsActifs.find(
        (pr) =>
          produitPossedeCodeBarre(pr, brutPropre) ||
          (pr.sku && pr.sku.trim().toLowerCase() === code) ||
          (Array.isArray(pr.variants) &&
            pr.variants.some((v) => v.sku && v.sku.trim().toLowerCase() === code)) ||
          pr.name.trim().toLowerCase() === code
      );
      if (exact) {
        const matchedVar =
          resoudreVarianteParCodeBarre(exact, brutPropre) ||
          (Array.isArray(exact.variants)
            ? exact.variants.find((v) => v.sku && v.sku.trim().toLowerCase() === code) || null
            : null);
        ajouterProduitAuPanier(exact, true, matchedVar);
        setRecherche('');
        return true;
      }

      if (enLigne && codeNorm.length >= 3) {
        setRechercheScanEnCours(true);
        try {
          const rep = await clientApi.rechercherProduitParCodeBarre(codeNorm);
          if (rep.ok && rep.produit && rep.produit.isActive !== false) {
            const matchedVar =
              rep.matchedVariant || resoudreVarianteParCodeBarre(rep.produit, codeNorm || brutPropre);
            ajouterProduitAuPanier(rep.produit, true, matchedVar);
            setRecherche('');
            return true;
          }
          if (rep.networkError) {
            if (bipActif) jouerBipScanner(false);
            afficherFeedbackScan(
              'err',
              'Erreur réseau lors de la recherche serveur. Vérifiez la connexion ou continuez avec le catalogue hors-ligne.'
            );
            window.setTimeout(() => champRechercheRef.current?.focus(), 20);
            return false;
          }
        } catch {
          if (bipActif) jouerBipScanner(false);
          afficherFeedbackScan(
            'err',
            'Erreur réseau lors de la recherche serveur. Le catalogue hors-ligne reste disponible.'
          );
          window.setTimeout(() => champRechercheRef.current?.focus(), 20);
          return false;
        } finally {
          setRechercheScanEnCours(false);
        }
      }

      if (bipActif) jouerBipScanner(false);
      afficherFeedbackScan(
        'err',
        `Produit introuvable pour le code « ${codeNorm || brutPropre} ».`,
        codeNorm || brutPropre
      );
      setRecherche('');
      window.setTimeout(() => champRechercheRef.current?.focus(), 20);
      return false;
    },
    [afficherFeedbackScan, ajouterProduitAuPanier, bipActif, enLigne, produitsActifs]
  );

  // Détection automatique d'un lecteur code-barres USB (mode émulation clavier / keyboard-wedge)
  const tamponScanRef = useRef<{ chars: string; lastTs: number }>({ chars: '', lastTs: 0 });
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        scannerCameraOuvert ||
        codeCreationRapide ||
        modalePaniersAttenteOuverte ||
        modaleMouvementsOuverte ||
        modalePromosOuverte ||
        modaleGrillesOuverte ||
        modalePostesOuverte ||
        modaleOuvrirSessionOuverte ||
        modaleCloturerSessionOuverte ||
        Boolean(ticketAnnulationCible) ||
        Boolean(ticketRetourCible)
      ) {
        return;
      }
      if (ticketAffiche) {
        if (e.key === 'Escape') {
          setTicketAffiche(null);
          window.setTimeout(() => champRechercheRef.current?.focus(), 60);
        }
        return;
      }
      const cible = e.target as HTMLElement | null;
      const tag = cible?.tagName?.toLowerCase();
      const dansChamp =
        tag === 'input' || tag === 'textarea' || tag === 'select' || cible?.isContentEditable;

      if (e.key === 'F2' || (e.key === '/' && !dansChamp)) {
        e.preventDefault();
        setOnglet('caisse');
        window.setTimeout(() => champRechercheRef.current?.focus(), 20);
        return;
      }
      if (dansChamp) return;

      const maintenant = Date.now();
      if (e.key === 'Enter' && tamponScanRef.current.chars.length >= 3) {
        e.preventDefault();
        const code = tamponScanRef.current.chars;
        tamponScanRef.current = { chars: '', lastTs: 0 };
        setOnglet('caisse');
        void traiterScanCodeBarres(code);
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (maintenant - tamponScanRef.current.lastTs > 75) {
          tamponScanRef.current.chars = e.key;
        } else {
          tamponScanRef.current.chars += e.key;
        }
        tamponScanRef.current.lastTs = maintenant;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    codeCreationRapide,
    modaleCloturerSessionOuverte,
    modaleGrillesOuverte,
    modaleMouvementsOuverte,
    modaleOuvrirSessionOuverte,
    modalePaniersAttenteOuverte,
    modalePostesOuverte,
    modalePromosOuverte,
    scannerCameraOuvert,
    ticketAffiche,
    ticketAnnulationCible,
    ticketRetourCible,
    traiterScanCodeBarres,
  ]);

  // Calcul exact des totaux du panier en devise de transaction (identique à la formule serveur Django & Express)
  const calculsPanier = useMemo(() => {
    const remGlob = Math.max(0, Math.min(100, Number(remiseGlobalePct) || 0));
    let subtotalCents = 0;
    let discountLignesCents = 0;
    const inter = panier.map((l) => {
      const brut = Math.round(l.quantity * l.unitPriceCents);
      const discPct = Math.max(0, Math.min(100, Number(l.discountPercent) || 0));
      const remLigne = Math.round((brut * discPct) / 100);
      const netAvantPanier = Math.max(0, brut - remLigne);
      subtotalCents += brut;
      discountLignesCents += remLigne;
      return { l, netAvantPanier, discPct };
    });
    const netAvantRemisePanier = Math.max(0, subtotalCents - discountLignesCents);
    const remiseManuellePanierCents = Math.round((netAvantRemisePanier * remGlob) / 100);
    const baseApresRemiseManuelle = Math.max(0, netAvantRemisePanier - remiseManuellePanierCents);

    let promoCode: string | undefined;
    let promoDiscountCents = 0;
    if (promoAppliquee && promoAppliquee.isActive !== false) {
      const vFrom = promoAppliquee.validFrom ? String(promoAppliquee.validFrom).slice(0, 10) : '';
      const vTo = promoAppliquee.validTo ? String(promoAppliquee.validTo).slice(0, 10) : '';
      const dateOk = (!vFrom || dateAujourdhui >= vFrom) && (!vTo || dateAujourdhui <= vTo);
      const promoDev = String(promoAppliquee.currency || devise).toUpperCase();
      const fxPromoToTx =
        promoDev === deviseTicket
          ? 1
          : (obtenirTauxDeviseVersBase(promoDev) || 1) / (fxTxToBase || 1);
      const minSub = Math.round(Number(promoAppliquee.minSubtotalCents || 0) * fxPromoToTx);
      if (dateOk && (minSub <= 0 || baseApresRemiseManuelle >= minSub)) {
        promoCode = promoAppliquee.code;
        if (promoAppliquee.type === 'PERCENTAGE') {
          const pct = Math.max(0, Math.min(100, Number(promoAppliquee.value || 0)));
          promoDiscountCents = Math.min(
            baseApresRemiseManuelle,
            Math.round((baseApresRemiseManuelle * pct) / 100)
          );
        } else {
          promoDiscountCents = Math.min(
            baseApresRemiseManuelle,
            Math.max(0, Math.round(Number(promoAppliquee.value || 0) * fxPromoToTx))
          );
        }
      }
    }

    const baseApresPromo = Math.max(0, baseApresRemiseManuelle - promoDiscountCents);
    const isWalkIn = !clientSel || clientSel.code === 'CPT-POS';
    const availableLoyaltyPoints = Math.max(0, Math.floor(Number(clientSel?.loyaltyPoints || 0)));
    const requestedLoyaltyPoints = Math.max(0, Math.floor(Number(loyaltyPointsSaisi || 0) || 0));
    const fidPre = calculerFidelitePOS({
      netRemainingTxCents: baseApresPromo,
      requestedPoints: requestedLoyaltyPoints,
      availablePoints: availableLoyaltyPoints,
      fxTxToBase,
      paidTxCents: baseApresPromo,
      isWalkIn,
    });
    const loyaltyPointsUsed = fidPre.pointsUsed;
    const loyaltyDiscountCents = fidPre.discountTxCents;

    const remisePanierCents = Math.min(
      netAvantRemisePanier,
      remiseManuellePanierCents + promoDiscountCents + loyaltyDiscountCents
    );
    const discountTotalCents = discountLignesCents + remisePanierCents;
    const remisesHorsPromoCents = Math.max(
      0,
      discountTotalCents - promoDiscountCents - loyaltyDiscountCents
    );
    let taxTotalCents = 0;

    const lignesPayload: LigneVentePosPayload[] = inter.map(({ l, netAvantPanier, discPct }) => {
      const partRem =
        netAvantRemisePanier > 0 && remisePanierCents > 0
          ? Math.round((netAvantPanier * remisePanierCents) / netAvantRemisePanier)
          : 0;
      const baseHt = Math.max(0, netAvantPanier - partRem);
      const taxCents = Math.round((baseHt * l.taxRatePercent) / 100);
      taxTotalCents += taxCents;
      const serialsParsed = l.serialNumbersInput
        ? l.serialNumbersInput
            .split(/[,;\n]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
      return {
        productId: l.productId,
        ...(l.variantId ? { variantId: l.variantId, variantLabel: l.variantLabel } : {}),
        ...(l.batchNumber ? { batchNumber: l.batchNumber } : {}),
        ...(serialsParsed && serialsParsed.length > 0 ? { serialNumbers: serialsParsed } : {}),
        sku: l.sku,
        description: l.description,
        quantity: l.quantity,
        unitPriceCents: l.unitPriceCents,
        ...(l.priceOverridden
          ? {
              priceOverridden: true,
              originalUnitPriceCents: l.baseUnitPriceCents ?? l.unitPriceCents,
            }
          : {}),
        discountPercent: discPct,
        taxRateId: l.taxRateId || undefined,
        taxRatePercent: l.taxRatePercent,
        subtotalCents: baseHt,
        taxCents,
        totalCents: baseHt + taxCents,
      };
    });

    const netHtCents = Math.max(0, subtotalCents - discountTotalCents);
    const totalCents = netHtCents + taxTotalCents;
    const maxLoyaltyPoints = isWalkIn
      ? 0
      : Math.min(availableLoyaltyPoints, Math.floor(Math.round(baseApresPromo * fxTxToBase) / 100));
    const loyaltyPointsEarned = isWalkIn
      ? 0
      : Math.max(0, Math.floor(Math.round(totalCents * fxTxToBase) / 10000));

    return {
      subtotalCents,
      discountTotalCents,
      remisesHorsPromoCents,
      promoCode,
      promoDiscountCents,
      loyaltyPointsUsed,
      loyaltyDiscountCents,
      loyaltyPointsEarned,
      maxLoyaltyPoints,
      taxTotalCents,
      totalCents,
      lignesPayload,
      nbArticles: Number(panier.reduce((acc, l) => acc + l.quantity, 0).toFixed(3)),
    };
  }, [
    clientSel,
    dateAujourdhui,
    devise,
    deviseTicket,
    fxTxToBase,
    loyaltyPointsSaisi,
    obtenirTauxDeviseVersBase,
    panier,
    promoAppliquee,
    remiseGlobalePct,
  ]);

  const appliquerCodePromo = useCallback(() => {
    const code = promoCodeSaisi.trim().toUpperCase();
    if (!code) return;
    const trouve = promotionsPos.find(
      (pr) => String(pr.code || '').trim().toUpperCase() === code
    );
    if (!trouve || trouve.isActive === false) {
      setPromoAppliquee(null);
      setPromoErreur(p.promoInvalide);
      return;
    }
    const vFrom = trouve.validFrom ? String(trouve.validFrom).slice(0, 10) : '';
    const vTo = trouve.validTo ? String(trouve.validTo).slice(0, 10) : '';
    if ((vFrom && dateAujourdhui < vFrom) || (vTo && dateAujourdhui > vTo)) {
      setPromoAppliquee(null);
      setPromoErreur(p.promoInvalide);
      return;
    }
    const promoDev = String(trouve.currency || devise).toUpperCase();
    const fxPromoToTx =
      promoDev === deviseTicket ? 1 : (obtenirTauxDeviseVersBase(promoDev) || 1) / (fxTxToBase || 1);
    const minSub = Math.round(Number(trouve.minSubtotalCents || 0) * fxPromoToTx);
    const remGlob = Math.max(0, Math.min(100, Number(remiseGlobalePct) || 0));
    let subBrut = 0;
    let remLignes = 0;
    for (const l of panier) {
      const b = Math.round(l.quantity * l.unitPriceCents);
      subBrut += b;
      remLignes += Math.round((b * Math.max(0, Math.min(100, Number(l.discountPercent) || 0))) / 100);
    }
    const netAvant = Math.max(0, subBrut - remLignes);
    const baseApres = Math.max(0, netAvant - Math.round((netAvant * remGlob) / 100));
    if (minSub > 0 && baseApres < minSub) {
      setPromoAppliquee(null);
      setPromoErreur(
        t('pos.promoMinNonAtteint', undefined, { min: formaterMontant(minSub, deviseTicket) })
      );
      return;
    }
    const estRemise =
      trouve.type === 'PERCENTAGE'
        ? Math.min(baseApres, Math.round((baseApres * Math.min(100, Number(trouve.value || 0))) / 100))
        : Math.min(baseApres, Math.max(0, Math.round(Number(trouve.value || 0) * fxPromoToTx)));
    setPromoAppliquee(trouve);
    setPromoErreur('');
    afficherNotification({
      title: t('pos.promoAppliquee', undefined, {
        code: trouve.code,
        montant: formaterMontant(estRemise, deviseTicket),
      }),
      variant: 'succes',
    });
  }, [
    afficherNotification,
    dateAujourdhui,
    devise,
    deviseTicket,
    fxTxToBase,
    obtenirTauxDeviseVersBase,
    p.promoInvalide,
    panier,
    promoCodeSaisi,
    promotionsPos,
    remiseGlobalePct,
    t,
  ]);

  // Mise en attente et reprise de paniers (localStorage / IndexedDB par entreprise)
  const mettrePanierEnAttente = useCallback(() => {
    if (panier.length === 0) return;
    const label = clientSel?.name || panier[0]?.description || p.panierTitre;
    const held: PanierEnAttentePOS = {
      id: `held_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      companyId,
      label,
      createdAt: new Date().toISOString(),
      customerId: clientId,
      customerName: clientSel?.name,
      txCurrency: deviseTicket,
      priceListId:
        grilleSelectionId !== '__AUTO__' && grilleSelectionId !== '__NONE__'
          ? grilleSelectionId
          : grilleActive?.id,
      loyaltyPointsRedeemed: calculsPanier.loyaltyPointsUsed || undefined,
      cartDiscountPercent: remiseGlobalePct,
      promoCode: promoAppliquee?.code,
      notes: noteTicket.trim() || undefined,
      lines: panier.map((l) => ({
        id: l.key,
        productId: l.productId,
        variantId: l.variantId,
        variantLabel: l.variantLabel,
        batchNumber: l.batchNumber,
        serialNumbers: l.serialNumbersInput
          ? l.serialNumbersInput
              .split(/[,;\n]+/)
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
        sku: l.sku,
        description: l.description,
        quantity: l.quantity,
        unitPriceCents: l.unitPriceCents,
        baseUnitPriceCents: l.baseUnitPriceCents,
        priceOverridden: l.priceOverridden,
        discountPercent: l.discountPercent,
        taxRateId: l.taxRateId,
        taxRatePercent: l.taxRatePercent,
        trackInventory: l.trackInventory,
        availableStock: 0,
      })),
    };
    setPaniersAttente(sauvegarderPanierPosEnAttente(companyId, held));
    setPanier([]);
    setRemiseGlobalePct(0);
    setPromoAppliquee(null);
    setPromoCodeSaisi('');
    setPromoErreur('');
    setLoyaltyPointsSaisi('');
    setSinglePaymentRef('');
    setNoteTicket('');
    setClientId('');
    setMontantRemisSaisi('');
    setSplitModeActif(false);
    setLignesSplit([]);
    setLignePrixEditionKey(null);
    afficherNotification({
      title: t('pos.panierMisEnAttente', undefined, { label }),
      variant: 'info',
    });
  }, [
    afficherNotification,
    calculsPanier.loyaltyPointsUsed,
    clientId,
    clientSel?.name,
    companyId,
    deviseTicket,
    grilleActive?.id,
    grilleSelectionId,
    noteTicket,
    p.panierTitre,
    panier,
    promoAppliquee?.code,
    remiseGlobalePct,
    t,
  ]);

  const reprendrePanierEnAttente = useCallback(
    (held: PanierEnAttentePOS) => {
      setPanier(
        held.lines.map((l, idx) => ({
          key: l.id || `rec_${Date.now().toString(36)}_${idx}`,
          productId: l.productId,
          variantId: l.variantId,
          variantLabel: l.variantLabel,
          batchNumber: l.batchNumber,
          serialNumbersInput: Array.isArray(l.serialNumbers) ? l.serialNumbers.join(', ') : undefined,
          sku: l.sku,
          description: l.description,
          unitPriceCents: l.unitPriceCents,
          baseUnitPriceCents: l.baseUnitPriceCents ?? l.unitPriceCents,
          priceOverridden: l.priceOverridden,
          quantity: l.quantity,
          discountPercent: l.discountPercent,
          taxRateId: l.taxRateId,
          taxRatePercent: l.taxRatePercent,
          trackInventory: l.trackInventory,
        }))
      );
      setClientId(held.customerId || '');
      if (held.txCurrency) setTxCurrency(held.txCurrency);
      if (held.priceListId) setGrilleSelectionId(held.priceListId);
      setLoyaltyPointsSaisi(
        held.loyaltyPointsRedeemed && held.loyaltyPointsRedeemed > 0
          ? String(held.loyaltyPointsRedeemed)
          : ''
      );
      setRemiseGlobalePct(held.cartDiscountPercent || 0);
      setNoteTicket(held.notes || '');
      if (held.promoCode) {
        const promoMatch = promotionsPos.find(
          (pr) => pr.code.trim().toUpperCase() === held.promoCode!.trim().toUpperCase()
        );
        setPromoCodeSaisi(held.promoCode);
        setPromoAppliquee(promoMatch || null);
      } else {
        setPromoCodeSaisi('');
        setPromoAppliquee(null);
      }
      setPromoErreur('');
      setLignePrixEditionKey(null);
      setPaniersAttente(supprimerPanierPosEnAttente(companyId, held.id));
      setModalePaniersAttenteOuverte(false);
      setOnglet('caisse');
      afficherNotification({ title: p.panierRepris, variant: 'succes' });
    },
    [afficherNotification, companyId, p.panierRepris, promotionsPos]
  );

  // Calculs paiements simples & fractionnés multi-devises
  const basculerModeSplit = useCallback(() => {
    if (!splitModeActif) {
      const methInit: MethodePaiementPos =
        optionPaiementCourante.methode === 'credit_client' && !clientId
          ? 'especes'
          : optionPaiementCourante.methode;
      const labelInit =
        methInit === 'credit_client' ? p.methodeCreditClient : optionPaiementCourante.label;
      setLignesSplit([
        {
          id: `sp_${Date.now().toString(36)}_0`,
          method: methInit,
          channelLabel: labelInit,
          currency: deviseTicket,
          amountInput: (calculsPanier.totalCents / 100).toFixed(2),
          reference: '',
        },
      ]);
      setSplitModeActif(true);
    } else {
      setSplitModeActif(false);
    }
  }, [
    calculsPanier.totalCents,
    clientId,
    deviseTicket,
    optionPaiementCourante.label,
    optionPaiementCourante.methode,
    p.methodeCreditClient,
    splitModeActif,
  ]);

  const splitTotals = useMemo(() => {
    let totalBaseCents = 0;
    let cashBaseCents = 0;
    let creditBaseCents = 0;
    let nonCashBaseCents = 0;
    const paymentsPayload: LignePaiementPosPayload[] = [];

    for (const ls of lignesSplit) {
      const fxPToBase = obtenirTauxDeviseVersBase(ls.currency);
      const fxToTx = ls.currency === deviseTicket ? 1 : fxPToBase / (fxTxToBase || 1);
      const val = Number(ls.amountInput.replace(',', '.').trim() || '0');
      const origCents = Number.isFinite(val) && val > 0 ? Math.round(val * 100) : 0;
      if (origCents <= 0) continue;
      const txEquivCents = ls.currency === deviseTicket ? origCents : Math.round(origCents * fxToTx);
      totalBaseCents += txEquivCents;
      if (ls.method === 'especes') cashBaseCents += txEquivCents;
      else if (ls.method === 'credit_client') creditBaseCents += txEquivCents;
      else nonCashBaseCents += txEquivCents;

      paymentsPayload.push({
        method: ls.method,
        channelLabel: ls.channelLabel,
        currency: ls.currency,
        exchangeRate: fxPToBase,
        originalAmountCents: origCents,
        amountCents: txEquivCents,
        ...(ls.reference.trim() ? { reference: ls.reference.trim().slice(0, 80) } : {}),
        ...(compteBancaireId ? { bankAccountId: compteBancaireId } : {}),
      });
    }

    const changeDueCents =
      cashBaseCents > 0
        ? Math.min(cashBaseCents, Math.max(0, totalBaseCents - calculsPanier.totalCents))
        : 0;
    const creditBalanceCents = Math.min(calculsPanier.totalCents, creditBaseCents);

    return {
      totalBaseCents,
      cashBaseCents,
      creditBaseCents,
      nonCashBaseCents,
      changeDueCents,
      creditBalanceCents,
      paymentsPayload,
    };
  }, [
    calculsPanier.totalCents,
    compteBancaireId,
    deviseTicket,
    fxTxToBase,
    lignesSplit,
    obtenirTauxDeviseVersBase,
  ]);

  const montantRemisCents = useMemo(() => {
    if (optionPaiementCourante.methode !== 'especes') return calculsPanier.totalCents;
    const nettoyee = montantRemisSaisi.replace(',', '.').trim();
    if (!nettoyee) return calculsPanier.totalCents;
    const val = Number(nettoyee);
    if (!Number.isFinite(val) || val < 0) return 0;
    return Math.round(val * 100);
  }, [calculsPanier.totalCents, montantRemisSaisi, optionPaiementCourante.methode]);

  const especesInsuffisantes =
    !splitModeActif &&
    optionPaiementCourante.methode === 'especes' &&
    montantRemisSaisi.trim() !== '' &&
    montantRemisCents < calculsPanier.totalCents;

  const renduMonnaieCents =
    optionPaiementCourante.methode === 'especes'
      ? Math.max(0, montantRemisCents - calculsPanier.totalCents)
      : 0;

  const erreurCreditClient = useMemo(() => {
    const creditDemandeTx = splitModeActif
      ? splitTotals.creditBaseCents
      : optionPaiement === 'credit_client'
        ? calculsPanier.totalCents
        : 0;
    if (creditDemandeTx <= 0) return '';
    if (!clientId || !clientSel || clientSel.code === 'CPT-POS') {
      return p.splitCreditRequisClient;
    }
    const creditDemandeBase = Math.round(creditDemandeTx * (fxTxToBase || 1));
    if (clientCreditInfo && creditDemandeBase > clientCreditInfo.availableCents) {
      return t('pos.splitPlafondDepasse', undefined, {
        dispo: formaterMontant(clientCreditInfo.availableCents, devise),
      });
    }
    return '';
  }, [
    calculsPanier.totalCents,
    clientCreditInfo,
    clientId,
    clientSel,
    devise,
    fxTxToBase,
    optionPaiement,
    p.splitCreditRequisClient,
    splitModeActif,
    splitTotals.creditBaseCents,
    t,
  ]);

  const serialsErreur = useMemo(() => {
    for (const l of panier) {
      if (!l.productId) continue;
      const prod = produitsSource.find((x) => x.id === l.productId);
      if (!prod?.trackSerials) continue;
      const serials = (l.serialNumbersInput || '')
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const uniqueSerials = new Set(serials.map((s) => s.toLowerCase()));
      if (!Number.isInteger(l.quantity) || l.quantity <= 0 || uniqueSerials.size !== l.quantity) {
        return t('pos.serialsCountMismatch', undefined, {
          qty: l.quantity,
          nom: l.description,
        });
      }
    }
    return '';
  }, [panier, produitsSource, t]);

  const erreurReferencePaiement = useMemo(() => {
    if (calculsPanier.totalCents <= 0) return '';
    if (splitModeActif) {
      for (const ls of lignesSplit) {
        const val = Number(ls.amountInput.replace(',', '.').trim() || '0');
        if (!Number.isFinite(val) || val <= 0) continue;
        if (mapConfigPaiement.get(ls.method)?.requiresReference && !ls.reference.trim()) {
          return p.referenceRequiseErreur;
        }
      }
      return '';
    }
    if (optionPaiementCourante?.requiresReference && !singlePaymentRef.trim()) {
      return p.referenceRequiseErreur;
    }
    return '';
  }, [
    calculsPanier.totalCents,
    lignesSplit,
    mapConfigPaiement,
    optionPaiementCourante?.requiresReference,
    p.referenceRequiseErreur,
    singlePaymentRef,
    splitModeActif,
  ]);

  const paiementInvalide =
    Boolean(erreurCreditClient) ||
    Boolean(serialsErreur) ||
    Boolean(erreurReferencePaiement) ||
    (splitModeActif
      ? calculsPanier.totalCents > 0 &&
        (splitTotals.totalBaseCents < calculsPanier.totalCents ||
          splitTotals.paymentsPayload.length === 0)
      : especesInsuffisantes);

  const coupuresRapides = useMemo(
    () => calculerCoupuresRapides(calculsPanier.totalCents, deviseTicket),
    [calculsPanier.totalCents, deviseTicket]
  );

  // Synchronisation automatique et manuelle des ventes hors-ligne
  const synchroniserFileAttente = useCallback(
    async (silencieuxSiVide = false, cibleTxId?: string) => {
      if (synchroVerrouRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (estAbonnementVerrouille(abonnementActif)) {
        if (!silencieuxSiVide) {
          afficherNotification({ title: p.synchroBloqueeExpire, variant: 'erreur' });
        }
        return;
      }

      const file = listerVentesPosEnAttente(companyId);
      const aTraiter = cibleTxId
        ? file.filter((v) => v.posTxId === cibleTxId)
        : [...file].reverse();

      if (aTraiter.length === 0) {
        if (!silencieuxSiVide) setFileAttente([]);
        return;
      }

      synchroVerrouRef.current = true;
      setSynchroEnCours(true);
      let succes = 0;
      let erreurs = 0;
      let expire = false;

      try {
        for (const item of aTraiter) {
          const res = await clientApi.encaisserVentePOS({
            posTxId: item.payload.posTxId,
            occurredAt: item.payload.occurredAt,
            date: item.payload.date,
            ...(item.payload.txCurrency ? { txCurrency: item.payload.txCurrency } : {}),
            ...(item.payload.exchangeRate ? { exchangeRate: item.payload.exchangeRate } : {}),
            customerId: item.payload.customerId,
            customerName: item.payload.customerName,
            ...(item.payload.priceListId ? { priceListId: item.payload.priceListId } : {}),
            ...(item.payload.loyaltyPointsRedeemed
              ? { loyaltyPointsRedeemed: item.payload.loyaltyPointsRedeemed }
              : {}),
            paymentMethod: item.payload.paymentMethod,
            paymentChannelLabel: item.payload.paymentChannelLabel,
            bankAccountId: item.payload.bankAccountId,
            sessionId: item.payload.sessionId,
            cartDiscountPercent: item.payload.cartDiscountPercent,
            promoCode: item.payload.promoCode,
            promoDiscountCents: item.payload.promoDiscountCents,
            amountTenderedCents: item.payload.amountTenderedCents,
            payments: item.payload.payments,
            notes: item.payload.notes,
            lines: item.payload.lines,
          });
          if (res.ok) {
            retirerVentePosEnAttente(companyId, item.posTxId);
            succes += 1;
          } else if (res.offline || res.status === 0) {
            break;
          } else if (
            res.status === 402 ||
            res.code === 'subscription_expired' ||
            res.code === 'subscription_pending_payment'
          ) {
            expire = true;
            void rafraichirMonAbonnement();
            break;
          } else {
            const estConflit = res.status === 409 || res.status === 400;
            marquerErreurVentePos(companyId, item.posTxId, res.error || 'Erreur serveur', {
              isConflict: estConflit,
              conflictCode: res.code,
              serverState: res.serverState,
            });
            erreurs += 1;
          }
        }
        setFileAttente(listerVentesPosEnAttente(companyId));
        if (succes > 0) {
          await initialiserDepuisApi();
        }
        if (expire) {
          afficherNotification({ title: p.synchroBloqueeExpire, variant: 'erreur' });
        } else if (succes > 0 || erreurs > 0) {
          afficherNotification({
            title: p.synchroTermineeTitre,
            description:
              erreurs > 0
                ? t('pos.synchroPartielleDesc', undefined, { ok: succes, err: erreurs })
                : t('pos.synchroTermineeDesc', undefined, { ok: succes }),
            variant: erreurs > 0 ? 'erreur' : 'succes',
          });
        }
      } finally {
        synchroVerrouRef.current = false;
        setSynchroEnCours(false);
      }
    },
    [
      abonnementActif,
      afficherNotification,
      companyId,
      initialiserDepuisApi,
      p.synchroBloqueeExpire,
      p.synchroTermineeTitre,
      rafraichirMonAbonnement,
      t,
    ]
  );

  // Écouter les événements réseau online / offline
  useEffect(() => {
    const onOnline = () => {
      setEnLigne(true);
      void synchroniserFileAttente(true);
    };
    const onOffline = () => setEnLigne(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [synchroniserFileAttente]);

  // Synchronisation automatique à l'ouverture si des tickets sont déjà en attente
  useEffect(() => {
    if (enLigne && listerVentesPosEnAttente(companyId).length > 0) {
      void synchroniserFileAttente(true);
    }
  }, [companyId, enLigne, synchroniserFileAttente]);

  // Encaissement d'une vente (simple ou fractionnée / multi-devises / crédit client / fidélité / paiement en ligne Stripe ou PayPal)
  const encaisser = useCallback(
    async (overrideOnline?: {
      posTxId: string;
      method: MethodePaiementPos;
      channelLabel: string;
      reference: string;
    }) => {
      if (encaissementEnCours || panier.length === 0 || (!overrideOnline && paiementInvalide)) return;

      const now = new Date();
      const nowIso = now.toISOString();
      const dateJour = nowIso.slice(0, 10);
      const posTxId = overrideOnline?.posTxId || genererIdTransactionPos();
      const customerName = clientSel?.name || p.clientComptoir;

      const paiementsActifs: LignePaiementPosPayload[] | undefined = overrideOnline
        ? [
            {
              method: overrideOnline.method,
              channelLabel: overrideOnline.channelLabel,
              currency: deviseTicket,
              exchangeRate: fxTxToBase,
              originalAmountCents: calculsPanier.totalCents,
              amountCents: calculsPanier.totalCents,
              reference: overrideOnline.reference.slice(0, 80),
            },
          ]
        : splitModeActif
          ? splitTotals.paymentsPayload
          : (optionPaiement === 'credit_client' || singlePaymentRef.trim() !== '') && calculsPanier.totalCents > 0
            ? [
                {
                  method: optionPaiementCourante.methode,
                  channelLabel: optionPaiementCourante.label,
                  currency: deviseTicket,
                  exchangeRate: fxTxToBase,
                  originalAmountCents: calculsPanier.totalCents,
                  amountCents: calculsPanier.totalCents,
                  ...(singlePaymentRef.trim() ? { reference: singlePaymentRef.trim().slice(0, 80) } : {}),
                },
              ]
            : undefined;

      const methodePrincipale: MethodePaiementPos =
        overrideOnline?.method ||
        (paiementsActifs && paiementsActifs.length > 0
          ? paiementsActifs.find((pm) => pm.method !== 'credit_client')?.method ||
            paiementsActifs[0].method
          : optionPaiementCourante.methode);

      const canalPrincipal =
        overrideOnline?.channelLabel ||
        (paiementsActifs && paiementsActifs.length > 1
          ? paiementsActifs.map((pm) => pm.channelLabel || pm.method).join(' + ').slice(0, 60)
          : paiementsActifs && paiementsActifs.length === 1
            ? paiementsActifs[0].channelLabel || paiementsActifs[0].method
            : optionPaiementCourante.label);

      const totalRemisEff = overrideOnline
        ? calculsPanier.totalCents
        : splitModeActif
          ? splitTotals.totalBaseCents
          : optionPaiement === 'credit_client'
            ? calculsPanier.totalCents
            : montantRemisCents;
      const renduEff = overrideOnline
        ? 0
        : splitModeActif
          ? splitTotals.changeDueCents
          : optionPaiement === 'credit_client'
            ? 0
            : renduMonnaieCents;
      const creditBalanceEff = overrideOnline
        ? 0
        : splitModeActif
          ? splitTotals.creditBalanceCents
          : optionPaiement === 'credit_client'
            ? calculsPanier.totalCents
            : 0;

    const payload: VentePosPayload = {
      posTxId,
      occurredAt: nowIso,
      date: dateJour,
      txCurrency: deviseTicket,
      exchangeRate: fxTxToBase,
      customerId: clientSel?.id,
      customerName,
      ...(grilleActive ? { priceListId: grilleActive.id } : {}),
      ...(calculsPanier.loyaltyPointsUsed > 0
        ? { loyaltyPointsRedeemed: calculsPanier.loyaltyPointsUsed }
        : {}),
      paymentMethod: methodePrincipale,
      paymentChannelLabel: canalPrincipal,
      bankAccountId: compteBancaireId || undefined,
      sessionId: sessionCourante?.id,
      cartDiscountPercent: Math.max(0, Math.min(100, Number(remiseGlobalePct) || 0)),
      promoCode: calculsPanier.promoCode,
      promoDiscountCents: calculsPanier.promoDiscountCents || undefined,
      amountTenderedCents: totalRemisEff,
      ...(paiementsActifs ? { payments: paiementsActifs } : {}),
      notes: noteTicket.trim() || undefined,
      lines: calculsPanier.lignesPayload,
    };

    const entrepotSession = sessionCourante?.warehouseId
      ? (entreprise.warehouses || []).find((w) => w.id === sessionCourante.warehouseId)
      : (entreprise.warehouses || [])[0];
    const stationCode = entrepotSession?.code || entrepotSession?.name || '01';

    const construireTicket = (
      receiptNumber: string,
      isOfflinePending: boolean,
      totaux?: {
        documentId?: string;
        subtotalCents?: number;
        discountTotalCents?: number;
        promoCode?: string;
        promoDiscountCents?: number;
        loyaltyPointsRedeemed?: number;
        loyaltyDiscountCents?: number;
        loyaltyPointsEarned?: number;
        taxTotalCents?: number;
        totalCents?: number;
        creditBalanceCents?: number;
        amountTenderedCents?: number;
        changeDueCents?: number;
      }
    ): TicketPosDonnees => ({
      documentId: totaux?.documentId,
      posTxId,
      orderNumber: calculerNumeroCommandeTicket(posTxId, receiptNumber),
      receiptNumber,
      occurredAt: nowIso,
      date: dateJour,
      companyName: entreprise.settings.name,
      companyLogoDataUrl: entreprise.settings.logoDataUrl || undefined,
      companyAddress: [entreprise.settings.address, entreprise.settings.city]
        .filter(Boolean)
        .join(', '),
      companyPhone: entreprise.settings.phone || undefined,
      companyEmail: entreprise.settings.email || undefined,
      companyNif: entreprise.settings.nif || undefined,
      cashierName: currentUserName,
      stationCode,
      registerName: sessionCourante?.registerName || undefined,
      customerName,
      priceListName: grilleActive?.name || undefined,
      currency: deviseTicket,
      lines: calculsPanier.lignesPayload,
      itemCount: calculerNombreArticlesTicket(calculsPanier.lignesPayload),
      subtotalCents: totaux?.subtotalCents ?? calculsPanier.subtotalCents,
      discountTotalCents: totaux?.discountTotalCents ?? calculsPanier.discountTotalCents,
      promoCode: totaux?.promoCode ?? calculsPanier.promoCode,
      promoDiscountCents: totaux?.promoDiscountCents ?? calculsPanier.promoDiscountCents,
      loyaltyPointsRedeemed: totaux?.loyaltyPointsRedeemed ?? calculsPanier.loyaltyPointsUsed,
      loyaltyDiscountCents: totaux?.loyaltyDiscountCents ?? calculsPanier.loyaltyDiscountCents,
      loyaltyPointsEarned: totaux?.loyaltyPointsEarned ?? calculsPanier.loyaltyPointsEarned,
      taxTotalCents: totaux?.taxTotalCents ?? calculsPanier.taxTotalCents,
      totalCents: totaux?.totalCents ?? calculsPanier.totalCents,
      creditBalanceCents: totaux?.creditBalanceCents ?? creditBalanceEff,
      paymentMethod: methodePrincipale,
      paymentChannelLabel: canalPrincipal,
      payments: paiementsActifs,
      amountTenderedCents: totaux?.amountTenderedCents ?? totalRemisEff,
      changeDueCents: totaux?.changeDueCents ?? renduEff,
      barcodeValue: receiptNumber,
      isOfflinePending,
    });

    const reinitialiserApresVente = () => {
      setPanier([]);
      setRemiseGlobalePct(0);
      setPromoAppliquee(null);
      setPromoCodeSaisi('');
      setPromoErreur('');
      setLoyaltyPointsSaisi('');
      setMontantRemisSaisi('');
      setSinglePaymentRef('');
      setNoteTicket('');
      setSplitModeActif(false);
      setLignesSplit([]);
      setLignePrixEditionKey(null);
      if (optionPaiement === 'credit_client') {
        setOptionPaiement('especes');
      }
    };

    const enregistrerHorsLigne = () => {
      const localNum = genererNumeroTicketHorsLigne();
      const ticket = construireTicket(localNum, true);
      const maj = ajouterVentePosEnAttente(companyId, {
        posTxId,
        companyId,
        localReceiptNumber: localNum,
        createdAt: nowIso,
        payload,
        ticket,
        retryCount: 0,
      });
      setFileAttente(maj);
      setTicketAffiche(ticket);
      reinitialiserApresVente();
      afficherNotification({
        title: t('pos.venteHorsLigneTitre', undefined, { num: localNum }),
        description: p.venteHorsLigneDesc,
        variant: 'info',
      });
    };

    if (!enLigne || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      setEnLigne(false);
      enregistrerHorsLigne();
      return;
    }

    setEncaissementEnCours(true);
    try {
      const res = await clientApi.encaisserVentePOS(payload);
      if (res.ok) {
        const num = res.receiptNumber || `POS-${dateJour.slice(0, 4)}-0001`;
        const ticket = construireTicket(num, false, {
          documentId: res.documentId,
          subtotalCents: res.subtotalCents,
          discountTotalCents: res.discountTotalCents,
          promoCode: res.promoCode,
          promoDiscountCents: res.promoDiscountCents,
          loyaltyPointsRedeemed: res.loyaltyPointsRedeemed ?? res.loyaltyPointsUsed,
          loyaltyDiscountCents: res.loyaltyDiscountCents,
          loyaltyPointsEarned: res.loyaltyPointsEarned,
          taxTotalCents: res.taxTotalCents,
          totalCents: res.totalCents,
          creditBalanceCents: res.creditBalanceCents,
          amountTenderedCents: res.amountTenderedCents,
          changeDueCents: res.changeDueCents,
        });
        setTicketAffiche(ticket);
        reinitialiserApresVente();
        afficherNotification({
          title: t('pos.venteEnregistreeTitre', undefined, { num }),
          description: p.venteEnregistreeDesc,
          variant: 'succes',
        });
        void chargerSessionCourante();
        void initialiserDepuisApi();
        return;
      }

      if (res.offline || res.status === 0) {
        setEnLigne(false);
        enregistrerHorsLigne();
        return;
      }

      if (
        res.status === 402 ||
        res.code === 'subscription_expired' ||
        res.code === 'subscription_pending_payment'
      ) {
        void rafraichirMonAbonnement();
      }
      afficherNotification({
        title: res.error || "Impossible d'enregistrer la vente.",
        variant: 'erreur',
      });
    } finally {
      setEncaissementEnCours(false);
    }
  }, [
    afficherNotification,
    calculsPanier,
    chargerSessionCourante,
    clientSel,
    companyId,
    compteBancaireId,
    currentUserName,
    deviseTicket,
    enLigne,
    encaissementEnCours,
    entreprise.settings.address,
    entreprise.settings.city,
    entreprise.settings.email,
    entreprise.settings.logoDataUrl,
    entreprise.settings.name,
    entreprise.settings.nif,
    entreprise.settings.phone,
    entreprise.warehouses,
    fxTxToBase,
    grilleActive,
    initialiserDepuisApi,
    montantRemisCents,
    noteTicket,
    optionPaiement,
    optionPaiementCourante,
    p.clientComptoir,
    p.methodeCreditClient,
    p.venteEnregistreeDesc,
    p.venteHorsLigneDesc,
    paiementInvalide,
    panier.length,
    rafraichirMonAbonnement,
    remiseGlobalePct,
    renduMonnaieCents,
    singlePaymentRef,
    sessionCourante?.id,
    sessionCourante?.registerName,
    sessionCourante?.warehouseId,
    splitModeActif,
    splitTotals,
    t,
  ]);

  // Raccourci clavier F9 pour encaisser rapidement
  useEffect(() => {
    const onF9 = (e: KeyboardEvent) => {
      if (
        e.key === 'F9' &&
        onglet === 'caisse' &&
        !ticketAffiche &&
        !modalePaniersAttenteOuverte &&
        !modaleMouvementsOuverte &&
        !modalePromosOuverte &&
        !modaleGrillesOuverte &&
        !modalePostesOuverte &&
        !modaleOuvrirSessionOuverte &&
        !modaleCloturerSessionOuverte
      ) {
        e.preventDefault();
        void encaisser();
      }
    };
    window.addEventListener('keydown', onF9);
    return () => window.removeEventListener('keydown', onF9);
  }, [
    encaisser,
    modaleCloturerSessionOuverte,
    modaleGrillesOuverte,
    modaleMouvementsOuverte,
    modaleOuvrirSessionOuverte,
    modalePaniersAttenteOuverte,
    modalePostesOuverte,
    modalePromosOuverte,
    onglet,
    ticketAffiche,
  ]);

  const ajouterArticleLibre = (e: React.FormEvent) => {
    e.preventDefault();
    const nom = libreNom.trim();
    const prixVal = Number(librePrix.replace(',', '.').trim());
    if (!nom || !Number.isFinite(prixVal) || prixVal < 0) return;
    const cents = Math.round(prixVal * 100);
    setPanier((prev) => [
      ...prev,
      {
        key: `custom_${Date.now().toString(36)}`,
        description: nom,
        unitPriceCents: cents,
        baseUnitPriceCents: cents,
        priceOverridden: false,
        quantity: 1,
        discountPercent: 0,
        taxRateId: '',
        taxRatePercent: 0,
        trackInventory: false,
      },
    ]);
    setLibreNom('');
    setLibrePrix('');
    setArticleLibreOuvert(false);
    if (bipActif) jouerBipScanner(true);
  };

  // Envoi du reçu POS par e-mail (serveur ou repli mailto sûr sans window.open)
  const envoyerRecuEmail = useCallback(
    async (tk: TicketPosDonnees) => {
      const email = emailRecuSaisi.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || envoiEmailEnCours) return;
      setEnvoiEmailEnCours(true);
      try {
        const ticketHtml = genererHtmlTicketThermique(tk, largeurPapier, p.ticket);
        const summaryText = [
          `${tk.companyName} — ${p.ticket.recuVente} ${tk.receiptNumber}`,
          `${p.ticket.date}: ${formaterDateHeureTicketPos(tk.occurredAt, tk.date)}`,
          `${p.ticket.client}: ${tk.customerName}`,
          ...tk.lines.map(
            (l) =>
              `- ${l.description} (${l.quantity} x ${formaterMontant(l.unitPriceCents, tk.currency as CodeDevise)}) : ${formaterMontant(l.totalCents, tk.currency as CodeDevise)}`
          ),
          `${p.ticket.netAPayer}: ${formaterMontant(tk.totalCents, tk.currency as CodeDevise)}`,
        ].join('\n');

        const rep = await clientApi.envoyerRecuPosEmail({
          email,
          receiptNumber: tk.receiptNumber,
          ticketHtml,
          summaryText,
        });
        if (!rep.ok) {
          afficherNotification({
            title: rep.error || "Impossible d'envoyer le reçu par e-mail.",
            variant: 'erreur',
          });
          return;
        }
        if (rep.sent) {
          afficherNotification({
            title: t('pos.envoyerEmailSucces', undefined, { email }),
            variant: 'succes',
          });
          return;
        }
        const sujet = `${tk.companyName} — ${p.ticket.recuVente} ${tk.receiptNumber}`;
        const lien = document.createElement('a');
        lien.href = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(sujet)}&body=${encodeURIComponent(summaryText)}`;
        lien.style.display = 'none';
        document.body.appendChild(lien);
        lien.click();
        lien.remove();
        afficherNotification({
          title: t('pos.envoyerEmailOuvrirClient', undefined, { email }),
          variant: 'info',
        });
      } finally {
        setEnvoiEmailEnCours(false);
      }
    },
    [afficherNotification, emailRecuSaisi, envoiEmailEnCours, largeurPapier, p.ticket, t]
  );

  // Tickets du jour & synthèse Z (reçus synchronisés + file hors-ligne du jour)
  const ticketsDuJour = useMemo(() => {
    const clientsMap = new Map<string, string>();
    for (const c of clientsSource) clientsMap.set(c.id, c.name);
    const sessionsById = new Map<string, SessionCaissePOS>();
    for (const s of sessionsEntreprise) sessionsById.set(s.id, s);

    const synchronises: TicketPosDonnees[] = (entreprise.salesDocuments || [])
      .filter((d) => d.type === 'recu_vente' && d.date === dateAujourdhui && d.status !== 'annulée')
      .map((d) => {
        const cf = (d.customFields || {}) as Record<string, unknown>;
        const method = String(cf.paymentMethod || 'especes') as MethodePaiementPos;
        const label =
          (typeof cf.paymentChannelLabel === 'string' && cf.paymentChannelLabel) ||
          (method === 'credit_client' ? p.methodeCreditClient : undefined) ||
          optionsPaiement.find((o) => o.methode === method)?.label ||
          p.methodeEspeces;
        const tendered = cf.amountTenderedCents ? Number(cf.amountTenderedCents) : d.totalCents;
        const change = cf.changeDueCents ? Number(cf.changeDueCents) : 0;
        const creditBal = cf.creditBalanceCents ? Number(cf.creditBalanceCents) : 0;
        const promoDisc = cf.promoDiscountCents ? Number(cf.promoDiscountCents) : 0;
        const loyaltyRedeemed = cf.loyaltyPointsRedeemed ? Number(cf.loyaltyPointsRedeemed) : 0;
        const loyaltyDisc = cf.loyaltyDiscountCents ? Number(cf.loyaltyDiscountCents) : 0;
        const loyaltyEarned = cf.loyaltyPointsEarned ? Number(cf.loyaltyPointsEarned) : 0;
        let paymentsParsed: LignePaiementPosPayload[] | undefined;
        if (cf.payments) {
          try {
            const raw = typeof cf.payments === 'string' ? JSON.parse(cf.payments) : cf.payments;
            if (Array.isArray(raw) && raw.length > 0) {
              paymentsParsed = raw as LignePaiementPosPayload[];
            }
          } catch {
            paymentsParsed = undefined;
          }
        }
        const serialsByLine =
          cf.serialsByLineId && typeof cf.serialsByLineId === 'object'
            ? (cf.serialsByLineId as Record<string, string[]>)
            : {};
        const lignesTicket: LigneVentePosPayload[] = (d.lines || []).map((l) => {
          const serialsLine = Array.isArray(l.serialNumbers)
            ? l.serialNumbers
            : Array.isArray(serialsByLine[l.id])
              ? serialsByLine[l.id]
              : undefined;
          return {
            productId: l.productId,
            batchNumber: l.batchNumber || undefined,
            ...(serialsLine && serialsLine.length > 0 ? { serialNumbers: serialsLine } : {}),
            description: l.description,
            quantity: Number(l.quantity || 1),
            unitPriceCents: Number(l.unitPriceCents || 0),
            discountPercent: Number(l.discountPercent || 0),
            taxRateId: l.taxRateId || undefined,
            subtotalCents: Number(l.subtotalCents || 0),
            taxCents: Number(l.taxCents || 0),
            totalCents: Number(l.totalCents || 0),
          };
        });
        const entrepotTicket = cf.warehouseId
          ? (entreprise.warehouses || []).find((w) => w.id === String(cf.warehouseId))
          : (entreprise.warehouses || [])[0];
        const sessTicket =
          typeof cf.sessionId === 'string' ? sessionsById.get(cf.sessionId) : undefined;
        return {
          documentId: d.id,
          posTxId: String(cf.posTxId || d.id),
          orderNumber:
            (typeof cf.orderNumber === 'string' && cf.orderNumber) ||
            calculerNumeroCommandeTicket(String(cf.posTxId || d.id), d.number),
          receiptNumber: d.number,
          occurredAt: d.createdAt || `${d.date}T12:00:00.000Z`,
          date: d.date,
          companyName: entreprise.settings.name,
          companyLogoDataUrl: entreprise.settings.logoDataUrl || undefined,
          companyAddress: [entreprise.settings.address, entreprise.settings.city]
            .filter(Boolean)
            .join(', '),
          companyPhone: entreprise.settings.phone || undefined,
          companyEmail: entreprise.settings.email || undefined,
          companyNif: entreprise.settings.nif || undefined,
          cashierName: (typeof cf.cashierName === 'string' && cf.cashierName) || currentUserName,
          stationCode:
            (typeof cf.stationCode === 'string' && cf.stationCode) ||
            entrepotTicket?.code ||
            entrepotTicket?.name ||
            '01',
          registerName: sessTicket?.registerName || undefined,
          customerName: clientsMap.get(d.customerId) || p.clientComptoir,
          priceListName:
            typeof cf.priceListName === 'string' && cf.priceListName ? cf.priceListName : undefined,
          currency: d.currency || devise,
          lines: lignesTicket,
          itemCount: calculerNombreArticlesTicket(lignesTicket),
          subtotalCents: d.subtotalCents,
          discountTotalCents: d.discountTotalCents,
          promoCode: typeof cf.promoCode === 'string' && cf.promoCode ? cf.promoCode : undefined,
          promoDiscountCents: Number.isFinite(promoDisc) ? promoDisc : 0,
          loyaltyPointsRedeemed: Number.isFinite(loyaltyRedeemed) ? loyaltyRedeemed : 0,
          loyaltyDiscountCents: Number.isFinite(loyaltyDisc) ? loyaltyDisc : 0,
          loyaltyPointsEarned: Number.isFinite(loyaltyEarned) ? loyaltyEarned : 0,
          taxTotalCents: d.taxTotalCents,
          totalCents: d.totalCents,
          creditBalanceCents: Number.isFinite(creditBal) ? creditBal : 0,
          paymentMethod: method,
          paymentChannelLabel: label,
          payments: paymentsParsed,
          amountTenderedCents: Number.isFinite(tendered) ? tendered : d.totalCents,
          changeDueCents: Number.isFinite(change) ? change : 0,
          barcodeValue: d.number,
          isOfflinePending: false,
        };
      });

    const locaux = fileAttente
      .filter((v) => v.ticket.date === dateAujourdhui)
      .map((v) => ({
        ...v.ticket,
        companyLogoDataUrl: v.ticket.companyLogoDataUrl || entreprise.settings.logoDataUrl || undefined,
        companyEmail: v.ticket.companyEmail || entreprise.settings.email || undefined,
      }));

    return [...locaux, ...synchronises];
  }, [
    clientsSource,
    currentUserName,
    dateAujourdhui,
    devise,
    entreprise.salesDocuments,
    entreprise.settings.address,
    entreprise.settings.city,
    entreprise.settings.email,
    entreprise.settings.logoDataUrl,
    entreprise.settings.name,
    entreprise.settings.nif,
    entreprise.settings.phone,
    entreprise.warehouses,
    fileAttente,
    optionsPaiement,
    p.clientComptoir,
    p.methodeCreditClient,
    p.methodeEspeces,
    sessionsEntreprise,
  ]);

  const resumeZ = useMemo(() => {
    let totalCents = 0;
    let especesCents = 0;
    let autresCents = 0;
    const parMode = new Map<string, { label: string; count: number; totalCents: number }>();

    for (const tk of ticketsDuJour) {
      const fxTk =
        tk.currency && String(tk.currency).toUpperCase() !== devise
          ? obtenirTauxDeviseVersBase(String(tk.currency))
          : 1;
      const toBase = (cents: number) => (fxTk === 1 ? cents : Math.round(cents * fxTk));
      totalCents += toBase(tk.totalCents);
      if (Array.isArray(tk.payments) && tk.payments.length > 0) {
        let resteRendu = Math.max(0, tk.changeDueCents || 0);
        const dejaComptesPourTicket = new Set<string>();
        for (const pm of tk.payments) {
          let net = Math.max(0, pm.amountCents || 0);
          if (pm.method === 'especes' && resteRendu > 0) {
            const ded = Math.min(net, resteRendu);
            net -= ded;
            resteRendu -= ded;
          }
          const netBase = toBase(net);
          if (pm.method === 'especes') especesCents += netBase;
          else autresCents += netBase;
          const cle = pm.channelLabel || pm.method;
          const cur = parMode.get(cle) || { label: cle, count: 0, totalCents: 0 };
          if (!dejaComptesPourTicket.has(cle)) {
            cur.count += 1;
            dejaComptesPourTicket.add(cle);
          }
          cur.totalCents += netBase;
          parMode.set(cle, cur);
        }
      } else {
        const totBase = toBase(tk.totalCents);
        if (tk.paymentMethod === 'especes') especesCents += totBase;
        else autresCents += totBase;
        const cle = tk.paymentChannelLabel || tk.paymentMethod;
        const cur = parMode.get(cle) || { label: cle, count: 0, totalCents: 0 };
        cur.count += 1;
        cur.totalCents += totBase;
        parMode.set(cle, cur);
      }
    }
    return {
      count: ticketsDuJour.length,
      totalCents,
      especesCents,
      autresCents,
      byMethod: Array.from(parMode.values()),
    };
  }, [devise, obtenirTauxDeviseVersBase, ticketsDuJour]);

  const lancerImpressionTicket = (tk: TicketPosDonnees) => {
    imprimerTicketThermique(tk, largeurPapier, p.ticket);
  };

  const lancerImpressionRapportZ = (sessionSnap?: SessionCaissePOS | null) => {
    const sess = sessionSnap !== undefined ? sessionSnap : sessionCourante;
    const cashInCents = sess ? (sess.cashInCents || 0) + (sess.cashTransfersInCents || 0) : 0;
    const cashOutCents = sess ? sess.cashOutCents || 0 : 0;
    const cashTransfersCents = sess ? sess.cashTransfersOutCents || 0 : 0;
    const zMask = sess
      ? calculerEcartClotureZ({
          countedCashCents: sess.countedCashCents,
          expectedCashCents: sess.expectedCashCents,
          blindClose: sess.blindClose,
          status: sess.status === 'ouverte' ? 'ouverte' : 'fermee',
        })
      : null;
    imprimerRapportZThermique({
      companyName: entreprise.settings.name,
      date: sess?.closedAt ? sess.closedAt.slice(0, 10) : dateAujourdhui,
      cashierName: sess?.cashierName || currentUserName,
      registerName: sess?.registerName || undefined,
      currency: devise,
      count: sess && sess.status !== 'ouverte' ? sess.ticketsCount : resumeZ.count,
      totalCents:
        sess && sess.status !== 'ouverte'
          ? (sess.cashSalesCents || 0) + (sess.otherSalesCents || 0)
          : resumeZ.totalCents,
      byMethod: resumeZ.byMethod,
      pendingCount: fileAttente.length,
      ...(sess
        ? {
            cashInCents,
            cashOutCents,
            cashTransfersCents,
            expectedCashCents:
              sess.expectedCashHidden || zMask?.expectedCashHidden ? null : zMask?.displayedExpectedCashCents ?? sess.expectedCashCents ?? 0,
            countedCashCents: sess.countedCashCents ?? null,
            varianceCents:
              sess.expectedCashHidden || zMask?.expectedCashHidden ? null : sess.varianceCents ?? zMask?.varianceCents ?? null,
            blindClose: sess.blindClose,
            balancesByCurrency: sess.balancesByCurrency,
          }
        : {}),
      largeurMm: largeurPapier,
      libelles: p.ticket,
    });
  };

  // Focus initial sur la barre code-barres
  useEffect(() => {
    if (onglet === 'caisse' && !ticketAffiche && !scannerCameraOuvert) {
      champRechercheRef.current?.focus();
    }
  }, [onglet, ticketAffiche, scannerCameraOuvert, workspace.activeCompanyId]);

  return (
    <div className="space-y-4">
      {/* Barre supérieure compacte de l'espace de caisse */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between pb-1">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-display font-bold text-[#0F172A] dark:text-slate-100 tracking-tight truncate">
              Caisse POS Comptoir
            </h1>
            <p className="text-xs text-[#64748B] dark:text-slate-400 truncate">{p.sousTitre}</p>
          </div>

          <div
            role="tablist"
            className="inline-flex items-center rounded-xl border border-[#E5E9F0] dark:border-slate-800 bg-white dark:bg-slate-900 p-1 text-xs font-medium shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
          >
            {(
              [
                ['caisse', 'Caisse active'],
                ['tickets', `Historique (${ticketsDuJour.length})`],
                ...(fileAttente.length > 0 || !enLigne
                  ? ([
                      [
                        'hors-ligne',
                        fileAttente.length > 0
                          ? `${p.ongletHorsLigne} (${fileAttente.length})`
                          : p.ongletHorsLigne,
                      ],
                    ] as Array<[OngletPos, string]>)
                  : []),
              ] as Array<[OngletPos, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={onglet === id}
                type="button"
                onClick={() => setOnglet(id)}
                className={`px-3 py-1.5 rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
                  onglet === id
                    ? 'bg-[#0F172A] dark:bg-slate-100 text-white dark:text-slate-900 font-semibold'
                    : 'text-[#475569] dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Paniers mis en attente */}
          <button
            type="button"
            onClick={() => setModalePaniersAttenteOuverte(true)}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <PauseCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>{t('pos.paniersAttenteBtn', undefined, { n: paniersAttente.length })}</span>
          </button>

          {/* Codes promotionnels, grilles tarifaires & postes (superviseurs ventes) */}
          {perms.peutGererPromotionsPos && (
            <>
              <button
                type="button"
                onClick={() => {
                  void chargerPromotionsPos();
                  setModalePromosOuverte(true);
                }}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                <Tag className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-blue-400" />
                <span>{p.gererPromosBtn}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void chargerGrillesTarifairesPos();
                  setModaleGrillesOuverte(true);
                }}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                <span>{p.gererGrillesBtn}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void chargerPostesCaissePos();
                  setModalePostesOuverte(true);
                }}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                <Monitor className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                <span>{p.postesBtn}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setModesConfigEdition(modesPaiementConfig);
                  setModaleModesPaiementOuverte(true);
                }}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span>{p.modesPaiementBtn}</span>
              </button>
            </>
          )}

          {/* Format imprimante thermique 80mm / 58mm */}
          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5 text-xs">
            <span className="px-2 text-slate-400 hidden sm:inline">{p.largeurPapier}</span>
            {([80, 58] as LargeurPapierThermique[]).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setLargeurPapier(w)}
                className={`px-2 py-1 rounded font-mono tabular-nums cursor-pointer transition-colors ${
                  largeurPapier === w
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {w}mm
              </button>
            ))}
          </div>

          {/* Bip scanner */}
          <button
            type="button"
            onClick={() => setBipActif((b) => !b)}
            title={bipActif ? p.sonActif : p.sonMuet}
            aria-label={bipActif ? p.sonActif : p.sonMuet}
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {bipActif ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
          </button>

          {/* Indicateur discret connexion + synchro */}
          <div
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap ${
              enLigne
                ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400'
                : 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
            }`}
          >
            {enLigne ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{enLigne ? p.statutEnLigne : p.statutHorsLigne}</span>
          </div>

          {/* Session de caisse POS (Ouverture / Mouvements / Clôture & Z) */}
          <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs">
            <span
              className={`font-semibold whitespace-nowrap ${
                sessionCourante
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {sessionCourante ? p.sessionOuverte : p.sessionFermee}
              {sessionCourante?.registerName ? ` · ${sessionCourante.registerName}` : ''}
            </span>
            {sessionCourante && (
              <span className="hidden sm:inline font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                {sessionCourante.expectedCashHidden ||
                (sessionCourante.blindClose && sessionCourante.status === 'ouverte')
                  ? '•••'
                  : t('pos.fondCaisseAttendu', undefined, {
                      montant: formaterMontant(sessionCourante.expectedCashCents ?? 0, devise),
                    })}
              </span>
            )}
            {sessionCourante && (
              <button
                type="button"
                onClick={() => void ouvrirModaleMouvementsCaisse()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                <ArrowLeftRight className="w-3 h-3" />
                <span>{p.operationsCaisseBtn}</span>
              </button>
            )}
            {sessionCourante ? (
              <button
                type="button"
                onClick={() => {
                  const estAveugle = Boolean(
                    sessionCourante.expectedCashHidden ||
                      (sessionCourante.blindClose && sessionCourante.status === 'ouverte')
                  );
                  setEspecesCompteesSaisi(
                    estAveugle ? '' : ((sessionCourante.expectedCashCents ?? 0) / 100).toFixed(2)
                  );
                  setComptesParDeviseSaisi({});
                  setNotesCloture('');
                  setModaleCloturerSessionOuverte(true);
                }}
                className="px-2 py-1 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold whitespace-nowrap cursor-pointer hover:opacity-90"
              >
                {p.cloturerCaisseBtn}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  const posteDefaut = postesCaisse.find((r) => r.isActive !== false);
                  setFondInitialSaisi('0');
                  setPosteSessionId(posteDefaut?.id || '');
                  setEntrepotSessionId(
                    posteDefaut?.warehouseId || entreprise.warehouses?.[0]?.id || ''
                  );
                  if (posteDefaut?.bankAccountId) setCompteBancaireId(posteDefaut.bankAccountId);
                  setBlindCloseSaisi(Boolean(posteDefaut?.blindCloseDefault));
                  setFondsParDeviseSaisi({});
                  setModaleOuvrirSessionOuverte(true);
                }}
                className="px-2.5 py-1 rounded-lg bg-[#1D4ED8] text-white font-semibold whitespace-nowrap cursor-pointer hover:bg-[#1E40AF]"
              >
                {p.ouvrirCaisseBtn}
              </button>
            )}
          </div>

          {fileAttente.length > 0 && (
            <BoutonSecondaire
              onClick={() => void synchroniserFileAttente(false)}
              disabled={!enLigne || synchroEnCours}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${synchroEnCours ? 'animate-spin' : ''}`} />
              <span>
                {synchroEnCours
                  ? p.synchroEnCours
                  : `${p.synchroniserMaintenant} (${fileAttente.length})`}
              </span>
            </BoutonSecondaire>
          )}
        </div>
      </div>

      {/* Bandeau discret mode hors-ligne */}
      {!enLigne && (
        <div className="flex items-center gap-2.5 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/80 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
          <CloudOff className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>{p.bandeauHorsLigne}</span>
        </div>
      )}

      {/* ================================================================= */}
      {/* ONGLET 1 : CAISSE RAPIDE (2 COLONNES DESKTOP)                      */}
      {/* ================================================================= */}
      {onglet === 'caisse' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* COLONNE GAUCHE : PANNEAU SCAN + RECHERCHE + CATÉGORIES + CATALOGUE */}
          <div className="lg:col-span-7 xl:col-span-8 min-w-0 space-y-4">
            {/* Panneau unique blanc combinant scan, recherche, actions rapides et catégories */}
            <div className="bg-white dark:bg-slate-900 border border-[#E5E9F0] dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-[0_4px_20px_rgba(15,23,42,0.03)]">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Champ scan code-barres dédié */}
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const q = scanCodeSaisi.trim();
                    if (!q || rechercheScanEnCours) return;
                    const exactTrouve = await traiterScanCodeBarres(q);
                    if (exactTrouve) {
                      setScanCodeSaisi('');
                    } else if (produitsFiltres.length === 1 && !/^\d{8,14}$/.test(q.replace(/[\s-]+/g, ''))) {
                      ajouterProduitAuPanier(produitsFiltres[0], true);
                      setScanCodeSaisi('');
                    }
                  }}
                  className="relative flex items-center min-w-0"
                >
                  <ScanBarcode className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-[#1D4ED8] dark:text-blue-400" />
                  <input
                    ref={champRechercheRef}
                    type="text"
                    autoFocus
                    autoComplete="off"
                    aria-label="Scanner un code-barres"
                    value={scanCodeSaisi}
                    onChange={(e) => {
                      if (dernierCodeAffiche) setDernierCodeAffiche(null);
                      setScanCodeSaisi(e.target.value);
                    }}
                    placeholder={dernierCodeAffiche ? '' : 'Scanner ou saisir un code-barres…'}
                    className="w-full h-10 pl-9 pr-20 rounded-lg border border-[#CBD5E1] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-950 font-mono text-xs sm:text-sm text-[#0F172A] dark:text-slate-100 placeholder:text-[#94A3B8] placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/25 focus:border-[#1D4ED8]"
                  />
                  {!scanCodeSaisi && dernierCodeAffiche && (
                    <div
                      aria-live="polite"
                      className="pointer-events-none absolute inset-y-0 left-9 right-20 flex items-center gap-1.5 overflow-hidden text-xs"
                    >
                      <span className="font-medium text-[#0F172A] dark:text-slate-100 truncate">
                        {dernierCodeAffiche.nom}
                      </span>
                      <span className="text-[#94A3B8] shrink-0">—</span>
                      <span className="font-mono tabular-nums text-[#64748B] dark:text-slate-400 shrink-0">
                        {dernierCodeAffiche.code}
                      </span>
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={rechercheScanEnCours}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 h-7 px-2.5 rounded-md bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50"
                  >
                    Ajouter
                  </button>
                </form>

                {/* Champ recherche / filtre catalogue */}
                <div className="relative flex items-center min-w-0">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-[#64748B] dark:text-slate-400" />
                  <input
                    type="text"
                    autoComplete="off"
                    aria-label="Rechercher par nom, marque ou SKU"
                    value={recherche}
                    onChange={(e) => setRecherche(e.target.value)}
                    placeholder="Rechercher par nom, marque ou SKU…"
                    className="w-full h-10 pl-9 pr-9 rounded-lg border border-[#E5E9F0] dark:border-slate-700 bg-white dark:bg-slate-950 text-xs sm:text-sm text-[#0F172A] dark:text-slate-100 placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
                  />
                  {recherche && (
                    <button
                      type="button"
                      onClick={() => setRecherche('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#475569] dark:hover:text-slate-200 cursor-pointer"
                      aria-label={dict.actions.fermer}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Actions rapides compactes (caméra & article libre) */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setScannerCameraOuvert(true)}
                  className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg border border-[#E5E9F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 text-xs font-medium text-[#475569] dark:text-slate-200 hover:border-[#1D4ED8] hover:text-[#1D4ED8] whitespace-nowrap cursor-pointer transition-colors"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{p.scannerCameraBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setArticleLibreOuvert((o) => !o)}
                  className={`inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    articleLibreOuvert
                      ? 'border-[#1D4ED8] bg-[#EFF6FF]/70 text-[#1D4ED8] font-semibold'
                      : 'border-[#E5E9F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 text-[#475569] dark:text-slate-200 hover:border-[#1D4ED8] hover:text-[#1D4ED8]'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{p.articleLibreBtn.replace(/^\+\s*/, '')}</span>
                </button>
              </div>

              {feedbackScan && (
                <div
                  role={feedbackScan.type === 'err' ? 'alert' : 'status'}
                  className={`text-xs px-3 py-2 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
                    feedbackScan.type === 'ok'
                      ? 'border-[#047857]/20 dark:border-emerald-900 bg-[#ECFDF5] dark:bg-emerald-950/40 text-[#047857] dark:text-emerald-300'
                      : 'border-[#B91C1C]/20 dark:border-rose-900 bg-[#FEF2F2] dark:bg-rose-950/40 text-[#B91C1C] dark:text-rose-300'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <ScanBarcode className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{feedbackScan.texte}</span>
                  </div>
                  {feedbackScan.codeInconnu && peutCreerProduitPos && (
                    <button
                      type="button"
                      onClick={() => {
                        const code = feedbackScan.codeInconnu!;
                        setFeedbackScan(null);
                        setCodeCreationRapide(code);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#B91C1C] hover:bg-rose-800 text-white text-[11px] font-semibold cursor-pointer shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                      Créer le produit
                    </button>
                  )}
                </div>
              )}

              {/* Formulaire compact d'article libre */}
              {articleLibreOuvert && (
                <form
                  onSubmit={ajouterArticleLibre}
                  className="space-y-2 p-3 rounded-xl border border-[#E5E9F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900/70"
                >
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      required
                      value={libreNom}
                      onChange={(e) => setLibreNom(e.target.value)}
                      placeholder={p.articleLibreNom}
                      className="flex-1 h-9 px-3 rounded-lg border border-[#E5E9F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-[#0F172A] dark:text-slate-100"
                    />
                    <input
                      type="number"
                      required
                      min="0"
                      step="0.01"
                      value={librePrix}
                      onChange={(e) => setLibrePrix(e.target.value)}
                      placeholder={`${p.articleLibrePrix} (${deviseTicket})`}
                      className="w-full sm:w-36 h-9 px-3 rounded-lg border border-[#E5E9F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums text-[#0F172A] dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      className="h-9 px-4 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      {p.articleLibreAjouter}
                    </button>
                  </div>
                  <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                    {p.articleLibreInfo}
                  </p>
                </form>
              )}

              {/* Rangée UNIQUE de filtres catégories scrollable horizontalement */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => {
                    setTypeActif('__ALL__');
                    setCategorieActive('__ALL__');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    categorieActive === '__ALL__' && typeActif === '__ALL__'
                      ? 'bg-[#1D4ED8] text-white'
                      : 'bg-[#F8FAFC] dark:bg-slate-800 text-[#475569] dark:text-slate-300 border border-[#E5E9F0] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {p.toutesCategories} ({produitsActifs.length})
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setTypeActif('__ALL__');
                      setCategorieActive(cat);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                      categorieActive === cat
                        ? 'bg-[#1D4ED8] text-white'
                        : 'bg-[#F8FAFC] dark:bg-slate-800 text-[#475569] dark:text-slate-300 border border-[#E5E9F0] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            {/* Grille catalogue */}
            {produitsActifs.length === 0 ? (
              <div className="rounded-2xl border border-[#E5E9F0] dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
                <ShoppingBag className="w-7 h-7 mx-auto text-[#94A3B8]" />
                <p className="text-sm font-semibold text-[#0F172A] dark:text-slate-100">
                  {p.catalogueVideTitre}
                </p>
                <p className="text-xs text-[#64748B] dark:text-slate-400 max-w-md mx-auto">
                  {p.catalogueVideDesc}
                </p>
                <div className="pt-2">
                  <BoutonSecondaire onClick={() => setArticleLibreOuvert(true)}>
                    {p.articleLibreBtn}
                  </BoutonSecondaire>
                </div>
              </div>
            ) : produitsFiltres.length === 0 ? (
              <div className="rounded-2xl border border-[#E5E9F0] dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-[#64748B] dark:text-slate-400 space-y-2.5">
                <Search className="w-5 h-5 mx-auto text-[#94A3B8]" />
                <p>
                  {recherche.trim()
                    ? t('pos.aucunResultat', undefined, { q: recherche })
                    : p.aucunResultatFiltre}
                </p>
                {(recherche.trim() || typeActif !== '__ALL__' || categorieActive !== '__ALL__') && (
                  <button
                    type="button"
                    onClick={() => {
                      setRecherche('');
                      setTypeActif('__ALL__');
                      setCategorieActive('__ALL__');
                      champRechercheRef.current?.focus();
                    }}
                    className="inline-flex items-center px-3 py-1.5 rounded-lg border border-[#E5E9F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#475569] dark:text-slate-200 hover:bg-[#F8FAFC] dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {p.reinitialiserFiltres}
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
                {produitsFiltres.map((prod) => {
                  const estStocke = prod.trackInventory && prod.type !== 'service';
                  const dispo = estStocke ? obtenirStockDisponible(prod) : null;
                  const dansPanier = quantitesDansPanier[prod.id] || 0;
                  const estRupture = dispo !== null && dispo <= 0;
                  const estFaible =
                    dispo !== null && dispo > 0 && dispo <= Number(prod.reorderPoint || 0);
                  const nbVariantesActives = Array.isArray(prod.variants)
                    ? prod.variants.filter((v) => v.isActive !== false).length
                    : 0;
                  const imgUrl = nettoyerUrlImageProduit(prod.imageUrl);
                  const prixAfficheCents = resoudrePrixUnitaireTx(prod);

                  return (
                    <button
                      key={prod.id}
                      type="button"
                      onClick={() => ajouterProduitAuPanier(prod)}
                      className={`group text-left rounded-xl border overflow-hidden bg-white dark:bg-slate-900 flex flex-col transition-all cursor-pointer min-w-0 ${
                        dansPanier > 0
                          ? 'border-[#1D4ED8] ring-1 ring-[#1D4ED8]/30'
                          : 'border-[#E5E9F0] dark:border-slate-800 hover:border-[#1D4ED8]/50'
                      }`}
                    >
                      <div className="relative aspect-[4/3] w-full bg-[#F8FAFC] dark:bg-slate-800 overflow-hidden flex items-center justify-center">
                        {imgUrl ? (
                          <img
                            src={imgUrl}
                            alt={prod.name}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                          />
                        ) : (
                          <ShoppingBag className="w-7 h-7 text-[#CBD5E1] dark:text-slate-600" />
                        )}
                        {dansPanier > 0 && (
                          <span className="absolute top-2 right-2 bg-[#1D4ED8] text-white font-mono text-[11px] font-bold px-2 py-0.5 rounded-md tabular-nums shadow-sm">
                            ×{dansPanier}
                          </span>
                        )}
                      </div>

                      <div className="p-3 flex-1 flex flex-col justify-between gap-2 min-w-0 w-full">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#0F172A] dark:text-slate-100 line-clamp-2 leading-snug">
                            {prod.name}
                          </p>
                          <div className="mt-1 font-mono text-[10px] text-[#64748B] dark:text-slate-400 truncate tabular-nums">
                            {prod.barcode || prod.sku}
                          </div>
                          {nbVariantesActives > 0 && (
                            <div className="mt-0.5 text-[10px] font-semibold text-[#1D4ED8] dark:text-blue-400">
                              {t('pos.variantesBadge', undefined, { n: nbVariantesActives })}
                            </div>
                          )}
                        </div>

                        <div className="pt-2 border-t border-[#F1F5F9] dark:border-slate-800 flex flex-col gap-0.5 min-w-0">
                          <span className="font-mono text-sm font-bold text-[#1D4ED8] dark:text-blue-400 tabular-nums whitespace-nowrap">
                            {formaterMontant(prixAfficheCents, deviseTicket)}
                          </span>
                          <span
                            className={`text-[10px] font-mono tabular-nums whitespace-nowrap ${
                              !estStocke
                                ? 'text-[#64748B] dark:text-slate-500'
                                : estRupture
                                  ? 'text-[#B91C1C] dark:text-rose-400 font-semibold'
                                  : estFaible
                                    ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                    : 'text-[#64748B] dark:text-slate-400'
                            }`}
                          >
                            {!estStocke
                              ? p.serviceLabel
                              : estRupture
                                ? `Rupture (${dispo ?? 0})`
                                : `Stock : ${dispo ?? 0}`}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* COLONNE DROITE : TICKET EN COURS & ENCAISSEMENT */}
          <aside className="lg:col-span-5 xl:col-span-4 min-w-0 rounded-2xl border border-[#E5E9F0] dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col lg:sticky lg:top-20 overflow-hidden shadow-[0_4px_20px_rgba(15,23,42,0.03)]">
            {/* En-tête sombre #0F172A du ticket */}
            <div className="bg-[#0F172A] text-white px-4 sm:px-5 py-3.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Receipt className="w-4 h-4 text-slate-300 shrink-0" />
                <h2 className="text-sm font-display font-bold truncate">
                  Ticket en cours ({calculsPanier.nbArticles})
                </h2>
              </div>
              {panier.length > 0 && (
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={mettrePanierEnAttente}
                    className="inline-flex items-center gap-1 text-[11px] text-amber-300 hover:text-amber-200 font-medium whitespace-nowrap cursor-pointer"
                  >
                    <PauseCircle className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{p.mettreEnAttenteBtn}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPanier([]);
                      setRemiseGlobalePct(0);
                      setPromoAppliquee(null);
                      setPromoCodeSaisi('');
                      setPromoErreur('');
                      setLoyaltyPointsSaisi('');
                      setMontantRemisSaisi('');
                    }}
                    className="text-[11px] text-slate-300 hover:text-white hover:underline font-medium whitespace-nowrap cursor-pointer"
                  >
                    {p.viderPanier}
                  </button>
                </div>
              )}
            </div>

            {/* Client, devise ticket, grille tarifaire, fidélité & plafond de crédit */}
            <div className="px-4 py-2.5 border-b border-[#F1F5F9] dark:border-slate-800 space-y-2">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="pos-client-select"
                  className="text-xs text-slate-500 dark:text-slate-400 shrink-0"
                >
                  {p.clientLabel}
                </label>
                <select
                  id="pos-client-select"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  className="flex-1 min-w-0 h-8 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                >
                  <option value="">{p.clientComptoir}</option>
                  {clientsSource
                    .filter((c) => c.isActive !== false && c.code !== 'CPT-POS')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.segment ? ` (${c.segment})` : ''}
                      </option>
                    ))}
                </select>
              </div>

              {clientSel && clientSel.code !== 'CPT-POS' && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <span className="font-semibold text-[#1D4ED8] dark:text-blue-400">
                    {t('pos.loyaltyDisponible', undefined, { pts: clientSel.loyaltyPoints || 0 })}
                  </span>
                  {clientSel.segment && (
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
                      {clientSel.segment}
                    </span>
                  )}
                </div>
              )}

              {clientCreditInfo && (
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <span>
                    {t('pos.clientCreditInfo', undefined, {
                      utilise: formaterMontant(clientCreditInfo.usedCents, devise),
                      plafond: formaterMontant(clientCreditInfo.limitCents, devise),
                    })}
                  </span>
                </div>
              )}

              {(devisesDisponibles.length > 1 || grillesTarifaires.length > 0) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-0.5">
                  {devisesDisponibles.length > 1 && (
                    <div className="space-y-0.5">
                      <select
                        aria-label={p.txCurrencyLabel}
                        value={deviseTicket}
                        onChange={(e) => setTxCurrency(e.target.value)}
                        className="w-full h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono text-slate-800 dark:text-slate-100"
                      >
                        {devisesDisponibles.map((devCode) => (
                          <option key={devCode} value={devCode}>
                            {p.txCurrencyLabel}: {devCode}
                          </option>
                        ))}
                      </select>
                      {deviseTicket !== devise && (
                        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                          {t('pos.exchangeRateInfo', undefined, {
                            devise: deviseTicket,
                            taux: fxTxToBase,
                            base: devise,
                          })}
                        </div>
                      )}
                    </div>
                  )}
                  {grillesTarifaires.length > 0 && (
                    <select
                      aria-label={p.priceListLabel}
                      value={grilleSelectionId}
                      onChange={(e) => setGrilleSelectionId(e.target.value)}
                      className={`h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-800 dark:text-slate-100 ${
                        devisesDisponibles.length <= 1 ? 'sm:col-span-2' : ''
                      }`}
                    >
                      <option value="__AUTO__">
                        {p.priceListAuto}
                        {grilleSelectionId === '__AUTO__' && grilleActive
                          ? ` (${grilleActive.name})`
                          : ''}
                      </option>
                      <option value="__NONE__">{p.priceListNone}</option>
                      {grillesTarifaires
                        .filter((g) => g.isActive !== false)
                        .map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                            {g.discountPercent > 0 ? ` (-${g.discountPercent}%)` : ''}
                          </option>
                        ))}
                    </select>
                  )}
                </div>
              )}
            </div>

            {/* Lignes du panier */}
            <div className="max-h-[300px] overflow-y-auto divide-y divide-[#F1F5F9] dark:divide-slate-800">
              {panier.length === 0 ? (
                <div className="px-4 py-10 text-center space-y-1">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    {p.panierVideTitre}
                  </p>
                  <p className="text-xs text-slate-400 dark:text-slate-500">{p.panierVideDesc}</p>
                </div>
              ) : (
                panier.map((ligne, idx) => {
                  const ligneCalc = calculsPanier.lignesPayload[idx];
                  const enEditionPrix = lignePrixEditionKey === ligne.key;
                  const prodLigne = ligne.productId
                    ? produitsSource.find((x) => x.id === ligne.productId)
                    : undefined;
                  const lotsEligibles = prodLigne?.trackBatches
                    ? lotsStockSource
                        .filter((l) => l.productId === prodLigne.id && Number(l.qty || 0) > 0)
                        .sort((a, b) =>
                          String(a.expiryDate || '9999-12-31').localeCompare(
                            String(b.expiryDate || '9999-12-31')
                          )
                        )
                    : [];
                  const lotSelectionne = ligne.batchNumber
                    ? lotsEligibles.find((l) => l.batchNumber === ligne.batchNumber)
                    : undefined;
                  const serialsCount = (ligne.serialNumbersInput || '')
                    .split(/[,;\n]+/)
                    .map((s) => s.trim())
                    .filter(Boolean).length;
                  const serialMismatch =
                    Boolean(prodLigne?.trackSerials) &&
                    (!Number.isInteger(ligne.quantity) ||
                      ligne.quantity <= 0 ||
                      serialsCount !== ligne.quantity);

                  return (
                    <div key={ligne.key} className="px-4 py-2.5 space-y-1.5">
                      <div className="flex items-start gap-2">
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {ligne.description}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                            {enEditionPrix && perms.peutModifierPrixPos ? (
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                autoFocus
                                value={prixEditionSaisi}
                                onChange={(e) => setPrixEditionSaisi(e.target.value)}
                                onBlur={() => validerEditionPrixLigne(ligne.key)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    validerEditionPrixLigne(ligne.key);
                                  } else if (e.key === 'Escape') {
                                    setLignePrixEditionKey(null);
                                  }
                                }}
                                className="w-20 h-5 px-1 rounded border border-[#1D4ED8] bg-white dark:bg-slate-950 text-right font-mono tabular-nums text-[11px] text-[#0F172A] dark:text-slate-100"
                              />
                            ) : (
                              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                                <span>{formaterMontant(ligne.unitPriceCents, deviseTicket)}</span>
                                {perms.peutModifierPrixPos && (
                                  <button
                                    type="button"
                                    title={p.modifierPrixBtn}
                                    aria-label={p.modifierPrixBtn}
                                    onClick={() => {
                                      setLignePrixEditionKey(ligne.key);
                                      setPrixEditionSaisi((ligne.unitPriceCents / 100).toFixed(2));
                                    }}
                                    className="text-slate-400 hover:text-[#1D4ED8] dark:hover:text-blue-400 cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                )}
                              </span>
                            )}
                            {ligne.priceOverridden && (
                              <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                                {p.prixModifieBadge}
                              </span>
                            )}
                            <label className="inline-flex items-center gap-1">
                              <span>{p.remiseLigneLabel}</span>
                              <input
                                type="number"
                                min="0"
                                max="100"
                                step="1"
                                value={ligne.discountPercent || ''}
                                placeholder="0"
                                onChange={(e) => {
                                  const v = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                                  setPanier((prev) =>
                                    prev.map((x) =>
                                      x.key === ligne.key ? { ...x, discountPercent: v } : x
                                    )
                                  );
                                }}
                                className="w-11 h-5 px-1 rounded border border-slate-200 dark:border-slate-700 bg-transparent text-right font-mono tabular-nums text-[11px] text-slate-800 dark:text-slate-200"
                              />
                            </label>
                          </div>
                        </div>

                        {/* Stepper quantité */}
                        <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setPanier((prev) =>
                                prev
                                  .map((x) =>
                                    x.key === ligne.key
                                      ? { ...x, quantity: Number((x.quantity - 1).toFixed(3)) }
                                      : x
                                  )
                                  .filter((x) => x.quantity > 0)
                              )
                            }
                            className="w-6 h-6 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            aria-label="-"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <input
                            type="number"
                            min="0.001"
                            step="1"
                            value={ligne.quantity}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              if (!Number.isFinite(val) || val <= 0) return;
                              const produitLigne = produitsActifs.find((p) => p.id === ligne.productId);
                              if (ligne.trackInventory && produitLigne) {
                                const varianteLigne = ligne.variantId
                                  ? produitLigne.variants?.find((v) => v.id === ligne.variantId)
                                  : null;
                                const stockMax = varianteLigne
                                  ? Number(varianteLigne.stockQty || 0)
                                  : Number(produitLigne.stockQty || 0);
                                if (val > stockMax) {
                                  afficherNotification({
                                    title: produitLigne.name,
                                    description: t('pos.stockEpuise', undefined, { qty: stockMax }),
                                    variant: 'erreur',
                                  });
                                  return;
                                }
                              }
                              setPanier((prev) =>
                                prev.map((x) => (x.key === ligne.key ? { ...x, quantity: val } : x))
                              );
                            }}
                            className="w-10 h-6 text-center text-xs font-mono tabular-nums bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const produitLigne = produitsActifs.find((p) => p.id === ligne.productId);
                              if (ligne.trackInventory && produitLigne) {
                                const varianteLigne = ligne.variantId
                                  ? produitLigne.variants?.find((v) => v.id === ligne.variantId)
                                  : null;
                                const stockMax = varianteLigne
                                  ? Number(varianteLigne.stockQty || 0)
                                  : Number(produitLigne.stockQty || 0);
                                if (ligne.quantity + 1 > stockMax) {
                                  afficherNotification({
                                    title: produitLigne.name,
                                    description: t('pos.stockEpuise', undefined, { qty: stockMax }),
                                    variant: 'erreur',
                                  });
                                  return;
                                }
                              }
                              setPanier((prev) =>
                                prev.map((x) =>
                                  x.key === ligne.key
                                    ? { ...x, quantity: Number((x.quantity + 1).toFixed(3)) }
                                    : x
                                )
                              )
                            }}
                            className="w-6 h-6 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            aria-label="+"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>

                        {/* Total ligne + suppression */}
                        <div className="text-right shrink-0 w-20">
                          <div className="text-xs font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                            {formaterMontant(ligneCalc?.totalCents ?? 0, deviseTicket)}
                          </div>
                          <button
                            type="button"
                            onClick={() => setPanier((prev) => prev.filter((x) => x.key !== ligne.key))}
                            className="mt-0.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                            aria-label={dict.actions.supprimer}
                          >
                            <Trash2 className="w-3.5 h-3.5 inline" />
                          </button>
                        </div>
                      </div>

                      {prodLigne?.trackBatches && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="text-slate-500 dark:text-slate-400 shrink-0">
                            {p.batchSelectLabel}:
                          </span>
                          <select
                            aria-label={p.batchSelectLabel}
                            value={ligne.batchNumber || ''}
                            onChange={(e) => {
                              const bn = e.target.value || undefined;
                              setPanier((prev) =>
                                prev.map((x) =>
                                  x.key === ligne.key ? { ...x, batchNumber: bn } : x
                                )
                              );
                            }}
                            className="flex-1 min-w-[120px] h-6 px-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px] text-slate-800 dark:text-slate-100"
                          >
                            <option value="">
                              {lotsEligibles[0]
                                ? t('pos.batchAutoFefo', undefined, {
                                    batch: lotsEligibles[0].batchNumber,
                                  })
                                : '—'}
                            </option>
                            {lotsEligibles.map((lot) => (
                              <option key={lot.id} value={lot.batchNumber}>
                                {lot.batchNumber}
                                {lot.expiryDate ? ` (${lot.expiryDate.slice(0, 10)})` : ''} · {lot.qty}
                              </option>
                            ))}
                          </select>
                          {lotSelectionne?.expiryDate &&
                            lotSelectionne.expiryDate.slice(0, 10) < dateAujourdhui && (
                              <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                                {t('pos.batchExpireWarning', undefined, {
                                  date: lotSelectionne.expiryDate.slice(0, 10),
                                })}
                              </span>
                            )}
                        </div>
                      )}

                      {prodLigne?.trackSerials && (
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <span
                            className={`shrink-0 font-medium ${
                              serialMismatch
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {t('pos.serialsInputLabel', undefined, {
                              count: serialsCount,
                              qty: ligne.quantity,
                            })}
                          </span>
                          <input
                            type="text"
                            value={ligne.serialNumbersInput || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              setPanier((prev) =>
                                prev.map((x) =>
                                  x.key === ligne.key ? { ...x, serialNumbersInput: val } : x
                                )
                              );
                            }}
                            placeholder={p.serialsInputPlaceholder}
                            className={`flex-1 min-w-0 h-6 px-2 rounded border bg-white dark:bg-slate-950 font-mono text-[11px] ${
                              serialMismatch
                                ? 'border-rose-400 dark:border-rose-700'
                                : 'border-slate-200 dark:border-slate-700'
                            }`}
                          />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Remise globale, code promo & totaux */}
            <div className="px-4 py-3 border-t border-[#E5E9F0] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-950/40 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="pos-cart-discount" className="text-slate-500 dark:text-slate-400">
                  {p.remiseGlobaleLabel}
                </label>
                <input
                  id="pos-cart-discount"
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={remiseGlobalePct || ''}
                  placeholder="0"
                  onChange={(e) =>
                    setRemiseGlobalePct(Math.max(0, Math.min(100, Number(e.target.value) || 0)))
                  }
                  className="w-16 h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              {/* Code promo */}
              <div className="space-y-1">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={promoCodeSaisi}
                    onChange={(e) => {
                      setPromoCodeSaisi(e.target.value.toUpperCase());
                      if (promoErreur) setPromoErreur('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        appliquerCodePromo();
                      }
                    }}
                    disabled={Boolean(promoAppliquee)}
                    placeholder={p.promoPlaceholder}
                    aria-label={p.promoLabel}
                    className="flex-1 min-w-0 h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono uppercase text-slate-900 dark:text-slate-100 disabled:opacity-60"
                  />
                  {promoAppliquee ? (
                    <button
                      type="button"
                      onClick={() => {
                        setPromoAppliquee(null);
                        setPromoCodeSaisi('');
                        setPromoErreur('');
                      }}
                      className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap cursor-pointer"
                    >
                      {p.promoRetirer}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={appliquerCodePromo}
                      disabled={!promoCodeSaisi.trim()}
                      className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                    >
                      {p.promoAppliquer}
                    </button>
                  )}
                </div>
                {promoErreur && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">{promoErreur}</p>
                )}
              </div>

              {/* Fidélité : utilisation de points (clients nommés uniquement) */}
              {clientSel && clientSel.code !== 'CPT-POS' && (clientSel.loyaltyPoints || 0) > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="pos-loyalty-redeem" className="text-slate-500 dark:text-slate-400">
                    {p.loyaltyUtiliserLabel} ({calculsPanier.maxLoyaltyPoints})
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      id="pos-loyalty-redeem"
                      type="number"
                      min="0"
                      max={calculsPanier.maxLoyaltyPoints}
                      step="1"
                      value={loyaltyPointsSaisi}
                      onChange={(e) => setLoyaltyPointsSaisi(e.target.value)}
                      placeholder="0"
                      className="w-16 h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono tabular-nums text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setLoyaltyPointsSaisi(String(calculsPanier.maxLoyaltyPoints))}
                      className="h-7 px-2 rounded-md border border-[#E5E9F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-[#1D4ED8] dark:text-blue-400 hover:bg-[#EFF6FF] dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {p.loyaltyMaxBtn}
                    </button>
                  </div>
                </div>
              )}

              <div className="flex justify-between text-[#475569] dark:text-slate-300">
                <span>{p.sousTotal}</span>
                <span className="font-mono tabular-nums">
                  {formaterMontant(calculsPanier.subtotalCents, deviseTicket)}
                </span>
              </div>
              {calculsPanier.remisesHorsPromoCents > 0 && (
                <div className="flex justify-between text-amber-700 dark:text-amber-400">
                  <span>{p.remises}</span>
                  <span className="font-mono tabular-nums">
                    -{formaterMontant(calculsPanier.remisesHorsPromoCents, deviseTicket)}
                  </span>
                </div>
              )}
              {calculsPanier.promoCode && calculsPanier.promoDiscountCents > 0 && (
                <div className="flex justify-between text-[#047857] dark:text-emerald-400">
                  <span>
                    {p.ticketPromoLabel} ({calculsPanier.promoCode})
                  </span>
                  <span className="font-mono tabular-nums">
                    -{formaterMontant(calculsPanier.promoDiscountCents, deviseTicket)}
                  </span>
                </div>
              )}
              {calculsPanier.loyaltyDiscountCents > 0 && (
                <div className="flex justify-between text-[#047857] dark:text-emerald-400">
                  <span>
                    {t('pos.loyaltyRemiseLabel', undefined, { pts: calculsPanier.loyaltyPointsUsed })}
                  </span>
                  <span className="font-mono tabular-nums">
                    -{formaterMontant(calculsPanier.loyaltyDiscountCents, deviseTicket)}
                  </span>
                </div>
              )}
              {calculsPanier.taxTotalCents > 0 && (
                <div className="flex justify-between text-[#475569] dark:text-slate-300">
                  <span>{p.taxes}</span>
                  <span className="font-mono tabular-nums">
                    {formaterMontant(calculsPanier.taxTotalCents, deviseTicket)}
                  </span>
                </div>
              )}
              <div className="pt-2 border-t border-[#E5E9F0] dark:border-slate-800 space-y-0.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-bold text-[#0F172A] dark:text-slate-100">
                    {p.totalAPayer}
                  </span>
                  <span className="text-2xl font-mono tabular-nums font-bold text-[#1D4ED8] dark:text-blue-400 whitespace-nowrap">
                    {formaterMontant(calculsPanier.totalCents, deviseTicket)}
                  </span>
                </div>
                {deviseTicket !== 'HTG' && (() => {
                  const tauxHtg = obtenirTauxDeviseVersBase('HTG');
                  const effTaux = deviseTicket === 'USD' && tauxHtg > 1 ? tauxHtg : devise === 'HTG' && fxTxToBase > 1 ? fxTxToBase : null;
                  if (!effTaux) return null;
                  return (
                    <div className="flex justify-between text-[11px] font-mono tabular-nums text-[#64748B] dark:text-slate-400">
                      <span>Équivalent HTG</span>
                      <span>{formaterMontant(Math.round(calculsPanier.totalCents * effTaux), 'HTG')}</span>
                    </div>
                  );
                })()}
                {deviseTicket === 'HTG' && (() => {
                  const tauxUsd = obtenirTauxDeviseVersBase('USD');
                  if (tauxUsd <= 1) return null;
                  return (
                    <div className="flex justify-between text-[11px] font-mono tabular-nums text-[#64748B] dark:text-slate-400">
                      <span>Équivalent USD</span>
                      <span>{formaterMontant(Math.round(calculsPanier.totalCents / tauxUsd), 'USD')}</span>
                    </div>
                  );
                })()}
                {calculsPanier.loyaltyPointsEarned > 0 && (
                  <div className="text-right text-[11px] font-mono text-[#047857] dark:text-emerald-400">
                    {t('pos.loyaltyGagnesLabel', undefined, { pts: calculsPanier.loyaltyPointsEarned })}
                  </div>
                )}
              </div>
            </div>

            {/* Paiement simple ou fractionné / multi-devises & rendu monnaie */}
            <div className="px-4 py-3 border-t border-[#E5E9F0] dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#64748B] dark:text-slate-400">
                  {p.modePaiementLabel}
                </span>
                <button
                  type="button"
                  onClick={basculerModeSplit}
                  className="text-[11px] font-semibold text-[#1D4ED8] dark:text-blue-400 hover:underline whitespace-nowrap cursor-pointer"
                >
                  {splitModeActif ? p.splitModeDesactiver : p.splitModeActiver}
                </button>
              </div>

              {!splitModeActif ? (
                <>
                  <div className="grid grid-cols-3 gap-1.5">
                    {optionsPaiement.map((opt) => (
                      <button
                        key={opt.cle}
                        type="button"
                        onClick={() => setOptionPaiement(opt.cle)}
                        className={`py-1.5 px-2 rounded-lg border text-xs font-medium transition-all cursor-pointer truncate ${
                          optionPaiement === opt.cle
                            ? 'bg-[#EFF6FF]/70 dark:bg-blue-950/50 border-[#1D4ED8] ring-1 ring-[#1D4ED8] text-[#1D4ED8] dark:text-blue-300 font-semibold'
                            : 'bg-white dark:bg-slate-900 border-[#E5E9F0] dark:border-slate-700 text-[#475569] dark:text-slate-300 hover:bg-[#F8FAFC] dark:hover:bg-slate-800'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  {creditClientAutorise && (
                    <button
                      type="button"
                      disabled={!clientId}
                      onClick={() => setOptionPaiement('credit_client')}
                      className={`w-full py-1.5 px-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        optionPaiement === 'credit_client'
                          ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-600 text-amber-800 dark:text-amber-300 font-semibold'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {p.methodeCreditClient}
                      {!clientId ? ` — ${p.clientLabel}` : ''}
                    </button>
                  )}
                </>
              ) : (
                <div className="space-y-2">
                  {lignesSplit.map((ls) => {
                    const fxLigne = obtenirTauxDeviseVersBase(ls.currency);
                    const fxToTxLigne =
                      ls.currency === deviseTicket ? 1 : fxLigne / (fxTxToBase || 1);
                    const montantNum = Number(ls.amountInput.replace(',', '.').trim() || '0');
                    const origCents =
                      Number.isFinite(montantNum) && montantNum > 0
                        ? Math.round(montantNum * 100)
                        : 0;
                    const baseCents =
                      ls.currency === deviseTicket ? origCents : Math.round(origCents * fxToTxLigne);
                    const resteCourantBase = Math.max(
                      0,
                      calculsPanier.totalCents - (splitTotals.totalBaseCents - baseCents)
                    );
                    return (
                      <div
                        key={ls.id}
                        className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center gap-1.5">
                          <select
                            value={ls.method}
                            onChange={(e) => {
                              const m = e.target.value as MethodePaiementPos;
                              const labelM =
                                m === 'credit_client'
                                  ? p.methodeCreditClient
                                  : optionsPaiement.find((o) => o.methode === m)?.label || m;
                              setLignesSplit((prev) =>
                                prev.map((x) =>
                                  x.id === ls.id ? { ...x, method: m, channelLabel: labelM } : x
                                )
                              );
                            }}
                            className="flex-1 min-w-0 h-7 px-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                          >
                            {optionsPaiement.map((o) => (
                              <option key={o.cle} value={o.methode}>
                                {o.label}
                              </option>
                            ))}
                            {clientId && creditClientAutorise && (
                              <option value="credit_client">{p.methodeCreditClient}</option>
                            )}
                          </select>
                          {devisesDisponibles.length > 1 && (
                            <select
                              value={ls.currency}
                              onChange={(e) =>
                                setLignesSplit((prev) =>
                                  prev.map((x) =>
                                    x.id === ls.id ? { ...x, currency: e.target.value } : x
                                  )
                                )
                              }
                              aria-label={p.splitDeviseLabel}
                              className="w-18 h-7 px-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                            >
                              {devisesDisponibles.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                          )}
                          {lignesSplit.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setLignesSplit((prev) => prev.filter((x) => x.id !== ls.id))
                              }
                              aria-label={p.splitSupprimerLigne}
                              className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={ls.amountInput}
                            onChange={(e) =>
                              setLignesSplit((prev) =>
                                prev.map((x) =>
                                  x.id === ls.id ? { ...x, amountInput: e.target.value } : x
                                )
                              )
                            }
                            placeholder={p.splitMontantLabel}
                            className="w-24 h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono tabular-nums text-xs"
                          />
                          {resteCourantBase > 0 && fxLigne > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const valDev =
                                  ls.currency === deviseTicket
                                    ? resteCourantBase / 100
                                    : (resteCourantBase * (fxTxToBase || 1)) / 100 / (fxLigne || 1);
                                setLignesSplit((prev) =>
                                  prev.map((x) =>
                                    x.id === ls.id
                                      ? { ...x, amountInput: valDev.toFixed(2) }
                                      : x
                                  )
                                );
                              }}
                              className="px-1.5 h-7 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                            >
                              {p.montantExact}
                            </button>
                          )}
                          <input
                            type="text"
                            value={ls.reference}
                            onChange={(e) =>
                              setLignesSplit((prev) =>
                                prev.map((x) =>
                                  x.id === ls.id ? { ...x, reference: e.target.value } : x
                                )
                              )
                            }
                            placeholder={p.splitReferencePlaceholder}
                            className="flex-1 min-w-0 h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                          />
                        </div>
                        {ls.currency !== deviseTicket && (
                          <div className="text-[10px] font-mono tabular-nums text-slate-500 flex justify-between">
                            <span>
                              1 {ls.currency} = {Number(fxToTxLigne.toFixed(4))} {deviseTicket}
                            </span>
                            <span>≈ {formaterMontant(baseCents, deviseTicket)}</span>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {lignesSplit.length < 20 && (
                    <button
                      type="button"
                      onClick={() =>
                        setLignesSplit((prev) => [
                          ...prev,
                          {
                            id: `sp_${Date.now().toString(36)}_${prev.length}`,
                            method: 'carte',
                            channelLabel: p.methodeCarte,
                            currency: deviseTicket,
                            amountInput:
                              calculsPanier.totalCents > splitTotals.totalBaseCents
                                ? ((calculsPanier.totalCents - splitTotals.totalBaseCents) / 100).toFixed(2)
                                : '0.00',
                            reference: '',
                          },
                        ])
                      }
                      className="text-xs font-semibold text-[#1D4ED8] dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {p.splitAjouterLigne}
                    </button>
                  )}

                  {calculsPanier.totalCents > 0 && (
                    <div
                      className={`px-3 py-2.5 rounded-xl border text-xs space-y-1 ${
                        splitTotals.totalBaseCents < calculsPanier.totalCents
                          ? 'border-[#B91C1C]/20 dark:border-rose-900 bg-[#FEF2F2] dark:bg-rose-950/30 text-[#B91C1C] dark:text-rose-300'
                          : 'border-[#047857]/20 dark:border-emerald-900/70 bg-[#ECFDF5] dark:bg-emerald-950/30 text-[#047857] dark:text-emerald-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums opacity-90">
                        <span>Montant reçu</span>
                        <span className="font-semibold">
                          {formaterMontant(splitTotals.totalBaseCents, deviseTicket)}
                        </span>
                      </div>
                      {splitTotals.totalBaseCents < calculsPanier.totalCents ? (
                        <div className="flex items-center justify-between gap-2 font-semibold">
                          <span>Montant manquant</span>
                          <span className="font-mono tabular-nums text-sm">
                            {formaterMontant(
                              calculsPanier.totalCents - splitTotals.totalBaseCents,
                              deviseTicket
                            )}
                          </span>
                        </div>
                      ) : splitTotals.changeDueCents > 0 ? (
                        <div className="flex items-center justify-between gap-2 font-bold">
                          <span>Monnaie à rendre</span>
                          <span className="text-base font-mono tabular-nums">
                            {formaterMontant(splitTotals.changeDueCents, deviseTicket)}
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2 font-semibold">
                          <span>{p.splitTotalCouvert.replace(/\{\{montant\}\}/g, '').trim() || 'Compte exact'}</span>
                          <span className="font-mono tabular-nums">0.00</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {erreurCreditClient && (
                <div className="px-3 py-2 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-xs font-medium text-rose-700 dark:text-rose-300">
                  {erreurCreditClient}
                </div>
              )}

              {(entreprise.bankAccounts || []).length > 0 && (
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="pos-bank-select"
                    className="text-xs text-slate-500 dark:text-slate-400 shrink-0"
                  >
                    {p.compteCaisseLabel}
                  </label>
                  <select
                    id="pos-bank-select"
                    value={compteBancaireId}
                    onChange={(e) => setCompteBancaireId(e.target.value)}
                    className="flex-1 min-w-0 h-8 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                  >
                    {entreprise.bankAccounts.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.currency})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {!splitModeActif && optionPaiementCourante.methode === 'especes' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="pos-tendered"
                      className="text-xs font-medium text-slate-600 dark:text-slate-300"
                    >
                      {t('pos.montantRemisLabel', undefined, { devise: deviseTicket })}
                    </label>
                    <input
                      id="pos-tendered"
                      type="number"
                      min="0"
                      step="0.01"
                      value={montantRemisSaisi}
                      onChange={(e) => setMontantRemisSaisi(e.target.value)}
                      placeholder={(calculsPanier.totalCents / 100).toFixed(2)}
                      className="w-32 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  {calculsPanier.totalCents > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setMontantRemisSaisi((calculsPanier.totalCents / 100).toFixed(2))
                        }
                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {p.montantExact}
                      </button>
                      {coupuresRapides.map((cents) => (
                        <button
                          key={cents}
                          type="button"
                          onClick={() => setMontantRemisSaisi((cents / 100).toFixed(2))}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 font-mono tabular-nums text-[11px] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {formaterMontant(cents, deviseTicket)}
                        </button>
                      ))}
                    </div>
                  )}

                  {calculsPanier.totalCents > 0 && (
                    <div
                      className={`px-3 py-2.5 rounded-xl border text-xs space-y-1 ${
                        especesInsuffisantes
                          ? 'border-[#B91C1C]/20 dark:border-rose-900 bg-[#FEF2F2] dark:bg-rose-950/30 text-[#B91C1C] dark:text-rose-300'
                          : 'border-[#047857]/20 dark:border-emerald-900/70 bg-[#ECFDF5] dark:bg-emerald-950/30 text-[#047857] dark:text-emerald-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums opacity-90">
                        <span>Montant reçu</span>
                        <span className="font-semibold">
                          {formaterMontant(montantRemisCents, deviseTicket)}
                        </span>
                      </div>
                      {especesInsuffisantes ? (
                        <div className="flex items-center justify-between gap-2 font-semibold">
                          <span>Montant manquant</span>
                          <span className="font-mono tabular-nums text-sm">
                            {formaterMontant(
                              calculsPanier.totalCents - montantRemisCents,
                              deviseTicket
                            )}
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2 font-bold">
                          <span>Monnaie à rendre</span>
                          <span className="text-base font-mono tabular-nums">
                            {formaterMontant(renduMonnaieCents, deviseTicket)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {!splitModeActif && (optionPaiementCourante?.methode !== 'especes' || optionPaiementCourante?.requiresReference) && (
                <input
                  type="text"
                  value={singlePaymentRef}
                  onChange={(e) => setSinglePaymentRef(e.target.value)}
                  placeholder={
                    optionPaiementCourante?.requiresReference
                      ? p.referencePaiementObligatoirePlaceholder
                      : p.referencePaiementOptionnellePlaceholder
                  }
                  className="w-full h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
                />
              )}

              <input
                type="text"
                value={noteTicket}
                onChange={(e) => setNoteTicket(e.target.value)}
                placeholder={p.noteTicketPlaceholder}
                className="w-full h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
              />

              {erreurReferencePaiement && (
                <div className="px-3 py-2 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-xs font-medium text-amber-800 dark:text-amber-300">
                  {erreurReferencePaiement}
                </div>
              )}

              {serialsErreur && (
                <div className="px-3 py-2 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-xs font-medium text-rose-700 dark:text-rose-300">
                  {serialsErreur}
                </div>
              )}

              <button
                type="button"
                disabled={encaissementEnCours || panier.length === 0 || paiementInvalide}
                onClick={() => void encaisser()}
                className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <CreditCard className="w-4 h-4" />
                {encaissementEnCours
                  ? p.encaissementEnCours
                  : enLigne
                    ? p.boutonEncaisser
                    : p.boutonEncaisserHorsLigne}
              </button>

              {enLigne && !splitModeActif && panier.length > 0 && optionPaiement !== 'credit_client' && (
                <div className="pt-1 space-y-1.5">
                  <button
                    type="button"
                    disabled={encaissementEnCours || calculsPanier.totalCents <= 0}
                    onClick={() => {
                      const stripeOn = Boolean(posOnlineGateways?.stripe?.enabled);
                      const paypalOn = Boolean(posOnlineGateways?.paypal?.enabled);
                      setPosOnlineMethod(stripeOn || !paypalOn ? 'carte_en_ligne' : 'paypal');
                      setPosOnlineTxId(genererIdTransactionPos());
                      void chargerPasserellesEnLignePos(deviseTicket);
                      setModalePaiementEnLignePosOuverte(true);
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5E9F0] dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-900 hover:border-[#1D4ED8] text-xs font-semibold text-[#0F172A] dark:text-slate-100 flex flex-col items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-blue-400" />
                      Encaisser en ligne (Stripe / PayPal)
                    </span>
                    <BadgesReseauxPaiement
                      brands={['visa', 'mastercard', 'amex', 'apple_pay', 'google_pay', 'paypal']}
                      size="sm"
                    />
                  </button>
                  {peutConfigurerPasserellesPos &&
                    !posOnlineGateways?.stripe?.enabled &&
                    !posOnlineGateways?.paypal?.enabled && (
                      <button
                        type="button"
                        onClick={() => setModaleConfigPasserellePosOuverte(true)}
                        className="w-full text-[11px] font-medium text-[#1D4ED8] dark:text-blue-400 hover:underline text-center cursor-pointer"
                      >
                        Configurer Stripe & PayPal pour ce comptoir
                      </button>
                    )}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* ================================================================= */}
      {/* ONGLET 2 : TICKETS DU JOUR & RAPPORT Z                             */}
      {/* ================================================================= */}
      {onglet === 'tickets' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">{p.kpiVentesJour}</div>
              <div className="mt-1 text-xl font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                {resumeZ.count}
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">{p.kpiTotalJour}</div>
              <div className="mt-1 text-xl font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                {formaterMontant(resumeZ.totalCents, devise)}
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">{p.kpiEspecesJour}</div>
              <div className="mt-1 text-xl font-mono tabular-nums font-bold text-[#1D4ED8] dark:text-blue-400">
                {formaterMontant(resumeZ.especesCents, devise)}
              </div>
            </div>
            <div className="p-4 flex items-center justify-between gap-2">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">{p.kpiAutresJour}</div>
                <div className="mt-1 text-xl font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                  {formaterMontant(resumeZ.autresCents, devise)}
                </div>
              </div>
              <BoutonSecondaire
                onClick={() => lancerImpressionRapportZ(sessionCourante)}
                disabled={resumeZ.count === 0 && !sessionCourante}
              >
                <Printer className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">{p.imprimerRapportZ}</span>
              </BoutonSecondaire>
            </div>
          </div>

          {sessionCourante && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
              <div className="flex flex-wrap items-center gap-4">
                {sessionCourante.registerName && (
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    {sessionCourante.registerName}
                  </span>
                )}
                <span>
                  <span className="text-slate-500">{p.ticketEntreesCaisse}: </span>
                  <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                    +
                    {formaterMontant(
                      (sessionCourante.cashInCents || 0) + (sessionCourante.cashTransfersInCents || 0),
                      devise
                    )}
                  </span>
                </span>
                <span>
                  <span className="text-slate-500">{p.ticketSortiesCaisse}: </span>
                  <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                    -
                    {formaterMontant(
                      (sessionCourante.cashOutCents || 0) + (sessionCourante.cashTransfersOutCents || 0),
                      devise
                    )}
                  </span>
                </span>
                <span>
                  <span className="text-slate-500">{p.ticketEspeceAttendu}: </span>
                  {sessionCourante.expectedCashHidden ||
                  (sessionCourante.blindClose && sessionCourante.status === 'ouverte') ? (
                    <span className="font-medium text-amber-700 dark:text-amber-400">
                      {p.blindCloseMaskNotice}
                    </span>
                  ) : (
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {formaterMontant(sessionCourante.expectedCashCents ?? 0, devise)}
                    </span>
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void ouvrirModaleMouvementsCaisse()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                {p.operationsCaisseBtn}
              </button>
            </div>
          )}

          {sessionsEntreprise.some((s) => s.status !== 'ouverte') && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200">
                {p.historiqueSessionsTitre}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2 px-4 font-semibold">{p.colHeureDate}</th>
                      <th className="py-2 px-4 font-semibold">{p.colCaissier}</th>
                      <th className="py-2 px-4 font-semibold">{p.posteSelectLabel}</th>
                      <th className="py-2 px-4 font-semibold text-right">{p.especesAttendues}</th>
                      <th className="py-2 px-4 font-semibold text-right">{p.ticket.countedCashLabel}</th>
                      <th className="py-2 px-4 font-semibold text-right">{p.ecartCaisse}</th>
                      <th className="py-2 px-4 font-semibold">{p.colStatut}</th>
                      <th className="py-2 px-4 font-semibold text-right">{p.colActions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {sessionsEntreprise
                      .filter((s) => s.status !== 'ouverte')
                      .slice(0, 8)
                      .map((s) => {
                        const varCents = s.varianceCents ?? 0;
                        const peutReconcilier = peutReconcilierSessionZ(s, currentUserRole, isSuperuser);
                        return (
                          <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {(s.closedAt || s.openedAt).replace('T', ' ').slice(0, 16)}
                            </td>
                            <td className="py-2 px-4 text-slate-700 dark:text-slate-200">
                              {s.cashierName}
                            </td>
                            <td className="py-2 px-4 text-slate-600 dark:text-slate-300">
                              {s.registerName || '—'}
                              {s.blindClose ? ` · ${p.ticket.blindCloseZNotice}` : ''}
                            </td>
                            <td className="py-2 px-4 text-right font-mono tabular-nums">
                              {formaterMontant(s.expectedCashCents ?? 0, devise)}
                            </td>
                            <td className="py-2 px-4 text-right font-mono tabular-nums">
                              {s.countedCashCents !== null && s.countedCashCents !== undefined
                                ? formaterMontant(s.countedCashCents, devise)
                                : '—'}
                            </td>
                            <td
                              className={`py-2 px-4 text-right font-mono tabular-nums font-semibold ${
                                varCents === 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {varCents > 0 ? '+' : ''}
                              {formaterMontant(varCents, devise)}
                            </td>
                            <td className="py-2 px-4">
                              {s.reconciledAt ? (
                                <span
                                  title={s.reconciledNotes || undefined}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  {p.zReconcilieBadge}
                                  {s.reconciledByName ? ` · ${s.reconciledByName}` : ''}
                                </span>
                              ) : (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                                  {p.zAReconcilierBadge}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-4 text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {peutReconcilier && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReconcileSessionTarget(s);
                                      setReconcileNotes(s.reconciledNotes || '');
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/40 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/50 cursor-pointer"
                                  >
                                    <ShieldCheck className="w-3 h-3" />
                                    {p.reconcilierZBtn}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => lancerImpressionRapportZ(s)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  <Printer className="w-3 h-3" />
                                  {p.reimprimer}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            {ticketsDuJour.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                {p.ticketsJourVide}
              </div>
            ) : (
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4 font-semibold">{p.colNumero}</th>
                    <th className="py-2.5 px-4 font-semibold">{p.colHeureDate}</th>
                    <th className="py-2.5 px-4 font-semibold">{p.colClient}</th>
                    <th className="py-2.5 px-4 font-semibold">{p.colPaiement}</th>
                    <th className="py-2.5 px-4 font-semibold">{p.colCaissier}</th>
                    <th className="py-2.5 px-4 font-semibold text-right">{p.colTotal}</th>
                    <th className="py-2.5 px-4 font-semibold">{p.colStatut}</th>
                    <th className="py-2.5 px-4 font-semibold text-right">{p.colActions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {ticketsDuJour.map((tk) => {
                    const dt = new Date(tk.occurredAt);
                    const heure = Number.isNaN(dt.getTime())
                      ? tk.date
                      : `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
                    return (
                      <tr
                        key={`${tk.posTxId}_${tk.receiptNumber}`}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {tk.receiptNumber}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {heure}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 dark:text-slate-200">
                          {tk.customerName}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                          {tk.paymentChannelLabel}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                          {tk.cashierName}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {formaterMontant(tk.totalCents, tk.currency as CodeDevise)}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`font-medium ${
                              tk.isOfflinePending
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {tk.isOfflinePending ? p.statutEnAttente : p.statutSynchronise}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {!tk.isOfflinePending && tk.documentId && (
                              <button
                                type="button"
                                onClick={() => {
                                  const docOrig = (entreprise.salesDocuments || []).find(
                                    (d) => d.id === tk.documentId
                                  );
                                  if (!docOrig) return;
                                  const retoursExistants = (entreprise.salesDocuments || []).filter(
                                    (d) =>
                                      d.type === 'note_credit' &&
                                      d.convertedFromId === docOrig.id &&
                                      d.status !== 'annulée'
                                  );
                                  const dejaParLigne: Record<string, number> = {};
                                  for (const r of retoursExistants) {
                                    const cfMap = r.customFields?.returnedByLineId;
                                    if (cfMap && typeof cfMap === 'object') {
                                      for (const [lid, qv] of Object.entries(
                                        cfMap as Record<string, unknown>
                                      )) {
                                        dejaParLigne[lid] =
                                          (dejaParLigne[lid] || 0) + Number(qv || 0);
                                      }
                                    } else {
                                      for (const rl of r.lines || []) {
                                        const orig = docOrig.lines.find(
                                          (ol) =>
                                            ol.productId === rl.productId &&
                                            ol.description === rl.description
                                        );
                                        if (orig) {
                                          dejaParLigne[orig.id] =
                                            (dejaParLigne[orig.id] || 0) + Number(rl.quantity || 0);
                                        }
                                      }
                                    }
                                  }
                                  const lignesRet = (docOrig.lines || [])
                                    .map((ol) => {
                                      const maxQty = Math.max(
                                        0,
                                        Number(ol.quantity || 0) - (dejaParLigne[ol.id] || 0)
                                      );
                                      const unitTot =
                                        Number(ol.quantity || 0) > 0
                                          ? Math.round(
                                              Number(ol.totalCents || 0) / Number(ol.quantity)
                                            )
                                          : Number(ol.unitPriceCents || 0);
                                      return {
                                        lineId: ol.id,
                                        description: ol.description,
                                        maxQty: Number(maxQty.toFixed(3)),
                                        returnQty: Number(maxQty.toFixed(3)),
                                        unitTotalCents: unitTot,
                                      };
                                    })
                                    .filter((l) => l.maxQty > 0);
                                  setRetourMotif(p.retourMotifDefaut);
                                  setRetourMethode(tk.paymentMethod || 'especes');
                                  setTicketRetourCible({
                                    docId: docOrig.id,
                                    receiptNumber: docOrig.number,
                                    currency: docOrig.currency || devise,
                                    lines: lignesRet,
                                  });
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40 whitespace-nowrap cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                {p.retourBtn}
                              </button>
                            )}
                            {!tk.isOfflinePending &&
                              tk.documentId &&
                              perms.peutAnnulerTicketPos && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAnnulationMotif('');
                                    setTicketAnnulationCible({
                                      docId: tk.documentId!,
                                      receiptNumber: tk.receiptNumber,
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/40 whitespace-nowrap cursor-pointer"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  {p.annulerTicketBtn}
                                </button>
                              )}
                            <button
                              type="button"
                              onClick={() => setTicketAffiche(tk)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              {p.reimprimer}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* ONGLET 3 : FILE D'ATTENTE HORS-LIGNE                               */}
      {/* ================================================================= */}
      {onglet === 'hors-ligne' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {fileAttente.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <CheckCircle2 className="w-7 h-7 mx-auto text-emerald-600 dark:text-emerald-400" />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {p.fileVideTitre}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">{p.fileVideDesc}</p>
            </div>
          ) : (
            <>
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {t('pos.enAttenteCourt', undefined, { n: fileAttente.length })}
                  </span>
                  {(() => {
                    const nbConflits = fileAttente.filter((x) => x.conflictStatus === 'CONFLICT').length;
                    return nbConflits > 0 ? (
                      <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300">
                        {t('pos.conflitsCount', undefined, { n: nbConflits })}
                      </span>
                    ) : null;
                  })()}
                  <span className="text-[11px] text-slate-400">{p.stockageHorsLigneIdb}</span>
                </div>
                <BoutonPrincipal
                  onClick={() => void synchroniserFileAttente(false)}
                  disabled={!enLigne || synchroEnCours}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${synchroEnCours ? 'animate-spin' : ''}`} />
                  {synchroEnCours ? p.synchroEnCours : p.synchroniserMaintenant}
                </BoutonPrincipal>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4 font-semibold">{p.colNumero}</th>
                      <th className="py-2.5 px-4 font-semibold">{p.colHeureDate}</th>
                      <th className="py-2.5 px-4 font-semibold">{p.colClient}</th>
                      <th className="py-2.5 px-4 font-semibold">{p.colPaiement}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{p.colTotal}</th>
                      <th className="py-2.5 px-4 font-semibold">{p.colStatut}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{p.colActions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {fileAttente.map((item) => (
                      <tr key={item.posTxId}>
                        <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {item.localReceiptNumber}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {item.createdAt.replace('T', ' ').slice(0, 16)}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 dark:text-slate-200">
                          {item.ticket.customerName}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                          {item.ticket.paymentChannelLabel}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {formaterMontant(item.ticket.totalCents, item.ticket.currency as CodeDevise)}
                        </td>
                        <td className="py-2.5 px-4 max-w-[260px]">
                          {item.conflictStatus === 'CONFLICT' || item.lastError ? (
                            <div className="space-y-1">
                              <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300">
                                {item.conflictStatus === 'CONFLICT' ? p.statutConflit : p.statutErreur}
                              </span>
                              <div className="text-rose-600 dark:text-rose-400 font-medium break-words">
                                {item.lastError}
                              </div>
                            </div>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 font-medium">
                              {p.statutEnAttente}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            {item.conflictStatus === 'CONFLICT' && (
                              <button
                                type="button"
                                disabled={!enLigne || synchroEnCours}
                                onClick={() => {
                                  const maj = mettreAJourPayloadVentePos(companyId, item.posTxId, (cur) => ({
                                    ...cur,
                                    conflictStatus: 'PENDING',
                                    lastError: undefined,
                                    payload: {
                                      ...cur.payload,
                                      customerId: undefined,
                                      customerName: p.clientComptoir,
                                      paymentMethod: 'especes',
                                      paymentChannelLabel: p.methodeEspeces,
                                      payments: undefined,
                                      amountTenderedCents: Math.max(
                                        cur.payload.amountTenderedCents || 0,
                                        cur.ticket.totalCents || 0
                                      ),
                                    },
                                    ticket: {
                                      ...cur.ticket,
                                      customerName: p.clientComptoir,
                                      paymentMethod: 'especes',
                                      paymentChannelLabel: p.methodeEspeces,
                                      payments: undefined,
                                      creditBalanceCents: 0,
                                    },
                                  }));
                                  setFileAttente(maj);
                                  void synchroniserFileAttente(false, item.posTxId);
                                }}
                                title={p.resoudreComptoirBtn}
                                className="px-2 py-1 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-[11px] font-semibold hover:bg-amber-100 disabled:opacity-40 cursor-pointer"
                              >
                                {p.resoudreComptoirBtn}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setTicketAffiche(item.ticket)}
                              title={p.reimprimer}
                              aria-label={p.reimprimer}
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={!enLigne || synchroEnCours}
                              onClick={() => void synchroniserFileAttente(false, item.posTxId)}
                              title={p.reessayer}
                              aria-label={p.reessayer}
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-40 cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                            </button>
                            {confirmationSuppressionId === item.posTxId ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setFileAttente(retirerVentePosEnAttente(companyId, item.posTxId));
                                  setConfirmationSuppressionId(null);
                                }}
                                className="px-2 py-1 rounded-md bg-rose-600 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                {dict.actions.confirmer}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmationSuppressionId(item.posTxId)}
                                title={p.retirer}
                                aria-label={p.retirer}
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {confirmationSuppressionId && (
                <div className="px-4 py-2 border-t border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/20 flex items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-300">
                  <span>{p.confirmerRetrait}</span>
                  <button
                    type="button"
                    onClick={() => setConfirmationSuppressionId(null)}
                    className="font-semibold underline cursor-pointer"
                  >
                    {dict.actions.annuler}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* MODALE APERÇU & IMPRESSION TICKET THERMIQUE (58 mm / 80 mm)       */}
      {/* ================================================================= */}
      <Modale
        open={Boolean(ticketAffiche)}
        onClose={() => {
          setTicketAffiche(null);
          window.setTimeout(() => champRechercheRef.current?.focus(), 60);
        }}
        title={
          ticketAffiche
            ? t('pos.recuTitreModale', undefined, { num: ticketAffiche.receiptNumber })
            : ''
        }
        maxWidthClass="max-w-md"
      >
        {ticketAffiche && (
          <div className="space-y-4">
            {ticketAffiche.isOfflinePending && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                <CloudOff className="w-4 h-4 shrink-0" />
                <span>{p.recuEnAttenteSynchro}</span>
              </div>
            )}

            <div
              className={`mx-auto bg-white text-slate-900 border border-slate-300 rounded-md p-4 font-mono leading-snug ${
                largeurPapier === 58 ? 'max-w-[260px] text-[11px]' : 'max-w-[330px] text-xs'
              }`}
            >
              <div className="text-center space-y-0.5">
                {ticketAffiche.companyLogoDataUrl?.startsWith('data:image/') && (
                  <img
                    src={ticketAffiche.companyLogoDataUrl}
                    alt={ticketAffiche.companyName}
                    className="mx-auto max-h-12 max-w-[80px] object-contain"
                  />
                )}
                <div className="font-bold text-sm">{ticketAffiche.companyName}</div>
                {ticketAffiche.companyAddress && (
                  <div className="text-[10px] text-slate-600">{ticketAffiche.companyAddress}</div>
                )}
                {ticketAffiche.companyPhone && (
                  <div className="text-[10px] text-slate-600">{ticketAffiche.companyPhone}</div>
                )}
                {ticketAffiche.companyEmail && (
                  <div className="text-[10px] text-slate-600">{ticketAffiche.companyEmail}</div>
                )}
                {ticketAffiche.companyNif && (
                  <div className="text-[10px] text-slate-600">
                    {p.ticket.nif}: {ticketAffiche.companyNif}
                  </div>
                )}
              </div>

              <div className="border-t border-slate-800 my-2" />
              <div className="text-center font-bold">{p.ticket.recuVente}</div>
              <div className="border-t border-dashed border-slate-400 my-2" />

              <div className="space-y-0.5 text-[11px]">
                <div className="flex justify-between gap-2">
                  <span>{p.ticket.commande}</span>
                  <span className="tabular-nums">
                    {ticketAffiche.orderNumber ||
                      calculerNumeroCommandeTicket(ticketAffiche.posTxId, ticketAffiche.receiptNumber)}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>{p.ticket.numero}</span>
                  <span className="font-bold tabular-nums">{ticketAffiche.receiptNumber}</span>
                </div>
                <div className="font-semibold text-[10.5px] text-slate-800 pt-0.5">
                  {construireStatutClotureTicket(ticketAffiche, p.ticket)}
                </div>
              </div>

              <div className="border-t border-dashed border-slate-400 my-2" />

              <div className="space-y-0.5 text-[11px]">
                <div className="flex justify-between gap-2">
                  <span>{p.ticket.date}:</span>
                  <span className="tabular-nums">
                    {formaterDateHeureTicketPos(ticketAffiche.occurredAt, ticketAffiche.date)}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>{p.ticket.caissier}:</span>
                  <span className="truncate">{ticketAffiche.cashierName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>{p.ticket.station}:</span>
                  <span className="tabular-nums">
                    {ticketAffiche.registerName || ticketAffiche.stationCode || '01'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>{p.ticket.client}:</span>
                  <span className="truncate">{ticketAffiche.customerName}</span>
                </div>
                {ticketAffiche.priceListName && (
                  <div className="text-[10px] text-slate-600">
                    {t('pos.ticket.priceListLabel', undefined, { name: ticketAffiche.priceListName })}
                  </div>
                )}
              </div>

              <div className="border-t border-dashed border-slate-400 my-2" />
              <div className="text-[11px] font-bold">
                {p.ticket.nbArticles}:{' '}
                {formaterNombreArticlesTicket(
                  ticketAffiche.itemCount ?? calculerNombreArticlesTicket(ticketAffiche.lines)
                )}
              </div>
              <div className="border-t-4 border-double border-slate-800 my-1.5" />

              <div className="space-y-1.5">
                {ticketAffiche.lines.map((l, idx) => (
                  <div key={`${l.productId || 'x'}_${idx}`}>
                    <div className="font-semibold break-words">{l.description}</div>
                    <div className="flex justify-between text-[10px] text-slate-700 tabular-nums">
                      <span>
                        {l.quantity} ×{' '}
                        {formaterMontant(l.unitPriceCents, ticketAffiche.currency as CodeDevise)}
                        {l.discountPercent > 0 ? ` (-${l.discountPercent}%)` : ''}
                      </span>
                      <span>
                        {formaterMontant(l.totalCents, ticketAffiche.currency as CodeDevise)}
                      </span>
                    </div>
                    {(l.batchNumber || (Array.isArray(l.serialNumbers) && l.serialNumbers.length > 0)) && (
                      <div className="text-[9.5px] text-slate-600">
                        {l.batchNumber
                          ? t('pos.ticket.batchLabel', undefined, { batch: l.batchNumber })
                          : ''}
                        {l.batchNumber && Array.isArray(l.serialNumbers) && l.serialNumbers.length > 0
                          ? ' · '
                          : ''}
                        {Array.isArray(l.serialNumbers) && l.serialNumbers.length > 0
                          ? t('pos.ticket.serialsLabel', undefined, {
                              serials: l.serialNumbers.join(', '),
                            })
                          : ''}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="border-t-4 border-double border-slate-800 my-2" />

              <div className="space-y-0.5 tabular-nums">
                <div className="flex justify-between">
                  <span>{p.ticket.sousTotal}</span>
                  <span>
                    {formaterMontant(ticketAffiche.subtotalCents, ticketAffiche.currency as CodeDevise)}
                  </span>
                </div>
                {(() => {
                  const promoCents =
                    ticketAffiche.promoCode && (ticketAffiche.promoDiscountCents || 0) > 0
                      ? Number(ticketAffiche.promoDiscountCents || 0)
                      : 0;
                  const loyaltyCents = Number(ticketAffiche.loyaltyDiscountCents || 0);
                  const remiseHorsPromo = Math.max(
                    0,
                    ticketAffiche.discountTotalCents - promoCents - loyaltyCents
                  );
                  return remiseHorsPromo > 0 ? (
                    <div className="flex justify-between">
                      <span>{p.ticket.remise}</span>
                      <span>
                        -{formaterMontant(remiseHorsPromo, ticketAffiche.currency as CodeDevise)}
                      </span>
                    </div>
                  ) : null;
                })()}
                {ticketAffiche.promoCode && (ticketAffiche.promoDiscountCents || 0) > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>
                      {p.ticketPromoLabel} ({ticketAffiche.promoCode})
                    </span>
                    <span>
                      -
                      {formaterMontant(
                        ticketAffiche.promoDiscountCents || 0,
                        ticketAffiche.currency as CodeDevise
                      )}
                    </span>
                  </div>
                )}
                {(ticketAffiche.loyaltyDiscountCents || 0) > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>
                      {t('pos.ticket.loyaltyRedeemedLabel', undefined, {
                        pts: ticketAffiche.loyaltyPointsRedeemed || 0,
                      })}
                    </span>
                    <span>
                      -
                      {formaterMontant(
                        ticketAffiche.loyaltyDiscountCents || 0,
                        ticketAffiche.currency as CodeDevise
                      )}
                    </span>
                  </div>
                )}
                {ticketAffiche.taxTotalCents > 0 && (
                  <div className="flex justify-between">
                    <span>{p.ticket.taxe}</span>
                    <span>
                      {formaterMontant(ticketAffiche.taxTotalCents, ticketAffiche.currency as CodeDevise)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between font-extrabold text-base tracking-tight pt-1">
                  <span>{p.ticket.netAPayer}</span>
                  <span>
                    {formaterMontant(ticketAffiche.totalCents, ticketAffiche.currency as CodeDevise)}
                  </span>
                </div>
              </div>

              <div className="border-t border-dashed border-slate-400 my-2" />

              <div className="space-y-1 text-[11px] font-mono tabular-nums">
                {(() => {
                  const hasPayments =
                    Array.isArray(ticketAffiche.payments) && ticketAffiche.payments.length > 0;
                  let resteMonnaie = Math.max(0, ticketAffiche.changeDueCents || 0);
                  const totalRecuEspeces = hasPayments
                    ? ticketAffiche.payments!
                        .filter((pm) => pm.method === 'especes')
                        .reduce((acc, pm) => acc + Math.max(0, pm.amountCents || 0), 0)
                    : ticketAffiche.amountTenderedCents || 0;
                  return (
                    <>
                      {hasPayments ? (
                        ticketAffiche.payments!.map((pm, idxPm) => {
                          const devP = String(pm.currency || ticketAffiche.currency).toUpperCase();
                          const estDevDiff =
                            devP !== String(ticketAffiche.currency).toUpperCase() &&
                            pm.originalAmountCents > 0;
                          let recuLigne = 0;
                          let monnaieLigne = 0;
                          if (pm.method === 'especes') {
                            recuLigne = Math.max(0, pm.amountCents || 0);
                            monnaieLigne = Math.min(recuLigne, resteMonnaie);
                            resteMonnaie = Math.max(0, resteMonnaie - monnaieLigne);
                          }
                          return (
                            <div key={idxPm} className="space-y-0.5">
                              <div className="flex justify-between gap-2 font-bold">
                                <span className="truncate">
                                  {pm.channelLabel || pm.method}
                                  {estDevDiff
                                    ? ` (${formaterMontant(pm.originalAmountCents, devP as CodeDevise)})`
                                    : ''}
                                  {pm.reference ? ` · ${p.ticketRefLabel}: ${pm.reference}` : ''}
                                </span>
                                <span className="shrink-0">
                                  {formaterMontant(pm.amountCents, ticketAffiche.currency as CodeDevise)}
                                </span>
                              </div>
                              {pm.method === 'especes' && (
                                <div className="pl-2.5 text-[10px] text-slate-600 space-y-0.5">
                                  <div className="flex justify-between">
                                    <span>Montant reçu</span>
                                    <span>
                                      {formaterMontant(recuLigne, ticketAffiche.currency as CodeDevise)}
                                    </span>
                                  </div>
                                  <div className="flex justify-between">
                                    <span>Monnaie rendue</span>
                                    <span>
                                      {formaterMontant(monnaieLigne, ticketAffiche.currency as CodeDevise)}
                                    </span>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })
                      ) : (
                        <div className="space-y-0.5">
                          <div className="flex justify-between font-bold">
                            <span>{ticketAffiche.paymentChannelLabel}</span>
                            <span>
                              {formaterMontant(ticketAffiche.totalCents, ticketAffiche.currency as CodeDevise)}
                            </span>
                          </div>
                          {ticketAffiche.paymentMethod === 'especes' && (
                            <div className="pl-2.5 text-[10px] text-slate-600 space-y-0.5">
                              <div className="flex justify-between">
                                <span>Montant reçu</span>
                                <span>
                                  {formaterMontant(
                                    ticketAffiche.amountTenderedCents,
                                    ticketAffiche.currency as CodeDevise
                                  )}
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>Monnaie rendue</span>
                                <span>
                                  {formaterMontant(
                                    ticketAffiche.changeDueCents,
                                    ticketAffiche.currency as CodeDevise
                                  )}
                                </span>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                      {(ticketAffiche.paymentMethod === 'especes' ||
                        Boolean(ticketAffiche.payments?.some((pm) => pm.method === 'especes')) ||
                        ticketAffiche.changeDueCents > 0) && (
                        <div className="pt-1 mt-1 border-t border-dashed border-slate-300 space-y-0.5">
                          <div className="flex justify-between font-bold">
                            <span>Total montant reçu</span>
                            <span>
                              {formaterMontant(
                                totalRecuEspeces,
                                ticketAffiche.currency as CodeDevise
                              )}
                            </span>
                          </div>
                          <div className="flex justify-between font-bold">
                            <span>Total monnaie rendue</span>
                            <span>
                              {formaterMontant(
                                ticketAffiche.changeDueCents,
                                ticketAffiche.currency as CodeDevise
                              )}
                            </span>
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}
                {(ticketAffiche.creditBalanceCents || 0) > 0 && (
                  <div className="flex justify-between font-bold text-amber-800 pt-0.5">
                    <span>{p.ticketSoldeCredit}</span>
                    <span>
                      {formaterMontant(
                        ticketAffiche.creditBalanceCents || 0,
                        ticketAffiche.currency as CodeDevise
                      )}
                    </span>
                  </div>
                )}
              </div>

              {ticketAffiche.isOfflinePending && (
                <div className="mt-2 border border-dashed border-slate-700 py-1 px-2 text-center text-[9px] font-bold">
                  {p.ticket.horsLigneNote}
                </div>
              )}

              <div className="border-t border-dashed border-slate-400 my-2" />
              <div className="space-y-1 text-center text-[9.5px] leading-snug text-slate-600">
                {obtenirConditionsRetourTicket(ticketAffiche, p.ticket).map((lignePol, i) => (
                  <p key={i}>{lignePol}</p>
                ))}
              </div>

              {obtenirValeurCodeBarreTicket(ticketAffiche) && (
                <CodeBarreTicketApercu
                  valeur={obtenirValeurCodeBarreTicket(ticketAffiche)}
                  legende={`${p.ticket.codeBarresPrefix} ${obtenirValeurCodeBarreTicket(ticketAffiche)}`}
                />
              )}

              <div className="border-t border-dashed border-slate-400 my-2" />
              {(ticketAffiche.loyaltyPointsEarned || 0) > 0 && (
                <div className="text-center text-[10px] font-bold text-emerald-700 mb-1">
                  {t('pos.ticket.loyaltyEarnedLabel', undefined, {
                    pts: ticketAffiche.loyaltyPointsEarned || 0,
                  })}
                </div>
              )}
              <div className="text-center text-[10px] text-slate-600">{p.ticket.merci}</div>
            </div>

            {/* Envoi rapide du reçu par e-mail */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void envoyerRecuEmail(ticketAffiche);
              }}
              className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2"
            >
              <Mail className="w-4 h-4 text-slate-400 shrink-0 ml-1" />
              <input
                type="email"
                value={emailRecuSaisi}
                onChange={(e) => setEmailRecuSaisi(e.target.value)}
                placeholder={p.envoyerEmailPlaceholder}
                aria-label={p.envoyerEmailTitre}
                className="flex-1 min-w-0 h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <BoutonSecondaire
                type="submit"
                disabled={envoiEmailEnCours || !emailRecuSaisi.trim()}
                className="h-8 text-xs whitespace-nowrap"
              >
                {p.envoyerEmailConfirmer}
              </BoutonSecondaire>
            </form>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <BoutonSecondaire
                onClick={() => {
                  setTicketAffiche(null);
                  window.setTimeout(() => champRechercheRef.current?.focus(), 60);
                }}
              >
                {p.nouvelleVente}
              </BoutonSecondaire>
              <BoutonSecondaire
                onClick={() =>
                  genererPdfTicketThermique(ticketAffiche, largeurPapier, p.ticket)
                }
              >
                <Download className="w-4 h-4" />
                {p.telechargerPdfTicket}
              </BoutonSecondaire>
              <BoutonPrincipal onClick={() => lancerImpressionTicket(ticketAffiche)}>
                <Printer className="w-4 h-4" />
                {t('pos.imprimerTicket', undefined, { largeur: largeurPapier })}
              </BoutonPrincipal>
            </div>
          </div>
        )}
      </Modale>

      {/* Modale scanner code-barres & QR par caméra (avec mode continu POS) */}
      <ModaleScannerCodeBarres
        open={scannerCameraOuvert}
        onClose={() => {
          setScannerCameraOuvert(false);
          window.setTimeout(() => champRechercheRef.current?.focus(), 60);
        }}
        onDetecte={(code) => {
          void traiterScanCodeBarres(code);
        }}
        autoriserModeContinu={true}
        modeContinuDefaut={false}
        jouerBip={false}
        dernierRetour={feedbackScan}
      />

      {/* Modale de création rapide lorsqu'un code-barres scanné est introuvable */}
      {codeCreationRapide !== null && (
        <ModaleProduit
          codeBarresInitial={codeCreationRapide}
          onProduitCree={(nouveauProduit) => {
            ajouterProduitAuPanier(nouveauProduit, true);
            setCodeCreationRapide(null);
            window.setTimeout(() => champRechercheRef.current?.focus(), 60);
          }}
          onClose={() => {
            setCodeCreationRapide(null);
            window.setTimeout(() => champRechercheRef.current?.focus(), 60);
          }}
        />
      )}

      {/* Modale de choix de variante produit */}
      <Modale
        open={Boolean(produitVarianteModal)}
        onClose={() => setProduitVarianteModal(null)}
        title={produitVarianteModal ? `${p.choisirVarianteTitre} — ${produitVarianteModal.name}` : ''}
        maxWidthClass="max-w-md"
      >
        {produitVarianteModal && (
          <div className="space-y-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">{p.choisirVarianteDesc}</p>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
              {(produitVarianteModal.variants || [])
                .filter((v) => v.isActive !== false)
                .map((v) => {
                  const prixVar =
                    v.salePriceCents !== undefined && v.salePriceCents !== null
                      ? v.salePriceCents
                      : produitVarianteModal.salePriceCents;
                  const estStocke =
                    produitVarianteModal.trackInventory && produitVarianteModal.type !== 'service';
                  const dispoVar = estStocke
                    ? obtenirStockVarianteDisponible(produitVarianteModal.id, v)
                    : null;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        const cible = produitVarianteModal;
                        setProduitVarianteModal(null);
                        ajouterProduitAuPanier(cible, false, v);
                      }}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left bg-white dark:bg-slate-900 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/30 cursor-pointer transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {v.label}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                          {v.sku}
                          {v.barcode ? ` · ${v.barcode}` : ''}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-sm font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                          {formaterMontant(prixVar, devise)}
                        </div>
                        {dispoVar !== null && (
                          <div
                            className={`text-[11px] font-mono tabular-nums ${
                              dispoVar <= 0
                                ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {dispoVar <= 0
                              ? t('pos.stockEpuise', undefined, { qty: dispoVar })
                              : t('pos.enStock', undefined, { qty: dispoVar })}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
            </div>
          </div>
        )}
      </Modale>

      {/* Modale ouverture de session de caisse POS */}
      <Modale
        open={modaleOuvrirSessionOuverte}
        onClose={() => setModaleOuvrirSessionOuverte(false)}
        title={p.ouvrirModaleTitre}
        maxWidthClass="max-w-md"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (sessionActionEnCours) return;
            const montantVal = Number(fondInitialSaisi.replace(',', '.').trim());
            if (!Number.isFinite(montantVal) || montantVal < 0) return;
            const openingFloatsByCurrency: Record<string, number> = {
              [devise]: Math.round(montantVal * 100),
            };
            for (const [curKey, valRaw] of Object.entries(fondsParDeviseSaisi)) {
              const v = Number((valRaw || '').replace(',', '.').trim());
              if (Number.isFinite(v) && v >= 0) {
                openingFloatsByCurrency[curKey] = Math.round(v * 100);
              }
            }
            setSessionActionEnCours(true);
            try {
              const rep = await clientApi.ouvrirSessionCaissePOS({
                openingFloatCents: Math.round(montantVal * 100),
                ...(Object.keys(openingFloatsByCurrency).length > 1
                  ? { openingFloatsByCurrency }
                  : {}),
                bankAccountId: compteBancaireId || undefined,
                warehouseId: entrepotSessionId || undefined,
                registerId: posteSessionId || undefined,
                blindClose: blindCloseSaisi,
              });
              if (!rep.ok) {
                afficherNotification({
                  title: rep.error || "Impossible d'ouvrir la session de caisse.",
                  variant: 'erreur',
                });
                return;
              }
              if (rep.session) setSessionCourante(rep.session);
              setModaleOuvrirSessionOuverte(false);
              afficherNotification({ title: p.sessionOuverteSucces, variant: 'succes' });
              void chargerSessionCourante();
              void initialiserDepuisApi();
            } finally {
              setSessionActionEnCours(false);
            }
          }}
          className="space-y-3.5 text-xs"
        >
          {postesCaisse.some((r) => r.isActive !== false) && (
            <div>
              <label htmlFor="pos-open-register" className="block font-semibold mb-1">
                {p.posteSelectLabel}
              </label>
              <select
                id="pos-open-register"
                value={posteSessionId}
                onChange={(e) => {
                  const idSel = e.target.value;
                  setPosteSessionId(idSel);
                  const reg = postesCaisse.find((r) => r.id === idSel);
                  if (reg) {
                    if (reg.warehouseId) setEntrepotSessionId(reg.warehouseId);
                    if (reg.bankAccountId) setCompteBancaireId(reg.bankAccountId);
                    setBlindCloseSaisi(Boolean(reg.blindCloseDefault));
                  }
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">{p.posteAucun}</option>
                {postesCaisse
                  .filter((r) => r.isActive !== false)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} — {r.name}
                    </option>
                  ))}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="pos-open-float" className="block font-semibold mb-1">
              {t('pos.fondInitialLabel', undefined, { devise })}
            </label>
            <input
              id="pos-open-float"
              type="number"
              min="0"
              step="0.01"
              required
              value={fondInitialSaisi}
              onChange={(e) => setFondInitialSaisi(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          {devisesDisponibles.filter((c) => c !== devise).length > 0 && (
            <div className="space-y-1.5">
              <div className="font-semibold text-slate-600 dark:text-slate-300">
                {p.fondsParDeviseLabel}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {devisesDisponibles
                  .filter((c) => c !== devise)
                  .map((c) => (
                    <div key={c} className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-slate-500 w-9">{c}</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={fondsParDeviseSaisi[c] || ''}
                        onChange={(e) =>
                          setFondsParDeviseSaisi((prev) => ({ ...prev, [c]: e.target.value }))
                        }
                        placeholder="0.00"
                        className="flex-1 min-w-0 px-2 py-1.5 font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                  ))}
              </div>
            </div>
          )}

          {(entreprise.warehouses || []).length > 0 && (
            <div>
              <label htmlFor="pos-open-wh" className="block font-semibold mb-1">
                {p.entrepotLabel}
              </label>
              <select
                id="pos-open-wh"
                value={entrepotSessionId}
                onChange={(e) => setEntrepotSessionId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">—</option>
                {entreprise.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={blindCloseSaisi}
              onChange={(e) => setBlindCloseSaisi(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-700"
            />
            <span className="text-slate-700 dark:text-slate-200">{p.blindCloseLabel}</span>
          </label>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <BoutonSecondaire
              onClick={() => setModaleOuvrirSessionOuverte(false)}
              disabled={sessionActionEnCours}
            >
              {dict.actions.annuler}
            </BoutonSecondaire>
            <BoutonPrincipal type="submit" disabled={sessionActionEnCours}>
              {p.confirmerOuverture}
            </BoutonPrincipal>
          </div>
        </form>
      </Modale>

      {/* Modale clôture de session de caisse POS & écart de caisse (mode aveugle respecté) */}
      <Modale
        open={modaleCloturerSessionOuverte}
        onClose={() => setModaleCloturerSessionOuverte(false)}
        title={p.cloturerModaleTitre}
        maxWidthClass="max-w-md"
      >
        {sessionCourante && (() => {
          const zInfo = calculerEcartClotureZ({
            countedCashCents: null,
            expectedCashCents: sessionCourante.expectedCashCents,
            blindClose: sessionCourante.blindClose,
            status: sessionCourante.status === 'ouverte' ? 'ouverte' : 'fermee',
          });
          const blindMasked = Boolean(sessionCourante.expectedCashHidden || zInfo.expectedCashHidden);
          const expectedCents = sessionCourante.expectedCashCents ?? 0;
          const netStr = especesCompteesSaisi.replace(',', '.').trim();
          const compteesVal = netStr === '' ? NaN : Number(netStr);
          const compteesValide = Number.isFinite(compteesVal) && compteesVal >= 0;
          const compteesCents = compteesValide ? Math.round(compteesVal * 100) : 0;
          const ecartCents = compteesCents - expectedCents;
          const devisesSecondairesSess = Object.keys(sessionCourante.balancesByCurrency || {}).filter(
            (c) => c !== devise
          );

          return (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (sessionActionEnCours || !compteesValide) return;
                const countedCashByCurrency: Record<string, number> = {
                  [devise]: compteesCents,
                };
                for (const curKey of devisesSecondairesSess) {
                  const v = Number((comptesParDeviseSaisi[curKey] || '').replace(',', '.').trim());
                  if (Number.isFinite(v) && v >= 0) {
                    countedCashByCurrency[curKey] = Math.round(v * 100);
                  }
                }
                setSessionActionEnCours(true);
                try {
                  const rep = await clientApi.cloturerSessionCaissePOS(sessionCourante.id, {
                    countedCashCents: compteesCents,
                    ...(Object.keys(countedCashByCurrency).length > 1
                      ? { countedCashByCurrency }
                      : {}),
                    notes: notesCloture.trim() || undefined,
                  });
                  if (!rep.ok) {
                    afficherNotification({
                      title: rep.error || 'Impossible de clôturer la session.',
                      variant: 'erreur',
                    });
                    return;
                  }
                  const snapshotZ = rep.session || sessionCourante;
                  if (rep.session) {
                    setSessionsEntreprise((prev) => [
                      rep.session!,
                      ...prev.filter((s) => s.id !== rep.session!.id),
                    ]);
                  }
                  setSessionCourante(null);
                  setModaleCloturerSessionOuverte(false);
                  afficherNotification({ title: p.sessionClotureeSucces, variant: 'succes' });
                  lancerImpressionRapportZ(snapshotZ);
                  void chargerSessionCourante();
                  void initialiserDepuisApi();
                } finally {
                  setSessionActionEnCours(false);
                }
              }}
              className="space-y-3 text-xs"
            >
              {blindMasked ? (
                <div className="rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-amber-800 dark:text-amber-200 font-medium">
                  {p.blindCloseMaskNotice}
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-1.5 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-slate-500">{p.fondOuverture}</span>
                    <span className="font-mono font-semibold">
                      {formaterMontant(sessionCourante.openingFloatCents, devise)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">{p.ventesEspeces}</span>
                    <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                      +{formaterMontant(sessionCourante.cashSalesCents, devise)}
                    </span>
                  </div>
                  {sessionCourante.refundsCashCents > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">{p.remboursementsEspeces}</span>
                      <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                        -{formaterMontant(sessionCourante.refundsCashCents, devise)}
                      </span>
                    </div>
                  )}
                  {((sessionCourante.cashInCents || 0) > 0 || (sessionCourante.cashTransfersInCents || 0) > 0) && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">{p.ticketEntreesCaisse}</span>
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        +
                        {formaterMontant(
                          (sessionCourante.cashInCents || 0) + (sessionCourante.cashTransfersInCents || 0),
                          devise
                        )}
                      </span>
                    </div>
                  )}
                  {((sessionCourante.cashOutCents || 0) > 0 || (sessionCourante.cashTransfersOutCents || 0) > 0) && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">{p.ticketSortiesCaisse}</span>
                      <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                        -
                        {formaterMontant(
                          (sessionCourante.cashOutCents || 0) + (sessionCourante.cashTransfersOutCents || 0),
                          devise
                        )}
                      </span>
                    </div>
                  )}
                  <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 flex justify-between text-sm font-bold">
                    <span>{p.especesAttendues}</span>
                    <span className="font-mono">
                      {formaterMontant(sessionCourante.expectedCashCents ?? 0, devise)}
                    </span>
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="pos-close-counted" className="block text-xs font-semibold mb-1">
                  {t('pos.especesCompteesLabel', undefined, { devise })}
                </label>
                <input
                  id="pos-close-counted"
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={especesCompteesSaisi}
                  onChange={(e) => setEspecesCompteesSaisi(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              {devisesSecondairesSess.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-600 dark:text-slate-300">
                    {p.comptesParDeviseLabel}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {devisesSecondairesSess.map((c) => (
                      <div key={c} className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-slate-500 w-9">{c}</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={comptesParDeviseSaisi[c] || ''}
                          onChange={(e) =>
                            setComptesParDeviseSaisi((prev) => ({ ...prev, [c]: e.target.value }))
                          }
                          placeholder="0.00"
                          className="flex-1 min-w-0 px-2 py-1.5 font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!blindMasked && compteesValide && (
                <div
                  className={`flex items-center justify-between px-3 py-2 rounded-lg border font-semibold ${
                    ecartCents === 0
                      ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                      : 'border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  <span>
                    {p.ecartCaisse} (
                    {ecartCents === 0
                      ? p.ecartNul
                      : ecartCents > 0
                        ? p.ecartExcedent
                        : p.ecartManquant}
                    )
                  </span>
                  <span className="font-mono tabular-nums">
                    {ecartCents > 0 ? '+' : ''}
                    {formaterMontant(ecartCents, devise)}
                  </span>
                </div>
              )}

              <input
                type="text"
                value={notesCloture}
                onChange={(e) => setNotesCloture(e.target.value)}
                placeholder={p.notesCloturePlaceholder}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <BoutonSecondaire
                  onClick={() => setModaleCloturerSessionOuverte(false)}
                  disabled={sessionActionEnCours}
                >
                  {dict.actions.annuler}
                </BoutonSecondaire>
                <BoutonPrincipal type="submit" disabled={sessionActionEnCours || !compteesValide}>
                  {p.confirmerCloture}
                </BoutonPrincipal>
              </div>
            </form>
          );
        })()}
      </Modale>

      {/* Modale retour / remboursement direct sur ticket POS */}
      <Modale
        open={Boolean(ticketRetourCible)}
        onClose={() => setTicketRetourCible(null)}
        title={
          ticketRetourCible
            ? t('pos.retourModaleTitre', undefined, { num: ticketRetourCible.receiptNumber })
            : ''
        }
        maxWidthClass="max-w-lg"
      >
        {ticketRetourCible && (() => {
          const totalRembCents = ticketRetourCible.lines.reduce(
            (acc, l) => acc + Math.round(l.returnQty * l.unitTotalCents),
            0
          );
          const lignesSelectionnees = ticketRetourCible.lines.filter((l) => l.returnQty > 0);
          return (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (retourEnCours || lignesSelectionnees.length === 0) return;
                setRetourEnCours(true);
                try {
                  const rep = await clientApi.retournerTicketPOS(ticketRetourCible.docId, {
                    lines: lignesSelectionnees.map((l) => ({
                      lineId: l.lineId,
                      quantity: l.returnQty,
                    })),
                    paymentMethod: retourMethode,
                    bankAccountId: compteBancaireId || undefined,
                    reason: retourMotif.trim() || p.retourMotifDefaut,
                    date: dateAujourdhui,
                  });
                  if (!rep.ok) {
                    afficherNotification({
                      title: rep.error || "Impossible d'enregistrer le retour POS.",
                      variant: 'erreur',
                    });
                    return;
                  }
                  if (rep.session !== undefined) {
                    setSessionCourante(rep.session);
                  } else {
                    void chargerSessionCourante();
                  }
                  setTicketRetourCible(null);
                  afficherNotification({
                    title: t('pos.retourSuccesTitre', undefined, {
                      num: rep.creditNote?.number || ticketRetourCible.receiptNumber,
                    }),
                    description: p.retourSuccesDesc,
                    variant: 'succes',
                  });
                  void initialiserDepuisApi();
                } finally {
                  setRetourEnCours(false);
                }
              }}
              className="space-y-3.5 text-xs"
            >
              {ticketRetourCible.lines.length === 0 ? (
                <p className="py-4 text-center text-slate-500 dark:text-slate-400">
                  {p.retourAucuneLigne}
                </p>
              ) : (
                <>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 max-h-60 overflow-y-auto">
                    {ticketRetourCible.lines.map((lr) => (
                      <div
                        key={lr.lineId}
                        className="px-3 py-2 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {lr.description}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                            {formaterMontant(lr.unitTotalCents, ticketRetourCible.currency as CodeDevise)}{' '}
                            · {t('pos.retourQteMax', undefined, { max: lr.maxQty })}
                          </div>
                        </div>
                        <input
                          type="number"
                          min="0"
                          max={lr.maxQty}
                          step="any"
                          value={lr.returnQty}
                          onChange={(e) => {
                            const val = Math.max(0, Math.min(lr.maxQty, Number(e.target.value) || 0));
                            setTicketRetourCible((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    lines: prev.lines.map((x) =>
                                      x.lineId === lr.lineId ? { ...x, returnQty: val } : x
                                    ),
                                  }
                                : null
                            );
                          }}
                          className="w-20 px-2 py-1 text-right font-mono tabular-nums rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="pos-ret-method" className="block font-semibold mb-1">
                        {p.retourModeLabel}
                      </label>
                      <select
                        id="pos-ret-method"
                        value={retourMethode}
                        onChange={(e) => setRetourMethode(e.target.value as MethodePaiementPos)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="especes">{p.methodeEspeces}</option>
                        <option value="carte">{p.methodeCarte}</option>
                        <option value="mobile_money">Mobile Money</option>
                        <option value="virement">{p.methodeVirement}</option>
                        <option value="cheque">{p.methodeCheque}</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="pos-ret-reason" className="block font-semibold mb-1">
                        {p.retourMotifLabel}
                      </label>
                      <input
                        id="pos-ret-reason"
                        type="text"
                        value={retourMotif}
                        onChange={(e) => setRetourMotif(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-bold">
                    <span>{p.retourTotalLabel}</span>
                    <span className="font-mono tabular-nums">
                      {formaterMontant(totalRembCents, ticketRetourCible.currency as CodeDevise)}
                    </span>
                  </div>
                </>
              )}
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <BoutonSecondaire
                  onClick={() => setTicketRetourCible(null)}
                  disabled={retourEnCours}
                >
                  {dict.actions.annuler}
                </BoutonSecondaire>
                {ticketRetourCible.lines.length > 0 && (
                  <BoutonPrincipal
                    type="submit"
                    disabled={retourEnCours || lignesSelectionnees.length === 0}
                  >
                    {t('pos.retourConfirmer', undefined, {
                      montant: formaterMontant(totalRembCents, ticketRetourCible.currency as CodeDevise),
                    })}
                  </BoutonPrincipal>
                )}
              </div>
            </form>
          );
        })()}
      </Modale>

      {/* Modale paniers mis en attente (Hold / Recall) */}
      <Modale
        open={modalePaniersAttenteOuverte}
        onClose={() => setModalePaniersAttenteOuverte(false)}
        title={p.paniersAttenteTitre}
        maxWidthClass="max-w-lg"
      >
        {paniersAttente.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {p.paniersAttenteVide}
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 max-h-80 overflow-y-auto">
            {paniersAttente.map((held) => {
              const totalEstime = held.lines.reduce(
                (acc, l) => acc + Math.round(l.quantity * l.unitPriceCents),
                0
              );
              return (
                <div
                  key={held.id}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {held.label}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {held.createdAt.replace('T', ' ').slice(0, 16)} ·{' '}
                      {t('pos.panierAttenteArticles', undefined, { n: held.lines.length })} ·{' '}
                      {formaterMontant(totalEstime, (held.txCurrency || devise) as CodeDevise)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => reprendrePanierEnAttente(held)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold whitespace-nowrap cursor-pointer"
                    >
                      <PlayCircle className="w-3.5 h-3.5" />
                      {p.reprendrePanierBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPaniersAttente(supprimerPanierPosEnAttente(companyId, held.id))
                      }
                      aria-label={p.supprimerPanierAttenteBtn}
                      className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Modale>

      {/* Modale mouvements de caisse en session (Entrée / Sortie / Transfert) */}
      <Modale
        open={modaleMouvementsOuverte}
        onClose={() => setModaleMouvementsOuverte(false)}
        title={p.operationsCaisseTitre}
        maxWidthClass="max-w-lg"
      >
        {sessionCourante && (
          <div className="space-y-4 text-xs">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (mvtEnCours) return;
                const val = Number(mvtMontantSaisi.replace(',', '.').trim());
                const amountCents = Math.round(val * 100);
                if (!Number.isFinite(amountCents) || amountCents <= 0 || !mvtMotif.trim()) return;
                if (mvtType === 'transfert' && !mvtCibleSessionId) return;
                setMvtEnCours(true);
                try {
                  const rep = await clientApi.creerMouvementCaissePOS({
                    sessionId: sessionCourante.id,
                    type: mvtType,
                    amountCents,
                    reason: mvtMotif.trim(),
                    targetSessionId: mvtType === 'transfert' ? mvtCibleSessionId : undefined,
                  });
                  if (!rep.ok) {
                    afficherNotification({
                      title: rep.error || "Impossible d'enregistrer le mouvement.",
                      variant: 'erreur',
                    });
                    return;
                  }
                  if (rep.session) setSessionCourante(rep.session);
                  if (rep.movement) {
                    setMouvementsSession((prev) => [rep.movement!, ...prev]);
                  }
                  setMvtMontantSaisi('');
                  setMvtMotif('');
                  afficherNotification({ title: p.mvtSucces, variant: 'succes' });
                  void initialiserDepuisApi();
                } finally {
                  setMvtEnCours(false);
                }
              }}
              className="space-y-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3"
            >
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['entree', p.mvtEntree],
                    ['sortie', p.mvtSortie],
                    ['transfert', p.mvtTransfert],
                  ] as const
                ).map(([tKey, tLabel]) => (
                  <button
                    key={tKey}
                    type="button"
                    onClick={() => setMvtType(tKey)}
                    className={`py-1.5 px-2 rounded-md border font-semibold cursor-pointer truncate ${
                      mvtType === tKey
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                        : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {tLabel}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold mb-1">
                    {t('pos.mvtMontantLabel', undefined, { devise })}
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={mvtMontantSaisi}
                    onChange={(e) => setMvtMontantSaisi(e.target.value)}
                    placeholder="0.00"
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{p.mvtMotifLabel}</label>
                  <input
                    type="text"
                    required
                    value={mvtMotif}
                    onChange={(e) => setMvtMotif(e.target.value)}
                    placeholder={p.mvtMotifPlaceholder}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              {mvtType === 'transfert' && (
                <div>
                  <label className="block font-semibold mb-1">{p.mvtCibleLabel}</label>
                  {autresSessionsOuvertes.length === 0 ? (
                    <p className="text-amber-700 dark:text-amber-300 text-[11px]">
                      {p.mvtAucunCible}
                    </p>
                  ) : (
                    <select
                      value={mvtCibleSessionId}
                      onChange={(e) => setMvtCibleSessionId(e.target.value)}
                      required
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">—</option>
                      {autresSessionsOuvertes.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.cashierName}
                          {s.registerName ? ` (${s.registerName})` : ''} ·{' '}
                          {s.expectedCashHidden || (s.blindClose && s.status === 'ouverte')
                            ? '•••'
                            : formaterMontant(s.expectedCashCents ?? 0, devise)}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              <div className="flex justify-end">
                <BoutonPrincipal
                  type="submit"
                  disabled={
                    mvtEnCours ||
                    (mvtType === 'transfert' && (!mvtCibleSessionId || autresSessionsOuvertes.length === 0))
                  }
                >
                  {p.mvtEnregistrerBtn}
                </BoutonPrincipal>
              </div>
            </form>

            <div>
              <div className="font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                {p.mvtHistoriqueTitre}
              </div>
              {mouvementsSession.length === 0 ? (
                <p className="text-slate-500 dark:text-slate-400 text-center py-3">
                  {p.mvtHistoriqueVide}
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 max-h-48 overflow-y-auto">
                  {mouvementsSession.map((m) => (
                    <div key={m.id} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {m.type === 'entree'
                            ? p.mvtEntree
                            : m.type === 'sortie'
                              ? p.mvtSortie
                              : p.mvtTransfert}{' '}
                          · {m.reason}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {m.createdAt.replace('T', ' ').slice(0, 16)} · {m.cashierName}
                        </div>
                      </div>
                      <span
                        className={`font-mono tabular-nums font-bold shrink-0 ${
                          m.type === 'entree'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {m.type === 'entree' ? '+' : '-'}
                        {formaterMontant(m.amountCents, (m.currency || devise) as CodeDevise)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modale>

      {/* Modale gestion des codes promotionnels POS */}
      <Modale
        open={modalePromosOuverte}
        onClose={() => {
          setModalePromosOuverte(false);
          setPromoEditingId(null);
          setPromoDeleteConfirmId(null);
        }}
        title={p.promosTitre}
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4 text-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (promoActionEnCours) return;
              const codeP = promoFormCode.trim().toUpperCase();
              const nomP = promoFormName.trim() || codeP;
              const valNb = Number(promoFormValue.replace(',', '.').trim());
              if (!codeP || !Number.isFinite(valNb) || valNb <= 0) return;
              const valEnreg =
                promoFormType === 'PERCENTAGE'
                  ? Math.min(100, valNb)
                  : Math.round(valNb * 100);
              const minNb = Number(promoFormMin.replace(',', '.').trim() || '0');
              const minSubtotalCents =
                Number.isFinite(minNb) && minNb > 0 ? Math.round(minNb * 100) : 0;
              setPromoActionEnCours(true);
              try {
                const existante = promoEditingId
                  ? promotionsPos.find((x) => x.id === promoEditingId)
                  : undefined;
                const rep = await clientApi.enregistrerPromotionPOS({
                  ...(promoEditingId ? { id: promoEditingId } : {}),
                  code: codeP,
                  name: nomP,
                  type: promoFormType,
                  value: valEnreg,
                  currency: existante?.currency || devise,
                  minSubtotalCents,
                  validFrom: promoFormValidFrom || null,
                  validTo: promoFormValidTo || null,
                  isActive: existante ? existante.isActive : true,
                });
                if (!rep.ok) {
                  afficherNotification({
                    title: rep.error || "Impossible d'enregistrer la promotion.",
                    variant: 'erreur',
                  });
                  return;
                }
                if (rep.promotion) {
                  setPromotionsPos((prev) => [
                    rep.promotion!,
                    ...prev.filter((x) => x.id !== rep.promotion!.id && x.code !== rep.promotion!.code),
                  ]);
                  if (promoEditingId) {
                    afficherNotification({ title: p.promoModifiee, variant: 'succes' });
                  }
                }
                setPromoEditingId(null);
                setPromoFormCode('');
                setPromoFormName('');
                setPromoFormValue('');
                setPromoFormMin('');
                setPromoFormValidFrom('');
                setPromoFormValidTo('');
                void initialiserDepuisApi();
              } finally {
                setPromoActionEnCours(false);
              }
            }}
            className="space-y-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                required
                value={promoFormCode}
                onChange={(e) => setPromoFormCode(e.target.value.toUpperCase())}
                placeholder={p.promoCodeInput}
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono uppercase"
              />
              <input
                type="text"
                required
                value={promoFormName}
                onChange={(e) => setPromoFormName(e.target.value)}
                placeholder={p.promoNomInput}
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select
                value={promoFormType}
                onChange={(e) =>
                  setPromoFormType(e.target.value as 'PERCENTAGE' | 'FIXED_AMOUNT')
                }
                className="h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="PERCENTAGE">{p.promoTypePercent}</option>
                <option value="FIXED_AMOUNT">{p.promoTypeFixed}</option>
              </select>
              <input
                type="number"
                required
                min="0.01"
                max={promoFormType === 'PERCENTAGE' ? '100' : undefined}
                step="0.01"
                value={promoFormValue}
                onChange={(e) => setPromoFormValue(e.target.value)}
                placeholder={p.promoValeurLabel}
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
              />
              <input
                type="number"
                min="0"
                step="0.01"
                value={promoFormMin}
                onChange={(e) => setPromoFormMin(e.target.value)}
                placeholder={p.promoMinLabel}
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={promoFormValidFrom}
                onChange={(e) => setPromoFormValidFrom(e.target.value)}
                className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
              <input
                type="date"
                value={promoFormValidTo}
                onChange={(e) => setPromoFormValidTo(e.target.value)}
                className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div className="flex justify-end gap-2">
              {promoEditingId && (
                <BoutonSecondaire
                  onClick={() => {
                    setPromoEditingId(null);
                    setPromoFormCode('');
                    setPromoFormName('');
                    setPromoFormValue('');
                    setPromoFormMin('');
                    setPromoFormValidFrom('');
                    setPromoFormValidTo('');
                  }}
                >
                  {p.promoAnnulerEditBtn}
                </BoutonSecondaire>
              )}
              <BoutonPrincipal type="submit" disabled={promoActionEnCours}>
                {promoEditingId ? p.promoMettreAJourBtn : p.promoCreerBtn}
              </BoutonPrincipal>
            </div>
          </form>

          {promotionsPos.length === 0 ? (
            <p className="text-center text-slate-500 dark:text-slate-400 py-4">{p.promoVide}</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 max-h-56 overflow-y-auto">
              {promotionsPos.map((pr) => (
                <div key={pr.id} className="px-3 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {pr.code}{' '}
                      <span className="font-sans font-normal text-slate-600 dark:text-slate-300">
                        · {pr.name}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                      {pr.type === 'PERCENTAGE'
                        ? `-${pr.value}%`
                        : `-${formaterMontant(pr.value, (pr.currency || devise) as CodeDevise)}`}
                      {pr.minSubtotalCents > 0
                        ? ` · Min ${formaterMontant(pr.minSubtotalCents, (pr.currency || devise) as CodeDevise)}`
                        : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={promoActionEnCours}
                      onClick={() => {
                        setPromoEditingId(pr.id);
                        setPromoFormCode(pr.code);
                        setPromoFormName(pr.name);
                        setPromoFormType(pr.type);
                        setPromoFormValue(
                          pr.type === 'PERCENTAGE' ? String(pr.value) : (pr.value / 100).toFixed(2)
                        );
                        setPromoFormMin(
                          pr.minSubtotalCents > 0 ? (pr.minSubtotalCents / 100).toFixed(2) : ''
                        );
                        setPromoFormValidFrom(pr.validFrom || '');
                        setPromoFormValidTo(pr.validTo || '');
                      }}
                      title={p.promoModifierBtn}
                      aria-label={p.promoModifierBtn}
                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    {promoDeleteConfirmId === pr.id ? (
                      <button
                        type="button"
                        disabled={promoActionEnCours}
                        onClick={async () => {
                          setPromoActionEnCours(true);
                          try {
                            const rep = await clientApi.supprimerPromotionPOS(pr.id);
                            if (!rep.ok) {
                              afficherNotification({
                                title: rep.error || 'Impossible de supprimer cette promotion.',
                                variant: 'erreur',
                              });
                              return;
                            }
                            setPromotionsPos((prev) => prev.filter((x) => x.id !== pr.id));
                            if (promoAppliquee?.id === pr.id) setPromoAppliquee(null);
                            if (promoEditingId === pr.id) setPromoEditingId(null);
                            setPromoDeleteConfirmId(null);
                            afficherNotification({ title: p.promoSupprimee, variant: 'succes' });
                            void initialiserDepuisApi();
                          } finally {
                            setPromoActionEnCours(false);
                          }
                        }}
                        className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        {dict.actions.confirmer}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={promoActionEnCours}
                        onClick={() => setPromoDeleteConfirmId(pr.id)}
                        title={p.promoSupprimerBtn}
                        aria-label={p.promoSupprimerBtn}
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={promoActionEnCours}
                      onClick={async () => {
                        setPromoActionEnCours(true);
                        try {
                          const rep = await clientApi.enregistrerPromotionPOS({
                            id: pr.id,
                            code: pr.code,
                            name: pr.name,
                            type: pr.type,
                            value: pr.value,
                            currency: pr.currency,
                            minSubtotalCents: pr.minSubtotalCents,
                            validFrom: pr.validFrom || null,
                            validTo: pr.validTo || null,
                            isActive: !pr.isActive,
                          });
                          if (rep.ok && rep.promotion) {
                            setPromotionsPos((prev) =>
                              prev.map((x) => (x.id === pr.id ? rep.promotion! : x))
                            );
                            void initialiserDepuisApi();
                          }
                        } finally {
                          setPromoActionEnCours(false);
                        }
                      }}
                      className={`px-2 py-1 rounded border text-[11px] font-semibold cursor-pointer ${
                        pr.isActive
                          ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-500'
                      }`}
                    >
                      {pr.isActive ? p.promoActif : p.promoInactif}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modale>

      {/* Modale d'annulation / extourne directe d'un ticket POS */}
      <Modale
        open={Boolean(ticketAnnulationCible)}
        onClose={() => setTicketAnnulationCible(null)}
        title={
          ticketAnnulationCible
            ? t('pos.annulerTicketConfirmer', undefined, {
                num: ticketAnnulationCible.receiptNumber,
              })
            : ''
        }
        maxWidthClass="max-w-md"
      >
        {ticketAnnulationCible && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (annulationEnCours) return;
              setAnnulationEnCours(true);
              try {
                const rep = await clientApi.annulerTicketPOS(ticketAnnulationCible.docId, {
                  reason: annulationMotif.trim() || undefined,
                });
                if (!rep.ok) {
                  afficherNotification({
                    title: rep.error || "Impossible d'annuler ce ticket.",
                    variant: 'erreur',
                  });
                  return;
                }
                if (rep.session !== undefined) {
                  setSessionCourante(rep.session);
                } else {
                  void chargerSessionCourante();
                }
                afficherNotification({
                  title: t('pos.annulerTicketSucces', undefined, {
                    num: ticketAnnulationCible.receiptNumber,
                  }),
                  variant: 'succes',
                });
                setTicketAnnulationCible(null);
                setAnnulationMotif('');
                void initialiserDepuisApi();
              } finally {
                setAnnulationEnCours(false);
              }
            }}
            className="space-y-3 text-xs"
          >
            <input
              type="text"
              value={annulationMotif}
              onChange={(e) => setAnnulationMotif(e.target.value)}
              placeholder={p.annulerTicketMotifPlaceholder}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <BoutonSecondaire
                onClick={() => setTicketAnnulationCible(null)}
                disabled={annulationEnCours}
              >
                {dict.actions.annuler}
              </BoutonSecondaire>
              <BoutonPrincipal type="submit" disabled={annulationEnCours}>
                {p.annulerTicketBtn}
              </BoutonPrincipal>
            </div>
          </form>
        )}
      </Modale>

      {/* Modale gestion des grilles tarifaires POS */}
      <Modale
        open={modaleGrillesOuverte}
        onClose={() => {
          setModaleGrillesOuverte(false);
          setGrilleEditingId(null);
          setGrilleDeleteConfirmId(null);
        }}
        title={p.grillesTitre}
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4 text-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (grilleActionEnCours) return;
              const nomG = grilleFormName.trim();
              if (!nomG) return;
              const remNb = Number((grilleFormDiscount || '0').replace(',', '.').trim());
              const discountPercent =
                Number.isFinite(remNb) && remNb >= 0 ? Math.min(100, remNb) : 0;
              const itemPrices: Record<string, number> = {};
              for (const row of grilleFormItemPrices) {
                const pid = row.productId.trim();
                const val = Number((row.priceInput || '').replace(',', '.').trim());
                if (pid && Number.isFinite(val) && val >= 0) {
                  itemPrices[pid] = Math.round(val * 100);
                }
              }
              setGrilleActionEnCours(true);
              try {
                const existante = grilleEditingId
                  ? grillesTarifaires.find((x) => x.id === grilleEditingId)
                  : undefined;
                const rep = await clientApi.enregistrerGrilleTarifairePOS({
                  ...(grilleEditingId ? { id: grilleEditingId } : {}),
                  name: nomG,
                  customerSegment: grilleFormSegment || '',
                  currency: grilleFormCurrency || devise,
                  discountPercent,
                  itemPrices,
                  validFrom: grilleFormValidFrom || null,
                  validTo: grilleFormValidTo || null,
                  isActive: existante ? existante.isActive : true,
                });
                if (!rep.ok) {
                  afficherNotification({
                    title: rep.error || "Impossible d'enregistrer la grille tarifaire.",
                    variant: 'erreur',
                  });
                  return;
                }
                if (rep.priceList) {
                  setGrillesTarifaires((prev) => [
                    rep.priceList!,
                    ...prev.filter((x) => x.id !== rep.priceList!.id),
                  ]);
                }
                setGrilleEditingId(null);
                setGrilleFormName('');
                setGrilleFormSegment('');
                setGrilleFormCurrency(devise);
                setGrilleFormDiscount('');
                setGrilleFormValidFrom('');
                setGrilleFormValidTo('');
                setGrilleFormItemPrices([]);
                void initialiserDepuisApi();
              } finally {
                setGrilleActionEnCours(false);
              }
            }}
            className="space-y-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3"
          >
            <input
              type="text"
              required
              value={grilleFormName}
              onChange={(e) => setGrilleFormName(e.target.value)}
              placeholder={p.grilleNomInput}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <div className="grid grid-cols-3 gap-2">
              <select
                aria-label={p.grilleSegmentLabel}
                value={grilleFormSegment}
                onChange={(e) => setGrilleFormSegment(e.target.value as '' | ClientSegment)}
                className="h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">{p.grilleTousSegments}</option>
                <option value="RETAIL">RETAIL</option>
                <option value="B2B">B2B</option>
                <option value="VIP">VIP</option>
              </select>
              <select
                aria-label={p.grilleDeviseLabel}
                value={grilleFormCurrency}
                onChange={(e) => setGrilleFormCurrency(e.target.value)}
                className="h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              >
                {devisesDisponibles.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="0"
                max="100"
                step="0.5"
                value={grilleFormDiscount}
                onChange={(e) => setGrilleFormDiscount(e.target.value)}
                placeholder={p.grilleRemiseLabel}
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={grilleFormValidFrom}
                onChange={(e) => setGrilleFormValidFrom(e.target.value)}
                className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
              <input
                type="date"
                value={grilleFormValidTo}
                onChange={(e) => setGrilleFormValidTo(e.target.value)}
                className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-600 dark:text-slate-300">
                  {t('pos.grillePrixSpecifiques', undefined, {
                    n: grilleFormItemPrices.length,
                  })}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setGrilleFormItemPrices((prev) => [
                      ...prev,
                      { productId: produitsActifs[0]?.id || '', priceInput: '' },
                    ])
                  }
                  disabled={produitsActifs.length === 0}
                  className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer disabled:opacity-40"
                >
                  {p.grilleAjouterPrixProduit}
                </button>
              </div>
              {grilleFormItemPrices.map((row, idxRow) => (
                <div key={idxRow} className="flex items-center gap-1.5">
                  <select
                    value={row.productId}
                    onChange={(e) => {
                      const pid = e.target.value;
                      setGrilleFormItemPrices((prev) =>
                        prev.map((r, i) => (i === idxRow ? { ...r, productId: pid } : r))
                      );
                    }}
                    className="flex-1 min-w-0 h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {produitsActifs.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={row.priceInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setGrilleFormItemPrices((prev) =>
                        prev.map((r, i) => (i === idxRow ? { ...r, priceInput: val } : r))
                      );
                    }}
                    placeholder={`0.00 (${grilleFormCurrency})`}
                    className="w-28 h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-right tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setGrilleFormItemPrices((prev) => prev.filter((_, i) => i !== idxRow))
                    }
                    className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                    aria-label={dict.actions.supprimer}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2">
              {grilleEditingId && (
                <BoutonSecondaire
                  onClick={() => {
                    setGrilleEditingId(null);
                    setGrilleFormName('');
                    setGrilleFormSegment('');
                    setGrilleFormCurrency(devise);
                    setGrilleFormDiscount('');
                    setGrilleFormValidFrom('');
                    setGrilleFormValidTo('');
                    setGrilleFormItemPrices([]);
                  }}
                >
                  {p.promoAnnulerEditBtn}
                </BoutonSecondaire>
              )}
              <BoutonPrincipal type="submit" disabled={grilleActionEnCours}>
                {grilleEditingId ? p.grilleMettreAJourBtn : p.grilleEnregistrerBtn}
              </BoutonPrincipal>
            </div>
          </form>

          {grillesTarifaires.length === 0 ? (
            <p className="text-center text-slate-500 dark:text-slate-400 py-4">{p.grilleVide}</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 max-h-56 overflow-y-auto">
              {grillesTarifaires.map((g) => (
                <div key={g.id} className="px-3 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {g.name}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                      {g.customerSegment || p.grilleTousSegments} · {g.currency}
                      {g.discountPercent > 0 ? ` · -${g.discountPercent}%` : ''}
                      {Object.keys(g.itemPrices || {}).length > 0
                        ? ` · ${Object.keys(g.itemPrices || {}).length} SKU`
                        : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={grilleActionEnCours}
                      onClick={() => {
                        setGrilleEditingId(g.id);
                        setGrilleFormName(g.name);
                        setGrilleFormSegment((g.customerSegment || '') as '' | ClientSegment);
                        setGrilleFormCurrency(g.currency || devise);
                        setGrilleFormDiscount(
                          g.discountPercent > 0 ? String(g.discountPercent) : ''
                        );
                        setGrilleFormValidFrom(g.validFrom || '');
                        setGrilleFormValidTo(g.validTo || '');
                        setGrilleFormItemPrices(
                          Object.entries(g.itemPrices || {}).map(([pid, cents]) => ({
                            productId: pid,
                            priceInput: (Number(cents || 0) / 100).toFixed(2),
                          }))
                        );
                      }}
                      title={p.promoModifierBtn}
                      aria-label={p.promoModifierBtn}
                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    {grilleDeleteConfirmId === g.id ? (
                      <button
                        type="button"
                        disabled={grilleActionEnCours}
                        onClick={async () => {
                          setGrilleActionEnCours(true);
                          try {
                            const rep = await clientApi.supprimerGrilleTarifairePOS(g.id);
                            if (!rep.ok) {
                              afficherNotification({
                                title: rep.error || 'Impossible de supprimer cette grille.',
                                variant: 'erreur',
                              });
                              return;
                            }
                            setGrillesTarifaires((prev) => prev.filter((x) => x.id !== g.id));
                            if (grilleSelectionId === g.id) setGrilleSelectionId('__AUTO__');
                            if (grilleEditingId === g.id) setGrilleEditingId(null);
                            setGrilleDeleteConfirmId(null);
                            afficherNotification({ title: p.grilleSupprimee, variant: 'succes' });
                            void initialiserDepuisApi();
                          } finally {
                            setGrilleActionEnCours(false);
                          }
                        }}
                        className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        {dict.actions.confirmer}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={grilleActionEnCours}
                        onClick={() => setGrilleDeleteConfirmId(g.id)}
                        title={p.promoSupprimerBtn}
                        aria-label={p.promoSupprimerBtn}
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={grilleActionEnCours}
                      onClick={async () => {
                        setGrilleActionEnCours(true);
                        try {
                          const rep = await clientApi.enregistrerGrilleTarifairePOS({
                            id: g.id,
                            name: g.name,
                            customerSegment: g.customerSegment,
                            currency: g.currency,
                            discountPercent: g.discountPercent,
                            itemPrices: g.itemPrices,
                            validFrom: g.validFrom || null,
                            validTo: g.validTo || null,
                            isActive: !g.isActive,
                          });
                          if (rep.ok && rep.priceList) {
                            setGrillesTarifaires((prev) =>
                              prev.map((x) => (x.id === g.id ? rep.priceList! : x))
                            );
                            void initialiserDepuisApi();
                          }
                        } finally {
                          setGrilleActionEnCours(false);
                        }
                      }}
                      className={`px-2 py-1 rounded border text-[11px] font-semibold cursor-pointer ${
                        g.isActive
                          ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-500'
                      }`}
                    >
                      {g.isActive ? p.promoActif : p.promoInactif}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modale>

      {/* Modale gestion des postes / terminaux de caisse POS */}
      <Modale
        open={modalePostesOuverte}
        onClose={() => {
          setModalePostesOuverte(false);
          setPosteEditingId(null);
          setPosteDeleteConfirmId(null);
        }}
        title={p.postesTitre}
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4 text-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (posteActionEnCours) return;
              const codeP = posteFormCode.trim().toUpperCase();
              const nomP = posteFormName.trim();
              if (!codeP || !nomP) return;
              setPosteActionEnCours(true);
              try {
                const existant = posteEditingId
                  ? postesCaisse.find((x) => x.id === posteEditingId)
                  : undefined;
                const rep = await clientApi.enregistrerPosteCaissePOS({
                  ...(posteEditingId ? { id: posteEditingId } : {}),
                  code: codeP,
                  name: nomP,
                  warehouseId: posteFormWarehouseId || null,
                  bankAccountId: posteFormBankAccountId || null,
                  blindCloseDefault: posteFormBlindClose,
                  isActive: existant ? existant.isActive : true,
                });
                if (!rep.ok) {
                  afficherNotification({
                    title: rep.error || "Impossible d'enregistrer le poste de caisse.",
                    variant: 'erreur',
                  });
                  return;
                }
                if (rep.register) {
                  setPostesCaisse((prev) => [
                    rep.register!,
                    ...prev.filter((x) => x.id !== rep.register!.id),
                  ]);
                }
                setPosteEditingId(null);
                setPosteFormCode('');
                setPosteFormName('');
                setPosteFormWarehouseId('');
                setPosteFormBankAccountId('');
                setPosteFormBlindClose(false);
                void initialiserDepuisApi();
              } finally {
                setPosteActionEnCours(false);
              }
            }}
            className="space-y-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                required
                value={posteFormCode}
                onChange={(e) => setPosteFormCode(e.target.value.toUpperCase())}
                placeholder={p.posteCodeInput}
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono uppercase"
              />
              <input
                type="text"
                required
                value={posteFormName}
                onChange={(e) => setPosteFormName(e.target.value)}
                placeholder={p.posteNomInput}
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                aria-label={p.posteEntrepotLabel}
                value={posteFormWarehouseId}
                onChange={(e) => setPosteFormWarehouseId(e.target.value)}
                className="h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">{p.posteEntrepotLabel} —</option>
                {(entreprise.warehouses || []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
              <select
                aria-label={p.posteCompteLabel}
                value={posteFormBankAccountId}
                onChange={(e) => setPosteFormBankAccountId(e.target.value)}
                className="h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">{p.posteCompteLabel} —</option>
                {(entreprise.bankAccounts || []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.currency})
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={posteFormBlindClose}
                onChange={(e) => setPosteFormBlindClose(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700"
              />
              <span className="text-slate-700 dark:text-slate-200">{p.posteBlindDefaut}</span>
            </label>
            <div className="flex justify-end gap-2">
              {posteEditingId && (
                <BoutonSecondaire
                  onClick={() => {
                    setPosteEditingId(null);
                    setPosteFormCode('');
                    setPosteFormName('');
                    setPosteFormWarehouseId('');
                    setPosteFormBankAccountId('');
                    setPosteFormBlindClose(false);
                  }}
                >
                  {p.promoAnnulerEditBtn}
                </BoutonSecondaire>
              )}
              <BoutonPrincipal type="submit" disabled={posteActionEnCours}>
                {posteEditingId ? p.posteMettreAJourBtn : p.posteEnregistrerBtn}
              </BoutonPrincipal>
            </div>
          </form>

          {postesCaisse.length === 0 ? (
            <p className="text-center text-slate-500 dark:text-slate-400 py-4">{p.posteVide}</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 max-h-56 overflow-y-auto">
              {postesCaisse.map((r) => {
                const wh = (entreprise.warehouses || []).find((w) => w.id === r.warehouseId);
                return (
                  <div key={r.id} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                        {r.code}{' '}
                        <span className="font-sans font-semibold text-slate-700 dark:text-slate-200">
                          · {r.name}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {wh ? wh.name : p.posteAucun}
                        {r.blindCloseDefault ? ` · ${p.posteBlindDefaut}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={posteActionEnCours}
                        onClick={() => {
                          setPosteEditingId(r.id);
                          setPosteFormCode(r.code);
                          setPosteFormName(r.name);
                          setPosteFormWarehouseId(r.warehouseId || '');
                          setPosteFormBankAccountId(r.bankAccountId || '');
                          setPosteFormBlindClose(Boolean(r.blindCloseDefault));
                        }}
                        title={p.promoModifierBtn}
                        aria-label={p.promoModifierBtn}
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      {posteDeleteConfirmId === r.id ? (
                        <button
                          type="button"
                          disabled={posteActionEnCours}
                          onClick={async () => {
                            setPosteActionEnCours(true);
                            try {
                              const rep = await clientApi.supprimerPosteCaissePOS(r.id);
                              if (!rep.ok) {
                                afficherNotification({
                                  title: rep.error || 'Impossible de supprimer ce poste.',
                                  variant: 'erreur',
                                });
                                return;
                              }
                              setPostesCaisse((prev) => prev.filter((x) => x.id !== r.id));
                              if (posteEditingId === r.id) setPosteEditingId(null);
                              setPosteDeleteConfirmId(null);
                              afficherNotification({ title: p.posteSupprime, variant: 'succes' });
                              void initialiserDepuisApi();
                            } finally {
                              setPosteActionEnCours(false);
                            }
                          }}
                          className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          {dict.actions.confirmer}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={posteActionEnCours}
                          onClick={() => setPosteDeleteConfirmId(r.id)}
                          title={p.promoSupprimerBtn}
                          aria-label={p.promoSupprimerBtn}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={posteActionEnCours}
                        onClick={async () => {
                          setPosteActionEnCours(true);
                          try {
                            const rep = await clientApi.enregistrerPosteCaissePOS({
                              id: r.id,
                              code: r.code,
                              name: r.name,
                              warehouseId: r.warehouseId || null,
                              bankAccountId: r.bankAccountId || null,
                              blindCloseDefault: r.blindCloseDefault,
                              isActive: !r.isActive,
                            });
                            if (rep.ok && rep.register) {
                              setPostesCaisse((prev) =>
                                prev.map((x) => (x.id === r.id ? rep.register! : x))
                              );
                              void initialiserDepuisApi();
                            }
                          } finally {
                            setPosteActionEnCours(false);
                          }
                        }}
                        className={`px-2 py-1 rounded border text-[11px] font-semibold cursor-pointer ${
                          r.isActive
                            ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500'
                        }`}
                      >
                        {r.isActive ? p.promoActif : p.promoInactif}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Modale>

      {/* Modale configuration des modes de paiement POS */}
      <Modale
        open={modaleModesPaiementOuverte}
        onClose={() => setModaleModesPaiementOuverte(false)}
        title={p.modesPaiementTitre}
        subtitle={p.modesPaiementSousTitre}
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="space-y-2">
            {modesConfigEdition.map((cfg, idx) => {
              const isCash = cfg.method === 'especes';
              return (
                <div
                  key={cfg.method}
                  className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center text-xs"
                >
                  <div className="sm:col-span-3 flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={cfg.isEnabled}
                      disabled={isCash}
                      onChange={(e) =>
                        setModesConfigEdition((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, isEnabled: e.target.checked } : x
                          )
                        )
                      }
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                      {cfg.method}
                    </span>
                  </div>
                  <div className="sm:col-span-4">
                    <input
                      type="text"
                      value={cfg.label}
                      onChange={(e) =>
                        setModesConfigEdition((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x))
                        )
                      }
                      placeholder={p.modeLibellePlaceholder}
                      className="w-full h-8 px-2.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-3 flex items-center gap-1.5">
                    <input
                      id={`req-ref-${cfg.method}`}
                      type="checkbox"
                      checked={cfg.requiresReference}
                      onChange={(e) =>
                        setModesConfigEdition((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, requiresReference: e.target.checked } : x
                          )
                        )
                      }
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <label
                      htmlFor={`req-ref-${cfg.method}`}
                      className="text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      {p.modeRefObligatoire}
                    </label>
                  </div>
                  <div className="sm:col-span-2 flex items-center gap-1">
                    <input
                      type="number"
                      min="0"
                      max="50"
                      step="0.1"
                      value={cfg.feePercent}
                      onChange={(e) =>
                        setModesConfigEdition((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, feePercent: Number(e.target.value) || 0 } : x
                          )
                        )
                      }
                      aria-label={p.modeFraisPct}
                      className="w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono tabular-nums text-xs"
                    />
                    <span className="text-slate-500">%</span>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex justify-end gap-2">
            <BoutonSecondaire
              type="button"
              onClick={() => setModaleModesPaiementOuverte(false)}
              disabled={modesConfigSaving}
            >
              {dict.actions.annuler}
            </BoutonSecondaire>
            <BoutonPrincipal
              type="button"
              disabled={modesConfigSaving}
              onClick={async () => {
                setModesConfigSaving(true);
                try {
                  const rep = await enregistrerPreferencesOperationnelles({
                    posPaymentMethodsConfig: normaliserModesPaiementPOS(modesConfigEdition),
                  });
                  if (rep.ok) {
                    setModaleModesPaiementOuverte(false);
                  }
                } finally {
                  setModesConfigSaving(false);
                }
              }}
            >
              {p.enregistrerModesPaiement}
            </BoutonPrincipal>
          </div>
        </div>
      </Modale>

      {/* Modale réconciliation superviseur d'une clôture Z */}
      <Modale
        open={Boolean(reconcileSessionTarget)}
        onClose={() => {
          if (!reconcileLoading) setReconcileSessionTarget(null);
        }}
        title={p.reconcilierZTitre}
        subtitle={p.reconcilierZSousTitre}
        maxWidthClass="max-w-md"
      >
        {reconcileSessionTarget && (
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">{p.colCaissier}</span>
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  {reconcileSessionTarget.cashierName}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{p.especesAttendues}</span>
                <span className="font-mono tabular-nums">
                  {formaterMontant(reconcileSessionTarget.expectedCashCents ?? 0, devise)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">{p.ticket.countedCashLabel}</span>
                <span className="font-mono tabular-nums">
                  {reconcileSessionTarget.countedCashCents !== null &&
                  reconcileSessionTarget.countedCashCents !== undefined
                    ? formaterMontant(reconcileSessionTarget.countedCashCents, devise)
                    : '—'}
                </span>
              </div>
              <div className="flex justify-between font-semibold">
                <span className="text-slate-500">{p.ecartCaisse}</span>
                <span
                  className={`font-mono tabular-nums ${
                    (reconcileSessionTarget.varianceCents ?? 0) === 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {(reconcileSessionTarget.varianceCents ?? 0) > 0 ? '+' : ''}
                  {formaterMontant(reconcileSessionTarget.varianceCents ?? 0, devise)}
                </span>
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">
                {p.reconcilierNotesLabel}
              </label>
              <textarea
                rows={3}
                value={reconcileNotes}
                onChange={(e) => setReconcileNotes(e.target.value)}
                placeholder={p.reconcilierNotesPlaceholder}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2">
              <BoutonSecondaire
                type="button"
                disabled={reconcileLoading}
                onClick={() => setReconcileSessionTarget(null)}
              >
                {dict.actions.annuler}
              </BoutonSecondaire>
              <BoutonPrincipal
                type="button"
                disabled={reconcileLoading}
                onClick={async () => {
                  setReconcileLoading(true);
                  try {
                    const rep = await clientApi.reconcilierSessionCaisseServeur(
                      reconcileSessionTarget.id,
                      { notes: reconcileNotes.trim() || undefined }
                    );
                    if (!rep.ok || !rep.session) {
                      afficherNotification({
                        title: rep.error || p.reconcilierZEchec,
                        variant: 'erreur',
                      });
                      return;
                    }
                    setSessionsEntreprise((prev) =>
                      prev.map((x) => (x.id === rep.session!.id ? rep.session! : x))
                    );
                    setReconcileSessionTarget(null);
                    setReconcileNotes('');
                    afficherNotification({
                      title: p.reconcilierZSucces,
                      variant: 'succes',
                    });
                    void chargerSessionCourante();
                    void initialiserDepuisApi();
                  } finally {
                    setReconcileLoading(false);
                  }
                }}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {p.reconcilierZConfirmer}
              </BoutonPrincipal>
            </div>
          </div>
        )}
      </Modale>

      {/* Modale encaissement en ligne Stripe / PayPal au comptoir POS */}
      <Modale
        open={modalePaiementEnLignePosOuverte}
        onClose={() => setModalePaiementEnLignePosOuverte(false)}
        title="Encaissement en ligne au comptoir (POS)"
        subtitle={`Ticket ${posOnlineTxId || 'POS'} · ${formaterMontant(calculsPanier.totalCents, deviseTicket)}`}
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4 text-xs">
          <SelecteurPasserellesEnLigne
            selectedCode={posOnlineMethod}
            onSelect={setPosOnlineMethod}
            stripeNote={
              posOnlineGateways?.stripe?.enabled ? 'Prêt à encaisser' : 'Non activé sur ce dossier'
            }
            paypalNote={
              posOnlineGateways?.paypal?.enabled ? 'Prêt à encaisser' : 'Non activé sur ce dossier'
            }
            showSectionHeader={false}
          />

          {!posOnlineGateways?.stripe?.enabled && !posOnlineGateways?.paypal?.enabled ? (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 p-4 space-y-2.5">
              <div className="font-semibold text-amber-900 dark:text-amber-100">
                Passerelles Stripe / PayPal non encore activées pour cette entreprise
              </div>
              <p className="text-amber-800 dark:text-amber-200">
                Activez vos identifiants Stripe ou PayPal pour encaisser Visa, Mastercard, American Express, Apple Pay, Google Pay et PayPal directement depuis le comptoir POS.
              </p>
              {peutConfigurerPasserellesPos && (
                <BoutonPrincipal
                  type="button"
                  onClick={() => {
                    setModalePaiementEnLignePosOuverte(false);
                    setModaleConfigPasserellePosOuverte(true);
                  }}
                >
                  Configurer Stripe & PayPal maintenant
                </BoutonPrincipal>
              )}
            </div>
          ) : (
            <CheckoutPasserelleEnLigne
              amountCents={calculsPanier.totalCents}
              currency={deviseTicket}
              transactionReference={posOnlineTxId}
              moyen={
                posOnlineMethod === 'paypal'
                  ? MOYENS_PAIEMENT_EN_LIGNE[1]
                  : MOYENS_PAIEMENT_EN_LIGNE[0]
              }
              onlineGateways={posOnlineGateways}
              confirmedSuccessMessage="Paiement validé ! Finalisation du ticket POS..."
              onPrepareSession={(method) =>
                clientApi.preparerSessionPosPaiementEnLigne({
                  posTxId: posOnlineTxId,
                  paymentMethod: method,
                  amountCents: calculsPanier.totalCents,
                  currency: deviseTicket,
                  customerEmail: clientSel?.email || undefined,
                })
              }
              onCapturePayPal={async ({ orderId }) => {
                const cap = await clientApi.capturerPayPalPos({
                  orderId,
                  posTxId: posOnlineTxId,
                  amountCents: calculsPanier.totalCents,
                  currency: deviseTicket,
                });
                if (!cap.ok) return { ok: false, error: cap.error };
                setModalePaiementEnLignePosOuverte(false);
                await encaisser({
                  posTxId: posOnlineTxId,
                  method: 'mobile_money',
                  channelLabel: 'PayPal',
                  reference: cap.captureId || orderId,
                });
                return { ok: true };
              }}
              onPaymentSettled={async () => {
                if (posOnlineMethod === 'carte_en_ligne') {
                  setModalePaiementEnLignePosOuverte(false);
                  await encaisser({
                    posTxId: posOnlineTxId,
                    method: 'carte',
                    channelLabel: 'Stripe (Carte / Wallet)',
                    reference: posOnlineTxId,
                  });
                }
              }}
              onRefreshStatus={() => {}}
            />
          )}
        </div>
      </Modale>

      <ModaleConfigPasserelleFactures
        open={modaleConfigPasserellePosOuverte}
        onClose={() => {
          setModaleConfigPasserellePosOuverte(false);
          void chargerPasserellesEnLignePos(deviseTicket);
        }}
      />
    </div>
  );
}
