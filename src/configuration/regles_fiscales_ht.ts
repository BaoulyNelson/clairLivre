// ============================================================================
// RÉFÉRENTIEL CENTRALISÉ ET VERSIONNÉ DES RÈGLES FISCALES ET SOCIALES (HAÏTI)
// ============================================================================
// AVERTISSEMENT IMPORTANT :
// Les taux, tranches et cotisations ci-dessous sont fournis à titre INDICATIF
// pour la configuration initiale du progiciel. La réglementation fiscale et
// sociale haïtienne (DGI, ONA, OFATMA, Lois de Finances annuelles) évolue et
// comporte des cas particuliers selon la nature du contrat, le secteur ou les
// exonérations légales.
// Chaque paramètre porte la mention « À VALIDER PAR UN COMPTABLE ».
// ============================================================================

export const VERSION_REGLES_FISCALES_HT = '2026.1-HT-INDICATIF';
export const DATE_VERSION_REGLES_HT = '2026-10-01';
export const AVERTISSEMENT_FISCAL_GLOBAL =
  'Paramètres indicatifs : à valider avec votre comptable avant toute déclaration officielle.';

export type StatutParametreFiscal = 'indicatif' | 'non_determine';

export interface ParametreFiscal<T> {
  code: string;
  libelle: string;
  valeur: T;
  unite: string;
  dateEffet: string;
  sourceAVerifier: string;
  mention: 'À VALIDER PAR UN COMPTABLE';
  statut: StatutParametreFiscal;
  note?: string;
}

export interface TrancheIriAnnuelle {
  minHtg: number;
  maxHtg: number | null; // null = sans plafond supérieur
  tauxPourcent: number;
  sourceAVerifier: string;
  mention: 'À VALIDER PAR UN COMPTABLE';
}

export interface ReglesFiscalesHtConfig {
  version: string;
  dateVersion: string;
  pays: 'Haïti';
  deviseReference: 'HTG';
  avertissement: string;
  tca: {
    tauxStandardPourcent: ParametreFiscal<number>;
    tauxExonerePourcent: ParametreFiscal<number>;
    echeanceDeclarationJourDuMois: ParametreFiscal<number>;
  };
  retenuesSource: {
    prestatairesLocauxPourcent: ParametreFiscal<number>;
    prestatairesNonResidentsPourcent: ParametreFiscal<number>;
    acompteProvisionnelSurImportationOuVentePourcent: ParametreFiscal<number>;
  };
  paie: {
    onaSalariePourcent: ParametreFiscal<number>;
    onaPatronalPourcent: ParametreFiscal<number>;
    /**
     * Plafond ou assiette particulière ONA : laissé à null car variable / soumis
     * à vérification réglementaire auprès de l'ONA. Ne pas inventer de plafond.
     */
    plafondCotisationOnaCents: ParametreFiscal<number | null>;
    ofatmaPatronalIndicatifPourcent: ParametreFiscal<number>;
    ofatmaRisqueProfessionnelSelonSecteurPourcent: ParametreFiscal<number | null>;
    /**
     * Abattement forfaitaire annuel avant calcul de l'IRI : mis à 0 avec
     * commentaire explicatif tant qu'un expert-comptable n'a pas validé les
     * déductions applicables au dossier du contribuable.
     */
    abattementForfaitaireAnnuelCents: ParametreFiscal<number>;
    baremeIriAnnuel: {
      libelle: string;
      dateEffet: string;
      sourceAVerifier: string;
      mention: 'À VALIDER PAR UN COMPTABLE';
      tranches: TrancheIriAnnuelle[];
    };
  };
}

