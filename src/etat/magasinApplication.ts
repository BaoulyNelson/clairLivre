// ============================================================================
// ÉTAT GLOBAL TYPÉ (ZUSTAND) — CLAIRLIVRE (100 % API, ZÉRO localStorage)
// Assemble les modules d'actions atomiques validées en partie double et
// synchronise toute session et persistance avec l'API REST (/api/v1/...).
// ============================================================================

import { create } from 'zustand';
import { ajouterJournalAuditScelle, identifiantSuivantMoteur } from '../moteur/moteurComptable';
import { clientApi, definirContexteApi } from '../services/clientApi';
import {
  CONFIG_PLATEFORME_DEFAUT,
  creerEspaceVide,
  migrerInstantaneEspace,
  serviceDonnees,
  type InstantaneEspace,
  type ResultatSauvegardeApi,
} from '../services/serviceDonnees';
import { obtenirCataloguePlans } from '../services/serviceAbonnement';
import {
  consommerLanguePubliqueEnAttente,
  definirLangueActive,
  enregistrerPreferenceLangue,
  obtenirDictionnaire,
  traduire,
} from '../traductions';
import type { CodeLangue, ConfigPlateforme, DossierEntreprise, TypeRole } from '../types/comptabilite';
import { definirContexteFormatageActif } from '../utilitaires/monnaie';
import {
  analyserNavigationUrl,
  construireHashNavigation,
  obtenirRouteParDefautRole,
  peutAccederRoute,
} from '../utilitaires/permissionsRoutes';
import { creerActionsAchatsEtStocks } from './actions/actionsAchatsEtStocks';
import { creerActionsAutomatisationEtEspace } from './actions/actionsAutomatisationEtEspace';
import { creerActionsBanqueEtTaxes } from './actions/actionsBanqueEtTaxes';
import { creerActionsComptabiliteEtPaie } from './actions/actionsComptabiliteEtPaie';
import { creerActionsVentes } from './actions/actionsVentes';
import {
  construireAudit,
  obtenirRouteInitialeDepuisHash,
  synchroniserClasseModeSombre,
} from './actions/utilitairesMagasin';
import type { ContexteActionsMagasin, EtatMagasinApplication } from './typesMagasin';

export type { EtatMagasinApplication, MessageNotification, TypeModaleRapide } from './typesMagasin';

function obtenirEmailUtilisateurDansEspace(ws: InstantaneEspace, userId: string): string {
  for (const comp of Object.values(ws.companies || {})) {
    const match = (comp.users || []).find((u) => u.id === userId);
    if (match?.email) return match.email.trim().toLowerCase();
  }
  const su = (ws.platformSuperusers || []).find((u) => u.id === userId);
  return su?.email ? su.email.trim().toLowerCase() : '';
}

function trouverMembreDansEntreprise(
  comp: DossierEntreprise | undefined,
  userId: string,
  emailNorm: string
) {
  if (!comp) return undefined;
  return (comp.users || []).find(
    (u) =>
      u.isActive &&
      (u.id === userId || (emailNorm !== '' && u.email.trim().toLowerCase() === emailNorm))
  );
}

function synchroniserContexteRegional(
  ws: InstantaneEspace,
  userId?: string,
  forcerLangueDossier = true
): void {
  const comp = ws.companies?.[ws.activeCompanyId];
  definirContexteFormatageActif({
    primaryCurrency: comp?.settings.primaryCurrency || ws.platform?.defaultCurrency || 'USD',
    locale: comp?.settings.locale || ws.platform?.defaultLocale || 'fr-FR',
    timeZone: comp?.settings.timezone || ws.platform?.defaultTimezone || 'UTC',
    dateFormat: comp?.settings.dateFormat || 'DD/MM/YYYY',
  });
  if (forcerLangueDossier) {
    const emailNorm = userId ? obtenirEmailUtilisateurDansEspace(ws, userId) : '';
    const membre = userId ? trouverMembreDansEntreprise(comp, userId, emailNorm) : undefined;
    const langue = membre?.preferredLanguage || comp?.settings.language;
    if (langue) {
      definirLangueActive(langue);
    }
  }
}

function appliquerLangueUtilisateurDansEspace(
  ws: InstantaneEspace,
  userId: string,
  langue: CodeLangue
): { workspace: InstantaneEspace; modified: boolean } {
  const emailNorm = userId ? obtenirEmailUtilisateurDansEspace(ws, userId) : '';
  let modified = false;
  const companiesMaj: Record<string, DossierEntreprise> = {};
  for (const [compId, comp] of Object.entries(ws.companies || {})) {
    let compModified = false;
    const usersMaj = (comp.users || []).map((u) => {
      const correspond =
        u.id === userId || (emailNorm !== '' && u.email.trim().toLowerCase() === emailNorm);
      if (correspond && u.preferredLanguage !== langue) {
        compModified = true;
        modified = true;
        return { ...u, preferredLanguage: langue };
      }
      return u;
    });
    companiesMaj[compId] = compModified ? { ...comp, users: usersMaj } : comp;
  }
  return {
    workspace: modified ? { ...ws, companies: companiesMaj } : ws,
    modified,
  };
}

function finaliserLangueApresAuthentification(
  ws: InstantaneEspace,
  userId: string,
  estSuperuserSansDossier: boolean
): { workspace: InstantaneEspace; doitSauvegarder: boolean } {
  const languePublique = consommerLanguePubliqueEnAttente();
  if (languePublique) {
    enregistrerPreferenceLangue(languePublique, false);
    if (estSuperuserSansDossier) {
      synchroniserContexteRegional(ws, userId, false);
      return { workspace: ws, doitSauvegarder: false };
    }
    const { workspace: wsMaj, modified } = appliquerLangueUtilisateurDansEspace(
      ws,
      userId,
      languePublique
    );
    synchroniserContexteRegional(wsMaj, userId, false);
    return { workspace: wsMaj, doitSauvegarder: modified };
  }
  synchroniserContexteRegional(ws, userId, !estSuperuserSansDossier);
  return { workspace: ws, doitSauvegarder: false };
}

const espaceInitialMemoire = creerEspaceVide();
synchroniserClasseModeSombre(espaceInitialMemoire.darkMode);
synchroniserContexteRegional(espaceInitialMemoire, undefined, false);
const navInitialeUrl = typeof window !== 'undefined' ? analyserNavigationUrl() : null;

