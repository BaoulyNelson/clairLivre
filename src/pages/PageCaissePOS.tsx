// ============================================================================
// ÉCRAN DE CAISSE (POS) DESKTOP INTÉGRÉ — CLAIRLIVRE
// Encaissement rapide, lecteur code-barres USB, reçus thermiques 58/80 mm,
// rendu monnaie, stock & comptabilité automatiques, mode hors-ligne + synchro.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  CloudOff,
  CreditCard,
  Download,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  ScanBarcode,
  Search,
  ShoppingBag,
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
import { ModaleProduit } from '../composants/transactions/ModalesTransactions';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { clientApi } from '../services/clientApi';
import { estAbonnementVerrouille } from '../services/serviceAbonnement';
import {
  ajouterVentePosEnAttente,
  calculerDeductionsStockHorsLigne,
  genererIdTransactionPos,
  genererNumeroTicketHorsLigne,
  imprimerRapportZThermique,
  imprimerTicketThermique,
  jouerBipScanner,
  lirePreferencesPos,
  listerVentesPosEnAttente,
  marquerErreurVentePos,
  retirerVentePosEnAttente,
  sauvegarderPreferencesPos,
  type LargeurPapierThermique,
  type LigneVentePosPayload,
  type MethodePaiementPos,
  type TicketPosDonnees,
  type VentePosEnAttente,
  type VentePosPayload,
} from '../services/servicePosHorsLigne';
import {
  estScanDoublonRapide,
  listerCodesBarresProduit,
  normaliserCodeBarreStrict,
  produitPossedeCodeBarre,
  type EtatDernierScan,
} from '../utilitaires/codesBarres';
import { utiliserTraduction } from '../traductions';
import type { CodeDevise, Produit } from '../types/comptabilite';
import { genererPdfTicketThermique } from '../utilitaires/exportations';
import { formaterMontant } from '../utilitaires/monnaie';

type OngletPos = 'caisse' | 'tickets' | 'hors-ligne';

type OptionPaiementCle = 'especes' | 'carte' | 'moncash' | 'natcash' | 'virement' | 'cheque';