export const REGLES_FISCALES_HT: ReglesFiscalesHtConfig = {
  version: VERSION_REGLES_FISCALES_HT,
  dateVersion: DATE_VERSION_REGLES_HT,
  pays: 'Haïti',
  deviseReference: 'HTG',
  avertissement: AVERTISSEMENT_FISCAL_GLOBAL,

  tca: {
    tauxStandardPourcent: {
      code: 'TCA_STD',
      libelle: 'Taxe sur le Chiffre d’Affaires (TCA) — Taux normal',
      valeur: 10,
      unite: '%',
      dateEffet: '2005-10-01',
      sourceAVerifier: 'Décret sur la TCA (1982 et amendements) — DGI Haïti, à vérifier',
      mention: 'À VALIDER PAR UN COMPTABLE',
      statut: 'indicatif',
    },
    tauxExonerePourcent: {
      code: 'TCA_EXO',
      libelle: 'Opérations exonérées ou exportations (TCA 0 %)',
      valeur: 0,
      unite: '%',
      dateEffet: '2005-10-01',
      sourceAVerifier: 'Code général des impôts / DGI Haïti (liste des exonérations à vérifier)',
      mention: 'À VALIDER PAR UN COMPTABLE',
      statut: 'indicatif',
    },
    echeanceDeclarationJourDuMois: {
      code: 'TCA_ECHEANCE',
      libelle: 'Jour limite mensuel de dépôt et paiement TCA',
      valeur: 15,
      unite: 'jour du mois suivant',
      dateEffet: '2005-10-01',
      sourceAVerifier: 'Calendrier fiscal DGI Haïti, à vérifier selon régime du contribuable',
      mention: 'À VALIDER PAR UN COMPTABLE',
      statut: 'indicatif',
    },
  },

  retenuesSource: {
    prestatairesLocauxPourcent: {
      code: 'RET_LOC_2',
      libelle: 'Retenue à la source sur prestations de services locales',
      valeur: 2,
      unite: '%',
      dateEffet: '2005-09-29',
      sourceAVerifier: 'Décret relatif à l’Impôt sur le Revenu (29 sept. 2005) — DGI, à vérifier',
      mention: 'À VALIDER PAR UN COMPTABLE',
      statut: 'indicatif',
      note: 'Certaines catégories (loyers, honoraires, sous-traitance) peuvent relever d’un taux distinct.',
    },
    prestatairesNonResidentsPourcent: {
      code: 'RET_NONRES_10',
      libelle: 'Retenue à la source sur paiements à des non-résidents',
      valeur: 10,
      unite: '%',
      dateEffet: '2005-09-29',
      sourceAVerifier: 'Décret Impôt sur le Revenu — section non-résidents, à vérifier DGI',
      mention: 'À VALIDER PAR UN COMPTABLE',
      statut: 'indicatif',
    },
    acompteProvisionnelSurImportationOuVentePourcent: {
      code: 'ACOMPTE_1',
      libelle: 'Acompte provisionnel configurable (référence indicative)',
      valeur: 1,
      unite: '%',
      dateEffet: '2024-10-01',
      sourceAVerifier: 'Lois de Finances & circulaires DGI Haïti — à vérifier selon activité',
      mention: 'À VALIDER PAR UN COMPTABLE',
      statut: 'indicatif',
    },
  },

  paie: {
    onaSalariePourcent: {
      code: 'ONA_SAL',
      libelle: 'Cotisation retraite ONA — Part salariale',
      valeur: 6,
      unite: '% du salaire de base',
      dateEffet: '1965-02-18',
      sourceAVerifier: 'Loi organique de l’ONA et barèmes salariaux en vigueur, à vérifier',
      mention: 'À VALIDER PAR UN COMPTABLE',
      statut: 'indicatif',
    },
    onaPatronalPourcent: {
      code: 'ONA_PAT',
      libelle: 'Cotisation retraite ONA — Part patronale',
      valeur: 6,
      unite: '% du salaire de base',
      dateEffet: '1965-02-18',
      sourceAVerifier: 'Loi organique de l’ONA et barèmes en vigueur, à vérifier',
      mention: 'À VALIDER PAR UN COMPTABLE',
      statut: 'indicatif',
    },
    plafondCotisationOnaCents: {
      code: 'ONA_PLAFOND',
      libelle: 'Plafond mensuel de cotisation ONA',
      valeur: null,
      unite: 'HTG (centimes)',
      dateEffet: 'non déterminé',
      sourceAVerifier: 'Circulaire ONA / Code du Travail Haïti à vérifier par le comptable',
      mention: 'À VALIDER PAR UN COMPTABLE',
      statut: 'non_determine',
      note: 'Laissé à null volontairement pour ne pas inventer un plafond non vérifié : aucune limitation automatique n’est appliquée sans paramétrage comptable.',
    },
    ofatmaPatronalIndicatifPourcent: {
      code: 'OFATMA_PAT',
      libelle: 'Cotisation OFATMA (Assurance accidents du travail / maladie) — Taux indicatif de base',
      valeur: 2,
      unite: '% du salaire de base',
      dateEffet: '2020-01-01',
      sourceAVerifier: 'Barème OFATMA selon classe de risque sectorielle (2 % à 6 % selon branche), à vérifier',
      mention: 'À VALIDER PAR UN COMPTABLE',
      statut: 'indicatif',
      note: 'Le taux réel OFATMA varie selon la catégorie de risque de l’entreprise (commerce, services, BTP, industrie).',
    },
    ofatmaRisqueProfessionnelSelonSecteurPourcent: {
      code: 'OFATMA_RISQUE_SPEC',
      libelle: 'Majoration sectorielle OFATMA (BTP / industrie à risque)',
      valeur: null,
      unite: '%',
      dateEffet: 'non déterminé',
      sourceAVerifier: 'Notification de classement OFATMA propre à l’employeur, à vérifier',
      mention: 'À VALIDER PAR UN COMPTABLE',
      statut: 'non_determine',
      note: 'Mis à null car spécifique à la classification de chaque entreprise auprès de l’OFATMA.',
    },
    abattementForfaitaireAnnuelCents: {
      code: 'IRI_ABAT',
      libelle: 'Abattement forfaitaire ou déductions personnelles IRI',
      valeur: 0,
      unite: 'HTG (centimes)',
      dateEffet: 'non déterminé',
      sourceAVerifier: 'Décret Impôt sur le Revenu (charges déductibles), à vérifier DGI',
      mention: 'À VALIDER PAR UN COMPTABLE',
      statut: 'non_determine',
      note: 'Fixé à 0 par prudence comptable : seule la cotisation ONA salariale est déduite de l’assiette brute avant application du barème progressif.',
    },
    baremeIriAnnuel: {
      libelle: 'Barème annuel progressif indicatif de l’Impôt sur le Revenu Individuel (IRI)',
      dateEffet: '2005-09-29',
      sourceAVerifier: 'Décret du 29 sept. 2005 relatif à l’Impôt sur le Revenu & Lois de Finances — DGI Haïti (tranches à confirmer)',
      mention: 'À VALIDER PAR UN COMPTABLE',
      tranches: [
        { minHtg: 0, maxHtg: 60_000, tauxPourcent: 0, sourceAVerifier: 'Tranche exonérée indicative DGI Haïti', mention: 'À VALIDER PAR UN COMPTABLE' },
        { minHtg: 60_000, maxHtg: 240_000, tauxPourcent: 10, sourceAVerifier: 'Tranche 10 % indicative DGI Haïti', mention: 'À VALIDER PAR UN COMPTABLE' },
        { minHtg: 240_000, maxHtg: 480_000, tauxPourcent: 15, sourceAVerifier: 'Tranche 15 % indicative DGI Haïti', mention: 'À VALIDER PAR UN COMPTABLE' },
        { minHtg: 480_000, maxHtg: 1_000_000, tauxPourcent: 25, sourceAVerifier: 'Tranche 25 % indicative DGI Haïti', mention: 'À VALIDER PAR UN COMPTABLE' },
        { minHtg: 1_000_000, maxHtg: null, tauxPourcent: 30, sourceAVerifier: 'Tranche supérieure 30 % indicative DGI Haïti', mention: 'À VALIDER PAR UN COMPTABLE' },
      ],
    },
  },
};

/** Liste plate de tous les paramètres pour affichage transparent dans l'interface et les audits. */
export function listerParametresFiscauxPourAudit(): ParametreFiscal<number | null>[] {
  return [
    REGLES_FISCALES_HT.tca.tauxStandardPourcent,
    REGLES_FISCALES_HT.tca.tauxExonerePourcent,
    REGLES_FISCALES_HT.tca.echeanceDeclarationJourDuMois,
    REGLES_FISCALES_HT.retenuesSource.prestatairesLocauxPourcent,
    REGLES_FISCALES_HT.retenuesSource.prestatairesNonResidentsPourcent,
    REGLES_FISCALES_HT.retenuesSource.acompteProvisionnelSurImportationOuVentePourcent,
    REGLES_FISCALES_HT.paie.onaSalariePourcent,
    REGLES_FISCALES_HT.paie.onaPatronalPourcent,
    REGLES_FISCALES_HT.paie.plafondCotisationOnaCents,
    REGLES_FISCALES_HT.paie.ofatmaPatronalIndicatifPourcent,
    REGLES_FISCALES_HT.paie.ofatmaRisqueProfessionnelSelonSecteurPourcent,
    REGLES_FISCALES_HT.paie.abattementForfaitaireAnnuelCents,
  ];
}
