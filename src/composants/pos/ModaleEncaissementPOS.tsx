// ============================================================================
// MODALE D'ENCAISSEMENT CAISSE POS — PAIEMENT SIMPLE & MIXTE MULTI-DEVISES
// Centralise la sélection des moyens de paiement, les formulaires dynamiques
// (Espèces, Carte TPE, Virement, Chèque, Mobile Money, Crédit client) et le
// suivi temps réel du rendu monnaie sans casser les API existantes.
// ============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CreditCard,
  FileCheck2,
  Globe,
  Landmark,
  Plus,
  Smartphone,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import type { Client, CodeDevise, CompteBancaire } from '../../types/comptabilite';
import {
  MOYENS_PAIEMENT_OFFICIELS,
  type CodeMoyenPaiement,
  type MoyenPaiementDefinition,
} from '../../services/moyensPaiement';
import type {
  LignePaiementPosPayload,
  MethodePaiementPos,
} from '../../services/servicePosHorsLigne';
import { formaterMontant } from '../../utilitaires/monnaie';
import { BoutonPrincipal, BoutonSecondaire } from '../interface/ComposantsCommuns';
import { BoutonCopier } from '../paiement/ElementsPaiement';

export type CategorieEncaissementPos =
  | 'especes'
  | 'carte'
  | 'virement'
  | 'cheque'
  | 'mobile_money'
  | 'credit_client';

type MarqueCarteTpe = 'visa' | 'mastercard' | 'amex';
type FournisseurMobileMoney = 'moncash' | 'natcash_agent';
type CodeBanqueVirement = 'sogebank_gds' | 'sogebank_usd' | 'unibank_usd' | 'zelle_usd';

const BANQUES_CHEQUE = [
  'Sogebank',
  'Unibank',
  'BNC',
  'BUH',
  'Capital Bank',
  'Autre banque',
] as const;

const MARQUES_CARTE_TPE: Array<{ id: MarqueCarteTpe; label: string; logoUrl: string }> = [
  { id: 'visa', label: 'Visa', logoUrl: '/visa.svg' },
  { id: 'mastercard', label: 'Mastercard', logoUrl: '/mastercard.svg' },
  { id: 'amex', label: 'Amex', logoUrl: '/amex.svg' },
];

const CODES_VIREMENT: CodeBanqueVirement[] = [
  'sogebank_gds',
  'sogebank_usd',
  'unibank_usd',
  'zelle_usd',
];

const CODES_MOBILE_MONEY: FournisseurMobileMoney[] = ['moncash', 'natcash_agent'];

const BILLETS_RAPIDES_HTG = [500, 1000, 2500, 5000, 10000];
const BILLETS_RAPIDES_USD = [10, 20, 50, 100, 500];

export interface PaiementAjouteModal {
  id: string;
  method: MethodePaiementPos;
  channelLabel: string;
  currency: string;
  exchangeRate: number;
  originalAmountCents: number;
  amountCents: number;
  reference?: string;
  tenderedOrigCents?: number;
  tenderedTicketCents?: number;
  changeTicketCents?: number;
  detailTexte?: string;
  isCheckPending?: boolean;
}

export interface ResultatValidationEncaissementPOS {
  payments: LignePaiementPosPayload[];
  paymentMethod: MethodePaiementPos;
  paymentChannelLabel: string;
  amountTenderedCents: number;
  changeDueCents: number;
  creditBalanceCents: number;
  bankAccountId?: string;
  notes?: string;
}

export interface ModaleEncaissementPOSProps {
  open: boolean;
  onClose: () => void;
  totalTicketCents: number;
  deviseTicket: CodeDevise | string;
  devisesDisponibles: string[];
  obtenirTauxDeviseVersBase: (codeDevise: string) => number;
  fxTxToBase: number;
  categorieInitiale?: CategorieEncaissementPos;
  fournisseurMobileInitial?: FournisseurMobileMoney;
  modeMixteInitial?: boolean;
  clientSel?: Client;
  clientNomAffiche: string;
  creditClientAutorise: boolean;
  clientCreditInfo?: { limitCents: number; usedCents: number; availableCents: number } | null;
  bankAccounts: CompteBancaire[];
  compteBancaireId: string;
  onChangeCompteBancaire: (id: string) => void;
  noteTicket: string;
  onChangeNoteTicket: (note: string) => void;
  enLigne: boolean;
  encaissementEnCours: boolean;
  erreurExterne?: string;
  peutPayerEnLigne?: boolean;
  onOuvrirPaiementEnLigne?: () => void;
  onValiderEncaissement: (resultat: ResultatValidationEncaissementPOS) => Promise<void> | void;
}

function arrondirCents(val: number): number {
  return Math.max(0, Math.round(val));
}

function parserMontantEnCents(texte: string): number {
  const propre = texte.replace(/\s+/g, '').replace(',', '.').trim();
  if (!propre) return 0;
  const n = Number(propre);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100);
}

function centsVersInput(cents: number): string {
  return (Math.max(0, cents) / 100).toFixed(2);
}

function obtenirMoyenOfficiel(code: CodeMoyenPaiement): MoyenPaiementDefinition | undefined {
  return MOYENS_PAIEMENT_OFFICIELS.find((m) => m.code === code);
}

function libelleBanqueCourt(moyen: MoyenPaiementDefinition): string {
  if (moyen.code === 'natcash_agent') return 'NatCash';
  if (moyen.code === 'moncash') return 'MonCash';
  if (moyen.code === 'sogebank_usd') return 'Sogebank US';
  if (moyen.code === 'unibank_usd') return 'Unibank US';
  return moyen.name;
}

function placeholderReferenceVirement(code: CodeBanqueVirement): string {
  if (code === 'sogebank_gds') return 'Ex. SG-HTG-2026-04921 (bordereau Sogebank GDS)';
  if (code === 'sogebank_usd') return 'Ex. SG-USD-2026-08142 (bordereau Sogebank US)';
  if (code === 'unibank_usd') return 'Ex. UB-USD-2026-19304 (bordereau Unibank US)';
  return 'Ex. ZELLE-CONF-83921 (ID confirmation Zelle)';
}

