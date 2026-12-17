// ============================================================================
// MOTEUR COMPTABLE EN PARTIE DOUBLE — CLAIRLIVRE
// Toute opération génère des écritures strictement équilibrées (Débit = Crédit).
// Tous les états financiers sont calculés exclusivement à partir du grand livre.
// ============================================================================

import { obtenirPackPays } from '../configuration/packsPays';
import type {
  BulletinPaie,
  CodeDevise,
  CodeJournal,
  CompteBancaire,
  CompteComptable,
  CyclePaie,
  DocumentAchat,
  DocumentVente,
  DossierEntreprise,
  EcritureComptable,
  EncaissementClient,
  Immobilisation,
  JournalAudit,
  LigneEcriture,
  PaiementFournisseur,
  PeriodeFiscale,
  Produit,
  RapprochementBancaire,
  TauxTaxe,
  TransactionBancaire,
  TypeSourceEcriture,
} from '../types/comptabilite';
import {
  EMPREINTE_GENESE,
  calculerSha256Hex,
  jsonCanonique,
  jsonCanoniquePython,
} from '../utilitaires/hachage';
import {
  convertirCentimesVersBase,
  depuisCentimes,
  joursEntre,
  obtenirContexteFormatageActif,
  pourcentageDeCentimes,
  versCentimes,
} from '../utilitaires/monnaie';

export function obtenirDeviseBaseDepuisComptes(accounts: CompteComptable[]): CodeDevise {
  const ref = accounts.find((a) => a.code === '1200' || a.code === '4100' || a.code === '1110') || accounts[0];
  return (ref?.currency || obtenirContexteFormatageActif().primaryCurrency || 'USD').toUpperCase();
}

let sequenceIdentifiant = 1;
export function identifiantSuivantMoteur(prefixe = 'id'): string {
  sequenceIdentifiant += 1;
  return `${prefixe}_${Date.now().toString(36)}_${sequenceIdentifiant}_${Math.random().toString(36).slice(2, 6)}`;
}

/** Vérifie qu'une écriture est strictement équilibrée en centimes entiers. */
export function verifierEquilibreEcriture(lignes: LigneEcriture[]): {
  balanced: boolean;
  totalDebitCents: number;
  totalCreditCents: number;
  diffCents: number;
} {
  const totalDebitCents = lignes.reduce((somme, l) => somme + Math.round(l.debitCents || 0), 0);
  const totalCreditCents = lignes.reduce((somme, l) => somme + Math.round(l.creditCents || 0), 0);
  const diffCents = totalDebitCents - totalCreditCents;
  return {
    balanced: lignes.length >= 2 && totalDebitCents > 0 && diffCents === 0,
    totalDebitCents,
    totalCreditCents,
    diffCents,
  };
}

/** Vérifie si une date appartient à une période comptable verrouillée. */
export function estDateDansPeriodeVerrouillee(
  date: string,
  periodes: PeriodeFiscale[]
): PeriodeFiscale | undefined {
  const d = date.slice(0, 10);
  return periodes.find((p) => p.isLocked && d >= p.startDate && d <= p.endDate);
}

/** Valide et construit une écriture comptable. Lève une erreur si déséquilibrée ou période verrouillée. */
export function construireEcritureValidee(parametres: {
  id?: string;
  entryNumber: string;
  date: string;
  journal: CodeJournal;
  reference: string;
  memo: string;
  lines: LigneEcriture[];
  sourceType: TypeSourceEcriture;
  sourceId?: string;
  createdBy: string;
  periods: PeriodeFiscale[];
  reversesEntryId?: string;
}): EcritureComptable {
  const verrouillee = estDateDansPeriodeVerrouillee(parametres.date, parametres.periods);
  if (verrouillee) {
    throw new Error(
      `Opération refusée : la date ${parametres.date} appartient à la période verrouillée « ${verrouillee.name} ».`
    );
  }

  // Nettoyer les lignes nulles (débit = 0 et crédit = 0)
  const lignesNonNulles = parametres.lines.filter((l) => l.debitCents > 0 || l.creditCents > 0);
  const controle = verifierEquilibreEcriture(lignesNonNulles);
  if (!controle.balanced) {
    throw new Error(
      `Écriture déséquilibrée (${parametres.reference}) : Débit ${controle.totalDebitCents} cts ≠ Crédit ${controle.totalCreditCents} cts (écart ${controle.diffCents} cts).`
    );
  }

  return {
    id: parametres.id ?? identifiantSuivantMoteur('je'),
    entryNumber: parametres.entryNumber,
    date: parametres.date.slice(0, 10),
    journal: parametres.journal,
    reference: parametres.reference,
    memo: parametres.memo,
    lines: lignesNonNulles,
    status: 'validée',
    sourceType: parametres.sourceType,
    sourceId: parametres.sourceId,
    reversesEntryId: parametres.reversesEntryId,
    createdBy: parametres.createdBy,
    createdAt: new Date().toISOString(),
  };
}

export function trouverCompte(
  comptes: CompteComptable[],
  codeOuId: string,
  codeRepli: string
): CompteComptable {
  return (
    comptes.find((a) => a.id === codeOuId || a.code === codeOuId) ||
    comptes.find((a) => a.code === codeRepli) ||
    comptes.find((a) => a.type === 'charges_exploitation') ||
    comptes[0]
  );
}

/** Crée une écriture inverse (extourne) sans jamais supprimer l'écriture d'origine. */
export function creerEcritureExtourne(parametres: {
  original: EcritureComptable;
  reversalDate: string;
  entryNumber: string;
  reason: string;
  createdBy: string;
  periods: PeriodeFiscale[];
}): EcritureComptable {
  const lignesInversees: LigneEcriture[] = parametres.original.lines.map((l) => ({
    ...l,
    id: identifiantSuivantMoteur('jl'),
    debitCents: l.creditCents,
    creditCents: l.debitCents,
    description: `Extourne : ${l.description}`,
  }));

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: parametres.reversalDate,
    journal: 'OD',
    reference: `EXT-${parametres.original.reference}`,
    memo: `Extourne de ${parametres.original.entryNumber} — ${parametres.reason}`,
    lines: lignesInversees,
    sourceType: 'extourne',
    sourceId: parametres.original.id,
    reversesEntryId: parametres.original.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/** Génère l'écriture d'une facture de vente (ou reçu de vente / note de crédit). */
export function comptabiliserDocumentVente(parametres: {
  doc: DocumentVente;
  customerName: string;
  accounts: CompteComptable[];
  taxRates: TauxTaxe[];
  products: Produit[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const { doc, accounts, taxRates, products } = parametres;
  const baseCurrency = obtenirDeviseBaseDepuisComptes(accounts);
  const taux = doc.exchangeRate || 1;
  const compteClients = trouverCompte(accounts, '1200', '1200'); // Clients
  const comptePort = trouverCompte(accounts, '4150', '4100'); // Port & frais facturés
  const lignes: LigneEcriture[] = [];

  const totalBaseCentimes = convertirCentimesVersBase(doc.totalCents, taux);
  const netRecevoirBaseCentimes = convertirCentimesVersBase(
    doc.totalCents - (doc.withholdingCents || 0),
    taux
  );
  const retenueBaseCentimes = totalBaseCentimes - netRecevoirBaseCentimes;

  // Débit Client (net après retenue à la source éventuelle)
  lignes.push({
    id: identifiantSuivantMoteur('jl'),
    accountId: compteClients.id,
    accountCode: compteClients.code,
    accountName: compteClients.name,
    description: `${doc.type === 'recu_vente' ? 'Reçu' : 'Facture'} ${doc.number} — ${parametres.customerName}`,
    debitCents: netRecevoirBaseCentimes,
    creditCents: 0,
    currency: doc.currency,
    foreignAmountCents:
      doc.currency !== baseCurrency ? doc.totalCents - (doc.withholdingCents || 0) : undefined,
    exchangeRate: taux,
    contactId: doc.customerId,
    contactName: parametres.customerName,
  });

  // Débit Retenue à la source subie (créance fiscale d'avance) si retenue > 0
  if (retenueBaseCentimes > 0) {
    const compteRetenue = trouverCompte(accounts, '1420', '1410');
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteRetenue.id,
      accountCode: compteRetenue.code,
      accountName: compteRetenue.name,
      description: `Retenue à la source client — ${doc.number}`,
      debitCents: retenueBaseCentimes,
      creditCents: 0,
      currency: doc.currency,
      exchangeRate: taux,
      contactId: doc.customerId,
    });
  }

  // Crédits par ligne de produit/service & taxes
  let cumulRevenusBase = 0;
  let cumulTaxesBase = 0;

  for (const ligne of doc.lines) {
    const compteProduit = trouverCompte(accounts, ligne.accountId, '4100');
    const sousTotalBase = convertirCentimesVersBase(ligne.subtotalCents, taux);
    cumulRevenusBase += sousTotalBase;

    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteProduit.id,
      accountCode: compteProduit.code,
      accountName: compteProduit.name,
      description: ligne.description,
      debitCents: 0,
      creditCents: sousTotalBase,
      currency: doc.currency,
      exchangeRate: taux,
      costCenterId: ligne.costCenterId,
      projectId: ligne.projectId,
    });

    if (ligne.taxCents > 0) {
      const tr = taxRates.find((t) => t.id === ligne.taxRateId);
      const compteTaxe = trouverCompte(accounts, tr?.collectedAccountId || '2410', '2410');
      const taxeBase = convertirCentimesVersBase(ligne.taxCents, taux);
      cumulTaxesBase += taxeBase;
      lignes.push({
        id: identifiantSuivantMoteur('jl'),
        accountId: compteTaxe.id,
        accountCode: compteTaxe.code,
        accountName: compteTaxe.name,
        description: `${tr?.name || 'TCA collectée'} — ${doc.number}`,
        debitCents: 0,
        creditCents: taxeBase,
        currency: doc.currency,
        exchangeRate: taux,
        taxRateId: ligne.taxRateId,
      });
    }

    // Sortie de stock & coût des ventes si produit stocké
    if (ligne.productId) {
      const prod = products.find((p) => p.id === ligne.productId);
      if (prod && prod.trackInventory && prod.purchaseCostCents > 0) {
        const coutVentes = Math.round(prod.purchaseCostCents * ligne.quantity);
        const compteCmv = trouverCompte(accounts, prod.cogsAccountId, '5100');
        const compteStock = trouverCompte(accounts, prod.inventoryAccountId, '1300');
        lignes.push({
          id: identifiantSuivantMoteur('jl'),
          accountId: compteCmv.id,
          accountCode: compteCmv.code,
          accountName: compteCmv.name,
          description: `Coût des marchandises vendues — ${prod.name}`,
          debitCents: coutVentes,
          creditCents: 0,
          currency: baseCurrency,
          costCenterId: ligne.costCenterId,
          projectId: ligne.projectId,
        });
        lignes.push({
          id: identifiantSuivantMoteur('jl'),
          accountId: compteStock.id,
          accountCode: compteStock.code,
          accountName: compteStock.name,
          description: `Sortie stock — ${prod.name}`,
          debitCents: 0,
          creditCents: coutVentes,
          currency: baseCurrency,
        });
      }
    }
  }

  // Frais de livraison facturés
  if (doc.shippingCents > 0) {
    const portBase = convertirCentimesVersBase(doc.shippingCents, taux);
    cumulRevenusBase += portBase;
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: comptePort.id,
      accountCode: comptePort.code,
      accountName: comptePort.name,
      description: `Frais de livraison — ${doc.number}`,
      debitCents: 0,
      creditCents: portBase,
      currency: doc.currency,
      exchangeRate: taux,
    });
  }

  // Ajustement d'arrondi multi-devise éventuel pour garantir Débit === Crédit exact
  const sommeCredits = cumulRevenusBase + cumulTaxesBase;
  const ecartArrondi = totalBaseCentimes - sommeCredits;
  if (ecartArrondi !== 0) {
    const compteArrondi = trouverCompte(accounts, '4100', '4100');
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteArrondi.id,
      accountCode: compteArrondi.code,
      accountName: compteArrondi.name,
      description: `Ajustement d'arrondi — ${doc.number}`,
      debitCents: ecartArrondi < 0 ? Math.abs(ecartArrondi) : 0,
      creditCents: ecartArrondi > 0 ? ecartArrondi : 0,
      currency: baseCurrency,
    });
  }

  // Si Note de Crédit, inverser Débit/Crédit
  const lignesFinales =
    doc.type === 'note_credit'
      ? lignes.map((l) => ({ ...l, debitCents: l.creditCents, creditCents: l.debitCents }))
      : lignes;

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: doc.date,
    journal: 'VE',
    reference: doc.number,
    memo: `${doc.type === 'note_credit' ? 'Note de crédit' : 'Facture client'} ${doc.number} (${parametres.customerName})`,
    lines: lignesFinales,
    sourceType:
      doc.type === 'note_credit'
        ? 'note_credit'
        : doc.type === 'recu_vente'
          ? 'recu_vente'
          : 'facture_vente',
    sourceId: doc.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/** Génère l'écriture d'un encaissement client (avec gestion du gain/perte de change réalisé). */