interface LignePanierPos {
  key: string;
  productId?: string;
  sku?: string;
  description: string;
  unitPriceCents: number;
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
    obtenirEntrepriseActive,
    afficherNotification,
    initialiserDepuisApi,
    rafraichirMonAbonnement,
  } = utiliserMagasinApplication();

  const entreprise = obtenirEntrepriseActive();
  const companyId = entreprise.settings.id;
  const devise: CodeDevise = entreprise.settings.primaryCurrency || 'USD';
  const abonnementActif = subscriptionSummary?.subscription || entreprise.subscription;

  const prefsInit = useMemo(() => lirePreferencesPos(), []);
  const [largeurPapier, setLargeurPapier] = useState<LargeurPapierThermique>(prefsInit.paperWidth);
  const [bipActif, setBipActif] = useState<boolean>(prefsInit.beepEnabled);
  const [onglet, setOnglet] = useState<OngletPos>('caisse');
  const [enLigne, setEnLigne] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // Catalogue & recherche / scanner code-barres
  const [recherche, setRecherche] = useState('');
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
  const peutCreerProduitPos = useMemo(
    () =>
      !currentUserRole ||
      ['Propriétaire', 'Administrateur', 'Comptable', 'Gestionnaire de ventes'].includes(
        currentUserRole
      ),
    [currentUserRole]
  );

  // Focus initial sur le champ de scan dès l'arrivée sur l'onglet caisse
  useEffect(() => {
    if (onglet === 'caisse' && !scannerCameraOuvert && !codeCreationRapide) {
      window.setTimeout(() => champRechercheRef.current?.focus(), 40);
    }
  }, [onglet, scannerCameraOuvert, codeCreationRapide]);

  // Panier & encaissement
  const [panier, setPanier] = useState<LignePanierPos[]>([]);
  const [clientId, setClientId] = useState<string>('');
  const [remiseGlobalePct, setRemiseGlobalePct] = useState<number>(0);
  const [optionPaiement, setOptionPaiement] = useState<OptionPaiementCle>('especes');
  const [compteBancaireId, setCompteBancaireId] = useState<string>('');
  const [montantRemisSaisi, setMontantRemisSaisi] = useState<string>('');
  const [noteTicket, setNoteTicket] = useState<string>('');
  const [encaissementEnCours, setEncaissementEnCours] = useState(false);

  // Ticket thermique & file hors-ligne
  const [ticketAffiche, setTicketAffiche] = useState<TicketPosDonnees | null>(null);
  const [fileAttente, setFileAttente] = useState<VentePosEnAttente[]>(() =>
    listerVentesPosEnAttente(companyId)
  );
  const [synchroEnCours, setSynchroEnCours] = useState(false);
  const [confirmationSuppressionId, setConfirmationSuppressionId] = useState<string | null>(null);
  const synchroVerrouRef = useRef(false);

  // Charger la file hors-ligne quand l'entreprise change
  useEffect(() => {
    setFileAttente(listerVentesPosEnAttente(companyId));
    setPanier([]);
    setRemiseGlobalePct(0);
    setMontantRemisSaisi('');
    setNoteTicket('');
    setClientId('');
    setTypeActif('__ALL__');
    setCategorieActive('__ALL__');
    setConfirmationSuppressionId(null);
  }, [companyId]);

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

  // Options de paiement libellées dans la langue active
  const optionsPaiement = useMemo(
    (): Array<{ cle: OptionPaiementCle; methode: MethodePaiementPos; label: string }> => [
      { cle: 'especes', methode: 'especes', label: p.methodeEspeces },
      { cle: 'carte', methode: 'carte', label: p.methodeCarte },
      { cle: 'moncash', methode: 'mobile_money', label: p.methodeMonCash },
      { cle: 'natcash', methode: 'mobile_money', label: p.methodeNatCash },
      { cle: 'virement', methode: 'virement', label: p.methodeVirement },
      { cle: 'cheque', methode: 'cheque', label: p.methodeCheque },
    ],
    [p]
  );

  const optionPaiementCourante = useMemo(
    () => optionsPaiement.find((o) => o.cle === optionPaiement) || optionsPaiement[0],
    [optionPaiement, optionsPaiement]
  );

  // Carte des taux de taxe actifs (hors retenues à la source)
  const taxesParId = useMemo(() => {
    const map = new Map<string, number>();
    for (const tx of entreprise.taxRates || []) {
      if (tx.isActive && !tx.isWithholding) {
        map.set(tx.id, Number(tx.ratePercent || 0));
      }
    }
    return map;
  }, [entreprise.taxRates]);

  // Déductions de stock déjà consommées par la file hors-ligne + le panier en cours
  const deductionsHorsLigne = useMemo(
    () => calculerDeductionsStockHorsLigne(fileAttente),
    [fileAttente]
  );
  const quantitesDansPanier = useMemo(() => {
    const map: Record<string, number> = {};
    for (const l of panier) {
      if (l.productId) map[l.productId] = (map[l.productId] || 0) + l.quantity;
    }
    return map;
  }, [panier]);

  const obtenirStockDisponible = useCallback(
    (prod: Produit) => {
      const base = Number(prod.stockQty || 0);
      const off = deductionsHorsLigne[prod.id] || 0;
      const cart = quantitesDansPanier[prod.id] || 0;
      return Number((base - off - cart).toFixed(3));
    },
    [deductionsHorsLigne, quantitesDansPanier]
  );

  // Produits actifs & catégories
  const produitsActifs = useMemo(
    () => (entreprise.products || []).filter((pr) => pr.isActive !== false),
    [entreprise.products]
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

  // Réinitialise la catégorie sélectionnée si elle n'existe plus dans le type actif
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
    // Laisse davantage de temps à l'utilisateur s'il veut cliquer sur « Créer le produit »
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
    (prod: Produit, depuisScan = false) => {
      const ratePct = prod.taxRateId ? taxesParId.get(prod.taxRateId) ?? 0 : 0;
      const codePrincipal =
        prod.barcode?.trim() || listerCodesBarresProduit(prod)[0] || prod.sku?.trim() || '';
      setDernierCodeAffiche(codePrincipal ? { code: codePrincipal, nom: prod.name } : null);
      setPanier((prev) => {
        const idx = prev.findIndex((l) => l.productId === prod.id && l.discountPercent === 0);
        if (idx >= 0) {
          const copie = [...prev];
          copie[idx] = { ...copie[idx], quantity: Number((copie[idx].quantity + 1).toFixed(3)) };
          return copie;
        }
        return [
          ...prev,
          {
            key: `p_${prod.id}_${Date.now().toString(36)}`,
            productId: prod.id,
            sku: prod.sku,
            description: prod.name,
            unitPriceCents: Math.max(0, Math.round(Number(prod.salePriceCents || 0))),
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
        afficherFeedbackScan('ok', t('pos.scanAjoute', undefined, { nom: prod.name }));
      }
      if (!scannerCameraOuvert && !codeCreationRapide) {
        window.setTimeout(() => champRechercheRef.current?.focus(), 20);
      }
    },
    [afficherFeedbackScan, bipActif, codeCreationRapide, scannerCameraOuvert, t, taxesParId]
  );

  const traiterScanCodeBarres = useCallback(
    async (codeBrut: string): Promise<boolean> => {
      const brutPropre = codeBrut.trim();
      const code = brutPropre.toLowerCase();
      if (!code) return false;

      // Protection anti-double scan rapide (< 300 ms pour le même code)
      const maintenant = Date.now();
      const codeNorm = normaliserCodeBarreStrict(brutPropre);
      if (estScanDoublonRapide(dernierScanRef.current, codeNorm || brutPropre, maintenant)) {
        setRecherche('');
        window.setTimeout(() => champRechercheRef.current?.focus(), 15);
        return true;
      }
      dernierScanRef.current = { code: codeNorm || brutPropre, timestamp: maintenant };

      // 1) Recherche instantanée dans le catalogue local (principal + secondaires, UPC-A <-> EAN-13, ISBN-10 -> ISBN-13)
      const exact = produitsActifs.find(
        (pr) =>
          produitPossedeCodeBarre(pr, brutPropre) ||
          (pr.sku && pr.sku.trim().toLowerCase() === code) ||
          pr.name.trim().toLowerCase() === code
      );
      if (exact) {
        ajouterProduitAuPanier(exact, true);
        setRecherche('');
        return true;
      }

      // 2) Fallback API serveur si en ligne (détecte un produit fraîchement créé par un autre poste)
      if (enLigne && codeNorm.length >= 3) {
        setRechercheScanEnCours(true);
        try {
          const rep = await clientApi.rechercherProduitParCodeBarre(codeNorm);
          if (rep.ok && rep.produit && rep.produit.isActive !== false) {
            ajouterProduitAuPanier(rep.produit, true);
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
      if (scannerCameraOuvert || codeCreationRapide) return;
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
        traiterScanCodeBarres(code);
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
  }, [codeCreationRapide, scannerCameraOuvert, ticketAffiche, traiterScanCodeBarres]);

  // Calcul exact des totaux du panier (identique à la formule serveur Django & Express)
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
    const remisePanierCents = Math.round((netAvantRemisePanier * remGlob) / 100);
    const discountTotalCents = discountLignesCents + remisePanierCents;
    let taxTotalCents = 0;

    const lignesPayload: LigneVentePosPayload[] = inter.map(({ l, netAvantPanier, discPct }) => {
      const partRem =
        netAvantRemisePanier > 0 && remisePanierCents > 0
          ? Math.round((netAvantPanier * remisePanierCents) / netAvantRemisePanier)
          : 0;
      const baseHt = Math.max(0, netAvantPanier - partRem);
      const taxCents = Math.round((baseHt * l.taxRatePercent) / 100);
      taxTotalCents += taxCents;
      return {
        productId: l.productId,
        sku: l.sku,
        description: l.description,
        quantity: l.quantity,
        unitPriceCents: l.unitPriceCents,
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
    return {
      subtotalCents,
      discountTotalCents,
      taxTotalCents,
      totalCents,
      lignesPayload,
      nbArticles: panier.reduce((acc, l) => acc + l.quantity, 0),
    };
  }, [panier, remiseGlobalePct]);

  const montantRemisCents = useMemo(() => {
    if (optionPaiementCourante.methode !== 'especes') return calculsPanier.totalCents;
    const nettoyee = montantRemisSaisi.replace(',', '.').trim();
    if (!nettoyee) return calculsPanier.totalCents;
    const val = Number(nettoyee);
    if (!Number.isFinite(val) || val < 0) return 0;
    return Math.round(val * 100);
  }, [calculsPanier.totalCents, montantRemisSaisi, optionPaiementCourante.methode]);

  const especesInsuffisantes =
    optionPaiementCourante.methode === 'especes' &&
    montantRemisSaisi.trim() !== '' &&
    montantRemisCents < calculsPanier.totalCents;

  const renduMonnaieCents =
    optionPaiementCourante.methode === 'especes'
      ? Math.max(0, montantRemisCents - calculsPanier.totalCents)
      : 0;

  const coupuresRapides = useMemo(
    () => calculerCoupuresRapides(calculsPanier.totalCents, devise),
    [calculsPanier.totalCents, devise]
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
        : [...file].reverse(); // FIFO chronologique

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
            customerId: item.payload.customerId,
            customerName: item.payload.customerName,
            paymentMethod: item.payload.paymentMethod,
            paymentChannelLabel: item.payload.paymentChannelLabel,
            bankAccountId: item.payload.bankAccountId,
            cartDiscountPercent: item.payload.cartDiscountPercent,
            amountTenderedCents: item.payload.amountTenderedCents,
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
            marquerErreurVentePos(companyId, item.posTxId, res.error || 'Erreur serveur');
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

  // Encaissement d'une vente (en ligne avec fallback hors-ligne transparent)
  const encaisser = useCallback(async () => {
    if (encaissementEnCours || panier.length === 0 || especesInsuffisantes) return;

    const now = new Date();
    const nowIso = now.toISOString();
    const dateJour = nowIso.slice(0, 10);
    const posTxId = genererIdTransactionPos();
    const clientSel = clientId
      ? (entreprise.customers || []).find((c) => c.id === clientId)
      : undefined;
    const customerName = clientSel?.name || p.clientComptoir;

    const payload: VentePosPayload = {
      posTxId,
      occurredAt: nowIso,
      date: dateJour,
      customerId: clientSel?.id,
      customerName,
      paymentMethod: optionPaiementCourante.methode,
      paymentChannelLabel: optionPaiementCourante.label,
      bankAccountId: compteBancaireId || undefined,
      cartDiscountPercent: Math.max(0, Math.min(100, Number(remiseGlobalePct) || 0)),
      amountTenderedCents: montantRemisCents,
      notes: noteTicket.trim() || undefined,
      lines: calculsPanier.lignesPayload,
    };

    const construireTicket = (
      receiptNumber: string,
      isOfflinePending: boolean,
      totaux?: {
        subtotalCents?: number;
        discountTotalCents?: number;
        taxTotalCents?: number;
        totalCents?: number;
        amountTenderedCents?: number;
        changeDueCents?: number;
      }
    ): TicketPosDonnees => ({
      posTxId,
      receiptNumber,
      occurredAt: nowIso,
      date: dateJour,
      companyName: entreprise.settings.name,
      companyLogoDataUrl: entreprise.settings.logoDataUrl || undefined,
      companyAddress: [entreprise.settings.address, entreprise.settings.city]
        .filter(Boolean)
        .join(', '),
      companyPhone: entreprise.settings.phone || undefined,
      companyNif: entreprise.settings.nif || undefined,
      cashierName: currentUserName,
      customerName,
      currency: devise,
      lines: calculsPanier.lignesPayload,
      subtotalCents: totaux?.subtotalCents ?? calculsPanier.subtotalCents,
      discountTotalCents: totaux?.discountTotalCents ?? calculsPanier.discountTotalCents,
      taxTotalCents: totaux?.taxTotalCents ?? calculsPanier.taxTotalCents,
      totalCents: totaux?.totalCents ?? calculsPanier.totalCents,
      paymentMethod: optionPaiementCourante.methode,
      paymentChannelLabel: optionPaiementCourante.label,
      amountTenderedCents: totaux?.amountTenderedCents ?? montantRemisCents,
      changeDueCents: totaux?.changeDueCents ?? renduMonnaieCents,
      isOfflinePending,
    });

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
      setPanier([]);
      setRemiseGlobalePct(0);
      setMontantRemisSaisi('');
      setNoteTicket('');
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
          subtotalCents: res.subtotalCents,
          discountTotalCents: res.discountTotalCents,
          taxTotalCents: res.taxTotalCents,
          totalCents: res.totalCents,
          amountTenderedCents: res.amountTenderedCents,
          changeDueCents: res.changeDueCents,
        });
        setTicketAffiche(ticket);
        setPanier([]);
        setRemiseGlobalePct(0);
        setMontantRemisSaisi('');
        setNoteTicket('');
        afficherNotification({
          title: t('pos.venteEnregistreeTitre', undefined, { num }),
          description: p.venteEnregistreeDesc,
          variant: 'succes',
        });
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
    clientId,
    companyId,
    compteBancaireId,
    currentUserName,
    devise,
    enLigne,
    encaissementEnCours,
    entreprise.customers,
    entreprise.settings.address,
    entreprise.settings.city,
    entreprise.settings.name,
    entreprise.settings.nif,
    entreprise.settings.phone,
    especesInsuffisantes,
    initialiserDepuisApi,
    montantRemisCents,
    noteTicket,
    optionPaiementCourante,
    p.clientComptoir,
    p.venteEnregistreeDesc,
    p.venteHorsLigneDesc,
    panier.length,
    rafraichirMonAbonnement,
    remiseGlobalePct,
    renduMonnaieCents,
    t,
  ]);

  // Raccourci clavier F9 pour encaisser rapidement
  useEffect(() => {
    const onF9 = (e: KeyboardEvent) => {
      if (e.key === 'F9' && onglet === 'caisse' && !ticketAffiche) {
        e.preventDefault();
        void encaisser();
      }
    };
    window.addEventListener('keydown', onF9);
    return () => window.removeEventListener('keydown', onF9);
  }, [encaisser, onglet, ticketAffiche]);

  const ajouterArticleLibre = (e: React.FormEvent) => {
    e.preventDefault();
    const nom = libreNom.trim();
    const prixVal = Number(librePrix.replace(',', '.').trim());
    if (!nom || !Number.isFinite(prixVal) || prixVal < 0) return;
    setPanier((prev) => [
      ...prev,
      {
        key: `custom_${Date.now().toString(36)}`,
        description: nom,
        unitPriceCents: Math.round(prixVal * 100),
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

  // Tickets du jour & synthèse Z (reçus synchronisés + file hors-ligne du jour)
  const dateAujourdhui = new Date().toISOString().slice(0, 10);
  const ticketsDuJour = useMemo(() => {
    const clientsMap = new Map<string, string>();
    for (const c of entreprise.customers || []) clientsMap.set(c.id, c.name);

    const synchronises: TicketPosDonnees[] = (entreprise.salesDocuments || [])
      .filter((d) => d.type === 'recu_vente' && d.date === dateAujourdhui && d.status !== 'annulée')
      .map((d) => {
        const cf = d.customFields || {};
        const method = (cf.paymentMethod || 'especes') as MethodePaiementPos;
        const label =
          cf.paymentChannelLabel ||
          optionsPaiement.find((o) => o.methode === method)?.label ||
          p.methodeEspeces;
        const tendered = cf.amountTenderedCents ? Number(cf.amountTenderedCents) : d.totalCents;
        const change = cf.changeDueCents ? Number(cf.changeDueCents) : 0;
        return {
          posTxId: cf.posTxId || d.id,
          receiptNumber: d.number,
          occurredAt: d.createdAt || `${d.date}T12:00:00.000Z`,
          date: d.date,
          companyName: entreprise.settings.name,
          companyLogoDataUrl: entreprise.settings.logoDataUrl || undefined,
          companyAddress: [entreprise.settings.address, entreprise.settings.city]
            .filter(Boolean)
            .join(', '),
          companyPhone: entreprise.settings.phone || undefined,
          companyNif: entreprise.settings.nif || undefined,
          cashierName: cf.cashierName || currentUserName,
          customerName: clientsMap.get(d.customerId) || p.clientComptoir,
          currency: d.currency || devise,
          lines: (d.lines || []).map((l) => ({
            productId: l.productId,
            description: l.description,
            quantity: Number(l.quantity || 1),
            unitPriceCents: Number(l.unitPriceCents || 0),
            discountPercent: Number(l.discountPercent || 0),
            taxRateId: l.taxRateId || undefined,
            subtotalCents: Number(l.subtotalCents || 0),
            taxCents: Number(l.taxCents || 0),
            totalCents: Number(l.totalCents || 0),
          })),
          subtotalCents: d.subtotalCents,
          discountTotalCents: d.discountTotalCents,
          taxTotalCents: d.taxTotalCents,
          totalCents: d.totalCents,
          paymentMethod: method,
          paymentChannelLabel: label,
          amountTenderedCents: Number.isFinite(tendered) ? tendered : d.totalCents,
          changeDueCents: Number.isFinite(change) ? change : 0,
          isOfflinePending: false,
        };
      });

    const locaux = fileAttente
      .filter((v) => v.ticket.date === dateAujourdhui)
      .map((v) => ({
        ...v.ticket,
        companyLogoDataUrl: v.ticket.companyLogoDataUrl || entreprise.settings.logoDataUrl || undefined,
      }));

    return [...locaux, ...synchronises];
  }, [
    currentUserName,
    dateAujourdhui,
    devise,
    entreprise.customers,
    entreprise.salesDocuments,
    entreprise.settings.address,
    entreprise.settings.city,
    entreprise.settings.logoDataUrl,
    entreprise.settings.name,
    entreprise.settings.nif,
    entreprise.settings.phone,
    fileAttente,
    optionsPaiement,
    p.clientComptoir,
    p.methodeEspeces,
  ]);

  const resumeZ = useMemo(() => {
    let totalCents = 0;
    let especesCents = 0;
    let autresCents = 0;
    const parMode = new Map<string, { label: string; count: number; totalCents: number }>();

    for (const tk of ticketsDuJour) {
      totalCents += tk.totalCents;
      if (tk.paymentMethod === 'especes') especesCents += tk.totalCents;
      else autresCents += tk.totalCents;
      const cle = tk.paymentChannelLabel || tk.paymentMethod;
      const cur = parMode.get(cle) || { label: cle, count: 0, totalCents: 0 };
      cur.count += 1;
      cur.totalCents += tk.totalCents;
      parMode.set(cle, cur);
    }
    return {
      count: ticketsDuJour.length,
      totalCents,
      especesCents,
      autresCents,
      byMethod: Array.from(parMode.values()),
    };
  }, [ticketsDuJour]);

  const lancerImpressionTicket = (tk: TicketPosDonnees) => {
    imprimerTicketThermique(tk, largeurPapier, p.ticket);
  };

  const lancerImpressionRapportZ = () => {
    imprimerRapportZThermique({
      companyName: entreprise.settings.name,
      date: dateAujourdhui,
      cashierName: currentUserName,
      currency: devise,
      count: resumeZ.count,
      totalCents: resumeZ.totalCents,
      byMethod: resumeZ.byMethod,
      pendingCount: fileAttente.length,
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
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-display font-bold text-slate-900 dark:text-slate-100 tracking-tight truncate">
              {p.titre}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{p.sousTitre}</p>
          </div>

          <div
            role="tablist"
            className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs font-medium"
          >
            {(
              [
                ['caisse', p.ongletCaisse],
                ['tickets', `${p.ongletTickets} (${ticketsDuJour.length})`],
                [
                  'hors-ligne',
                  fileAttente.length > 0
                    ? `${p.ongletHorsLigne} (${fileAttente.length})`
                    : p.ongletHorsLigne,
                ],
              ] as Array<[OngletPos, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={onglet === id}
                type="button"
                onClick={() => setOnglet(id)}
                className={`px-3 py-1.5 rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                  onglet === id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold border border-slate-200 dark:border-slate-700'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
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
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* COLONNE GAUCHE : SCANNER USB + CATÉGORIES + CATALOGUE */}
          <div className="lg:col-span-7 xl:col-span-8 space-y-3">
            {/* Barre de scan / recherche + bouton article libre */}
            <div className="flex flex-col sm:flex-row gap-2">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const q = recherche.trim();
                  if (!q || rechercheScanEnCours) return;
                  if (produitsFiltres.length === 1 && !/^\d{8,14}$/.test(q.replace(/[\s-]+/g, ''))) {
                    ajouterProduitAuPanier(produitsFiltres[0], true);
                    setRecherche('');
                    return;
                  }
                  const exactTrouve = await traiterScanCodeBarres(q);
                  if (!exactTrouve && produitsFiltres.length === 1) {
                    ajouterProduitAuPanier(produitsFiltres[0], true);
                    setRecherche('');
                  }
                }}
                className="relative flex-1"
              >
                <ScanBarcode
                  className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none transition-colors ${
                    !recherche && dernierCodeAffiche
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-400'
                  }`}
                />
                <input
                  ref={champRechercheRef}
                  type="text"
                  autoFocus
                  autoComplete="off"
                  aria-label="Scanner un code-barres ou rechercher un produit"
                  value={recherche}
                  onChange={(e) => {
                    if (dernierCodeAffiche) setDernierCodeAffiche(null);
                    setRecherche(e.target.value);
                  }}
                  placeholder={dernierCodeAffiche ? '' : p.recherchePlaceholder}
                  className="w-full h-10 pl-9 pr-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
                />
                {!recherche && dernierCodeAffiche && (
                  <div
                    aria-live="polite"
                    className="pointer-events-none absolute inset-y-0 left-9.5 right-9 flex items-center gap-2 overflow-hidden"
                  >
                    <span className="font-mono text-sm font-medium tabular-nums text-slate-800 dark:text-slate-100 shrink-0">
                      {dernierCodeAffiche.code}
                    </span>
                    <span className="hidden sm:inline text-slate-300 dark:text-slate-600 shrink-0">
                      ·
                    </span>
                    <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400 truncate">
                      {dernierCodeAffiche.nom}
                    </span>
                  </div>
                )}
                {(recherche || dernierCodeAffiche) && (
                  <button
                    type="button"
                    onClick={() => {
                      setRecherche('');
                      setDernierCodeAffiche(null);
                      champRechercheRef.current?.focus();
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    aria-label={dict.actions.fermer}
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </form>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setScannerCameraOuvert(true)}
                  className="inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-lg border border-emerald-600/30 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/50 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <Camera className="w-4 h-4" />
                  <span>{p.scannerCameraBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setArticleLibreOuvert((o) => !o)}
                  className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                >
                  {p.articleLibreBtn}
                </button>
              </div>
            </div>

            {feedbackScan && (
              <div
                role={feedbackScan.type === 'err' ? 'alert' : 'status'}
                className={`text-xs px-3 py-2 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
                  feedbackScan.type === 'ok'
                    ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                    : 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                }`}
              >
                <div className="flex items-center gap-2">
                  <ScanBarcode className="w-3.5 h-3.5 shrink-0" />
                  <span>{feedbackScan.texte}</span>
                </div>
                {feedbackScan.codeInconnu && peutCreerProduitPos && (
                  <button
                    type="button"
                    onClick={() => {
                      const code = feedbackScan.codeInconnu!;
                      setFeedbackScan(null);
                      setCodeCreationRapide(code);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold cursor-pointer"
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
                className="space-y-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70"
              >
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    required
                    value={libreNom}
                    onChange={(e) => setLibreNom(e.target.value)}
                    placeholder={p.articleLibreNom}
                    className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    value={librePrix}
                    onChange={(e) => setLibrePrix(e.target.value)}
                    placeholder={`${p.articleLibrePrix} (${devise})`}
                    className="w-full sm:w-36 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                  <BoutonPrincipal type="submit" className="h-9 text-xs">
                    {p.articleLibreAjouter}
                  </BoutonPrincipal>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {p.articleLibreInfo}
                </p>
              </form>
            )}

            {/* Filtres par type d'article & par catégorie */}
            {(typesDisponibles.length > 1 || categories.length > 0) && (
              <div className="space-y-1.5">
                {typesDisponibles.length > 1 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    <button
                      type="button"
                      onClick={() => setTypeActif('__ALL__')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors cursor-pointer ${
                        typeActif === '__ALL__'
                          ? 'bg-slate-900 dark:bg-slate-100 border-slate-900 dark:border-slate-100 text-white dark:text-slate-900'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {p.tousTypes} ({produitsActifs.length})
                    </button>
                    {typesDisponibles.map((tItem) => (
                      <button
                        key={tItem.id}
                        type="button"
                        onClick={() => setTypeActif(tItem.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors cursor-pointer ${
                          typeActif === tItem.id
                            ? 'bg-slate-900 dark:bg-slate-100 border-slate-900 dark:border-slate-100 text-white dark:text-slate-900'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {tItem.label} ({tItem.count})
                      </button>
                    ))}
                  </div>
                )}

                {categories.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    <button
                      type="button"
                      onClick={() => setCategorieActive('__ALL__')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors cursor-pointer ${
                        categorieActive === '__ALL__'
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {p.toutesCategories}
                    </button>
                    {categories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategorieActive(cat)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors cursor-pointer ${
                          categorieActive === cat
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Grille catalogue */}
            {produitsActifs.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
                <ShoppingBag className="w-7 h-7 mx-auto text-slate-400" />
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  {p.catalogueVideTitre}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  {p.catalogueVideDesc}
                </p>
                <div className="pt-2">
                  <BoutonSecondaire onClick={() => setArticleLibreOuvert(true)}>
                    {p.articleLibreBtn}
                  </BoutonSecondaire>
                </div>
              </div>
            ) : produitsFiltres.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2.5">
                <Search className="w-5 h-5 mx-auto text-slate-400" />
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
                    className="inline-flex items-center px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {p.reinitialiserFiltres}
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
                {produitsFiltres.map((prod) => {
                  const estStocke = prod.trackInventory && prod.type !== 'service';
                  const dispo = estStocke ? obtenirStockDisponible(prod) : null;
                  const dansPanier = quantitesDansPanier[prod.id] || 0;
                  const estRupture = dispo !== null && dispo <= 0;
                  const estFaible =
                    dispo !== null && dispo > 0 && dispo <= Number(prod.reorderPoint || 0);

                  return (
                    <button
                      key={prod.id}
                      type="button"
                      onClick={() => ajouterProduitAuPanier(prod)}
                      className={`group text-left rounded-xl border p-3 bg-white dark:bg-slate-900 hover:border-emerald-500 dark:hover:border-emerald-500 transition-colors cursor-pointer flex flex-col justify-between min-h-[108px] ${
                        dansPanier > 0
                          ? 'border-emerald-500 ring-1 ring-emerald-500/30'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-1 text-[11px] font-mono text-slate-400 dark:text-slate-500">
                          <span className="truncate">{prod.barcode || prod.sku}</span>
                          {dansPanier > 0 && (
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums shrink-0">
                              ×{dansPanier}
                            </span>
                          )}
                        </div>
                        <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 line-clamp-2 leading-snug">
                          {prod.name}
                        </p>
                      </div>
                      <div className="pt-2.5 mt-auto flex items-baseline justify-between gap-1.5 border-t border-slate-100 dark:border-slate-800/80">
                        <span className="text-sm font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                          {formaterMontant(prod.salePriceCents, devise)}
                        </span>
                        <span
                          className={`text-[11px] font-mono tabular-nums truncate ${
                            !estStocke
                              ? 'text-slate-400 dark:text-slate-500'
                              : estRupture
                                ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                : estFaible
                                  ? 'text-amber-600 dark:text-amber-400 font-medium'
                                  : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {!estStocke
                            ? p.serviceLabel
                            : estRupture
                              ? t('pos.stockEpuise', undefined, { qty: dispo ?? 0 })
                              : t('pos.enStock', undefined, { qty: dispo ?? 0 })}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* COLONNE DROITE : PANIER & ENCAISSEMENT */}
          <aside className="lg:col-span-5 xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col lg:sticky lg:top-16 overflow-hidden">
            {/* En-tête panier */}
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-sm font-display font-bold text-slate-900 dark:text-slate-100 truncate">
                  {p.panierTitre}
                </h2>
                {calculsPanier.nbArticles > 0 && (
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    ({calculsPanier.nbArticles})
                  </span>
                )}
              </div>
              {panier.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setPanier([]);
                    setRemiseGlobalePct(0);
                    setMontantRemisSaisi('');
                  }}
                  className="text-xs text-rose-600 dark:text-rose-400 hover:underline font-medium cursor-pointer"
                >
                  {p.viderPanier}
                </button>
              )}
            </div>

            {/* Client */}
            <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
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
                {(entreprise.customers || [])
                  .filter((c) => c.isActive !== false && c.code !== 'CPT-POS')
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>

            {/* Lignes du panier */}
            <div className="max-h-[290px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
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
                  return (
                    <div key={ligne.key} className="px-4 py-2.5 flex items-start gap-2">
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {ligne.description}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-mono tabular-nums">
                            {formaterMontant(ligne.unitPriceCents, devise)}
                          </span>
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
                            setPanier((prev) =>
                              prev.map((x) => (x.key === ligne.key ? { ...x, quantity: val } : x))
                            );
                          }}
                          className="w-10 h-6 text-center text-xs font-mono tabular-nums bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setPanier((prev) =>
                              prev.map((x) =>
                                x.key === ligne.key
                                  ? { ...x, quantity: Number((x.quantity + 1).toFixed(3)) }
                                  : x
                              )
                            )
                          }
                          className="w-6 h-6 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          aria-label="+"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>

                      {/* Total ligne + suppression */}
                      <div className="text-right shrink-0 w-20">
                        <div className="text-xs font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {formaterMontant(ligneCalc?.totalCents ?? 0, devise)}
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
                  );
                })
              )}
            </div>

            {/* Remise globale & totaux */}
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-2 text-xs">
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
              <div className="flex justify-between text-slate-600 dark:text-slate-300">
                <span>{p.sousTotal}</span>
                <span className="font-mono tabular-nums">
                  {formaterMontant(calculsPanier.subtotalCents, devise)}
                </span>
              </div>
              {calculsPanier.discountTotalCents > 0 && (
                <div className="flex justify-between text-amber-700 dark:text-amber-400">
                  <span>{p.remises}</span>
                  <span className="font-mono tabular-nums">
                    -{formaterMontant(calculsPanier.discountTotalCents, devise)}
                  </span>
                </div>
              )}
              {calculsPanier.taxTotalCents > 0 && (
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>{p.taxes}</span>
                  <span className="font-mono tabular-nums">
                    {formaterMontant(calculsPanier.taxTotalCents, devise)}
                  </span>
                </div>
              )}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-baseline justify-between">
                <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {p.totalAPayer}
                </span>
                <span className="text-2xl font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                  {formaterMontant(calculsPanier.totalCents, devise)}
                </span>
              </div>
            </div>

            {/* Paiement & rendu monnaie */}
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {p.modePaiementLabel}
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {optionsPaiement.map((opt) => (
                    <button
                      key={opt.cle}
                      type="button"
                      onClick={() => setOptionPaiement(opt.cle)}
                      className={`py-1.5 px-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer truncate ${
                        optionPaiement === opt.cle
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-600 text-emerald-700 dark:text-emerald-300 font-semibold'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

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

              {optionPaiementCourante.methode === 'especes' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="pos-tendered"
                      className="text-xs font-medium text-slate-600 dark:text-slate-300"
                    >
                      {t('pos.montantRemisLabel', undefined, { devise })}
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
                          {formaterMontant(cents, devise)}
                        </button>
                      ))}
                    </div>
                  )}

                  {calculsPanier.totalCents > 0 && (
                    <div
                      className={`flex items-center justify-between px-3 py-2 rounded-lg border text-xs ${
                        especesInsuffisantes
                          ? 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                          : 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                      }`}
                    >
                      {especesInsuffisantes ? (
                        <span className="font-medium">
                          {t('pos.manqueACollecter', undefined, {
                            montant: formaterMontant(
                              calculsPanier.totalCents - montantRemisCents,
                              devise
                            ),
                          })}
                        </span>
                      ) : (
                        <>
                          <span className="font-medium">{p.renduMonnaieLabel}</span>
                          <span className="text-base font-mono tabular-nums font-bold">
                            {formaterMontant(renduMonnaieCents, devise)}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              <input
                type="text"
                value={noteTicket}
                onChange={(e) => setNoteTicket(e.target.value)}
                placeholder={p.noteTicketPlaceholder}
                className="w-full h-8 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
              />

              <BoutonPrincipal
                type="button"
                disabled={encaissementEnCours || panier.length === 0 || especesInsuffisantes}
                onClick={() => void encaisser()}
                className="w-full h-11 justify-center text-sm font-semibold"
              >
                <CreditCard className="w-4 h-4" />
                {encaissementEnCours
                  ? p.encaissementEnCours
                  : enLigne
                    ? p.boutonEncaisser
                    : p.boutonEncaisserHorsLigne}
              </BoutonPrincipal>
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
              <div className="mt-1 text-xl font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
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
              <BoutonSecondaire onClick={lancerImpressionRapportZ} disabled={resumeZ.count === 0}>
                <Printer className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">{p.imprimerRapportZ}</span>
              </BoutonSecondaire>
            </div>
          </div>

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
                          <button
                            type="button"
                            onClick={() => setTicketAffiche(tk)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            {p.reimprimer}
                          </button>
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
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {t('pos.enAttenteCourt', undefined, { n: fileAttente.length })}
                </span>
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
                        <td className="py-2.5 px-4 max-w-[220px]">
                          {item.lastError ? (
                            <span className="text-rose-600 dark:text-rose-400 font-medium break-words">
                              {p.statutErreur}: {item.lastError}
                            </span>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 font-medium">
                              {p.statutEnAttente}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="flex items-center justify-end gap-1.5">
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
                  <span>{p.ticket.numero}:</span>
                  <span className="font-bold">{ticketAffiche.receiptNumber}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>{p.ticket.date}:</span>
                  <span className="tabular-nums">
                    {ticketAffiche.occurredAt.replace('T', ' ').slice(0, 16)}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>{p.ticket.caissier}:</span>
                  <span className="truncate">{ticketAffiche.cashierName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>{p.ticket.client}:</span>
                  <span className="truncate">{ticketAffiche.customerName}</span>
                </div>
              </div>

              <div className="border-t border-dashed border-slate-400 my-2" />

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
                  </div>
                ))}
              </div>

              <div className="border-t border-dashed border-slate-400 my-2" />

              <div className="space-y-0.5 tabular-nums">
                <div className="flex justify-between">
                  <span>{p.ticket.sousTotal}</span>
                  <span>
                    {formaterMontant(ticketAffiche.subtotalCents, ticketAffiche.currency as CodeDevise)}
                  </span>
                </div>
                {ticketAffiche.discountTotalCents > 0 && (
                  <div className="flex justify-between">
                    <span>{p.ticket.remise}</span>
                    <span>
                      -
                      {formaterMontant(
                        ticketAffiche.discountTotalCents,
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
                <div className="flex justify-between font-bold text-sm pt-1">
                  <span>{p.ticket.netAPayer}</span>
                  <span>
                    {formaterMontant(ticketAffiche.totalCents, ticketAffiche.currency as CodeDevise)}
                  </span>
                </div>
              </div>

              <div className="border-t border-dashed border-slate-400 my-2" />

              <div className="space-y-0.5 text-[11px] tabular-nums">
                <div className="flex justify-between">
                  <span>{p.ticket.paiement}</span>
                  <span className="font-bold">{ticketAffiche.paymentChannelLabel}</span>
                </div>
                {(ticketAffiche.paymentMethod === 'especes' || ticketAffiche.changeDueCents > 0) && (
                  <>
                    <div className="flex justify-between">
                      <span>{p.ticket.remis}</span>
                      <span>
                        {formaterMontant(
                          ticketAffiche.amountTenderedCents,
                          ticketAffiche.currency as CodeDevise
                        )}
                      </span>
                    </div>
                    <div className="flex justify-between font-bold">
                      <span>{p.ticket.rendu}</span>
                      <span>
                        {formaterMontant(
                          ticketAffiche.changeDueCents,
                          ticketAffiche.currency as CodeDevise
                        )}
                      </span>
                    </div>
                  </>
                )}
              </div>

              {ticketAffiche.isOfflinePending && (
                <div className="mt-2 border border-dashed border-slate-700 py-1 px-2 text-center text-[9px] font-bold">
                  {p.ticket.horsLigneNote}
                </div>
              )}

              <div className="border-t border-dashed border-slate-400 my-2" />
              <div className="text-center text-[10px] text-slate-600">{p.ticket.merci}</div>
            </div>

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
    </div>
  );
}
