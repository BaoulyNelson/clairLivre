// ============================================================================
// EXTENSIONS AVANCÉES DU MOTEUR COMPTABLE — CLAIRLIVRE (PARITÉ QUICKBOOKS PLUS/ADV)
// Toutes les écritures restent strictement équilibrées (Débit = Crédit)
// et compatibles avec verifierReconciliationCroisee.
// ============================================================================

import type {
  BonCommandeAchat,
  CalendrierEtalement,
  CompteBancaire,
  CompteComptable,
  DocumentAchat,
  DocumentVente,
  DossierEntreprise,
  EcheanceEtalement,
  EcritureComptable,
  Employe,
  Fournisseur,
  LigneEcriture,
  ModeleRecurrent,
  NoteFraisEmploye,
  PaiementFournisseur,
  PeriodeFiscale,
  Produit,
  Projet,
  RapprochementBancaire,
  ReceptionMarchandise,
  RegleAutomatisation,
  SaisieTemps,
  TauxTaxe,
  TransactionBancaire,
} from '../types/comptabilite';
import { convertirCentimesVersBase, joursEntre, pourcentageDeCentimes } from '../utilitaires/monnaie';
import {
  calculerSoldeBancaireGrandLivreCentimes,
  construireEcritureValidee,
  identifiantSuivantMoteur,
  obtenirDeviseBaseDepuisComptes,
  trouverCompte,
} from './moteurComptable';

/**
 * 1. RÉCEPTION DE BON DE COMMANDE (GRNI / CONTRÔLE À 3 VOIES)
 * Débit 1300 Stocks -> Crédit 2180 Factures non parvenues.
 * Préserve strictement : Stock valorisé === Compte 1300 et Fournisseurs 2100 === Factures approuvées.
 */
export function comptabiliserReceptionCommande(parametres: {
  receipt: ReceptionMarchandise;
  po: BonCommandeAchat;
  vendorName: string;
  products: Produit[];
  accounts: CompteComptable[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const { receipt, po, products, accounts } = parametres;
  const taux = po.exchangeRate || 1;
  const compteStock = trouverCompte(accounts, '1300', '1300');
  const compteFnp = trouverCompte(accounts, '2180', '2100');

  const lignes: LigneEcriture[] = [];
  let totalCreditBase = 0;

  for (const item of receipt.items) {
    if (item.qtyReceived <= 0) continue;
    const coutBase = convertirCentimesVersBase(
      Math.round(item.qtyReceived * item.unitCostCents),
      taux
    );
    if (coutBase <= 0) continue;

    const prod = item.productId ? products.find((p) => p.id === item.productId) : undefined;
    const compteCible =
      prod && prod.trackInventory
        ? trouverCompte(accounts, prod.inventoryAccountId, '1300')
        : compteStock;

    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteCible.id,
      accountCode: compteCible.code,
      accountName: compteCible.name,
      description: `Réception ${receipt.number} (${item.qtyReceived}) — ${item.description}`,
      debitCents: coutBase,
      creditCents: 0,
      currency: po.currency,
      exchangeRate: taux,
      contactId: po.vendorId,
      contactName: parametres.vendorName,
      locationId: po.locationId,
    });
    totalCreditBase += coutBase;
  }

  lignes.push({
    id: identifiantSuivantMoteur('jl'),
    accountId: compteFnp.id,
    accountCode: compteFnp.code,
    accountName: compteFnp.name,
    description: `Factures non parvenues — BC ${po.number} (${parametres.vendorName})`,
    debitCents: 0,
    creditCents: totalCreditBase,
    currency: po.currency,
    exchangeRate: taux,
    contactId: po.vendorId,
    contactName: parametres.vendorName,
    locationId: po.locationId,
  });

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: receipt.date,
    journal: 'AC',
    reference: receipt.number,
    memo: `Réception marchandise ${receipt.number} sur BC ${po.number} (${parametres.vendorName})`,
    lines: lignes,
    sourceType: 'reception_commande',
    sourceId: receipt.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/**
 * 2. FACTURATION D'UN BON DE COMMANDE RÉCEPTIONNÉ
 * Solde 2180 (Factures non parvenues) pour les articles déjà réceptionnés,
 * constate la TCA déductible (1410) et crédite 2100 Fournisseurs.
 */
export function comptabiliserFactureDepuisBonCommande(parametres: {
  bill: DocumentAchat;
  po: BonCommandeAchat;
  vendorName: string;
  accounts: CompteComptable[];
  taxRates: TauxTaxe[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const { bill, po, accounts, taxRates } = parametres;
  const taux = bill.exchangeRate || 1;
  const compteFnp = trouverCompte(accounts, '2180', '2100');
  const compteFournisseurs = trouverCompte(accounts, '2100', '2100');

  const lignes: LigneEcriture[] = [];
  let sommeDebitsBase = 0;

  for (const ligne of bill.lines) {
    const sousTotalBase = convertirCentimesVersBase(ligne.subtotalCents, taux);
    const ligneBc =
      po.lines.find((pl) => pl.productId && pl.productId === ligne.productId) ||
      po.lines.find((pl) => pl.description === ligne.description);
    const dejaRecue = Boolean(ligneBc && ligneBc.qtyReceived > 0);
    const compteCible = dejaRecue ? compteFnp : trouverCompte(accounts, ligne.accountId, '6140');

    sommeDebitsBase += sousTotalBase;
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteCible.id,
      accountCode: compteCible.code,
      accountName: compteCible.name,
      description: `${dejaRecue ? 'Apurement réception BC' : 'Charge BC'} — ${ligne.description}`,
      debitCents: sousTotalBase,
      creditCents: 0,
      currency: bill.currency,
      exchangeRate: taux,
      contactId: bill.vendorId,
      contactName: parametres.vendorName,
      locationId: bill.locationId,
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
        description: `${tr?.name || 'Taxe déductible'} — ${bill.number}`,
        debitCents: taxeBase,
        creditCents: 0,
        currency: bill.currency,
        exchangeRate: taux,
        taxRateId: ligne.taxRateId,
      });
    }
  }

  const totalBase = convertirCentimesVersBase(bill.totalCents, taux);
  const netAPayerBase = convertirCentimesVersBase(
    bill.totalCents - (bill.withholdingCents || 0),
    taux
  );
  const retenueBase = totalBase - netAPayerBase;

  const ecartArrondi = totalBase - sommeDebitsBase;
  if (ecartArrondi !== 0) {
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteFnp.id,
      accountCode: compteFnp.code,
      accountName: compteFnp.name,
      description: `Ajustement d'arrondi — ${bill.number}`,
      debitCents: ecartArrondi > 0 ? ecartArrondi : 0,
      creditCents: ecartArrondi < 0 ? Math.abs(ecartArrondi) : 0,
      currency: bill.currency || obtenirDeviseBaseDepuisComptes(accounts),
    });
  }

  if (retenueBase > 0) {
    const compteRetenue = trouverCompte(accounts, '2420', '2410');
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteRetenue.id,
      accountCode: compteRetenue.code,
      accountName: compteRetenue.name,
      description: `Retenue à la source — ${bill.number}`,
      debitCents: 0,
      creditCents: retenueBase,
      currency: bill.currency,
      exchangeRate: taux,
    });
  }

  lignes.push({
    id: identifiantSuivantMoteur('jl'),
    accountId: compteFournisseurs.id,
    accountCode: compteFournisseurs.code,
    accountName: compteFournisseurs.name,
    description: `Facture fournisseur ${bill.number} (BC ${po.number}) — ${parametres.vendorName}`,
    debitCents: 0,
    creditCents: netAPayerBase,
    currency: bill.currency,
    exchangeRate: taux,
    contactId: bill.vendorId,
    contactName: parametres.vendorName,
    locationId: bill.locationId,
  });

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: bill.date,
    journal: 'AC',
    reference: bill.number,
    memo: `Facture fournisseur ${bill.number} issue du BC ${po.number} (${parametres.vendorName})`,
    lines: lignes,
    sourceType: 'facture_fournisseur',
    sourceId: bill.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/**
 * 3. AJUSTEMENT D'INVENTAIRE MULTI-LIGNES
 * Maintient Stock valorisé === Compte 1300 au centime près.
 */