export function comptabiliserEncaissementClient(parametres: {
  payment: EncaissementClient;
  customerName: string;
  bankAccount: CompteBancaire;
  invoices: DocumentVente[];
  accounts: CompteComptable[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const { payment, bankAccount, invoices, accounts } = parametres;
  const baseCurrency = obtenirDeviseBaseDepuisComptes(accounts);
  const compteBanqueGl = trouverCompte(accounts, bankAccount.glAccountId, '1110');
  const compteClients = trouverCompte(accounts, '1200', '1200');
  const compteAcompteClient = trouverCompte(accounts, '2190', '2100');

  const tauxPaiement = payment.exchangeRate || 1;
  const tresorerieRecueBase = convertirCentimesVersBase(payment.amountCents, tauxPaiement);

  const lignes: LigneEcriture[] = [
    {
      id: identifiantSuivantMoteur('jl'),
      accountId: compteBanqueGl.id,
      accountCode: compteBanqueGl.code,
      accountName: compteBanqueGl.name,
      description: `Encaissement ${payment.number} — ${parametres.customerName}`,
      debitCents: tresorerieRecueBase,
      creditCents: 0,
      currency: payment.currency,
      foreignAmountCents: payment.currency !== baseCurrency ? payment.amountCents : undefined,
      exchangeRate: tauxPaiement,
      contactId: payment.customerId,
      contactName: parametres.customerName,
    },
  ];

  if (payment.isDeposit || payment.allocations.length === 0) {
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteAcompteClient.id,
      accountCode: compteAcompteClient.code,
      accountName: compteAcompteClient.name,
      description: `Acompte client reçu — ${parametres.customerName}`,
      debitCents: 0,
      creditCents: tresorerieRecueBase,
      currency: payment.currency,
      exchangeRate: tauxPaiement,
      contactId: payment.customerId,
    });
  } else {
    let totalCreanceSoldeeBase = 0;
    for (const affectation of payment.allocations) {
      const facture = invoices.find((i) => i.id === affectation.documentId);
      const tauxFacture = facture?.exchangeRate || tauxPaiement;
      const netDevise = facture
        ? facture.totalCents - (facture.withholdingCents || 0)
        : affectation.amountCents;
      const ouvertAvantDevise = facture
        ? Math.max(0, netDevise - facture.paidCents)
        : affectation.amountCents;
      const ouvertApresDevise = facture
        ? Math.max(0, ouvertAvantDevise - affectation.amountCents)
        : 0;
      const affectationBaseAuTauxFacture = facture
        ? convertirCentimesVersBase(ouvertAvantDevise, tauxFacture) -
          convertirCentimesVersBase(ouvertApresDevise, tauxFacture)
        : convertirCentimesVersBase(affectation.amountCents, tauxFacture);
      totalCreanceSoldeeBase += affectationBaseAuTauxFacture;

      lignes.push({
        id: identifiantSuivantMoteur('jl'),
        accountId: compteClients.id,
        accountCode: compteClients.code,
        accountName: compteClients.name,
        description: `Règlement ${affectation.documentNumber} — ${parametres.customerName}`,
        debitCents: 0,
        creditCents: affectationBaseAuTauxFacture,
        currency: payment.currency,
        exchangeRate: tauxFacture,
        contactId: payment.customerId,
        contactName: parametres.customerName,
      });
    }

    // Écart de change réalisé (différence entre taux du paiement et taux de facturation)
    const ecartChange = tresorerieRecueBase - totalCreanceSoldeeBase;
    if (ecartChange !== 0) {
      if (ecartChange > 0) {
        const compteGain = trouverCompte(accounts, '4810', '4800');
        lignes.push({
          id: identifiantSuivantMoteur('jl'),
          accountId: compteGain.id,
          accountCode: compteGain.code,
          accountName: compteGain.name,
          description: `Gain de change réalisé — ${payment.number}`,
          debitCents: 0,
          creditCents: ecartChange,
          currency: baseCurrency,
        });
      } else {
        const comptePerte = trouverCompte(accounts, '6810', '6800');
        lignes.push({
          id: identifiantSuivantMoteur('jl'),
          accountId: comptePerte.id,
          accountCode: comptePerte.code,
          accountName: comptePerte.name,
          description: `Perte de change réalisée — ${payment.number}`,
          debitCents: Math.abs(ecartChange),
          creditCents: 0,
          currency: baseCurrency,
        });
      }
    }
  }

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: payment.date,
    journal: 'BQ',
    reference: payment.number,
    memo: `Encaissement ${payment.number} — ${parametres.customerName}`,
    lines: lignes,
    sourceType: 'encaissement',
    sourceId: payment.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/** Génère l'écriture d'une facture fournisseur, d'une dépense directe ou d'un avoir fournisseur. */
export function comptabiliserDocumentAchat(parametres: {
  doc: DocumentAchat;
  vendorName: string;
  bankAccount?: CompteBancaire;
  accounts: CompteComptable[];
  taxRates: TauxTaxe[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const { doc, accounts, taxRates, bankAccount } = parametres;
  const baseCurrency = obtenirDeviseBaseDepuisComptes(accounts);
  const taux = doc.exchangeRate || 1;
  const compteFournisseurs = trouverCompte(accounts, '2100', '2100');
  const lignes: LigneEcriture[] = [];

  let sommeDebitsBase = 0;

  for (const ligne of doc.lines) {
    const compteCharge = trouverCompte(accounts, ligne.accountId, '6140');
    const sousTotalBase = convertirCentimesVersBase(ligne.subtotalCents, taux);
    sommeDebitsBase += sousTotalBase;

    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteCharge.id,
      accountCode: compteCharge.code,
      accountName: compteCharge.name,
      description: ligne.description,
      debitCents: sousTotalBase,
      creditCents: 0,
      currency: doc.currency,
      exchangeRate: taux,
      contactId: doc.vendorId,
      contactName: parametres.vendorName,
      costCenterId: ligne.costCenterId,
      projectId: ligne.projectId,
    });

    if (ligne.taxCents > 0) {
      const tr = taxRates.find((t) => t.id === ligne.taxRateId);
      const compteTcaDed = trouverCompte(accounts, tr?.deductibleAccountId || '1410', '1410');
      const taxeBase = convertirCentimesVersBase(ligne.taxCents, taux);
      sommeDebitsBase += taxeBase;
      lignes.push({
        id: identifiantSuivantMoteur('jl'),
        accountId: compteTcaDed.id,
        accountCode: compteTcaDed.code,
        accountName: compteTcaDed.name,
        description: `${tr?.name || 'TCA déductible'} — ${doc.number}`,
        debitCents: taxeBase,
        creditCents: 0,
        currency: doc.currency,
        exchangeRate: taux,
        taxRateId: ligne.taxRateId,
      });
    }
  }

  const totalBaseCentimes = convertirCentimesVersBase(doc.totalCents, taux);
  const netAPayerBase = convertirCentimesVersBase(
    doc.totalCents - (doc.withholdingCents || 0),
    taux
  );
  const retenueBase = totalBaseCentimes - netAPayerBase;

  // Ajustement d'arrondi multi-devise éventuel
  const ecartArrondi = totalBaseCentimes - sommeDebitsBase;
  if (ecartArrondi !== 0) {
    const premierCompteCharge = trouverCompte(accounts, doc.lines[0]?.accountId || '6140', '6140');
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: premierCompteCharge.id,
      accountCode: premierCompteCharge.code,
      accountName: premierCompteCharge.name,
      description: `Ajustement d'arrondi — ${doc.number}`,
      debitCents: ecartArrondi > 0 ? ecartArrondi : 0,
      creditCents: ecartArrondi < 0 ? Math.abs(ecartArrondi) : 0,
      currency: baseCurrency,
    });
  }

  if (retenueBase > 0) {
    const compteRetenueAReverser = trouverCompte(accounts, '2420', '2410');
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteRetenueAReverser.id,
      accountCode: compteRetenueAReverser.code,
      accountName: compteRetenueAReverser.name,
      description: `Retenue à la source à reverser — ${doc.number}`,
      debitCents: 0,
      creditCents: retenueBase,
      currency: doc.currency,
      exchangeRate: taux,
    });
  }

  // Si dépense payée directement via banque/caisse -> crédit compte bancaire ; sinon -> crédit Fournisseurs (2100)
  const compteCredit =
    doc.type === 'depense' && bankAccount
      ? trouverCompte(accounts, bankAccount.glAccountId, '1110')
      : compteFournisseurs;

  lignes.push({
    id: identifiantSuivantMoteur('jl'),
    accountId: compteCredit.id,
    accountCode: compteCredit.code,
    accountName: compteCredit.name,
    description: `${doc.type === 'depense' ? 'Dépense' : 'Facture fournisseur'} ${doc.number} — ${parametres.vendorName}`,
    debitCents: 0,
    creditCents: netAPayerBase,
    currency: doc.currency,
    foreignAmountCents:
      doc.currency !== baseCurrency ? doc.totalCents - (doc.withholdingCents || 0) : undefined,
    exchangeRate: taux,
    contactId: doc.vendorId,
    contactName: parametres.vendorName,
  });

  const lignesFinales =
    doc.type === 'avoir_fournisseur'
      ? lignes.map((l) => ({ ...l, debitCents: l.creditCents, creditCents: l.debitCents }))
      : lignes;

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: doc.date,
    journal: doc.type === 'depense' ? 'BQ' : 'AC',
    reference: doc.number,
    memo: `${doc.type === 'depense' ? 'Dépense' : 'Achat'} ${doc.number} — ${parametres.vendorName}`,
    lines: lignesFinales,
    sourceType:
      doc.type === 'depense'
        ? 'depense'
        : doc.type === 'avoir_fournisseur'
          ? 'avoir_fournisseur'
          : 'facture_fournisseur',
    sourceId: doc.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/** Génère l'écriture d'un paiement fournisseur (avec écart de change réalisé). */
