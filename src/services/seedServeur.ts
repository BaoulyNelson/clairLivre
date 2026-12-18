// ============================================================================
// POINT D'ENTRÉE MÉTIER CÔTÉ SERVEUR — CLAIRLIVRE
// Expose les fonctions de création de données initiales, modèles sectoriels,
// hachage et journal d'audit SHA-256 pour le serveur API Node/Express.
// ============================================================================

import { construireEntrepriseDemoPrincipale } from '../donnees/donneesDemo';
import { creerEntrepriseDepuisModele } from '../donnees/modelesSectoriels';
import { construirePlansAbonnementParDefaut } from './serviceAbonnement';
import {
  CONFIG_PLATEFORME_DEFAUT,
  VERSION_SCHEMA_ACTUELLE,
  type InstantaneEspace,
} from './serviceDonnees';

export function creerEspaceInitial(): InstantaneEspace {
  const principale = construireEntrepriseDemoPrincipale();
  const secondaire = creerEntrepriseDepuisModele({
    id: 'comp_kreyol_btp',
    name: 'Atelier Kreyòl Construction S.A.',
    sector: 'construction',
    country: 'Haïti',
    countryCode: 'HT',
    countryPackCode: 'HT_PCGH',
    city: 'Cap-Haïtien',
    primaryCurrency: 'HTG',
    nif: '007-921-114-5',
  });

  return {
    version: VERSION_SCHEMA_ACTUELLE,
    schemaVersion: VERSION_SCHEMA_ACTUELLE,
    activeCompanyId: principale.settings.id,
    darkMode: false,
    platform: { ...CONFIG_PLATEFORME_DEFAUT },
    plans: construirePlansAbonnementParDefaut(),
    companies: {
      [principale.settings.id]: principale,
      [secondaire.settings.id]: secondaire,
    },
  };
}

export {
  CONFIG_PLATEFORME_DEFAUT,
  creerEspaceVide,
  migrerInstantaneEspace,
  type InstantaneEspace,
} from './serviceDonnees';
export { creerEntrepriseDepuisModele } from '../donnees/modelesSectoriels';
export {
  ajouterEcritureScellee,
  ajouterJournalAuditScelle,
  calculerSyntheseTaxes,
  comptabiliserAmortissement,
  comptabiliserCessionImmobilisation,
  comptabiliserCyclePaie,
  comptabiliserDocumentVente,
  comptabiliserEncaissementClient,
  comptabiliserVirementBancaire,
  construireEcritureValidee,
  creerEcritureExtourne,
  identifiantSuivantMoteur,
  trouverCompte,
} from '../moteur/moteurComptable';
export {
  comptabiliserProvisionNoteFrais,
  comptabiliserRemboursementNoteFrais,
  comptabiliserVentilationBancaire,
} from '../moteur/moteurAvance';
export { hacherMotDePasseLocal } from '../utilitaires/hachage';
export {
  ajouterJoursIso,
  ajouterMoisIso,
  calculerDevisSouscription,
  construireAbonnementLegacyDepuisDossier,
  construirePlansAbonnementParDefaut,
  creerAbonnementInitial,
  doitEnvoyerEmailJourJ,
  estAbonnementVerrouille,
  evaluerEssaiDejaUtiliseLocal,
  evaluerExpirationAbonnement,
  normaliserEmailCanonique,
  normaliserNifComparaison,
  obtenirAlertePreExpiration,
  obtenirCataloguePlans,
  resoudreChoixDepuisLegacy,
  trouverPlanParCode,
  verifierAccesFonctionnalite,
  verifierLimiteUtilisateurs,
} from './serviceAbonnement';
export {
  genererSignatureWebhookHmac,
  obtenirPasserellePaiementServeur,
  PasserelleNonConfigureeAdapter,
  PasserelleWebhookHmacAdapter,
} from './passerellePaiement';
export {
  masquerTelephoneE164,
  normaliserTelephoneE164,
  validerNomUtilisateur,
} from '../utilitaires/telephone';
export {
  calculerPeriodesDynamiques,
  construireContexteAssistantEntreprise,
  determinerPorteeRoleAssistant,
  type ContexteAssistantServeur,
  type DiagnosticsEquilibreAssistant,
  type HistoriqueMessageAssistant,
  type PorteeAssistantRole,
} from './assistantComptableServeur';
export {
  estDeviseValideIso,
  normaliserCodeDevise,
  obtenirDecimalesDevise,
} from '../configuration/devises';
export {
  DEVISES_PAR_DEFAUT_PAR_PAYS,
  FUSEAUX_PAR_DEFAUT_PAR_PAYS,
  listerPacksPays,
  obtenirPackPays,
  resoudrePackPaysPourPays,
} from '../configuration/packsPays';
export {
  estIpPubliqueRoutable,
  validerUrlIntegrationExterne,
} from '../utilitaires/securiteUrl';
export {
  analyserEtValiderLignesImportMassePaie,
  revaliderLignesImportMassePaie,
  type ContexteValidationImportMasse,
  type DonneesEmployeImport,
  type DonneesLigneImportMassePaie,
  type DonneesNoteFraisImport,
  type DonneesPrestataireImport,
  type LigneImportMasseValidee,
  type TypeImportMassePaie,
} from '../utilitaires/importMassePaie';
export {
  convertirCentimesVersBase,
  dateDuJourDansFuseau,
  pourcentageDeCentimes,
  versCentimes,
} from '../utilitaires/monnaie';