export function comptabiliserAjustementStockMultiLignes(parametres: {
  date: string;
  reference: string;
  reason: string;
  items: { product: Produit; qtyDelta: number }[];
  accounts: CompteComptable[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const { accounts, items } = parametres;
  const comptePerte = trouverCompte(accounts, '6185', '6140');
  const compteGain = trouverCompte(accounts, '7180', '4100');

  const baseCurrency = obtenirDeviseBaseDepuisComptes(accounts);
  const lignes: LigneEcriture[] = [];
  for (const { product, qtyDelta } of items) {
    if (!product.trackInventory || qtyDelta === 0) continue;
    const valCentimes = Math.round(Math.abs(qtyDelta) * product.purchaseCostCents);
    if (valCentimes <= 0) continue;
    const compteStock = trouverCompte(accounts, product.inventoryAccountId, '1300');

    if (qtyDelta > 0) {
      lignes.push({
        id: identifiantSuivantMoteur('jl'),
        accountId: compteStock.id,
        accountCode: compteStock.code,
        accountName: compteStock.name,
        description: `Entrée stock (+${qtyDelta}) — ${product.name}`,
        debitCents: valCentimes,
        creditCents: 0,
        currency: baseCurrency,
      });
      lignes.push({
        id: identifiantSuivantMoteur('jl'),
        accountId: compteGain.id,
        accountCode: compteGain.code,
        accountName: compteGain.name,
        description: `Régularisation stock (+) — ${parametres.reason}`,
        debitCents: 0,
        creditCents: valCentimes,
        currency: baseCurrency,
      });
    } else {
      lignes.push({
        id: identifiantSuivantMoteur('jl'),
        accountId: comptePerte.id,
        accountCode: comptePerte.code,
        accountName: comptePerte.name,
        description: `Écart / perte d'inventaire (${qtyDelta}) — ${parametres.reason}`,
        debitCents: valCentimes,
        creditCents: 0,
        currency: baseCurrency,
      });
      lignes.push({
        id: identifiantSuivantMoteur('jl'),
        accountId: compteStock.id,
        accountCode: compteStock.code,
        accountName: compteStock.name,
        description: `Sortie stock (${qtyDelta}) — ${product.name}`,
        debitCents: 0,
        creditCents: valCentimes,
        currency: baseCurrency,
      });
    }
  }

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: parametres.date,
    journal: 'IM',
    reference: parametres.reference,
    memo: `Ajustement d'inventaire (${parametres.reason})`,
    lines: lignes,
    sourceType: 'ajustement_stock',
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/**
 * 4. ASSEMBLAGE DE KIT / LOT COMPOSÉ
 * Consomme N × composants et incrémente le stock du kit à son coût réel exact.
 */
export function comptabiliserAssemblageKit(parametres: {
  kit: Produit;
  assembleQty: number;
  products: Produit[];
  date: string;
  reference: string;
  accounts: CompteComptable[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): { entry: EcritureComptable; updatedProducts: Produit[]; unitKitCostCents: number } {
  const { kit, assembleQty, products, accounts } = parametres;
  if (!kit.kitItems || kit.kitItems.length === 0) {
    throw new Error('Ce produit ne contient aucun composant de nomenclature (kitItems).');
  }
  if (assembleQty <= 0) {
    throw new Error('La quantité à assembler doit être strictement positive.');
  }

  const baseCurrency = obtenirDeviseBaseDepuisComptes(accounts);
  let totalCoutComposantsCentimes = 0;
  const lignes: LigneEcriture[] = [];
  const produitsSuivants = products.map((p) => ({ ...p }));

  for (const ki of kit.kitItems) {
    const composant = produitsSuivants.find((p) => p.id === ki.productId);
    if (!composant) throw new Error(`Composant introuvable (${ki.productId}).`);
    const requis = ki.qty * assembleQty;
    if (composant.trackInventory && composant.stockQty < requis) {
      throw new Error(
        `Stock insuffisant pour « ${composant.name} » : disponible ${composant.stockQty}, requis ${requis}.`
      );
    }
    const valComp = Math.round(requis * composant.purchaseCostCents);
    totalCoutComposantsCentimes += valComp;
    if (composant.trackInventory) {
      composant.stockQty -= requis;
    }

    const compteStockComp = trouverCompte(accounts, composant.inventoryAccountId, '1300');
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteStockComp.id,
      accountCode: compteStockComp.code,
      accountName: compteStockComp.name,
      description: `Consommation composant (${requis}) — ${composant.name}`,
      debitCents: 0,
      creditCents: valComp,
      currency: baseCurrency,
    });
  }

  const unitKitCostCents = Math.round(totalCoutComposantsCentimes / assembleQty);
  const valeurAssembleeExacte = unitKitCostCents * assembleQty;

  const kitCible = produitsSuivants.find((p) => p.id === kit.id)!;
  const ancienneVal = kitCible.trackInventory ? kitCible.stockQty * kitCible.purchaseCostCents : 0;
  const nouvelleQte = kitCible.stockQty + assembleQty;
  const nouveauCoutUnitaire =
    nouvelleQte > 0 ? Math.round((ancienneVal + valeurAssembleeExacte) / nouvelleQte) : unitKitCostCents;
  const deltaValorisationExact = nouvelleQte * nouveauCoutUnitaire - ancienneVal;
  const ecartResiduel = totalCoutComposantsCentimes - deltaValorisationExact;

  kitCible.trackInventory = true;
  kitCible.stockQty = nouvelleQte;
  kitCible.purchaseCostCents = nouveauCoutUnitaire;

  const compteStockKit = trouverCompte(accounts, kitCible.inventoryAccountId, '1300');
  lignes.push({
    id: identifiantSuivantMoteur('jl'),
    accountId: compteStockKit.id,
    accountCode: compteStockKit.code,
    accountName: compteStockKit.name,
    description: `Entrée kit assemblé (+${assembleQty}) — ${kitCible.name}`,
    debitCents: deltaValorisationExact,
    creditCents: 0,
    currency: baseCurrency,
  });

  if (ecartResiduel !== 0) {
    const compteEcart =
      ecartResiduel > 0
        ? trouverCompte(accounts, '6185', '6140')
        : trouverCompte(accounts, '7180', '4100');
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteEcart.id,
      accountCode: compteEcart.code,
      accountName: compteEcart.name,
      description: `Arrondi d'assemblage kit — ${kitCible.name}`,
      debitCents: ecartResiduel > 0 ? ecartResiduel : 0,
      creditCents: ecartResiduel < 0 ? Math.abs(ecartResiduel) : 0,
      currency: baseCurrency,
    });
  }

  const entry = construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: parametres.date,
    journal: 'IM',
    reference: parametres.reference,
    memo: `Assemblage de ${assembleQty} × ${kit.name}`,
    lines: lignes,
    sourceType: 'assemblage_kit',
    sourceId: kit.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });

  return { entry, updatedProducts: produitsSuivants, unitKitCostCents: nouveauCoutUnitaire };
}

