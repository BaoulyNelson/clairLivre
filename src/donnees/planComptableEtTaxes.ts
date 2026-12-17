// ============================================================================
// PLAN COMPTABLE GÉNÉRAL MULTI-PAYS & RÉGIMES DE TAXES PAR DÉFAUT — CLAIRLIVRE
// Prend en charge Haïti (PCGH), France (PCG), OHADA (SYSCOHADA), USA (US GAAP),
// Canada (NCECF/ASPE), Rép. Dominicaine (NIIF) et profil international (IFRS PME).
// ============================================================================

import { obtenirPackPays, type CodePackPays } from '../configuration/packsPays';
import type { CodeDevise, CompteComptable, TauxTaxe } from '../types/comptabilite';

export interface OptionsPlanComptable {
  primaryCurrency?: CodeDevise;
  secondaryCurrency?: CodeDevise;
  packCode?: CodePackPays | string;
}

/** Plan comptable général adapté au profil pays et à la devise principale de l'entreprise. */
export function construirePlanComptableParDefaut(
  options?: OptionsPlanComptable
): CompteComptable[] {
  const pack = obtenirPackPays(options?.packCode || 'INTL_IFRS');
  const devise = (options?.primaryCurrency || pack.primaryCurrency || 'USD').toUpperCase();
  const deviseSecondaire = (
    options?.secondaryCurrency ||
    pack.secondaryCurrencies.find((d) => d !== devise) ||
    (devise === 'USD' ? 'EUR' : 'USD')
  ).toUpperCase();

  return [
    // Actif - Trésorerie
    { id: 'acc_1110', code: '1110', name: `${pack.defaultBankName} — Compte Courant ${devise}`, type: 'banque_caisse', nature: 'actif', normalBalance: 'debit', currency: devise, isActive: true, isSystem: true },
    { id: 'acc_1120', code: '1120', name: `Compte Devises (${deviseSecondaire})`, type: 'banque_caisse', nature: 'actif', normalBalance: 'debit', currency: deviseSecondaire, isActive: true, isSystem: true },
    { id: 'acc_1130', code: '1130', name: `Caisse Principale ${devise}`, type: 'banque_caisse', nature: 'actif', normalBalance: 'debit', currency: devise, isActive: true, isSystem: true },
    { id: 'acc_1140', code: '1140', name: pack.mobileMoneyLabel, type: 'banque_caisse', nature: 'actif', normalBalance: 'debit', currency: devise, isActive: true },
    // Actif - Créances & Stocks
    { id: 'acc_1200', code: '1200', name: 'Clients — Créances commerciales', type: 'creances_clients', nature: 'actif', normalBalance: 'debit', currency: devise, isActive: true, isSystem: true },
    { id: 'acc_1300', code: '1300', name: 'Stocks de marchandises', type: 'stocks', nature: 'actif', normalBalance: 'debit', currency: devise, isActive: true, isSystem: true },
    { id: 'acc_1410', code: '1410', name: `${pack.indirectTaxName} déductible sur achats`, type: 'actif_courant', nature: 'actif', normalBalance: 'debit', currency: devise, isActive: true, isSystem: true },
    { id: 'acc_1420', code: '1420', name: "Retenues à la source subies (crédit d'impôt)", type: 'actif_courant', nature: 'actif', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_1430', code: '1430', name: "Charges constatées d'avance", type: 'actif_courant', nature: 'actif', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_4860', code: '4860', name: "Charges constatées d'avance (étalement)", type: 'actif_courant', nature: 'actif', normalBalance: 'debit', currency: devise, isActive: true },
    // Actif - Immobilisations
    { id: 'acc_1810', code: '1810', name: 'Matériel de transport', type: 'actif_immobilise', nature: 'actif', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_1820', code: '1820', name: 'Matériel informatique & serveurs', type: 'actif_immobilise', nature: 'actif', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_1830', code: '1830', name: 'Équipements professionnels & outillage', type: 'actif_immobilise', nature: 'actif', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_1840', code: '1840', name: 'Mobilier et agencements', type: 'actif_immobilise', nature: 'actif', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_1890', code: '1890', name: 'Amortissements cumulés des immobilisations', type: 'actif_immobilise', nature: 'actif', normalBalance: 'debit', currency: devise, isActive: true, description: "Solde créditeur venant en diminution de l'actif immobilisé" },
    // Passif - Dettes
    { id: 'acc_2100', code: '2100', name: "Fournisseurs — Dettes d'exploitation", type: 'dettes_fournisseurs', nature: 'passif', normalBalance: 'credit', currency: devise, isActive: true, isSystem: true },
    { id: 'acc_2180', code: '2180', name: 'Fournisseurs — Factures non parvenues (réceptions)', type: 'passif_courant', nature: 'passif', normalBalance: 'credit', currency: devise, isActive: true },
    { id: 'acc_2190', code: '2190', name: 'Clients — Avances et acomptes reçus', type: 'passif_courant', nature: 'passif', normalBalance: 'credit', currency: devise, isActive: true },
    { id: 'acc_2310', code: '2310', name: 'Salaires nets à payer', type: 'dettes_fiscales_sociales', nature: 'passif', normalBalance: 'credit', currency: devise, isActive: true },
    { id: 'acc_4280', code: '4280', name: 'Personnel — Notes de frais à rembourser', type: 'dettes_fiscales_sociales', nature: 'passif', normalBalance: 'credit', currency: devise, isActive: true },
    { id: 'acc_2410', code: '2410', name: `${pack.indirectTaxName} collectée`, type: 'dettes_fiscales_sociales', nature: 'passif', normalBalance: 'credit', currency: devise, isActive: true, isSystem: true },
    { id: 'acc_2420', code: '2420', name: `Retenues à la source à reverser (${pack.taxAuthorityName})`, type: 'dettes_fiscales_sociales', nature: 'passif', normalBalance: 'credit', currency: devise, isActive: true },
    { id: 'acc_2430', code: '2430', name: `${pack.payrollRules.incomeTaxLabel} à reverser`, type: 'dettes_fiscales_sociales', nature: 'passif', normalBalance: 'credit', currency: devise, isActive: true },
    { id: 'acc_2440', code: '2440', name: 'Cotisations sociales à payer', type: 'dettes_fiscales_sociales', nature: 'passif', normalBalance: 'credit', currency: devise, isActive: true },
    { id: 'acc_4870', code: '4870', name: "Produits constatés d'avance (étalement)", type: 'passif_courant', nature: 'passif', normalBalance: 'credit', currency: devise, isActive: true },
    { id: 'acc_2510', code: '2510', name: 'Emprunts bancaires à long terme', type: 'passif_non_courant', nature: 'passif', normalBalance: 'credit', currency: devise, isActive: true },
    // Capitaux propres
    { id: 'acc_3100', code: '3100', name: 'Capital social libéré', type: 'capitaux_propres', nature: 'capitaux', normalBalance: 'credit', currency: devise, isActive: true, isSystem: true },
    { id: 'acc_3200', code: '3200', name: 'Réserves & report à nouveau', type: 'capitaux_propres', nature: 'capitaux', normalBalance: 'credit', currency: devise, isActive: true },
    // Produits
    { id: 'acc_4100', code: '4100', name: 'Ventes de marchandises', type: 'produits', nature: 'produits', normalBalance: 'credit', currency: devise, isActive: true, isSystem: true },
    { id: 'acc_4120', code: '4120', name: 'Prestations de services & conseil', type: 'produits', nature: 'produits', normalBalance: 'credit', currency: devise, isActive: true },
    { id: 'acc_4150', code: '4150', name: 'Frais de livraison & ports facturés', type: 'produits', nature: 'produits', normalBalance: 'credit', currency: devise, isActive: true },
    { id: 'acc_4810', code: '4810', name: 'Gains de change réalisés & latents', type: 'produits', nature: 'produits', normalBalance: 'credit', currency: devise, isActive: true },
    { id: 'acc_4820', code: '4820', name: "Produits de cession d'immobilisations", type: 'autres_produits_charges', nature: 'produits', normalBalance: 'credit', currency: devise, isActive: true },
    { id: 'acc_7180', code: '7180', name: "Gains sur ajustements d'inventaire", type: 'autres_produits_charges', nature: 'produits', normalBalance: 'credit', currency: devise, isActive: true },
    // Coût des ventes & Charges
    { id: 'acc_5100', code: '5100', name: 'Coût des marchandises vendues (CMV)', type: 'cout_ventes', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true, isSystem: true },
    { id: 'acc_6110', code: '6110', name: 'Loyers et charges locatives', type: 'charges_exploitation', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_6120', code: '6120', name: pack.utilityExpenseLabel, type: 'charges_exploitation', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_6130', code: '6130', name: 'Télécommunications & internet', type: 'charges_exploitation', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_6140', code: '6140', name: 'Fournitures de bureau & papeterie', type: 'charges_exploitation', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_6150', code: '6150', name: 'Transport, fret & logistique', type: 'charges_exploitation', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_6160', code: '6160', name: 'Entretien, réparations & sécurité', type: 'charges_exploitation', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_6170', code: '6170', name: 'Honoraires professionnels & logiciels', type: 'charges_exploitation', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_6180', code: '6180', name: 'Marketing, publicité & représentation', type: 'charges_exploitation', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_6185', code: '6185', name: "Écarts et pertes d'inventaire", type: 'charges_exploitation', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_6410', code: '6410', name: 'Salaires et appointements bruts', type: 'charges_exploitation', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_6420', code: '6420', name: 'Charges sociales patronales', type: 'charges_exploitation', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_6610', code: '6610', name: 'Dotations aux amortissements', type: 'charges_exploitation', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_6710', code: '6710', name: 'Frais bancaires et commissions', type: 'charges_financieres', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_6810', code: '6810', name: 'Pertes de change', type: 'charges_financieres', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
    { id: 'acc_6820', code: '6820', name: "Pertes sur cessions d'immobilisations", type: 'autres_produits_charges', nature: 'charges', normalBalance: 'debit', currency: devise, isActive: true },
  ];
}

export function construireTaxesParDefaut(packCode?: CodePackPays | string): TauxTaxe[] {
  const pack = obtenirPackPays(packCode || 'HT_PCGH');
  return pack.defaultTaxRates.map((t) => ({
    ...t,
    isActive: true,
  }));
}
