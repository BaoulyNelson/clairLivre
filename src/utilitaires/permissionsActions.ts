// ============================================================================
// MATRICE RBAC CANONIQUE RÔLE × ACTION — ALIGNÉE SUR LE SERVEUR DJANGO & EXPRESS
// ============================================================================

import type { TypeRole } from '../types/comptabilite';

export interface PermissionsRole {
  peutGererParametres: boolean;
  peutGererUtilisateurs: boolean;
  peutReinitialiserEspace: boolean;
  peutGererAbonnement: boolean;
  peutGererAutomatisation: boolean;
  peutEcrireVentes: boolean;
  peutEcrireAchats: boolean;
  peutApprouverAchats: boolean;
  peutEcrireComptabilite: boolean;
  peutRegulariserComptabilite: boolean;
  peutVerrouillerPeriodes: boolean;
  peutEcrireBanque: boolean;
  peutEcrireTaxes: boolean;
  peutEcrireDevises: boolean;
  peutEcrirePaie: boolean;
  peutSoumettreNotesFraisOuTemps: boolean;
  peutGererDocuments: boolean;
  peutPlanifierRapports: boolean;
  peutInviterCabinet: boolean;
  peutModifierPrixPos: boolean;
  peutAnnulerTicketPos: boolean;
  peutGererPromotionsPos: boolean;
  estLectureSeule: boolean;
}

const ROLES_ADMINISTRATION = new Set<TypeRole>(['Propriétaire', 'Administrateur']);
const ROLES_COMPTABILITE = new Set<TypeRole>(['Propriétaire', 'Administrateur', 'Comptable']);
const ROLES_COMPTABILITE_ET_EXTERNE = new Set<TypeRole>([
  'Propriétaire',
  'Administrateur',
  'Comptable',
  'Comptable externe',
]);
const ROLES_VENTES = new Set<TypeRole>([
  'Propriétaire',
  'Administrateur',
  'Comptable',
  'Gestionnaire de ventes',
  'Caissier',
]);
const ROLES_VENTES_SUPERVISION = new Set<TypeRole>([
  'Propriétaire',
  'Administrateur',
  'Comptable',
  'Gestionnaire de ventes',
]);
const ROLES_ACHATS = new Set<TypeRole>([
  'Propriétaire',
  'Administrateur',
  'Comptable',
  "Gestionnaire d'achats",
]);
const ROLES_BANQUE = new Set<TypeRole>([
  'Propriétaire',
  'Administrateur',
  'Comptable',
  'Caissier',
]);
const ROLES_PLANIF_RAPPORTS = new Set<TypeRole>([
  'Propriétaire',
  'Administrateur',
  'Comptable',
  'Comptable externe',
  'Gestionnaire de ventes',
  "Gestionnaire d'achats",
]);

export function calculerPermissionsLocales(
  role: TypeRole | string | undefined,
  isSuperuser = false
): PermissionsRole {
  const roleEff: TypeRole = isSuperuser ? 'Propriétaire' : ((role as TypeRole) || 'Lecture seule');

  const estAdmin = ROLES_ADMINISTRATION.has(roleEff);
  const estCompta = ROLES_COMPTABILITE.has(roleEff);
  const estComptaOuExt = ROLES_COMPTABILITE_ET_EXTERNE.has(roleEff);
  const estSuperviseurVentes = ROLES_VENTES_SUPERVISION.has(roleEff);

  return {
    peutGererParametres: estAdmin,
    peutGererUtilisateurs: estAdmin,
    peutReinitialiserEspace: isSuperuser || estAdmin,
    peutGererAbonnement: estAdmin,
    peutGererAutomatisation: estAdmin,
    peutEcrireVentes: ROLES_VENTES.has(roleEff),
    peutEcrireAchats: ROLES_ACHATS.has(roleEff),
    peutApprouverAchats: estCompta,
    peutEcrireComptabilite: estCompta,
    peutRegulariserComptabilite: estComptaOuExt,
    peutVerrouillerPeriodes: estComptaOuExt,
    peutEcrireBanque: ROLES_BANQUE.has(roleEff),
    peutEcrireTaxes: estCompta,
    peutEcrireDevises: estCompta,
    peutEcrirePaie: estCompta,
    peutSoumettreNotesFraisOuTemps: roleEff !== 'Lecture seule' && roleEff !== 'Comptable externe',
    peutGererDocuments: roleEff !== 'Lecture seule' && roleEff !== 'Comptable externe',
    peutPlanifierRapports: ROLES_PLANIF_RAPPORTS.has(roleEff),
    peutInviterCabinet: estAdmin || roleEff === 'Comptable',
    peutModifierPrixPos: estSuperviseurVentes,
    peutAnnulerTicketPos: estSuperviseurVentes,
    peutGererPromotionsPos: estSuperviseurVentes,
    estLectureSeule: roleEff === 'Lecture seule',
  };
}

export function obtenirPermissionsDepuisEtat(etat: {
  currentUserRole: TypeRole;
  isSuperuser?: boolean;
  permissions?: PermissionsRole | null;
}): PermissionsRole {
  if (etat.permissions) return etat.permissions;
  return calculerPermissionsLocales(etat.currentUserRole, Boolean(etat.isSuperuser));
}