/**
 * 5. VENTILATION BANCAIRE MULTI-LIGNES
 * Permet d'éclater un mouvement bancaire sur 2 à N comptes & taxes en une écriture équilibrée.
 */
export function comptabiliserVentilationBancaire(parametres: {
  tx: TransactionBancaire;
  bankAccount: CompteBancaire;
  splits: {
    accountId: string;
    description: string;
    amountCents: number;
    taxRateId?: string;
    costCenterId?: string;
  }[];
  accounts: CompteComptable[];
  taxRates: TauxTaxe[];
  exchangeRate: number;
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const { tx, bankAccount, splits, accounts, taxRates } = parametres;
  const totalVentile = splits.reduce((s, x) => s + Math.round(x.amountCents), 0);
  if (splits.length < 2) {
    throw new Error('Une ventilation requiert au moins 2 lignes.');
  }
  if (totalVentile !== Math.abs(tx.amountCents)) {
    throw new Error(
      `La somme des lignes ventilées (${totalVentile} cts) doit égaler le montant bancaire (${Math.abs(tx.amountCents)} cts).`
    );
  }

  const baseCurrency = obtenirDeviseBaseDepuisComptes(accounts);
  const taux = tx.currency === baseCurrency ? 1 : parametres.exchangeRate || 1;
  const compteBanqueGl = trouverCompte(accounts, bankAccount.glAccountId, '1110');
  const estEntree = tx.amountCents > 0;
  const totalBase = convertirCentimesVersBase(Math.abs(tx.amountCents), taux);

  const lignes: LigneEcriture[] = [
    {
      id: identifiantSuivantMoteur('jl'),
      accountId: compteBanqueGl.id,
      accountCode: compteBanqueGl.code,
      accountName: compteBanqueGl.name,
      description: `Ventilation bancaire — ${tx.description}`,
      debitCents: estEntree ? totalBase : 0,
      creditCents: estEntree ? 0 : totalBase,
      currency: tx.currency,
      exchangeRate: taux,
    },
  ];

  let cumulContrepartieBase = 0;

  splits.forEach((sp, index) => {
    const tr = taxRates.find((t) => t.id === sp.taxRateId);
    const brutBase =
      index === splits.length - 1
        ? totalBase - cumulContrepartieBase
        : convertirCentimesVersBase(sp.amountCents, taux);
    cumulContrepartieBase += brutBase;

    const netBase =
      tr && tr.ratePercent > 0 && !tr.isWithholding
        ? Math.round(brutBase / (1 + tr.ratePercent / 100))
        : brutBase;
    const taxeBase = brutBase - netBase;
    const compteCategorie = trouverCompte(accounts, sp.accountId, estEntree ? '4100' : '6140');

    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteCategorie.id,
      accountCode: compteCategorie.code,
      accountName: compteCategorie.name,
      description: sp.description || tx.description,
      debitCents: estEntree ? 0 : netBase,
      creditCents: estEntree ? netBase : 0,
      currency: tx.currency,
      exchangeRate: taux,
      costCenterId: sp.costCenterId,
    });

    if (taxeBase > 0 && tr) {
      const compteTaxe = trouverCompte(
        accounts,
        estEntree ? tr.collectedAccountId : tr.deductibleAccountId,
        estEntree ? '2410' : '1410'
      );
      lignes.push({
        id: identifiantSuivantMoteur('jl'),
        accountId: compteTaxe.id,
        accountCode: compteTaxe.code,
        accountName: compteTaxe.name,
        description: `${tr.name} — ${sp.description || tx.description}`,
        debitCents: estEntree ? 0 : taxeBase,
        creditCents: estEntree ? taxeBase : 0,
        currency: tx.currency,
        exchangeRate: taux,
        taxRateId: tr.id,
      });
    }
  });

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: tx.date,
    journal: 'BQ',
    reference: tx.reference || tx.id,
    memo: `Ventilation (${splits.length} lignes) : ${tx.description}`,
    lines: lignes,
    sourceType: 'ventilation_bancaire',
    sourceId: tx.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/**
 * 6. ÉTAT DE RAPPROCHEMENT BANCAIRE DÉTAILLÉ
 */