export const utiliserMagasinApplication = create<EtatMagasinApplication>((set, get) => {
  const sauvegarderInstantaneAvecRetour = async (
    espaceSuivant: InstantaneEspace,
    precedent?: InstantaneEspace,
    options?: { silencieux?: boolean }
  ): Promise<ResultatSauvegardeApi> => {
    const res = await serviceDonnees.sauvegarderVersApi(espaceSuivant, precedent);
    if (res.ok) {
      if (get().saveError) {
        set({ saveError: null });
      }
      return res;
    }
    const message =
      res.error ||
      "Impossible d'enregistrer sur le serveur. Aucune modification n'a été sauvegardée.";
    if (precedent && get().workspace === espaceSuivant) {
      synchroniserClasseModeSombre(precedent.darkMode);
      set({ workspace: precedent, saveError: message });
    } else {
      set({ saveError: message });
    }
    if (!options?.silencieux) {
      get().afficherNotification({
        title: 'Enregistrement refusé — rien n’a été sauvegardé',
        description: message,
        variant: 'erreur',
      });
    }
    return { ...res, error: message };
  };

  const modifierEntrepriseActive: ContexteActionsMagasin['modifierEntrepriseActive'] = async (
    modificateur,
    enregistrerAnnulation = false
  ) => {
    const precedent = get().workspace;
    const active = precedent.companies[precedent.activeCompanyId];
    if (!active) {
      return { ok: false, error: 'Aucune entreprise active.' };
    }
    const entrepriseMaj = modificateur(active);
    const espaceSuivant: InstantaneEspace = {
      ...precedent,
      companies: {
        ...precedent.companies,
        [precedent.activeCompanyId]: entrepriseMaj,
      },
    };
    set({
      workspace: espaceSuivant,
      saveError: null,
      undoSnapshot: enregistrerAnnulation ? precedent : get().undoSnapshot,
    });
    return sauvegarderInstantaneAvecRetour(espaceSuivant, precedent);
  };

  const contexte: ContexteActionsMagasin = {
    lireEtat: get,
    ecrireEtat: set,
    modifierEntrepriseActive,
    creerAudit: (action, typeEntite, entiteId, libelleEntite, resumeApres, resumeAvant) =>
      construireAudit(get(), action, typeEntite, entiteId, libelleEntite, resumeApres, resumeAvant),
  };

  return {
    workspace: espaceInitialMemoire,
    activeRoute: obtenirRouteInitialeDepuisHash(),
    activeSubTab: navInitialeUrl?.subTab || null,
    sidebarCollapsed: false,
    searchOpen: false,
    assistantOpen: false,
    onboardingOpen: false,
    quickModal: null,
    publicInvoiceToken: null,
    drillDownAccountId: null,
    isAuthenticated: false,
    apiReady: false,
    viewingPublicLanding: false,
    logoutModalOpen: false,
    newCompanyModalOpen: false,
    pendingPhoneChallenge: null,
    currentUserId: '',
    currentUserRole: 'Employé',
    currentUserName: '',
    isSuperuser: false,
    isStaff: false,
    attachedCompaniesCount: 0,
    mustChangePassword: false,
    pendingInvitations: [],
    readNotificationKeys: [],
    pendingPaymentAlerts: {
      companyPendingCount: 0,
      companyVerificationCount: 0,
      platformPendingCount: 0,
      platformVerificationCount: 0,
    },
    companySwitchCount: 0,
    platformAdminOverview: null,
    platformAdminLoading: false,
    toasts: [],
    saveError: null,
    undoSnapshot: null,
    subscriptionSummary: null,
    effacerErreurSauvegarde: () => set({ saveError: null }),

    initialiserDepuisApi: async () => {
      try {
        const nav =
          typeof window !== 'undefined'
            ? analyserNavigationUrl()
            : {
                route: get().activeRoute,
                subTab: get().activeSubTab,
                detailId: null,
                isDetail: false,
                companyIdFromUrl: null,
              };
        const res = await serviceDonnees.chargerDepuisApi(nav.companyIdFromUrl);
        const wsBrut =
          res.authenticated && res.workspace
            ? res.workspace
            : creerEspaceVide(res.platform);
        const wsAvecPlans: InstantaneEspace = {
          ...wsBrut,
          plans: obtenirCataloguePlans(wsBrut.plans),
        };
        const wsAvecPlateforme: InstantaneEspace = res.platform
          ? {
              ...wsAvecPlans,
              platform: { ...CONFIG_PLATEFORME_DEFAUT, ...(wsAvecPlans.platform || {}), ...res.platform },
            }
          : wsAvecPlans;
        synchroniserClasseModeSombre(wsAvecPlateforme.darkMode);

        const authentifie = Boolean(res.authenticated);
        const isSuperuser = authentifie && Boolean(res.isSuperuser);
        const isStaff = authentifie && Boolean(res.isStaff);
        const emailConnecte =
          res.currentUserId
            ? obtenirEmailUtilisateurDansEspace(wsAvecPlateforme, res.currentUserId)
            : '';
        const attachedCompaniesCount = authentifie
          ? res.attachedCompaniesCount ??
            Object.values(wsAvecPlateforme.companies || {}).filter((c) =>
              Boolean(trouverMembreDansEntreprise(c, res.currentUserId || '', emailConnecte))
            ).length
          : 0;
        const estSuperuserSansDossier = isSuperuser && attachedCompaniesCount === 0;

        if (res.sessionToken) {
          definirContexteApi({
            token: res.sessionToken,
            companyId: estSuperuserSansDossier ? null : wsAvecPlateforme.activeCompanyId,
          });
        } else {
          definirContexteApi({
            companyId: estSuperuserSansDossier ? null : wsAvecPlateforme.activeCompanyId,
          });
        }

        const compActive = wsAvecPlateforme.companies[wsAvecPlateforme.activeCompanyId];
        const userActif =
          (res.currentUserId
            ? trouverMembreDansEntreprise(compActive, res.currentUserId, emailConnecte)
            : undefined) ||
          compActive?.users.find((u) => u.isActive) ||
          compActive?.users[0];

        const roleFinal: TypeRole = authentifie
          ? res.currentUserRole || userActif?.role || 'Employé'
          : 'Employé';
        let routeFinale = nav.route || get().activeRoute;
        let subTabFinal = nav.subTab;

        if (authentifie) {
          if (estSuperuserSansDossier) {
            if (!['admin-plateforme', 'aide', 'profil'].includes(routeFinale)) {
              routeFinale = 'admin-plateforme';
              subTabFinal = null;
            }
          } else if (!peutAccederRoute(roleFinal, routeFinale, isSuperuser)) {
            routeFinale = obtenirRouteParDefautRole(roleFinal, isSuperuser, false);
            subTabFinal = null;
          }
          if (typeof window !== 'undefined') {
            window.location.hash = construireHashNavigation(
              routeFinale,
              estSuperuserSansDossier ? null : wsAvecPlateforme.activeCompanyId,
              subTabFinal
            );
          }
        }

        const uidFinal = authentifie ? res.currentUserId || userActif?.id || '' : '';
        const { workspace: wsFinal, doitSauvegarder: doitSauvegarderLangue } = authentifie
          ? finaliserLangueApresAuthentification(
              wsAvecPlateforme,
              uidFinal,
              estSuperuserSansDossier
            )
          : (() => {
              synchroniserContexteRegional(wsAvecPlateforme, undefined, false);
              return { workspace: wsAvecPlateforme, doitSauvegarder: false };
            })();
        set({
          workspace: wsFinal,
          isAuthenticated: authentifie,
          apiReady: true,
          currentUserId: uidFinal,
          currentUserName: authentifie ? res.currentUserName || userActif?.name || '' : '',
          currentUserRole: roleFinal,
          isSuperuser,
          isStaff,
          attachedCompaniesCount,
          saveError: res.migrationSaveError || null,
          mustChangePassword: authentifie ? Boolean(res.mustChangePassword) : false,
          pendingInvitations: authentifie ? res.pendingInvitations || [] : [],
          readNotificationKeys: authentifie ? res.readNotificationKeys || [] : [],
          pendingPaymentAlerts:
            authentifie && res.pendingPaymentAlerts
              ? res.pendingPaymentAlerts
              : {
                  companyPendingCount: 0,
                  companyVerificationCount: 0,
                  platformPendingCount: 0,
                  platformVerificationCount: 0,
                },
          activeRoute: routeFinale,
          activeSubTab: subTabFinal,
        });
        if (authentifie) {
          if (doitSauvegarderLangue) {
            void serviceDonnees.sauvegarderVersApi(wsFinal);
          }
          if (estSuperuserSansDossier) {
            void get().chargerApercuPlateformeAdmin();
          } else {
            void get().rafraichirMonAbonnement();
          }
          void get().rafraichirMesInvitations();
        } else {
          void get().chargerPlansPublics();
        }
      } catch {
        set({ apiReady: true });
      }
    },

    obtenirEntrepriseActive: () => {
      const ws = get().workspace;
      return ws.companies[ws.activeCompanyId];
    },

    obtenirUtilisateurConnecte: () => {
      const etat = get();
      if (etat.isSuperuser && etat.attachedCompaniesCount === 0) {
        return undefined;
      }
      const comp = etat.obtenirEntrepriseActive();
      const uid = etat.currentUserId;
      const email = obtenirEmailUtilisateurDansEspace(etat.workspace, uid);
      const trouve = trouverMembreDansEntreprise(comp, uid, email);
      if (trouve) return trouve;
      const estSuperuserPlateforme = (etat.workspace.platformSuperusers || []).some(
        (su) => su.id === uid
      );
      if (estSuperuserPlateforme) return undefined;
      return comp?.users.find((u) => u.isActive) || comp?.users[0];
    },

    obtenirConfigPlateforme: (): ConfigPlateforme => {
      return {
        ...CONFIG_PLATEFORME_DEFAUT,
        ...(get().workspace.platform || {}),
      };
    },

    definirRoute: (route, sousOnglet = null) => {
      const etat = get();
      const estSuperuserSansDossier =
        etat.isAuthenticated && etat.isSuperuser && etat.attachedCompaniesCount === 0;
      let routeFinale = route;
      let ongletFinal = sousOnglet;

      if (etat.isAuthenticated) {
        if (estSuperuserSansDossier) {
          if (!['admin-plateforme', 'aide', 'profil'].includes(routeFinale)) {
            routeFinale = 'admin-plateforme';
            ongletFinal = null;
          }
        } else if (!peutAccederRoute(etat.currentUserRole, routeFinale, etat.isSuperuser)) {
          routeFinale = obtenirRouteParDefautRole(etat.currentUserRole, etat.isSuperuser, false);
          ongletFinal = null;
          etat.afficherNotification({
            title: obtenirDictionnaire().notifications.accesNonAutorise,
            description: traduire('notifications.roleRedirigeTableauBord', {
              role: traduire(`roles.${etat.currentUserRole}`, etat.currentUserRole),
            }),
            variant: 'info',
          });
        }
      }

      if (typeof window !== 'undefined') {
        window.location.hash = construireHashNavigation(
          routeFinale,
          estSuperuserSansDossier ? null : etat.workspace.activeCompanyId,
          ongletFinal
        );
      }
      set({ activeRoute: routeFinale, activeSubTab: ongletFinal });
    },

    definirSousOnglet: (onglet) => {
      const etat = get();
      const estSuperuserSansDossier =
        etat.isAuthenticated && etat.isSuperuser && etat.attachedCompaniesCount === 0;
      if (etat.isAuthenticated && typeof window !== 'undefined') {
        window.location.hash = construireHashNavigation(
          etat.activeRoute,
          estSuperuserSansDossier ? null : etat.workspace.activeCompanyId,
          onglet
        );
      }
      set({ activeSubTab: onglet });
    },
    basculerBarreLaterale: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

    basculerModeSombre: () => {
      const ws = get().workspace;
      const suivant: InstantaneEspace = { ...ws, darkMode: !ws.darkMode };
      synchroniserClasseModeSombre(suivant.darkMode);
      set({ workspace: suivant });
      if (get().isAuthenticated) {
        void sauvegarderInstantaneAvecRetour(suivant, ws);
      }
    },

    definirRechercheOuverte: (ouverte) => set({ searchOpen: ouverte }),
    definirAssistantOuvert: (ouvert) => set({ assistantOpen: ouvert }),
    definirDemarrageOuvert: (ouvert) => set({ onboardingOpen: ouvert }),
    definirModaleRapide: (modale) => set({ quickModal: modale }),
    definirJetonFacturePublique: (jeton) => set({ publicInvoiceToken: jeton }),
    definirCompteDetailId: (compteId) => set({ drillDownAccountId: compteId }),

    definirLangueInterface: (langue: CodeLangue) => {
      const etat = get();
      enregistrerPreferenceLangue(langue, !etat.isAuthenticated);
      if (etat.isAuthenticated && !(etat.isSuperuser && etat.attachedCompaniesCount === 0)) {
        const { workspace: wsMaj, modified } = appliquerLangueUtilisateurDansEspace(
          etat.workspace,
          etat.currentUserId,
          langue
        );
        if (modified) {
          set({ workspace: wsMaj });
          void sauvegarderInstantaneAvecRetour(wsMaj, etat.workspace);
        }
      }
    },

    definirRoleUtilisateurActuel: (role, nom) =>
      set((s) => ({
        currentUserRole: role,
        currentUserName:
          nom || (role === 'Comptable externe' ? 'Me Réginald Saint-Cyr (CPA)' : s.currentUserName),
      })),

    changerUtilisateurConnecte: (utilisateurId) => {
      const comp = get().obtenirEntrepriseActive();
      const cible = comp.users.find((u) => u.id === utilisateurId);
      if (!cible) return;
      const maintenant = new Date().toISOString();
      set({
        currentUserId: cible.id,
        currentUserName: cible.name,
        currentUserRole: cible.role,
      });
      modifierEntrepriseActive((c) => ({
        ...c,
        users: c.users.map((u) => (u.id === cible.id ? { ...u, lastLoginAt: maintenant } : u)),
        auditLogs: ajouterJournalAuditScelle(
          c.auditLogs,
          contexte.creerAudit('connexion', 'Session utilisateur', cible.id, cible.name, `Rôle : ${cible.role}`)
        ),
      }));
      get().afficherNotification({
        title: traduire('notifications.sessionOuverte', { nom: cible.name }),
        description: traduire('notifications.roleActifDesc', {
          role: traduire(`roles.${cible.role}`, cible.role),
        }),
        variant: 'info',
      });
    },

    definirModaleDeconnexionOuverte: (ouverte) => set({ logoutModalOpen: ouverte }),
    definirModaleNouvelleEntrepriseOuverte: (ouverte) => set({ newCompanyModalOpen: ouverte }),

    seConnecterEspace: async (utilisateurId) => {
      try {
        const res = await clientApi.connexionRapide(utilisateurId);
        if (!res.ok || !res.workspace) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.connexionApiImpossible,
            description: res.error || obtenirDictionnaire().notifications.verifierDispoServeur,
            variant: 'erreur',
          });
          return;
        }
        const isSuperuser = Boolean(res.isSuperuser);
        const isStaff = Boolean(res.isStaff || res.isSuperuser);
        const attachedCompaniesCount =
          res.attachedCompaniesCount ??
          Object.values(res.workspace.companies || {}).filter((c) =>
            (c.users || []).some((u) => u.id === (res.currentUserId || utilisateurId))
          ).length;
        const estSuperuserSansDossier = isSuperuser && attachedCompaniesCount === 0;
        const comp = res.workspace.companies[res.workspace.activeCompanyId];
        if (res.sessionToken) {
          definirContexteApi({
            token: res.sessionToken,
            companyId: estSuperuserSansDossier ? null : res.workspace.activeCompanyId,
          });
        }
        const nouvelleRoute = estSuperuserSansDossier ? 'admin-plateforme' : 'tableau-de-bord';
        if (typeof window !== 'undefined') {
          window.location.hash = construireHashNavigation(
            nouvelleRoute,
            estSuperuserSansDossier ? null : res.workspace.activeCompanyId
          );
        }
        const uidFinal = res.currentUserId || get().currentUserId;
        const { workspace: wsFinal, doitSauvegarder: doitSauvegarderLangue } =
          finaliserLangueApresAuthentification(res.workspace, uidFinal, estSuperuserSansDossier);
        set({
          workspace: wsFinal,
          isAuthenticated: true,
          viewingPublicLanding: false,
          logoutModalOpen: false,
          currentUserId: uidFinal,
          currentUserName: res.currentUserName || get().currentUserName,
          currentUserRole: res.currentUserRole || get().currentUserRole,
          isSuperuser,
          isStaff,
          attachedCompaniesCount,
          mustChangePassword: Boolean(res.mustChangePassword),
          pendingInvitations: res.pendingInvitations || [],
          activeRoute: nouvelleRoute,
          activeSubTab: null,
        });
        const doitChangerMdp = Boolean(res.mustChangePassword);
        if (!doitChangerMdp) {
          if (doitSauvegarderLangue) {
            void serviceDonnees.sauvegarderVersApi(wsFinal);
          }
          if (estSuperuserSansDossier) {
            void get().chargerApercuPlateformeAdmin();
          } else {
            void get().rafraichirMonAbonnement();
          }
          void get().rafraichirMesInvitations();
        }
        get().afficherNotification({
          title: traduire('notifications.bienvenue', {
            nom: res.currentUserName || get().currentUserName,
          }),
          description: estSuperuserSansDossier
            ? obtenirDictionnaire().notifications.consoleSuperuserActive
            : traduire('notifications.espaceActifApi', {
                nom: comp?.settings.name || 'ClairLivre',
              }),
          variant: 'succes',
        });
      } catch {
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.erreurReseauApi,
          description: obtenirDictionnaire().notifications.impossibleJoindreAuth,
          variant: 'erreur',
        });
      }
    },

    connecterParIdentifiants: async ({ identifier, email, password, twoFactorCode }) => {
      try {
        const res = await clientApi.connexionIdentifiants({
          identifier: identifier ?? email ?? '',
          password,
          twoFactorCode,
        });
        if (res.requires2FA) {
          return {
            ok: false,
            requires2FA: true,
            userPreview: res.userPreview,
            error: res.error,
          };
        }
        if (!res.ok) {
          return {
            ok: false,
            error: res.error || obtenirDictionnaire().notifications.identifiantsInvalides,
            code: res.code,
            email: res.email,
            requiresEmailVerification: Boolean(
              res.requiresEmailVerification || res.code === 'EMAIL_NOT_VERIFIED'
            ),
            retryAfterSeconds: res.retryAfterSeconds,
          };
        }
        const ws =
          res.workspace ||
          (await serviceDonnees.chargerDepuisApi()).workspace ||
          creerEspaceVide(get().workspace.platform);
        const isSuperuser = Boolean(res.isSuperuser);
        const isStaff = Boolean(res.isStaff);
        const attachedCompaniesCount =
          res.attachedCompaniesCount ??
          Object.values(ws.companies || {}).filter((c) =>
            (c.users || []).some((u) => u.id === res.currentUserId)
          ).length;
        const estSuperuserSansDossier = isSuperuser && attachedCompaniesCount === 0;
        const compActive = ws.companies[ws.activeCompanyId];
        const routeCible = estSuperuserSansDossier ? 'admin-plateforme' : 'tableau-de-bord';
        if (estSuperuserSansDossier) {
          definirContexteApi({
            ...(res.sessionToken ? { token: res.sessionToken } : {}),
            companyId: null,
          });
        } else {
          definirContexteApi({
            ...(res.sessionToken ? { token: res.sessionToken } : {}),
            companyId: ws.activeCompanyId,
          });
        }
        if (typeof window !== 'undefined') {
          window.location.hash = construireHashNavigation(
            routeCible,
            estSuperuserSansDossier ? null : ws.activeCompanyId
          );
        }
        const uidFinal = res.currentUserId || get().currentUserId;
        const { workspace: wsFinal, doitSauvegarder: doitSauvegarderLangue } =
          finaliserLangueApresAuthentification(ws, uidFinal, estSuperuserSansDossier);
        set({
          workspace: wsFinal,
          isAuthenticated: true,
          viewingPublicLanding: false,
          logoutModalOpen: false,
          pendingPhoneChallenge: null,
          currentUserId: uidFinal,
          currentUserName: res.currentUserName || get().currentUserName,
          currentUserRole: res.currentUserRole || get().currentUserRole,
          isSuperuser,
          isStaff,
          attachedCompaniesCount,
          mustChangePassword: Boolean(res.mustChangePassword),
          pendingInvitations: res.pendingInvitations || [],
          activeRoute: routeCible,
          activeSubTab: null,
        });
        const doitChangerMdp = Boolean(res.mustChangePassword);
        if (!doitChangerMdp) {
          if (doitSauvegarderLangue) {
            void serviceDonnees.sauvegarderVersApi(wsFinal);
          }
          if (estSuperuserSansDossier) {
            void get().chargerApercuPlateformeAdmin();
          } else {
            void get().rafraichirMonAbonnement();
          }
          void get().rafraichirMesInvitations();
        }
        get().afficherNotification({
          title: traduire('notifications.bienvenue', {
            nom: res.currentUserName || get().currentUserName,
          }),
          description: estSuperuserSansDossier
            ? obtenirDictionnaire().notifications.sessionSuperuserOuverte
            : traduire('notifications.sessionApiOuverte', {
                nom: compActive?.settings.name || 'ClairLivre',
              }),
          variant: 'succes',
        });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.impossibleContacterServeur };
      }
    },

    demanderConnexionTelephone: async ({ phone, countryCode, password }) => {
      try {
        const res = await clientApi.demanderConnexionTelephone({ phone, countryCode, password });
        if (!res.ok || !res.challengeId) {
          return {
            ok: false,
            error: res.error || obtenirDictionnaire().notifications.telOuMdpIncorrect,
            retryAfterSeconds: res.retryAfterSeconds,
          };
        }
        const maintenant = Date.now();
        const expiresIn = res.expiresInSeconds || 300;
        const resendIn = res.resendCooldownSeconds || 60;
        set({
          pendingPhoneChallenge: {
            challengeId: res.challengeId,
            maskedPhone: res.maskedPhone || '••••',
            expiresInSeconds: expiresIn,
            resendCooldownSeconds: resendIn,
            expiresAtMs: maintenant + expiresIn * 1000,
            resendAvailableAtMs: maintenant + resendIn * 1000,
          },
        });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.impossibleContacterServeur };
      }
    },

    verifierOtpTelephone: async ({ code, challengeId }) => {
      const actif = get().pendingPhoneChallenge;
      const cid = challengeId || actif?.challengeId || '';
      if (!cid) {
        return { ok: false, error: obtenirDictionnaire().notifications.aucuneVerifSmsEnCours };
      }
      try {
        const res = await clientApi.verifierOtpTelephone({ challengeId: cid, code });
        if (!res.ok) {
          return {
            ok: false,
            error: res.error || obtenirDictionnaire().notifications.codeVerifInvalide,
            retryAfterSeconds: res.retryAfterSeconds,
          };
        }
        const ws =
          res.workspace ||
          (await serviceDonnees.chargerDepuisApi()).workspace ||
          creerEspaceVide(get().workspace.platform);
        const isSuperuser = Boolean(res.isSuperuser);
        const isStaff = Boolean(res.isStaff);
        const attachedCompaniesCount =
          res.attachedCompaniesCount ??
          Object.values(ws.companies || {}).filter((c) =>
            (c.users || []).some((u) => u.id === res.currentUserId)
          ).length;
        const estSuperuserSansDossier = isSuperuser && attachedCompaniesCount === 0;
        const compActive = ws.companies[ws.activeCompanyId];
        const routeCible = estSuperuserSansDossier ? 'admin-plateforme' : 'tableau-de-bord';
        if (estSuperuserSansDossier) {
          definirContexteApi({
            ...(res.sessionToken ? { token: res.sessionToken } : {}),
            companyId: null,
          });
        } else {
          definirContexteApi({
            ...(res.sessionToken ? { token: res.sessionToken } : {}),
            companyId: ws.activeCompanyId,
          });
        }
        if (typeof window !== 'undefined') {
          window.location.hash = construireHashNavigation(
            routeCible,
            estSuperuserSansDossier ? null : ws.activeCompanyId
          );
        }
        const uidFinal = res.currentUserId || get().currentUserId;
        const { workspace: wsFinal, doitSauvegarder: doitSauvegarderLangue } =
          finaliserLangueApresAuthentification(ws, uidFinal, estSuperuserSansDossier);
        set({
          workspace: wsFinal,
          isAuthenticated: true,
          viewingPublicLanding: false,
          logoutModalOpen: false,
          pendingPhoneChallenge: null,
          currentUserId: uidFinal,
          currentUserName: res.currentUserName || get().currentUserName,
          currentUserRole: res.currentUserRole || get().currentUserRole,
          isSuperuser,
          isStaff,
          attachedCompaniesCount,
          mustChangePassword: Boolean(res.mustChangePassword),
          pendingInvitations: res.pendingInvitations || [],
          activeRoute: routeCible,
          activeSubTab: null,
        });
        if (doitSauvegarderLangue) {
          void serviceDonnees.sauvegarderVersApi(wsFinal);
        }
        if (estSuperuserSansDossier) {
          void get().chargerApercuPlateformeAdmin();
        } else {
          void get().rafraichirMonAbonnement();
        }
        void get().rafraichirMesInvitations();
        get().afficherNotification({
          title: traduire('notifications.bienvenue', {
            nom: res.currentUserName || get().currentUserName,
          }),
          description: estSuperuserSansDossier
            ? obtenirDictionnaire().notifications.connexionSmsSuperuser
            : traduire('notifications.connexionSmsValidee', {
                nom: compActive?.settings.name || 'ClairLivre',
              }),
          variant: 'succes',
        });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauVerifSms };
      }
    },

    renvoyerOtpTelephone: async () => {
      const actif = get().pendingPhoneChallenge;
      if (!actif) {
        return { ok: false, error: obtenirDictionnaire().notifications.aucuneVerifSmsActive };
      }
      try {
        const res = await clientApi.renvoyerOtpTelephone({ challengeId: actif.challengeId });
        if (!res.ok || !res.challengeId) {
          return {
            ok: false,
            error: res.error || obtenirDictionnaire().notifications.impossibleRenvoyerSms,
            retryAfterSeconds: res.retryAfterSeconds,
          };
        }
        const maintenant = Date.now();
        const expiresIn = res.expiresInSeconds || 300;
        const resendIn = res.resendCooldownSeconds || 60;
        set({
          pendingPhoneChallenge: {
            challengeId: res.challengeId,
            maskedPhone: res.maskedPhone || actif.maskedPhone,
            expiresInSeconds: expiresIn,
            resendCooldownSeconds: resendIn,
            expiresAtMs: maintenant + expiresIn * 1000,
            resendAvailableAtMs: maintenant + resendIn * 1000,
          },
        });
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.nouveauCodeSmsEnvoye,
          description: traduire('notifications.verifiezSmsAu', {
            masked: res.maskedPhone || actif.maskedPhone,
          }),
          variant: 'info',
        });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauRenvoiSms };
      }
    },

    annulerDefiOtpTelephone: () => set({ pendingPhoneChallenge: null }),

    demanderVerificationTelephoneProfil: async ({ phone, countryCode }) => {
      try {
        const res = await clientApi.demanderOtpVerificationTelephoneProfil({ phone, countryCode });
        if (res.workspace) {
          set({ workspace: res.workspace });
        }
        if (!res.ok || !res.challengeId) {
          return {
            ok: false,
            error: res.error || obtenirDictionnaire().notifications.impossibleEnvoyerSms,
            retryAfterSeconds: res.retryAfterSeconds,
          };
        }
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.codeSmsVerifEnvoye,
          description: traduire('notifications.saisissezCodeRecuAu', {
            masked: res.maskedPhone || '',
          }),
          variant: 'info',
        });
        return {
          ok: true,
          challengeId: res.challengeId,
          maskedPhone: res.maskedPhone,
          phoneE164: res.phoneE164,
          expiresInSeconds: res.expiresInSeconds || 300,
          resendCooldownSeconds: res.resendCooldownSeconds || 60,
        };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauDemandeSms };
      }
    },

    confirmerVerificationTelephoneProfil: async ({ challengeId, code }) => {
      try {
        const res = await clientApi.verifierOtpTelephoneProfil({ challengeId, code });
        if (!res.ok) {
          return {
            ok: false,
            error: res.error || obtenirDictionnaire().notifications.codeVerifInvalide,
          };
        }
        if (res.workspace) {
          set({ workspace: res.workspace });
        }
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.telVerifieTitre,
          description: obtenirDictionnaire().notifications.telVerifieDesc,
          variant: 'succes',
        });
        return {
          ok: true,
          phoneE164: res.phoneE164,
          phoneVerifiedAt: res.phoneVerifiedAt,
        };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauValidationSms };
      }
    },

    inscrireNouvelEspace: async (parametres) => {
      try {
        const res = await clientApi.inscriptionEspace(parametres);
        if (!res.ok) {
          return {
            ok: false,
            error: res.error || obtenirDictionnaire().notifications.impossibleCreerEspace,
          };
        }
        if (res.requiresEmailVerification || res.status === 'email_verification_required') {
          const emailCible = res.email || parametres.email.trim().toLowerCase();
          get().afficherNotification({
            title: 'Confirmez votre adresse e-mail',
            description:
              res.message ||
              `Un lien de confirmation a été envoyé à ${emailCible}.`,
            variant: 'info',
          });
          return {
            ok: true,
            requiresEmailVerification: true,
            email: emailCible,
            emailSent: res.emailSent,
            message: res.message,
            resendCooldownSeconds: res.resendCooldownSeconds,
            devVerificationUrl: res.devVerificationUrl,
            subscriptionStatus: res.subscription?.status,
          };
        }
        const ws =
          res.workspace ||
          (await serviceDonnees.chargerDepuisApi()).workspace ||
          creerEspaceVide(get().workspace.platform);
        const statutSub = res.subscription?.status || ws.companies[ws.activeCompanyId]?.subscription?.status;
        const attentePaiement = Boolean(res.payment) || statutSub === 'en_attente_paiement';
        const routeCible = attentePaiement ? 'abonnement' : 'tableau-de-bord';
        definirContexteApi({
          ...(res.sessionToken ? { token: res.sessionToken } : {}),
          companyId: ws.activeCompanyId,
        });
        if (typeof window !== 'undefined') {
          window.location.hash = construireHashNavigation(routeCible, ws.activeCompanyId);
        }
        const uidFinal = res.currentUserId || get().currentUserId;
        const { workspace: wsFinal, doitSauvegarder: doitSauvegarderLangue } =
          finaliserLangueApresAuthentification(ws, uidFinal, false);
        set({
          workspace: wsFinal,
          isAuthenticated: true,
          viewingPublicLanding: false,
          logoutModalOpen: false,
          currentUserId: uidFinal,
          currentUserName: res.currentUserName || parametres.fullName,
          currentUserRole: res.currentUserRole || 'Propriétaire',
          attachedCompaniesCount: res.attachedCompaniesCount ?? 1,
          mustChangePassword: Boolean(res.mustChangePassword),
          pendingInvitations: res.pendingInvitations || [],
          activeRoute: routeCible,
          activeSubTab: null,
          onboardingOpen: !attentePaiement,
        });
        if (doitSauvegarderLangue) {
          void serviceDonnees.sauvegarderVersApi(wsFinal);
        }
        void get().rafraichirMonAbonnement();
        void get().rafraichirMesInvitations();
        const notifDict = obtenirDictionnaire().notifications;
        const libellePlan =
          parametres.planCode === 'gratuit_limite' || parametres.planTier === 'gratuit_limite'
            ? notifDict.planGratuitLib
            : parametres.modality === 'achat' || parametres.planTier === 'pro'
              ? notifDict.planProPaiementAttente
              : notifDict.planProEssai30j;
        const rappelTel = parametres.phone?.trim() ? notifDict.rappelTelProfil : '';
        get().afficherNotification({
          title: traduire('notifications.espaceCreeTitre', { nom: parametres.companyName }),
          description: attentePaiement
            ? notifDict.finalisezPaiementPro
            : traduire('notifications.espaceCreeApiDesc', { plan: libellePlan, rappel: rappelTel }),
          variant: attentePaiement ? 'info' : 'succes',
        });
        return { ok: true, requiresPayment: attentePaiement, subscriptionStatus: statutSub };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauCreationCompte };
      }
    },

    accepterInvitation: async (parametres) => {
      try {
        const res = await clientApi.accepterInvitation(parametres);
        if (!res.ok) {
          return {
            ok: false,
            error: res.error || obtenirDictionnaire().notifications.impossibleValiderInvitation,
          };
        }
        const ws =
          res.workspace ||
          (await serviceDonnees.chargerDepuisApi()).workspace ||
          creerEspaceVide(get().workspace.platform);
        const comp = ws.companies[ws.activeCompanyId];
        const uid = res.currentUserId || get().currentUserId;
        const attachedCount =
          res.attachedCompaniesCount ??
          Object.values(ws.companies || {}).filter((c) =>
            (c.users || []).some((u) => u.id === uid && u.isActive)
          ).length;
        definirContexteApi({
          ...(res.sessionToken ? { token: res.sessionToken } : {}),
          companyId: ws.activeCompanyId,
        });
        if (typeof window !== 'undefined') {
          window.location.hash = construireHashNavigation('tableau-de-bord', ws.activeCompanyId);
        }
        const { workspace: wsFinal, doitSauvegarder: doitSauvegarderLangue } =
          finaliserLangueApresAuthentification(ws, uid, false);
        set({
          workspace: wsFinal,
          isAuthenticated: true,
          viewingPublicLanding: false,
          logoutModalOpen: false,
          currentUserId: uid,
          currentUserName:
            res.currentUserName || parametres.fullName || parametres.email || parametres.codeOrEmail,
          currentUserRole: res.currentUserRole || get().currentUserRole,
          isSuperuser: Boolean(res.isSuperuser),
          isStaff: Boolean(res.isStaff),
          attachedCompaniesCount: attachedCount,
          mustChangePassword: Boolean(res.mustChangePassword),
          pendingInvitations: res.pendingInvitations || [],
          activeRoute: 'tableau-de-bord',
          activeSubTab: null,
        });
        if (doitSauvegarderLangue) {
          void serviceDonnees.sauvegarderVersApi(wsFinal);
        }
        void get().rafraichirMonAbonnement();
        void get().rafraichirMesInvitations();
        const rappelTel = parametres.phone?.trim()
          ? obtenirDictionnaire().notifications.rappelTelProfil
          : '';
        const roleTrad = res.currentUserRole
          ? traduire(`roles.${res.currentUserRole}`, res.currentUserRole)
          : '';
        get().afficherNotification({
          title: traduire('notifications.invitationAccepteeTitre', {
            nom: comp?.settings.name || 'ClairLivre',
          }),
          description: traduire('notifications.accesRoleActiveApi', {
            role: roleTrad,
            rappel: rappelTel,
          }),
          variant: 'succes',
        });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauValidationInv };
      }
    },

    connecterAvecGoogle: async (parametres) => {
      try {
        const res = await clientApi.connexionGoogle(parametres);
        if (res.status === 'onboarding_required') {
          return {
            ok: true,
            status: 'onboarding_required',
            email: res.email,
            name: res.name,
            googleSub: res.googleSub,
            googleIdToken: res.googleIdToken,
          };
        }
        if (!res.ok) {
          return {
            ok: false,
            error: res.error || obtenirDictionnaire().notifications.connexionGoogleImpossible,
            code: res.code,
            invitedEmail: res.invitedEmail,
            googleEmail: res.googleEmail,
          };
        }
        const ws =
          res.workspace ||
          (await serviceDonnees.chargerDepuisApi()).workspace ||
          creerEspaceVide(get().workspace.platform);
        const isSuperuser = Boolean(res.isSuperuser);
        const isStaff = Boolean(res.isStaff);
        const attachedCompaniesCount =
          res.attachedCompaniesCount ??
          Object.values(ws.companies || {}).filter((c) =>
            (c.users || []).some((u) => u.id === res.currentUserId)
          ).length;
        const estSuperuserSansDossier = isSuperuser && attachedCompaniesCount === 0;
        const comp = ws.companies[ws.activeCompanyId];
        const statutSub = res.subscription?.status || comp?.subscription?.status;
        const attentePaiement =
          res.mode === 'created' && (Boolean(res.payment) || statutSub === 'en_attente_paiement');
        const routeCible = estSuperuserSansDossier
          ? 'admin-plateforme'
          : attentePaiement
            ? 'abonnement'
            : 'tableau-de-bord';
        if (estSuperuserSansDossier) {
          definirContexteApi({
            ...(res.sessionToken ? { token: res.sessionToken } : {}),
            companyId: null,
          });
        } else {
          definirContexteApi({
            ...(res.sessionToken ? { token: res.sessionToken } : {}),
            companyId: ws.activeCompanyId,
          });
        }
        if (typeof window !== 'undefined') {
          window.location.hash = construireHashNavigation(
            routeCible,
            estSuperuserSansDossier ? null : ws.activeCompanyId
          );
        }
        const uidFinal = res.currentUserId || get().currentUserId;
        const { workspace: wsFinal, doitSauvegarder: doitSauvegarderLangue } =
          finaliserLangueApresAuthentification(ws, uidFinal, estSuperuserSansDossier);
        set({
          workspace: wsFinal,
          isAuthenticated: true,
          viewingPublicLanding: false,
          logoutModalOpen: false,
          currentUserId: uidFinal,
          currentUserName: res.currentUserName || parametres.fullName || get().currentUserName,
          currentUserRole: res.currentUserRole || get().currentUserRole,
          isSuperuser,
          isStaff,
          attachedCompaniesCount,
          mustChangePassword: Boolean(res.mustChangePassword),
          pendingInvitations: res.pendingInvitations || [],
          activeRoute: routeCible,
          activeSubTab: null,
          ...(res.mode === 'created' && !attentePaiement ? { onboardingOpen: true } : {}),
        });
        if (doitSauvegarderLangue) {
          void serviceDonnees.sauvegarderVersApi(wsFinal);
        }
        if (estSuperuserSansDossier) {
          void get().chargerApercuPlateformeAdmin();
        } else {
          void get().rafraichirMonAbonnement();
        }
        void get().rafraichirMesInvitations();
        const notifDict = obtenirDictionnaire().notifications;
        const rappelTel =
          (res.mode === 'created' || res.mode === 'invitation') && parametres.phone?.trim()
            ? notifDict.rappelTelGoogle
            : '';
        get().afficherNotification({
          title: traduire('notifications.connecteGoogleTitre', {
            email: res.email || parametres.email || '',
          }),
          description: estSuperuserSansDossier
            ? notifDict.sessionSuperuserOuverte
            : attentePaiement
              ? notifDict.finalisezPaiementPro
              : traduire('notifications.dossierActifGoogle', {
                  nom: comp?.settings.name || 'ClairLivre',
                  rappel: rappelTel,
                }),
          variant: attentePaiement ? 'info' : 'succes',
        });
        return {
          ok: true,
          status: 'authenticated',
          mode: res.mode,
          requiresPayment: attentePaiement,
        };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauGoogle };
      }
    },

    chargerPlansPublics: async () => {
      try {
        const res = await clientApi.obtenirPlansAbonnement();
        if (res.ok && res.plans.length > 0) {
          set((s) => ({
            workspace: { ...s.workspace, plans: res.plans },
          }));
          return res.plans;
        }
      } catch {
        // Fallback catalogue actuel
      }
      return obtenirCataloguePlans(get().workspace.plans);
    },

    rafraichirMonAbonnement: async () => {
      if (get().mustChangePassword) return null;
      try {
        const res = await clientApi.chargerMonAbonnement();
        if (res.ok) {
          set((s) => {
            const comp = s.workspace.companies[s.workspace.activeCompanyId];
            if (!comp) return { subscriptionSummary: res };
            const compMaj = {
              ...comp,
              ...(res.subscription ? { subscription: res.subscription } : {}),
              payments: res.payments || comp.payments || [],
              subscriptionHistory: res.history || comp.subscriptionHistory || [],
            };
            return {
              subscriptionSummary: res,
              workspace: {
                ...s.workspace,
                plans: res.plans && res.plans.length > 0 ? res.plans : s.workspace.plans,
                companies: {
                  ...s.workspace.companies,
                  [s.workspace.activeCompanyId]: compMaj,
                },
              },
            };
          });
          return res;
        }
      } catch {
        // Ignorer en cas d'erreur réseau transitoire
      }
      return null;
    },

    rafraichirMesInvitations: async () => {
      if (!get().isAuthenticated) {
        set({
          pendingInvitations: [],
          readNotificationKeys: [],
          pendingPaymentAlerts: {
            companyPendingCount: 0,
            companyVerificationCount: 0,
            platformPendingCount: 0,
            platformVerificationCount: 0,
          },
        });
        return [];
      }
      if (get().mustChangePassword) {
        return get().pendingInvitations;
      }
      void get().rafraichirNotificationsServeur();
      try {
        const res = await clientApi.chargerMesInvitations();
        if (res.ok) {
          set({ pendingInvitations: res.invitations });
          return res.invitations;
        }
      } catch {
        // Ignorer erreur transitoire
      }
      return get().pendingInvitations;
    },

    rafraichirNotificationsServeur: async () => {
      if (!get().isAuthenticated) {
        set({
          readNotificationKeys: [],
          pendingPaymentAlerts: {
            companyPendingCount: 0,
            companyVerificationCount: 0,
            platformPendingCount: 0,
            platformVerificationCount: 0,
          },
        });
        return;
      }
      if (get().mustChangePassword) return;
      try {
        const res = await clientApi.chargerEtatNotificationsServeur();
        if (res.ok) {
          set({
            readNotificationKeys: res.readNotificationKeys,
            pendingPaymentAlerts: res.pendingPaymentAlerts,
          });
        }
      } catch {
        // Ignorer erreur transitoire
      }
    },

    marquerNotificationsLues: async (keys, action = 'lire') => {
      if (!get().isAuthenticated) {
        return { ok: false, error: 'Authentification requise.' };
      }
      const clesPropres = Array.from(
        new Set(keys.map((k) => k.trim().toLowerCase()).filter(Boolean))
      );
      if (clesPropres.length === 0) return { ok: true };

      const precedent = get().readNotificationKeys;
      const optimiste =
        action === 'non_lu'
          ? precedent.filter((k) => !clesPropres.includes(k))
          : Array.from(new Set([...clesPropres, ...precedent]));
      set({ readNotificationKeys: optimiste });

      const res = await clientApi.marquerNotificationsLuesServeur(clesPropres, action);
      if (!res.ok) {
        set({ readNotificationKeys: precedent });
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.actionImpossible,
          description: res.error || obtenirDictionnaire().notifications.veuillezReessayer,
          variant: 'erreur',
        });
        return { ok: false, error: res.error };
      }
      if (res.readNotificationKeys) {
        set({ readNotificationKeys: res.readNotificationKeys });
      }
      return { ok: true };
    },

    repondreInvitation: async (identifiant, action) => {
      try {
        const res = await clientApi.repondreInvitationServeur(identifiant, action);
        if (!res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.actionInvitationImpossible,
            description: res.error || obtenirDictionnaire().notifications.veuillezReessayer,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        const ws = res.workspace || get().workspace;
        if (action === 'accepter' && res.companyId) {
          definirContexteApi({ companyId: res.companyId });
          if (typeof window !== 'undefined') {
            window.location.hash = construireHashNavigation('tableau-de-bord', res.companyId);
          }
          const wsMaj = { ...ws, activeCompanyId: res.companyId! };
          synchroniserContexteRegional(wsMaj, get().currentUserId, true);
          set((s) => ({
            workspace: wsMaj,
            activeRoute: 'tableau-de-bord',
            activeSubTab: null,
            drillDownAccountId: null,
            publicInvoiceToken: null,
            companySwitchCount: s.companySwitchCount + 1,
            currentUserRole: res.currentUserRole || res.role || s.currentUserRole,
            attachedCompaniesCount:
              res.attachedCompaniesCount ?? Math.max(1, s.attachedCompaniesCount),
            pendingInvitations:
              res.pendingInvitations ??
              s.pendingInvitations.filter(
                (i) => i.id !== identifiant && i.code.toUpperCase() !== identifiant.toUpperCase()
              ),
          }));
          void get().rafraichirMonAbonnement();
          const roleBrut = res.currentUserRole || res.role || '';
          get().afficherNotification({
            title: traduire('notifications.invitationAccepteeEntreprise', {
              nom: res.companyName || obtenirDictionnaire().cadre.entrepriseParDefaut,
            }),
            description: traduire('notifications.invitationRejointeDesc', {
              role: roleBrut ? traduire(`roles.${roleBrut}`, roleBrut) : '',
            }),
            variant: 'succes',
          });
        } else {
          set((s) => ({
            workspace: ws,
            pendingInvitations:
              res.pendingInvitations ??
              s.pendingInvitations.filter(
                (i) => i.id !== identifiant && i.code.toUpperCase() !== identifiant.toUpperCase()
              ),
          }));
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.invitationRefusee,
            variant: 'info',
          });
        }
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauReponseInv };
      }
    },

    changerForfaitOuFrequence: async (parametres) => {
      try {
        const res = await clientApi.changerAbonnement(parametres);
        if (!res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.modifAboRefusee,
            description: res.error || obtenirDictionnaire().notifications.actionImpossible,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        if (res.workspace) {
          set({ workspace: res.workspace });
        }
        await get().rafraichirMonAbonnement();
        get().afficherNotification({
          title: res.requiresPayment
            ? obtenirDictionnaire().notifications.paiementRequisActivation
            : obtenirDictionnaire().notifications.aboMisAJour,
          description: res.requiresPayment
            ? traduire('notifications.txEnAttenteConfirm', {
                ref: res.payment?.transactionReference || '',
              })
            : traduire('notifications.forfaitActuelDesc', {
                plan: res.subscription?.planNameSnapshot || parametres.planCode,
              }),
          variant: res.requiresPayment ? 'info' : 'succes',
        });
        return { ok: true, requiresPayment: res.requiresPayment, payment: res.payment };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauChangementForfait };
      }
    },

    basculerRenouvellementAuto: async (cancel) => {
      try {
        const res = await clientApi.annulerRenouvellementAbonnement(cancel);
        if (!res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.majRenouvellementImpossible,
            description: res.error,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        if (res.workspace) {
          set({ workspace: res.workspace });
        }
        await get().rafraichirMonAbonnement();
        get().afficherNotification({
          title: cancel
            ? obtenirDictionnaire().notifications.renouvAutoAnnule
            : obtenirDictionnaire().notifications.renouvAutoReactive,
          description: cancel
            ? obtenirDictionnaire().notifications.accesMaintenuFinPeriode
            : obtenirDictionnaire().notifications.aboRenouveleProchaineEch,
          variant: 'info',
        });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    initierPaiementAbonnementAction: async (parametres) => {
      try {
        const res = await clientApi.initierPaiementAbonnement(parametres);
        if (!res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.initiationPaiementImpossible,
            description: res.error,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        if (res.workspace) {
          set({ workspace: res.workspace });
        }
        await get().rafraichirMonAbonnement();
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.sessionPaiementCreee,
          description: traduire('notifications.refPaiement', {
            ref: res.payment?.transactionReference || '',
          }),
          variant: 'info',
        });
        return { ok: true, payment: res.payment };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    soumettrePreuvePaiementAction: async (parametres) => {
      try {
        const res = await clientApi.soumettrePreuvePaiement(parametres);
        if (!res.ok) {
          get().afficherNotification({
            title: 'Soumission de preuve refusée',
            description: res.error || obtenirDictionnaire().notifications.actionImpossible,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        if (res.workspace) {
          set({ workspace: res.workspace });
        }
        await get().rafraichirMonAbonnement();
        void get().rafraichirNotificationsServeur();
        get().afficherNotification({
          title: 'Preuve de paiement transmise',
          description: `La référence ${parametres.proofReference} a été enregistrée pour vérification (${parametres.transactionReference}).`,
          variant: 'succes',
        });
        return { ok: true, payment: res.payment };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    annulerChangementAbonnementAction: async (parametres) => {
      try {
        const res = await clientApi.annulerChangementAbonnement({
          ...parametres,
          companyId: get().workspace.activeCompanyId || undefined,
        });
        if (!res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().abonnementPage.annulerDemandeErreurTitre,
            description: res.error || obtenirDictionnaire().notifications.actionImpossible,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        if (res.workspace) {
          set({ workspace: res.workspace });
        }
        await get().rafraichirMonAbonnement();
        void get().rafraichirNotificationsServeur();
        get().afficherNotification({
          title: obtenirDictionnaire().abonnementPage.annulerDemandeSuccesTitre,
          description: obtenirDictionnaire().abonnementPage.annulerDemandeSuccesDesc,
          variant: 'info',
        });
        return { ok: true, cancelledCount: res.cancelledCount };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    validerPaiementAdminAction: async (parametres) => {
      try {
        const res = await clientApi.validerPaiementAdmin(parametres);
        if (!res.ok) {
          get().afficherNotification({
            title: 'Validation refusée',
            description: res.error || obtenirDictionnaire().notifications.actionImpossible,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        if (res.workspace) {
          set({ workspace: res.workspace });
        }
        if (get().isSuperuser) {
          await get().chargerApercuPlateformeAdmin();
        }
        if (get().workspace.activeCompanyId) {
          await get().rafraichirMonAbonnement();
        }
        void get().rafraichirNotificationsServeur();
        const apDict = obtenirDictionnaire().adminPlateformePage;
        get().afficherNotification({
          title:
            parametres.outcome === 'REUSSI'
              ? apDict.notifPaiementValide
              : parametres.outcome === 'REMBOURSE'
                ? apDict.notifPaiementRembourse
                : apDict.notifPaiementRefuse,
          description: parametres.transactionReference,
          variant: parametres.outcome === 'REUSSI' ? 'succes' : 'info',
        });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    confirmerPaiementDevAction: async (parametres) => {
      try {
        const res = await clientApi.confirmerPaiementDev(parametres);
        if (!res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.confirmRefusee,
            description: res.error,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        if (res.workspace) {
          set({ workspace: res.workspace });
        }
        await get().rafraichirMonAbonnement();
        const notifDict = obtenirDictionnaire().notifications;
        get().afficherNotification({
          title:
            parametres.outcome === 'REUSSI'
              ? notifDict.paiementConfirmePro
              : notifDict.paiementMarqueEchec,
          description:
            parametres.outcome === 'REUSSI'
              ? notifDict.toutesFonctionsProActives
              : notifDict.aboPayantNonActive,
          variant: parametres.outcome === 'REUSSI' ? 'succes' : 'erreur',
        });
        return { ok: true, payment: res.payment };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    mettreAJourTarifPlanAction: async (code, partiel) => {
      try {
        const res = await clientApi.mettreAJourPlanAdmin(code, partiel);
        if (!res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.majTarifRefusee,
            description: res.error,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        if (res.workspace) {
          set({ workspace: res.workspace });
        } else if (res.plans) {
          set((s) => ({ workspace: { ...s.workspace, plans: res.plans! } }));
        }
        if (get().isSuperuser && get().attachedCompaniesCount === 0) {
          await get().chargerApercuPlateformeAdmin();
        } else {
          await get().rafraichirMonAbonnement();
          if (get().platformAdminOverview) {
            void get().chargerApercuPlateformeAdmin();
          }
        }
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.tarifForfaitEnregistre,
          description: obtenirDictionnaire().notifications.nouveauxMontantsAppliques,
          variant: 'succes',
        });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    definirMotDePasse: async ({ currentPassword, newPassword, revokeOtherSessions }) => {
      const etaitMdpTempObligatoire = get().mustChangePassword;
      try {
        const res = await clientApi.definirMotDePasse({
          currentPassword,
          newPassword,
          revokeOtherSessions,
        });
        if (!res.ok) {
          return {
            ok: false,
            error: res.error || obtenirDictionnaire().notifications.impossibleMajMdp,
          };
        }
        if (res.workspace) {
          const { snapshot } = migrerInstantaneEspace(res.workspace);
          set({ workspace: snapshot, mustChangePassword: false });
        } else {
          const uid = get().currentUserId;
          const maintenant = res.passwordUpdatedAt || new Date().toISOString();
          set((s) => ({
            mustChangePassword: false,
            workspace: {
              ...s.workspace,
              platformSuperusers: (s.workspace.platformSuperusers || []).map((su) =>
                su.id === uid
                  ? { ...su, hasUsablePassword: true, mustChangePassword: false, passwordUpdatedAt: maintenant }
                  : su
              ),
            },
          }));
          if (!(get().isSuperuser && get().attachedCompaniesCount === 0)) {
            modifierEntrepriseActive((c) => ({
              ...c,
              users: c.users.map((u) =>
                u.id === uid
                  ? { ...u, hasUsablePassword: true, mustChangePassword: false, passwordUpdatedAt: maintenant }
                  : u
              ),
            }));
          }
        }
        if (etaitMdpTempObligatoire) {
          const estSuperuserSansDossier = get().isSuperuser && get().attachedCompaniesCount === 0;
          if (estSuperuserSansDossier) {
            void get().chargerApercuPlateformeAdmin();
          } else {
            void get().rafraichirMonAbonnement();
          }
          void get().rafraichirMesInvitations();
        }
        const notifDict = obtenirDictionnaire().notifications;
        get().afficherNotification({
          title: notifDict.mdpEnregistre,
          description: revokeOtherSessions
            ? notifDict.mdpMajDeconnecteAutres
            : notifDict.mdpConnexionLocaleActif,
          variant: 'succes',
        });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauMajMdp };
      }
    },

    demanderReinitialisationMotDePasse: async (parametres) => {
      try {
        const res = await clientApi.demanderReinitialisationMotDePasse(parametres);
        if (!res.ok) {
          return {
            ok: false,
            error: res.error || obtenirDictionnaire().notifications.impossibleEnvoyerReset,
            retryAfterSeconds: res.retryAfterSeconds,
          };
        }
        return {
          ok: true,
          challengeId: res.challengeId,
          channel: res.channel || 'email',
          expiresInSeconds: res.expiresInSeconds || 900,
          resendCooldownSeconds: res.resendCooldownSeconds || 60,
          message: res.message,
        };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauDemandeReset };
      }
    },

    renvoyerCodeReinitialisationMotDePasse: async ({ challengeId }) => {
      try {
        const res = await clientApi.renvoyerReinitialisationMotDePasse({ challengeId });
        if (!res.ok) {
          return {
            ok: false,
            error: res.error || obtenirDictionnaire().notifications.impossibleRenvoyerCode,
            retryAfterSeconds: res.retryAfterSeconds,
          };
        }
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.nouveauCodeEnvoye,
          description: obtenirDictionnaire().notifications.verifiezBoiteOuSms,
          variant: 'info',
        });
        return {
          ok: true,
          challengeId: res.challengeId,
          channel: res.channel,
          expiresInSeconds: res.expiresInSeconds || 900,
          resendCooldownSeconds: res.resendCooldownSeconds || 60,
        };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauRenvoiCode };
      }
    },

    confirmerReinitialisationMotDePasse: async (parametres) => {
      try {
        const res = await clientApi.reinitialiserMotDePasse(parametres);
        if (!res.ok) {
          return {
            ok: false,
            error: res.error || obtenirDictionnaire().notifications.impossibleResetMdp,
          };
        }
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.mdpReinitialise,
          description: res.message || obtenirDictionnaire().notifications.connectezVousNouveauMdp,
          variant: 'succes',
        });
        return { ok: true, message: res.message };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauReset };
      }
    },

    creerMembreDirectServeur: async (parametres) => {
      try {
        const res = await clientApi.creerMembreDirectServeur(parametres);
        if (!res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.creationMembreRefusee,
            description: res.error,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        if (res.workspace) {
          const { snapshot } = migrerInstantaneEspace(res.workspace);
          set({ workspace: snapshot });
        }
        get().afficherNotification({
          title: traduire('notifications.membreCree', { nom: parametres.fullName.trim() }),
          description:
            parametres.mustChangePassword !== false
              ? obtenirDictionnaire().notifications.renouvellementMdpExige
              : obtenirDictionnaire().notifications.accesActiveMdpDefini,
          variant: 'succes',
        });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauCreationMembre };
      }
    },

    reinitialiserMotDePasseMembre: async (membreId, parametres) => {
      try {
        const res = await clientApi.reinitialiserMotDePasseMembreServeur(membreId, parametres);
        if (!res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.actionMdpRefusee,
            description: res.error,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        if (res.workspace) {
          const { snapshot } = migrerInstantaneEspace(res.workspace);
          set({ workspace: snapshot });
        }
        const notifDict = obtenirDictionnaire().notifications;
        get().afficherNotification({
          title:
            parametres.mode === 'send_reset'
              ? notifDict.codeResetEnvoye
              : notifDict.mdpTempEnregistre,
          description: res.message,
          variant: 'succes',
        });
        return { ok: true, message: res.message };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauOperation };
      }
    },

    chargerApercuPlateformeAdmin: async () => {
      if (get().mustChangePassword) return null;
      set({ platformAdminLoading: true });
      try {
        const res = await clientApi.obtenirApercuPlateformeAdmin();
        if (!res.ok || !res.data) {
          set({ platformAdminLoading: false });
          return null;
        }
        const apercu = res.data;
        set((s) => ({
          platformAdminLoading: false,
          platformAdminOverview: apercu,
          workspace: {
            ...s.workspace,
            platform: { ...CONFIG_PLATEFORME_DEFAUT, ...(s.workspace.platform || {}), ...(apercu.platform || {}) },
            plans: apercu.plans?.length ? apercu.plans : s.workspace.plans,
          },
        }));
        return apercu;
      } catch {
        set({ platformAdminLoading: false });
        return null;
      }
    },

    majAbonnementEntreprisePlateforme: async (companyId, payload) => {
      try {
        const res = await clientApi.majAbonnementEntreprisePlateformeAdmin(companyId, payload);
        if (!res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.majAboEntRefusee,
            description: res.error,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.aboEntMisAJour,
          description: res.company
            ? `${res.company.name} · ${res.company.subscription?.planNameSnapshot || ''} (${res.company.subscription?.status || ''})`
            : obtenirDictionnaire().notifications.modifsEnregistrees,
          variant: 'succes',
        });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    majUtilisateurPlateforme: async (userId, payload) => {
      try {
        const res = await clientApi.majUtilisateurPlateformeAdmin(userId, payload);
        if (!res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.modifCompteRefusee,
            description: res.error,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.compteUserMisAJour,
          description: res.user
            ? `${res.user.fullName} (${res.user.email})`
            : obtenirDictionnaire().notifications.modifsEnregistrees,
          variant: 'succes',
        });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    reinitialiserMotDePasseUtilisateurPlateforme: async (userId, parametres) => {
      try {
        const res = await clientApi.reinitialiserMotDePasseUtilisateurPlateformeAdmin(userId, parametres);
        if (!res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.actionMdpRefusee,
            description: res.error,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        const notifDict = obtenirDictionnaire().notifications;
        get().afficherNotification({
          title:
            parametres.mode === 'send_reset'
              ? notifDict.codeResetEnvoye
              : notifDict.mdpTempEnregistre,
          description: res.message,
          variant: 'succes',
        });
        return { ok: true, message: res.message };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseauOperation };
      }
    },

    majProfilSuperuserPlateforme: async (payload) => {
      try {
        const res = await clientApi.majProfilSuperuserPlateforme(payload);
        if (!res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.majProfilRefusee,
            description: res.error,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        set((s) => {
          if (res.workspace) {
            return {
              workspace: res.workspace,
              ...(res.superuser?.name ? { currentUserName: res.superuser.name } : {}),
            };
          }
          if (!res.superuser) {
            return {};
          }
          const suMaj = res.superuser;
          const listeActuelle = s.workspace.platformSuperusers || [];
          const existe = listeActuelle.some((u) => u.id === suMaj.id);
          const avatarDansReponse = Object.prototype.hasOwnProperty.call(suMaj, 'avatarDataUrl');
          const avatarModifie = Object.prototype.hasOwnProperty.call(payload, 'avatarDataUrl');
          const nextSuperusers = existe
            ? listeActuelle.map((u) =>
                u.id === suMaj.id
                  ? {
                      ...u,
                      ...suMaj,
                      avatarDataUrl: avatarDansReponse
                        ? suMaj.avatarDataUrl || undefined
                        : avatarModifie
                          ? undefined
                          : u.avatarDataUrl,
                      jobTitle: suMaj.jobTitle || undefined,
                      bio: suMaj.bio || undefined,
                    }
                  : u
              )
            : [...listeActuelle, suMaj];
          const nextCompanies = { ...s.workspace.companies };
          for (const [cid, comp] of Object.entries(nextCompanies)) {
            if (!comp || !Array.isArray(comp.users)) continue;
            const touche = comp.users.some((u) => u.id === suMaj.id);
            if (!touche) continue;
            nextCompanies[cid] = {
              ...comp,
              users: comp.users.map((u) =>
                u.id === suMaj.id
                  ? {
                      ...u,
                      ...(suMaj.name ? { name: suMaj.name } : {}),
                      avatarDataUrl: avatarDansReponse
                        ? suMaj.avatarDataUrl || undefined
                        : avatarModifie
                          ? undefined
                          : u.avatarDataUrl,
                      jobTitle: suMaj.jobTitle || undefined,
                      bio: suMaj.bio || undefined,
                    }
                  : u
              ),
            };
          }
          return {
            workspace: {
              ...s.workspace,
              platformSuperusers: nextSuperusers,
              companies: nextCompanies,
            },
            ...(suMaj.name ? { currentUserName: suMaj.name } : {}),
          };
        });
        const notifDict = obtenirDictionnaire().notifications;
        const message =
          'avatarDataUrl' in payload && Object.keys(payload).length === 1
            ? payload.avatarDataUrl
              ? notifDict.photoMaj
              : notifDict.photoSupprimee
            : notifDict.profilSuperuserMaj;
        get().afficherNotification({
          title: notifDict.profilSuperuserEnregistre,
          description: message,
          variant: 'succes',
        });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    seDeconnecter: async () => {
      const nom = get().currentUserName;
      await clientApi.deconnexion();
      definirContexteApi({ token: null, companyId: null });
      if (typeof window !== 'undefined') {
        window.location.hash = '#/';
      }
      const plateformeActuelle = get().workspace.platform;
      const plansActuels = get().workspace.plans || [];
      set({
        workspace: {
          ...creerEspaceVide(plateformeActuelle),
          plans: plansActuels,
        },
        currentUserId: '',
        currentUserName: '',
        currentUserRole: 'Employé',
        undoSnapshot: null,
        isAuthenticated: false,
        viewingPublicLanding: false,
        logoutModalOpen: false,
        pendingPhoneChallenge: null,
        searchOpen: false,
        assistantOpen: false,
        quickModal: null,
        isSuperuser: false,
        isStaff: false,
        attachedCompaniesCount: 0,
        mustChangePassword: false,
        pendingInvitations: [],
        readNotificationKeys: [],
        pendingPaymentAlerts: {
          companyPendingCount: 0,
          companyVerificationCount: 0,
          platformPendingCount: 0,
          platformVerificationCount: 0,
        },
        platformAdminOverview: null,
        platformAdminLoading: false,
        subscriptionSummary: null,
        saveError: null,
      });
      get().afficherNotification({
        title: obtenirDictionnaire().notifications.deconnecteTitre,
        description: traduire('notifications.sessionFermeeProprement', { nom }),
        variant: 'info',
      });
    },

    afficherAccueilPublic: (afficher) => set({ viewingPublicLanding: afficher }),

    afficherNotification: (notification) => {
      const id = identifiantSuivantMoteur('toast');
      set((s) => ({ toasts: [...s.toasts.slice(-3), { ...notification, id }] }));
      setTimeout(() => {
        get().fermerNotification(id);
      }, 6000);
    },

    fermerNotification: (id) =>
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

    annulerDerniereAction: () => {
      const precedent = get().workspace;
      const instantane = get().undoSnapshot;
      if (!instantane) return;
      synchroniserClasseModeSombre(instantane.darkMode);
      set({ workspace: instantane, undoSnapshot: null });
      void sauvegarderInstantaneAvecRetour(instantane, precedent).then((res) => {
        if (res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.actionAnnulee,
            description: obtenirDictionnaire().notifications.etatPrecedentRestaure,
            variant: 'info',
          });
        }
      });
    },

    changerEntreprise: (entrepriseId) => {
      const etat = get();
      const ws = etat.workspace;
      const cibleComp = ws.companies[entrepriseId];
      if (!cibleComp) return;

      const uid = etat.currentUserId;
      const emailActuel = obtenirEmailUtilisateurDansEspace(ws, uid);
      const membreCible = trouverMembreDansEntreprise(cibleComp, uid, emailActuel);

      if (etat.isAuthenticated && !membreCible) {
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.accesIsole,
          description: obtenirDictionnaire().notifications.pasMembreEntreprise,
          variant: 'erreur',
        });
        return;
      }

      const premierUser = membreCible || cibleComp.users.find((u) => u.isActive) || cibleComp.users[0];
      const nouveauRole: TypeRole = membreCible?.role || premierUser?.role || etat.currentUserRole;
      const suivant = { ...ws, activeCompanyId: entrepriseId };

      const nav =
        typeof window !== 'undefined'
          ? analyserNavigationUrl()
          : {
              route: etat.activeRoute,
              subTab: etat.activeSubTab,
              detailId: null,
              isDetail: false,
              companyIdFromUrl: null,
            };
      const routeCourante = nav.route || etat.activeRoute;
      const estVueDetail =
        nav.isDetail || Boolean(etat.drillDownAccountId) || Boolean(etat.publicInvoiceToken);
      const aAccesRoute = peutAccederRoute(nouveauRole, routeCourante, etat.isSuperuser);

      let routeFinale = routeCourante;
      let subTabFinal = nav.isDetail ? null : (etat.activeSubTab ?? nav.subTab);
      let messageRedirection: string | null = null;

      if (!aAccesRoute) {
        routeFinale = obtenirRouteParDefautRole(nouveauRole, etat.isSuperuser, false);
        subTabFinal = null;
        messageRedirection = traduire('notifications.accesRestreintRoleRedir', {
          role: traduire(`roles.${nouveauRole}`, nouveauRole),
        });
      } else if (estVueDetail) {
        subTabFinal = nav.subTab ?? null;
        messageRedirection = obtenirDictionnaire().notifications.retourListeNouvelleEnt;
      }

      definirContexteApi({ companyId: entrepriseId });
      if (etat.isAuthenticated && typeof window !== 'undefined') {
        window.location.hash = construireHashNavigation(routeFinale, entrepriseId, subTabFinal);
      }

      const uidSuivant = membreCible
        ? membreCible.id
        : premierUser && !etat.isSuperuser
          ? premierUser.id
          : uid;
      synchroniserContexteRegional(suivant, uidSuivant, true);

      set({
        workspace: suivant,
        activeRoute: routeFinale,
        activeSubTab: subTabFinal,
        drillDownAccountId: null,
        publicInvoiceToken: null,
        quickModal: null,
        searchOpen: false,
        companySwitchCount: etat.companySwitchCount + 1,
        ...(membreCible
          ? {
              currentUserId: membreCible.id,
              currentUserName: etat.isSuperuser ? etat.currentUserName : membreCible.name,
              currentUserRole: membreCible.role,
            }
          : premierUser
            ? {
                currentUserId: etat.isSuperuser ? uid : premierUser.id,
                currentUserName: etat.isSuperuser ? etat.currentUserName : premierUser.name,
                currentUserRole: premierUser.role,
              }
            : {}),
      });

      if (etat.isAuthenticated) {
        void clientApi.definirEntrepriseActiveServeur(entrepriseId).then((resServeur) => {
          if (resServeur.ok && resServeur.pendingInvitations) {
            set({ pendingInvitations: resServeur.pendingInvitations });
          }
        });
        void get().rafraichirMonAbonnement();
        void get().rafraichirMesInvitations();
      }
      etat.afficherNotification({
        title: traduire('notifications.entrepriseActiveTitre', { nom: cibleComp.settings.name }),
        description:
          messageRedirection ||
          traduire('notifications.roleActifDesc', {
            role: traduire(`roles.${nouveauRole}`, nouveauRole),
          }),
        variant: 'info',
      });
    },

    creerEntreprise: async (parametres) => {
      try {
        const res = await clientApi.creerEntrepriseServeur(parametres);
        if (!res.ok || !res.workspace || !res.companyId) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.impossibleCreerEntreprise,
            description: res.error || obtenirDictionnaire().notifications.verifierConnexionServeur,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        definirContexteApi({ companyId: res.companyId });
        if (typeof window !== 'undefined') {
          window.location.hash = construireHashNavigation('tableau-de-bord', res.companyId);
        }
        const compCreee = res.workspace.companies[res.companyId];
        const membreActuel = compCreee?.users.find((u) => u.id === get().currentUserId);
        synchroniserContexteRegional(res.workspace, get().currentUserId, true);
        set((s) => ({
          workspace: res.workspace!,
          activeRoute: 'tableau-de-bord',
          activeSubTab: null,
          drillDownAccountId: null,
          publicInvoiceToken: null,
          companySwitchCount: s.companySwitchCount + 1,
          newCompanyModalOpen: false,
          attachedCompaniesCount:
            res.attachedCompaniesCount ?? Math.max(1, s.attachedCompaniesCount),
          ...(membreActuel
            ? {
                currentUserRole: membreActuel.role,
                currentUserName: membreActuel.name,
              }
            : {}),
        }));
        void get().rafraichirMonAbonnement();
        if (get().isSuperuser) {
          void get().chargerApercuPlateformeAdmin();
        }
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.nouvelleEntrepriseCreee,
          description: parametres.name,
          variant: 'succes',
        });
        return { ok: true };
      } catch {
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.erreurReseauApi,
          description: obtenirDictionnaire().notifications.impossibleCreerEntMoment,
          variant: 'erreur',
        });
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    mettreAJourParametresEntreprise: (partiel) => {
      modifierEntrepriseActive((c) => ({
        ...c,
        settings: { ...c.settings, ...partiel },
        auditLogs: ajouterJournalAuditScelle(
          c.auditLogs,
          contexte.creerAudit(
            'modification',
            'Paramètres entreprise',
            c.settings.id,
            c.settings.name,
            'Mise à jour configuration'
          )
        ),
      }));
      synchroniserContexteRegional(
        get().workspace,
        get().currentUserId,
        Boolean(partiel.language)
      );
      get().afficherNotification({
        title: obtenirDictionnaire().notifications.parametresEntEnregistres,
        variant: 'succes',
      });
    },

    mettreAJourConfigPlateforme: (partiel) => {
      if (!get().isSuperuser) {
        get().afficherNotification({
          title: 'Accès réservé',
          description:
            'Ces réglages globaux sont réservés au super-administrateur de la plateforme.',
          variant: 'erreur',
        });
        return;
      }
      const ws = get().workspace;
      const actuelle = { ...CONFIG_PLATEFORME_DEFAUT, ...(ws.platform || {}) };
      const maj: ConfigPlateforme = { ...actuelle, ...partiel };
      const suivant: InstantaneEspace = { ...ws, platform: maj };
      const apercuActuel = get().platformAdminOverview;
      set({
        workspace: suivant,
        ...(apercuActuel ? { platformAdminOverview: { ...apercuActuel, platform: maj } } : {}),
      });
      void clientApi.mettreAJourPlateforme(partiel);
      const activeComp = ws.companies[ws.activeCompanyId];
      const estMembreEntrepriseActive = Boolean(
        activeComp && (activeComp.users || []).some((u) => u.id === get().currentUserId)
      );
      if (!(get().isSuperuser && get().attachedCompaniesCount === 0) && estMembreEntrepriseActive) {
        modifierEntrepriseActive((c) => ({
          ...c,
          auditLogs: ajouterJournalAuditScelle(
            c.auditLogs,
            contexte.creerAudit(
              'modification',
              'Paramétrage plateforme',
              'platform',
              maj.platformName,
              'Identité ou paramètres plateforme mis à jour'
            )
          ),
        }));
      }
      get().afficherNotification({
        title: obtenirDictionnaire().notifications.configPlateformeEnregistree,
        description: traduire('notifications.plateformeMajApi', { nom: maj.platformName }),
        variant: 'succes',
      });
    },

    reinitialiserConfigPlateforme: () => {
      if (!get().isSuperuser) {
        get().afficherNotification({
          title: 'Accès réservé',
          description:
            'Ces réglages globaux sont réservés au super-administrateur de la plateforme.',
          variant: 'erreur',
        });
        return;
      }
      const ws = get().workspace;
      const maj = { ...CONFIG_PLATEFORME_DEFAUT };
      const suivant: InstantaneEspace = {
        ...ws,
        platform: maj,
      };
      const apercuActuel = get().platformAdminOverview;
      set({
        workspace: suivant,
        ...(apercuActuel ? { platformAdminOverview: { ...apercuActuel, platform: maj } } : {}),
      });
      void clientApi.mettreAJourPlateforme(CONFIG_PLATEFORME_DEFAUT);
      if (!(get().isSuperuser && get().attachedCompaniesCount === 0)) {
        void serviceDonnees.sauvegarderVersApi(suivant);
      }
      get().afficherNotification({
        title: obtenirDictionnaire().notifications.parametresPlateformeRetablis,
        variant: 'info',
      });
    },

    reinitialiserDonneesDemo: async () => {
      if (!get().isSuperuser) {
        get().afficherNotification({
          title: 'Accès réservé',
          description:
            'La réinitialisation serveur est réservée au super-administrateur de la plateforme.',
          variant: 'erreur',
        });
        return;
      }
      const precedent = get().workspace;
      try {
        const res = await serviceDonnees.reinitialiserViaApi();
        if (!res.workspace) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.erreurReseauApi,
            description: obtenirDictionnaire().notifications.impossibleReinitServeur,
            variant: 'erreur',
          });
          return;
        }
        const frais = res.workspace;
        synchroniserClasseModeSombre(frais.darkMode);
        const compFrais = frais.companies[frais.activeCompanyId];
        const userFrais = compFrais?.users.find((u) => u.isActive) || compFrais?.users[0];
        synchroniserContexteRegional(frais, userFrais?.id, true);
        set({
          workspace: frais,
          undoSnapshot: precedent,
          activeRoute: 'tableau-de-bord',
          ...(userFrais
            ? {
                currentUserId: userFrais.id,
                currentUserName: userFrais.name,
                currentUserRole: userFrais.role,
              }
            : {}),
        });
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.donneesDemoReinitialisees,
          variant: 'info',
          canUndo: true,
        });
      } catch {
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.erreurReseauApi,
          description: obtenirDictionnaire().notifications.impossibleReinitServeur,
          variant: 'erreur',
        });
      }
    },

    restaurerSauvegardeEspace: (instantane) => {
      const precedent = get().workspace;
      synchroniserClasseModeSombre(instantane.darkMode);
      synchroniserContexteRegional(instantane, get().currentUserId, true);
      set({ workspace: instantane });
      void sauvegarderInstantaneAvecRetour(instantane, precedent).then((res) => {
        if (res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.sauvegardeRestaureeApi,
            variant: 'succes',
          });
        } else {
          synchroniserContexteRegional(precedent, get().currentUserId, true);
        }
      });
    },

    marquerSauvegardeTelechargee: () => {
      const ws = get().workspace;
      const suivant: InstantaneEspace = {
        ...ws,
        lastBackupAt: new Date().toISOString(),
      };
      set({ workspace: suivant });
      void sauvegarderInstantaneAvecRetour(suivant, ws);
    },

    ...creerActionsVentes(contexte),
    ...creerActionsAchatsEtStocks(contexte),
    ...creerActionsBanqueEtTaxes(contexte),
    ...creerActionsComptabiliteEtPaie(contexte),
    ...creerActionsAutomatisationEtEspace(contexte),
  };
});