export function comptabiliserPaiementFournisseur(parametres: {
  payment: PaiementFournisseur;
  vendorName: string;
  bankAccount: CompteBancaire;
  bills: DocumentAchat[];
  accounts: CompteComptable[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const { payment, bankAccount, bills, accounts } = parametres;
  const baseCurrency = obtenirDeviseBaseDepuisComptes(accounts);
  const compteBanqueGl = trouverCompte(accounts, bankAccount.glAccountId, '1110');
  const compteFournisseurs = trouverCompte(accounts, '2100', '2100');
  const tauxPaiement = payment.exchangeRate || 1;
  const decaissementBase = convertirCentimesVersBase(payment.amountCents, tauxPaiement);

  const lignes: LigneEcriture[] = [];
  let totalDetteSoldeeBase = 0;

  if (payment.allocations.length === 0) {
    totalDetteSoldeeBase = decaissementBase;
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteFournisseurs.id,
      accountCode: compteFournisseurs.code,
      accountName: compteFournisseurs.name,
      description: `Avance fournisseur ${payment.number} — ${parametres.vendorName}`,
      debitCents: decaissementBase,
      creditCents: 0,
      currency: payment.currency,
      exchangeRate: tauxPaiement,
      contactId: payment.vendorId,
    });
  } else {
    for (const affectation of payment.allocations) {
      const facture = bills.find((b) => b.id === affectation.documentId);
      const tauxFacture = facture?.exchangeRate || tauxPaiement;
      const netDevise = facture
        ? facture.totalCents - (facture.withholdingCents || 0)
        : affectation.amountCents;
      const ouvertAvantDevise = facture
        ? Math.max(0, netDevise - facture.paidCents)
        : affectation.amountCents;
      const ouvertApresDevise = facture
        ? Math.max(0, ouvertAvantDevise - affectation.amountCents)
        : 0;
      const affectationBase = facture
        ? convertirCentimesVersBase(ouvertAvantDevise, tauxFacture) -
          convertirCentimesVersBase(ouvertApresDevise, tauxFacture)
        : convertirCentimesVersBase(affectation.amountCents, tauxFacture);
      totalDetteSoldeeBase += affectationBase;

      lignes.push({
        id: identifiantSuivantMoteur('jl'),
        accountId: compteFournisseurs.id,
        accountCode: compteFournisseurs.code,
        accountName: compteFournisseurs.name,
        description: `Règlement ${affectation.documentNumber} — ${parametres.vendorName}`,
        debitCents: affectationBase,
        creditCents: 0,
        currency: payment.currency,
        exchangeRate: tauxFacture,
        contactId: payment.vendorId,
        contactName: parametres.vendorName,
      });
    }
  }

  lignes.push({
    id: identifiantSuivantMoteur('jl'),
    accountId: compteBanqueGl.id,
    accountCode: compteBanqueGl.code,
    accountName: compteBanqueGl.name,
    description: `Paiement fournisseur ${payment.number} — ${parametres.vendorName}`,
    debitCents: 0,
    creditCents: decaissementBase,
    currency: payment.currency,
    exchangeRate: tauxPaiement,
    contactId: payment.vendorId,
  });

  const ecartChange = totalDetteSoldeeBase - decaissementBase;
  if (ecartChange !== 0) {
    if (ecartChange > 0) {
      const compteGain = trouverCompte(accounts, '4810', '4800');
      lignes.push({
        id: identifiantSuivantMoteur('jl'),
        accountId: compteGain.id,
        accountCode: compteGain.code,
        accountName: compteGain.name,
        description: `Gain de change fournisseur — ${payment.number}`,
        debitCents: 0,
        creditCents: ecartChange,
        currency: baseCurrency,
      });
    } else {
      const comptePerte = trouverCompte(accounts, '6810', '6800');
      lignes.push({
        id: identifiantSuivantMoteur('jl'),
        accountId: comptePerte.id,
        accountCode: comptePerte.code,
        accountName: comptePerte.name,
        description: `Perte de change fournisseur — ${payment.number}`,
        debitCents: Math.abs(ecartChange),
        creditCents: 0,
        currency: baseCurrency,
      });
    }
  }

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: payment.date,
    journal: 'BQ',
    reference: payment.number,
    memo: `Paiement fournisseur ${payment.number} — ${parametres.vendorName}`,
    lines: lignes,
    sourceType: 'paiement_fournisseur',
    sourceId: payment.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/** Génère l'écriture d'un virement interne entre deux comptes bancaires/caisses. */
export function comptabiliserVirementBancaire(parametres: {
  fromAccount: CompteBancaire;
  toAccount: CompteBancaire;
  amountBaseCents: number;
  date: string;
  reference: string;
  memo: string;
  accounts: CompteComptable[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const baseCurrency = obtenirDeviseBaseDepuisComptes(parametres.accounts);
  const compteOrigineGl = trouverCompte(parametres.accounts, parametres.fromAccount.glAccountId, '1110');
  const compteDestGl = trouverCompte(parametres.accounts, parametres.toAccount.glAccountId, '1120');

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: parametres.date,
    journal: 'BQ',
    reference: parametres.reference,
    memo:
      parametres.memo ||
      `Virement ${parametres.fromAccount.name} → ${parametres.toAccount.name}`,
    lines: [
      {
        id: identifiantSuivantMoteur('jl'),
        accountId: compteDestGl.id,
        accountCode: compteDestGl.code,
        accountName: compteDestGl.name,
        description: `Entrée virement depuis ${parametres.fromAccount.name}`,
        debitCents: parametres.amountBaseCents,
        creditCents: 0,
        currency: baseCurrency,
      },
      {
        id: identifiantSuivantMoteur('jl'),
        accountId: compteOrigineGl.id,
        accountCode: compteOrigineGl.code,
        accountName: compteOrigineGl.name,
        description: `Sortie virement vers ${parametres.toAccount.name}`,
        debitCents: 0,
        creditCents: parametres.amountBaseCents,
        currency: baseCurrency,
      },
    ],
    sourceType: 'virement',
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/**
 * Calcule l'impôt sur le revenu salarial mensuel progressif selon le pack pays configuré.
 */
export function calculerImpotRevenuMensuelSelonPack(
  imposableMensuelCentimes: number,
  packCode = 'HT_PCGH',
  devise?: CodeDevise
): number {
  const pack = obtenirPackPays(packCode);
  const regles = pack.payrollRules;
  const dev = devise || pack.primaryCurrency;
  const abattement = regles.annualAllowanceCents || 0;
  const annuelCentimes = Math.max(0, imposableMensuelCentimes * 12 - abattement);
  const annuel = depuisCentimes(annuelCentimes, dev);
  let impotAnnuel = 0;

  for (const tranche of regles.incomeTaxBrackets) {
    if (annuel <= tranche.minAnnual) break;
    const plafond = tranche.maxAnnual === null ? annuel : Math.min(annuel, tranche.maxAnnual);
    const partImposable = Math.max(0, plafond - tranche.minAnnual);
    impotAnnuel += partImposable * (tranche.ratePercent / 100);
  }

  return Math.round(versCentimes(impotAnnuel / 12, dev));
}

/** Alias conservé pour rétrocompatibilité (barème HT_PCGH par défaut). */
export function calculerIriMensuelCentimes(imposableMensuelCentimes: number): number {
  return calculerImpotRevenuMensuelSelonPack(imposableMensuelCentimes, 'HT_PCGH', 'HTG');
}

/** Calcule un bulletin de paie complet (brut -> retenues -> net & coût employeur) selon le pack pays actif. */
export function calculerMontantsBulletinPaie(parametres: {
  payRunId: string;
  employeeId: string;
  employeeName: string;
  periodLabel: string;
  baseSalaryCents: number;
  overtimeCents?: number;
  bonusCents?: number;
  allowanceCents?: number;
  otherDeductionsCents?: number;
  status?: BulletinPaie['status'];
  countryPackCode?: string;
  baseCurrency?: CodeDevise;
}): BulletinPaie {
  const pack = obtenirPackPays(parametres.countryPackCode || 'HT_PCGH');
  const regles = pack.payrollRules;
  const dev = parametres.baseCurrency || pack.primaryCurrency;

  const heuresSup = parametres.overtimeCents || 0;
  const primes = parametres.bonusCents || 0;
  const indemnite = parametres.allowanceCents || 0;
  const autresRetenues = parametres.otherDeductionsCents || 0;
  const grossSalaryCents = parametres.baseSalaryCents + heuresSup + primes + indemnite;

  const plafond = regles.employeeSocialCeilingCents;
  const assietteSociale =
    plafond !== null ? Math.min(parametres.baseSalaryCents, plafond) : parametres.baseSalaryCents;

  const onaEmployeeCents = pourcentageDeCentimes(assietteSociale, regles.employeeSocialRatePercent);
  const iriTaxCents = calculerImpotRevenuMensuelSelonPack(
    Math.max(0, grossSalaryCents - onaEmployeeCents),
    pack.code,
    dev
  );
  const netPayableCents = grossSalaryCents - onaEmployeeCents - iriTaxCents - autresRetenues;

  const onaEmployerCents = pourcentageDeCentimes(assietteSociale, regles.employerPensionRatePercent);
  const ofatmaEmployerCents = pourcentageDeCentimes(
    parametres.baseSalaryCents,
    regles.employerHealthAccidentRatePercent
  );
  const totalEmployerCostCents = grossSalaryCents + onaEmployerCents + ofatmaEmployerCents;

  return {
    id: identifiantSuivantMoteur('ps'),
    payRunId: parametres.payRunId,
    employeeId: parametres.employeeId,
    employeeName: parametres.employeeName,
    periodLabel: parametres.periodLabel,
    baseSalaryCents: parametres.baseSalaryCents,
    overtimeCents: heuresSup,
    bonusCents: primes,
    allowanceCents: indemnite,
    grossSalaryCents,
    onaEmployeeCents,
    iriTaxCents,
    otherDeductionsCents: autresRetenues,
    netPayableCents,
    onaEmployerCents,
    ofatmaEmployerCents,
    totalEmployerCostCents,
    employeeSocialLabel: regles.employeeSocialLabel,
    incomeTaxLabel: regles.incomeTaxLabel,
    employerPensionLabel: regles.employerPensionLabel,
    employerHealthLabel: regles.employerHealthAccidentLabel,
    status: parametres.status || 'calculé',
  };
}

/** Génère l'écriture comptable complète d'un cycle de paie. */
export function comptabiliserCyclePaie(parametres: {
  payRun: CyclePaie;
  bankAccount?: CompteBancaire;
  accounts: CompteComptable[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
  countryPackCode?: string;
}): EcritureComptable {
  const { payRun, accounts, bankAccount } = parametres;
  const baseCurrency = obtenirDeviseBaseDepuisComptes(accounts);
  const pack = obtenirPackPays(parametres.countryPackCode || 'HT_PCGH');
  const compteSalaires = trouverCompte(accounts, '6410', '6400');
  const compteChargesPat = trouverCompte(accounts, '6420', '6400');
  const compteNet = bankAccount
    ? trouverCompte(accounts, bankAccount.glAccountId, '1110')
    : trouverCompte(accounts, '2310', '2300');
  const compteIri = trouverCompte(accounts, '2430', '2410');
  const compteOna = trouverCompte(accounts, '2440', '2410');

  let totalBrut = 0;
  let totalChargesPatronales = 0;
  let totalNet = 0;
  let totalIri = 0;
  let totalCotisationsSociales = 0;

  for (const bp of payRun.payslips) {
    totalBrut += bp.grossSalaryCents;
    totalChargesPatronales += bp.onaEmployerCents + bp.ofatmaEmployerCents;
    totalNet += bp.netPayableCents;
    totalIri += bp.iriTaxCents;
    totalCotisationsSociales +=
      bp.onaEmployeeCents + bp.onaEmployerCents + bp.ofatmaEmployerCents + bp.otherDeductionsCents;
  }

  const lignes: LigneEcriture[] = [
    {
      id: identifiantSuivantMoteur('jl'),
      accountId: compteSalaires.id,
      accountCode: compteSalaires.code,
      accountName: compteSalaires.name,
      description: `Salaires bruts — ${payRun.periodLabel}`,
      debitCents: totalBrut,
      creditCents: 0,
      currency: baseCurrency,
    },
    {
      id: identifiantSuivantMoteur('jl'),
      accountId: compteChargesPat.id,
      accountCode: compteChargesPat.code,
      accountName: compteChargesPat.name,
      description: `Cotisations patronales (${pack.payrollRules.employerPensionLabel}) — ${payRun.periodLabel}`,
      debitCents: totalChargesPatronales,
      creditCents: 0,
      currency: baseCurrency,
    },
    {
      id: identifiantSuivantMoteur('jl'),
      accountId: compteNet.id,
      accountCode: compteNet.code,
      accountName: compteNet.name,
      description: bankAccount
        ? `Paiement salaires nets — ${payRun.periodLabel}`
        : `Salaires nets à payer — ${payRun.periodLabel}`,
      debitCents: 0,
      creditCents: totalNet,
      currency: baseCurrency,
    },
    {
      id: identifiantSuivantMoteur('jl'),
      accountId: compteIri.id,
      accountCode: compteIri.code,
      accountName: compteIri.name,
      description: `${pack.payrollRules.incomeTaxLabel} — ${payRun.periodLabel}`,
      debitCents: 0,
      creditCents: totalIri,
      currency: baseCurrency,
    },
    {
      id: identifiantSuivantMoteur('jl'),
      accountId: compteOna.id,
      accountCode: compteOna.code,
      accountName: compteOna.name,
      description: `Cotisations sociales à verser — ${payRun.periodLabel}`,
      debitCents: 0,
      creditCents: totalCotisationsSociales,
      currency: baseCurrency,
    },
  ];

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: payRun.payDate,
    journal: 'PA',
    reference: `PAIE-${payRun.id.slice(-6).toUpperCase()}`,
    memo: `Comptabilisation paie — ${payRun.periodLabel}`,
    lines: lignes,
    sourceType: 'paie',
    sourceId: payRun.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/** Génère l'écriture d'amortissement d'une immobilisation. */
export function comptabiliserAmortissement(parametres: {
  asset: Immobilisation;
  amountCents: number;
  date: string;
  accounts: CompteComptable[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const baseCurrency = obtenirDeviseBaseDepuisComptes(parametres.accounts);
  const compteDotation = trouverCompte(parametres.accounts, parametres.asset.expenseDepAccountId, '6610');
  const compteAmortCumule = trouverCompte(
    parametres.accounts,
    parametres.asset.accumulatedDepAccountId,
    '1890'
  );

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: parametres.date,
    journal: 'IM',
    reference: `AMORT-${parametres.asset.code}`,
    memo: `Dotation aux amortissements — ${parametres.asset.name}`,
    lines: [
      {
        id: identifiantSuivantMoteur('jl'),
        accountId: compteDotation.id,
        accountCode: compteDotation.code,
        accountName: compteDotation.name,
        description: `Dotation amortissement ${parametres.asset.name}`,
        debitCents: parametres.amountCents,
        creditCents: 0,
        currency: baseCurrency,
      },
      {
        id: identifiantSuivantMoteur('jl'),
        accountId: compteAmortCumule.id,
        accountCode: compteAmortCumule.code,
        accountName: compteAmortCumule.name,
        description: `Amortissement cumulé ${parametres.asset.name}`,
        debitCents: 0,
        creditCents: parametres.amountCents,
        currency: baseCurrency,
      },
    ],
    sourceType: 'amortissement',
    sourceId: parametres.asset.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/** Génère l'écriture de cession / mise au rebut d'une immobilisation (sortie brute, amort. cumulés, produit/perte). */
export function comptabiliserCessionImmobilisation(parametres: {
  asset: Immobilisation;
  disposalDate: string;
  disposalAmountCents: number;
  bankAccount?: CompteBancaire;
  accounts: CompteComptable[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const { asset, disposalAmountCents, bankAccount, accounts } = parametres;
  const baseCurrency = obtenirDeviseBaseDepuisComptes(accounts);
  if (asset.status === 'cédée') {
    throw new Error(`L'immobilisation ${asset.code} est déjà cédée.`);
  }

  const compteActif = trouverCompte(accounts, asset.assetAccountId, '1810');
  const compteAmortCumule = trouverCompte(accounts, asset.accumulatedDepAccountId, '1890');
  const compteEncaissement = bankAccount
    ? trouverCompte(accounts, bankAccount.glAccountId, '1110')
    : trouverCompte(accounts, '1110', '1110');
  const comptePlusValue = trouverCompte(accounts, '4820', '4810');
  const compteMoinsValue = trouverCompte(accounts, '6820', '6810');

  const valeurNetteComptableCentimes = asset.acquisitionCostCents - asset.accumulatedDepCents;
  const plusOuMoinsValueCentimes = disposalAmountCents - valeurNetteComptableCentimes;

  const lignes: LigneEcriture[] = [];

  if (disposalAmountCents > 0) {
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteEncaissement.id,
      accountCode: compteEncaissement.code,
      accountName: compteEncaissement.name,
      description: `Produit de cession ${asset.code} — ${asset.name}`,
      debitCents: disposalAmountCents,
      creditCents: 0,
      currency: baseCurrency,
    });
  }

  if (asset.accumulatedDepCents > 0) {
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteAmortCumule.id,
      accountCode: compteAmortCumule.code,
      accountName: compteAmortCumule.name,
      description: `Solde amortissements cumulés — ${asset.code}`,
      debitCents: asset.accumulatedDepCents,
      creditCents: 0,
      currency: baseCurrency,
    });
  }

  if (plusOuMoinsValueCentimes < 0) {
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteMoinsValue.id,
      accountCode: compteMoinsValue.code,
      accountName: compteMoinsValue.name,
      description: `Moins-value nette sur cession ${asset.code}`,
      debitCents: Math.abs(plusOuMoinsValueCentimes),
      creditCents: 0,
      currency: baseCurrency,
    });
  }

  lignes.push({
    id: identifiantSuivantMoteur('jl'),
    accountId: compteActif.id,
    accountCode: compteActif.code,
    accountName: compteActif.name,
    description: `Sortie d'actif brut — ${asset.name}`,
    debitCents: 0,
    creditCents: asset.acquisitionCostCents,
    currency: baseCurrency,
  });

  if (plusOuMoinsValueCentimes > 0) {
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: comptePlusValue.id,
      accountCode: comptePlusValue.code,
      accountName: comptePlusValue.name,
      description: `Plus-value nette sur cession ${asset.code}`,
      debitCents: 0,
      creditCents: plusOuMoinsValueCentimes,
      currency: baseCurrency,
    });
  }

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: parametres.disposalDate,
    journal: 'IM',
    reference: `CESS-${asset.code}`,
    memo: `Cession immobilisation — ${asset.name} (VNC ${valeurNetteComptableCentimes} cts, prix ${disposalAmountCents} cts)`,
    lines: lignes,
    sourceType: 'cession_immobilisation',
    sourceId: asset.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

// ============================================================================
// CALCULATEURS D'ÉTATS FINANCIERS (100 % DÉRIVÉS DU GRAND LIVRE)
// ============================================================================

export interface LigneBalanceGenerale {
  accountId: string;
  code: string;
  name: string;
  nature: CompteComptable['nature'];
  type: CompteComptable['type'];
  totalDebitCents: number;
  totalCreditCents: number;
  debitBalanceCents: number;
  creditBalanceCents: number;
  netBalanceCents: number; // positif selon sens normal du compte
}

export function calculerBalanceGenerale(
  comptes: CompteComptable[],
  ecritures: EcritureComptable[],
  options?: {
    startDate?: string;
    endDate?: string;
    costCenterId?: string;
    locationId?: string;
    projectId?: string;
  }
): {
  rows: LigneBalanceGenerale[];
  totalDebitCents: number;
  totalCreditCents: number;
  totalDebitBalanceCents: number;
  totalCreditBalanceCents: number;
  isBalanced: boolean;
} {
  const cumuls = new Map<string, { debit: number; credit: number }>();

  for (const ecriture of ecritures) {
    if (options?.startDate && ecriture.date < options.startDate) continue;
    if (options?.endDate && ecriture.date > options.endDate) continue;

    for (const ligne of ecriture.lines) {
      if (options?.costCenterId && ligne.costCenterId !== options.costCenterId) continue;
      if (options?.locationId && ligne.locationId !== options.locationId) continue;
      if (options?.projectId && ligne.projectId !== options.projectId) continue;

      const courant = cumuls.get(ligne.accountId) || { debit: 0, credit: 0 };
      courant.debit += ligne.debitCents;
      courant.credit += ligne.creditCents;
      cumuls.set(ligne.accountId, courant);
    }
  }

  const rows: LigneBalanceGenerale[] = [];
  let totalDebitCents = 0;
  let totalCreditCents = 0;
  let totalDebitBalanceCents = 0;
  let totalCreditBalanceCents = 0;

  for (const compte of comptes) {
    const s = cumuls.get(compte.id);
    if (!s || (s.debit === 0 && s.credit === 0)) continue;

    totalDebitCents += s.debit;
    totalCreditCents += s.credit;

    const ecart = s.debit - s.credit;
    const debitBalanceCents = ecart > 0 ? ecart : 0;
    const creditBalanceCents = ecart < 0 ? Math.abs(ecart) : 0;

    totalDebitBalanceCents += debitBalanceCents;
    totalCreditBalanceCents += creditBalanceCents;

    const netBalanceCents =
      compte.normalBalance === 'debit' ? s.debit - s.credit : s.credit - s.debit;

    rows.push({
      accountId: compte.id,
      code: compte.code,
      name: compte.name,
      nature: compte.nature,
      type: compte.type,
      totalDebitCents: s.debit,
      totalCreditCents: s.credit,
      debitBalanceCents,
      creditBalanceCents,
      netBalanceCents,
    });
  }

  rows.sort((a, b) => a.code.localeCompare(b.code));

  return {
    rows,
    totalDebitCents,
    totalCreditCents,
    totalDebitBalanceCents,
    totalCreditBalanceCents,
    isBalanced:
      totalDebitCents === totalCreditCents && totalDebitBalanceCents === totalCreditBalanceCents,
  };
}

export interface DonneesCompteResultat {
  startDate: string;
  endDate: string;
  revenueRows: LigneBalanceGenerale[];
  cogsRows: LigneBalanceGenerale[];
  expenseRows: LigneBalanceGenerale[];
  totalRevenueCents: number;
  totalCogsCents: number;
  grossProfitCents: number;
  totalExpensesCents: number;
  netIncomeCents: number;
}

const CODES_COMPTES_CMV = new Set(['5000', '5100', '6010', '6031', 'P4-5100']);

export function calculerCompteResultat(
  comptes: CompteComptable[],
  ecritures: EcritureComptable[],
  dateDebut: string,
  dateFin: string,
  filtres?: { costCenterId?: string; locationId?: string; projectId?: string }
): DonneesCompteResultat {
  const balance = calculerBalanceGenerale(comptes, ecritures, {
    startDate: dateDebut,
    endDate: dateFin,
    costCenterId: filtres?.costCenterId,
    locationId: filtres?.locationId,
    projectId: filtres?.projectId,
  });

  const estCompteCmv = (compte: LigneBalanceGenerale) =>
    compte.type === 'cout_ventes' || CODES_COMPTES_CMV.has(compte.code);
  const revenueRows = balance.rows.filter((r) => r.nature === 'produits');
  const cogsRows = balance.rows.filter(estCompteCmv);
  const expenseRows = balance.rows.filter((r) => r.nature === 'charges' && !estCompteCmv(r));

  const totalRevenueCents = revenueRows.reduce((s, r) => s + r.netBalanceCents, 0);
  const totalCogsCents = cogsRows.reduce((s, r) => s + r.netBalanceCents, 0);
  const grossProfitCents = totalRevenueCents - totalCogsCents;
  const totalExpensesCents = expenseRows.reduce((s, r) => s + r.netBalanceCents, 0);
  const netIncomeCents = grossProfitCents - totalExpensesCents;

  return {
    startDate: dateDebut,
    endDate: dateFin,
    revenueRows,
    cogsRows,
    expenseRows,
    totalRevenueCents,
    totalCogsCents,
    grossProfitCents,
    totalExpensesCents,
    netIncomeCents,
  };
}

export interface DonneesBilan {
  asOfDate: string;
  currentAssets: LigneBalanceGenerale[];
  fixedAssets: LigneBalanceGenerale[];
  totalAssetsCents: number;
  currentLiabilities: LigneBalanceGenerale[];
  nonCurrentLiabilities: LigneBalanceGenerale[];
  totalLiabilitiesCents: number;
  equityRows: LigneBalanceGenerale[];
  currentNetIncomeCents: number;
  totalEquityCents: number;
  totalLiabilitiesAndEquityCents: number;
  isBalanced: boolean;
  discrepancyCents: number;
}

export function calculerBilan(
  comptes: CompteComptable[],
  ecritures: EcritureComptable[],
  dateCloture: string
): DonneesBilan {
  const balance = calculerBalanceGenerale(comptes, ecritures, { endDate: dateCloture });

  const lignesActif = balance.rows.filter((r) => r.nature === 'actif');
  const currentAssets = lignesActif.filter((r) => r.type !== 'actif_immobilise');
  const fixedAssets = lignesActif.filter((r) => r.type === 'actif_immobilise');
  const totalAssetsCents = lignesActif.reduce((s, r) => s + r.netBalanceCents, 0);

  const lignesPassif = balance.rows.filter((r) => r.nature === 'passif');
  const currentLiabilities = lignesPassif.filter((r) => r.type !== 'passif_non_courant');
  const nonCurrentLiabilities = lignesPassif.filter((r) => r.type === 'passif_non_courant');
  const totalLiabilitiesCents = lignesPassif.reduce((s, r) => s + r.netBalanceCents, 0);

  const equityRows = balance.rows.filter((r) => r.nature === 'capitaux');
  const capitauxBaseCentimes = equityRows.reduce((s, r) => s + r.netBalanceCents, 0);

  // Résultat cumulé (Produits - Charges jusqu'à dateCloture)
  const sommeProduits = balance.rows
    .filter((r) => r.nature === 'produits')
    .reduce((s, r) => s + r.netBalanceCents, 0);
  const sommeCharges = balance.rows
    .filter((r) => r.nature === 'charges')
    .reduce((s, r) => s + r.netBalanceCents, 0);
  const currentNetIncomeCents = sommeProduits - sommeCharges;

  const totalEquityCents = capitauxBaseCentimes + currentNetIncomeCents;
  const totalLiabilitiesAndEquityCents = totalLiabilitiesCents + totalEquityCents;
  const discrepancyCents = totalAssetsCents - totalLiabilitiesAndEquityCents;

  return {
    asOfDate: dateCloture,
    currentAssets,
    fixedAssets,
    totalAssetsCents,
    currentLiabilities,
    nonCurrentLiabilities,
    totalLiabilitiesCents,
    equityRows,
    currentNetIncomeCents,
    totalEquityCents,
    totalLiabilitiesAndEquityCents,
    isBalanced: discrepancyCents === 0,
    discrepancyCents,
  };
}

export interface DonneesFluxTresorerie {
  startDate: string;
  endDate: string;
  openingCashCents: number;
  netIncomeCents: number;
  depreciationAddBackCents: number;
  arChangeCents: number;
  inventoryChangeCents: number;
  apAndTaxChangeCents: number;
  operatingCashFlowCents: number;
  investingCashFlowCents: number;
  financingCashFlowCents: number;
  netCashChangeCents: number;
  endingCashCents: number;
}

export function calculerFluxTresorerie(
  comptes: CompteComptable[],
  ecritures: EcritureComptable[],
  dateDebut: string,
  dateFin: string
): DonneesFluxTresorerie {
  const comptesTresorerie = new Set(
    comptes.filter((a) => a.type === 'banque_caisse').map((a) => a.id)
  );

  const veilleDebut = new Date(`${dateDebut}T00:00:00Z`);
  veilleDebut.setUTCDate(veilleDebut.getUTCDate() - 1);
  const chaineVeille = veilleDebut.toISOString().slice(0, 10);

  const balanceDebut = calculerBalanceGenerale(comptes, ecritures, { endDate: chaineVeille });
  const balanceFin = calculerBalanceGenerale(comptes, ecritures, { endDate: dateFin });
  const resultatPeriode = calculerCompteResultat(comptes, ecritures, dateDebut, dateFin);

  const sommeParTypes = (
    lignes: LigneBalanceGenerale[],
    types: CompteComptable['type'][],
    codes: string[] = []
  ) => {
    const codesComptes = new Set(codes);
    return lignes
      .filter((r) => types.includes(r.type) || codesComptes.has(r.code))
      .reduce((s, r) => s + r.netBalanceCents, 0);
  };

  const openingCashCents = balanceDebut.rows
    .filter((r) => comptesTresorerie.has(r.accountId))
    .reduce((s, r) => s + r.netBalanceCents, 0);
  const endingCashCents = balanceFin.rows
    .filter((r) => comptesTresorerie.has(r.accountId))
    .reduce((s, r) => s + r.netBalanceCents, 0);

  // Dotations aux amortissements sur la période
  const depreciationAddBackCents = resultatPeriode.expenseRows
    .filter((r) => r.code.startsWith('66'))
    .reduce((s, r) => s + r.netBalanceCents, 0);

  const clientsDebut = sommeParTypes(balanceDebut.rows, ['creances_clients'], ['1200', 'P4-1200']);
  const clientsFin = sommeParTypes(balanceFin.rows, ['creances_clients'], ['1200', 'P4-1200']);
  const arChangeCents = -(clientsFin - clientsDebut);

  const stockDebut = sommeParTypes(balanceDebut.rows, ['stocks'], ['1300', 'P4-1300']);
  const stockFin = sommeParTypes(balanceFin.rows, ['stocks'], ['1300', 'P4-1300']);
  const inventoryChangeCents = -(stockFin - stockDebut);

  const dettesDebut = sommeParTypes(balanceDebut.rows, [
    'dettes_fournisseurs',
    'dettes_fiscales_sociales',
    'passif_courant',
  ]);
  const dettesFin = sommeParTypes(balanceFin.rows, [
    'dettes_fournisseurs',
    'dettes_fiscales_sociales',
    'passif_courant',
  ]);
  const apAndTaxChangeCents = dettesFin - dettesDebut;

  const operatingCashFlowCents =
    resultatPeriode.netIncomeCents +
    depreciationAddBackCents +
    arChangeCents +
    inventoryChangeCents +
    apAndTaxChangeCents;

  // Investissements (variation brute des immobilisations hors amortissements cumulés 1890)
  const immoBrutDebut = balanceDebut.rows
    .filter((r) => r.type === 'actif_immobilise' && !r.code.startsWith('189'))
    .reduce((s, r) => s + r.netBalanceCents, 0);
  const immoBrutFin = balanceFin.rows
    .filter((r) => r.type === 'actif_immobilise' && !r.code.startsWith('189'))
    .reduce((s, r) => s + r.netBalanceCents, 0);
  const investingCashFlowCents = -(immoBrutFin - immoBrutDebut);

  // Financement (dettes non courantes + capital hors résultat)
  const finDebut = sommeParTypes(balanceDebut.rows, ['passif_non_courant', 'capitaux_propres']);
  const finFin = sommeParTypes(balanceFin.rows, ['passif_non_courant', 'capitaux_propres']);
  const financingCashFlowCents = finFin - finDebut;

  const netCashChangeCents = endingCashCents - openingCashCents;

  return {
    startDate: dateDebut,
    endDate: dateFin,
    openingCashCents,
    netIncomeCents: resultatPeriode.netIncomeCents,
    depreciationAddBackCents,
    arChangeCents,
    inventoryChangeCents,
    apAndTaxChangeCents,
    operatingCashFlowCents,
    investingCashFlowCents,
    financingCashFlowCents,
    netCashChangeCents,
    endingCashCents,
  };
}

export interface LigneBalanceAgee {
  contactId: string;
  contactName: string;
  currentCents: number; // Non échu ou 0-30j
  days31_60Cents: number;
  days61_90Cents: number;
  days90PlusCents: number;
  totalCents: number;
}

export function calculerBalanceAgee(
  elements: {
    contactId: string;
    contactName: string;
    dueDate: string;
    openAmountBaseCents: number;
  }[],
  dateReference: string
): {
  rows: LigneBalanceAgee[];
  totals: Omit<LigneBalanceAgee, 'contactId' | 'contactName'>;
} {
  const parTiers = new Map<string, LigneBalanceAgee>();

  for (const elem of elements) {
    if (elem.openAmountBaseCents <= 0) continue;
    const ligne = parTiers.get(elem.contactId) || {
      contactId: elem.contactId,
      contactName: elem.contactName,
      currentCents: 0,
      days31_60Cents: 0,
      days61_90Cents: 0,
      days90PlusCents: 0,
      totalCents: 0,
    };

    const joursRetard = joursEntre(elem.dueDate, dateReference);
    if (joursRetard <= 30) {
      ligne.currentCents += elem.openAmountBaseCents;
    } else if (joursRetard <= 60) {
      ligne.days31_60Cents += elem.openAmountBaseCents;
    } else if (joursRetard <= 90) {
      ligne.days61_90Cents += elem.openAmountBaseCents;
    } else {
      ligne.days90PlusCents += elem.openAmountBaseCents;
    }
    ligne.totalCents += elem.openAmountBaseCents;
    parTiers.set(elem.contactId, ligne);
  }

  const rows = Array.from(parTiers.values()).sort((a, b) => b.totalCents - a.totalCents);
  const totals = rows.reduce(
    (acc, r) => ({
      currentCents: acc.currentCents + r.currentCents,
      days31_60Cents: acc.days31_60Cents + r.days31_60Cents,
      days61_90Cents: acc.days61_90Cents + r.days61_90Cents,
      days90PlusCents: acc.days90PlusCents + r.days90PlusCents,
      totalCents: acc.totalCents + r.totalCents,
    }),
    { currentCents: 0, days31_60Cents: 0, days61_90Cents: 0, days90PlusCents: 0, totalCents: 0 }
  );

  return { rows, totals };
}

/** Calcule le solde comptable d'un compte bancaire à partir du grand livre. */
export function calculerSoldeBancaireGrandLivreCentimes(
  compteBancaire: CompteBancaire,
  ecritures: EcritureComptable[]
): number {
  let solde = 0;
  for (const e of ecritures) {
    for (const l of e.lines) {
      if (l.accountId === compteBancaire.glAccountId) {
        solde += l.debitCents - l.creditCents;
      }
    }
  }
  return solde;
}

/** Calcule l'écart de rapprochement bancaire en temps réel. */
export function calculerEcartRapprochement(parametres: {
  reconciliation: RapprochementBancaire;
  transactions: TransactionBancaire[];
}): {
  clearedSumCents: number;
  computedClearedBalanceCents: number;
  differenceCents: number;
  isReadyToClose: boolean;
} {
  const ensemblePointees = new Set(parametres.reconciliation.clearedTransactionIds);
  const clearedSumCents = parametres.transactions
    .filter(
      (t) =>
        t.bankAccountId === parametres.reconciliation.bankAccountId &&
        ensemblePointees.has(t.id)
    )
    .reduce((somme, t) => somme + t.amountCents, 0);

  const computedClearedBalanceCents =
    parametres.reconciliation.openingBalanceCents + clearedSumCents;
  const differenceCents =
    parametres.reconciliation.statementEndingBalanceCents - computedClearedBalanceCents;
  return {
    clearedSumCents,
    computedClearedBalanceCents,
    differenceCents,
    isReadyToClose: differenceCents === 0,
  };
}

/** Calcule la déclaration de TCA / taxes sur une période à partir des documents et écritures. */
export function calculerSyntheseTaxes(parametres: {
  salesDocuments: DocumentVente[];
  purchaseDocuments: DocumentAchat[];
  startDate: string;
  endDate: string;
}): {
  taxableSalesCents: number;
  tcaCollectedCents: number;
  taxablePurchasesCents: number;
  tcaDeductibleCents: number;
  withholdingCollectedCents: number;
  withholdingPaidCents: number;
  netTcaPayableCents: number;
} {
  const dansPlage = (d: string) => d >= parametres.startDate && d <= parametres.endDate;

  let taxableSalesCents = 0;
  let tcaCollectedCents = 0;
  let withholdingPaidCents = 0;

  for (const doc of parametres.salesDocuments) {
    if (!dansPlage(doc.date)) continue;
    if (doc.type !== 'facture' && doc.type !== 'recu_vente' && doc.type !== 'note_credit') continue;
    if (doc.status === 'brouillon' || doc.status === 'annulée') continue;
    const signe = doc.type === 'note_credit' ? -1 : 1;
    const taux = doc.exchangeRate || 1;
    taxableSalesCents += signe * convertirCentimesVersBase(doc.subtotalCents, taux);
    tcaCollectedCents += signe * convertirCentimesVersBase(doc.taxTotalCents, taux);
    withholdingPaidCents += signe * convertirCentimesVersBase(doc.withholdingCents || 0, taux);
  }

  let taxablePurchasesCents = 0;
  let tcaDeductibleCents = 0;
  let withholdingCollectedCents = 0;

  for (const doc of parametres.purchaseDocuments) {
    if (!dansPlage(doc.date)) continue;
    if (doc.type === 'bon_commande' || doc.status === 'annulée' || doc.status === 'brouillon')
      continue;
    const signe = doc.type === 'avoir_fournisseur' ? -1 : 1;
    const taux = doc.exchangeRate || 1;
    taxablePurchasesCents += signe * convertirCentimesVersBase(doc.subtotalCents, taux);
    tcaDeductibleCents += signe * convertirCentimesVersBase(doc.taxTotalCents, taux);
    withholdingCollectedCents += signe * convertirCentimesVersBase(doc.withholdingCents || 0, taux);
  }

  const netTcaPayableCents =
    tcaCollectedCents - tcaDeductibleCents + withholdingCollectedCents - withholdingPaidCents;

  return {
    taxableSalesCents,
    tcaCollectedCents,
    taxablePurchasesCents,
    tcaDeductibleCents,
    withholdingCollectedCents,
    withholdingPaidCents,
    netTcaPayableCents,
  };
}

/** Calcule le gain/perte de change latent sur les créances et dettes en devise étrangère. */
export function calculerEcartChangeLatent(parametres: {
  salesDocuments: DocumentVente[];
  purchaseDocuments: DocumentAchat[];
  currentRates: Record<CodeDevise, number>;
  baseCurrency?: CodeDevise;
}): {
  receivablesUnrealizedCents: number;
  payablesUnrealizedCents: number;
  totalUnrealizedCents: number;
} {
  const ctxCurrency = obtenirContexteFormatageActif().primaryCurrency;
  const tauxUnitaire = Object.entries(parametres.currentRates || {}).find(
    ([, rate]) => rate === 1
  )?.[0];
  const baseDev = (
    parametres.baseCurrency ||
    (ctxCurrency && parametres.currentRates?.[ctxCurrency] === 1
      ? ctxCurrency
      : tauxUnitaire || ctxCurrency || 'USD')
  ).toUpperCase();
  let receivablesUnrealizedCents = 0;
  for (const inv of parametres.salesDocuments) {
    if (inv.type !== 'facture' || inv.currency.toUpperCase() === baseDev) continue;
    if (inv.status === 'payée' || inv.status === 'annulée' || inv.status === 'brouillon') continue;
    const ouvertDevise = Math.max(0, inv.totalCents - inv.paidCents);
    const comptabiliseBase = convertirCentimesVersBase(ouvertDevise, inv.exchangeRate);
    const courantBase = convertirCentimesVersBase(
      ouvertDevise,
      parametres.currentRates[inv.currency] || inv.exchangeRate
    );
    receivablesUnrealizedCents += courantBase - comptabiliseBase;
  }

  let payablesUnrealizedCents = 0;
  for (const bill of parametres.purchaseDocuments) {
    if (bill.type !== 'facture_fournisseur' || bill.currency.toUpperCase() === baseDev) continue;
    if (bill.status === 'payée' || bill.status === 'annulée' || bill.status === 'brouillon')
      continue;
    const ouvertDevise = Math.max(0, bill.totalCents - bill.paidCents);
    const comptabiliseBase = convertirCentimesVersBase(ouvertDevise, bill.exchangeRate);
    const courantBase = convertirCentimesVersBase(
      ouvertDevise,
      parametres.currentRates[bill.currency] || bill.exchangeRate
    );
    payablesUnrealizedCents += comptabiliseBase - courantBase; // Si devise monte, dette monte = perte
  }

  return {
    receivablesUnrealizedCents,
    payablesUnrealizedCents,
    totalUnrealizedCents: receivablesUnrealizedCents + payablesUnrealizedCents,
  };
}

export function appliquerPourcentage(centimes: number, taux: number): number {
  return pourcentageDeCentimes(centimes, taux);
}

// ============================================================================
// CHAÎNE DE HACHAGE SHA-256 (ÉCRITURES & PISTE D'AUDIT) — IMMUABILITÉ LOCALE
// Limitation importante : dans une application 100 % locale (sans serveur ni
// stockage WORM externe), l'utilisateur possède un accès technique complet à
// son navigateur (localStorage / export JSON). La chaîne de hachage permet de
// DÉTECTER toute altération silencieuse d'une écriture, d'une ligne ou d'un
// journal d'audit, mais ne constitue pas une certification fiscale infalsifiable.
// ============================================================================

export function calculerEmpreinteEcriture(
  ecriture: EcritureComptable,
  empreintePrecedente: string,
  indexChaine: number
): string {
  // On scelle le contenu comptable immuable ; `status` et `reversedById`
  // restent hors empreinte afin que l'annotation d'extourne reste permise sans
  // casser la chaîne historique, l'extourne étant elle-même une nouvelle écriture scellée.
  const chargeUtile = {
    id: ecriture.id,
    chainIndex: indexChaine,
    previousHash: empreintePrecedente,
    entryNumber: ecriture.entryNumber,
    date: ecriture.date,
    journal: ecriture.journal,
    reference: ecriture.reference,
    memo: ecriture.memo,
    lines: ecriture.lines.map((l) => ({
      id: l.id,
      accountId: l.accountId,
      accountCode: l.accountCode,
      accountName: l.accountName,
      description: l.description,
      debitCents: l.debitCents,
      creditCents: l.creditCents,
      currency: l.currency,
      foreignAmountCents: l.foreignAmountCents,
      exchangeRate: l.exchangeRate,
      contactId: l.contactId,
      costCenterId: l.costCenterId,
      projectId: l.projectId,
      taxRateId: l.taxRateId,
    })),
    sourceType: ecriture.sourceType,
    sourceId: ecriture.sourceId,
    reversesEntryId: ecriture.reversesEntryId,
    createdBy: ecriture.createdBy,
    createdAt: ecriture.createdAt,
  };
  return calculerSha256Hex(jsonCanonique(chargeUtile));
}

export function calculerEmpreinteEcritureDjangoV1(ecriture: EcritureComptable): string {
  const lignes = [...ecriture.lines]
    .sort(
      (a, b) =>
        (a.lineIndex ?? Number.MAX_SAFE_INTEGER) - (b.lineIndex ?? Number.MAX_SAFE_INTEGER) ||
        a.id.localeCompare(b.id)
    )
    .map((ligne) => ({
      account_code: ligne.accountCode,
      debit_cents: ligne.debitCents,
      credit_cents: ligne.creditCents,
    }));
  const charge = {
    chain_index: ecriture.chainIndex ?? 0,
    previous_hash: ecriture.previousHash ?? 'GENESIS',
    entry_number: ecriture.entryNumber,
    date: ecriture.date,
    journal: ecriture.journal,
    lines: lignes,
  };
  return calculerSha256Hex(jsonCanoniquePython(charge));
}

export function scellerChaineEcritures(
  ecrituresChronologiques: EcritureComptable[]
): EcritureComptable[] {
  let prev = EMPREINTE_GENESE;
  return ecrituresChronologiques.map((ecriture, idx) => {
    const empreinte = calculerEmpreinteEcriture(ecriture, prev, idx);
    const scellee: EcritureComptable = {
      ...ecriture,
      chainIndex: idx,
      previousHash: prev,
      hash: empreinte,
    };
    prev = empreinte;
    return scellee;
  });
}

export function ajouterEcritureScellee(
  ecrituresExistantes: EcritureComptable[],
  nouvelleEcriture: EcritureComptable,
  enTete = true
): EcritureComptable[] {
  const ordonnees = trierEcrituresParChaine(ecrituresExistantes);
  const derniere = ordonnees[ordonnees.length - 1];
  const indexSuivant =
    derniere && typeof derniere.chainIndex === 'number'
      ? derniere.chainIndex + 1
      : ordonnees.length;
  const empreintePrev = derniere?.hash || EMPREINTE_GENESE;
  const empreinte = calculerEmpreinteEcriture(nouvelleEcriture, empreintePrev, indexSuivant);
  const scellee: EcritureComptable = {
    ...nouvelleEcriture,
    chainIndex: indexSuivant,
    previousHash: empreintePrev,
    hash: empreinte,
  };
  return enTete ? [scellee, ...ecrituresExistantes] : [...ecrituresExistantes, scellee];
}

function trierEcrituresParChaine(ecritures: EcritureComptable[]): EcritureComptable[] {
  return [...ecritures].sort((a, b) => {
    const ai = typeof a.chainIndex === 'number' ? a.chainIndex : Number.MAX_SAFE_INTEGER;
    const bi = typeof b.chainIndex === 'number' ? b.chainIndex : Number.MAX_SAFE_INTEGER;
    return ai - bi;
  });
}

export interface ResultatVerificationChaine {
  valid: boolean;
  totalChecked: number;
  contentHashesVerified: number;
  contentHashesUnverifiable: number;
  brokenAtIndex?: number;
  brokenItemId?: string;
  brokenItemLabel?: string;
  reason?: string;
  headHash: string;
}

export function verifierChaineEcritures(
  ecritures: EcritureComptable[]
): ResultatVerificationChaine {
  if (ecritures.length === 0) {
    return {
      valid: true,
      totalChecked: 0,
      contentHashesVerified: 0,
      contentHashesUnverifiable: 0,
      headHash: EMPREINTE_GENESE,
    };
  }
  const ordonnees = trierEcrituresParChaine(ecritures);
  const algorithme = ordonnees[0].hashAlgorithm ?? 'client-v1';
  let prevAttendue = algorithme === 'django-v1' ? 'GENESIS' : EMPREINTE_GENESE;
  let contentHashesVerified = 0;
  let contentHashesUnverifiable = 0;

  for (let i = 0; i < ordonnees.length; i++) {
    const e = ordonnees[i];
    const bal = verifierEquilibreEcriture(e.lines);
    if (!bal.balanced) {
      return {
        valid: false,
        totalChecked: i + 1,
        contentHashesVerified,
        contentHashesUnverifiable,
        brokenAtIndex: i,
        brokenItemId: e.id,
        brokenItemLabel: e.entryNumber,
        reason: `Écriture déséquilibrée détectée (écart ${bal.diffCents} cts).`,
        headHash: prevAttendue,
      };
    }
    if (e.chainIndex !== i) {
      return {
        valid: false,
        totalChecked: i + 1,
        contentHashesVerified,
        contentHashesUnverifiable,
        brokenAtIndex: i,
        brokenItemId: e.id,
        brokenItemLabel: e.entryNumber,
        reason: `Index de chaîne rompu ou manquant : attendu ${i}, trouvé ${String(e.chainIndex)}.`,
        headHash: prevAttendue,
      };
    }
    if ((e.hashAlgorithm ?? 'client-v1') !== algorithme) {
      return {
        valid: false,
        totalChecked: i + 1,
        contentHashesVerified,
        contentHashesUnverifiable,
        brokenAtIndex: i,
        brokenItemId: e.id,
        brokenItemLabel: e.entryNumber,
        reason: `Format d'empreinte incompatible sur ${e.entryNumber}.`,
        headHash: prevAttendue,
      };
    }
    if (e.previousHash !== prevAttendue) {
      return {
        valid: false,
        totalChecked: i + 1,
        contentHashesVerified,
        contentHashesUnverifiable,
        brokenAtIndex: i,
        brokenItemId: e.id,
        brokenItemLabel: e.entryNumber,
        reason: `Chaînage précédent rompu sur ${e.entryNumber}.`,
        headHash: prevAttendue,
      };
    }
    if (algorithme === 'django-v1') {
      const ecritureHash = e.hash ?? '';
      if (!/^[\da-f]{64}$/i.test(ecritureHash)) {
        return {
          valid: false,
          totalChecked: i + 1,
          contentHashesVerified,
          contentHashesUnverifiable,
          brokenAtIndex: i,
          brokenItemId: e.id,
          brokenItemLabel: e.entryNumber,
          reason: `Empreinte SHA-256 absente ou invalide sur ${e.entryNumber}.`,
          headHash: prevAttendue,
        };
      }
      if (e.lines.some((ligne) => typeof ligne.lineIndex !== 'number')) {
        contentHashesUnverifiable++;
        prevAttendue = ecritureHash;
        continue;
      }
      const recalculee = calculerEmpreinteEcritureDjangoV1(e);
      if (ecritureHash !== recalculee) {
        return {
          valid: false,
          totalChecked: i + 1,
          contentHashesVerified,
          contentHashesUnverifiable,
          brokenAtIndex: i,
          brokenItemId: e.id,
          brokenItemLabel: e.entryNumber,
          reason: `Empreinte SHA-256 invalide sur ${e.entryNumber} : contenu comptable altéré.`,
          headHash: prevAttendue,
        };
      }
      contentHashesVerified++;
      prevAttendue = ecritureHash;
      continue;
    }
    const recalculee = calculerEmpreinteEcriture(e, prevAttendue, i);
    if (e.hash !== recalculee) {
      return {
        valid: false,
        totalChecked: i + 1,
        contentHashesVerified,
        contentHashesUnverifiable,
        brokenAtIndex: i,
        brokenItemId: e.id,
        brokenItemLabel: e.entryNumber,
        reason: `Empreinte SHA-256 invalide sur ${e.entryNumber} : contenu comptable altéré.`,
        headHash: prevAttendue,
      };
    }
    contentHashesVerified++;
    prevAttendue = e.hash;
  }

  return {
    valid: true,
    totalChecked: ordonnees.length,
    contentHashesVerified,
    contentHashesUnverifiable,
    headHash: prevAttendue,
  };
}

export function calculerEmpreinteAudit(
  journal: JournalAudit,
  empreintePrecedente: string,
  indexChaine: number
): string {
  const chargeUtile = {
    id: journal.id,
    chainIndex: indexChaine,
    previousHash: empreintePrecedente,
    timestamp: journal.timestamp,
    userId: journal.userId,
    userName: journal.userName,
    userRole: journal.userRole,
    action: journal.action,
    entityType: journal.entityType,
    entityId: journal.entityId,
    entityLabel: journal.entityLabel,
    beforeSummary: journal.beforeSummary,
    afterSummary: journal.afterSummary,
  };
  return calculerSha256Hex(jsonCanonique(chargeUtile));
}

export function scellerChaineAudit(journauxChronologiques: JournalAudit[]): JournalAudit[] {
  let prev = EMPREINTE_GENESE;
  return journauxChronologiques.map((log, idx) => {
    const empreinte = calculerEmpreinteAudit(log, prev, idx);
    const scelle: JournalAudit = {
      ...log,
      chainIndex: idx,
      previousHash: prev,
      hash: empreinte,
    };
    prev = empreinte;
    return scelle;
  });
}

export function ajouterJournalAuditScelle(
  journauxExistants: JournalAudit[],
  nouveauJournal: JournalAudit,
  enTete = true
): JournalAudit[] {
  const ordonnes = [...journauxExistants].sort((a, b) => {
    const ai = typeof a.chainIndex === 'number' ? a.chainIndex : Number.MAX_SAFE_INTEGER;
    const bi = typeof b.chainIndex === 'number' ? b.chainIndex : Number.MAX_SAFE_INTEGER;
    return ai - bi;
  });
  const dernier = ordonnes[ordonnes.length - 1];
  const indexSuivant =
    dernier && typeof dernier.chainIndex === 'number' ? dernier.chainIndex + 1 : ordonnes.length;
  const empreintePrev = dernier?.hash || EMPREINTE_GENESE;
  const empreinte = calculerEmpreinteAudit(nouveauJournal, empreintePrev, indexSuivant);
  const scelle: JournalAudit = {
    ...nouveauJournal,
    chainIndex: indexSuivant,
    previousHash: empreintePrev,
    hash: empreinte,
  };
  return enTete ? [scelle, ...journauxExistants] : [...journauxExistants, scelle];
}

export function verifierChaineAudit(journaux: JournalAudit[]): ResultatVerificationChaine {
  if (journaux.length === 0) {
    return {
      valid: true,
      totalChecked: 0,
      contentHashesVerified: 0,
      contentHashesUnverifiable: 0,
      headHash: EMPREINTE_GENESE,
    };
  }
  const ordonnes = [...journaux].sort((a, b) => {
    const ai = typeof a.chainIndex === 'number' ? a.chainIndex : Number.MAX_SAFE_INTEGER;
    const bi = typeof b.chainIndex === 'number' ? b.chainIndex : Number.MAX_SAFE_INTEGER;
    return ai - bi;
  });
  let prevAttendue = EMPREINTE_GENESE;

  for (let i = 0; i < ordonnes.length; i++) {
    const l = ordonnes[i];
    if (l.chainIndex !== i) {
      return {
        valid: false,
        totalChecked: i + 1,
        contentHashesVerified: i,
        contentHashesUnverifiable: 0,
        brokenAtIndex: i,
        brokenItemId: l.id,
        brokenItemLabel: l.entityLabel,
        reason: `Index d'audit rompu : attendu ${i}, trouvé ${String(l.chainIndex)}.`,
        headHash: prevAttendue,
      };
    }
    if (l.previousHash !== prevAttendue) {
      return {
        valid: false,
        totalChecked: i + 1,
        contentHashesVerified: i,
        contentHashesUnverifiable: 0,
        brokenAtIndex: i,
        brokenItemId: l.id,
        brokenItemLabel: l.entityLabel,
        reason: `Chaînage d'audit précédent rompu sur ${l.entityLabel}.`,
        headHash: prevAttendue,
      };
    }
    const recalculee = calculerEmpreinteAudit(l, prevAttendue, i);
    if (l.hash !== recalculee) {
      return {
        valid: false,
        totalChecked: i + 1,
        contentHashesVerified: i,
        contentHashesUnverifiable: 0,
        brokenAtIndex: i,
        brokenItemId: l.id,
        brokenItemLabel: l.entityLabel,
        reason: `Empreinte SHA-256 invalide dans la piste d'audit (${l.entityLabel}).`,
        headHash: prevAttendue,
      };
    }
    prevAttendue = l.hash;
  }

  return {
    valid: true,
    totalChecked: ordonnes.length,
    contentHashesVerified: ordonnes.length,
    contentHashesUnverifiable: 0,
    headHash: prevAttendue,
  };
}

// ============================================================================
// RÉCONCILIATION CROISÉE COMPLÈTE D'UN JEU DE DONNÉES COMPTABLE
// ============================================================================

export interface ControleReconciliationCroisee {
  code:
    | 'gl_balanced'
    | 'trial_balance'
    | 'balance_sheet_pnl'
    | 'ar_subledger'
    | 'ap_subledger'
    | 'bank_subledger'
    | 'inventory_subledger';
  label: string;
  passed: boolean;
  leftCents: number;
  rightCents: number;
  diffCents: number;
  details: string;
}

export interface RapportReconciliationCroisee {
  allPassed: boolean;
  checks: ControleReconciliationCroisee[];
  journalChain: ResultatVerificationChaine;
  auditChain: ResultatVerificationChaine;
}

export function verifierReconciliationCroisee(
  dossier: DossierEntreprise
): RapportReconciliationCroisee {
  const { accounts, journalEntries, salesDocuments, purchaseDocuments, bankAccounts, products } =
    dossier;

  // 1. Grand livre : somme débits === somme crédits et aucune écriture déséquilibrée
  let glDebit = 0;
  let glCredit = 0;
  let nombreDesequilibrees = 0;
  for (const e of journalEntries) {
    if (!verifierEquilibreEcriture(e.lines).balanced) nombreDesequilibrees += 1;
    for (const l of e.lines) {
      glDebit += l.debitCents;
      glCredit += l.creditCents;
    }
  }

  // 2. Balance générale === Grand livre
  const balance = calculerBalanceGenerale(accounts, journalEntries);
  const balanceEgaleGl =
    nombreDesequilibrees === 0 &&
    balance.isBalanced &&
    balance.totalDebitCents === glDebit &&
    balance.totalCreditCents === glCredit;

  // 3. Bilan + Compte de résultat
  const bilan = calculerBilan(accounts, journalEntries, '9999-12-31');
  const resultat = calculerCompteResultat(accounts, journalEntries, '0000-01-01', '9999-12-31');
  const bilanEgaleResultat = bilan.isBalanced && bilan.currentNetIncomeCents === resultat.netIncomeCents;

  // 4. Balance âgée clients (créances ouvertes - avoirs ouverts) === Solde compte 1200
  const compteClients = accounts.find((a) => a.code === '1200');
  const soldeGlClients =
    balance.rows.find((r) => r.accountId === compteClients?.id)?.netBalanceCents ?? 0;

  let auxiliaireClientsCentimes = 0;
  for (const doc of salesDocuments) {
    if (doc.status === 'brouillon' || doc.status === 'annulée') continue;
    if (doc.type === 'facture' || doc.type === 'recu_vente') {
      const ouvertDevise = Math.max(0, doc.totalCents - (doc.withholdingCents || 0) - doc.paidCents);
      auxiliaireClientsCentimes += convertirCentimesVersBase(ouvertDevise, doc.exchangeRate || 1);
    } else if (doc.type === 'note_credit') {
      const avoirOuvertDevise = Math.max(
        0,
        doc.totalCents - (doc.withholdingCents || 0) - doc.paidCents
      );
      auxiliaireClientsCentimes -= convertirCentimesVersBase(avoirOuvertDevise, doc.exchangeRate || 1);
    }
  }

  // 5. Auxiliaire fournisseurs (factures ouvertes - avoirs ouverts - avances non affectées) === Solde compte 2100
  const compteFournisseurs = accounts.find((a) => a.code === '2100');
  const soldeGlFournisseurs =
    balance.rows.find((r) => r.accountId === compteFournisseurs?.id)?.netBalanceCents ?? 0;

  let auxiliaireFournisseursCentimes = 0;
  for (const doc of purchaseDocuments) {
    if (doc.type === 'bon_commande' || doc.type === 'depense') continue;
    if (doc.status === 'brouillon' || doc.status === 'à_approuver' || doc.status === 'annulée')
      continue;
    if (doc.type === 'facture_fournisseur') {
      const ouvertDevise = Math.max(0, doc.totalCents - (doc.withholdingCents || 0) - doc.paidCents);
      auxiliaireFournisseursCentimes += convertirCentimesVersBase(ouvertDevise, doc.exchangeRate || 1);
    } else if (doc.type === 'avoir_fournisseur') {
      const avoirOuvertDevise = Math.max(
        0,
        doc.totalCents - (doc.withholdingCents || 0) - doc.paidCents
      );
      auxiliaireFournisseursCentimes -= convertirCentimesVersBase(
        avoirOuvertDevise,
        doc.exchangeRate || 1
      );
    }
  }
  for (const pf of dossier.vendorPayments) {
    if (pf.allocations.length === 0) {
      auxiliaireFournisseursCentimes -= convertirCentimesVersBase(pf.amountCents, pf.exchangeRate || 1);
    }
  }

  // 6. Comptes bancaires === Comptes GL banque/caisse (11xx)
  const idsGlBancairesUniques = new Set(bankAccounts.map((b) => b.glAccountId));
  let sommeModuleBanque = 0;
  for (const glId of idsGlBancairesUniques) {
    const ba = bankAccounts.find((b) => b.glAccountId === glId)!;
    sommeModuleBanque += calculerSoldeBancaireGrandLivreCentimes(ba, journalEntries);
  }
  const sommeGlBanque = balance.rows
    .filter((r) => r.type === 'banque_caisse')
    .reduce((s, r) => s + r.netBalanceCents, 0);

  // 7. Stock valorisé === Solde compte 1300
  const compteStock = accounts.find((a) => a.code === '1300');
  const soldeGlStock =
    balance.rows.find((r) => r.accountId === compteStock?.id)?.netBalanceCents ?? 0;
  const produitsSuivis = products.filter(
    (p) => p.trackInventory && p.type !== 'service' && p.isActive !== false
  );
  const produitsStockNegatif = produitsSuivis.filter((p) => p.stockQty < 0);
  const stockValoriseCentimes = produitsSuivis.reduce(
    (s, p) =>
      s +
      Math.round(
        p.stockQty * Math.max(0, Math.round(Number(p.purchaseCostCents || 0)))
      ),
    0
  );

  const checks: ControleReconciliationCroisee[] = [
    {
      code: 'gl_balanced',
      label: 'Grand livre équilibré (Débit = Crédit sur chaque écriture)',
      passed: nombreDesequilibrees === 0 && glDebit === glCredit,
      leftCents: glDebit,
      rightCents: glCredit,
      diffCents: glDebit - glCredit,
      details: `${journalEntries.length} écritures vérifiées, ${nombreDesequilibrees} déséquilibrée(s).`,
    },
    {
      code: 'trial_balance',
      label: 'Grand livre = Balance générale',
      passed: balanceEgaleGl,
      leftCents: balance.totalDebitCents,
      rightCents: balance.totalCreditCents,
      diffCents: balance.totalDebitCents - balance.totalCreditCents,
      details: `${balance.rows.length} comptes mouvementés, soldes débiteurs = soldes créditeurs.`,
    },
    {
      code: 'balance_sheet_pnl',
      label: 'Bilan équilibré & Résultat = Compte de résultat',
      passed: bilanEgaleResultat,
      leftCents: bilan.totalAssetsCents,
      rightCents: bilan.totalLiabilitiesAndEquityCents,
      diffCents: bilan.discrepancyCents,
      details: `Actif = Passif + Capitaux ; Résultat net = ${resultat.netIncomeCents} cts.`,
    },
    {
      code: 'ar_subledger',
      label: 'Balance âgée / Créances clients = Compte 1200 Clients',
      passed: auxiliaireClientsCentimes === soldeGlClients,
      leftCents: auxiliaireClientsCentimes,
      rightCents: soldeGlClients,
      diffCents: auxiliaireClientsCentimes - soldeGlClients,
      details: 'Créances ouvertes nettes de retenues et avoirs non imputés.',
    },
    {
      code: 'ap_subledger',
      label: 'Dettes fournisseurs ouvertes = Compte 2100 Fournisseurs',
      passed: auxiliaireFournisseursCentimes === soldeGlFournisseurs,
      leftCents: auxiliaireFournisseursCentimes,
      rightCents: soldeGlFournisseurs,
      diffCents: auxiliaireFournisseursCentimes - soldeGlFournisseurs,
      details: "Factures approuvées ouvertes nettes d'avoirs et d'avances.",
    },
    {
      code: 'bank_subledger',
      label: 'Soldes des comptes bancaires = Comptes GL Trésorerie',
      passed: sommeModuleBanque === sommeGlBanque,
      leftCents: sommeModuleBanque,
      rightCents: sommeGlBanque,
      diffCents: sommeModuleBanque - sommeGlBanque,
      details: `${bankAccounts.length} comptes bancaires & caisses rapprochés au grand livre.`,
    },
    {
      code: 'inventory_subledger',
      label: 'Stock valorisé (Qté × Coût) = Compte 1300 Stocks',
      passed: stockValoriseCentimes === soldeGlStock && produitsStockNegatif.length === 0,
      leftCents: stockValoriseCentimes,
      rightCents: soldeGlStock,
      diffCents: stockValoriseCentimes - soldeGlStock,
      details: `${produitsSuivis.length} articles suivis; ${produitsStockNegatif.length} avec stock négatif.`,
    },
  ];

  const journalChain = verifierChaineEcritures(journalEntries);
  const auditChain = verifierChaineAudit(dossier.auditLogs);

  return {
    allPassed:
      checks.every((c) => c.passed) &&
      journalChain.valid &&
      journalChain.contentHashesUnverifiable === 0 &&
      auditChain.valid,
    checks,
    journalChain,
    auditChain,
  };
}