export function calculerEtatRapprochementDetaille(parametres: {
  reconciliation: RapprochementBancaire;
  bankAccount: CompteBancaire;
  transactions: TransactionBancaire[];
  entries: EcritureComptable[];
}) {
  const { reconciliation, bankAccount, transactions, entries } = parametres;
  const ensemblePointees = new Set(reconciliation.clearedTransactionIds);
  const txsCompte = transactions.filter(
    (t) =>
      t.bankAccountId === bankAccount.id &&
      t.status !== 'exclue' &&
      t.date <= reconciliation.statementDate
  );

  let clearedDepositsCents = 0;
  let clearedWithdrawalsCents = 0;
  const depositsInTransit: TransactionBancaire[] = [];
  const outstandingWithdrawals: TransactionBancaire[] = [];

  for (const t of txsCompte) {
    if (ensemblePointees.has(t.id)) {
      if (t.amountCents >= 0) clearedDepositsCents += t.amountCents;
      else clearedWithdrawalsCents += Math.abs(t.amountCents);
    } else if (t.status === 'catégorisée' || t.status === 'rapprochée') {
      if (t.amountCents >= 0) depositsInTransit.push(t);
      else outstandingWithdrawals.push(t);
    }
  }

  const depositsInTransitCents = depositsInTransit.reduce((s, t) => s + t.amountCents, 0);
  const outstandingWithdrawalsCents = outstandingWithdrawals.reduce(
    (s, t) => s + Math.abs(t.amountCents),
    0
  );
  const adjustedBankBalanceCents =
    reconciliation.statementEndingBalanceCents + depositsInTransitCents - outstandingWithdrawalsCents;
  const glBalanceCents = calculerSoldeBancaireGrandLivreCentimes(bankAccount, entries);

  return {
    clearedDepositsCents,
    clearedWithdrawalsCents,
    depositsInTransit,
    depositsInTransitCents,
    outstandingWithdrawals,
    outstandingWithdrawalsCents,
    adjustedBankBalanceCents,
    glBalanceCents,
    bookVarianceCents: adjustedBankBalanceCents - glBalanceCents,
  };
}

/**
 * 7. IMPUTATION D'UN ACOMPTE CLIENT (2190 -> 1200) SUR UNE FACTURE
 */
