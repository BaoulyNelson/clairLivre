// ============================================================================
// UTILITAIRES INTERNES DU MAGASIN D'ÉTAT — CLAIRLIVRE
// ============================================================================

import { identifiantSuivantMoteur } from '../../moteur/moteurComptable';
import type { JournalAudit, RouteApplication } from '../../types/comptabilite';
import { analyserNavigationUrl } from '../../utilitaires/permissionsRoutes';
import type { EtatMagasinApplication } from '../typesMagasin';

export function construireAudit(
  etat: EtatMagasinApplication,
  action: JournalAudit['action'],
  typeEntite: string,
  entiteId: string,
  libelleEntite: string,
  resumeApres?: string,
  resumeAvant?: string
): JournalAudit {
  return {
    id: identifiantSuivantMoteur('aud'),
    timestamp: new Date().toISOString(),
    userId: etat.currentUserId || 'usr_current',
    userName: etat.currentUserName,
    userRole: etat.currentUserRole,
    action,
    entityType: typeEntite,
    entityId: entiteId,
    entityLabel: libelleEntite,
    beforeSummary: resumeAvant,
    afterSummary: resumeApres,
  };
}

export function synchroniserClasseModeSombre(modeSombre: boolean): void {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', modeSombre);
  }
}

export function obtenirRouteInitialeDepuisHash(): RouteApplication {
  if (typeof window === 'undefined') return 'tableau-de-bord';
  return analyserNavigationUrl().route;
}