export function ModaleEncaissementPOS({
  open,
  onClose,
  totalTicketCents,
  deviseTicket,
  devisesDisponibles,
  obtenirTauxDeviseVersBase,
  fxTxToBase,
  categorieInitiale = 'especes',
  fournisseurMobileInitial = 'moncash',
  modeMixteInitial = false,
  clientSel,
  clientNomAffiche,
  creditClientAutorise,
  clientCreditInfo,
  bankAccounts,
  compteBancaireId,
  onChangeCompteBancaire,
  noteTicket,
  onChangeNoteTicket,
  enLigne,
  encaissementEnCours,
  erreurExterne,
  peutPayerEnLigne = false,
  onOuvrirPaiementEnLigne,
  onValiderEncaissement,
}: ModaleEncaissementPOSProps) {
  const devTicket = String(deviseTicket || 'HTG').toUpperCase();

  const [categorie, setCategorie] = useState<CategorieEncaissementPos>(categorieInitiale);
  const [paiementsAjoutes, setPaiementsAjoutes] = useState<PaiementAjouteModal[]>([]);
  const [montantSaisi, setMontantSaisi] = useState('');
  const [erreurLocale, setErreurLocale] = useState('');

  // Espèces
  const [deviseEspeces, setDeviseEspeces] = useState<string>(devTicket);
  const [montantRemisSaisi, setMontantRemisSaisi] = useState('');

  // Carte TPE
  const [marqueCarte, setMarqueCarte] = useState<MarqueCarteTpe>('visa');
  const [quatreChiffres, setQuatreChiffres] = useState('');
  const [refAutorisationCarte, setRefAutorisationCarte] = useState('');

  // Virement bancaire
  const [banqueVirement, setBanqueVirement] = useState<CodeBanqueVirement>('sogebank_gds');
  const [refVirement, setRefVirement] = useState('');

  // Chèque
  const [banqueCheque, setBanqueCheque] = useState<string>(BANQUES_CHEQUE[0]);
  const [numeroCheque, setNumeroCheque] = useState('');

  // Mobile Money
  const [fournisseurMobile, setFournisseurMobile] =
    useState<FournisseurMobileMoney>(fournisseurMobileInitial);
  const [refMobileMoney, setRefMobileMoney] = useState('');

  // Crédit client
  const [echeanceCredit, setEcheanceCredit] = useState('');
  const [refCredit, setRefCredit] = useState('');

  // Taux de conversion fiable HTG <-> USD même si l'entreprise n'a pas encore configuré de taux personnalisé
  const tauxVersTicket = useMemo(() => {
    const calculer = (devSource: string): number => {
      const src = String(devSource || devTicket).toUpperCase();
      if (src === devTicket) return 1;
      const fxSrc = obtenirTauxDeviseVersBase(src);
      const fxBase = fxTxToBase > 0 ? fxTxToBase : 1;
      if (fxSrc > 0 && fxSrc !== 1) return fxSrc / fxBase;
      if (devTicket === 'HTG' && src === 'USD') return 133;
      if (devTicket === 'USD' && src === 'HTG') return 1 / 133;
      return 1;
    };
    return calculer;
  }, [devTicket, fxTxToBase, obtenirTauxDeviseVersBase]);

  const tauxUsdVersHtg = useMemo(() => {
    const t = devTicket === 'HTG' ? tauxVersTicket('USD') : 1 / (tauxVersTicket('HTG') || 1 / 133);
    return t > 1 ? t : 133;
  }, [devTicket, tauxVersTicket]);

  const convertirEnTicketCents = (origCents: number, currency: string): number => {
    const dev = String(currency || devTicket).toUpperCase();
    if (dev === devTicket) return arrondirCents(origCents);
    return arrondirCents(origCents * tauxVersTicket(dev));
  };

  const convertirDepuisTicketCents = (ticketCents: number, targetCurrency: string): number => {
    const dev = String(targetCurrency || devTicket).toUpperCase();
    if (dev === devTicket) return arrondirCents(ticketCents);
    const rate = tauxVersTicket(dev);
    if (!rate || rate <= 0) return arrondirCents(ticketCents);
    return arrondirCents(ticketCents / rate);
  };

  const moyensVirement = useMemo(
    () =>
      CODES_VIREMENT.map((c) => obtenirMoyenOfficiel(c)).filter(Boolean) as MoyenPaiementDefinition[],
    []
  );

  const moyenVirementActif = useMemo(
    () => obtenirMoyenOfficiel(banqueVirement) || moyensVirement[0],
    [banqueVirement, moyensVirement]
  );

  const moyensMobile = useMemo(
    () =>
      CODES_MOBILE_MONEY.map((c) => obtenirMoyenOfficiel(c)).filter(
        Boolean
      ) as MoyenPaiementDefinition[],
    []
  );

  const devisesEspecesDisponibles = useMemo(() => {
    const set = new Set<string>(['HTG', 'USD']);
    set.add(devTicket);
    devisesDisponibles.forEach((d) => {
      if (d === 'HTG' || d === 'USD' || d === devTicket) set.add(d);
    });
    return Array.from(set);
  }, [devTicket, devisesDisponibles]);

  const deviseCouranteCategorie = useMemo((): string => {
    if (categorie === 'especes') return deviseEspeces;
    if (categorie === 'mobile_money') return 'HTG';
    if (categorie === 'virement' && moyenVirementActif) return moyenVirementActif.currency;
    return devTicket;
  }, [categorie, devTicket, deviseEspeces, moyenVirementActif]);

  // Initialisation propre à l'ouverture
  useEffect(() => {
    if (!open) return;
    setCategorie(categorieInitiale);
    setFournisseurMobile(fournisseurMobileInitial);
    setPaiementsAjoutes([]);
    setDeviseEspeces(devTicket);
    setMontantSaisi(modeMixteInitial ? '' : centsVersInput(totalTicketCents));
    setMontantRemisSaisi('');
    setMarqueCarte('visa');
    setQuatreChiffres('');
    setRefAutorisationCarte('');
    setBanqueVirement(devTicket === 'USD' ? 'sogebank_usd' : 'sogebank_gds');
    setRefVirement('');
    setBanqueCheque(BANQUES_CHEQUE[0]);
    setNumeroCheque('');
    setRefMobileMoney('');
    setEcheanceCredit('');
    setRefCredit('');
    setErreurLocale('');
  }, [categorieInitiale, devTicket, fournisseurMobileInitial, modeMixteInitial, open, totalTicketCents]);

  // Fermeture par Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !encaissementEnCours) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [encaissementEnCours, onClose, open]);

  const dejaSaisiTicketCents = useMemo(
    () => paiementsAjoutes.reduce((acc, p) => acc + p.amountCents, 0),
    [paiementsAjoutes]
  );

  const resteAvantBrouillonTicketCents = Math.max(0, totalTicketCents - dejaSaisiTicketCents);

  // Recalcule le montant pré-rempli lors d'un changement de catégorie ou devise (s'il est vide ou correspondait à l'ancien reste)
  const preRemplirRestePourDevise = (targetCurrency: string) => {
    const conv = convertirDepuisTicketCents(resteAvantBrouillonTicketCents, targetCurrency);
    setMontantSaisi(conv > 0 ? centsVersInput(conv) : '');
    setErreurLocale('');
  };

  const changerCategorie = (cat: CategorieEncaissementPos) => {
    if (cat === 'credit_client' && (!creditClientAutorise || !clientSel)) return;
    setCategorie(cat);
    setErreurLocale('');
    const nextDev =
      cat === 'especes'
        ? deviseEspeces
        : cat === 'mobile_money'
          ? 'HTG'
          : cat === 'virement'
            ? (obtenirMoyenOfficiel(banqueVirement)?.currency || devTicket)
            : devTicket;
    if (!modeMixteInitial || !montantSaisi.trim()) {
      preRemplirRestePourDevise(nextDev);
    } else {
      preRemplirRestePourDevise(nextDev);
    }
  };

  const montantSaisiOrigCents = parserMontantEnCents(montantSaisi);
  const montantSaisiTicketCents =
    montantSaisiOrigCents > 0
      ? convertirEnTicketCents(montantSaisiOrigCents, deviseCouranteCategorie)
      : 0;

  // Pour les espèces, le montant réellement remis par le client peut être saisi à part
  const montantRemisOrigCents =
    categorie === 'especes'
      ? montantRemisSaisi.trim()
        ? parserMontantEnCents(montantRemisSaisi)
        : montantSaisiOrigCents
      : montantSaisiOrigCents;

  const montantRemisTicketCents =
    categorie === 'especes'
      ? convertirEnTicketCents(montantRemisOrigCents, deviseEspeces)
      : montantSaisiTicketCents;

  const ecartEspecesOrigCents =
    categorie === 'especes' ? montantRemisOrigCents - montantSaisiOrigCents : 0;
  const ecartEspecesTicketCents =
    categorie === 'especes' ? montantRemisTicketCents - montantSaisiTicketCents : 0;

  const autreDevisePourEspeces = deviseEspeces === 'HTG' ? 'USD' : 'HTG';
  const autreDevisePourTicket = devTicket === 'HTG' ? 'USD' : 'HTG';

  const convertirVersAutreDevise = (cents: number, devSource: string): number => {
    const abs = Math.abs(cents);
    if (devSource === 'HTG') return arrondirCents(abs / tauxUsdVersHtg);
    if (devSource === 'USD') return arrondirCents(abs * tauxUsdVersHtg);
    return abs;
  };

  // Suivi global temps réel : paiements déjà ajoutés + brouillon en cours
  const brouillonCouvertTicketCents =
    categorie === 'especes'
      ? Math.min(
          montantSaisiTicketCents > 0 ? montantSaisiTicketCents : resteAvantBrouillonTicketCents,
          montantRemisTicketCents
        )
      : montantSaisiTicketCents;

  const totalRecuTempsReelTicketCents =
    dejaSaisiTicketCents +
    (categorie === 'especes' ? montantRemisTicketCents : montantSaisiTicketCents);

  const totalCouvertTempsReelTicketCents =
    dejaSaisiTicketCents + (brouillonCouvertTicketCents > 0 ? brouillonCouvertTicketCents : 0);

  const resteTempsReelTicketCents = Math.max(0, totalTicketCents - totalCouvertTempsReelTicketCents);
  const monnaieTempsReelTicketCents = Math.max(0, totalRecuTempsReelTicketCents - totalTicketCents);

  // Construit une ligne de paiement depuis le formulaire courant
  const construireBrouillon = (
    opts?: { pourValidationFinale?: boolean }
  ): { ligne?: PaiementAjouteModal; erreur?: string } => {
    const dev = deviseCouranteCategorie;
    const origCents = montantSaisiOrigCents;
    if (origCents <= 0) {
      return { erreur: 'Saisissez un montant supérieur à 0,00.' };
    }

    const amountTicketCents = convertirEnTicketCents(origCents, dev);
    const exRate = dev === devTicket ? fxTxToBase : tauxVersTicket(dev) * (fxTxToBase || 1);

    if (categorie === 'especes') {
      const remisOrig = montantRemisSaisi.trim() ? parserMontantEnCents(montantRemisSaisi) : origCents;
      const remisTicket = convertirEnTicketCents(remisOrig, dev);
      if (remisTicket < amountTicketCents) {
        return {
          erreur: 'Le montant remis par le client est inférieur au montant à régler en espèces.',
        };
      }
      const monnaieTicket = Math.max(0, remisTicket - amountTicketCents);
      const refParts: string[] = [];
      if (dev !== devTicket) {
        refParts.push(`Reçu ${formaterMontant(remisOrig, dev as CodeDevise)}`);
      }
      return {
        ligne: {
          id: `pm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          method: 'especes',
          channelLabel: 'Espèces',
          currency: dev,
          exchangeRate: exRate,
          originalAmountCents: remisOrig,
          amountCents: opts?.pourValidationFinale ? remisTicket : amountTicketCents,
          tenderedOrigCents: remisOrig,
          tenderedTicketCents: remisTicket,
          changeTicketCents: monnaieTicket,
          reference: refParts.length > 0 ? refParts.join(' · ') : undefined,
          detailTexte: `Reçu ${formaterMontant(remisTicket, devTicket as CodeDevise)} / Rendu ${formaterMontant(monnaieTicket, devTicket as CodeDevise)}`,
        },
      };
    }

    if (categorie === 'carte') {
      const brandLabel = MARQUES_CARTE_TPE.find((m) => m.id === marqueCarte)?.label || 'Carte';
      const digits = quatreChiffres.replace(/\D/g, '').slice(0, 4);
      const refParts: string[] = [];
      if (digits.length > 0 && digits.length < 4) {
        return { erreur: 'Veuillez saisir les 4 derniers chiffres exacts de la carte.' };
      }
      if (digits.length === 4) refParts.push(`•••• ${digits}`);
      if (refAutorisationCarte.trim()) refParts.push(`AUTH ${refAutorisationCarte.trim()}`);
      return {
        ligne: {
          id: `pm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          method: 'carte',
          channelLabel: `Carte ${brandLabel}`,
          currency: devTicket,
          exchangeRate: fxTxToBase,
          originalAmountCents: origCents,
          amountCents: amountTicketCents,
          reference: refParts.length > 0 ? refParts.join(' · ').slice(0, 80) : undefined,
          detailTexte: refParts.length > 0 ? refParts.join(' · ') : `${brandLabel} TPE`,
        },
      };
    }

    if (categorie === 'virement') {
      const banqueNom = moyenVirementActif ? libelleBanqueCourt(moyenVirementActif) : 'Virement';
      const refTrim = refVirement.trim();
      if (!refTrim) {
        return {
          erreur: `Veuillez saisir la référence du virement / bordereau (${banqueNom}).`,
        };
      }
      return {
        ligne: {
          id: `pm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          method: 'virement',
          channelLabel: `Virement ${banqueNom}`,
          currency: dev,
          exchangeRate: exRate,
          originalAmountCents: origCents,
          amountCents: amountTicketCents,
          reference: refTrim.slice(0, 80),
          detailTexte: `${banqueNom} · ${refTrim}`,
        },
      };
    }

    if (categorie === 'cheque') {
      const numTrim = numeroCheque.trim();
      if (!numTrim) {
        return { erreur: 'Veuillez saisir le numéro du chèque.' };
      }
      const refCheque = `N° ${numTrim} · À vérifier`;
      return {
        ligne: {
          id: `pm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          method: 'cheque',
          channelLabel: `Chèque (${banqueCheque})`,
          currency: devTicket,
          exchangeRate: fxTxToBase,
          originalAmountCents: origCents,
          amountCents: amountTicketCents,
          reference: refCheque.slice(0, 80),
          detailTexte: `${banqueCheque} · N° ${numTrim} (À vérifier)`,
          isCheckPending: true,
        },
      };
    }

    if (categorie === 'mobile_money') {
      const nomMM = fournisseurMobile === 'natcash_agent' ? 'NatCash' : 'MonCash';
      const refTrim = refMobileMoney.trim();
      if (!refTrim) {
        return { erreur: `Veuillez saisir l’ID de transaction ${nomMM}.` };
      }
      return {
        ligne: {
          id: `pm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          method: 'mobile_money',
          channelLabel: nomMM,
          currency: 'HTG',
          exchangeRate: exRate,
          originalAmountCents: origCents,
          amountCents: amountTicketCents,
          reference: refTrim.slice(0, 80),
          detailTexte: `${nomMM} · ${refTrim}`,
        },
      };
    }

    // Crédit client
    if (!creditClientAutorise || !clientSel) {
      return { erreur: 'Sélectionnez un client enregistré pour vendre à crédit.' };
    }
    const creditDejaAjoute = paiementsAjoutes
      .filter((p) => p.method === 'credit_client')
      .reduce((acc, p) => acc + p.amountCents, 0);
    if (
      clientCreditInfo &&
      creditDejaAjoute + amountTicketCents > clientCreditInfo.availableCents
    ) {
      return {
        erreur: `Plafond de crédit dépassé (disponible : ${formaterMontant(clientCreditInfo.availableCents, devTicket as CodeDevise)}).`,
      };
    }
    const refParts: string[] = [];
    if (echeanceCredit.trim()) refParts.push(`Éch. ${echeanceCredit.trim()}`);
    if (refCredit.trim()) refParts.push(refCredit.trim());
    return {
      ligne: {
        id: `pm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        method: 'credit_client',
        channelLabel: 'Crédit client',
        currency: devTicket,
        exchangeRate: fxTxToBase,
        originalAmountCents: origCents,
        amountCents: amountTicketCents,
        reference: refParts.length > 0 ? refParts.join(' · ').slice(0, 80) : undefined,
        detailTexte:
          refParts.length > 0
            ? `${clientSel.name} · ${refParts.join(' · ')}`
            : clientSel.name,
      },
    };
  };

  const ajouterPaiementPartiel = () => {
    const { ligne, erreur } = construireBrouillon({ pourValidationFinale: false });
    if (erreur || !ligne) {
      setErreurLocale(erreur || 'Impossible d’ajouter ce paiement.');
      return;
    }

    // Évite qu'un paiement non-espèces dépasse inutilement le reste
    if (ligne.method !== 'especes' && ligne.amountCents > resteAvantBrouillonTicketCents + 1) {
      const capTicket = resteAvantBrouillonTicketCents;
      ligne.amountCents = capTicket;
      ligne.originalAmountCents = convertirDepuisTicketCents(capTicket, ligne.currency);
    }

    const prochaineListe = [...paiementsAjoutes, ligne];
    setPaiementsAjoutes(prochaineListe);
    setErreurLocale('');

    const nouveauTotal = prochaineListe.reduce((acc, p) => acc + p.amountCents, 0);
    const nouveauReste = Math.max(0, totalTicketCents - nouveauTotal);
    const prochainMontant = convertirDepuisTicketCents(nouveauReste, deviseCouranteCategorie);
    setMontantSaisi(nouveauReste > 0 ? centsVersInput(prochainMontant) : '');
    setMontantRemisSaisi('');
    setQuatreChiffres('');
    setRefAutorisationCarte('');
    setRefVirement('');
    setNumeroCheque('');
    setRefMobileMoney('');
    setRefCredit('');
  };

  const retirerPaiement = (id: string) => {
    const suivante = paiementsAjoutes.filter((p) => p.id !== id);
    setPaiementsAjoutes(suivante);
    const nouveauTotal = suivante.reduce((acc, p) => acc + p.amountCents, 0);
    const nouveauReste = Math.max(0, totalTicketCents - nouveauTotal);
    if (nouveauReste > 0 && !montantSaisi.trim()) {
      setMontantSaisi(centsVersInput(convertirDepuisTicketCents(nouveauReste, deviseCouranteCategorie)));
    }
    setErreurLocale('');
  };

  const peutAjouterPartiel =
    resteAvantBrouillonTicketCents > 0 &&
    montantSaisiTicketCents > 0 &&
    montantSaisiTicketCents < resteAvantBrouillonTicketCents;

  const ticketDejaCouvertParListe =
    totalTicketCents > 0 && dejaSaisiTicketCents >= totalTicketCents;

  const peutValider =
    totalTicketCents > 0 &&
    !encaissementEnCours &&
    (ticketDejaCouvertParListe || resteTempsReelTicketCents === 0);

  const validerTout = async () => {
    if (encaissementEnCours) return;
    setErreurLocale('');

    let listeFinale = [...paiementsAjoutes];

    // Si la liste ajoutée ne couvre pas encore tout le ticket, intègre automatiquement le brouillon courant
    if (dejaSaisiTicketCents < totalTicketCents) {
      const { ligne, erreur } = construireBrouillon({ pourValidationFinale: true });
      if (erreur || !ligne) {
        setErreurLocale(erreur || 'Complétez le paiement pour couvrir le ticket.');
        return;
      }
      listeFinale = [...listeFinale, ligne];
    }

    // Calcule totaux exacts espèces / monnaie rendue / crédit client
    const totalPayeEffectif = listeFinale.reduce(
      (acc, pm) =>
        acc + (pm.method === 'especes' ? pm.tenderedTicketCents ?? pm.amountCents : pm.amountCents),
      0
    );
    if (totalPayeEffectif < totalTicketCents) {
      setErreurLocale('Le montant total saisi ne couvre pas encore le montant du ticket.');
      return;
    }

    const totalMonnaie = Math.max(0, totalPayeEffectif - totalTicketCents);
    const totalCredit = listeFinale
      .filter((pm) => pm.method === 'credit_client')
      .reduce((acc, pm) => acc + pm.amountCents, 0);

    // Payload conforme au backend existant : pour chaque paiement espèces, amountCents = montant reçu pour ce règlement
    const payloadPayments: LignePaiementPosPayload[] = listeFinale.map((pm) => ({
      method: pm.method,
      channelLabel: pm.channelLabel,
      currency: pm.currency,
      exchangeRate: pm.exchangeRate,
      originalAmountCents:
        pm.method === 'especes' ? pm.tenderedOrigCents ?? pm.originalAmountCents : pm.originalAmountCents,
      amountCents:
        pm.method === 'especes' ? pm.tenderedTicketCents ?? pm.amountCents : pm.amountCents,
      ...(pm.reference ? { reference: pm.reference.slice(0, 80) } : {}),
      ...(compteBancaireId ? { bankAccountId: compteBancaireId } : {}),
    }));

    const methodePrincipale: MethodePaiementPos =
      payloadPayments.find((pm) => pm.method !== 'credit_client')?.method ||
      payloadPayments[0].method;

    const canalPrincipal =
      payloadPayments.length > 1
        ? payloadPayments
            .map((pm) => pm.channelLabel || pm.method)
            .join(' + ')
            .slice(0, 60)
        : payloadPayments[0].channelLabel || payloadPayments[0].method;

    const aCheque = listeFinale.some((pm) => pm.isCheckPending);
    const noteBase = noteTicket.trim();
    const noteFinale =
      aCheque && !/ch[eè]que.*v[eé]rifier/i.test(noteBase)
        ? [noteBase, 'Chèque en attente — À vérifier'].filter(Boolean).join(' · ')
        : noteBase || undefined;

    await onValiderEncaissement({
      payments: payloadPayments,
      paymentMethod: methodePrincipale,
      paymentChannelLabel: canalPrincipal,
      amountTenderedCents: totalPayeEffectif,
      changeDueCents: totalMonnaie,
      creditBalanceCents: totalCredit,
      bankAccountId: compteBancaireId || undefined,
      notes: noteFinale,
    });
  };

  if (!open) return null;

  const categoriesCards: Array<{
    id: CategorieEncaissementPos;
    label: string;
    desc: string;
    icon: React.ComponentType<{ className?: string }>;
    disabled?: boolean;
  }> = [
    {
      id: 'especes',
      label: 'Espèces',
      desc: 'HTG / USD & rendu monnaie',
      icon: Banknote,
    },
    {
      id: 'carte',
      label: 'Carte TPE',
      desc: 'Visa, Mastercard, Amex',
      icon: CreditCard,
    },
    {
      id: 'virement',
      label: 'Virement bancaire',
      desc: 'Sogebank, Unibank, Zelle',
      icon: Landmark,
    },
    {
      id: 'cheque',
      label: 'Chèque',
      desc: 'Vérification bancaire',
      icon: FileCheck2,
    },
    {
      id: 'mobile_money',
      label: 'Mobile Money',
      desc: 'MonCash / NatCash',
      icon: Smartphone,
    },
    ...(creditClientAutorise
      ? [
          {
            id: 'credit_client' as CategorieEncaissementPos,
            label: 'Crédit client',
            desc: clientSel ? clientSel.name : 'Client requis',
            icon: UserCheck,
            disabled: !clientSel,
          },
        ]
      : []),
  ];

  const billetsRapides = deviseEspeces === 'USD' ? BILLETS_RAPIDES_USD : BILLETS_RAPIDES_HTG;
  const resteDansDeviseCourante = convertirDepuisTicketCents(
    resteAvantBrouillonTicketCents,
    deviseCouranteCategorie
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-slate-950/60 backdrop-blur-[2px] overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pos-checkout-modal-title"
    >
      <div className="max-w-4xl w-full rounded-2xl overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl my-auto">
        {/* En-tête clair cohérent avec le système ClairLivre */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 bg-slate-50/70 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h2
              id="pos-checkout-modal-title"
              className="text-base sm:text-lg font-display font-bold text-slate-900 dark:text-slate-100"
            >
              Encaissement caisse POS
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Payez en une seule méthode ou combinez plusieurs paiements (paiement mixte)
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!encaissementEnCours) onClose();
            }}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700 cursor-pointer shrink-0"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corps 2 colonnes défilable sur mobile */}
        <div className="grid grid-cols-1 lg:grid-cols-12 max-h-[82vh] overflow-y-auto">
          {/* COLONNE GAUCHE (8/12) */}
          <div className="lg:col-span-8 p-5 space-y-5 min-w-0">
            {/* 1. Grille de choix de la catégorie principale */}
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                1. Choisissez la méthode de paiement
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {categoriesCards.map((cat) => {
                  const Icon = cat.icon;
                  const actif = categorie === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      disabled={cat.disabled}
                      onClick={() => changerCategorie(cat.id)}
                      className={`p-3 rounded-xl border text-left transition-all flex items-start gap-2.5 min-w-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        actif
                          ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40 ring-1 ring-emerald-600'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50/70 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          actif
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-slate-100 leading-tight truncate">
                          {cat.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5 line-clamp-1">
                          {cat.desc}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Bandeau montant à régler par ce moyen */}
            <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="pos-modal-amount"
                  className="text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  Montant à régler par ce moyen ({deviseCouranteCategorie})
                </label>
                {resteAvantBrouillonTicketCents > 0 && (
                  <button
                    type="button"
                    onClick={() => preRemplirRestePourDevise(deviseCouranteCategorie)}
                    className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline font-mono tabular-nums cursor-pointer"
                  >
                    Tout le reste ({formaterMontant(resteDansDeviseCourante, deviseCouranteCategorie as CodeDevise)})
                  </button>
                )}
              </div>
              <div className="relative flex items-center">
                <input
                  id="pos-modal-amount"
                  type="number"
                  min="0"
                  step="0.01"
                  value={montantSaisi}
                  onChange={(e) => {
                    setMontantSaisi(e.target.value);
                    if (erreurLocale) setErreurLocale('');
                  }}
                  placeholder={centsVersInput(resteDansDeviseCourante)}
                  className="w-full h-11 px-3.5 pr-16 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 font-mono tabular-nums text-lg font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600"
                />
                <span className="absolute right-3.5 text-xs font-mono font-bold text-slate-500 dark:text-slate-400 pointer-events-none">
                  {deviseCouranteCategorie}
                </span>
              </div>
              {deviseCouranteCategorie !== devTicket && montantSaisiOrigCents > 0 && (
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Équivalent ticket :{' '}
                  <strong className="text-slate-700 dark:text-slate-200">
                    {formaterMontant(montantSaisiTicketCents, devTicket as CodeDevise)}
                  </strong>{' '}
                  (1 USD = {tauxUsdVersHtg.toFixed(2)} HTG)
                </div>
              )}
            </div>

            {/* 3. PANNEAU DYNAMIQUE PAR MÉTHODE */}
            <div className="space-y-4">
              {/* ESPÈCES */}
              {categorie === 'especes' && (
                <div className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                      {devisesEspecesDisponibles.map((dev) => (
                        <button
                          key={dev}
                          type="button"
                          onClick={() => {
                            setDeviseEspeces(dev);
                            const conv = convertirDepuisTicketCents(
                              resteAvantBrouillonTicketCents,
                              dev
                            );
                            setMontantSaisi(conv > 0 ? centsVersInput(conv) : '');
                            setMontantRemisSaisi('');
                            setErreurLocale('');
                          }}
                          className={`px-3 py-1 rounded-md text-xs font-mono font-semibold cursor-pointer transition-colors ${
                            deviseEspeces === dev
                              ? 'bg-emerald-600 text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {dev}
                        </button>
                      ))}
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Taux : 1 USD = {tauxUsdVersHtg.toFixed(2)} HTG
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="pos-modal-tendered"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        Montant remis par le client ({deviseEspeces})
                      </label>
                      <input
                        id="pos-modal-tendered"
                        type="number"
                        min="0"
                        step="0.01"
                        value={montantRemisSaisi}
                        onChange={(e) => {
                          setMontantRemisSaisi(e.target.value);
                          if (erreurLocale) setErreurLocale('');
                        }}
                        placeholder={montantSaisi || centsVersInput(resteDansDeviseCourante)}
                        className="w-full h-11 px-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 font-mono tabular-nums text-base font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600"
                      />
                    </div>

                    <div
                      className={`rounded-xl border p-3 flex flex-col justify-center ${
                        ecartEspecesTicketCents < 0
                          ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
                          : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                      }`}
                    >
                      <span className="text-[11px] font-semibold">
                        {ecartEspecesTicketCents < 0
                          ? 'Montant manquant'
                          : 'Monnaie à rendre (temps réel)'}
                      </span>
                      <span className="text-lg font-mono tabular-nums font-bold leading-tight mt-0.5">
                        {formaterMontant(
                          Math.abs(ecartEspecesOrigCents),
                          deviseEspeces as CodeDevise
                        )}
                      </span>
                      {(deviseEspeces === 'HTG' || deviseEspeces === 'USD') && (
                        <span className="text-[10px] font-mono tabular-nums opacity-85 mt-0.5">
                          ≈{' '}
                          {formaterMontant(
                            convertirVersAutreDevise(ecartEspecesOrigCents, deviseEspeces),
                            autreDevisePourEspeces as CodeDevise
                          )}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Billets rapides */}
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const base = montantSaisiOrigCents || resteDansDeviseCourante;
                        setMontantRemisSaisi(centsVersInput(base));
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer"
                    >
                      Montant exact
                    </button>
                    {billetsRapides.map((billet) => (
                      <button
                        key={billet}
                        type="button"
                        onClick={() => setMontantRemisSaisi(String(billet))}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-emerald-600 hover:text-emerald-700 cursor-pointer"
                      >
                        {billet.toLocaleString('fr-FR')} {deviseEspeces}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* CARTE TPE */}
              {categorie === 'carte' && (
                <div className="space-y-3.5">
                  <div className="grid grid-cols-3 gap-2.5">
                    {MARQUES_CARTE_TPE.map((marque) => {
                      const actif = marqueCarte === marque.id;
                      return (
                        <button
                          key={marque.id}
                          type="button"
                          onClick={() => setMarqueCarte(marque.id)}
                          className={`p-3 rounded-xl border flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-all ${
                            actif
                              ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40 ring-1 ring-emerald-600'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-300'
                          }`}
                        >
                          <img
                            src={marque.logoUrl}
                            alt={marque.label}
                            className="h-6 max-w-[64px] w-auto object-contain"
                          />
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                            {marque.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label
                        htmlFor="pos-modal-card-last4"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        4 derniers chiffres du ticket TPE
                      </label>
                      <input
                        id="pos-modal-card-last4"
                        type="text"
                        inputMode="numeric"
                        maxLength={4}
                        value={quatreChiffres}
                        onChange={(e) => {
                          setQuatreChiffres(e.target.value.replace(/\D/g, '').slice(0, 4));
                          if (erreurLocale) setErreurLocale('');
                        }}
                        placeholder="Ex. 4242"
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600"
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="pos-modal-card-auth"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        Référence d’autorisation (optionnel)
                      </label>
                      <input
                        id="pos-modal-card-auth"
                        type="text"
                        value={refAutorisationCarte}
                        onChange={(e) => setRefAutorisationCarte(e.target.value)}
                        placeholder="Ex. AUTH-839201"
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 font-mono text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* VIREMENT BANCAIRE */}
              {categorie === 'virement' && (
                <div className="space-y-3.5">
                  <div className="grid grid-cols-2 gap-2.5">
                    {moyensVirement.map((m) => {
                      const actif = banqueVirement === m.code;
                      return (
                        <button
                          key={m.code}
                          type="button"
                          onClick={() => {
                            const code = m.code as CodeBanqueVirement;
                            setBanqueVirement(code);
                            const conv = convertirDepuisTicketCents(
                              resteAvantBrouillonTicketCents,
                              m.currency
                            );
                            setMontantSaisi(conv > 0 ? centsVersInput(conv) : '');
                            setErreurLocale('');
                          }}
                          className={`p-3 rounded-xl border text-left flex flex-col justify-between gap-1.5 min-w-0 cursor-pointer transition-all ${
                            actif
                              ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40 ring-1 ring-emerald-600'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-300'
                          }`}
                        >
                          <img
                            src={m.logoUrl}
                            alt={libelleBanqueCourt(m)}
                            className="h-6 max-w-[84px] w-auto object-contain"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 dark:text-slate-100 leading-tight truncate">
                              {libelleBanqueCourt(m)}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {m.rateDisplay}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {moyenVirementActif && (
                    <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {moyenVirementActif.accountLabel} · {moyenVirementActif.holderName}
                        </div>
                        <div className="text-sm font-mono font-bold text-slate-900 dark:text-slate-100 break-all mt-0.5">
                          {moyenVirementActif.accountValue}
                        </div>
                      </div>
                      <BoutonCopier valeur={moyenVirementActif.accountValue} />
                    </div>
                  )}

                  <div className="space-y-1">
                    <label
                      htmlFor="pos-modal-bank-ref"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Référence du virement / bordereau (à vérifier)
                    </label>
                    <input
                      id="pos-modal-bank-ref"
                      type="text"
                      value={refVirement}
                      onChange={(e) => {
                        setRefVirement(e.target.value);
                        if (erreurLocale) setErreurLocale('');
                      }}
                      placeholder={placeholderReferenceVirement(banqueVirement)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 font-mono text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600"
                    />
                  </div>
                </div>
              )}

              {/* CHÈQUE */}
              {categorie === 'cheque' && (
                <div className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label
                        htmlFor="pos-modal-check-bank"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        Banque émettrice
                      </label>
                      <select
                        id="pos-modal-check-bank"
                        value={banqueCheque}
                        onChange={(e) => setBanqueCheque(e.target.value)}
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600"
                      >
                        {BANQUES_CHEQUE.map((b) => (
                          <option key={b} value={b}>
                            {b}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="pos-modal-check-num"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        Numéro du chèque
                      </label>
                      <input
                        id="pos-modal-check-num"
                        type="text"
                        value={numeroCheque}
                        onChange={(e) => {
                          setNumeroCheque(e.target.value);
                          if (erreurLocale) setErreurLocale('');
                        }}
                        placeholder="0004821"
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600"
                      />
                    </div>
                  </div>

                  <div className="flex items-start gap-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      Un règlement par chèque marque la vente « À vérifier » jusqu’à confirmation
                      d’encaissement bancaire.
                    </span>
                  </div>
                </div>
              )}

              {/* MOBILE MONEY */}
              {categorie === 'mobile_money' && (
                <div className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {moyensMobile.map((m) => {
                      const code = m.code as FournisseurMobileMoney;
                      const actif = fournisseurMobile === code;
                      const montantHtg = convertirDepuisTicketCents(
                        resteAvantBrouillonTicketCents,
                        'HTG'
                      );
                      return (
                        <button
                          key={code}
                          type="button"
                          onClick={() => {
                            setFournisseurMobile(code);
                            if (erreurLocale) setErreurLocale('');
                          }}
                          className={`p-3 rounded-xl border text-left flex flex-col justify-between gap-2 min-w-0 cursor-pointer transition-all ${
                            actif
                              ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40 ring-1 ring-emerald-600'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-300'
                          }`}
                        >
                          <img
                            src={m.logoUrl}
                            alt={libelleBanqueCourt(m)}
                            className="h-7 max-w-[92px] w-auto object-contain"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                              {libelleBanqueCourt(m)}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold mt-0.5">
                              {formaterMontant(montantHtg, 'HTG')}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {m.accountValue}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="pos-modal-mm-ref"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      ID de transaction {fournisseurMobile === 'natcash_agent' ? 'NatCash' : 'MonCash'}
                    </label>
                    <input
                      id="pos-modal-mm-ref"
                      type="text"
                      value={refMobileMoney}
                      onChange={(e) => {
                        setRefMobileMoney(e.target.value);
                        if (erreurLocale) setErreurLocale('');
                      }}
                      placeholder={
                        fournisseurMobile === 'natcash_agent'
                          ? 'Ex. NC-2026-983412 (SMS NatCash)'
                          : 'Ex. MC-2026-481209 (SMS MonCash)'
                      }
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 font-mono text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600"
                    />
                  </div>
                </div>
              )}

              {/* CRÉDIT CLIENT */}
              {categorie === 'credit_client' && (
                <div className="space-y-3 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/20 p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-slate-100">
                      Client : {clientSel?.name || clientNomAffiche}
                    </span>
                    {clientCreditInfo && (
                      <span className="font-mono tabular-nums text-amber-800 dark:text-amber-300 font-semibold">
                        Dispo : {formaterMontant(clientCreditInfo.availableCents, devTicket as CodeDevise)} /{' '}
                        {formaterMontant(clientCreditInfo.limitCents, devTicket as CodeDevise)}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label
                        htmlFor="pos-modal-credit-due"
                        className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                      >
                        Échéance souhaitée (optionnel)
                      </label>
                      <input
                        id="pos-modal-credit-due"
                        type="date"
                        value={echeanceCredit}
                        onChange={(e) => setEcheanceCredit(e.target.value)}
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="pos-modal-credit-ref"
                        className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                      >
                        Note / accord (optionnel)
                      </label>
                      <input
                        id="pos-modal-credit-ref"
                        type="text"
                        value={refCredit}
                        onChange={(e) => setRefCredit(e.target.value)}
                        placeholder="Ex. Paiement sous 15 jours"
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Compte caisse / note ticket compacts */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                {bankAccounts.length > 0 && (
                  <div className="space-y-1">
                    <label
                      htmlFor="pos-modal-bank-account"
                      className="block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                    >
                      Compte de caisse / trésorerie
                    </label>
                    <select
                      id="pos-modal-bank-account"
                      value={compteBancaireId}
                      onChange={(e) => onChangeCompteBancaire(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100"
                    >
                      {bankAccounts.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.currency})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className={`space-y-1 ${bankAccounts.length === 0 ? 'sm:col-span-2' : ''}`}>
                  <label
                    htmlFor="pos-modal-note"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400"
                  >
                    Note interne ticket (optionnel)
                  </label>
                  <input
                    id="pos-modal-note"
                    type="text"
                    value={noteTicket}
                    onChange={(e) => onChangeNoteTicket(e.target.value)}
                    placeholder="Commentaire sur la vente…"
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            {(erreurLocale || erreurExterne) && (
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-xs font-medium text-rose-700 dark:text-rose-300"
              >
                {erreurLocale || erreurExterne}
              </div>
            )}

            {/* Bouton paiement partiel (paiement mixte) */}
            {peutAjouterPartiel && (
              <BoutonSecondaire
                type="button"
                onClick={ajouterPaiementPartiel}
                className="w-full justify-center py-2.5 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
              >
                <Plus className="w-4 h-4" />
                <span>
                  Ajouter ce paiement partiel (
                  {formaterMontant(montantSaisiOrigCents, deviseCouranteCategorie as CodeDevise)})
                </span>
              </BoutonSecondaire>
            )}
          </div>

          {/* COLONNE DROITE (4/12) — RÉCAPITULATIF & PAIEMENTS AJOUTÉS */}
          <div className="lg:col-span-4 p-5 bg-slate-50/80 dark:bg-slate-950/40 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-5 min-w-0">
            <div className="space-y-4">
              {/* Récapitulatif */}
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-400">Total ticket</span>
                  <span className="font-mono tabular-nums font-bold text-sm text-slate-900 dark:text-slate-100">
                    {formaterMontant(totalTicketCents, devTicket as CodeDevise)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-400">Déjà saisi</span>
                  <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                    {formaterMontant(dejaSaisiTicketCents, devTicket as CodeDevise)}
                  </span>
                </div>
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-baseline justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-slate-100">Reste à payer</span>
                  <span className="font-mono tabular-nums font-bold text-lg text-emerald-700 dark:text-emerald-400">
                    {formaterMontant(resteTempsReelTicketCents, devTicket as CodeDevise)}
                  </span>
                </div>
              </div>

              {/* Carte blanche Suivi temps réel */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Suivi temps réel
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-300">Montant reçu</span>
                  <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                    {formaterMontant(totalRecuTempsReelTicketCents, devTicket as CodeDevise)}
                  </span>
                </div>
                {resteTempsReelTicketCents > 0 ? (
                  <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-100 dark:border-slate-800 text-amber-700 dark:text-amber-400">
                    <span className="font-semibold">Manque</span>
                    <div className="text-right font-mono tabular-nums">
                      <div className="font-bold">
                        {formaterMontant(resteTempsReelTicketCents, devTicket as CodeDevise)}
                      </div>
                      {(devTicket === 'HTG' || devTicket === 'USD') && (
                        <div className="text-[10px] opacity-80">
                          ≈{' '}
                          {formaterMontant(
                            convertirVersAutreDevise(resteTempsReelTicketCents, devTicket),
                            autreDevisePourTicket as CodeDevise
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-100 dark:border-slate-800 text-emerald-700 dark:text-emerald-400">
                    <span className="font-semibold inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Monnaie à rendre
                    </span>
                    <div className="text-right font-mono tabular-nums">
                      <div className="font-bold">
                        {formaterMontant(monnaieTempsReelTicketCents, devTicket as CodeDevise)}
                      </div>
                      {(devTicket === 'HTG' || devTicket === 'USD') &&
                        monnaieTempsReelTicketCents > 0 && (
                          <div className="text-[10px] opacity-80">
                            ≈{' '}
                            {formaterMontant(
                              convertirVersAutreDevise(monnaieTempsReelTicketCents, devTicket),
                              autreDevisePourTicket as CodeDevise
                            )}
                          </div>
                        )}
                    </div>
                  </div>
                )}
              </div>

              {/* Liste des paiements ajoutés (paiement mixte) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Paiements ajoutés ({paiementsAjoutes.length})
                  </span>
                </div>
                {paiementsAjoutes.length === 0 ? (
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 p-3 text-center">
                    Aucun paiement partiel ajouté. Validez directement pour un règlement unique.
                  </p>
                ) : (
                  <ul className="space-y-1.5 max-h-48 overflow-y-auto">
                    {paiementsAjoutes.map((pm) => (
                      <li
                        key={pm.id}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 flex items-start justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {pm.channelLabel}
                          </div>
                          {(pm.detailTexte || pm.reference) && (
                            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {pm.detailTexte || pm.reference}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                            {formaterMontant(pm.amountCents, devTicket as CodeDevise)}
                          </span>
                          <button
                            type="button"
                            onClick={() => retirerPaiement(pm.id)}
                            aria-label="Retirer ce paiement"
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* Pied de colonne droite : validation finale */}
            <div className="space-y-2 pt-2">
              <BoutonPrincipal
                type="button"
                disabled={!peutValider}
                onClick={() => void validerTout()}
                className="w-full h-11 justify-center text-sm font-semibold"
              >
                <CheckCircle2 className="w-4 h-4" />
                {encaissementEnCours
                  ? 'Encaissement…'
                  : enLigne
                    ? 'Valider et encaisser'
                    : 'Valider hors-ligne'}
              </BoutonPrincipal>

              {enLigne && peutPayerEnLigne && onOuvrirPaiementEnLigne && (
                <button
                  type="button"
                  disabled={encaissementEnCours || totalTicketCents <= 0}
                  onClick={() => {
                    onClose();
                    onOuvrirPaiementEnLigne();
                  }}
                  className="w-full py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-600 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                >
                  <Globe className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Encaisser en ligne (Stripe / PayPal)
                </button>
              )}

              <button
                type="button"
                disabled={encaissementEnCours}
                onClick={onClose}
                className="w-full py-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                Retour au ticket
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