export function comptabiliserImputationAcompte(parametres: {
  customerName: string;
  customerId: string;
  invoice: DocumentVente;
  amountForeignCents: number;
  date: string;
  accounts: CompteComptable[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const { invoice, amountForeignCents, accounts } = parametres;
  const taux = invoice.exchangeRate || 1;
  const netDevise = invoice.totalCents - (invoice.withholdingCents || 0);
  const ouvertAvantDevise = Math.max(0, netDevise - invoice.paidCents);
  const imputeDevise = Math.min(ouvertAvantDevise, amountForeignCents);
  if (imputeDevise <= 0) {
    throw new Error("Aucun solde ouvert sur cette facture pour imputer l'acompte.");
  }
  const ouvertApresDevise = ouvertAvantDevise - imputeDevise;
  const baseCentimes =
    convertirCentimesVersBase(ouvertAvantDevise, taux) -
    convertirCentimesVersBase(ouvertApresDevise, taux);

  const compteAcompte = trouverCompte(accounts, '2190', '2100');
  const compteClients = trouverCompte(accounts, '1200', '1200');

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: parametres.date,
    journal: 'OD',
    reference: `IMP-${invoice.number}`,
    memo: `Imputation acompte client sur ${invoice.number} (${parametres.customerName})`,
    lines: [
      {
        id: identifiantSuivantMoteur('jl'),
        accountId: compteAcompte.id,
        accountCode: compteAcompte.code,
        accountName: compteAcompte.name,
        description: `Imputation avance reçue — ${parametres.customerName}`,
        debitCents: baseCentimes,
        creditCents: 0,
        currency: invoice.currency,
        exchangeRate: taux,
        contactId: parametres.customerId,
      },
      {
        id: identifiantSuivantMoteur('jl'),
        accountId: compteClients.id,
        accountCode: compteClients.code,
        accountName: compteClients.name,
        description: `Solde partiel ${invoice.number} par acompte`,
        debitCents: 0,
        creditCents: baseCentimes,
        currency: invoice.currency,
        exchangeRate: taux,
        contactId: parametres.customerId,
        contactName: parametres.customerName,
      },
    ],
    sourceType: 'encaissement',
    sourceId: invoice.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/**
 * 8. NOTES DE FRAIS EMPLOYÉS (CONSTATATION + REMBOURSEMENT)
 */
export function comptabiliserProvisionNoteFrais(parametres: {
  claim: NoteFraisEmploye;
  accounts: CompteComptable[];
  taxRates: TauxTaxe[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const { claim, accounts, taxRates } = parametres;
  const compteCharge = trouverCompte(accounts, claim.categoryAccountId, '6150');
  const compteDuEmploye = trouverCompte(accounts, '4280', '2310');
  const tr = taxRates.find((t) => t.id === claim.taxRateId);
  const compteTca = trouverCompte(accounts, tr?.deductibleAccountId || '1410', '1410');

  const baseCurrency = obtenirDeviseBaseDepuisComptes(accounts);
  const lignes: LigneEcriture[] = [
    {
      id: identifiantSuivantMoteur('jl'),
      accountId: compteCharge.id,
      accountCode: compteCharge.code,
      accountName: compteCharge.name,
      description: `Note de frais ${claim.number} — ${claim.description}`,
      debitCents: claim.subtotalCents,
      creditCents: 0,
      currency: baseCurrency,
      projectId: claim.projectId,
    },
  ];
  if (claim.taxCents > 0) {
    lignes.push({
      id: identifiantSuivantMoteur('jl'),
      accountId: compteTca.id,
      accountCode: compteTca.code,
      accountName: compteTca.name,
      description: `${tr?.name || 'Taxe déductible'} — ${claim.number}`,
      debitCents: claim.taxCents,
      creditCents: 0,
      currency: baseCurrency,
      taxRateId: claim.taxRateId,
    });
  }
  lignes.push({
    id: identifiantSuivantMoteur('jl'),
    accountId: compteDuEmploye.id,
    accountCode: compteDuEmploye.code,
    accountName: compteDuEmploye.name,
    description: `Note de frais due à ${claim.employeeName}`,
    debitCents: 0,
    creditCents: claim.totalCents,
    currency: baseCurrency,
  });

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: claim.date,
    journal: 'OD',
    reference: claim.number,
    memo: `Approbation note de frais ${claim.number} (${claim.employeeName})`,
    lines: lignes,
    sourceType: 'note_frais_employe',
    sourceId: claim.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

export function comptabiliserRemboursementNoteFrais(parametres: {
  claim: NoteFraisEmploye;
  bankAccount: CompteBancaire;
  date: string;
  accounts: CompteComptable[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const { claim, bankAccount, accounts } = parametres;
  const compteDuEmploye = trouverCompte(accounts, '4280', '2310');
  const compteBanqueGl = trouverCompte(accounts, bankAccount.glAccountId, '1110');

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: parametres.date,
    journal: 'BQ',
    reference: `RMB-${claim.number}`,
    memo: `Remboursement note de frais ${claim.number} (${claim.employeeName})`,
    lines: [
      {
        id: identifiantSuivantMoteur('jl'),
        accountId: compteDuEmploye.id,
        accountCode: compteDuEmploye.code,
        accountName: compteDuEmploye.name,
        description: `Solde note de frais ${claim.number}`,
        debitCents: claim.totalCents,
        creditCents: 0,
        currency: bankAccount.currency || obtenirDeviseBaseDepuisComptes(accounts),
      },
      {
        id: identifiantSuivantMoteur('jl'),
        accountId: compteBanqueGl.id,
        accountCode: compteBanqueGl.code,
        accountName: compteBanqueGl.name,
        description: `Remboursement à ${claim.employeeName}`,
        debitCents: 0,
        creditCents: claim.totalCents,
        currency: bankAccount.currency,
      },
    ],
    sourceType: 'remboursement_employe',
    sourceId: claim.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/**
 * 9. ÉTALEMENT / RECONNAISSANCE DIFFÉRÉE (PRODUITS & CHARGES CONSTATÉS D'AVANCE)
 */
export function ajouterMoisIso(dateIso: string, mois: number): string {
  const [y, m, d] = dateIso.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + mois, Math.min(d || 1, 28)));
  return dt.toISOString().slice(0, 10);
}

export function construireCalendrierEtalement(parametres: {
  code: string;
  kind: CalendrierEtalement['kind'];
  label: string;
  sourceDocNumber?: string;
  totalAmountCents: number;
  startDate: string;
  monthsCount: number;
  balanceAccountId: string;
  recognitionAccountId: string;
}): CalendrierEtalement {
  const n = Math.max(1, Math.round(parametres.monthsCount));
  const trancheBase = Math.floor(parametres.totalAmountCents / n);
  let restant = parametres.totalAmountCents;
  const installments: EcheanceEtalement[] = [];

  for (let i = 0; i < n; i++) {
    const amountCents = i === n - 1 ? restant : trancheBase;
    restant -= amountCents;
    installments.push({
      index: i + 1,
      dueDate: ajouterMoisIso(parametres.startDate, i),
      amountCents,
      posted: false,
    });
  }

  return {
    id: identifiantSuivantMoteur('def'),
    code: parametres.code,
    kind: parametres.kind,
    label: parametres.label,
    sourceDocNumber: parametres.sourceDocNumber,
    totalAmountCents: parametres.totalAmountCents,
    startDate: parametres.startDate,
    monthsCount: n,
    balanceAccountId: parametres.balanceAccountId,
    recognitionAccountId: parametres.recognitionAccountId,
    installments,
    status: 'en_cours',
  };
}

export function comptabiliserEcheanceEtalement(parametres: {
  schedule: CalendrierEtalement;
  installmentIndex: number;
  accounts: CompteComptable[];
  periods: PeriodeFiscale[];
  entryNumber: string;
  createdBy: string;
}): EcritureComptable {
  const { schedule, installmentIndex, accounts } = parametres;
  const echeance = schedule.installments.find((x) => x.index === installmentIndex);
  if (!echeance) throw new Error("Échéance d'étalement introuvable.");
  if (echeance.posted) throw new Error("Cette tranche d'étalement est déjà comptabilisée.");

  const compteBilan = trouverCompte(
    accounts,
    schedule.balanceAccountId,
    schedule.kind === 'produit_constate_avance' ? '4870' : '4860'
  );
  const compteReconnaissance = trouverCompte(
    accounts,
    schedule.recognitionAccountId,
    schedule.kind === 'produit_constate_avance' ? '4120' : '6170'
  );

  const baseCurrency = obtenirDeviseBaseDepuisComptes(accounts);
  const estPca = schedule.kind === 'produit_constate_avance';
  const lignes: LigneEcriture[] = estPca
    ? [
        {
          id: identifiantSuivantMoteur('jl'),
          accountId: compteBilan.id,
          accountCode: compteBilan.code,
          accountName: compteBilan.name,
          description: `Quote-part PCA ${echeance.index}/${schedule.monthsCount} — ${schedule.label}`,
          debitCents: echeance.amountCents,
          creditCents: 0,
          currency: baseCurrency,
        },
        {
          id: identifiantSuivantMoteur('jl'),
          accountId: compteReconnaissance.id,
          accountCode: compteReconnaissance.code,
          accountName: compteReconnaissance.name,
          description: `Produit reconnu ${echeance.index}/${schedule.monthsCount} — ${schedule.label}`,
          debitCents: 0,
          creditCents: echeance.amountCents,
          currency: baseCurrency,
        },
      ]
    : [
        {
          id: identifiantSuivantMoteur('jl'),
          accountId: compteReconnaissance.id,
          accountCode: compteReconnaissance.code,
          accountName: compteReconnaissance.name,
          description: `Charge étalée ${echeance.index}/${schedule.monthsCount} — ${schedule.label}`,
          debitCents: echeance.amountCents,
          creditCents: 0,
          currency: baseCurrency,
        },
        {
          id: identifiantSuivantMoteur('jl'),
          accountId: compteBilan.id,
          accountCode: compteBilan.code,
          accountName: compteBilan.name,
          description: `Apurement CCA ${echeance.index}/${schedule.monthsCount} — ${schedule.label}`,
          debitCents: 0,
          creditCents: echeance.amountCents,
          currency: baseCurrency,
        },
      ];

  return construireEcritureValidee({
    entryNumber: parametres.entryNumber,
    date: echeance.dueDate,
    journal: 'OD',
    reference: `${schedule.code}-${String(echeance.index).padStart(2, '0')}`,
    memo: `Étalement ${estPca ? 'PCA' : 'CCA'} (${echeance.index}/${schedule.monthsCount}) — ${schedule.label}`,
    lines: lignes,
    sourceType: 'etalement_differe',
    sourceId: schedule.id,
    createdBy: parametres.createdBy,
    periods: parametres.periods,
  });
}

/**
 * 10. PRÉVISIONNEL DE TRÉSORERIE À 30 / 60 / 90 JOURS
 */
export interface HorizonPrevisionTresorerie {
  label: string;
  days: 30 | 60 | 90;
  expectedInflowsCents: number;
  expectedOutflowsCents: number;
  netChangeCents: number;
  projectedClosingCashCents: number;
}

export function annualiserMontantFiscalYtd(
  montantYtdCentimes: number,
  dateDebutExercice: string,
  dateFinExercice: string,
  dateReference: string
): number {
  if (!Number.isFinite(montantYtdCentimes)) {
    throw new RangeError('Le montant YTD doit être un nombre fini.');
  }
  const dates = [dateDebutExercice, dateFinExercice, dateReference].map((date) =>
    Date.parse(`${date}T00:00:00.000Z`)
  );
  if (
    dates.some(
      (date, index) =>
        !Number.isFinite(date) ||
        new Date(date).toISOString().slice(0, 10) !==
          [dateDebutExercice, dateFinExercice, dateReference][index]
    )
  ) {
    throw new RangeError('Les dates fiscales doivent être au format AAAA-MM-JJ.');
  }

  const [debut, fin, reference] = dates;
  const jourMs = 24 * 60 * 60 * 1000;
  const joursExercice = Math.floor((fin - debut) / jourMs) + 1;
  if (joursExercice <= 0) {
    throw new RangeError('La fin de l’exercice doit suivre son début.');
  }
  const joursEcoules = Math.max(
    0,
    Math.min(joursExercice, Math.floor((reference - debut) / jourMs) + 1)
  );
  return joursEcoules === 0
    ? 0
    : Math.round((montantYtdCentimes * joursExercice) / joursEcoules);
}

export function calculerPrevisionTresorerie90Jours(
  entreprise: DossierEntreprise,
  dateReference = '2026-11-22'
): {
  currentCashCents: number;
  buckets: HorizonPrevisionTresorerie[];
} {
  const currentCashCents = entreprise.bankAccounts.reduce(
    (s, b) => s + calculerSoldeBancaireGrandLivreCentimes(b, entreprise.journalEntries),
    0
  );

  const horizons: (30 | 60 | 90)[] = [30, 60, 90];
  const coutPaieMensuel = entreprise.employees
    .filter((e) => e.isActive)
    .reduce((s, e) => s + e.baseSalaryCents + e.transportAllowanceCents, 0);

  const buckets = horizons.map((days) => {
    let entrees = 0;
    let sorties = 0;

    // Créances clients dues d'ici +days
    for (const inv of entreprise.salesDocuments) {
      if (
        inv.type !== 'facture' ||
        inv.status === 'payée' ||
        inv.status === 'annulée' ||
        inv.status === 'brouillon'
      ) {
        continue;
      }
      const delta = joursEntre(dateReference, inv.dueDate);
      if (delta <= days) {
        const ouvert = Math.max(0, inv.totalCents - (inv.withholdingCents || 0) - inv.paidCents);
        entrees += convertirCentimesVersBase(ouvert, inv.exchangeRate || 1);
      }
    }

    // Dettes fournisseurs dues d'ici +days
    for (const bill of entreprise.purchaseDocuments) {
      if (
        bill.type !== 'facture_fournisseur' ||
        bill.status === 'payée' ||
        bill.status === 'annulée' ||
        bill.status === 'brouillon'
      ) {
        continue;
      }
      const delta = joursEntre(dateReference, bill.dueDate);
      if (delta <= days) {
        const ouvert = Math.max(0, bill.totalCents - (bill.withholdingCents || 0) - bill.paidCents);
        sorties += convertirCentimesVersBase(ouvert, bill.exchangeRate || 1);
      }
    }

    // Modèles récurrents actifs
    for (const rec of entreprise.recurringTemplates || []) {
      if (rec.status !== 'actif') continue;
      const totalDevise = rec.lines.reduce((s, l) => s + l.totalCents, 0);
      const base = convertirCentimesVersBase(totalDevise, rec.exchangeRate || 1);
      const occ =
        rec.frequency === 'hebdomadaire'
          ? Math.floor(days / 7)
          : rec.frequency === 'mensuel'
            ? Math.floor(days / 30)
            : rec.frequency === 'trimestriel'
              ? days >= 90
                ? 1
                : 0
              : 0;
      if (rec.docCategory === 'facture') entrees += base * occ;
      else if (rec.docCategory === 'depense' || rec.docCategory === 'facture_fournisseur')
        sorties += base * occ;
    }

    // Paie mensuelle estimée (1 cycle par tranche de 30 j)
    sorties += coutPaieMensuel * Math.floor(days / 30);

    return {
      label: `${days} jours`,
      days,
      expectedInflowsCents: entrees,
      expectedOutflowsCents: sorties,
      netChangeCents: entrees - sorties,
      projectedClosingCashCents: currentCashCents + entrees - sorties,
    };
  });

  return { currentCashCents, buckets };
}

/**
 * 11. RENTABILITÉ RÉELLE D'UN PROJET (SUIVI ANALYTIQUE COMPLET)
 */
export function calculerRentabiliteProjet(
  projet: Projet,
  documentsVente: DocumentVente[],
  documentsAchat: DocumentAchat[],
  saisiesTemps: SaisieTemps[],
  employes: Employe[],
  notesFrais: NoteFraisEmploye[]
) {
  let billedRevenueCents = 0;
  for (const doc of documentsVente) {
    if (doc.status === 'brouillon' || doc.status === 'annulée') continue;
    if (doc.type !== 'facture' && doc.type !== 'recu_vente' && doc.type !== 'note_credit') continue;
    const signe = doc.type === 'note_credit' ? -1 : 1;
    const taux = doc.exchangeRate || 1;
    for (const ligne of doc.lines) {
      if (ligne.projectId === projet.id) {
        billedRevenueCents += signe * convertirCentimesVersBase(ligne.subtotalCents, taux);
      }
    }
  }

  const tempsProjet = saisiesTemps.filter((t) => t.projectId === projet.id);
  const totalLoggedHours = tempsProjet.reduce((s, t) => s + t.hours, 0);
  const unbilledBillableValueCents = tempsProjet
    .filter((t) => t.isBillable && !t.isBilled)
    .reduce((s, t) => s + Math.round(t.hours * t.hourlyRateCents), 0);

  let laborCostCents = 0;
  for (const t of tempsProjet) {
    const emp = employes.find((e) => e.id === t.employeeId);
    const mensuelCharge = emp
      ? Math.round((emp.baseSalaryCents + emp.transportAllowanceCents) * 1.08)
      : 0;
    const coutHoraire =
      mensuelCharge > 0 ? Math.round(mensuelCharge / 173.33) : Math.round(t.hourlyRateCents * 0.45);
    laborCostCents += Math.round(t.hours * coutHoraire);
  }

  let directPurchaseCostCents = 0;
  for (const pdoc of documentsAchat) {
    if (pdoc.status === 'brouillon' || pdoc.status === 'annulée' || pdoc.type === 'bon_commande')
      continue;
    const signe = pdoc.type === 'avoir_fournisseur' ? -1 : 1;
    const taux = pdoc.exchangeRate || 1;
    for (const ligne of pdoc.lines) {
      if (ligne.projectId === projet.id) {
        directPurchaseCostCents += signe * convertirCentimesVersBase(ligne.subtotalCents, taux);
      }
    }
  }

  for (const cl of notesFrais) {
    if (cl.projectId === projet.id && (cl.status === 'approuvée' || cl.status === 'remboursée')) {
      directPurchaseCostCents += cl.subtotalCents;
    }
  }

  const totalActualCostCents = laborCostCents + directPurchaseCostCents;
  const actualMarginCents = billedRevenueCents - totalActualCostCents;
  const marginPercent =
    billedRevenueCents > 0 ? Math.round((actualMarginCents / billedRevenueCents) * 100) : 0;

  return {
    billedRevenueCents,
    unbilledBillableValueCents,
    totalLoggedHours,
    laborCostCents,
    directPurchaseCostCents,
    totalActualCostCents,
    actualMarginCents,
    marginPercent,
  };
}

/**
 * 12. RÉCAPITULATIF ANNUEL DES PRESTATAIRES INDÉPENDANTS
 */
export function calculerSynthesePrestataires(
  fournisseurs: Fournisseur[],
  documentsAchat: DocumentAchat[],
  paiementsFournisseurs: PaiementFournisseur[]
) {
  return fournisseurs
    .filter((v) => v.isContractor)
    .map((v) => {
      const factures = documentsAchat.filter(
        (d) =>
          d.vendorId === v.id &&
          d.status !== 'annulée' &&
          d.status !== 'brouillon' &&
          d.type !== 'bon_commande'
      );
      const totalBilledBaseCents = factures.reduce(
        (s, d) => s + convertirCentimesVersBase(d.totalCents, d.exchangeRate || 1),
        0
      );
      const totalWithholdingBaseCents = factures.reduce(
        (s, d) => s + convertirCentimesVersBase(d.withholdingCents || 0, d.exchangeRate || 1),
        0
      );
      const paidBaseCents = paiementsFournisseurs
        .filter((p) => p.vendorId === v.id)
        .reduce((s, p) => s + convertirCentimesVersBase(p.amountCents, p.exchangeRate || 1), 0);

      return {
        vendor: v,
        documentsCount: factures.length,
        totalBilledBaseCents,
        totalWithholdingBaseCents,
        paidBaseCents,
      };
    });
}

/**
 * 13. MOTEUR DE RÈGLES D'AUTOMATISATION (SI / ALORS)
 */
export interface AlerteAutomatisationEvaluee {
  ruleId: string;
  ruleName: string;
  trigger: RegleAutomatisation['trigger'];
  actionLabel: string;
  matchedCount: number;
  items: { id: string; label: string; detail: string }[];
}

export function evaluerReglesAutomatisation(
  entreprise: DossierEntreprise,
  dateReference = '2026-11-22'
): AlerteAutomatisationEvaluee[] {
  const alertes: AlerteAutomatisationEvaluee[] = [];

  for (const regle of entreprise.workflowRules || []) {
    if (!regle.isActive) continue;
    let items: { id: string; label: string; detail: string }[] = [];

    if (regle.trigger === 'facture_retard_jours') {
      items = entreprise.salesDocuments
        .filter(
          (d) =>
            d.type === 'facture' &&
            d.status !== 'payée' &&
            d.status !== 'annulée' &&
            d.status !== 'brouillon' &&
            joursEntre(d.dueDate, dateReference) >= regle.thresholdValue
        )
        .map((d) => {
          const cust = entreprise.customers.find((c) => c.id === d.customerId)?.name || 'Client';
          const jours = joursEntre(d.dueDate, dateReference);
          return {
            id: d.id,
            label: `${d.number} — ${cust}`,
            detail: `${jours} j de retard`,
          };
        });
    } else if (regle.trigger === 'depense_seuil_approbation') {
      items = entreprise.purchaseDocuments
        .filter(
          (d) =>
            d.status === 'à_approuver' &&
            convertirCentimesVersBase(d.totalCents, d.exchangeRate || 1) >= regle.thresholdValue
        )
        .map((d) => ({
          id: d.id,
          label: d.number,
          detail: "En attente d'approbation",
        }));
    } else if (regle.trigger === 'stock_sous_seuil') {
      items = entreprise.products
        .filter((p) => p.trackInventory && p.stockQty <= p.reorderPoint)
        .map((p) => ({
          id: p.id,
          label: `${p.sku} — ${p.name}`,
          detail: `Stock : ${p.stockQty} (seuil ${p.reorderPoint})`,
        }));
    } else if (regle.trigger === 'echeance_recurrente') {
      items = (entreprise.recurringTemplates || [])
        .filter((r) => r.status === 'actif' && r.nextRunDate <= dateReference)
        .map((r) => ({
          id: r.id,
          label: r.name,
          detail: `Échéance ${r.nextRunDate}`,
        }));
    } else if (regle.trigger === 'ecart_rapprochement') {
      items = entreprise.bankReconciliations
        .filter((r) => r.status === 'en_cours')
        .map((r) => ({
          id: r.id,
          label: `Relevé ${r.statementDate}`,
          detail: 'Rapprochement en cours',
        }));
    }

    if (items.length > 0) {
      alertes.push({
        ruleId: regle.id,
        ruleName: regle.name,
        trigger: regle.trigger,
        actionLabel: regle.actionLabel,
        matchedCount: items.length,
        items,
      });
    }
  }

  return alertes;
}

/** Calcule la prochaine date d'occurrence d'un modèle récurrent. */
export function avancerDateRecurrente(
  dateIso: string,
  frequence: ModeleRecurrent['frequency']
): string {
  const [y, m, d] = dateIso.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d || 1));
  if (frequence === 'hebdomadaire') {
    dt.setUTCDate(dt.getUTCDate() + 7);
  } else if (frequence === 'mensuel') {
    dt.setUTCMonth(dt.getUTCMonth() + 1);
  } else if (frequence === 'trimestriel') {
    dt.setUTCMonth(dt.getUTCMonth() + 3);
  } else {
    dt.setUTCFullYear(dt.getUTCFullYear() + 1);
  }
  return dt.toISOString().slice(0, 10);
}

/** Utilitaire pour taux d'arrondi de TVA/TCA si besoin sur notes de frais */
export function calculerTaxeSimpleCentimes(sousTotalCentimes: number, tauxPourcent: number): number {
  return pourcentageDeCentimes(sousTotalCentimes, tauxPourcent);
}
